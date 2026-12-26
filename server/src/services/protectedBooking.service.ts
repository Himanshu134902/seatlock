import crypto from "crypto";
import { pool } from "../config/db";
import { env } from "../config/env";
import {
  acquireSeatLock,
  buildSeatLockKey,
  releaseSeatLock,
} from "./redisLock.service";
import {
  scheduleHoldExpiry,
  cancelHoldExpiry,
} from "../workers/holdExpiry.worker";
import { broadcastEventUpdate } from "./sse.service";

export interface HoldSeatInput {
  eventId: string;
  seatNumber: string;
  userId: string;
}

export interface HoldSeatResult {
  success: boolean;
  statusCode: number;
  message: string;
  bookingId?: string;
  holdToken?: string;
  holdExpiresAt?: string;
}

export interface ConfirmBookingInput {
  bookingId: string;
  holdToken: string;
  userId: string;
  idempotencyKey: string;
}

export interface ConfirmBookingResult {
  success: boolean;
  statusCode: number;
  message: string;
  bookingId?: string;
  seatNumber?: string;
  idempotentReplay?: boolean;
}

export interface ReleaseHoldInput {
  bookingId: string;
  holdToken: string;
  userId: string;
}

export interface ReleaseHoldResult {
  success: boolean;
  statusCode: number;
  message: string;
  seatNumber?: string;
}

interface LockedSeatRow {
  id: string;
  seat_number: string;
  status: "AVAILABLE" | "HELD" | "BOOKED";
  held_by: string | null;
  hold_token: string | null;
  hold_expires_at: Date | null;
}

interface BookingRow {
  id: string;
  event_id: string;
  seat_id: string;
  user_id: string;
  status: "PENDING" | "CONFIRMED" | "EXPIRED" | "CANCELLED";
  idempotency_key: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function holdSeatProtected(
  input: HoldSeatInput
): Promise<HoldSeatResult> {
  const { eventId, userId } = input;
  const seatNumber = input.seatNumber.toUpperCase();
  const lockKey = buildSeatLockKey(eventId, seatNumber);

  // LAYER 1: Fast-fail distributed lock in Redis
  const redisLockToken = await acquireSeatLock(lockKey, 5000);
  if (!redisLockToken) {
    return {
      success: false,
      statusCode: 409,
      message: `Seat ${seatNumber} is currently being processed by another user`,
    };
  }

  const client = await pool.connect();

  try {
    // LAYER 2: ACID transaction + pessimistic row lock in PostgreSQL
    await client.query("BEGIN");

    const seatResult = await client.query<LockedSeatRow>(
      `SELECT id, seat_number, status, held_by, hold_token, hold_expires_at
       FROM seats
       WHERE event_id = $1 AND seat_number = $2
       FOR UPDATE`,
      [eventId, seatNumber]
    );

    if (seatResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 404,
        message: `Seat ${seatNumber} not found`,
      };
    }

    const seat = seatResult.rows[0];
    const isHoldExpired =
      seat.status === "HELD" &&
      seat.hold_expires_at !== null &&
      new Date(seat.hold_expires_at).getTime() <= Date.now();

    if (seat.status === "BOOKED" || (seat.status === "HELD" && !isHoldExpired)) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 409,
        message: `Seat ${seatNumber} is already ${seat.status}`,
      };
    }

    if (isHoldExpired) {
      await client.query(
        `UPDATE bookings
         SET status = 'EXPIRED', updated_at = NOW()
         WHERE seat_id = $1 AND status = 'PENDING'`,
        [seat.id]
      );
    }

    await sleep(50);

    const holdToken = crypto.randomUUID();
    const holdExpiresAt = new Date(Date.now() + env.HOLD_TTL_SECONDS * 1000);

    await client.query(
      `UPDATE seats
       SET status = 'HELD',
           held_by = $1,
           hold_token = $2,
           hold_expires_at = $3,
           version = version + 1
       WHERE id = $4`,
      [userId, holdToken, holdExpiresAt, seat.id]
    );

    const bookingResult = await client.query<{ id: string }>(
      `INSERT INTO bookings (
         event_id, seat_id, user_id, status, idempotency_key, engine_mode, hold_expires_at
       )
       VALUES ($1, $2, $3, 'PENDING', $4, 'PROTECTED', $5)
       RETURNING id`,
      [eventId, seat.id, userId, `hold-${holdToken}`, holdExpiresAt]
    );

    await client.query("COMMIT");

    const bookingId = bookingResult.rows[0].id;

    // Schedule automatic expiration in BullMQ & notify all live SSE listeners
    await scheduleHoldExpiry(
      {
        bookingId,
        eventId,
        seatId: seat.id,
        seatNumber,
        holdToken,
      },
      env.HOLD_TTL_SECONDS
    );

    broadcastEventUpdate(eventId, "seat_updated", {
      eventId,
      seatNumber,
      status: "HELD",
      heldBy: userId,
      holdExpiresAt: holdExpiresAt.toISOString(),
    });

    return {
      success: true,
      statusCode: 201,
      message: `Seat ${seatNumber} held by ${userId} for ${env.HOLD_TTL_SECONDS}s`,
      bookingId,
      holdToken,
      holdExpiresAt: holdExpiresAt.toISOString(),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await releaseSeatLock(lockKey, redisLockToken);
  }
}

export async function confirmBookingProtected(
  input: ConfirmBookingInput
): Promise<ConfirmBookingResult> {
  const { bookingId, holdToken, userId, idempotencyKey } = input;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const lookupResult = await client.query<{ seat_id: string }>(
      "SELECT seat_id FROM bookings WHERE id = $1",
      [bookingId]
    );

    if (lookupResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 404,
        message: "Booking not found",
      };
    }

    const seatId = lookupResult.rows[0].seat_id;

    const seatResult = await client.query<LockedSeatRow>(
      `SELECT id, seat_number, status, held_by, hold_token, hold_expires_at
       FROM seats
       WHERE id = $1
       FOR UPDATE`,
      [seatId]
    );

    const seat = seatResult.rows[0];

    const bookingResult = await client.query<BookingRow>(
      `SELECT id, event_id, seat_id, user_id, status, idempotency_key
       FROM bookings
       WHERE id = $1`,
      [bookingId]
    );

    const booking = bookingResult.rows[0];

    // LAYER 3: Idempotency check
    if (
      booking.status === "CONFIRMED" &&
      booking.idempotency_key === idempotencyKey &&
      booking.user_id === userId
    ) {
      await client.query("COMMIT");
      return {
        success: true,
        statusCode: 200,
        message: `Seat ${seat.seat_number} already confirmed (idempotent replay)`,
        bookingId: booking.id,
        seatNumber: seat.seat_number,
        idempotentReplay: true,
      };
    }

    if (booking.status !== "PENDING") {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 409,
        message: `Booking cannot be confirmed because its status is ${booking.status}`,
      };
    }

    const isExpired =
      seat.hold_expires_at !== null &&
      new Date(seat.hold_expires_at).getTime() <= Date.now();

    if (isExpired) {
      await client.query(
        `UPDATE seats
         SET status = 'AVAILABLE', held_by = NULL, hold_token = NULL, hold_expires_at = NULL, version = version + 1
         WHERE id = $1`,
        [seat.id]
      );
      await client.query(
        `UPDATE bookings
         SET status = 'EXPIRED', updated_at = NOW()
         WHERE id = $1`,
        [booking.id]
      );
      await client.query("COMMIT");

      broadcastEventUpdate(booking.event_id, "seat_updated", {
        eventId: booking.event_id,
        seatNumber: seat.seat_number,
        status: "AVAILABLE",
        heldBy: null,
        holdExpiresAt: null,
        reason: "HOLD_EXPIRED",
      });

      return {
        success: false,
        statusCode: 410,
        message: `Hold for seat ${seat.seat_number} has expired`,
      };
    }

    if (
      seat.status !== "HELD" ||
      seat.held_by !== userId ||
      seat.hold_token !== holdToken
    ) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 403,
        message: "Invalid hold token or seat is not held by this user",
      };
    }

    await client.query(
      `UPDATE seats
       SET status = 'BOOKED',
           hold_token = NULL,
           hold_expires_at = NULL,
           version = version + 1
       WHERE id = $1`,
      [seat.id]
    );

    await client.query(
      `UPDATE bookings
       SET status = 'CONFIRMED',
           idempotency_key = $1,
           hold_expires_at = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [idempotencyKey, booking.id]
    );

    await client.query("COMMIT");

    // Cancel the pending expiry timer & notify all live SSE listeners
    await cancelHoldExpiry(booking.id);

    broadcastEventUpdate(booking.event_id, "seat_updated", {
      eventId: booking.event_id,
      seatNumber: seat.seat_number,
      status: "BOOKED",
      heldBy: userId,
      holdExpiresAt: null,
    });

    return {
      success: true,
      statusCode: 200,
      message: `Seat ${seat.seat_number} confirmed for ${userId}`,
      bookingId: booking.id,
      seatNumber: seat.seat_number,
      idempotentReplay: false,
    };
  } catch (err) {
    await client.query("ROLLBACK");

    const pgErr = err as { code?: string };
    if (pgErr.code === "23505") {
      return {
        success: false,
        statusCode: 409,
        message: "This idempotencyKey was already used for another booking",
      };
    }

    throw err;
  } finally {
    client.release();
  }
}

export async function releaseSeatHold(
  input: ReleaseHoldInput
): Promise<ReleaseHoldResult> {
  const { bookingId, holdToken, userId } = input;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const lookupResult = await client.query<{ seat_id: string }>(
      "SELECT seat_id FROM bookings WHERE id = $1",
      [bookingId]
    );

    if (lookupResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 404,
        message: "Booking not found",
      };
    }

    const seatId = lookupResult.rows[0].seat_id;

    const seatResult = await client.query<LockedSeatRow>(
      `SELECT id, seat_number, status, held_by, hold_token, hold_expires_at
       FROM seats
       WHERE id = $1
       FOR UPDATE`,
      [seatId]
    );

    const seat = seatResult.rows[0];

    const bookingResult = await client.query<BookingRow>(
      `SELECT id, event_id, seat_id, user_id, status, idempotency_key
       FROM bookings
       WHERE id = $1`,
      [bookingId]
    );

    const booking = bookingResult.rows[0];

    if (
      booking.status !== "PENDING" ||
      seat.status !== "HELD" ||
      seat.held_by !== userId ||
      seat.hold_token !== holdToken
    ) {
      await client.query("ROLLBACK");
      return {
        success: false,
        statusCode: 403,
        message: "Cannot release hold: invalid hold token, user, or booking state",
      };
    }

    await client.query(
      `UPDATE seats
       SET status = 'AVAILABLE',
           held_by = NULL,
           hold_token = NULL,
           hold_expires_at = NULL,
           version = version + 1
       WHERE id = $1`,
      [seat.id]
    );

    await client.query(
      `UPDATE bookings
       SET status = 'CANCELLED', updated_at = NOW()
       WHERE id = $1`,
      [booking.id]
    );

    await client.query("COMMIT");

    await cancelHoldExpiry(booking.id);

    broadcastEventUpdate(booking.event_id, "seat_updated", {
      eventId: booking.event_id,
      seatNumber: seat.seat_number,
      status: "AVAILABLE",
      heldBy: null,
      holdExpiresAt: null,
      reason: "HOLD_RELEASED",
    });

    return {
      success: true,
      statusCode: 200,
      message: `Hold on seat ${seat.seat_number} released`,
      seatNumber: seat.seat_number,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}