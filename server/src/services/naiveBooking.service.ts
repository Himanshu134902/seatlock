import crypto from "crypto";
import { pool } from "../config/db";
import { broadcastEventUpdate } from "./sse.service";

export interface NaiveBookingInput {
  eventId: string;
  seatNumber: string;
  userId: string;
}

export interface NaiveBookingResult {
  success: boolean;
  statusCode: number;
  message: string;
  bookingId?: string;
}

interface SeatRow {
  id: string;
  seat_number: string;
  status: string;
}

// Helper to simulate realistic payment / network processing delay (in ms)
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function bookSeatNaive(
  input: NaiveBookingInput
): Promise<NaiveBookingResult> {
  const { eventId, seatNumber, userId } = input;

  // 1. READ: Fetch current seat status WITHOUT any lock or transaction
  const seatResult = await pool.query<SeatRow>(
    `SELECT id, seat_number, status
     FROM seats
     WHERE event_id = $1 AND seat_number = $2`,
    [eventId, seatNumber]
  );

  if (seatResult.rows.length === 0) {
    return {
      success: false,
      statusCode: 404,
      message: `Seat ${seatNumber} not found`,
    };
  }

  const seat = seatResult.rows[0];

  // 2. CHECK: Validate availability in Node.js memory (stale under concurrency!)
  if (seat.status !== "AVAILABLE") {
    return {
      success: false,
      statusCode: 409,
      message: `Seat ${seatNumber} is already ${seat.status}`,
    };
  }

  // Simulate 50ms of real-world work (e.g., validating cart / calling payment gateway)
  await sleep(50);

  // 3. WRITE: Mark seat BOOKED and insert a CONFIRMED booking
  await pool.query(
    `UPDATE seats
     SET status = 'BOOKED', held_by = $1, version = version + 1
     WHERE id = $2`,
    [userId, seat.id]
  );

  const bookingResult = await pool.query<{ id: string }>(
    `INSERT INTO bookings (event_id, seat_id, user_id, status, idempotency_key, engine_mode)
     VALUES ($1, $2, $3, 'CONFIRMED', $4, 'NAIVE')
     RETURNING id`,
    [eventId, seat.id, userId, `naive-${crypto.randomUUID()}`]
  );

  broadcastEventUpdate(eventId, "seat_updated", {
    eventId,
    seatNumber,
    status: "BOOKED",
    heldBy: userId,
    holdExpiresAt: null,
    mode: "NAIVE",
  });
  return {
    success: true,
    statusCode: 201,
    message: `Seat ${seatNumber} booked by ${userId} (NAIVE mode)`,
    bookingId: bookingResult.rows[0].id,
  };
}