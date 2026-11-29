const { ComponentType, Routes } = require("discord.js");

const shutdownCleanups = new Set();

function serializePayload(value) {
    if (Array.isArray(value)) {
        return value.map(serializePayload);
    }

    if (value && typeof value.toJSON === "function") {
        return serializePayload(value.toJSON());
    }

    if (value && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(
            Object.entries(value).map(([key, child]) => [
                key,
                serializePayload(child)
            ])
        );
    }

    return value;
}

function disableComponentButtons(components) {
    return components.map(component => {
        const serialized = typeof component.toJSON === "function"
            ? component.toJSON()
            : component;
        const disabled = { ...serialized };

        if (disabled.type === ComponentType.Button) {
            disabled.disabled = true;
        }

        if (Array.isArray(disabled.components)) {
            disabled.components = disableComponentButtons(disabled.components);
        }

        if (disabled.accessory) {
            disabled.accessory = disableComponentButtons([
                disabled.accessory
            ])[0];
        }

        return disabled;
    });
}

function registerShutdownCleanup(label, cleanup) {
    const registration = { label, cleanup };
    shutdownCleanups.add(registration);

    return () => shutdownCleanups.delete(registration);
}

function editMessage(message, body) {
    return message.client.rest.patch(
        Routes.channelMessage(message.channelId, message.id),
        { body: serializePayload(body) }
    );
}

async function disableMessageButtons(message) {
    const route = Routes.channelMessage(message.channelId, message.id);
    const currentMessage = await message.client.rest.get(route);

    if (!Array.isArray(currentMessage.components)) {
        return;
    }

    return message.client.rest.patch(route, {
        body: {
            components: disableComponentButtons(currentMessage.components)
        }
    });
}

async function runShutdownCleanups() {
    const registrations = [...shutdownCleanups];
    console.log(
        `Disabling controls for ${registrations.length} active command message(s).`
    );
    const results = await Promise.allSettled(
        registrations.map(registration =>
            Promise.resolve().then(registration.cleanup)
        )
    );

    results.forEach((result, index) => {
        if (result.status === "rejected") {
            console.error(
                `Unable to run shutdown cleanup for ${registrations[index].label}:`,
                result.reason
            );
        } else {
            console.log(
                `Disabled controls for ${registrations[index].label}.`
            );
        }
    });

    shutdownCleanups.clear();
}

module.exports = {
    disableComponentButtons,
    disableMessageButtons,
    editMessage,
    registerShutdownCleanup,
    runShutdownCleanups
};
