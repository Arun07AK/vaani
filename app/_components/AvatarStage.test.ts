// @vitest-environment happy-dom
import { act, Children, createElement, isValidElement, Suspense, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useCaptureQueue, type CaptureQueueItem } from "@/lib/stores/pipeline";
import { mount } from "@/test/mount";
import AvatarStage from "./AvatarStage";

/** What AvatarStage last handed to the VRM avatar. */
const vrm = vi.hoisted(() => ({
  onReady: undefined as (() => void) | undefined,
  captureElapsedSec: 0,
}));

// There is no WebGL here, so the 3D parts are replaced. What is left is the
// part under test: when a sign starts and when the next one follows.
vi.mock("./VRMAvatar", () => ({
  default: (props: typeof vrm) => {
    Object.assign(vrm, props);
    return null;
  },
}));
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: ReactNode }) =>
    Children.toArray(children).filter((c) => isValidElement(c) && c.type === Suspense),
  useFrame: () => {},
}));
const robot = vi.hoisted(() => ({ actions: {}, names: ["Idle"] }));
vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
  Stars: () => null,
  Environment: () => null,
  useGLTF: () => ({ scene: "robot", animations: [] }),
  useAnimations: () => robot,
}));

const sign = (gloss: string): CaptureQueueItem => ({ gloss, captureUrl: null, durationMs: 1000 });
const nowPlaying = () => useCaptureQueue.getState().current?.gloss ?? null;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

let page: Awaited<ReturnType<typeof mount>>;

async function openStage(files: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/signs/isl.csv"
        ? new Response("gloss,type,source\nI,clip,x")
        : new Response(null, { status: files.includes(url) ? 200 : 404 }),
    ),
  );
  page = await mount(createElement(AvatarStage));
  await act(async () => useCaptureQueue.getState().enqueue([sign("ONE"), sign("TWO")]));
}

describe("AvatarStage", { timeout: 60_000 }, () => {
  // Both are loaded on demand. Loading them here first takes that out of the timing.
  beforeAll(() => Promise.all([import("./VRMAvatar"), import("./FallbackAvatar")]), 60_000);
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    useCaptureQueue.getState().reset();
    vrm.onReady = undefined;
  });
  afterEach(async () => {
    await page.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("holds the signs until the avatar is there, then plays them from the start", async () => {
    await openStage(["/avatars/vaani.vrm"]);
    await wait(8000); // still downloading
    expect(nowPlaying()).toBe("ONE");
    expect(vrm.captureElapsedSec).toBe(0);

    await act(async () => vrm.onReady!());
    await wait(500);
    expect(nowPlaying()).toBe("ONE");
    expect(vrm.captureElapsedSec).toBeGreaterThan(0.4);
    expect(vrm.captureElapsedSec).toBeLessThanOrEqual(0.5);
    await wait(500);
    expect(nowPlaying()).toBe("TWO");
    await wait(1000);
    expect(nowPlaying()).toBeNull();
  });

  it.each([
    ["the robot", ["/avatars/vaani.glb"]],
    ["simple shapes", []],
  ])("plays the signs with %s when the avatar file is missing", async (_, files) => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // 3D tags are unknown to the DOM
    await openStage(files);
    // Counted in test time, so a slow machine changes nothing: 5 s for 2 s of signs.
    for (let i = 0; i < 50 && nowPlaying(); i++) await wait(100);
    expect(nowPlaying()).toBeNull();
  });
});
