const { randomUUID } = require("node:crypto");
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    ContainerBuilder,
    MessageFlags,
    SectionBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    SlashCommandBuilder
} = require("discord.js");
const {
    getRoutes,
    getRouteDetails,
    getRouteTimetable,
    getRouteScheduledDepartures,
    resolveBustimesRouteUrl
} = require("../services/timetableService");
const {
    disableMessageButtons,
    editMessage,
    registerShutdownCleanup
} = require("../discord/shutdownManager");

const ROUTES_PER_PAGE = 5;
const TIMETABLE_JOURNEYS_PER_PAGE = 8;
const DEPARTURE_WINDOW_MS = 2 * 60 * 60 * 1000;
const COLLECTOR_LIFETIME = 14 * 60 * 1000;
const CUSTOM_ID_PREFIX = "routes";
const ROUTE_EMOJIS = Object.freeze({
    "1": "<:R1:1576601611978022912>",
    "1A": "<:1A:1576601613660065844>",
    "1B": "<:1B:1576601716193755197>",
    "2": "<:R2:1576601717951434883>",
    "5": "<:R5:1576601610564411602>",
    "9": "<:R9:1576601721436766298>",
    "11": "<:11:1576601615304106156>",
    "12": "<:12:1576601617052999811>",
    "13": "<:13:1576601620219822110>",
    "13A": "<:13A:1576601621683507251>",
    "14": "<:14:1576601623214432447>",
    "14A": "<:14A:1577037583479734425>",
    "15": "<:15:1576601644949442771>",
    "16": "<:16:1576601646325170287>",
    "17": "<:17:1576601713257750589>",
    "17A": "<:17A:1576601714604376074>",
    "21": "<:21:1576601648153755859>",
    "22": "<:22:1576601719570309130>",
    "23": "<:23:1576601649689006150>",
    "40A": "<:40A:1576601651307872408>",
    "40C": "<:40C:1576601652914421931>",
    "42": "<:42:1576601654982213692>",
    "46A": "<:46A:1576601657033232414>",
    "48": "<:48:1576601658702565376>",
    "48A": "<:48A:1576601661013496048>",
    "80": "<:80:1577037585333616670>",
    "120": "<:120:1576601618844090438>",
    "152": "<:152:1576601664444432566>",
    "153": "<:153:1576601665765900299>",
    "154": "<:154:1576601667644821574>",
    "155": "<:155:1576601669091987497>",
    "155A": "<:155A:1576601670585155645>",
    "156": "<:156:1576601672019480586>",
    "157": "<:157:1576601673688809564>",
    "158": "<:158:1576601675299426395>",
    "159": "<:159:1576601677128270026>",
    "217": "<:217:1576601679481151488>",
    "620": "<:620:1576601680986767420>",
    "642": "<:642:1576601682408640522>",
    "C1": "<:C1:1576601683923050577>",
    "C2": "<:C2:1576601685365629208>",
    "C3": "<:C3:1576601686837960784>",
    "C4": "<:C4:1576601688536645795>",
    "C5": "<:C5:1576601690164166850>",
    "C6": "<:C6:1576601691954876638>",
    "C7": "<:C7:1576601693582401566>",
    "C8": "<:C8:1576601695532752906>",
    "C9": "<:C9:1576601697197756618>",
    "C10": "<:C10:1576601699169341601>",
    "C11": "<:C11:1576601701308301312>",
    "C53": "<:C53:1576601703195877506>",
    "C54": "<:C54:1576601704600830073>",
    "C62": "<:C62:1576601706362306761>",
    "NW2": "<:NW2:1576601723236130856>",
    "NW3": "<:NW3:1576601725253582908>",
    "X20": "<:X20:1576601707972923413>",
    "X46": "<:X46:1576601709910687976>",
    "X76": "<:X76:1576601711668109412>"
});

function createTextDisplay(content) {
    return new TextDisplayBuilder().setContent(content);
}

function createNoticeComponents(content) {
    return [
        new ContainerBuilder().addTextDisplayComponents(
            createTextDisplay(content)
        )
    ];
}

function truncateText(content, limit = 3800) {
    return content.length > limit
        ? `${content.slice(0, limit - 1)}…`
        : content;
}

function getPageCount(routes) {
    return Math.max(1, Math.ceil(routes.length / ROUTES_PER_PAGE));
}

function getNextScheduledDepartureRefreshAt(
    departures,
    nextDepartureTimestamp,
    now = Date.now()
) {
    const refreshTimes = departures
        .map(departure => departure.departureTimestamp * 1000 + 1000)
        .filter(timestamp => timestamp > now);
    const nextWindowTimestamp = nextDepartureTimestamp * 1000
        - DEPARTURE_WINDOW_MS;

    if (Number.isFinite(nextWindowTimestamp) && nextWindowTimestamp > now) {
        refreshTimes.push(nextWindowTimestamp + 250);
    }

    return refreshTimes.length ? Math.min(...refreshTimes) : null;
}

function buildDirectoryComponents(
    routes,
    page,
    ownerId,
    sessionId,
    notice = "",
    disabled = false
) {
    const pageCount = getPageCount(routes);
    const start = page * ROUTES_PER_PAGE;
    const currentRoutes = routes.slice(start, start + ROUTES_PER_PAGE);
    const headerContainer = new ContainerBuilder()
        .addTextDisplayComponents(createTextDisplay(
            `# Swindon Transit | Bus Routes\nBrowse the available bus services in Swindon. Select **View** beside a route for timetable details.\n\n**Page ${page + 1} of ${pageCount}**${notice ? `\n\n${notice}` : ""}`
        ));
    const routesContainer = new ContainerBuilder();

    if (currentRoutes.length === 0) {
        routesContainer.addTextDisplayComponents(
            createTextDisplay("No bus routes are currently available.")
        );
    } else {
        for (const [offset, route] of currentRoutes.entries()) {
            if (offset > 0) {
                routesContainer.addSeparatorComponents(
                    new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large)
                );
            }

            const routeIndex = start + offset;
            const routeEmoji = ROUTE_EMOJIS[route.number];
            const description = [
                `### ${routeEmoji ? `${routeEmoji} ` : ""}Route ${route.number || "—"}`,
                route.name ? `**${route.name}**` : "",
                route.description || "No description available."
            ].filter(Boolean).join("\n");
            const viewButton = new ButtonBuilder()
                .setCustomId(
                    `${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:view:${routeIndex}`
                )
                .setLabel("View")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled);
            const section = new SectionBuilder()
                .addTextDisplayComponents(
                    createTextDisplay(truncateText(description))
                )
                .setButtonAccessory(viewButton);

            routesContainer.addSectionComponents(section);
        }
    }

    const previousButton = new ButtonBuilder()
        .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:prev`)
        .setLabel("Previous")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || page === 0);
    const nextButton = new ButtonBuilder()
        .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:next`)
        .setLabel("Next")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled || page >= pageCount - 1);

    routesContainer.addActionRowComponents(
        new ActionRowBuilder().addComponents(previousButton, nextButton)
    );

    return [headerContainer, routesContainer];
}

function buildRouteDetailsComponents(
    route,
    departures,
    ownerId,
    sessionId,
    bustimesUrl,
    disabled = false
) {
    const destinations = Array.isArray(route.destinations)
        ? route.destinations.slice(0, 5)
        : [];
    const operatingDays = route.operatingDays || {};
    const destinationList = destinations.length
        ? destinations.map(destination => `• ${destination}`).join("\n")
        : "Not available in the timetable data.";
    const scheduledDepartures = departures.length
        ? departures.map(departure => {
            const time = Number.isInteger(departure.departureTimestamp)
                ? `<t:${departure.departureTimestamp}:t> · <t:${departure.departureTimestamp}:R>`
                : "Scheduled time unavailable";

            return `• **${time}** · ${departure.origin || "Unknown stop"} → ${departure.destination || "Unknown destination"}`;
        }).join("\n")
        : "No remaining scheduled departures for today.";
    const routeSummary = [
        `# Route ${route.number || "—"}${route.name ? ` · ${route.name}` : ""}`,
        Number.isInteger(route.journeyCount)
            ? `**Scheduled journeys:** ${route.journeyCount.toLocaleString()}`
            : "",
        `**Key destinations:**\n${destinationList}`,
        `**Operating days:**\n• Weekdays ${operatingDays.weekdays ? "✅" : "❌"}\n• Saturdays ${operatingDays.saturday ? "✅" : "❌"}\n• Sundays ${operatingDays.sunday ? "✅" : "❌"}`,
        "**Public holidays:** Most public holidays follow the Sunday timetable."
    ].filter(Boolean).join("\n\n");
    const routeColour = typeof route.colour === "string"
        ? route.colour.trim().replace(/^#/, "")
        : "";
    const container = new ContainerBuilder();

    if (/^[\da-f]{6}$/i.test(routeColour)) {
        container.setAccentColor(Number.parseInt(routeColour, 16));
    }

    container
        .addTextDisplayComponents(
            createTextDisplay(truncateText(routeSummary))
        )
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(createTextDisplay(
            `## Scheduled departures · next 2 hours\n${scheduledDepartures}\n\n_Times are from the published timetable, not live predictions._`
        ));

    const buttons = [
        new ButtonBuilder()
            .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:back`)
            .setLabel("Back to routes")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled),
        new ButtonBuilder()
            .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:timetable`)
            .setLabel("View timetable")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled)
    ];

    if (bustimesUrl) {
        buttons.push(new ButtonBuilder()
            .setLabel("View on Bustimes")
            .setStyle(ButtonStyle.Link)
            .setURL(bustimesUrl));
    }

    container.addActionRowComponents(
        new ActionRowBuilder().addComponents(...buttons)
    );

    return [container];
}

function buildFullTimetableComponents(
    route,
    timetables,
    ownerId,
    sessionId,
    page = 0,
    disabled = false
) {
    const journeys = timetables.flatMap(timetable =>
        timetable.journeys.map(journey => ({
            ...journey,
            timetableLabel: timetable.timetableLabel
        }))
    );
    const pageCount = Math.max(
        1,
        Math.ceil(journeys.length / TIMETABLE_JOURNEYS_PER_PAGE)
    );
    const currentPage = Math.min(Math.max(page, 0), pageCount - 1);
    const currentJourneys = journeys.slice(
        currentPage * TIMETABLE_JOURNEYS_PER_PAGE,
        (currentPage + 1) * TIMETABLE_JOURNEYS_PER_PAGE
    );
    const container = new ContainerBuilder().addTextDisplayComponents(
        createTextDisplay(
            `# Route ${route.number || "—"} · Timetable\nPublished schedule · Page ${currentPage + 1} of ${pageCount}`
        )
    );

    const departures = currentJourneys.length
        ? currentJourneys.map(journey =>
            `• **${journey.timetableLabel} · ${journey.departureTime}** — ${journey.origin} → ${journey.destination}`
        ).join("\n")
        : "No timetable entries are available.";

    container.addTextDisplayComponents(createTextDisplay(departures));

    container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:timetableprev`)
                .setLabel("Previous")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled || currentPage === 0),
            new ButtonBuilder()
                .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:timetablenext`)
                .setLabel("Next")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled || currentPage >= pageCount - 1),
            new ButtonBuilder()
                .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:overview`)
                .setLabel("Back to route overview")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled),
            new ButtonBuilder()
                .setCustomId(`${CUSTOM_ID_PREFIX}:${ownerId}:${sessionId}:back`)
                .setLabel("Back to routes")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(disabled)
        )
    );

    return [container];
}

function isExpiredInteractionError(error) {
    return [10008, 10015, 10062].includes(Number(error.code));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("routes")
        .setDescription("Browse bus routes and view their timetables.")
        .setIntegrationTypes([1])
        .setContexts([0, 1, 2]),

    buildDirectoryComponents,
    getNextScheduledDepartureRefreshAt,
    buildRouteDetailsComponents,
    buildFullTimetableComponents,

    async execute(interaction) {
        const routes = await getRoutes();
        const ownerId = interaction.user.id;
        const sessionId = randomUUID();
        let page = 0;
        let isShuttingDown = false;
        let timetablePage = 0;
        let currentView = "directory";
        let selectedRouteDetails = null;
        let selectedBustimesUrl = null;
        let departureRefreshTimeout = null;
        let departureRefreshGeneration = 0;
        let currentComponents = buildDirectoryComponents(
            routes,
            page,
            ownerId,
            sessionId
        );

        await interaction.reply({
            components: currentComponents,
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        });

        const message = await interaction.fetchReply();
        const collector = message.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: COLLECTOR_LIFETIME
        });
        let unregisterShutdownCleanup = () => {};

        function cancelDepartureRefresh() {
            departureRefreshGeneration++;

            if (departureRefreshTimeout) {
                clearTimeout(departureRefreshTimeout);
                departureRefreshTimeout = null;
            }
        }

        async function refreshScheduledDepartures(generation) {
            if (
                generation !== departureRefreshGeneration ||
                isShuttingDown ||
                currentView !== "overview" ||
                !selectedRouteDetails
            ) {
                return;
            }

            try {
                const departureBoard = await getRouteScheduledDepartures(
                    selectedRouteDetails.route.id
                );

                if (
                    generation !== departureRefreshGeneration ||
                    isShuttingDown ||
                    currentView !== "overview"
                ) {
                    return;
                }

                selectedRouteDetails = {
                    ...selectedRouteDetails,
                    ...departureBoard
                };
                currentComponents = buildRouteDetailsComponents(
                    selectedRouteDetails.route,
                    selectedRouteDetails.departures,
                    ownerId,
                    sessionId,
                    selectedBustimesUrl
                );
                await interaction.editReply({
                    components: currentComponents,
                    allowedMentions: { parse: [] }
                });
                scheduleDepartureRefresh();
            } catch (error) {
                if (generation !== departureRefreshGeneration) return;

                console.error("Unable to refresh scheduled route departures:", error);
                departureRefreshTimeout = setTimeout(
                    () => refreshScheduledDepartures(generation),
                    30 * 1000
                );
            }
        }

        function scheduleDepartureRefresh() {
            cancelDepartureRefresh();

            if (
                isShuttingDown ||
                currentView !== "overview" ||
                !selectedRouteDetails
            ) {
                return;
            }

            const now = Date.now();
            const nextRefresh = getNextScheduledDepartureRefreshAt(
                selectedRouteDetails.departures,
                selectedRouteDetails.nextDepartureTimestamp,
                now
            );
            if (nextRefresh === null) return;
            const generation = departureRefreshGeneration;
            departureRefreshTimeout = setTimeout(
                () => refreshScheduledDepartures(generation),
                Math.max(1000, nextRefresh - now)
            );
        }

        unregisterShutdownCleanup = registerShutdownCleanup(
            "/routes",
            async () => {
                isShuttingDown = true;
                cancelDepartureRefresh();
                collector.stop("shutdown");
                await disableMessageButtons(message);
            }
        );

        collector.on("collect", async buttonInteraction => {
            if (isShuttingDown) return;

            const [prefix, buttonOwnerId, buttonSessionId, action, routeIndex] =
                buttonInteraction.customId.split(":");

            if (
                prefix !== CUSTOM_ID_PREFIX ||
                buttonSessionId !== sessionId
            ) {
                return;
            }

            try {
                if (buttonInteraction.user.id !== ownerId) {
                    await buttonInteraction.reply({
                        components: createNoticeComponents(
                            "Only the person who ran </routes:1576354493153542290> can use these controls."
                        ),
                        flags: MessageFlags.IsComponentsV2,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                if (buttonOwnerId !== ownerId) {
                    await buttonInteraction.reply({
                        components: createNoticeComponents(
                            "This route browser is no longer available. Run </routes:1576354493153542290> again."
                        ),
                        flags: MessageFlags.IsComponentsV2,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                if (action === "prev" || action === "next") {
                    const pageCount = getPageCount(routes);
                    page = Math.min(
                        Math.max(page + (action === "next" ? 1 : -1), 0),
                        pageCount - 1
                    );
                    currentComponents = buildDirectoryComponents(
                        routes,
                        page,
                        ownerId,
                        sessionId
                    );
                    await buttonInteraction.update({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                if (action === "back") {
                    cancelDepartureRefresh();
                    currentView = "directory";
                    selectedRouteDetails = null;
                    selectedBustimesUrl = null;
                    currentComponents = buildDirectoryComponents(
                        routes,
                        page,
                        ownerId,
                        sessionId
                    );
                    await buttonInteraction.update({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                if (action === "overview" && selectedRouteDetails) {
                    cancelDepartureRefresh();
                    await buttonInteraction.deferUpdate();

                    try {
                        const departureBoard = await getRouteScheduledDepartures(
                            selectedRouteDetails.route.id
                        );

                        if (isShuttingDown) return;

                        selectedRouteDetails = {
                            ...selectedRouteDetails,
                            ...departureBoard
                        };
                        currentView = "overview";
                        currentComponents = buildRouteDetailsComponents(
                            selectedRouteDetails.route,
                            selectedRouteDetails.departures,
                            ownerId,
                            sessionId,
                            selectedBustimesUrl
                        );
                        await interaction.editReply({
                            components: currentComponents,
                            allowedMentions: { parse: [] }
                        });
                        scheduleDepartureRefresh();
                    } catch (error) {
                        if (isShuttingDown) return;

                        console.error(
                            "Unable to reload scheduled route departures:",
                            error
                        );
                        await buttonInteraction.followUp({
                            components: createNoticeComponents(
                                "Unable to refresh scheduled departures. Please try again."
                            ),
                            flags: MessageFlags.IsComponentsV2
                                | MessageFlags.Ephemeral,
                            allowedMentions: { parse: [] }
                        });
                    }
                    return;
                }

                if (
                    (action === "timetableprev" || action === "timetablenext") &&
                    selectedRouteDetails?.timetables
                ) {
                    const journeyCount = selectedRouteDetails.timetables.reduce(
                        (total, timetable) => total + timetable.journeys.length,
                        0
                    );
                    const pageCount = Math.max(
                        1,
                        Math.ceil(journeyCount / TIMETABLE_JOURNEYS_PER_PAGE)
                    );
                    timetablePage = Math.min(
                        Math.max(
                            timetablePage + (action === "timetablenext" ? 1 : -1),
                            0
                        ),
                        pageCount - 1
                    );
                    currentComponents = buildFullTimetableComponents(
                        selectedRouteDetails.route,
                        selectedRouteDetails.timetables,
                        ownerId,
                        sessionId,
                        timetablePage
                    );
                    await buttonInteraction.update({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                if (action === "timetable" && selectedRouteDetails) {
                    cancelDepartureRefresh();
                    currentView = "timetable";
                    await buttonInteraction.deferUpdate();

                    try {
                        if (!selectedRouteDetails.timetables) {
                            selectedRouteDetails.timetables = await Promise.all([
                                getRouteTimetable(selectedRouteDetails.route.number, "weekdays"),
                                getRouteTimetable(selectedRouteDetails.route.number, "saturdays"),
                                getRouteTimetable(selectedRouteDetails.route.number, "sundays")
                            ]);
                        }

                        if (isShuttingDown) return;

                        timetablePage = 0;
                        currentComponents = buildFullTimetableComponents(
                            selectedRouteDetails.route,
                            selectedRouteDetails.timetables,
                            ownerId,
                            sessionId,
                            timetablePage
                        );
                        await interaction.editReply({
                            components: currentComponents,
                            allowedMentions: { parse: [] }
                        });
                    } catch (error) {
                        if (isShuttingDown) return;

                        console.error("Unable to load the route timetable:", error);
                        currentView = "overview";
                        scheduleDepartureRefresh();
                        await buttonInteraction.followUp({
                            components: createNoticeComponents(
                                "Unable to load the timetable right now. Please try again."
                            ),
                            flags: MessageFlags.IsComponentsV2
                                | MessageFlags.Ephemeral,
                            allowedMentions: { parse: [] }
                        });
                    }
                    return;
                }

                if (action !== "view") return;

                const index = Number(routeIndex);
                const selectedRoute = Number.isInteger(index)
                    ? routes[index]
                    : null;

                if (!selectedRoute) {
                    await buttonInteraction.reply({
                        components: createNoticeComponents(
                            "That route is no longer available. Return to the directory and try again."
                        ),
                        flags: MessageFlags.IsComponentsV2,
                        allowedMentions: { parse: [] }
                    });
                    return;
                }

                await buttonInteraction.deferUpdate();

                try {
                    const [route, departureBoard] = await Promise.all([
                        getRouteDetails(selectedRoute.number),
                        getRouteScheduledDepartures(selectedRoute.id)
                    ]);

                    if (isShuttingDown) return;

                    if (!route) {
                        cancelDepartureRefresh();
                        currentView = "directory";
                        currentComponents = buildDirectoryComponents(
                            routes,
                            page,
                            ownerId,
                            sessionId,
                            "That route is no longer available."
                        );
                        await interaction.editReply({
                            components: currentComponents,
                            allowedMentions: { parse: [] }
                        });
                        return;
                    }

                    selectedRouteDetails = { route, ...departureBoard };
                    currentView = "overview";
                    selectedBustimesUrl = resolveBustimesRouteUrl(
                        route.id,
                        route.bustimesUrl
                    );
                    currentComponents = buildRouteDetailsComponents(
                        route,
                        selectedRouteDetails.departures,
                        ownerId,
                        sessionId,
                        selectedBustimesUrl
                    );
                    await interaction.editReply({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                    scheduleDepartureRefresh();
                } catch (error) {
                    if (isShuttingDown) return;

                    cancelDepartureRefresh();
                    currentView = "directory";
                    console.error(
                        `Unable to load route details for route ${selectedRoute.number}:`,
                        error
                    );
                    currentComponents = buildDirectoryComponents(
                        routes,
                        page,
                        ownerId,
                        sessionId,
                        "Unable to load that route's overview. Please try again."
                    );
                    await interaction.editReply({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                }
            } catch (error) {
                if (isExpiredInteractionError(error)) {
                    console.warn("A /routes button interaction expired.");
                    return;
                }

                console.error("Unable to process a /routes button interaction:", error);
            }
        });

        collector.on("end", async (_collected, reason) => {
            unregisterShutdownCleanup();
            cancelDepartureRefresh();
            currentView = "expired";
            if (reason === "shutdown") return;

            currentComponents = buildDirectoryComponents(
                routes,
                page,
                ownerId,
                sessionId,
                "This route browser has expired. Run `/routes` again.",
                true
            );

            try {
                await editMessage(message, { components: currentComponents });
            } catch (error) {
                if (!isExpiredInteractionError(error)) {
                    console.error("Unable to expire the /routes browser:", error);
                }
            }
        });
    }
};
