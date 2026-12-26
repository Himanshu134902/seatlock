import { Router, Request, Response } from "express";
import { pool } from "../config/db";
import { bookSeatNaive } from "../services/naiveBooking.service";
import {
  holdSeatProtected,releaseSeatHold,
  confirmBookingProtected,
} from "../services/protectedBooking.service";

const router = Router();

// POST /api/bookings/naive — intentionally unsafe booking endpoint
router.post("/naive", async (req: Request, res: Response): Promise<void> => {
  const { eventId, seatNumber, userId } = req.body as {
    eventId?: string;
    seatNumber?: string;
    userId?: string;
  };

  if (!eventId || !seatNumber || !userId) {
    res.status(400).json({
      error: "eventId, seatNumber, and userId are required",
    });
    return;
  }

  try {
    const result = await bookSeatNaive({
      eventId,
      seatNumber: seatNumber.toUpperCase(),
      userId,
    });

    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/bookings/hold — protected Step 1 (Redis lock + Postgres FOR UPDATE)
router.post("/hold", async (req: Request, res: Response): Promise<void> => {
  const { eventId, seatNumber, userId } = req.body as {
    eventId?: string;
    seatNumber?: string;
    userId?: string;
  };

  if (!eventId || !seatNumber || !userId) {
    res.status(400).json({
      error: "eventId, seatNumber, and userId are required",
    });
    return;
  }

  try {
    const result = await holdSeatProtected({
      eventId,
      seatNumber: seatNumber.toUpperCase(),
      userId,
    });

    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/bookings/confirm — protected Step 2 (holdToken + idempotencyKey)
router.post("/confirm", async (req: Request, res: Response): Promise<void> => {
  const { bookingId, holdToken, userId, idempotencyKey } = req.body as {
    bookingId?: string;
    holdToken?: string;
    userId?: string;
    idempotencyKey?: string;
  };

  // Also allow standard HTTP header: Idempotency-Key
  const resolvedKey = idempotencyKey || req.header("Idempotency-Key");

  if (!bookingId || !holdToken || !userId || !resolvedKey) {
    res.status(400).json({
      error:
        "bookingId, holdToken, userId, and idempotencyKey (or Idempotency-Key header) are required",
    });
    return;
  }

  try {
    const result = await confirmBookingProtected({
      bookingId,
      holdToken,
      userId,
      idempotencyKey: resolvedKey,
    });

    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
// POST /api/bookings/release — cancel a seat hold early
router.post("/release", async (req: Request, res: Response): Promise<void> => {
  const { bookingId, holdToken, userId } = req.body as {
    bookingId?: string;
    holdToken?: string;
    userId?: string;
  };

  if (!bookingId || !holdToken || !userId) {
    res.status(400).json({
      error: "bookingId, holdToken, and userId are required",
    });
    return;
  }

  try {
    const result = await releaseSeatHold({
      bookingId,
      holdToken,
      userId,
    });

    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
// GET /api/bookings/audit/:eventId — detect double-bookings in PostgreSQL
router.get("/audit/:eventId", async (req: Request, res: Response): Promise<void> => {
  const eventId = String(req.params.eventId);

  try {
    const summaryResult = await pool.query<{
      total_confirmed_bookings: number;
      unique_seats_booked: number;
    }>(
      `SELECT
         COUNT(*)::int AS total_confirmed_bookings,
         COUNT(DISTINCT seat_id)::int AS unique_seats_booked
       FROM bookings
       WHERE event_id = $1 AND status = 'CONFIRMED'`,
      [eventId]
    );

    const duplicatesResult = await pool.query<{
      seat_number: string;
      booking_count: number;
      users: string[];
    }>(
      `SELECT
         s.seat_number,
         COUNT(b.id)::int AS booking_count,
         ARRAY_AGG(b.user_id) AS users
       FROM bookings b
       JOIN seats s ON s.id = b.seat_id
       WHERE b.event_id = $1 AND b.status = 'CONFIRMED'
       GROUP BY s.seat_number
       HAVING COUNT(b.id) > 1`,
      [eventId]
    );

    const summary = summaryResult.rows[0];
    const doubleBookings =
      summary.total_confirmed_bookings - summary.unique_seats_booked;

    res.json({
      eventId,
      totalConfirmedBookings: summary.total_confirmed_bookings,
      uniqueSeatsBooked: summary.unique_seats_booked,
      doubleBookingCount: doubleBookings,
      conflictedSeats: duplicatesResult.rows,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;