import { afterEach, describe, expect, it, vi } from "vitest";
import { glossifyViaLlm } from "./glossifyLlm";

const reply = (body: unknown, ok = true) =>
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));

describe("glossifyViaLlm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("turns the server reply into uppercase tokens with their markers", async () => {
    reply({ glossed: ["you", "NAME", "WHAT"], nmms: [null, null, "wh"], cached: false });
    expect(await glossifyViaLlm("What is your name?")).toEqual([
      { text: "YOU" },
      { text: "NAME" },
      { text: "WHAT", nmm: "wh" },
    ]);
  });

  it("accepts fewer markers than glosses", async () => {
    reply({ glossed: ["I", "HAPPY"], nmms: [] });
    expect(await glossifyViaLlm("I am happy")).toEqual([{ text: "I" }, { text: "HAPPY" }]);
  });

  it.each([
    ["no glosses", { nmms: [] }],
    ["no markers", { glossed: ["I"] }],
    ["a gloss that is not text", { glossed: ["I", 2], nmms: [null, null] }],
    ["an unknown marker", { glossed: ["I"], nmms: ["smile"] }],
    ["a missing marker value", { glossed: ["I"], nmms: [undefined] }],
    ["null", null],
  ])("rejects a reply with %s, so the rules engine takes over", async (_, body) => {
    reply(body);
    expect(await glossifyViaLlm("hello")).toBeNull();
  });

  it("returns null when the server answers with an error", async () => {
    reply({ error: "OPENAI_API_KEY not set on server" }, false);
    expect(await glossifyViaLlm("hello")).toBeNull();
  });

  it("gives up on a server that never answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    let result: unknown = "waiting";
    void glossifyViaLlm("hello").then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(result).toBe("waiting"); // the server may still answer until then
    await vi.advanceTimersByTimeAsync(10_000);
    expect(result).toBeNull();
  });

  it("asks the server for words that match built-in object keys", async () => {
    reply({ glossed: ["CONSTRUCTOR"], nmms: [null] });
    expect(await glossifyViaLlm("constructor")).toEqual([{ text: "CONSTRUCTOR" }]);
  });
});
