import type { AuditConflict, Seat } from "../types";

interface SeatGridProps {
  seats: Seat[];
  selectedSeatNumber: string | null;
  activeHoldSeatNumber: string | null;
  conflictedSeats: AuditConflict[];
  isLoading: boolean;
  onSelectSeat: (seat: Seat) => void;
}

const ROWS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

export function SeatGrid({
  seats,
  selectedSeatNumber,
  activeHoldSeatNumber,
  conflictedSeats,
  isLoading,
  onSelectSeat,
}: SeatGridProps) {
  const seatByNumber = new Map(seats.map((seat) => [seat.seat_number, seat]));
  const conflictBySeat = new Map(
    conflictedSeats.map((conflict) => [conflict.seat_number, conflict])
  );

  const availableCount = seats.filter((s) => s.status === "AVAILABLE").length;
  const heldCount = seats.filter((s) => s.status === "HELD").length;
  const bookedCount = seats.filter((s) => s.status === "BOOKED").length;

  return (
    <section className="rounded-lg border border-[#242424] bg-[#0a0a0a] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#242424] pb-4">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-[#ededed]">
            Live Seat Map
          </h2>
          <p className="mt-0.5 text-xs text-[#888888]">
            Click any seat to inspect, hold, or target in the simulator.
          </p>
        </div>

        <div className="flex items-center gap-4 font-mono text-xs">
          <span className="text-[#ededed]">
            <span className="text-[#888888]">AVAIL </span>
            {availableCount}
          </span>
          <span className="text-[#f5a623]">
            <span className="text-[#888888]">HELD </span>
            {heldCount}
          </span>
          <span className="text-[#888888]">
            BOOKED <span className="text-[#ededed]">{bookedCount}</span>
          </span>
        </div>
      </div>

      {/* Flat Screen / Stage Bar */}
      <div className="mt-5 mb-6 flex flex-col items-center">
        <div className="h-[2px] w-3/4 bg-[#333333]" />
        <span className="mt-2 font-mono text-[10px] tracking-[0.25em] text-[#888888] uppercase">
          Stage / Screen
        </span>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-10 gap-2 py-8">
          {Array.from({ length: 100 }).map((_, i) => (
            <div
              key={i}
              className="h-9 rounded border border-[#1a1a1a] bg-[#111111]"
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[460px] space-y-2">
            {ROWS.map((row) => (
              <div key={row} className="flex items-center gap-2">
                <span className="w-5 text-center font-mono text-xs text-[#888888]">
                  {row}
                </span>

                <div className="grid flex-1 grid-cols-10 gap-1.5">
                  {Array.from({ length: 10 }, (_, idx) => {
                    const seatNumber = `${row}${idx + 1}`;
                    const seat = seatByNumber.get(seatNumber);
                    if (!seat) {
                      return <div key={seatNumber} className="h-9" />;
                    }

                    const conflict = conflictBySeat.get(seatNumber);
                    const isSelected = selectedSeatNumber === seatNumber;
                    const isMyHold = activeHoldSeatNumber === seatNumber;

                    let stateClasses =
                      "border-[#242424] bg-[#000000] text-[#ededed] hover:border-[#555555] hover:bg-[#141414]";

                    if (conflict) {
                      stateClasses =
                        "border-[#ee0000] bg-[#1a0505] text-[#ff4d4d]";
                    } else if (isMyHold && seat.status === "HELD") {
                      stateClasses =
                        "border-[#0070f3] bg-[#001a38] text-[#ededed]";
                    } else if (seat.status === "HELD") {
                      stateClasses =
                        "border-[#f5a623]/60 bg-[#1c1404] text-[#f5a623]";
                    } else if (seat.status === "BOOKED") {
                      stateClasses =
                        "border-[#242424] bg-[#1f1f1f] text-[#666666]";
                    }

                    const selectedRing = isSelected
                      ? "ring-1 ring-[#ededed] ring-offset-1 ring-offset-[#0a0a0a]"
                      : "";

                    return (
                      <button
                        key={seat.id}
                        type="button"
                        onClick={() => onSelectSeat(seat)}
                        title={
                          conflict
                            ? `${seatNumber} — CONFLICT (${conflict.booking_count} confirmed bookings!)`
                            : `${seatNumber} — ${seat.status}${seat.held_by ? ` (${seat.held_by})` : ""}`
                        }
                        className={`relative flex h-9 cursor-pointer items-center justify-center rounded border font-mono text-xs font-medium transition-colors ${stateClasses} ${selectedRing}`}
                      >
                        <span>{seatNumber}</span>
                        {conflict && (
                          <span className="absolute -top-1.5 -right-1.5 rounded bg-[#ee0000] px-1 font-mono text-[9px] leading-3.5 font-semibold text-white">
                            ×{conflict.booking_count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Legend */}
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#242424] pt-4 text-xs text-[#888888]">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-xs border border-[#242424] bg-[#000000]" />
          <span>Available</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-xs border border-[#0070f3] bg-[#001a38]" />
          <span>Your Hold</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-xs border border-[#f5a623]/60 bg-[#1c1404]" />
          <span>Held (TTL)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-xs border border-[#242424] bg-[#1f1f1f]" />
          <span>Booked</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-xs border border-[#ee0000] bg-[#1a0505]" />
          <span>Double-Booked</span>
        </div>
      </div>
    </section>
  );
}