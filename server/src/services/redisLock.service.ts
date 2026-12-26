import crypto from "crypto";
import { redis } from "../config/redis";

// Lua script runs atomically inside Redis:
// Only delete the lock if its stored token still matches OUR token.
const RELEASE_LOCK_LUA = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

export function buildSeatLockKey(eventId: string, seatNumber: string): string {
  return `lock:seat:${eventId}:${seatNumber.toUpperCase()}`;
}

export async function acquireSeatLock(
  lockKey: string,
  ttlMs: number = 5000
): Promise<string | null> {
  const lockToken = crypto.randomUUID();

  // NX = only set if key does NOT exist
  // PX = auto-expire after ttlMs milliseconds (prevents deadlocks if server crashes)
  const result = await redis.set(lockKey, lockToken, "PX", ttlMs, "NX");

  return result === "OK" ? lockToken : null;
}

export async function releaseSeatLock(
  lockKey: string,
  lockToken: string
): Promise<boolean> {
  const deleted = await redis.eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken);
  return Number(deleted) === 1;
}