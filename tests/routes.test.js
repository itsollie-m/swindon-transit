require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");

const { pool } = require("../src/database/index.js");
const { getRoutes } = require("../src/services/timetableService");

test("All 58 routes are returned", async () => {
    const routes = await getRoutes();

    assert.equal(routes.length, 58);
});

test("Every route has a route number", async () => {
    const routes = await getRoutes();

    for (const route of routes) {
        assert.ok(route.number);
    }
});

test("Every route includes its database description field", async () => {
    const routes = await getRoutes();

    for (const route of routes) {
        assert.ok(Object.hasOwn(route, "description"));
    }
});

test("Every route has a journey count", async () => {
    const routes = await getRoutes();

    for (const route of routes) {
        assert.ok(Number.isInteger(route.journeyCount));
        assert.ok(route.journeyCount >= 0);
    }
});

test("Route 16 is included in the results", async () => {
    const routes = await getRoutes();

    const route16 = routes.find(
        route => route.number === "16"
    );

    assert.ok(route16);
    assert.equal(route16.id, "TDTR:16");
});

test("Route numbers are unique", async () => {
    const routes = await getRoutes();

    const routeNumbers = routes.map(route => route.number);

    assert.equal(
        new Set(routeNumbers).size,
        routeNumbers.length
    );
});

test("Routes sort numerically first and alphabetically after", async () => {
    const routes = await getRoutes();
    const routeNumbers = routes.map(route => route.number);

    assert.ok(routeNumbers.indexOf("9") < routeNumbers.indexOf("11"));
    assert.ok(routeNumbers.indexOf("11") < routeNumbers.indexOf("C1"));
    assert.ok(routeNumbers.indexOf("C2") < routeNumbers.indexOf("C10"));
});

test.after(async () => {
    await pool.end();
});
