// @vitest-environment happy-dom
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MicControl from "@/app/_components/MicControl";
import { mount } from "@/test/mount";
import { useTranscriptionStore } from "./stores/pipeline";

/** One getUserMedia call; the test decides when the user allows it. */
type Prompt = { stopped: boolean; allow: () => Promise<void> };

let prompts: Prompt[];
let page: Awaited<ReturnType<typeof mount>>;

function getUserMedia() {
  return new Promise((resolve) => {
    const prompt: Prompt = {
      stopped: false,
      allow: () => act(async () => resolve({ getTracks: () => [track] })),
    };
    const track = { stop: () => (prompt.stopped = true) };
    prompts.push(prompt);
  });
}

class FakeRecorder {
  static isTypeSupported = () => true;
  mimeType = "audio/webm";
  state = "inactive";
  private listeners: Record<string, (e: unknown) => void> = {};
  addEventListener(name: string, fn: (e: unknown) => void) {
    this.listeners[name] = fn;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.listeners.dataavailable({ data: new Blob(["sound"]) });
    this.listeners.stop({});
  }
}

const micButton = () => page.container.querySelector("button")!;
const press = () =>
  act(async () => micButton().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
const release = () =>
  act(async () => micButton().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
const isRecording = () => useTranscriptionStore.getState().isRecording;

// happy-dom has no Web Speech API, so the button records and uploads.
describe("hold-to-talk button", { timeout: 60_000 }, () => {
  beforeEach(async () => {
    prompts = [];
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ transcript: "" }))),
    );
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
    useTranscriptionStore.getState().reset();
    page = await mount(createElement(MicControl));
  });
  afterEach(async () => {
    await page.unmount();
    vi.unstubAllGlobals();
  });

  it("records while held and uploads on release", async () => {
    await press();
    await prompts[0].allow();
    expect(isRecording()).toBe(true);
    await release();
    expect(isRecording()).toBe(false);
    expect(prompts[0].stopped).toBe(true);
    expect(fetch).toHaveBeenCalledWith("/api/transcribe", expect.anything());
  });

  it("leaves the mic off when the button is released before permission is given", async () => {
    await press();
    await release();
    await prompts[0].allow();
    expect(isRecording()).toBe(false);
    expect(prompts[0].stopped).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("records the second press when the first was released too early", async () => {
    await press();
    await release();
    await press();
    await prompts[0].allow();
    expect(isRecording()).toBe(false);
    await prompts[1].allow();
    expect(isRecording()).toBe(true);
    expect([prompts[0].stopped, prompts[1].stopped]).toEqual([true, false]);
  });

  it("leaves the mic off when the page goes away before permission is given", async () => {
    await press();
    await page.unmount();
    await prompts[0].allow();
    expect(prompts[0].stopped).toBe(true);
  });
});
