import { describe, expect, it, vi } from "vitest";
import { buildInput, createDemoNames, createIdeaExtractor, createOpenAiNames } from "./names.ts";

describe("createIdeaExtractor", () => {
  it("yields each idea as soon as its object closes", () => {
    const extract = createIdeaExtractor();
    const json = JSON.stringify({
      names: [
        { name: "Mugkin", why: "A \"mug\" with a friendly ending." },
        { name: "Kilnfolk", why: "Craft, community." },
      ],
    });
    const chunks = json.match(/.{1,7}/gs)!;
    const seen: string[] = [];
    const at: number[] = [];
    chunks.forEach((chunk, i) => {
      for (const idea of extract(chunk)) {
        seen.push(`${idea.name}: ${idea.why}`);
        at.push(i);
      }
    });
    expect(seen).toEqual(['Mugkin: A "mug" with a friendly ending.', "Kilnfolk: Craft, community."]);
    expect(at[0]).toBeLessThan(chunks.length - 3);
  });

  it("tolerates whitespace between tokens", () => {
    const extract = createIdeaExtractor();
    expect(extract('{ "names": [ {\n  "name" : "Dawnloaf",\n  "why" : "Morning bread." } ]')).toEqual([
      { name: "Dawnloaf", why: "Morning bread." },
    ]);
  });
});

describe("buildInput", () => {
  it("lists feels and names to avoid", () => {
    const input = buildInput({ description: "A bakery", feels: ["warm", "nordic"], exclude: ["dawnloaf"], count: 12 });
    expect(input).toContain("What I'm naming: A bakery");
    expect(input).toContain("Feel: warm, nordic");
    expect(input).toContain("Already suggested: dawnloaf");
    expect(input).toContain("Suggest 12 names.");
  });
});

describe("createDemoNames", () => {
  it("builds the requested number of names from the description, skipping excluded ones", async () => {
    const generate = createDemoNames({ delayMs: 0 });
    const names: string[] = [];
    for await (const idea of generate(
      { description: "sourdough bakery", feels: [], exclude: ["sourdoughly"], count: 5 },
      new AbortController().signal,
    )) {
      names.push(idea.name);
    }
    expect(names).toHaveLength(5);
    expect(names).not.toContain("sourdoughly");
    expect(new Set(names).size).toBe(5);
  });
});

// A stand-in for the model API: one name, then either an ending or silence.
const fakeModel = (end: "incomplete" | "stalled") => {
  const text = '{"names":[{"name":"Kilnfolk","why":"Craft."},{"name":"Mu';
  const response = { id: "r1", object: "response", status: "in_progress", output: [] };
  const item = { id: "m1", type: "message", role: "assistant", status: "in_progress", content: [] };
  const events: Record<string, unknown>[] = [
    { type: "response.created", response },
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "m1", part: { type: "output_text", text: "", annotations: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "m1", delta: text },
  ];
  if (end === "incomplete") {
    const incomplete_details = { reason: "max_output_tokens" };
    events.push({ type: "response.incomplete", response: { ...response, status: "incomplete", incomplete_details, output: undefined } });
  }
  return async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          const sse = events.map((e, i) => `event: ${e.type}\ndata: ${JSON.stringify({ sequence_number: i, ...e })}\n\n`);
          controller.enqueue(new TextEncoder().encode(sse.join("")));
          if (end === "incomplete") controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
};

describe("createOpenAiNames", () => {
  it.each([
    ["incomplete", "cut short"],
    ["stalled", "took too long"],
  ] as const)("keeps the names that arrived and fails when the answer is %s", async (end, message) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const generate = createOpenAiNames({ apiKey: "test", model: "test", deadlineMs: 200, fetch: fakeModel(end) });
    const names: string[] = [];
    const run = async () => {
      const request = { description: "cups", feels: [], exclude: [], count: 12 };
      for await (const idea of generate(request, new AbortController().signal)) names.push(idea.name);
    };
    await expect(run()).rejects.toThrow(message);
    expect(names).toEqual(["Kilnfolk"]);
    error.mockRestore();
  });
});
