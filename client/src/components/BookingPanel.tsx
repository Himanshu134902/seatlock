import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Lock, RefreshCw, ShieldAlert, X } from "lucide-react";
import type { ActiveHold, EngineMode, Seat } from "../types";

interface BookingPanelProps {
  mode: EngineMode;
  userId: string;
  selectedSeat: Seat | null;
  activeHold: ActiveHold | null;
  busyAction: string | null;
  onHoldSeat: (seatNumber: string) => Promise<void>;
  onBookNaive: (seatNumber: string) => Promise<void>;
  onConfirmHold: (isReplay?: boolean) => Promise<void>;
  onReleaseHold: () => Promise<void>;
  onDismissHold: () => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function BookingPanel({
  mode,
  userId,
  selectedSeat,
  activeHold,
  busyAction,
  onHoldSeat,
  onBookNaive,
  onConfirmHold,
  onReleaseHold,
  onDismissHold,
}: BookingPanelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Tick every second only while an unconfirmed hold is active
  useEffect(() => {
    if (!activeHold || activeHold.confirmed) {
      return;
    }

    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => clearInterval(timer);
  }, [activeHold]);

  const remainingSeconds = activeHold
    ? Math.max(
        0,
        Math.ceil((new Date(activeHold.holdExpiresAt).getTime() - nowMs) / 1000)
      )
    : 0;

  const isExpired =
    Boolean(activeHold) && !activeHold?.confirmed && remainingSeconds <= 0;

  return (
    <section className="rounded-lg border border-[#242424] bg-[#0a0a0a] p-5">
      <div className="flex items-center justify-between border-b border-[#242424] pb-3.5">
        <div className="flex items-center gap-2">
          {mode === "PROTECTED" ? (
            <Lock className="h-4 w-4 text-[#0070f3]" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-[#ee0000]" />
          )}
          <h2 className="text-sm font-semibold tracking-tight text-[#ededed]">
            {mode === "PROTECTED" ? "2-Step Protected Checkout" : "Naive Direct Booking"}
          </h2>
        </div>

        <span
          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
            mode === "PROTECTED"
              ? "border-[#0070f3]/40 bg-[#001a38] text-[#4da3ff]"
              : "border-[#ee0000]/40 bg-[#1a0505] text-[#ff4d4d]"
          }`}
        >
          {mode}
        </span>
      </div>

      {/* Active Hold / Confirmed Ticket State */}
      {activeHold ? (
        <div className="mt-4 space-y-4">
          <div className="flex items-start justify-between rounded border border-[#242424] bg-[#000000] p-3.5">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-lg font-semibold text-[#ededed]">
                  Seat {activeHold.seatNumber}
                </span>
                {activeHold.confirmed ? (
                  <span className="inline-flex items-center gap-1 rounded border border-[#00c853]/40 bg-[#041f0e] px-2 py-0.5 font-mono text-[11px] text-[#00c853]">
                    <CheckCircle2 className="h-3 w-3" />
                    CONFIRMED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded border border-[#f5a623]/40 bg-[#1c1404] px-2 py-0.5 font-mono text-[11px] text-[#f5a623]">
                    <Clock className="h-3 w-3" />
                    {isExpired ? "EXPIRED" : formatCountdown(remainingSeconds)}
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-[#888888]">
                Booking: {activeHold.bookingId.slice(0, 14)}…
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#888888]">
                Idempotency: {activeHold.idempotencyKey}
              </p>
            </div>

            {activeHold.confirmed && (
              <button
                type="button"
                onClick={onDismissHold}
                title="Close ticket card"
                className="cursor-pointer rounded p-1 text-[#888888] hover:bg-[#141414] hover:text-[#ededed]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {!activeHold.confirmed ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction !== null || isExpired}
                onClick={() => void onConfirmHold(false)}
                className="flex-1 cursor-pointer rounded-md bg-[#0070f3] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0060df] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busyAction === "confirm" ? "Confirming…" : "Confirm Payment"}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void onReleaseHold()}
                className="cursor-pointer rounded-md border border-[#333333] bg-[#000000] px-3 py-2 text-xs font-medium text-[#ededed] transition-colors hover:bg-[#141414] disabled:opacity-40"
              >
                {busyAction === "release" ? "Releasing…" : "Release"}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void onConfirmHold(true)}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-[#333333] bg-[#000000] px-3 py-2 text-xs font-medium text-[#ededed] transition-colors hover:border-[#555555] hover:bg-[#141414] disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {busyAction === "replay"
                  ? "Replaying Request…"
                  : "Test Idempotent Retry (Same Key)"}
              </button>
              <p className="text-[11px] text-[#888888]">
                Re-sends <code className="font-mono text-[#ededed]">POST /api/bookings/confirm</code>{" "}
                with the exact same <code className="font-mono text-[#ededed]">idempotencyKey</code>{" "}
                to verify safe replay without duplicate charges.
              </p>
            </div>
          )}
        </div>
      ) : selectedSeat ? (
        /* Selected Seat Action State */
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-2 rounded border border-[#242424] bg-[#000000] p-3 font-mono text-xs">
            <div>
              <span className="block text-[10px] text-[#888888]">SEAT</span>
              <span className="mt-0.5 block text-sm font-semibold text-[#ededed]">
                {selectedSeat.seat_number}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-[#888888]">STATUS</span>
              <span className="mt-0.5 block text-sm font-medium text-[#ededed]">
                {selectedSeat.status}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-[#888888]">HOLDER</span>
              <span className="mt-0.5 block truncate text-sm text-[#888888]">
                {selectedSeat.held_by ?? "—"}
              </span>
            </div>
          </div>

          {mode === "PROTECTED" ? (
            <button
              type="button"
              disabled={busyAction !== null || selectedSeat.status !== "AVAILABLE"}
              onClick={() => void onHoldSeat(selectedSeat.seat_number)}
              className="w-full cursor-pointer rounded-md bg-[#ededed] px-3 py-2 text-xs font-semibold text-[#000000] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
            >
              {busyAction === "hold"
                ? "Acquiring Redis + Row Lock…"
                : selectedSeat.status === "AVAILABLE"
                  ? `Hold Seat ${selectedSeat.seat_number} as ${userId}`
                  : `Seat ${selectedSeat.seat_number} is ${selectedSeat.status}`}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null || selectedSeat.status !== "AVAILABLE"}
              onClick={() => void onBookNaive(selectedSeat.seat_number)}
              className="w-full cursor-pointer rounded-md border border-[#ee0000] bg-[#1a0505] px-3 py-2 text-xs font-semibold text-[#ff4d4d] transition-colors hover:bg-[#2a0808] disabled:cursor-not-allowed disabled:opacity-35"
            >
              {busyAction === "naive"
                ? "Booking (No Locks)…"
                : selectedSeat.status === "AVAILABLE"
                  ? `Book Seat ${selectedSeat.seat_number} (Unlocked)`
                  : `Seat ${selectedSeat.seat_number} is ${selectedSeat.status}`}
            </button>
          )}
        </div>
      ) : (
        <p className="mt-4 text-xs text-[#888888]">
          Select any available seat from the 10×10 grid to start a booking.
        </p>
      )}
    </section>
  );
}