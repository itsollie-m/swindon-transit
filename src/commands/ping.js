const {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType
} = require("discord.js");
const {
    disableComponentButtons,
    disableMessageButtons,
    editMessage,
    registerShutdownCleanup
} = require("../discord/shutdownManager");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ping")
        .setDescription("View Swindon Transit's system diagnostics.")
        .setIntegrationTypes([1])
        .setContexts([0, 1, 2]),

    async execute(interaction) {
        const client = interaction.client;
        const logoURL = "https://cdn.olliem.dev/assets/swindon-transit/logos/transit-square.png";
        const customId = `ping-refresh:${interaction.user.id}`;
        const disableDelay = 2 * 60 * 1000;
        let disableTimeout;
        let refreshDisabled = false;
        let isShuttingDown = false;
        let lastInteractionLatency = Date.now() - interaction.createdTimestamp;
        let message;
        let collector;
        let latestResponse;
        let unregisterShutdownCleanup = () => {};

        const restartDisableTimer = () => {
            if (disableTimeout) clearTimeout(disableTimeout);

            disableTimeout = setTimeout(async () => {
                refreshDisabled = true;
                latestResponse = buildResponse(lastInteractionLatency, true);
                try {
                    await editMessage(message, latestResponse);
                } catch (error) {
                    console.error("Unable to disable the ping refresh button:", error);
                } finally {
                    collector.stop("expired");
                }
            }, disableDelay);
        };

        const buildResponse = (interactionLatency, refreshDisabled = false) => {
            const now = Date.now();
            const gatewayLatency = client.ws.ping;
            const uptime = Math.floor(process.uptime());
            const startedAt = Math.floor((now - uptime * 1000) / 1000);
            const memory = (
                process.memoryUsage().heapUsed / 1024 / 1024
            ).toFixed(1);

            let status;
            let colour;
            let indicator;

            if (interactionLatency < 100) {
                status = "Excellent";
                colour = 7909721;
                indicator = "🟢";
            } else if (interactionLatency < 200) {
                status = "Moderate";
                colour = 16632664;
                indicator = "🟡";
            } else {
                status = "Slow";
                colour = 14495300;
                indicator = "🔴";
            }

            const embed = new EmbedBuilder()
                .setTitle("🏓 Pong!")
                .setColor(colour)
                .addFields(
                    {
                        name: "Service Status",
                        value: `${indicator} ${status}`,
                        inline: true
                    },
                    {
                        name: "Performance",
                        value: `**Interaction Latency:** ${interactionLatency}ms\n**Gateway Latency:** ${gatewayLatency >= 0 ? `${Math.round(gatewayLatency)}ms` : "Unavailable"}`,
                        inline: true
                    },
                    {
                        name: "Runtime",
                        value: `**Started:** <t:${startedAt}:R>\n**Heap Memory Usage:** ${memory} MB`
                    }
                )
                .setFooter({
                    text: "System Diagnostics",
                    iconURL: logoURL
                })
                .setTimestamp(now);

            const refreshButton = new ButtonBuilder()
                .setCustomId(customId)
                .setLabel("Refresh")
                .setEmoji("🔄")
                .setStyle(ButtonStyle.Primary)
                .setDisabled(refreshDisabled);

            const row = new ActionRowBuilder().addComponents(refreshButton);

            return {
                embeds: [embed],
                components: [row]
            };
        };

        latestResponse = buildResponse(lastInteractionLatency);
        await interaction.reply({
            ...latestResponse,
            withResponse: true
        });

        message = await interaction.fetchReply();
        collector = message.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: 24 * 60 * 60 * 1000
        });

        unregisterShutdownCleanup = registerShutdownCleanup(
            "/ping",
            async () => {
                isShuttingDown = true;
                refreshDisabled = true;
                if (disableTimeout) clearTimeout(disableTimeout);
                collector.stop("shutdown");
                await disableMessageButtons(message);
            }
        );

        collector.on("end", async (_collected, reason) => {
            unregisterShutdownCleanup();
            if (disableTimeout) clearTimeout(disableTimeout);
            if (reason === "shutdown" || refreshDisabled) return;

            refreshDisabled = true;
            latestResponse = buildResponse(lastInteractionLatency, true);
            try {
                await editMessage(message, latestResponse);
            } catch (error) {
                console.error("Unable to disable the expired ping button:", error);
            }
        });

        collector.on("collect", async buttonInteraction => {
            if (isShuttingDown) return;
            if (buttonInteraction.customId !== customId) return;

            if (buttonInteraction.user.id !== interaction.user.id) {
                await buttonInteraction.reply({
                    content: "Only the person who ran `/ping` can refresh this."
                });
                return;
            }

            if (refreshDisabled) {
                await buttonInteraction.reply({
                    content: "This refresh button has expired. Run `/ping` again."
                });
                return;
            }

            refreshDisabled = false;
            lastInteractionLatency = Date.now() - buttonInteraction.createdTimestamp;
            latestResponse = buildResponse(lastInteractionLatency, false);
            await buttonInteraction.update(latestResponse);
            if (isShuttingDown) {
                latestResponse = {
                    ...latestResponse,
                    components: disableComponentButtons(latestResponse.components)
                };
                await editMessage(message, latestResponse);
                return;
            }
            restartDisableTimer();
        });
    }
};
