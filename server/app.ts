import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { stream } from "hono/streaming";
import { z } from "zod";
import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  FEELS,
  MAX_FEELS,
  MAX_OWN_NAMES,
  MAX_TLDS,
  NAMES_PER_BATCH,
  TLDS,
  toLabel,
  type DomainResult,
  type HealthResponse,
  type StreamEvent,
  type Tld,
} from "../shared/domain.ts";
import { NamesError, type GenerateNames } from "./names.ts";
import type { RateLimiter } from "./rate-limit.ts";

export type AppDeps = {
  generateNames: GenerateNames;
  checkDomain: (name: string, tld: Tld) => Promise<DomainResult>;
  rateLimit: RateLimiter;
  // Checking your own names costs no model call, but each one is many registry and DNS lookups.
  checkLimit: RateLimiter;
  clientKey: (c: Context) => string;
  demo: boolean;
  model: string;
};

const tlds = z.array(z.enum(TLDS)).min(1, "Pick at least one domain ending.").max(MAX_TLDS);

const SearchSchema = z.object({
  description: z.string().trim().min(DESCRIPTION_MIN, "Describe what you're naming.").max(DESCRIPTION_MAX),
  feels: z.array(z.enum(FEELS)).max(MAX_FEELS).default([]),
  tlds,
  exclude: z.array(z.string().max(63)).max(300).default([]),
});

const CheckSchema = z.object({
  names: z.array(z.string().max(80)).min(1).max(MAX_OWN_NAMES),
  tlds,
});

type Send = (event: StreamEvent) => Promise<void>;

// Responses are newline-delimited JSON: one StreamEvent per line, ending with
// "done" or "error". Writes are chained so concurrent domain checks can't interleave.
const ndjson = (c: Context, run: (send: Send, signal: AbortSignal) => Promise<void>) => {
  c.header("content-type", "application/x-ndjson; charset=utf-8");
  c.header("cache-control", "no-store");
  c.header("x-accel-buffering", "no");

  return stream(c, async (out) => {
    const abort = new AbortController();
    out.onAbort(() => abort.abort());

    let queue = Promise.resolve();
    const send: Send = (event) =>
      (queue = queue.then(async () => {
        if (!out.aborted) await out.write(`${JSON.stringify(event)}\n`);
      }));

    try {
      await run(send, abort.signal);
      await send({ type: "done" });
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error("Stream failed:", error);
      const message =
        error instanceof NamesError ? error.message : "Name ideas couldn't be generated. Try again in a moment.";
      await send({ type: "error", message });
    }
  });
};

// Room for the largest request the schemas accept, and not much more.
const MAX_BODY_BYTES = 32 * 1024;

const badRequest = (c: Context, error: z.ZodError) =>
  c.json({ error: error.issues[0]?.message ?? "Invalid request." }, 400);

export const createApp = (deps: AppDeps) => {
  const app = new Hono();

  // HTTPS is the host nginx's business, so no HSTS from here.
  app.use(secureHeaders({ referrerPolicy: "strict-origin-when-cross-origin", strictTransportSecurity: false }));
  app.use(
    "/api/*",
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: "That request is too large." }, 413) }),
  );
  // Only JSON: a browser asks permission before another site may send it, and this API never gives it.
  app.use("/api/*", async (c, next) => {
    const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (c.req.method === "POST" && type !== "application/json") return c.json({ error: "Send JSON." }, 415);
    await next();
  });

  const overLimit = (c: Context, limit: RateLimiter, what: string) => {
    const limited = limit(deps.clientKey(c));
    if (limited.ok) return null;
    const minutes = Math.ceil(limited.retryAfterSeconds / 60);
    c.header("retry-after", String(limited.retryAfterSeconds));
    return c.json(
      { error: `That's the hourly limit for ${what}. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
      429,
    );
  };

  app.get("/api/health", (c) => c.json<HealthResponse>({ ok: true, demo: deps.demo, model: deps.model }));

  app.post("/api/search", async (c) => {
    const parsed = SearchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);

    const limited = deps.rateLimit(deps.clientKey(c));
    if (!limited.ok) {
      c.header("retry-after", String(limited.retryAfterSeconds));
      return c.json(
        {
          code: "daily_limit",
          error: "You've used today's five free name searches. Try again tomorrow, or contact us about a specific project.",
        },
        429,
      );
    }

    const { description, feels, tlds, exclude } = parsed.data;
    return ndjson(c, async (send, signal) => {
      const seen = new Set(exclude.map(toLabel).filter((label) => label !== null));
      const checks: Promise<void>[] = [];

      const ideas = deps.generateNames(
        { description, feels, exclude: [...seen], count: NAMES_PER_BATCH },
        signal,
      );
      let count = 0;
      try {
        for await (const idea of ideas) {
          const name = toLabel(idea.name);
          if (!name || seen.has(name)) continue;
          seen.add(name);
          count++;
          await send({ type: "name", name, why: idea.why.trim() });
          for (const tld of tlds) checks.push(deps.checkDomain(name, tld).then((r) => send({ type: "domain", ...r })));
        }
        if (!count) {
          console.error("The model suggested no usable new names.");
          throw new NamesError("No new names came back. Try again, or describe it differently.");
        }
      } catch (error) {
        // The names already sent stay on screen, so finish checking them before reporting.
        await Promise.all(checks);
        throw error;
      }
      await send({ type: "generated", count });
      await Promise.all(checks);
    });
  });

  app.post("/api/check", async (c) => {
    const parsed = CheckSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);

    const names = [...new Set(parsed.data.names.map(toLabel).filter((label) => label !== null))];
    if (!names.length) return c.json({ error: "Use letters, digits or hyphens, at least two characters." }, 400);

    const limited = overLimit(c, deps.checkLimit, "domain checks");
    if (limited) return limited;

    return ndjson(c, async (send) => {
      const checks = names.flatMap((name) => [
        send({ type: "name", name, why: "" }),
        ...parsed.data.tlds.map((tld) => deps.checkDomain(name, tld).then((r) => send({ type: "domain", ...r }))),
      ]);
      await Promise.all(checks);
    });
  });

  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

  return app;
};
