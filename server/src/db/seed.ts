import { pool } from "../config/db";

interface SeedEvent {
  name: string;
  venue: string;
  hoursFromNow: number;
}

const SAMPLE_EVENTS: SeedEvent[] = [
  {
    name: "Interstellar — IMAX 7:30 PM",
    venue: "PVR IMAX, Screen 1",
    hoursFromNow: 4,
  },
  {
    name: "Dune: Part Two — Dolby Atmos",
    venue: "INOX Insignia, Audi 3",
    hoursFromNow: 7,
  },
  {
    name: "Coldplay Live — Music of the Spheres",
    venue: "DY Patil Stadium, Section A",
    hoursFromNow: 48,
  },
];

const ROWS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

async function seedDatabase(): Promise<void> {
  const client = await pool.connect();

  try {
    const existing = await client.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM events"
    );

    if (Number(existing.rows[0].count) > 0) {
      console.log("[DB Seed] Events already exist. Skipping seed.");
      return;
    }

    await client.query("BEGIN");

    for (const ev of SAMPLE_EVENTS) {
      const startsAt = new Date(Date.now() + ev.hoursFromNow * 60 * 60 * 1000);

      const eventResult = await client.query<{ id: string }>(
        `INSERT INTO events (name, venue, starts_at, rows_count, cols_count)
         VALUES ($1, $2, $3, 10, 10)
         RETURNING id`,
        [ev.name, ev.venue, startsAt]
      );

      const eventId = eventResult.rows[0].id;

      // Batch all 100 seats into a single INSERT per event (fast over cloud DB)
      const values: (string | number)[] = [];
      const placeholders: string[] = [];
      let paramIndex = 1;

      for (const rowLabel of ROWS) {
        for (let col = 1; col <= 10; col++) {
          const seatNumber = `${rowLabel}${col}`;
          placeholders.push(
            `($${paramIndex}, $${paramIndex + 1}, $${paramIndex + 2}, $${paramIndex + 3})`
          );
          values.push(eventId, seatNumber, rowLabel, col);
          paramIndex += 4;
        }
      }

      await client.query(
        `INSERT INTO seats (event_id, seat_number, row_label, col_number)
         VALUES ${placeholders.join(", ")}`,
        values
      );

      console.log(`[DB Seed] Created "${ev.name}" with 100 seats.`);
    }

    await client.query("COMMIT");
    console.log("[DB Seed] Seeding complete (3 events, 300 seats).");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[DB Seed] Failed, rolled back:", (err as Error).message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

seedDatabase();