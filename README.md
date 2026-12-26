# SeatLock — High-Concurrency Ticket & Seat Booking Engine

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat&logo=redis&logoColor=white)](https://redis.io/)
[![Grafana k6](https://img.shields.io/badge/Grafana_k6-7D64FF?style=flat&logo=k6&logoColor=white)](https://k6.io/)

**SeatLock** is a full-stack, high-concurrency seat reservation engine built to demonstrate and eliminate flash-sale race conditions. It lets anyone trigger concurrent contention directly from the browser—comparing an unprotected **Naive** booking path against a 3-layer **Protected** concurrency engine backed by **Redis**, **PostgreSQL**, **BullMQ**, and **Server-Sent Events (SSE)**—with live PostgreSQL audit verification.

🔗 **Live App:** [https://seatlock-app.vercel.app/](https://seatlock-app.vercel.app/)  
🩺 **Live API Health:** [seatlock-api-p2th.onrender.com/api/health](https://seatlock-api-p2th.onrender.com/api/health) *(Render free tier may take ~30s on first cold start)*

<!-- Drop a screenshot or 10-second GIF of the live 10x10 grid + simulator here -->
![SeatLock Demo](./docs/demo.png)

---

## Flash-Sale Benchmark Results (`Grafana k6`)

Stress-tested with [`loadtest/flashsale.js`](./loadtest/flashsale.js) firing **50 concurrent virtual users (VUs)** simultaneously at **5 hot seats**:

| Metric | `NAIVE` Mode (No Locking) | `PROTECTED` Mode (3-Layer Defense) | Impact |
| :--- | :---: | :---: | :--- |
| **Confirmed Bookings** | 50 | **5** | Exact inventory match |
| **Double-Bookings** | **45** | **0** | **100% race conditions eliminated** |
| **Fail-Fast Blocks (`HTTP 409`)** | 0 | **45** | Contention shed at Redis before hitting DB |
| **Median Response Latency** | ~1.5s | **~127ms** | **~6x–12x faster under contention** |

---

## System Architecture

```text
  [ React + Vite + Tailwind UI ]
     │  ▲
     │  │  Live Seat Sync (Server-Sent Events / SSE, X-Accel-Buffering: no)
     ▼  │
  [ Express + TypeScript API ] ──────────────────────────┐
     │                                                   │
     ├──► Layer 1: Redis Distributed Lock                │
     │      SET lock:seat:<id> <token> NX PX <ttl>       │
     │      • Contended requests fail fast (HTTP 409)    │
     │      • Atomic Lua script verifies token on unlock │
     │                                                   │
     ├──► Layer 2: PostgreSQL (Neon) ACID Transaction    │
     │      BEGIN ──► SELECT ... FOR UPDATE              │
     │      • Enforces single source of truth            │
     │      • Payment idempotency keys guard retries     │
     │                                                   │
     └──► Layer 3: BullMQ Delayed Job Queue (Redis)      ▼
            • Schedules hold-expiry job (HOLD_TTL_SECONDS)
            • Auto-releases unpaid holds & broadcasts via SSE
```

---

## How the 3-Layer Concurrency Defense Works

1. **Redis Distributed Locks with Atomic Lua Release (`redisLock.service.ts`)**  
   Incoming hold requests first compete for a per-seat Redis key using `SET ... NX PX`. Losing requests are rejected immediately with `HTTP 409`, protecting PostgreSQL from connection-pool saturation during flash sales. Unlocking executes a server-side Lua script that checks lock ownership (`GET key == token`) before calling `DEL`, preventing a slow request from accidentally releasing another caller's lock.

2. **PostgreSQL Pessimistic Row Locking (`protectedBooking.service.ts`)**  
   Redis is treated as an optimization layer, not the sole authority. Inside a PostgreSQL transaction, the target seat row is locked with `SELECT ... FOR UPDATE`. Even if Redis restarts or drops a key mid-flight, PostgreSQL's ACID row lock guarantees zero double-bookings.

3. **Two-Phase Hold & Confirm, Idempotency Keys, and BullMQ Expiry (`holdExpiry.worker.ts`)**  
   * **Hold Phase:** Reserves the seat with a unique `holdToken`, writes `HELD` state to PostgreSQL, and enqueues a delayed BullMQ expiry job (`HOLD_TTL_SECONDS=120`).
   * **Confirm Phase:** Validates `holdToken` ownership and uses a client-supplied **idempotency key** so retried payment confirmation requests after a network timeout return the original result safely instead of double-charging or corrupting state.
   * **Auto-Reclamation:** If the user abandons checkout, the BullMQ worker automatically verifies the seat is still `HELD` with the same token, resets it to `AVAILABLE`, and pushes the update to all connected browsers via SSE.

4. **Real-Time Seat Synchronization (`sse.service.ts`)**  
   Connected clients subscribe to one-way Server-Sent Events streams with heartbeat pings, connection cleanup on disconnect, and `X-Accel-Buffering: no` so reverse proxies (Render/Nginx) stream seat transitions (`AVAILABLE` → `HELD` → `BOOKED`) without buffering.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Node.js, Express, TypeScript |
| **Database & Caching** | PostgreSQL (Neon), Redis Cloud (`ioredis`) |
| **Async Jobs & Streaming** | BullMQ, Server-Sent Events (SSE) |
| **Frontend** | React, Vite, Tailwind CSS v4, TypeScript |
| **Load Testing** | Grafana k6 (`loadtest/flashsale.js`), custom race script (`raceTest.ts`) |
| **Deployment** | Render (API + Worker), Vercel (Client) |

---

## Core API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Verifies live PostgreSQL and Redis connectivity with latency |
| `GET` | `/api/events` | Lists seeded events |
| `GET` | `/api/events/:eventId/seats` | Fetches the 10×10 (`A1–J10`) seat map for an event |
| `POST` | `/api/events/:eventId/reset` | Resets all seats and bookings for clean re-testing |
| `POST` | `/api/bookings/naive` | Unprotected booking path to reproduce race conditions |
| `POST` | `/api/bookings/hold` | Acquires Redis + PostgreSQL locks and starts a TTL hold |
| `POST` | `/api/bookings/confirm` | Confirms a held seat with `holdToken` + idempotency key |
| `GET` | `/api/bookings/audit/:eventId` | Audits PostgreSQL for duplicate confirmed seat bookings |

---

## Repository Structure

```text
seatlock/
├── client/                  # React + Vite + Tailwind dark UI
│   └── src/
│       ├── api/             # Typed API client (seatlock.ts)
│       ├── components/      # SeatGrid, BookingPanel, SimulatorPanel
│       └── hooks/           # SSE subscription hook (useEventStream.ts)
├── server/                  # Express + TypeScript backend
│   └── src/
│       ├── config/          # env, PostgreSQL pool, Redis client
│       ├── db/              # schema.sql, seed.ts, setup.ts
│       ├── routes/          # events.ts, bookings.ts
│       ├── services/        # naiveBooking, protectedBooking, redisLock, sse
│       ├── workers/         # BullMQ holdExpiry.worker.ts
│       └── scripts/         # Local concurrency test (raceTest.ts)
└── loadtest/
    └── flashsale.js         # Grafana k6 contention benchmark
```

---

## Local Setup

### Prerequisites
* Node.js 18+
* PostgreSQL database (local or [Neon](https://neon.tech/))
* Redis instance (local or [Redis Cloud](https://redis.io/))
* *(Optional)* [Grafana k6](https://k6.io/) for running load tests

### 1. Clone & Configure Backend
```bash
git clone [https://github.com/Himanshu134902/seatlock.git](https://github.com/Himanshu134902/seatlock.git)
cd seatlock/server
npm install
```

Create `server/.env`:
```env
PORT=5000
DATABASE_URL=postgresql://<user>:<password>@<host>/<db>?sslmode=require
REDIS_URL=redis://default:<password>@<host>:<port>
HOLD_TTL_SECONDS=120
```

Initialize schema, seed 3 events (100 seats each), and start the server:
```bash
npm run db:setup
npm run dev
```

### 2. Configure & Run Frontend
```bash
cd ../client
npm install
```

Create `client/.env`:
```env
VITE_API_URL=http://localhost:5000
```

Start the Vite dev server:
```bash
npm run dev
```

### 3. Run the Grafana k6 Benchmark
```bash
# Test unprotected race conditions
k6 run -e MODE=naive loadtest/flashsale.js

# Test 3-layer protected engine
k6 run -e MODE=protected loadtest/flashsale.js
```

---

## Production Scaling & Trade-Offs

* **Multi-Instance SSE Fan-Out:** Currently, SSE clients are tracked in an in-memory map on a single Node.js instance. Scaling horizontally across multiple API replicas behind a load balancer requires publishing seat-state events over **Redis Pub/Sub** so every replica fans out updates to its own connected clients.
* **Redis Lock Durability:** Single-instance Redis locks can lose state on failover; SeatLock mitigates this by keeping PostgreSQL `SELECT ... FOR UPDATE` as the final ACID consistency barrier rather than trusting Redis alone.
* **Worker Isolation:** In higher-throughput deployments, the BullMQ hold-expiry worker should run as a dedicated background process decoupled from the HTTP API server.

---

## Author

**Himanshu Kumar Choudhary** — [GitHub](https://github.com/Himanshu134902) · [LinkedIn](https://linkedin.com/in/himanshuchoudhary)