import { isIPv6 } from "node:net";

// Ceilings for a public deploy, per client. In-memory is enough for a single process.

const WINDOW_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RateLimiter = (key: string) => { ok: true } | { ok: false; retryAfterSeconds: number };

// Sliding one-hour window.
export const createRateLimiter = (perHour: number, now: () => number = Date.now): RateLimiter => {
  const hits = new Map<string, number[]>();

  return (key) => {
    if (perHour <= 0) return { ok: true };
    const time = now();
    const recent = (hits.get(key) ?? []).filter((t) => t > time - WINDOW_MS);

    if (recent.length >= perHour) {
      hits.set(key, recent);
      return { ok: false, retryAfterSeconds: Math.ceil((recent[0]! + WINDOW_MS - time) / 1000) };
    }

    recent.push(time);
    hits.set(key, recent);
    if (hits.size > 10_000) {
      for (const [k, times] of hits) if (times.at(-1)! <= time - WINDOW_MS) hits.delete(k);
    }
    return { ok: true };
  };
};

// Calendar-day (UTC) allowance, for generated searches: each one costs an OpenAI call.
export const createDailyLimiter = (perDay: number, now: () => number = Date.now): RateLimiter => {
  const hits = new Map<string, { day: number; count: number }>();

  return (key) => {
    if (perDay <= 0) return { ok: true };
    const time = now();
    const day = Math.floor(time / DAY_MS);
    const previous = hits.get(key);
    const count = previous?.day === day ? previous.count : 0;

    if (count >= perDay) return { ok: false, retryAfterSeconds: Math.ceil(((day + 1) * DAY_MS - time) / 1000) };

    hits.set(key, { day, count: count + 1 });
    if (hits.size > 10_000) {
      for (const [k, entry] of hits) if (entry.day < day) hits.delete(k);
    }
    return { ok: true };
  };
};

// Each trusted proxy appends the address it saw to X-Forwarded-For, so behind `hops` of them
// the client is the entry `hops` places from the right. Anything further left was sent by the
// client and can be anything, so it never decides whose limit a request counts against.
export const clientAddress = (forwardedFor: string | undefined, remote: string | undefined, hops: number) => {
  if (hops > 0 && forwardedFor) {
    const chain = forwardedFor
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const address = chain.at(-hops);
    if (address) return address;
  }
  return remote || "unknown";
};

// A home or a server is usually handed a whole IPv6 /64, so every address in it shares one limit.
export const limitKey = (address: string) => {
  const bare = address.split("%")[0]!;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1];
  if (mapped) return mapped;
  if (!isIPv6(bare)) return address;
  const [head = "", tail] = bare.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const left = groups(head);
  const right = groups(tail);
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const prefix = [...left, ...Array<string>(zeros).fill("0"), ...right].slice(0, 4);
  return `${prefix.map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
};
