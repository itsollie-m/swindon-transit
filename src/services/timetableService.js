const { pool } = require("../database/index.js");
const routeNumberCollator = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base"
});

// STOP SEARCH
async function searchStops(searchTerm, limit = 10) {
    if (!searchTerm || !searchTerm.trim()) return [];

    const term = `%${searchTerm.trim()}%`;

    const [rows] = await pool.execute(
        `SELECT stop_id, stop_name, stop_lat, stop_lon
         FROM stops
         WHERE stop_name LIKE ?
         ORDER BY stop_name, stop_id
         LIMIT ?`,
        [term, limit * 5]
    );

    const grouped = new Map();

    for (const stop of rows) {
        if (!grouped.has(stop.stop_name)) {
            grouped.set(stop.stop_name, {
                name: stop.stop_name,
                locations: []
            });
        }

        grouped.get(stop.stop_name).locations.push({
            id: stop.stop_id,
            latitude: Number(stop.stop_lat),
            longitude: Number(stop.stop_lon)
        });
    }

    return [...grouped.values()].slice(0, limit);
}

// ROUTE SEARCH
async function getRoutes() {
    const [rows] = await pool.execute(
        `SELECT
            r.route_id,
            r.route_short_name,
            r.route_long_name,
            MAX(r.route_desc) AS route_desc,
            r.route_color,
            r.route_text_color,
            COUNT(DISTINCT t.trip_id) AS journey_count,
            GROUP_CONCAT(
                DISTINCT t.trip_headsign
                ORDER BY t.trip_headsign
                SEPARATOR '|||'
            ) AS destinations
         FROM routes r
         LEFT JOIN trips t ON t.route_id = r.route_id
         GROUP BY
            r.route_id,
            r.route_short_name,
            r.route_long_name,
            r.route_color,
            r.route_text_color`
    );

    return rows
        .map(row => ({
            id: row.route_id,
            number: row.route_short_name,
            name: row.route_long_name,
            description: row.route_desc,
            colour: row.route_color,
            textColour: row.route_text_color,
            journeyCount: Number(row.journey_count),
            destinations: row.destinations
                ? row.destinations.split("|||")
                : []
        }))
        .sort((a, b) => {
            const aNumeric = /^\d/.test(a.number);
            const bNumeric = /^\d/.test(b.number);

            if (aNumeric !== bNumeric) {
                return aNumeric ? -1 : 1;
            }

            return routeNumberCollator.compare(a.number, b.number)
                || a.id.localeCompare(b.id);
        });
}

async function getRouteDetails(routeNumber) {
    if (!routeNumber) {
        throw new Error("A route number is required.");
    }

    const [rows] = await pool.execute(
        `SELECT
            r.route_id,
            r.route_short_name,
            r.route_long_name,
            r.route_color,
            r.route_text_color,
            COUNT(DISTINCT t.trip_id) AS journey_count,
            GROUP_CONCAT(
                DISTINCT t.trip_headsign
                ORDER BY t.trip_headsign
                SEPARATOR '|||'
            ) AS destinations
         FROM routes r
         LEFT JOIN trips t ON t.route_id = r.route_id
         WHERE r.route_short_name = ?
         GROUP BY
            r.route_id,
            r.route_short_name,
            r.route_long_name,
            r.route_color,
            r.route_text_color`,
        [String(routeNumber)]
    );

    if (rows.length === 0) {
        return null;
    }

    const route = rows[0];

    return {
        id: route.route_id,
        number: route.route_short_name,
        name: route.route_long_name,
        colour: route.route_color,
        textColour: route.route_text_color,
        journeyCount: Number(route.journey_count),
        destinations: route.destinations
            ? route.destinations.split("|||")
            : []
    };
}

async function getRouteTimetable(routeNumber, timetableType = "weekdays") {
    const timetableDays = {
        weekdays: {
            label: "Weekdays",
            filter: "(c.monday = 1 OR c.tuesday = 1 OR c.wednesday = 1 OR c.thursday = 1 OR c.friday = 1)"
        },
        saturdays: {
            label: "Saturdays",
            filter: "c.saturday = 1"
        },
        sundays: {
            label: "Sundays & Public Holidays",
            filter: "c.sunday = 1"
        }
    };

    const selectedDays = timetableDays[timetableType];

    if (!selectedDays) {
        throw new Error("Invalid timetable type.");
    }

    if (!routeNumber) {
        throw new Error("A route number is required.");
    }

    const [rows] = await pool.execute(
        `SELECT
            t.trip_id,
            t.trip_headsign,
            t.service_id,
            c.monday,
            c.tuesday,
            c.wednesday,
            c.thursday,
            c.friday,
            c.saturday,
            c.sunday,
            origin.stop_id,
            origin.departure_time,
            s.stop_name AS origin_name
         FROM routes r
         JOIN trips t ON t.route_id = r.route_id
         JOIN calendar c ON c.service_id = t.service_id
         JOIN stop_times origin
            ON origin.trip_id = t.trip_id
            AND origin.stop_sequence = (
                SELECT MIN(first_stop.stop_sequence)
                FROM stop_times first_stop
                WHERE first_stop.trip_id = t.trip_id
            )
         JOIN stops s ON s.stop_id = origin.stop_id
         WHERE r.route_short_name = ?
         AND ${selectedDays.filter}
         ORDER BY origin.departure_time ASC`,
        [String(routeNumber)]
    );

    return {
        route: String(routeNumber),
        timetableType,
        timetableLabel: selectedDays.label,
        journeys: rows.map(row => ({
            tripId: row.trip_id,
            departureTime: formatGtfsTime(row.departure_time),
            origin: row.origin_name,
            originStopId: row.stop_id,
            destination: row.trip_headsign,
            operatingDays: [
                row.monday && "Monday",
                row.tuesday && "Tuesday",
                row.wednesday && "Wednesday",
                row.thursday && "Thursday",
                row.friday && "Friday",
                row.saturday && "Saturday",
                row.sunday && "Sunday"
            ].filter(Boolean)
        }))
    };
}

 // JOURNEY DETAILS
async function getJourneyDetails(tripId) {
    if (!tripId || !tripId.trim()) {
        throw new Error("A trip ID is required.");
    }

    const [rows] = await pool.execute(
        `SELECT
            t.trip_id,
            t.trip_headsign,
            t.direction_id,
            r.route_id,
            r.route_short_name,
            r.route_color,
            r.route_text_color,
            st.stop_sequence,
            st.stop_id,
            st.arrival_time,
            st.departure_time,
            s.stop_name,
            s.stop_lat,
            s.stop_lon
         FROM trips t
         JOIN routes r ON r.route_id = t.route_id
         JOIN stop_times st ON st.trip_id = t.trip_id
         JOIN stops s ON s.stop_id = st.stop_id
         WHERE t.trip_id = ?
         ORDER BY st.stop_sequence ASC`,
        [tripId]
    );

    if (rows.length === 0) {
        return null;
    }

    const firstStop = rows[0];
    const lastStop = rows[rows.length - 1];

    return {
        tripId: firstStop.trip_id,

        route: {
            id: firstStop.route_id,
            number: firstStop.route_short_name,
            colour: firstStop.route_color,
            textColour: firstStop.route_text_color
        },

        destination: firstStop.trip_headsign,
        direction: firstStop.direction_id,

        origin: firstStop.stop_name,
        finalStop: lastStop.stop_name,

        totalStops: rows.length,

        stops: rows.map(row => ({
            sequence: Number(row.stop_sequence),
            id: row.stop_id,
            name: row.stop_name,
            arrivalTime: formatGtfsTime(row.arrival_time),
            departureTime: formatGtfsTime(row.departure_time),
            latitude: Number(row.stop_lat),
            longitude: Number(row.stop_lon)
        }))
    };
}

// DATE UTILITIES
function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function formatGtfsTime(time) {
    if (!time) return null;

    const [hours, minutes] = time.split(":").map(Number);

    return [
        String(hours).padStart(2, "0"),
        String(minutes).padStart(2, "0")
    ].join(":");
}

function getCurrentGtfsTime(date) {
    return [
        String(date.getHours()).padStart(2, "0"),
        String(date.getMinutes()).padStart(2, "0"),
        String(date.getSeconds()).padStart(2, "0")
    ].join(":");
}

// CALENDAR
async function getActiveServices(date) {
    const dateString = formatDate(date);

    const weekdays = [
        "sunday",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday"
    ];

    const weekday = weekdays[date.getDay()];

    const [calendarRows] = await pool.execute(
        `SELECT service_id FROM calendar
         WHERE start_date <= ?
         AND end_date >= ?
         AND \`${weekday}\` = 1`,
        [dateString, dateString]
    );

    const activeServices = new Set(
        calendarRows.map(row => row.service_id)
    );

    const [exceptions] = await pool.execute(
        `SELECT service_id, exception_type
         FROM calendar_dates
         WHERE date = ?`,
        [dateString]
    );

    for (const exception of exceptions) {
        if (Number(exception.exception_type) === 1) {
            activeServices.add(exception.service_id);
        } else if (Number(exception.exception_type) === 2) {
            activeServices.delete(exception.service_id);
        }
    }

    return [...activeServices];
}

// DEPARTURES
async function getDepartures(stopId, options = {}) {
    if (!stopId) {
        throw new Error("A stop ID is required.");
    }

    const date = options.date || new Date();
    const fromTime = options.fromTime || getCurrentGtfsTime(date);
    const limit = Math.min(
        Math.max(Number(options.limit) || 20, 1),
        100
    );

    const activeServices = await getActiveServices(date);

    if (activeServices.length === 0) return [];

    const placeholders = activeServices.map(() => "?").join(", ");

    const [rows] = await pool.execute(
        `SELECT
            st.stop_id,
            st.arrival_time,
            st.departure_time,
            st.stop_sequence,
            t.trip_id,
            t.trip_headsign,
            t.direction_id,
            r.route_id,
            r.route_short_name,
            r.route_long_name,
            r.route_color,
            r.route_text_color
         FROM stop_times st
         JOIN trips t ON t.trip_id = st.trip_id
         JOIN routes r ON r.route_id = t.route_id
         WHERE st.stop_id = ?
         AND t.service_id IN (${placeholders})
         AND TIME_TO_SEC(st.departure_time) >= TIME_TO_SEC(?)
         ORDER BY TIME_TO_SEC(st.departure_time) ASC
         LIMIT ?`,
        [stopId, ...activeServices, fromTime, limit]
    );

    return rows.map(row => ({
        stopId: row.stop_id,
        tripId: row.trip_id,
        route: row.route_short_name,
        routeId: row.route_id,
        destination: row.trip_headsign,
        direction: row.direction_id,
        arrivalTime: formatGtfsTime(row.arrival_time),
        departureTime: formatGtfsTime(row.departure_time),
        routeColor: row.route_color,
        routeTextColor: row.route_text_color
    }));
}

module.exports = {
    searchStops,
    getRoutes,
    getRouteDetails,
    getRouteTimetable,
    getActiveServices,
    getDepartures,
    getJourneyDetails
};
