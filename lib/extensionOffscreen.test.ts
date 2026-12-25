import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync("vaani-ext/offscreen.js", "utf8");

/** Runs the extension's offscreen script against stubbed browser APIs. */
function loadOffscreen(transcript: string) {
  const sent: Array<{ type: string; transcript?: string }> = [];
  const requested: string[] = [];
  let onMessage: (msg: unknown) => void = () => {};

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
      this.listeners.dataavailable({ data: new Blob([new Uint8Array(6000)]) });
      this.listeners.stop({});
    }
  }

  vm.runInNewContext(SOURCE, {
    Blob,
    File,
    FormData,
    console: { log() {}, error() {} },
    setTimeout,
    clearTimeout,
    location: { hostname: "extension-id" },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
    AudioContext: class {
      createMediaStreamSource = () => ({ connect() {} });
      close() {}
    },
    MediaRecorder: FakeRecorder,
    chrome: {
      runtime: {
        sendMessage: (msg: { type: string }) => sent.push(msg),
        onMessage: { addListener: (fn: typeof onMessage) => (onMessage = fn) },
      },
    },
    fetch: async (url: string) => {
      requested.push(url);
      return { ok: true, json: async () => ({ transcript }) };
    },
  });

  return { sent, requested, message: (msg: unknown) => onMessage(msg) };
}

describe("extension offscreen capture", () => {
  afterEach(() => vi.useRealTimers());

  it("sends each audio chunk to /api/transcribe and nowhere else", async () => {
    vi.useFakeTimers();
    const ext = loadOffscreen("hello my friend");
    ext.message({ type: "vaani.start", streamId: "stream-1234" });
    await vi.advanceTimersByTimeAsync(3100); // two 1.5 s chunks

    expect(ext.requested).toEqual([
      "https://vaani-gold.vercel.app/api/transcribe",
      "https://vaani-gold.vercel.app/api/transcribe",
    ]);
    expect(
      ext.sent.filter((m) => m.type === "vaani.transcript").map((m) => m.transcript),
    ).toEqual(["hello my friend", "hello my friend"]);
  });
});
