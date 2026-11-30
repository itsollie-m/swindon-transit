const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildDirectoryComponents,
    getNextScheduledDepartureRefreshAt,
    buildRouteDetailsComponents,
    buildFullTimetableComponents
} = require("../src/commands/routes");
const {
    getGtfsDateAndWeekday,
    getScheduledDepartureTimestamp,
    createScheduledDepartureBoard,
    resolveBustimesRouteUrl
} = require("../src/services/timetableService");

function createRoutes(count) {
    return Array.from({ length: count }, (_, index) => ({
        id: `route-${index + 1}`,
        number: String(index + 1),
        name: `Route ${index + 1}`,
        description: `Description for route ${index + 1}`,
        journeyCount: index + 10,
        destinations: ["Town Centre", "Blunsdon"]
    }));
}

test("route directory pages contain at most five routes with unique View buttons", () => {
    const components = buildDirectoryComponents(
        createRoutes(12),
        1,
        "owner",
        "session"
    );
    const header = components[0].toJSON();
    const container = components[1].toJSON();
    const sections = container.components.filter(component => component.type === 9);
    const viewIds = sections.map(section => section.accessory.custom_id);
    const separators = container.components.filter(component => component.type === 14);

    assert.equal(components.length, 2);
    assert.equal(sections.length, 5);
    assert.equal(new Set(viewIds).size, 5);
    assert.ok(header.components.some(component =>
        component.content?.includes("Swindon Transit | Bus Routes")
    ));
    assert.ok(header.components.some(component =>
        component.content?.includes("Page 2 of 3")
    ));
    assert.equal(separators.length, 4);
    assert.ok(separators.every(separator => separator.spacing === 2));
    assert.match(sections[0].components[0].content, /Description for route 6/);
    assert.match(
        sections[0].components[0].content,
        /\*\*Route 6\*\*\nDescription for route 6/
    );
    assert.doesNotMatch(sections[0].components[0].content, /Destinations|Scheduled journeys/);
    assert.equal(sections[0].accessory.style, 2);
});

test("route directory disables pagination at both ends", () => {
    const routes = createRoutes(6);
    const firstPage = buildDirectoryComponents(
        routes,
        0,
        "owner",
        "session"
    ).map(component => component.toJSON());
    const lastPage = buildDirectoryComponents(
        routes,
        1,
        "owner",
        "session"
    ).map(component => component.toJSON());
    const firstButtons = firstPage[1].components.at(-1).components;
    const lastButtons = lastPage[1].components.at(-1).components;

    assert.equal(firstButtons[0].disabled, true);
    assert.equal(firstButtons[1].disabled, false);
    assert.equal(lastButtons[0].disabled, false);
    assert.equal(lastButtons[1].disabled, true);
});

test("route directory shows the matching custom emoji beside each route", () => {
    const expectedEmojis = [
        ["X46", "<:X46:1576601709910687976>"],
        ["C2", "<:C2:1576601685365629208>"],
        ["80", "<:80:1576601662714511333>"],
        ["21", "<:21:1576601648153755859>"],
        ["14A", "<:14A:1576601642827799580>"]
    ];
    const routes = [
        { number: "16" },
        { number: "1" },
        ...expectedEmojis.map(([number]) => ({ number })),
        { number: "999" }
    ];
    const descriptions = [];

    for (let page = 0; page < Math.ceil(routes.length / 5); page++) {
        const components = buildDirectoryComponents(
            routes,
            page,
            "owner",
            "session"
        )[1].toJSON();
        descriptions.push(...components.components
            .filter(component => component.type === 9)
            .map(section => section.components[0].content));
    }

    assert.match(descriptions[0], /### <:16:1576601646325170287> Route 16/);
    assert.match(descriptions[1], /### <:R1:1576601611978022912> Route 1/);
    for (const [index, [route, emoji]] of expectedEmojis.entries()) {
        assert.ok(descriptions[index + 2].includes(`### ${emoji} Route ${route}`));
    }
    assert.match(descriptions[7], /### Route 999/);
});

test("route overview includes service information and scheduled departures", () => {
    const components = buildRouteDetailsComponents(
        {
            number: "16",
            name: "Blunsdon to Town Centre",
            journeyCount: 20,
            destinations: [
                "Badbury Park, Oare Lane",
                "Great Western Hospital [B]",
                "Ramleaze",
                "Town Centre"
            ],
            operatingDays: {
                weekdays: true,
                saturday: true,
                sunday: false
            }
        },
        [
            {
                departureTime: "08:15",
                departureTimestamp: 1790000000,
                origin: "Blunsdon",
                destination: "Town Centre"
            },
            {
                departureTime: "08:16",
                departureTimestamp: 1790000060,
                origin: "Town Centre",
                destination: "Blunsdon"
            }
        ],
        "owner",
        "session",
        "https://bustimes.org/services/route-16"
    )[0].toJSON();
    const text = components.components
        .filter(component => typeof component.content === "string")
        .map(component => component.content)
        .join("\n");
    const buttons = components.components.at(-1).components;

    assert.match(text, /Route 16/);
    assert.match(text, /Scheduled journeys:\*\* 20/);
    assert.doesNotMatch(text, /\*\*Route:\*\*/);
    assert.match(
        text,
        /\*\*Key destinations:\*\*\n• Badbury Park, Oare Lane\n• Great Western Hospital \[B\]\n• Ramleaze\n• Town Centre/
    );
    assert.match(text, /\*\*Operating days:\*\*\n• Weekdays ✅\n• Saturdays ✅\n• Sundays ❌/);
    assert.match(text, /Most public holidays follow the Sunday timetable/);
    assert.match(text, /Scheduled departures · next 2 hours/);
    assert.match(text, /<t:1790000000:t> · <t:1790000000:R>/);
    assert.match(text, /<t:1790000060:t> · <t:1790000060:R>/);
    assert.doesNotMatch(text, /08:15|08:16/);
    assert.match(text, /not live predictions/);
    assert.deepEqual(buttons.map(button => button.label), [
        "Back to routes",
        "View timetable",
        "View on Bustimes"
    ]);
    assert.equal(buttons[2].url, "https://bustimes.org/services/route-16");
    assert.equal(components.accent_color, undefined);
});

test("route overview handles missing destinations and today's departures", () => {
    const [container] = buildRouteDetailsComponents(
        { number: "X1", destinations: [] },
        [],
        "owner",
        "session",
        null
    );
    const content = container.toJSON().components
        .filter(component => typeof component.content === "string")
        .map(component => component.content)
        .join("\n");
    const buttons = container.toJSON().components.at(-1).components;

    assert.match(content, /No remaining scheduled departures for today/);
    assert.match(content, /Not available in the timetable data/);
    assert.deepEqual(buttons.map(button => button.label), [
        "Back to routes",
        "View timetable"
    ]);
});

test("departure board refreshes on expiry and as a departure enters the two-hour window", () => {
    const now = 1_000_000_000_000;
    const nextInThirtyMinutes = Math.floor((now + 30 * 60 * 1000) / 1000);
    const nextInThreeHours = Math.floor((now + 3 * 60 * 60 * 1000) / 1000);

    assert.equal(
        getNextScheduledDepartureRefreshAt(
            [{ departureTimestamp: nextInThirtyMinutes }],
            nextInThreeHours,
            now
        ),
        nextInThirtyMinutes * 1000 + 1000
    );
    assert.equal(
        getNextScheduledDepartureRefreshAt([], nextInThreeHours, now),
        now + 60 * 60 * 1000 + 250
    );
});

test("route timetable paginates all journeys and returns to the overview or routes list", () => {
    const weekdays = Array.from({ length: 9 }, (_, index) => ({
        departureTime: `${String(index + 8).padStart(2, "0")}:00`,
        origin: `Origin ${index + 1}`,
        destination: `Destination ${index + 1}`
    }));
    const timetables = [
        { timetableLabel: "Weekdays", journeys: weekdays },
        { timetableLabel: "Saturdays", journeys: [] }
    ];
    const [firstPage] = buildFullTimetableComponents(
        { number: "16" },
        timetables,
        "owner",
        "session"
    );
    const firstComponents = firstPage.toJSON().components;
    const [secondPage] = buildFullTimetableComponents(
        { number: "16" },
        timetables,
        "owner",
        "session",
        1
    );
    const secondComponents = secondPage.toJSON().components;

    assert.match(firstComponents[0].content, /Page 1 of 2/);
    assert.match(firstComponents[1].content, /Weekdays · 08:00/);
    assert.doesNotMatch(firstComponents[1].content, /Origin 9/);
    assert.match(secondComponents[0].content, /Page 2 of 2/);
    assert.match(secondComponents[1].content, /Weekdays · 16:00/);
    assert.equal(firstComponents.at(-1).components[0].disabled, true);
    assert.equal(firstComponents.at(-1).components[1].disabled, false);
    assert.equal(secondComponents.at(-1).components[0].disabled, false);
    assert.equal(secondComponents.at(-1).components[1].disabled, true);
    assert.deepEqual(secondComponents.at(-1).components.slice(2).map(button => button.label), [
        "Back to route overview",
        "Back to routes"
    ]);
});

test("Bustimes links require a valid configured or feed URL", () => {
    assert.equal(
        resolveBustimesRouteUrl(
            "TDTR:16",
            null,
            '{"TDTR:16":"https://bustimes.org/services/route-16"}'
        ),
        "https://bustimes.org/services/route-16"
    );
    assert.equal(
        resolveBustimesRouteUrl("TDTR:16", "https://example.com/route-16", "{}"),
        null
    );
    assert.equal(
        resolveBustimesRouteUrl("TDTR:16", null, "{}"),
        null
    );
});

test("GTFS service date follows UK local time across midnight", () => {
    assert.deepEqual(
        getGtfsDateAndWeekday(
            new Date("2024-06-02T23:30:00Z"),
            "Europe/London"
        ),
        { dateString: "2024-06-03", weekday: "monday" }
    );
});

test("scheduled departure timestamps follow UK GMT and BST", () => {
    assert.equal(
        getScheduledDepartureTimestamp(
            new Date("2026-11-30T08:00:00Z"),
            "09:00:00"
        ),
        Date.parse("2026-11-30T09:00:00Z") / 1000
    );
    assert.equal(
        getScheduledDepartureTimestamp(
            new Date("2026-06-30T07:00:00Z"),
            "09:00:00"
        ),
        Date.parse("2026-06-30T08:00:00Z") / 1000
    );
});

test("scheduled departure boards include only non-past departures within two hours", () => {
    const board = createScheduledDepartureBoard([
        { secondsUntil: -1, departureTimestamp: 100 },
        { secondsUntil: 0, departureTimestamp: 101 },
        { secondsUntil: 7199, departureTimestamp: 200 },
        { secondsUntil: 7200, departureTimestamp: 201 },
        { secondsUntil: 7201, departureTimestamp: 202 }
    ], 7);

    assert.deepEqual(
        board.departures.map(departure => departure.departureTimestamp),
        [101, 200, 201]
    );
    assert.equal(board.nextDepartureTimestamp, 202);
});

test("route detail container uses the route color as its accent when provided", () => {
    const [container] = buildRouteDetailsComponents(
        {
            number: "16",
            colour: "#78BE20",
            destinations: []
        },
        [],
        "owner",
        "session",
        null
    );

    assert.equal(container.toJSON().accent_color, 0x78BE20);
});
