import { Queue, Worker, Job, ConnectionOptions } from "bullmq";
import { env } from "../config/env";
import { pool } from "../config/db";
import { broadcastEventUpdate } from "../services/sse.service";

export interface HoldExpiryJobData {
  bookingId: string;
  eventId: string;
  seatId: string;
  seatNumber: string;
  holdToken: string;
}

const QUEUE_NAME = "seat-hold-expiry";

// Parse REDIS_URL into BullMQ's plain ConnectionOptions object
function buildBullConnection(): ConnectionOptions {
  const parsed = new URL(env.REDIS_URL);
  return {
    host: parsed.hostname,
    port: Number(parsed.port) || 6379,
    username: parsed.username || undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    maxRetriesPerRequest: null,
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
  };
}

const connection = buildBullConnection();

export const holdExpiryQueue = new Queue<HoldExpiryJobData>(QUEUE_NAME, {
  connection,
});

function buildJobId(bookingId: string): string {
  // Note: BullMQ disallows colons ":" in custom jobIds, so we use hyphens
  return `hold-expiry-${bookingId}`;
}

export async function scheduleHoldExpiry(
  data: HoldExpiryJobData,
  delaySeconds: number
): Promise<void> {
  await holdExpiryQueue.add("expire-hold", data, {
    jobId: buildJobId(data.bookingId),
    delay: delaySeconds * 1000,
    removeOnComplete: true, // Keep Redis Cloud 30MB free tier clean
    removeOnFail: 50,
  });
}

export async function cancelHoldExpiry(bookingId: string): Promise<void> {
  const job = await holdExpiryQueue.getJob(buildJobId(bookingId));
  if (job) {
    await job.remove();
  }
}

async function processHoldExpiry(job: Job<HoldExpiryJobData>): Promise<void> {
  const { bookingId, eventId, seatId, seatNumber, holdToken } = job.data;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const seatResult = await client.query<{
      status: string;
      hold_token: string | null;
    }>(
      `SELECT status, hold_token
       FROM seats
       WHERE id = $1
       FOR UPDATE`,
      [seatId]
    );

    if (seatResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return;
    }

    const seat = seatResult.rows[0];

    // Safety guard: only expire if this EXACT holdToken is still holding the seat.
    // If the user already paid, cancelled, or the event was reset, do nothing!
    if (seat.status !== "HELD" || seat.hold_token !== holdToken) {
      await client.query("ROLLBACK");
      return;
    }

    await client.query(
      `UPDATE seats
       SET status = 'AVAILABLE',
           held_by = NULL,
           hold_token = NULL,
           hold_expires_at = NULL,
           version = version + 1
       WHERE id = $1`,
      [seatId]
    );

    await client.query(
      `UPDATE bookings
       SET status = 'EXPIRED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING'`,
      [bookingId]
    );

    await client.query("COMMIT");

    console.log(
      `[BullMQ Worker] Auto-expired unpaid hold on seat ${seatNumber} (booking ${bookingId})`
    );

    broadcastEventUpdate(eventId, "seat_updated", {
      eventId,
      seatNumber,
      status: "AVAILABLE",
      heldBy: null,
      holdExpiresAt: null,
      reason: "HOLD_EXPIRED",
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[BullMQ Worker] Error expiring hold:", (err as Error).message);
    throw err;
  } finally {
    client.release();
  }
}

let workerInstance: Worker<HoldExpiryJobData> | null = null;

export function startHoldExpiryWorker(): Worker<HoldExpiryJobData> {
  if (workerInstance) {
    return workerInstance;
  }

  workerInstance = new Worker<HoldExpiryJobData>(
    QUEUE_NAME,
    processHoldExpiry,
    { connection }
  );

  workerInstance.on("ready", () => {
    console.log("[BullMQ Worker] Hold-expiry worker listening on Redis Cloud");
  });

  workerInstance.on("failed", (job, err) => {
    console.error(
      `[BullMQ Worker] Job ${job?.id} failed:`,
      err.message
    );
  });

  return workerInstance;
}