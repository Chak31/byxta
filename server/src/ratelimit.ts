import type { Redis } from "ioredis";

export async function takeSlot(redis: Redis, key: string, ttlSeconds: number): Promise<boolean> {
  const set = await redis.set(key, "1", "EX", ttlSeconds, "NX");
  return set === "OK";
}

export async function countWithin(redis: Redis, key: string, windowSeconds: number): Promise<number> {
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, windowSeconds);
  return n;
}
