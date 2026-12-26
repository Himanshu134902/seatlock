import { useCallback, useEffect, useMemo, useState } from "react";
import { Radio, ShieldCheck, ShieldOff, Terminal } from "lucide-react";
import {
  bookSeatNaive,
  confirmBookingProtected,
  fetchAuditReport,
  fetchEvents,
  fetchEventSeats,
  holdSeatProtected,
  releaseSeatHold,
  resetEvent,
} from "./api/seatlock";
import { BookingPanel } from "./components/BookingPanel";
import { SeatGrid } from "./components/SeatGrid";
import {
  SimulatorPanel,
  type SimulationSummary,
} from "./components/SimulatorPanel";
import { useEventStream } from "./hooks/useEventStream";
import type {
  ActiveHold,
  ActivityLogItem,
  AuditReport,
  EngineMode,
  EventDetail,
  EventSummary,
  Seat,
  SseSeatUpdate,
} from "./types";

const MAX_WAKE_ATTEMPTS = 20; // 20 x 3s = 60s max cold-start wake window
const WAKE_RETRY_DELAY_MS = 3000;

function formatClock(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

export default function App() {
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventDetail, setEventDetail] = useState<EventDetail | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [audit, setAudit] = useState<AuditReport | null>(null);

  const [mode, setMode] = useState<EngineMode>("PROTECTED");
  const [userId, setUserId] = useState<string>("user-demo");
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<string | null>("A1");
  const [simTargetSeat, setSimTargetSeat] = useState<string>("A1");
  const [activeHold, setActiveHold] = useState<ActiveHold | null>(null);

  const [isLoadingSeats, setIsLoadingSeats] = useState<boolean>(true);
  const [isWakingServer, setIsWakingServer] = useState<boolean>(false);
  const [wakeSeconds, setWakeSeconds] = useState<number>(0);
  const [eventsRetryNonce, setEventsRetryNonce] = useState<number>(0);
  const [seatsRetryNonce, setSeatsRetryNonce] = useState<number>(0);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [isResetting, setIsResetting] = useState<boolean>(false);
  const [lastSimulation, setLastSimulation] = useState<SimulationSummary | null>(null);
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const appendLog = useCallback(
    (level: ActivityLogItem["level"], tag: string, message: string) => {
      setLogs((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: formatClock(),
          level,
          tag,
          message,
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  // Elapsed timer while waiting for Render free-tier cold start
  useEffect(() => {
    if (!isWakingServer) {
      setWakeSeconds(0);
      return;
    }

    const intervalId = window.setInterval(() => {
      setWakeSeconds((prev) => prev + 1);
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isWakingServer]);

  const loadEventData = useCallback(async (eventId: string) => {
    setIsLoadingSeats(true);
    setLoadError(null);
    try {
      const [seatData, auditData] = await Promise.all([
        fetchEventSeats(eventId),
        fetchAuditReport(eventId),
      ]);
      setIsWakingServer(false);
      setEventDetail(seatData.event);
      setSeats(seatData.seats);
      setAudit(auditData);
    } catch (err) {
      setLoadError((err as Error).message || "Unable to load event seats.");
    } finally {
      setIsLoadingSeats(false);
    }
  }, []);

  const refreshAudit = useCallback(async (eventId: string) => {
    try {
      const auditData = await fetchAuditReport(eventId);
      setAudit(auditData);
    } catch {
      // Non-blocking audit refresh
    }
  }, []);

  // Load seeded events on initial mount with cold-start auto-retry
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    let attempts = 0;

    async function init() {
      try {
        const list = await fetchEvents();
        if (cancelled) return;

        setIsWakingServer(false);
        setLoadError(null);
        setEvents(list);
        if (list.length > 0) {
          setSelectedEventId((prev) => prev ?? list[0].id);
        } else {
          setIsLoadingSeats(false);
        }
      } catch (err) {
        if (cancelled) return;
        attempts += 1;

        if (attempts <= MAX_WAKE_ATTEMPTS) {
          setIsWakingServer(true);
          setLoadError(null);
          retryTimer = window.setTimeout(() => {
            void init();
          }, WAKE_RETRY_DELAY_MS);
        } else {
          setIsWakingServer(false);
          setLoadError(
            (err as Error).message || "Unable to reach the SeatLock backend."
          );
          setIsLoadingSeats(false);
        }
      }
    }

    void init();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [eventsRetryNonce]);

  // Fetch seats & audit whenever the selected event changes, with cold-start auto-retry
  useEffect(() => {
    if (!selectedEventId) return;

    const activeEventId = selectedEventId;
    let cancelled = false;
    let retryTimer: number | undefined;
    let attempts = 0;

    async function fetchSelectedEvent() {
      setIsLoadingSeats(true);
      setLoadError(null);
      try {
        const [seatData, auditData] = await Promise.all([
          fetchEventSeats(activeEventId),
          fetchAuditReport(activeEventId),
        ]);
        if (cancelled) return;

        setIsWakingServer(false);
        setEventDetail(seatData.event);
        setSeats(seatData.seats);
        setAudit(auditData);
        setIsLoadingSeats(false);
      } catch (err) {
        if (cancelled) return;
        attempts += 1;

        if (attempts <= MAX_WAKE_ATTEMPTS) {
          setIsWakingServer(true);
          setLoadError(null);
          retryTimer = window.setTimeout(() => {
            void fetchSelectedEvent();
          }, WAKE_RETRY_DELAY_MS);
        } else {
          setIsWakingServer(false);
          setLoadError(
            (err as Error).message || "Unable to load event seats."
          );
          setIsLoadingSeats(false);
        }
      }
    }

    void fetchSelectedEvent();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [selectedEventId, seatsRetryNonce]);

  const handleRetryConnection = (): void => {
    setLoadError(null);
    setIsWakingServer(true);
    if (!selectedEventId) {
      setEventsRetryNonce((n) => n + 1);
    } else {
      setSeatsRetryNonce((n) => n + 1);
    }
  };

  // Real-time SSE handler: patch individual seat row immediately across all tabs
  const handleSseSeatUpdated = useCallback(
    (update: SseSeatUpdate) => {
      setSeats((prev) =>
        prev.map((seat) =>
          seat.seat_number === update.seatNumber
            ? {
                ...seat,
                status: update.status,
                held_by: update.heldBy,
                hold_expires_at: update.holdExpiresAt,
              }
            : seat
        )
      );

      // Clear local hold card if BullMQ expired our seat in the background
      setActiveHold((prev) => {
        if (
          prev &&
          !prev.confirmed &&
          prev.eventId === update.eventId &&
          prev.seatNumber === update.seatNumber &&
          update.status === "AVAILABLE"
        ) {
          return null;
        }
        return prev;
      });

      if (update.reason === "HOLD_EXPIRED") {
        appendLog(
          "warn",
          "BULLMQ",
          `Hold expired automatically — Seat ${update.seatNumber} returned to AVAILABLE`
        );
      } else {
        appendLog(
          "info",
          "SSE",
          `Seat ${update.seatNumber} -> ${update.status}${update.heldBy ? ` (${update.heldBy})` : ""}`
        );
      }

      if (update.status === "BOOKED") {
        void refreshAudit(update.eventId);
      }
    },
    [appendLog, refreshAudit]
  );

  const handleSseEventReset = useCallback(() => {
    if (!selectedEventId) return;
    setActiveHold(null);
    setLastSimulation(null);
    appendLog("info", "SSE", "Event reset — all 100 seats restored to AVAILABLE");
    void loadEventData(selectedEventId);
  }, [selectedEventId, appendLog, loadEventData]);

  const sseStatus = useEventStream({
    eventId: selectedEventId,
    onSeatUpdated: handleSseSeatUpdated,
    onEventReset: handleSseEventReset,
  });

  const selectedSeat = useMemo(
    () => seats.find((s) => s.seat_number === selectedSeatNumber) ?? null,
    [seats, selectedSeatNumber]
  );

  const handleSelectSeat = (seat: Seat): void => {
    setSelectedSeatNumber(seat.seat_number);
    setSimTargetSeat(seat.seat_number);
  };

  const handleEventChange = (nextEventId: string): void => {
    setSelectedEventId(nextEventId);
    setActiveHold(null);
    setLastSimulation(null);
    setSelectedSeatNumber("A1");
    setSimTargetSeat("A1");
  };

  const handleHoldSeat = async (seatNumber: string): Promise<void> => {
    if (!selectedEventId) return;
    setBusyAction("hold");
    try {
      const res = await holdSeatProtected({
        eventId: selectedEventId,
        seatNumber,
        userId: userId.trim() || "user-demo",
      });

      if (res.success && res.bookingId && res.holdToken && res.holdExpiresAt) {
        setActiveHold({
          eventId: selectedEventId,
          seatNumber,
          bookingId: res.bookingId,
          holdToken: res.holdToken,
          holdExpiresAt: res.holdExpiresAt,
          userId: userId.trim() || "user-demo",
          idempotencyKey: `pay-${res.bookingId.slice(0, 8)}`,
          confirmed: false,
        });
        appendLog("success", "HOLD 201", res.message);
      } else {
        appendLog("warn", `HOLD ${res.statusCode}`, res.message);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleBookNaive = async (seatNumber: string): Promise<void> => {
    if (!selectedEventId) return;
    setBusyAction("naive");
    try {
      const res = await bookSeatNaive({
        eventId: selectedEventId,
        seatNumber,
        userId: userId.trim() || "user-demo",
      });

      appendLog(
        res.success ? "success" : "warn",
        `NAIVE ${res.statusCode}`,
        res.message
      );
      await refreshAudit(selectedEventId);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmHold = async (isReplay = false): Promise<void> => {
    if (!activeHold) return;
    setBusyAction(isReplay ? "replay" : "confirm");
    try {
      const res = await confirmBookingProtected({
        bookingId: activeHold.bookingId,
        holdToken: activeHold.holdToken,
        userId: activeHold.userId,
        idempotencyKey: activeHold.idempotencyKey,
      });

      if (res.success) {
        setActiveHold((prev) => (prev ? { ...prev, confirmed: true } : null));
        appendLog(
          "success",
          res.idempotentReplay ? "REPLAY 200" : "CONFIRM 200",
          res.message
        );
        await refreshAudit(activeHold.eventId);
      } else {
        if (res.statusCode === 410) {
          setActiveHold(null);
        }
        appendLog("warn", `CONFIRM ${res.statusCode}`, res.message);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleReleaseHold = async (): Promise<void> => {
    if (!activeHold) return;
    setBusyAction("release");
    try {
      const res = await releaseSeatHold({
        bookingId: activeHold.bookingId,
        holdToken: activeHold.holdToken,
        userId: activeHold.userId,
      });

      if (res.success) {
        setActiveHold(null);
        appendLog("info", "RELEASE 200", res.message);
      } else {
        appendLog("warn", `RELEASE ${res.statusCode}`, res.message);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSimulation = async (
    seatNumber: string,
    concurrency: number
  ): Promise<void> => {
    if (!selectedEventId) return;
    setIsSimulating(true);
    setSelectedSeatNumber(seatNumber);

    const startedAt = performance.now();
    appendLog(
      "info",
      "SIMULATOR",
      `Firing ${concurrency} parallel ${mode} requests at Seat ${seatNumber}…`
    );

    try {
      const requests = Array.from({ length: concurrency }, async (_, idx) => {
        const simUser = `sim-${mode.toLowerCase()}-${idx + 1}`;

        if (mode === "NAIVE") {
          return bookSeatNaive({
            eventId: selectedEventId,
            seatNumber,
            userId: simUser,
          });
        }

        const holdRes = await holdSeatProtected({
          eventId: selectedEventId,
          seatNumber,
          userId: simUser,
        });

        // Automatically confirm the single protected winner so audit reflects final bookings
        if (holdRes.success && holdRes.bookingId && holdRes.holdToken) {
          const confirmRes = await confirmBookingProtected({
            bookingId: holdRes.bookingId,
            holdToken: holdRes.holdToken,
            userId: simUser,
            idempotencyKey: `sim-confirm-${holdRes.bookingId}`,
          });
          return {
            ...holdRes,
            statusCode: confirmRes.success ? 201 : confirmRes.statusCode,
            success: confirmRes.success,
          };
        }

        return holdRes;
      });

      const results = await Promise.all(requests);
      const elapsedMs = Math.round(performance.now() - startedAt);

      const winners = results.filter((r) => r.statusCode === 201).length;
      const conflicts = results.filter((r) => r.statusCode === 409).length;
      const errors = results.length - winners - conflicts;

      setLastSimulation({
        mode,
        seatNumber,
        concurrency,
        winners,
        conflicts,
        errors,
        elapsedMs,
      });

      appendLog(
        winners > 1 ? "error" : "success",
        `RESULT ${mode}`,
        `Seat ${seatNumber}: ${winners} booked, ${conflicts} blocked (409) in ${elapsedMs}ms`
      );

      await refreshAudit(selectedEventId);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleResetEvent = async (): Promise<void> => {
    if (!selectedEventId) return;
    setIsResetting(true);
    try {
      await resetEvent(selectedEventId);
      setActiveHold(null);
      setLastSimulation(null);
      await loadEventData(selectedEventId);
    } catch (err) {
      appendLog("error", "RESET", (err as Error).message);
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#000000] text-[#ededed]">
      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-20 border-b border-[#242424] bg-[#000000]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Custom SeatLock Brand Mark */}
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-[#333333] bg-[#0a0a0a] font-mono text-xs font-bold text-[#ededed]">
              SL
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-[#ededed]">
                  SeatLock
                </h1>
                <span className="inline-flex items-center gap-1 rounded border border-[#242424] bg-[#0a0a0a] px-1.5 py-0.5 font-mono text-[10px] text-[#888888]">
                  <Radio
                    className={`h-2.5 w-2.5 ${
                      sseStatus === "live"
                        ? "text-[#00c853]"
                        : sseStatus === "reconnecting"
                          ? "text-[#f5a623]"
                          : "text-[#888888]"
                    }`}
                  />
                  SSE {sseStatus.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          {/* Event Selector + Engine Mode Switcher + User ID */}
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Select event"
              value={selectedEventId ?? ""}
              onChange={(e) => handleEventChange(e.target.value)}
              className="rounded-md border border-[#242424] bg-[#0a0a0a] px-2.5 py-1.5 text-xs text-[#ededed] outline-none focus:border-[#0070f3]"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>

            <div className="flex rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
              <button
                type="button"
                onClick={() => setMode("PROTECTED")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                  mode === "PROTECTED"
                    ? "bg-[#0070f3] text-white"
                    : "text-[#888888] hover:text-[#ededed]"
                }`}
              >
                <ShieldCheck className="h-3 w-3" />
                PROTECTED
              </button>
              <button
                type="button"
                onClick={() => setMode("NAIVE")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                  mode === "NAIVE"
                    ? "bg-[#ee0000] text-white"
                    : "text-[#888888] hover:text-[#ededed]"
                }`}
              >
                <ShieldOff className="h-3 w-3" />
                NAIVE
              </button>
            </div>

            <input
              type="text"
              aria-label="User ID"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="user-id"
              className="w-28 rounded-md border border-[#242424] bg-[#0a0a0a] px-2.5 py-1.5 font-mono text-xs text-[#ededed] outline-none focus:border-[#0070f3]"
            />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {isWakingServer && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#f5a623]/40 bg-[#1a1204] px-4 py-3 font-mono text-xs text-[#f5a623]">
            <div className="flex items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#f5a623]" />
              <span>
                Waking up cloud backend (Render free tier cold start typically
                takes 30–50s)… retrying automatically.
              </span>
            </div>
            <span className="shrink-0 text-[#f5a623]/80">{wakeSeconds}s</span>
          </div>
        )}

        {!isWakingServer && loadError && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#ee0000]/50 bg-[#1a0505] px-4 py-3 font-mono text-xs text-[#ff4d4d]">
            <span>
              Unable to reach the SeatLock backend ({loadError}). The cloud
              server may still be starting up.
            </span>
            <button
              type="button"
              onClick={handleRetryConnection}
              className="shrink-0 cursor-pointer rounded border border-[#ff4d4d]/40 bg-[#2a0a0a] px-2.5 py-1 text-[11px] font-medium text-[#ff8080] transition-colors hover:bg-[#3a0f0f]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Active Event Metadata Bar */}
        {eventDetail && (
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-[#ededed]">
                {eventDetail.name}
              </h2>
              <p className="mt-0.5 text-xs text-[#888888]">
                {eventDetail.venue} ·{" "}
                {new Date(eventDetail.starts_at).toLocaleString()}
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#888888]">
              Redis SET NX + PostgreSQL FOR UPDATE + BullMQ TTL
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Column: 10x10 Seat Grid + Live Event Log */}
          <div className="space-y-5 lg:col-span-7">
            <SeatGrid
              seats={seats}
              selectedSeatNumber={selectedSeatNumber}
              activeHoldSeatNumber={
                activeHold && !activeHold.confirmed ? activeHold.seatNumber : null
              }
              conflictedSeats={audit?.conflictedSeats ?? []}
              isLoading={isLoadingSeats}
              onSelectSeat={handleSelectSeat}
            />

            {/* Monospace Activity Stream */}
            <section className="rounded-lg border border-[#242424] bg-[#0a0a0a] p-4">
              <div className="flex items-center justify-between border-b border-[#242424] pb-2.5">
                <div className="flex items-center gap-2">
                  <Terminal className="h-3.5 w-3.5 text-[#888888]" />
                  <h3 className="font-mono text-xs font-medium text-[#ededed]">
                    Live Engine Telemetry
                  </h3>
                </div>
                {logs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLogs([])}
                    className="cursor-pointer font-mono text-[11px] text-[#888888] hover:text-[#ededed]"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                {logs.length === 0 ? (
                  <p className="text-[#666666]">
                    Waiting for booking, SSE, or BullMQ events…
                  </p>
                ) : (
                  logs.map((item) => (
                    <div key={item.id} className="flex items-start gap-2">
                      <span className="shrink-0 text-[#666666]">
                        {item.timestamp}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          item.level === "error"
                            ? "text-[#ff4d4d]"
                            : item.level === "warn"
                              ? "text-[#f5a623]"
                              : item.level === "success"
                                ? "text-[#00c853]"
                                : "text-[#4da3ff]"
                        }`}
                      >
                        [{item.tag}]
                      </span>
                      <span className="text-[#cccccc]">{item.message}</span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Right Column: Checkout Hold Panel + Flash-Sale Simulator */}
          <div className="space-y-5 lg:col-span-5">
            <BookingPanel
              mode={mode}
              userId={userId}
              selectedSeat={selectedSeat}
              activeHold={activeHold}
              busyAction={busyAction}
              onHoldSeat={handleHoldSeat}
              onBookNaive={handleBookNaive}
              onConfirmHold={handleConfirmHold}
              onReleaseHold={handleReleaseHold}
              onDismissHold={() => setActiveHold(null)}
            />

            <SimulatorPanel
              mode={mode}
              targetSeat={simTargetSeat}
              audit={audit}
              lastSimulation={lastSimulation}
              isSimulating={isSimulating}
              isResetting={isResetting}
              onTargetSeatChange={setSimTargetSeat}
              onRunSimulation={handleRunSimulation}
              onResetEvent={handleResetEvent}
            />
          </div>
        </div>
      </main>
    </div>
  );
}