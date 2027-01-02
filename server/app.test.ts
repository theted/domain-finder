import { describe, expect, it, vi } from "vitest";
import type { DomainResult, StreamEvent, Tld } from "../shared/domain.ts";
import { createApp, type AppDeps } from "./app.ts";
import { NamesError, type GenerateNames } from "./names.ts";
import { createDailyLimiter, createRateLimiter } from "./rate-limit.ts";

const ideas = (...names: string[]): GenerateNames =>
  async function* () {
    for (const name of names) yield { name, why: `Why ${name}` };
  };

const checkDomain = async (name: string, tld: Tld): Promise<DomainResult> => ({
  domain: `${name}.${tld}`,
  name,
  tld,
  status: name.startsWith("taken") ? "taken" : "available",
  certain: true,
});

const build = (overrides: Partial<AppDeps> = {}) =>
  createApp({
    generateNames: ideas("Mugkin", "takenly"),
    checkDomain,
    rateLimit: createRateLimiter(100),
    checkLimit: createRateLimiter(100),
    clientKey: () => "test",
    demo: false,
    model: "test-model",
    ...overrides,
  });

const post = (app: ReturnType<typeof build>, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const events = async (res: Response) =>
  (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as StreamEvent);

describe("POST /api/search", () => {
  it("streams names, then a result per domain, then done", async () => {
    const res = await post(build(), "/api/search", { description: "ceramic cups", tlds: ["com", "io"] });
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");

    const stream = await events(res);
    expect(stream.filter((e) => e.type === "name")).toEqual([
      { type: "name", name: "mugkin", why: "Why Mugkin" },
      { type: "name", name: "takenly", why: "Why takenly" },
    ]);
    const domains = stream.flatMap((e) => (e.type === "domain" ? [`${e.domain}:${e.status}`] : []));
    expect(domains.sort()).toEqual(["mugkin.com:available", "mugkin.io:available", "takenly.com:taken", "takenly.io:taken"]);
    const generated = stream.findIndex((e) => e.type === "generated");
    expect(stream[generated]).toEqual({ type: "generated", count: 2 });
    expect(generated).toBeGreaterThan(stream.findLastIndex((e) => e.type === "name"));
    expect(stream.at(-1)).toEqual({ type: "done" });
  });

  it("drops duplicates, unusable names and names already shown", async () => {
    const app = build({ generateNames: ideas("Mugkin", "mugkin.com", "!!", "Kilnfolk") });
    const stream = await events(await post(app, "/api/search", { description: "cups", tlds: ["com"], exclude: ["KILNFOLK"] }));
    expect(stream.filter((e) => e.type === "name").map((e) => e.type === "name" && e.name)).toEqual(["mugkin"]);
  });

  it("passes the request through to the name generator", async () => {
    const generateNames = vi.fn(ideas("kiln"));
    await post(build({ generateNames }), "/api/search", {
      description: "  a bakery  ",
      feels: ["warm"],
      tlds: ["se"],
      exclude: ["Dawnloaf"],
    });
    expect(generateNames.mock.calls[0]![0]).toEqual({ description: "a bakery", feels: ["warm"], exclude: ["dawnloaf"], count: 12 });
  });

  it("rejects requests it can't use", async () => {
    const app = build();
    const res = await post(app, "/api/search", { description: "x", tlds: ["com"] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Describe what you're naming." });
    expect((await post(app, "/api/search", { description: "cups", tlds: [] })).status).toBe(400);
    expect((await post(app, "/api/search", { description: "cups", tlds: ["museum"] })).status).toBe(400);
  });

  it("ends the stream with an error event when generation fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: GenerateNames = async function* () {
      yield { name: "first", why: "" };
      throw new Error("model down");
    };
    const stream = await events(await post(build({ generateNames: failing }), "/api/search", { description: "cups", tlds: ["com"] }));
    expect(stream.at(-1)).toMatchObject({ type: "error" });
    error.mockRestore();
  });

  it("checks the names that did arrive before saying the list was cut short", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const cut: GenerateNames = async function* () {
      yield { name: "first", why: "" };
      throw new NamesError("The list of names was cut short. Try again for more.");
    };
    const slow = async (name: string, tld: Tld) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return checkDomain(name, tld);
    };
    const app = build({ generateNames: cut, checkDomain: slow });
    const stream = await events(await post(app, "/api/search", { description: "cups", tlds: ["com"] }));
    expect(stream.map((e) => e.type)).toEqual(["name", "domain", "error"]);
    expect(stream.at(-1)).toMatchObject({ message: "The list of names was cut short. Try again for more." });
    error.mockRestore();
  });

  it("says so when no names come back", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const stream = await events(await post(build({ generateNames: ideas() }), "/api/search", { description: "cups", tlds: ["com"] }));
    expect(stream).toEqual([{ type: "error", message: "No new names came back. Try again, or describe it differently." }]);
    error.mockRestore();
  });

  it("limits searches per client per day", async () => {
    const app = build({ rateLimit: createDailyLimiter(1, () => 0) });
    expect((await post(app, "/api/search", { description: "cups", tlds: ["com"] })).status).toBe(200);
    const res = await post(app, "/api/search", { description: "cups", tlds: ["com"] });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("86400");
    expect(await res.json()).toEqual({
      code: "daily_limit",
      error: "You've used today's five free name searches. Try again tomorrow, or contact us about a specific project.",
    });
  });
});

describe("POST /api/check", () => {
  it("checks your own names without calling the model", async () => {
    const generateNames = vi.fn(ideas());
    const stream = await events(await post(build({ generateNames }), "/api/check", { names: ["My Name", "takenco"], tlds: ["com"] }));
    expect(generateNames).not.toHaveBeenCalled();
    expect(stream.filter((e) => e.type === "name").map((e) => e.type === "name" && e.name)).toEqual(["myname", "takenco"]);
    expect(stream.filter((e) => e.type === "domain")).toHaveLength(2);
  });
});

describe("request limits", () => {
  const check = { names: ["kiln"], tlds: ["com"] };

  it("limits checks of your own names separately from searches", async () => {
    const app = build({ checkLimit: createRateLimiter(1) });
    expect((await post(app, "/api/check", check)).status).toBe(200);
    const res = await post(app, "/api/check", check);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toMatch(/hourly limit for domain checks/);
    expect((await post(app, "/api/search", { description: "cups", tlds: ["com"] })).status).toBe(200);
  });

  it("accepts only JSON, without spending a search", async () => {
    const generateNames = vi.fn(ideas());
    const res = await build({ generateNames }).request("/api/search", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ description: "cups", tlds: ["com"] }),
    });
    expect(res.status).toBe(415);
    expect(generateNames).not.toHaveBeenCalled();
  });

  it("refuses oversized bodies", async () => {
    const res = await post(build(), "/api/check", { ...check, padding: "x".repeat(40_000) });
    expect(res.status).toBe(413);
  });

  it("forbids framing and content sniffing", async () => {
    const res = await build().request("/api/health");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("GET /api/health", () => {
  it("says whether names are real", async () => {
    const res = await build({ demo: true }).request("/api/health");
    expect(await res.json()).toEqual({ ok: true, demo: true, model: "test-model" });
  });
});
