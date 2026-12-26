import express, { Request, Response } from "express";
import cors from "cors";
import { env } from "./config/env";
import { pool } from "./config/db";
import { redis } from "./config/redis";
import eventsRouter from "./routes/events";
import bookingsRouter from "./routes/bookings";
import { startHoldExpiryWorker } from "./workers/holdExpiry.worker";

const app = express();

app.use(cors());
app.use(express.json());

// Lightweight keep-alive endpoint (intentionally skips DB/Redis to avoid waking Neon)
app.get("/api/ping", (_req: Request, res: Response) => {
  res.status(200).json({
    ok: true,
    service: "seatlock-api",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/health", async (_req: Request, res: Response) => {
  const health = {
    status: "ok",
    timestamp: new Date().toISOString(),
    postgres: "disconnected",
    redis: "disconnected",
  };

  try {
    const pgStart = Date.now();
    await pool.query("SELECT 1");
    health.postgres = `connected (${Date.now() - pgStart}ms)`;
  } catch (err) {
    health.status = "degraded";
    health.postgres = `error: ${(err as Error).message}`;
  }

  try {
    const redisStart = Date.now();
    const pong = await redis.ping();
    health.redis =
      pong === "PONG" ? `connected (${Date.now() - redisStart}ms)` : "unexpected";
  } catch (err) {
    health.status = "degraded";
    health.redis = `error: ${(err as Error).message}`;
  }

  const statusCode = health.status === "ok" ? 200 : 503;
  res.status(statusCode).json(health);
});

app.use("/api/events", eventsRouter);
app.use("/api/bookings", bookingsRouter);

app.listen(env.PORT, () => {
  console.log(`[SeatLock] Server running on http://localhost:${env.PORT}`);
  startHoldExpiryWorker();
});