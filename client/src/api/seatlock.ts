import type {
  AuditReport,
  ConfirmBookingResponse,
  EventSeatsResponse,
  EventSummary,
  HoldSeatResponse,
  NaiveBookingResponse,
  ReleaseHoldResponse,
  BaseBookingResponse,
} from "../types";

export const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined) || "http://localhost:5000";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`);
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

async function postBooking<T extends BaseBookingResponse>(
  path: string,
  body: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const json = (await res.json().catch(() => ({}))) as Partial<T> & {
    error?: string;
  };

  return {
    success: res.ok,
    statusCode: res.status,
    message: json.message ?? json.error ?? `HTTP ${res.status}`,
    ...json,
  } as T;
}

export function getEventStreamUrl(eventId: string): string {
  return `${API_BASE_URL}/api/events/${eventId}/stream`;
}

export async function fetchEvents(): Promise<EventSummary[]> {
  const data = await getJson<{ events: EventSummary[] }>("/api/events");
  return data.events;
}

export async function fetchEventSeats(eventId: string): Promise<EventSeatsResponse> {
  return getJson<EventSeatsResponse>(`/api/events/${eventId}/seats`);
}

export async function resetEvent(
  eventId: string
): Promise<{ message: string; seatsReset: number }> {
  const res = await fetch(`${API_BASE_URL}/api/events/${eventId}/reset`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new Error(`Reset failed (${res.status})`);
  }
  return (await res.json()) as { message: string; seatsReset: number };
}

export async function fetchAuditReport(eventId: string): Promise<AuditReport> {
  return getJson<AuditReport>(`/api/bookings/audit/${eventId}`);
}

export async function bookSeatNaive(params: {
  eventId: string;
  seatNumber: string;
  userId: string;
}): Promise<NaiveBookingResponse> {
  return postBooking<NaiveBookingResponse>("/api/bookings/naive", params);
}

export async function holdSeatProtected(params: {
  eventId: string;
  seatNumber: string;
  userId: string;
}): Promise<HoldSeatResponse> {
  return postBooking<HoldSeatResponse>("/api/bookings/hold", params);
}

export async function confirmBookingProtected(params: {
  bookingId: string;
  holdToken: string;
  userId: string;
  idempotencyKey: string;
}): Promise<ConfirmBookingResponse> {
  return postBooking<ConfirmBookingResponse>("/api/bookings/confirm", params);
}

export async function releaseSeatHold(params: {
  bookingId: string;
  holdToken: string;
  userId: string;
}): Promise<ReleaseHoldResponse> {
  return postBooking<ReleaseHoldResponse>("/api/bookings/release", params);
}