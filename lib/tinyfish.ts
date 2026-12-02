import { createLimiter } from "./concurrency";
import type { SearchResultItem, SourceHealthStatus } from "./types";

const TINYFISH_SEARCH_URL = "https://api.search.tinyfish.ai";
const TINYFISH_FETCH_URL = "https://api.fetch.tinyfish.ai";

const SEARCH_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 150_000;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_FETCH_BATCH = 10;

// Max 4 parallel TinyFish calls across Search & Fetch
const tinyfishLimiter = createLimiter(4);

export class FriendlyApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "FriendlyApiError";
    this.status = status;
  }
}

export function mapTinyFishStatusToMessage(status: number): string {
  if (status === 401 || status === 403) return "Your API key looks wrong";
  if (status === 429) return "Too many requests, wait a minute";
  if (status === 402) return "Daily free limit reached";
  return "Couldn't reach TinyFish";
}

function getTinyFishKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new FriendlyApiError(401, "Your API key looks wrong");
  }
  return key;
}

async function fetchWithRetry429(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch {
      throw new FriendlyApiError(503, "Couldn't reach TinyFish");
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await attempt();
  if (res.status === 429) {
    console.warn("[TinyFish] 429 rate limit hit, retrying once after 3s...");
    await new Promise((r) => setTimeout(r, 3000));
    res = await attempt();
  }
  return res;
}

export interface TinyFishSearchParams {
  query: string;
  afterDate?: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  logRawResponse?: boolean;
}

export async function tinyfishSearch(
  params: TinyFishSearchParams
): Promise<SearchResultItem[]> {
  const apiKey = getTinyFishKey();

  const searchParams = new URLSearchParams({
    query: params.query,
    location: "IN",
    language: "en",
  });

  if (params.afterDate) {
    searchParams.set("after_date", params.afterDate);
  }
  if (params.includeDomains && params.includeDomains.length > 0) {
    searchParams.set("include_domains", params.includeDomains.join(","));
  }
  if (params.excludeDomains && params.excludeDomains.length > 0) {
    searchParams.set("exclude_domains", params.excludeDomains.join(","));
  }

  const endpoint = `${TINYFISH_SEARCH_URL}?${searchParams.toString()}`;

  return tinyfishLimiter(async () => {
    const res = await fetchWithRetry429(
      endpoint,
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
        },
      },
      SEARCH_TIMEOUT_MS
    );

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error(`[TinyFish Search] HTTP ${res.status}: ${text}`);
      if (res.status === 401 || res.status === 402 || res.status === 429) {
        throw new FriendlyApiError(res.status, mapTinyFishStatusToMessage(res.status));
      }
      // For non-fatal search errors (e.g. 400/500 on a specific query), return []
      return [];
    }

    const raw = await res.json();
    if (params.logRawResponse) {
      console.log(
        "[TinyFish Search] Raw response of first call:",
        JSON.stringify(raw, null, 2).slice(0, 2000)
      );
    }

    const results = Array.isArray(raw?.results) ? raw.results : [];
    return results.map((r: Record<string, unknown>) => ({
      position: typeof r.position === "number" ? r.position : undefined,
      title: String(r.title ?? ""),
      snippet: String(r.snippet ?? ""),
      url: String(r.url ?? ""),
      site_name: r.site_name ? String(r.site_name) : undefined,
      date: r.date ? String(r.date) : undefined,
    }));
  });
}

export interface FetchedPageResult {
  url: string;
  title: string;
  text: string;
  chars: number;
  status: Exclude<SourceHealthStatus, "unused">;
  fromCache: boolean;
}

interface CacheEntry {
  page: FetchedPageResult;
  expiresAt: number;
}

const pageCache = new Map<string, CacheEntry>();

function getCachedPage(url: string): FetchedPageResult | null {
  const entry = pageCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pageCache.delete(url);
    return null;
  }
  return { ...entry.page, fromCache: true };
}

function setCachedPage(page: FetchedPageResult): void {
  pageCache.set(page.url, {
    page,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

function classifyFetchStatus(text: string): Exclude<SourceHealthStatus, "unused"> {
  return text.trim().length >= 500 ? "ok" : "thin";
}

export async function tinyfishFetchBatch(
  urls: string[],
  options?: { skipCache?: boolean }
): Promise<Map<string, FetchedPageResult>> {
  const apiKey = getTinyFishKey();
  const output = new Map<string, FetchedPageResult>();
  const urlsToFetch: string[] = [];

  for (const url of urls) {
    if (!options?.skipCache) {
      const cached = getCachedPage(url);
      if (cached) {
        output.set(url, cached);
        continue;
      }
    }
    urlsToFetch.push(url);
  }

  // Split into batches of max 10 URLs
  const batches: string[][] = [];
  for (let i = 0; i < urlsToFetch.length; i += MAX_FETCH_BATCH) {
    batches.push(urlsToFetch.slice(i, i + MAX_FETCH_BATCH));
  }

  await Promise.all(
    batches.map((batch) =>
      tinyfishLimiter(async () => {
        const res = await fetchWithRetry429(
          TINYFISH_FETCH_URL,
          {
            method: "POST",
            headers: {
              "X-API-Key": apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ urls: batch }),
          },
          FETCH_TIMEOUT_MS
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.error(`[TinyFish Fetch] HTTP ${res.status}: ${errText}`);
          if (res.status === 401 || res.status === 402 || res.status === 429) {
            throw new FriendlyApiError(res.status, mapTinyFishStatusToMessage(res.status));
          }
          for (const url of batch) {
            output.set(url, {
              url,
              title: "",
              text: "",
              chars: 0,
              status: "failed",
              fromCache: false,
            });
          }
          return;
        }

        const data = await res.json();
        const results = Array.isArray(data?.results) ? data.results : [];
        const errors = Array.isArray(data?.errors) ? data.errors : [];

        const seenInBatch = new Set<string>();

        for (const item of results) {
          const url = String(item?.url ?? "");
          if (!url) continue;
          seenInBatch.add(url);
          const text = String(item?.text ?? "");
          const title = String(item?.title ?? "");
          const status = classifyFetchStatus(text);
          const page: FetchedPageResult = {
            url,
            title,
            text,
            chars: text.length,
            status,
            fromCache: false,
          };
          setCachedPage(page);
          output.set(url, page);
        }

        for (const err of errors) {
          const url = typeof err === "string" ? err : String(err?.url ?? "");
          if (!url) continue;
          seenInBatch.add(url);
          output.set(url, {
            url,
            title: "",
            text: "",
            chars: 0,
            status: "failed",
            fromCache: false,
          });
        }

        // Any URL in batch neither in results nor errors is marked failed
        for (const url of batch) {
          if (!seenInBatch.has(url)) {
            output.set(url, {
              url,
              title: "",
              text: "",
              chars: 0,
              status: "failed",
              fromCache: false,
            });
          }
        }
      })
    )
  );

  return output;
}
