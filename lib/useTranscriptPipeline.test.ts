// @vitest-environment happy-dom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@/test/mount";
import { useCaptureQueue, useTranscriptionStore } from "./stores/pipeline";
import { useTranscriptPipeline } from "./useTranscriptPipeline";

/** Waits for a condition. The long limit is only there to end a hanging test. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000 });

/** One /api/glossify-llm request the test can answer when it wants to. */
type Call = { text: string; aborted: boolean; answer: (gloss: string) => Promise<void> };

let calls: Call[];
let page: Awaited<ReturnType<typeof mount>>;

const json = (body: unknown) => new Response(JSON.stringify(body));

function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  if (url === "/signs/isl.csv") return Promise.resolve(new Response("gloss,type,source\nI,clip,x"));
  if (url.endsWith("manifest.json")) return Promise.resolve(json({}));
  return new Promise((resolve, reject) => {
    const call: Call = {
      text: JSON.parse(String(init?.body)).text,
      aborted: false,
      answer: (gloss) => act(async () => resolve(json({ glossed: [gloss], nmms: [null] }))),
    };
    init?.signal?.addEventListener("abort", () => {
      call.aborted = true;
      reject(new Error("aborted"));
    });
    calls.push(call);
  });
}

const say = (text: string) =>
  act(async () => useTranscriptionStore.getState().setTranscript(text));

const signs = () => {
  const { current, queue } = useCaptureQueue.getState();
  return [current, ...queue].map((item) => item?.gloss);
};

function Page() {
  useTranscriptPipeline();
  return null;
}

describe("useTranscriptPipeline", { timeout: 60_000 }, () => {
  beforeEach(async () => {
    calls = [];
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(fakeFetch));
    useTranscriptionStore.getState().reset();
    useCaptureQueue.getState().reset();
    page = await mount(createElement(Page));
  });
  afterEach(async () => {
    await page.unmount();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("finishes the sentence in progress, then takes only the newest one", async () => {
    await say("first");
    await say("second");
    await say("third");
    await say("fourth");
    expect(calls.map((c) => c.text)).toEqual(["first"]);

    await calls[0].answer("GOOD");
    await until(() => expect(signs()).toEqual(["GOOD"]));
    await until(() => expect(calls.map((c) => c.text)).toEqual(["first", "fourth"]));

    await calls[1].answer("EAT");
    await until(() => expect(signs()).toEqual(["GOOD", "EAT"]));
    expect(calls.some((c) => c.aborted)).toBe(false);
    expect(useTranscriptionStore.getState().isGenerating).toBe(false);
  });

  it("drops the sentence in progress and the waiting one on reset", async () => {
    await say("first");
    await say("second");
    await act(async () => useTranscriptionStore.getState().reset());
    await say("after reset");
    await until(() => expect(calls.at(-1)?.text).toBe("after reset"));
    await calls[0].answer("GOOD");
    await calls.at(-1)!.answer("EAT");
    await until(() => expect(signs()).toEqual(["EAT"]));
    expect(calls.map((c) => c.text)).toEqual(["first", "after reset"]);
  });

  it("keeps going after a sentence that fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { enqueue } = useCaptureQueue.getState();
    useCaptureQueue.setState({
      enqueue: () => {
        useCaptureQueue.setState({ enqueue });
        throw new Error("boom");
      },
    });
    await say("first");
    await say("second");
    await calls[0].answer("GOOD");
    await until(() => expect(calls).toHaveLength(2));
    await calls[1].answer("EAT");
    await until(() => expect(signs()).toEqual(["EAT"]));
  });
});
