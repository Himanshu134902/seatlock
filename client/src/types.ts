export type SeatStatus = "AVAILABLE" | "HELD" | "BOOKED";
export type EngineMode = "PROTECTED" | "NAIVE";
export type SseConnectionStatus = "idle" | "connecting" | "live" | "reconnecting";

export interface EventSummary {
  id: string;
  name: string;
  venue: string;
  starts_at: string;
  rows_count: number;
  cols_count: number;
  available_count: number;
  held_count: number;
  booked_count: number;
}

export interface Seat {
  id: string;
  seat_number: string;
  row_label: string;
  col_number: number;
  status: SeatStatus;
  held_by: string | null;
  hold_expires_at: string | null;
  version: number;
}

export interface EventDetail {
  id: string;
  name: string;
  venue: string;
  starts_at: string;
  rows_count: number;
  cols_count: number;
}

export interface EventSeatsResponse {
  event: EventDetail;
  seats: Seat[];
}

export interface AuditConflict {
  seat_number: string;
  booking_count: number;
  users: string[];
}

export interface AuditReport {
  eventId: string;
  totalConfirmedBookings: number;
  uniqueSeatsBooked: number;
  doubleBookingCount: number;
  conflictedSeats: AuditConflict[];
}

export interface BaseBookingResponse {
  success: boolean;
  statusCode: number;
  message: string;
}

export interface NaiveBookingResponse extends BaseBookingResponse {
  bookingId?: string;
}

export interface HoldSeatResponse extends BaseBookingResponse {
  bookingId?: string;
  holdToken?: string;
  holdExpiresAt?: string;
}

export interface ConfirmBookingResponse extends BaseBookingResponse {
  bookingId?: string;
  seatNumber?: string;
  idempotentReplay?: boolean;
}

export interface ReleaseHoldResponse extends BaseBookingResponse {
  seatNumber?: string;
}

export interface SseSeatUpdate {
  eventId: string;
  seatNumber: string;
  status: SeatStatus;
  heldBy: string | null;
  holdExpiresAt: string | null;
  reason?: string;
  mode?: EngineMode;
}

export interface ActiveHold {
  eventId: string;
  seatNumber: string;
  bookingId: string;
  holdToken: string;
  holdExpiresAt: string;
  userId: string;
  idempotencyKey: string;
  confirmed: boolean;
}

export interface ActivityLogItem {
  id: string;
  timestamp: string;
  level: "info" | "success" | "warn" | "error";
  tag: string;
  message: string;
}