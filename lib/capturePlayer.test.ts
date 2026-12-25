import { afterEach, describe, expect, it, vi } from "vitest";
import { loadClip } from "./capturePlayer";

const clip = { gloss: "HELLO", fps: 30, durationMs: 1000, frames: [{ time: 0, bones: {} }] };

describe("loadClip", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shares one download between callers", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => clip }));
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([loadClip("/shared.json"), loadClip("/shared.json")]);
    const c = await loadClip("/shared.json");
    expect(a).toEqual(clip);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed download", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...clip, frames: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => clip });
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadClip("/retry.json")).toBeNull();
    expect(await loadClip("/retry.json")).toBeNull();
    expect(await loadClip("/retry.json")).toBeNull();
    expect(await loadClip("/retry.json")).toEqual(clip);
  });
});
