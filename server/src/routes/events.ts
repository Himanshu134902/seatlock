import { Router, Request, Response } from "express";
import { pool } from "../config/db";
import { addSseClient, broadcastEventUpdate } from "../services/sse.service";

const router = Router();

// GET /api/events — list all events with live seat counts
router.get("/", async (_req: Request, res: Response): Promise<void> => {
  try {
    const result = await pool.query(`
      SELECT
        e.id,
        e.name,
        e.venue,
        e.starts_at,
        e.rows_count,
        e.cols_count,
        COUNT(s.id) FILTER (WHERE s.status = 'AVAILABLE')::int AS available_count,
        COUNT(s.id) FILTER (WHERE s.status = 'HELD')::int AS held_count,
        COUNT(s.id) FILTER (WHERE s.status = 'BOOKED')::int AS booked_count
      FROM events e
      LEFT JOIN seats s ON s.event_id = e.id
      GROUP BY e.id
      ORDER BY e.starts_at ASC
    `);

    res.json({ events: result.rows });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/events/:eventId/seats — get one event and its 100 seats (A1..J10)
router.get("/:eventId/seats", async (req: Request, res: Response): Promise<void> => {
  const eventId = String(req.params.eventId);

  try {
    const eventResult = await pool.query(
      "SELECT id, name, venue, starts_at, rows_count, cols_count FROM events WHERE id = $1",
      [eventId]
    );

    if (eventResult.rows.length === 0) {
      res.status(404).json({ error: "Event not found" });
      return;
    }

    const seatsResult = await pool.query(
      `SELECT id, seat_number, row_label, col_number, status, held_by, hold_expires_at, version
       FROM seats
       WHERE event_id = $1
       ORDER BY row_label ASC, col_number ASC`,
      [eventId]
    );

    res.json({
      event: eventResult.rows[0],
      seats: seatsResult.rows,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
// GET /api/events/:eventId/stream — real-time Server-Sent Events (SSE) stream
router.get("/:eventId/stream", (req: Request, res: Response): void => {
  const eventId = String(req.params.eventId);
  addSseClient(eventId, req, res);
});

// POST /api/events/:eventId/reset — clear bookings & reset all seats to AVAILABLE
router.post("/:eventId/reset", async (req: Request, res: Response): Promise<void> => {
  const eventId = String(req.params.eventId);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query("DELETE FROM bookings WHERE event_id = $1", [eventId]);
    const resetResult = await client.query(
      `UPDATE seats
       SET status = 'AVAILABLE',
           held_by = NULL,
           hold_token = NULL,
           hold_expires_at = NULL,
           version = 1
       WHERE event_id = $1`,
      [eventId]
    );

    await client.query("COMMIT");
    broadcastEventUpdate(eventId, "event_reset", { eventId });

    res.json({
      message: "Event reset successfully",
      seatsReset: resetResult.rowCount,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: (err as Error).message });
  } finally {
    client.release();
  }
});

export default router;