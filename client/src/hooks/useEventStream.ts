import { useEffect, useRef, useState } from "react";
import { getEventStreamUrl } from "../api/seatlock";
import type { SseConnectionStatus, SseSeatUpdate } from "../types";

interface UseEventStreamOptions {
  eventId: string | null;
  onSeatUpdated: (update: SseSeatUpdate) => void;
  onEventReset: () => void;
}

export function useEventStream({
  eventId,
  onSeatUpdated,
  onEventReset,
}: UseEventStreamOptions): SseConnectionStatus {
  const [connState, setConnState] = useState<{
    eventId: string;
    status: "live" | "reconnecting";
  } | null>(null);

  // Store latest callbacks in refs so parent re-renders never tear down the SSE connection
  const onSeatUpdatedRef = useRef(onSeatUpdated);
  const onEventResetRef = useRef(onEventReset);

  useEffect(() => {
    onSeatUpdatedRef.current = onSeatUpdated;
    onEventResetRef.current = onEventReset;
  }, [onSeatUpdated, onEventReset]);

  useEffect(() => {
    if (!eventId) {
      return;
    }

    const eventSource = new EventSource(getEventStreamUrl(eventId));

    const handleConnected = (): void => {
      setConnState({ eventId, status: "live" });
    };

    const handleSeatUpdated = (event: MessageEvent<string>): void => {
      try {
        const payload = JSON.parse(event.data) as SseSeatUpdate;
        onSeatUpdatedRef.current(payload);
      } catch {
        // Ignore malformed payloads
      }
    };

    const handleEventReset = (): void => {
      onEventResetRef.current();
    };

    eventSource.addEventListener("connected", handleConnected);
    eventSource.addEventListener("seat_updated", handleSeatUpdated);
    eventSource.addEventListener("event_reset", handleEventReset);

    eventSource.onerror = () => {
      // Browser EventSource automatically attempts reconnection after a drop
      setConnState({ eventId, status: "reconnecting" });
    };

    return () => {
      eventSource.removeEventListener("connected", handleConnected);
      eventSource.removeEventListener("seat_updated", handleSeatUpdated);
      eventSource.removeEventListener("event_reset", handleEventReset);
      eventSource.close();
    };
  }, [eventId]);

  if (!eventId) {
    return "idle";
  }

  return connState?.eventId === eventId ? connState.status : "connecting";
}