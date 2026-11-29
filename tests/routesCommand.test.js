const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildDirectoryComponents,
    buildRouteDetailsComponents
} = require("../src/commands/routes");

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

test("route details include destinations, timetable groups, and a Back button", () => {
    const components = buildRouteDetailsComponents(
        {
            number: "16",
            name: "Blunsdon to Town Centre",
            journeyCount: 20,
            destinations: ["Blunsdon", "Town Centre"]
        },
        [
            {
                timetableLabel: "Weekdays",
                journeys: [{
                    departureTime: "08:15",
                    origin: "Blunsdon",
                    destination: "Town Centre"
                }]
            },
            { timetableLabel: "Saturdays", journeys: [] },
            { timetableLabel: "Sundays & Public Holidays", journeys: [] }
        ],
        "owner",
        "session"
    )[0].toJSON();
    const text = components.components
        .filter(component => typeof component.content === "string")
        .map(component => component.content)
        .join("\n");
    const backRow = components.components.at(-1);

    assert.match(text, /Route 16/);
    assert.match(text, /Blunsdon/);
    assert.match(text, /08:15/);
    assert.match(text, /Saturdays/);
    assert.equal(backRow.components[0].label, "Back to routes");
    assert.equal(components.accent_color, undefined);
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
        "session"
    );

    assert.equal(container.toJSON().accent_color, 0x78BE20);
});
