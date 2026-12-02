import { createLimiter } from "@/lib/limiter";
import type { SearchResultItem } from "@/lib/types";

const SEARCH_ENDPOINT = "https://api.search.tinyfish.ai";
const FETCH_ENDPOINT = "https://api.fetch.tinyfish.ai";

const SEARCH_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 150_000;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_FETCH_BATCH = 10;

const tinyfishLimit = createLimiter(4);

let hasLoggedFirstSearch = false;

interface CacheEntry {
  url: string;
  title: string | null;
  text: string;
  expiresAt: number;
}

const fetchCache = new Map<string, CacheEntry>();

export class TinyFishError extends Error {
  status?: number;
  friendlyMessage: string;

  constructor(friendlyMessage: string, status?: number, detail?: string) {
    super(detail ? `${friendlyMessage} (${detail})` : friendlyMessage);
    this.name = "TinyFishError";
    this.status = status;
    this.friendlyMessage = friendlyMessage;
  }
}

export function mapTinyFishStatusError(status: number, detail?: string): TinyFishError {
  if (status === 401) {
    return new TinyFishError("Your API key looks wrong", 401, detail);
  }
  if (status === 429) {
    return new TinyFishError("Too many requests, wait a minute", 429, detail);
  }
  if (status === 402) {
    return new TinyFishError("Daily free limit reached", 402, detail);
  }
  return new TinyFishError("Couldn't reach TinyFish", status, detail);
}

function getApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new TinyFishError("Your API key looks wrong", 401, "TINYFISH_API_KEY is not set");
  }
  return key;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const attempt = async (): Promise<Response> => {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TinyFishError("Couldn't reach TinyFish", undefined, msg);
    }
  };

  let res = await attempt();
  if (res.status === 429) {
    console.warn("[TinyFish] 429 rate limit hit; retrying once after 3s...");
    await sleep(3000);
    res = await attempt();
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw mapTinyFishStatusError(res.status, bodyText.slice(0, 200));
  }

  return res;
}

export interface TinyFishSearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
}

export async function tinyfishSearch(
  params: TinyFishSearchParams
): Promise<SearchResultItem[]> {
  const apiKey = getApiKey();
  const qs = new URLSearchParams();
  qs.set("query", params.query);
  qs.set("location", params.location ?? "IN");
  qs.set("language", params.language ?? "en");
  if (params.after_date) {
    qs.set("after_date", params.after_date);
  }
  if (params.include_domains && params.include_domains.length > 0) {
    qs.set("include_domains", params.include_domains.join(","));
  }
  if (params.exclude_domains && params.exclude_domains.length > 0) {
    qs.set("exclude_domains", params.exclude_domains.join(","));
  }

  const requestUrl = `${SEARCH_ENDPOINT}?${qs.toString()}`;

  const data = await tinyfishLimit(async () => {
    const res = await fetchWithRetry(
      requestUrl,
      {
        method: "GET",
        headers: {
          "X-API-Key": apiKey,
        },
      },
      SEARCH_TIMEOUT_MS
    );
    return res.json();
  });

  if (!hasLoggedFirstSearch) {
    hasLoggedFirstSearch = true;
    console.log("[TinyFish Search] Raw response of first call:", JSON.stringify(data, null, 2));
  }

  const results: SearchResultItem[] = Array.isArray(data?.results) ? data.results : [];
  return results;
}

export interface FetchedPage {
  url: string;
  title: string | null;
  text: string;
}

export interface TinyFishFetchOutcome {
  pages: Map<string, FetchedPage>;
  errors: Map<string, string>;
}

export async function tinyfishFetch(urls: string[]): Promise<TinyFishFetchOutcome> {
  const apiKey = getApiKey();
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  const pages = new Map<string, FetchedPage>();
  const errors = new Map<string, string>();
  const uncached: string[] = [];
  const now = Date.now();

  for (const url of uniqueUrls) {
    const cached = fetchCache.get(url);
    if (cached && cached.expiresAt > now) {
      pages.set(url, { url: cached.url, title: cached.title, text: cached.text });
    } else {
      if (cached) fetchCache.delete(url);
      uncached.push(url);
    }
  }

  if (uncached.length === 0) {
    return { pages, errors };
  }

  const batches: string[][] = [];
  for (let i = 0; i < uncached.length; i += MAX_FETCH_BATCH) {
    batches.push(uncached.slice(i, i + MAX_FETCH_BATCH));
  }

  await Promise.all(
    batches.map((batch) =>
      tinyfishLimit(async () => {
        const res = await fetchWithRetry(
          FETCH_ENDPOINT,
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

        const data = await res.json();
        const resultList = Array.isArray(data?.results) ? data.results : [];
        const errorList = Array.isArray(data?.errors) ? data.errors : [];

        for (const item of resultList) {
          const itemUrl: string = item?.url || item?.final_url;
          if (!itemUrl) continue;
          const page: FetchedPage = {
            url: itemUrl,
            title: typeof item?.title === "string" ? item.title : null,
            text: typeof item?.text === "string" ? item.text : "",
          };
          pages.set(itemUrl, page);
          fetchCache.set(itemUrl, {
            ...page,
            expiresAt: Date.now() + CACHE_TTL_MS,
          });
        }

        for (const errItem of errorList) {
          const errUrl = typeof errItem === "string" ? errItem : errItem?.url;
          const errMsg =
            typeof errItem === "object" && errItem?.error
              ? String(errItem.error)
              : "Fetch error";
          if (errUrl) {
            errors.set(errUrl, errMsg);
          }
        }

        // Any URL in batch neither in results nor errors -> mark failed
        for (const reqUrl of batch) {
          if (!pages.has(reqUrl) && !errors.has(reqUrl)) {
            errors.set(reqUrl, "No content returned");
          }
        }
      })
    )
  );

  return { pages, errors };
}
