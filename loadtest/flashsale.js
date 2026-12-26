import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";

// 409 Conflict is expected behavior during a flash sale — only 5xx/timeouts are real failures
http.setResponseCallback(http.expectedStatuses(200, 201, 409));

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";
const MODE = (__ENV.MODE || "protected").toLowerCase(); // "naive" or "protected"
const HOT_SEATS = (__ENV.SEATS || "A1,A2,A3,A4,A5").split(",");
const VUS = Number(__ENV.VUS || 50);

// Custom business metrics shown in the final k6 summary
const winnersCount = new Counter("seatlock_winners");
const conflictsCount = new Counter("seatlock_conflicts_409");
const unexpectedErrors = new Counter("seatlock_unexpected_errors");

export const options = {
  scenarios: {
    flash_sale_drop: {
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1, // All 50 VUs fire simultaneously at t = 0
      maxDuration: "60s",
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    seatlock_unexpected_errors: ["count==0"],
  },
};

// Runs ONCE before the 50 VUs launch: pick Event #1 and reset all 100 seats
export function setup() {
  const eventsRes = http.get(`${BASE_URL}/api/events`);
  const eventsBody = eventsRes.json();
  const event = eventsBody.events[0];

  if (!event) {
    throw new Error("No events found. Run `npm run db:seed` first.");
  }

  http.post(`${BASE_URL}/api/events/${event.id}/reset`);

  console.log(
    `\n[k6 Setup] Mode=${MODE.toUpperCase()} | VUs=${VUS} | Hot Seats=${HOT_SEATS.join(",")} | Event=${event.name}`
  );

  return { eventId: event.id, eventName: event.name };
}

// Runs in parallel across all 50 virtual users
export default function (data) {
  const seatNumber = HOT_SEATS[(__VU - 1) % HOT_SEATS.length];
  const userId = `k6-vu-${__VU}`;
  const headers = { "Content-Type": "application/json" };

  if (MODE === "naive") {
    const res = http.post(
      `${BASE_URL}/api/bookings/naive`,
      JSON.stringify({ eventId: data.eventId, seatNumber, userId }),
      { headers }
    );

    if (res.status === 201) {
      winnersCount.add(1);
    } else if (res.status === 409) {
      conflictsCount.add(1);
    } else {
      unexpectedErrors.add(1);
    }

    check(res, {
      "naive responded 201 or 409": (r) => r.status === 201 || r.status === 409,
    });
    return;
  }

  // PROTECTED MODE — Step 1: Attempt to acquire Redis + Postgres row lock hold
  const holdRes = http.post(
    `${BASE_URL}/api/bookings/hold`,
    JSON.stringify({ eventId: data.eventId, seatNumber, userId }),
    { headers }
  );

  if (holdRes.status === 409) {
    conflictsCount.add(1);
    check(holdRes, { "protected blocked duplicate with 409": (r) => r.status === 409 });
    return;
  }

  if (holdRes.status !== 201) {
    unexpectedErrors.add(1);
    return;
  }

  // PROTECTED MODE — Step 2: Winner confirms payment with an idempotency key
  const holdBody = holdRes.json();
  const confirmRes = http.post(
    `${BASE_URL}/api/bookings/confirm`,
    JSON.stringify({
      bookingId: holdBody.bookingId,
      holdToken: holdBody.holdToken,
      userId,
      idempotencyKey: `k6-confirm-${holdBody.bookingId}`,
    }),
    { headers }
  );

  if (confirmRes.status === 200) {
    winnersCount.add(1);
  } else {
    unexpectedErrors.add(1);
  }

  check(confirmRes, {
    "protected winner confirmed 200": (r) => r.status === 200,
  });
}

// Runs ONCE after all 50 VUs finish: audit PostgreSQL for double-bookings
export function teardown(data) {
  const auditRes = http.get(`${BASE_URL}/api/bookings/audit/${data.eventId}`);
  const audit = auditRes.json();

  console.log("\n==========================================");
  console.log(`POSTGRESQL AUDIT REPORT [${MODE.toUpperCase()} MODE]`);
  console.log("==========================================");
  console.log(`Hot Seats Targeted:       ${HOT_SEATS.length} (${HOT_SEATS.join(", ")})`);
  console.log(`Total Confirmed Bookings: ${audit.totalConfirmedBookings}`);
  console.log(`Unique Seats Booked:      ${audit.uniqueSeatsBooked}`);
  console.log(`Double-Bookings Created:  ${audit.doubleBookingCount}`);
  if (audit.conflictedSeats.length > 0) {
    console.log(`Conflicted Seats:         ${JSON.stringify(audit.conflictedSeats)}`);
  }
  console.log("==========================================\n");
}