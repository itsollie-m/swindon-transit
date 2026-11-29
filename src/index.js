require("dotenv").config();

const client = require("./discord/client");
const { loadCommands } = require("./discord/commandHandler");
const { loadEvents } = require("./discord/eventHandler");
const { closePool } = require("./database");
const { runShutdownCleanups } = require("./discord/shutdownManager");

const SHUTDOWN_TIMEOUT = 30 * 1000;
let shutdownPromise;

function shutdown(signal) {
    if (!shutdownPromise) {
        const keepAlive = setInterval(() => {}, 1000);
        let timeout;

        shutdownPromise = (async () => {
            try {
                console.log(`Received ${signal}; disabling interactive controls.`);

                const cleanupsCompleted = await Promise.race([
                    runShutdownCleanups().then(() => true),
                    new Promise(resolve => {
                        timeout = setTimeout(
                            () => resolve(false),
                            SHUTDOWN_TIMEOUT
                        );
                    })
                ]);

                if (!cleanupsCompleted) {
                    console.error(
                        "Interactive control cleanup timed out; continuing shutdown."
                    );
                    process.exitCode = 1;
                }

                client.destroy();
                await closePool();

                if (signal === "SIGUSR2") {
                    process.kill(process.pid, signal);
                }
            } finally {
                clearInterval(keepAlive);
                clearTimeout(timeout);
            }
        })();
    }

    return shutdownPromise;
}

function handleShutdownSignal(signal) {
    shutdown(signal).catch(error => {
        console.error("Graceful shutdown failed:", error);
        client.destroy();
        process.exitCode = 1;
    });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => handleShutdownSignal(signal));
}

if (process.platform === "win32") {
    process.once("SIGBREAK", () => handleShutdownSignal("SIGBREAK"));
} else {
    process.once("SIGUSR2", () => handleShutdownSignal("SIGUSR2"));
}

async function start() {
    try {
        console.log("================================");
        console.log("       SWINDON TRANSIT");
        console.log("================================");

        // Load application commands
        await loadCommands(client);

        // Register Discord events
        loadEvents(client);

        // Connect to Discord
        await client.login(process.env.DISCORD_TOKEN);

    } catch (error) {
        console.error("Failed to start Swindon Transit:", error);
        process.exitCode = 1;
    }
}

start();
