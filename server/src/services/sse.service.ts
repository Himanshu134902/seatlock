import { Request, Response } from "express";

// Maps each eventId -> Set of currently open browser responses listening to that event
const clientsByEvent = new Map<string, Set<Response>>();

export function addSseClient(
  eventId: string,
  req: Request,
  res: Response
): void {
  // 1. Tell the browser to keep this HTTP connection open as a live stream
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  // 2. Register this browser tab under the requested eventId
  let clients = clientsByEvent.get(eventId);
  if (!clients) {
    clients = new Set<Response>();
    clientsByEvent.set(eventId, clients);
  }
  clients.add(res);

  // Send an immediate confirmation message so the UI knows the stream is live
  res.write(
    `event: connected\ndata: ${JSON.stringify({ eventId, connectedAt: new Date().toISOString() })}\n\n`
  );

  // 3. Send a lightweight comment every 25s so proxies/Render don't close idle streams
  const heartbeat = setInterval(() => {
    res.write(": heartbeat\n\n");
  }, 25000);

  // 4. Clean up memory the moment the user closes the tab
  req.on("close", () => {
    clearInterval(heartbeat);
    clients?.delete(res);
    if (clients && clients.size === 0) {
      clientsByEvent.delete(eventId);
    }
  });
}

export function broadcastEventUpdate(
  eventId: string,
  eventName: string,
  payload: unknown
): void {
  const clients = clientsByEvent.get(eventId);
  if (!clients || clients.size === 0) {
    return;
  }

  // Standard SSE format requires `event:`, `data:`, and TWO newlines (\n\n) at the end
  const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const clientRes of clients) {
    clientRes.write(message);
  }
}