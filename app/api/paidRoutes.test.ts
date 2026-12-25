import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_REQUESTS_PER_MINUTE } from "@/lib/paidRouteGuard";
import { POST as glossify } from "./glossify-llm/route";
import { POST as transcribe } from "./transcribe/route";

const SITE = { host: "vaani.test", origin: "https://vaani.test" };

/** Stands in for the OpenAI API. No request leaves the test. */
const openai = vi.fn<typeof fetch>();
const answer = async (url: unknown) =>
  Response.json(
    String(url).includes("audio")
      ? { text: "hello" }
      : { choices: [{ message: { content: '{"glossed":["HELLO"],"nmms":[null]}' } }] },
  );

let address = 0;
const newAddress = () => `10.0.0.${++address}`;

/** Test time only moves forward, so each test can start in a fresh minute. */
let clock = Date.now();
const skip = (ms: number) => vi.setSystemTime((clock += ms));

function request(headers: Record<string, string>, body: BodyInit) {
  return new Request("https://vaani.test/api", {
    method: "POST",
    headers: { "x-forwarded-for": newAddress(), ...headers },
    body,
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  });
}

function audioForm(text = "sound") {
  const form = new FormData();
  form.append("audio", new File([text], "rec.webm", { type: "audio/webm" }));
  form.append("lang", "hi-IN");
  return form;
}

const routes = [
  { name: "transcribe", post: transcribe, body: () => audioForm(), limit: 25 * 1024 * 1024 },
  { name: "glossify-llm", post: glossify, body: () => '{"text":"hello there"}', limit: 16 * 1024 },
];

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubGlobal("fetch", openai.mockImplementation(answer));
});
afterEach(() => {
  openai.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(routes)("/api/$name", { timeout: 60_000 }, ({ post, body, limit }) => {
  it.each([
    ["our own pages", SITE],
    ["our own pages behind a proxy", { ...SITE, host: "10.1.1.1", "x-forwarded-host": "vaani.test" }],
    ["the extension", { ...SITE, origin: "chrome-extension://abcdefghijklmnop" }],
  ])("answers %s", async (_, headers) => {
    expect((await post(request(headers, body()))).status).toBe(200);
  });

  it.each([
    ["another website", { ...SITE, origin: "https://other.test" }],
    ["a sandboxed page", { ...SITE, origin: "null" }],
    ["a request without an origin", { host: SITE.host }],
  ])("refuses %s", async (_, headers) => {
    expect((await post(request(headers, body()))).status).toBe(403);
    expect(openai).not.toHaveBeenCalled();
  });

  it("refuses a body that says it is too big without reading it", async () => {
    const read = vi.fn();
    const stream = new ReadableStream({ pull: read }, { highWaterMark: 0 });
    const size = String(limit * 2);
    const res = await post(request({ ...SITE, "content-length": size }, stream));
    expect(res.status).toBe(413);
    expect(read).not.toHaveBeenCalled();
  });

  it("stops reading a body of unknown size at the limit", async () => {
    const chunk = new Uint8Array(limit / 4);
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        sent += chunk.length;
        controller.enqueue(chunk);
        if (sent >= limit * 3) controller.close();
      },
    });
    expect((await post(request(SITE, stream))).status).toBe(413);
    expect(sent).toBeLessThan(limit * 2);
    expect(openai).not.toHaveBeenCalled();
  });

  it("limits each address to a number of requests per minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const busy = { ...SITE, "x-forwarded-for": newAddress() };
    // An empty body is turned down later (400), but it counts all the same.
    const send = async (headers: Record<string, string>) => post(request(headers, ""));
    skip(120_000);
    for (let i = 0; i < MAX_REQUESTS_PER_MINUTE; i++) {
      expect((await send(busy)).status).toBe(400);
    }
    const refused = await send(busy);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBe(60);
    expect((await send(SITE)).status).toBe(400); // someone else

    skip(60_000);
    expect((await send(busy)).status).toBe(400);
  });
});

describe("/api/transcribe", { timeout: 60_000 }, () => {
  it("passes the audio and the language on unchanged", async () => {
    const res = await transcribe(request(SITE, audioForm("some sound")));
    expect(await res.json()).toEqual({ transcript: "hello", language: "hi" });
    const sent = openai.mock.calls[0][1]!.body as FormData;
    expect(await (sent.get("file") as File).text()).toBe("some sound");
    expect(sent.get("language")).toBe("hi");
  });

  it("gives up when OpenAI does not answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    openai.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );
    const pending = transcribe(request(SITE, audioForm()));
    await vi.waitFor(() => expect(openai).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await pending).status).toBe(504);
  });
});
