const BASE_URL = "http://localhost:5000";
const TARGET_SEAT = "A1";
const CONCURRENT_USERS = 20;

const mode = process.argv[2] === "protected" ? "protected" : "naive";

interface EventSummary {
  id: string;
  name: string;
}

interface BookingAttempt {
  userId: string;
  status: number;
  message: string;
  bookingId?: string;
  holdToken?: string;
}

interface AuditResponse {
  totalConfirmedBookings: number;
  uniqueSeatsBooked: number;
  doubleBookingCount: number;
  conflictedSeats: {
    seat_number: string;
    booking_count: number;
    users: string[];
  }[];
}

async function runRaceTest(): Promise<void> {
  const eventsRes = await fetch(`${BASE_URL}/api/events`);
  const eventsData = (await eventsRes.json()) as { events: EventSummary[] };
  const event = eventsData.events[0];

  if (!event) {
    console.error("No events found. Run `npm run db:seed` first.");
    return;
  }

  console.log(`\n=== SeatLock Race Test [${mode.toUpperCase()} MODE] ===`);
  console.log(`Target Event: ${event.name}`);
  console.log("Resetting event to 100 clean AVAILABLE seats...");

  await fetch(`${BASE_URL}/api/events/${event.id}/reset`, {
    method: "POST",
  });

  const endpoint =
    mode === "protected" ? "/api/bookings/hold" : "/api/bookings/naive";

  console.log(
    `Firing ${CONCURRENT_USERS} simultaneous POST ${endpoint} requests for seat ${TARGET_SEAT}...\n`
  );

  const requests: Promise<BookingAttempt>[] = Array.from(
    { length: CONCURRENT_USERS },
    async (_, index): Promise<BookingAttempt> => {
      const userId = `user-${index + 1}`;
      const res = await fetch(`${BASE_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: event.id,
          seatNumber: TARGET_SEAT,
          userId,
        }),
      });

      const data = (await res.json()) as {
        message?: string;
        error?: string;
        bookingId?: string;
        holdToken?: string;
      };

      return {
        userId,
        status: res.status,
        message: data.message ?? data.error ?? "Unknown response",
        bookingId: data.bookingId,
        holdToken: data.holdToken,
      };
    }
  );

  const results = await Promise.all(requests);

  const succeeded = results.filter((r) => r.status === 201);
  const rejected = results.filter((r) => r.status === 409);
  const errors = results.filter((r) => r.status !== 201 && r.status !== 409);

  console.log("--- Step 1: Concurrent Attack Results ---");
  console.log(`201 Winners:            ${succeeded.length}`);
  console.log(`409 Conflict (Blocked): ${rejected.length}`);
  console.log(`Other Errors:           ${errors.length}`);

  // In protected mode, confirm the single winner AND test idempotent retry
  if (mode === "protected" && succeeded.length > 0) {
    const winner = succeeded[0];
    const idempotencyKey = `pay-test-${winner.bookingId}`;

    console.log(`\n--- Step 2: Confirming Winner (${winner.userId}) + Idempotency Test ---`);

    const confirmPayload = JSON.stringify({
      bookingId: winner.bookingId,
      holdToken: winner.holdToken,
      userId: winner.userId,
      idempotencyKey,
    });

    const firstConfirm = await fetch(`${BASE_URL}/api/bookings/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: confirmPayload,
    });
    console.log("1st Confirm:", firstConfirm.status, await firstConfirm.json());

    // Simulate a double-click / network retry with the EXACT SAME idempotencyKey
    const retryConfirm = await fetch(`${BASE_URL}/api/bookings/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: confirmPayload,
    });
    console.log("2nd Confirm (Retry):", retryConfirm.status, await retryConfirm.json());
  }

  const auditRes = await fetch(`${BASE_URL}/api/bookings/audit/${event.id}`);
  const audit = (await auditRes.json()) as AuditResponse;

  console.log("\n--- PostgreSQL Audit Report ---");
  console.log(`Total Confirmed Bookings: ${audit.totalConfirmedBookings}`);
  console.log(`Unique Seats Booked:      ${audit.uniqueSeatsBooked}`);
  console.log(`Double-Bookings Created:  ${audit.doubleBookingCount}`);
  console.log("Conflicted Seats:", JSON.stringify(audit.conflictedSeats, null, 2));
}

runRaceTest().catch((err) => {
  console.error("Race test failed:", (err as Error).message);
});