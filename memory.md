# SeatLock — High-Concurrency Ticket & Seat Booking Engine

## 1. Project Goal & Identity
- **Project Name:** SeatLock
- **Author:** Himanshu Choudhary (use custom SeatLock / Himanshu branding and logo — never Vercel's name or logo)
- **Objective:** Build a production-grade, high-concurrency ticket booking backend with a focused real-time React demo dashboard that solves flash-sale race conditions, enforces strict single-winner seat allocation, supports temporary seat holds with automatic expiration, guarantees payment idempotency, and proves zero double-bookings under `k6` load testing.

---

## 2. Tech Stack & Architecture Decisions
- **Backend:** Node.js, Express, TypeScript
- **Primary Database:** PostgreSQL using raw `node-postgres` (`pg`) for explicit SQL transaction & row-locking control (`BEGIN`, `SELECT ... FOR UPDATE`, `COMMIT`, `ROLLBACK`)
- **Distributed Lock & Fast-Fail Layer:** Redis (`ioredis`) using atomic `SET key value NX PX ttl` + Lua script for safe lock release
- **Background Jobs:** BullMQ (delayed hold-expiration jobs) + periodic reconciliation sweeper (crash-recovery fallback)
- **Real-Time Updates:** Server-Sent Events (SSE) for one-way seat map and telemetry broadcasts
- **Frontend:** React, Vite, Tailwind CSS v4 (single-screen minimal dark UI, zero login wall)
- **Load Testing:** k6 (`loadtests/flash-sale.js`)
- **Cloud Infrastructure (Dev & Prod Free Tier):** Neon (PostgreSQL) + Redis Cloud (Redis) + Render (API/Worker) + Vercel (Frontend)
- **Containerization (Optional Phase 5 Addition):** `Dockerfile` & `docker-compose.yml` for local reproducibility

---

## 3. UI Design System (Strict Reference)

### Design Style
- Vercel-inspired: minimal, **dark by default**, flat, thin `1px` borders, generous spacing.
- **No gradients or heavy drop shadows.**
- Use custom **SeatLock** branding/logo (never Vercel's).

### Fonts (Google Fonts)
```html
https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap
```
- **UI Text:** `Geist`, sans-serif
- **Code / IDs / Timers / Telemetry:** `Geist Mono`, monospace

### Colors (Use as CSS Variables — No Other Colors)
| Token | Dark (Default) | Light |
| :--- | :--- | :--- |
| `--bg` | `#000000` | `#fafafa` |
| `--surface` | `#0a0a0a` | `#ffffff` |
| `--hover` | `#1a1a1a` | `#f2f2f2` |
| `--active` | `#1f1f1f` | `#ebebeb` |
| `--border` | `#242424` | `#ebebeb` |
| `--border-hover` | `#454545` | `#c9c9c9` |
| `--text` | `#ededed` | `#171717` |
| `--text-muted` | `#a1a1a1` | `#4d4d4d` |
| `--text-faint` | `#707070` | `#808080` |
| `--primary-bg` | `#ededed` | `#171717` |
| `--primary-text` | `#0a0a0a` | `#ffffff` |

**Accents:**
- `--blue`: `#0070f3`
- `--red`: `#ff5b4f`
- `--amber`: `#f5a623`
- `--green`: `#46c96b`
- `--purple`: `#7928ca`
- `--pink`: `#de1d8d`

### Typography
- `h1`: `32px`, weight `600`, `letter-spacing: -1.28px`
- `h2`: `24px`, weight `600`, `letter-spacing: -0.96px`
- `h3`: `16px`, weight `600`, `letter-spacing: -0.32px`
- **Body & Buttons:** `14px` (buttons weight `500`)
- **Small Labels / Badges / Metadata:** `12px`

### Shape & Spacing
- **Border Radius:** `6px` (buttons, inputs, seat tiles), `12px` (cards, panels), `9999px` (badges, status pills)
- **Spacing Scale:** Steps of `4px` (`4, 8, 12, 16, 20, 24...`)
- **Card Padding:** `20px`
- **Layout Gaps:** `16px`
- **Borders:** `1px solid var(--border)`

### Component Rules
- **Nav Item:** `36px` height, `--text-muted`; hover and active states use `--active`
- **Card:** `--surface` background, `1px solid var(--border)`, border transitions to `--border-hover` on hover
- **Primary Button:** `--primary-bg` background with `--primary-text`
- **Secondary Button:** `--surface` background with `1px solid var(--border)` (hover `--hover` / `--border-hover`)
- **Input / Select:** `40px` height, `6px` radius, `2px solid #0070f3` (`--blue`) focus outline

---

## 4. UI Layout Blueprint (Single-Screen Dashboard)
1. **Top Control Bar:**
   - SeatLock logo + Showtime dropdown (*Interstellar — IMAX 7:30 PM*, *Dune: Part Two — Dolby Atmos*, *Coldplay Live — Section A*).
   - Live inventory pills (`9999px` radius): Available (`--text`), Held (`--amber`), Booked (`--text-muted`).
   - Engine Mode segmented toggle: `Naive (Unsafe)` vs `Protected (Redis + PG Lock)`.
   - Secondary button: `Reset Event`.
2. **Center Stage (Interactive 10×10 Seat Grid):**
   - Minimal flat `"SCREEN THIS WAY"` indicator (`1px solid var(--border)`).
   - 100 seats (`A1`–`J10`) in `Geist Mono` (`12px`), synced live via SSE:
     - **Available:** `--surface` with `1px solid var(--border)`, hover `--hover` / `--border-hover`
     - **Held (Other):** `--surface` with `1px solid #f5a623` (`--amber`) & `#f5a623` text
     - **Held (Yours):** `--surface` with `1px solid #46c96b` (`--green`) & `#46c96b` text
     - **Booked:** `--active` with `--text-faint`
     - **Double-Booked (Naive Mode Corruption):** `--surface` with `1px solid #ff5b4f` (`--red`) & `#ff5b4f` badge
3. **Right Sidebar (Checkout & State Machine Card):**
   - Selected seat metadata & live `Geist Mono` TTL countdown bar (120s default).
   - Visible `Idempotency-Key` UUID in `Geist Mono`.
   - Actions: `Reserve Seat` (Primary), `Confirm Payment` (Primary), `Simulate Retry (2x)` (Secondary), `Release Hold` (Secondary).
4. **Bottom Drawer (Flash Sale Concurrency Simulator):**
   - Target seat selector + concurrency picker (`10`, `25`, `50` parallel requests) + `Run Flash Sale Attack` button.
   - Live metrics grid (flat `--surface` cards): `200/201 Winners`, `409 Conflicts`, `Verdict` (`PASS` in `--green` / `FAIL` in `--red`), `Avg & p95 Latency`, and a compact `Geist Mono` live system event feed.

---

## 5. Seat & Booking State Machine

### Seat States (`seats.status`)
- `AVAILABLE` -> Open for reservation.
- `HELD` -> Temporarily locked by a user for `HOLD_TTL_SECONDS` (120s).
- `BOOKED` -> Permanently confirmed after payment.

### Valid Transitions
1. `AVAILABLE` -> `HELD` (Redis lock acquired + DB row locked + BullMQ expiry job scheduled)
2. `HELD` -> `BOOKED` (Payment confirmed with valid `hold_token` + `Idempotency-Key`; BullMQ job cancelled)
3. `HELD` -> `AVAILABLE` (User cancels OR BullMQ delayed job fires on TTL expiry OR reconciliation sweeper catches stale holds)

---

## 6. Relational Database Schema (PostgreSQL)

### `events`
- `id` (UUID, PK)
- `name` (VARCHAR, NOT NULL)
- `venue` (VARCHAR, NOT NULL)
- `starts_at` (TIMESTAMPTZ, NOT NULL)
- `rows_count` (INT, default 10)
- `cols_count` (INT, default 10)
- `created_at` (TIMESTAMPTZ, default NOW())

### `seats`
- `id` (UUID, PK)
- `event_id` (UUID, FK -> `events.id` ON DELETE CASCADE)
- `seat_number` (VARCHAR(10), NOT NULL) -- e.g., `'A1'`..`'J10'`
- `row_label` (CHAR(1), NOT NULL)
- `col_number` (INT, NOT NULL)
- `status` (VARCHAR(20), NOT NULL, default `'AVAILABLE'`) -- `AVAILABLE | HELD | BOOKED`
- `held_by` (VARCHAR(100), NULL)
- `hold_token` (UUID, NULL)
- `hold_expires_at` (TIMESTAMPTZ, NULL)
- `version` (INT, NOT NULL, default 1)
- `UNIQUE(event_id, seat_number)`

### `bookings`
- `id` (UUID, PK)
- `event_id` (UUID, FK -> `events.id`)
- `seat_id` (UUID, FK -> `seats.id`)
- `user_id` (VARCHAR(100), NOT NULL)
- `status` (VARCHAR(20), NOT NULL) -- `PENDING | CONFIRMED | EXPIRED | CANCELLED`
- `idempotency_key` (VARCHAR(100), UNIQUE, NOT NULL)
- `engine_mode` (VARCHAR(20), NOT NULL) -- `NAIVE | PROTECTED`
- `hold_expires_at` (TIMESTAMPTZ, NULL)
- `created_at` (TIMESTAMPTZ, default NOW())
- `updated_at` (TIMESTAMPTZ, default NOW())

---

## 7. Core API Contract

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (PostgreSQL + Redis status) |
| `GET` | `/api/events` | List seeded showtimes with live seat counts |
| `GET` | `/api/events/:eventId/seats` | Fetch all 100 seats + booking counts (flags double-bookings in Naive mode) |
| `GET` | `/api/events/:eventId/stream` | SSE endpoint pushing real-time seat changes & telemetry logs |
| `POST` | `/api/bookings/hold` | Reserve a seat (`eventId`, `seatId`, `userId`, `mode: 'NAIVE' \| 'PROTECTED'`) |
| `POST` | `/api/bookings/:bookingId/confirm` | Confirm payment (requires `Idempotency-Key` header + `holdToken`) |
| `POST` | `/api/bookings/:bookingId/release` | Manually release a held seat |
| `POST` | `/api/events/:eventId/reset` | Reset all seats in an event back to `AVAILABLE` and clear test bookings |

---

## 8. Monorepo Folder Structure
```text
seatlock/
├── memory.md                 # Architecture, UI design system & progress tracker
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts          # Express entry point
│   │   ├── config/           # env, pg pool, redis client
│   │   ├── db/               # schema.sql, seed.ts
│   │   ├── services/         # naiveBooking.ts, protectedBooking.ts, redisLock.ts, sse.ts
│   │   ├── workers/          # holdExpiryWorker.ts, sweeper.ts
│   │   └── routes/           # events.ts, bookings.ts
├── client/                   # React + Vite + Tailwind v4 UI
│   ├── src/
│   │   ├── styles/           # tokens.css (Geist fonts + CSS variables)
│   │   ├── components/       # TopBar, SeatGrid, CheckoutSidebar, StressSimulator
│   │   └── hooks/            # useSeatStream (SSE)
└── loadtests/
    └── flash-sale.js         # k6 concurrency benchmark script
```

---

## 9. 5-Phase Implementation Plan
- [ ] **Phase 1 — Foundation & Schema:** Create Neon + Redis Cloud URLs, initialize monorepo, TypeScript Express server, `schema.sql`, and seed 3 events × 100 seats.
- [ ] **Phase 2 — Build Naive & Break It:** Implement `Naive` booking flow, run a `k6` concurrency test targeting Seat `A1`, and capture real double-booking evidence.
- [ ] **Phase 3 — Concurrency & Idempotency:** Implement `Protected` flow (Redis `SET NX PX` + PostgreSQL `SELECT ... FOR UPDATE` + Lua lock release + `Idempotency-Key` enforcement) and re-run `k6` to prove 0 double-bookings.
- [ ] **Phase 4 — Async Expiry & Real-Time UI:** Wire BullMQ delayed hold expiration + reconciliation sweeper + SSE broadcasts, then build the minimal dark-mode SeatLock UI using the exact design tokens above.
- [ ] **Phase 5 — Benchmarking, Docker & Deployment:** Deploy to Render + Vercel, optionally add `docker-compose.yml`, run final `k6` benchmarks, and write an architecture-first `README.md`.