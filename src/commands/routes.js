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
    getRouteTimetable
} = require("../services/timetableService");
const {
    disableMessageButtons,
    editMessage,
    registerShutdownCleanup
} = require("../discord/shutdownManager");

const ROUTES_PER_PAGE = 5;
const COLLECTOR_LIFETIME = 14 * 60 * 1000;
const CUSTOM_ID_PREFIX = "routes";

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
            const description = [
                `### Route ${route.number || "—"}`,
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
    timetables,
    ownerId,
    sessionId,
    disabled = false
) {
    const destinations = Array.isArray(route.destinations)
        ? route.destinations
        : [];
    const destinationList = destinations.length
        ? destinations.map(destination => `• ${destination}`).join("\n")
        : "No destination information is available.";
    const routeSummary = [
        `# Route ${route.number || "—"}${route.name ? ` · ${route.name}` : ""}`,
        Number.isInteger(route.journeyCount)
            ? `**Scheduled journeys:** ${route.journeyCount}`
            : "",
        `**Destinations**\n${destinationList}`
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
        .addSeparatorComponents(new SeparatorBuilder());

    for (const timetable of timetables) {
        const journeys = timetable.journeys.slice(0, 8);
        const departures = journeys.length
            ? journeys.map(journey =>
                `• **${journey.departureTime}** — ${journey.origin} → ${journey.destination}`
            ).join("\n")
            : "No timetable entries are available.";
        const moreJourneys = timetable.journeys.length > journeys.length
            ? `\n…and ${timetable.journeys.length - journeys.length} more journeys`
            : "";

        container.addTextDisplayComponents(createTextDisplay(
            truncateText(
                `## ${timetable.timetableLabel}\n${departures}${moreJourneys}`
            )
        ));
    }

    container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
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
    buildRouteDetailsComponents,

    async execute(interaction) {
        const routes = await getRoutes();
        const ownerId = interaction.user.id;
        const sessionId = randomUUID();
        let page = 0;
        let isShuttingDown = false;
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

        unregisterShutdownCleanup = registerShutdownCleanup(
            "/routes",
            async () => {
                isShuttingDown = true;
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
                    const [route, ...timetables] = await Promise.all([
                        getRouteDetails(selectedRoute.number),
                        getRouteTimetable(selectedRoute.number, "weekdays"),
                        getRouteTimetable(selectedRoute.number, "saturdays"),
                        getRouteTimetable(selectedRoute.number, "sundays")
                    ]);

                    if (isShuttingDown) return;

                    if (!route) {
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

                    currentComponents = buildRouteDetailsComponents(
                        route,
                        timetables,
                        ownerId,
                        sessionId
                    );
                    await interaction.editReply({
                        components: currentComponents,
                        allowedMentions: { parse: [] }
                    });
                } catch (error) {
                    if (isShuttingDown) return;

                    console.error(
                        `Unable to load timetable details for route ${selectedRoute.number}:`,
                        error
                    );
                    currentComponents = buildDirectoryComponents(
                        routes,
                        page,
                        ownerId,
                        sessionId,
                        "Unable to load that route's timetable. Please try again."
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
