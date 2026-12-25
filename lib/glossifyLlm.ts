"use client";

import type { GlossToken, NMM } from "./stores/pipeline";

const isNmm = (v: unknown): v is NMM => v === "wh" || v === "neg" || v === "yn";

/**
 * Checks the reply from /api/glossify-llm and turns it into tokens, or returns
 * null if it has the wrong shape. Written by hand because this is the only
 * check the browser needs, and zod would add about 250 KB of script for it.
 */
function parseResponse(data: unknown): GlossToken[] | null {
  const { glossed, nmms } = (data ?? {}) as { glossed?: unknown; nmms?: unknown };
  if (!Array.isArray(glossed) || !glossed.every((g) => typeof g === "string")) return null;
  if (!Array.isArray(nmms) || !nmms.every((n) => n === null || isNmm(n))) return null;
  return glossed.map((text: string, i) => {
    const t: GlossToken = { text: text.toUpperCase() };
    if (nmms[i]) t.nmm = nmms[i];
    return t;
  });
}

const LOCAL_CACHE_KEY = "vaani.llm.gloss.v1";
const LOCAL_CACHE_MAX = 50;

// The server gives up after 15 s. This is longer, so a reply that was paid for
// still arrives, but a dead connection can't hold up the next sentence.
const REPLY_TIMEOUT_MS = 20_000;

type LocalCache = Record<string, GlossToken[]>;

function loadLocalCache(): LocalCache {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
    return raw ? (JSON.parse(raw) as LocalCache) : {};
  } catch {
    return {};
  }
}

function saveLocalCache(next: LocalCache) {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(next);
    const bounded = entries.slice(-LOCAL_CACHE_MAX);
    window.localStorage.setItem(
      LOCAL_CACHE_KEY,
      JSON.stringify(Object.fromEntries(bounded)),
    );
  } catch {
    // quota / privacy mode
  }
}

export async function glossifyViaLlm(
  text: string,
  signal?: AbortSignal,
): Promise<GlossToken[] | null> {
  const key = text.trim().toLowerCase();
  const cache = loadLocalCache();
  if (Object.hasOwn(cache, key)) return cache[key];

  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, REPLY_TIMEOUT_MS);
  signal?.addEventListener("abort", abort);
  try {
    const res = await fetch("/api/glossify-llm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const tokens = parseResponse(data);
    if (!tokens) return null;
    cache[key] = tokens;
    saveLocalCache(cache);
    return tokens;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
