import { NextResponse } from "next/server";

/**
 * Checks shared by the two routes that spend money on the OpenAI key.
 *
 * What they do not cover:
 * - They are not a login. The origin check stops other websites from using a
 *   visitor's browser. A script can send any Origin header it likes.
 * - The counter lives in the memory of one server process. On serverless
 *   hosting such as Vercel, every running instance has its own counter, and a
 *   new instance or a deploy starts at zero. One address can therefore get
 *   more than the limit, and many addresses are not limited together.
 * So this slows down one noisy client, but it does not cap the bill. For that,
 * set a budget on the OpenAI account, or count in a shared store or firewall.
 */

const WINDOW_MS = 60_000;

/** The extension sends 40 audio chunks a minute. This leaves room for three
 *  people who share one address, at home or in a classroom. */
export const MAX_REQUESTS_PER_MINUTE = 120;

let windowStart = 0;
let counts = new Map<string, number>();

/** Our own pages (including /embed inside the extension) and the extension. */
function isAllowedOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return false;
  // Unpacked installs have a different id each, so any extension is accepted.
  if (origin.startsWith("chrome-extension://")) return true;
  try {
    const host = headers.get("x-forwarded-host") ?? headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false; // "null", sent by sandboxed pages
  }
}

/** Counts the request. Returns the seconds to wait if it is one too many. */
function secondsToWait(headers: Headers, route: string): number {
  const now = Date.now();
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    counts = new Map(); // also keeps the map from growing for ever
  }
  // Vercel sets this header itself. On a server of your own, put a proxy in
  // front that does the same, or clients can choose their own address.
  const address = headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const key = `${route} ${address}`;
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  if (count <= MAX_REQUESTS_PER_MINUTE) return 0;
  return Math.ceil((windowStart + WINDOW_MS - now) / 1000);
}

/** The response to send instead of doing the work, or null to go ahead. */
export function refuse(request: Request, route: string): NextResponse | null {
  if (!isAllowedOrigin(request.headers)) {
    return NextResponse.json({ error: "origin not allowed" }, { status: 403 });
  }
  const wait = secondsToWait(request.headers, route);
  if (wait > 0) {
    return NextResponse.json(
      { error: "too many requests, try again in a minute" },
      { status: 429, headers: { "Retry-After": String(wait) } },
    );
  }
  return null;
}

/**
 * Reads the body, or returns null if it is over the limit. A declared size
 * that is too big is refused before anything is read; without one, or with a
 * wrong one, reading stops at the limit.
 */
export async function readBody(request: Request, maxBytes: number): Promise<Blob | null> {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks);
}
