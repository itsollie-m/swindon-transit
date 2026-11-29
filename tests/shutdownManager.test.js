const test = require("node:test");
const assert = require("node:assert/strict");
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    SectionBuilder,
    TextDisplayBuilder
} = require("discord.js");
const {
    disableComponentButtons,
    disableMessageButtons,
    editMessage,
    registerShutdownCleanup,
    runShutdownCleanups
} = require("../src/discord/shutdownManager");
const { Routes } = require("discord.js");

test("shutdown disables buttons in action rows and section accessories", () => {
    const components = [
        new ContainerBuilder()
            .addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent("Route")
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId("view")
                            .setLabel("View")
                            .setStyle(ButtonStyle.Secondary)
                    )
            )
            .addActionRowComponents(
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId("next")
                        .setLabel("Next")
                        .setStyle(ButtonStyle.Secondary)
                )
            )
    ];

    const disabled = disableComponentButtons(components);
    const serialized = disabled[0];
    const section = serialized.components.find(
        component => component.type === 9
    );
    const actionRow = serialized.components.find(
        component => component.type === 1
    );

    assert.equal(section.accessory.disabled, true);
    assert.equal(actionRow.components[0].disabled, true);
    assert.notEqual(
        components[0].toJSON().components[0].accessory.disabled,
        true
    );
});

test("shutdown runs registered cleanup handlers", async () => {
    let cleanupRan = false;
    registerShutdownCleanup("test", async () => {
        cleanupRan = true;
    });

    await runShutdownCleanups();

    assert.equal(cleanupRan, true);
});

test("message updates use REST without requiring a cached channel", async () => {
    let request;
    const message = {
        channelId: "channel-id",
        id: "message-id",
        client: {
            rest: {
                patch: async (route, options) => {
                    request = { route, options };
                }
            }
        }
    };
    const body = {
        components: [
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("reload")
                    .setLabel("Reload")
                    .setStyle(ButtonStyle.Secondary)
            )
        ]
    };

    await editMessage(message, body);

    assert.equal(
        request.route,
        Routes.channelMessage("channel-id", "message-id")
    );
    assert.equal(request.options.body.components[0].components[0].custom_id, "reload");
});

test("shutdown fetches the latest message components before disabling them", async () => {
    const currentComponents = [
        new ContainerBuilder()
            .addActionRowComponents(
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId("previous")
                        .setLabel("Previous")
                        .setStyle(ButtonStyle.Secondary)
                )
            )
            .toJSON()
    ];
    const requests = [];
    const message = {
        channelId: "channel-id",
        id: "message-id",
        client: {
            rest: {
                get: async route => {
                    requests.push({ method: "get", route });
                    return { components: currentComponents };
                },
                patch: async (route, options) => {
                    requests.push({ method: "patch", route, options });
                }
            }
        }
    };

    await disableMessageButtons(message);

    assert.deepEqual(
        requests.map(request => request.method),
        ["get", "patch"]
    );
    assert.equal(requests[1].options.body.components[0].components[0].components[0].disabled, true);
});
