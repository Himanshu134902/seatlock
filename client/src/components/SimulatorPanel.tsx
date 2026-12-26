import { useState } from "react";
import { RotateCcw, Zap } from "lucide-react";
import type { AuditReport, EngineMode } from "../types";

export interface SimulationSummary {
  mode: EngineMode;
  seatNumber: string;
  concurrency: number;
  winners: number;
  conflicts: number;
  errors: number;
  elapsedMs: number;
}

interface SimulatorPanelProps {
  mode: EngineMode;
  targetSeat: string;
  audit: AuditReport | null;
  lastSimulation: SimulationSummary | null;
  isSimulating: boolean;
  isResetting: boolean;
  onTargetSeatChange: (seat: string) => void;
  onRunSimulation: (seatNumber: string, concurrency: number) => Promise<void>;
  onResetEvent: () => Promise<void>;
}

const CONCURRENCY_OPTIONS = [10, 20, 50];

export function SimulatorPanel({
  mode,
  targetSeat,
  audit,
  lastSimulation,
  isSimulating,
  isResetting,
  onTargetSeatChange,
  onRunSimulation,
  onResetEvent,
}: SimulatorPanelProps) {
  const [concurrency, setConcurrency] = useState<number>(20);

  const doubleBookings = audit?.doubleBookingCount ?? 0;

  return (
    <section className="rounded-lg border border-[#242424] bg-[#0a0a0a] p-5">
      <div className="flex items-center justify-between border-b border-[#242424] pb-3.5">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-[#ededed]" />
          <h2 className="text-sm font-semibold tracking-tight text-[#ededed]">
            Flash-Sale Race Simulator
          </h2>
        </div>

        <button
          type="button"
          disabled={isResetting || isSimulating}
          onClick={() => void onResetEvent()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#242424] bg-[#000000] px-2.5 py-1 text-xs text-[#888888] transition-colors hover:border-[#444444] hover:text-[#ededed] disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" />
          {isResetting ? "Resetting…" : "Reset Seats"}
        </button>
      </div>

      {/* Controls */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="sim-target-seat"
            className="block font-mono text-[10px] tracking-wider text-[#888888] uppercase"
          >
            Target Seat
          </label>
          <input
            id="sim-target-seat"
            type="text"
            value={targetSeat}
            onChange={(e) => onTargetSeatChange(e.target.value.toUpperCase())}
            maxLength={3}
            placeholder="A1"
            className="mt-1.5 w-full rounded-md border border-[#242424] bg-[#000000] px-3 py-1.5 font-mono text-xs text-[#ededed] outline-none focus:border-[#0070f3]"
          />
        </div>

        <div>
          <span className="block font-mono text-[10px] tracking-wider text-[#888888] uppercase">
            Parallel Users
          </span>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-md border border-[#242424] bg-[#000000] p-0.5">
            {CONCURRENCY_OPTIONS.map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => setConcurrency(count)}
                className={`cursor-pointer rounded py-1 font-mono text-xs transition-colors ${
                  concurrency === count
                    ? "bg-[#242424] font-semibold text-[#ededed]"
                    : "text-[#888888] hover:text-[#ededed]"
                }`}
              >
                {count}
              </button>
            ))}
          </div>
        </div>
      </div>

      <button
        type="button"
        disabled={isSimulating || !targetSeat.trim()}
        onClick={() => void onRunSimulation(targetSeat.trim().toUpperCase(), concurrency)}
        className={`mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
          mode === "PROTECTED"
            ? "bg-[#0070f3] text-white hover:bg-[#0060df]"
            : "bg-[#ee0000] text-white hover:bg-[#cc0000]"
        }`}
      >
        <Zap className="h-3.5 w-3.5" />
        {isSimulating
          ? `Firing ${concurrency} Requests at ${targetSeat}…`
          : `Fire ${concurrency} Parallel Requests (${mode})`}
      </button>

      {/* Last Attack Result */}
      {lastSimulation && (
        <div className="mt-4 rounded border border-[#242424] bg-[#000000] p-3">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#888888]">
            <span>
              LAST RUN · {lastSimulation.mode} · SEAT {lastSimulation.seatNumber}
            </span>
            <span>{lastSimulation.elapsedMs}ms</span>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2 font-mono text-xs">
            <div>
              <span className="block text-[10px] text-[#888888]">201 WINNERS</span>
              <span className="mt-0.5 block text-base font-semibold text-[#00c853]">
                {lastSimulation.winners}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-[#888888]">409 BLOCKED</span>
              <span className="mt-0.5 block text-base font-semibold text-[#f5a623]">
                {lastSimulation.conflicts}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-[#888888]">ERRORS</span>
              <span className="mt-0.5 block text-base font-semibold text-[#ededed]">
                {lastSimulation.errors}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Live PostgreSQL Audit Card */}
      <div className="mt-4 border-t border-[#242424] pt-4">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-medium tracking-wider text-[#888888] uppercase">
            PostgreSQL Audit
          </span>
          <span
            className={`font-mono text-[11px] font-semibold ${
              doubleBookings > 0 ? "text-[#ff4d4d]" : "text-[#00c853]"
            }`}
          >
            {doubleBookings > 0
              ? `${doubleBookings} DOUBLE-BOOKINGS`
              : "0 DOUBLE-BOOKINGS"}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded border border-[#242424] bg-[#000000] p-2.5 font-mono">
            <span className="block text-[10px] text-[#888888]">CONFIRMED</span>
            <span className="mt-1 block text-base font-semibold text-[#ededed]">
              {audit?.totalConfirmedBookings ?? 0}
            </span>
          </div>
          <div className="rounded border border-[#242424] bg-[#000000] p-2.5 font-mono">
            <span className="block text-[10px] text-[#888888]">UNIQUE SEATS</span>
            <span className="mt-1 block text-base font-semibold text-[#ededed]">
              {audit?.uniqueSeatsBooked ?? 0}
            </span>
          </div>
          <div
            className={`rounded border p-2.5 font-mono ${
              doubleBookings > 0
                ? "border-[#ee0000]/60 bg-[#1a0505]"
                : "border-[#242424] bg-[#000000]"
            }`}
          >
            <span className="block text-[10px] text-[#888888]">CONFLICTS</span>
            <span
              className={`mt-1 block text-base font-semibold ${
                doubleBookings > 0 ? "text-[#ff4d4d]" : "text-[#00c853]"
              }`}
            >
              {doubleBookings}
            </span>
          </div>
        </div>

        {audit && audit.conflictedSeats.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {audit.conflictedSeats.map((conflict) => (
              <div
                key={conflict.seat_number}
                className="flex items-center justify-between rounded border border-[#ee0000]/40 bg-[#1a0505] px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span className="font-semibold text-[#ff4d4d]">
                  Seat {conflict.seat_number}: {conflict.booking_count} tickets sold
                </span>
                <span className="truncate pl-2 text-[#888888]">
                  {conflict.users.slice(0, 3).join(", ")}
                  {conflict.users.length > 3 ? ` +${conflict.users.length - 3}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}