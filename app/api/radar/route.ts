import { NextRequest } from "next/server";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type SourceCategory,
} from "@/config/sources";
import {
  extractOpportunitiesFromPage,
  triageSearchResults,
  understandUserQuery,
} from "@/lib/llm";
import { createLimiter } from "@/lib/limiter";
import { validateAndRankOpportunities } from "@/lib/rank";
import {
  TinyFishError,
  tinyfishFetch,
  tinyfishSearch,
} from "@/lib/tinyfish";
import type {
  Opportunity,
  RadarSSEEvent,
  SearchResultItem,
  SourceReportItem,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OPEN_WEB_EXCLUDE_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return formatDateIso(d);
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function findSourceNameForUrl(url: string): string {
  const host = getHostname(url);
  const match = TRUSTED_SOURCES.find(
    (s) => host === s.domain || host.endsWith(`.${s.domain}`)
  );
  return match ? match.name : host || "Web";
}

function mapFriendlyError(err: unknown): string {
  if (err instanceof TinyFishError) {
    return err.friendlyMessage;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (msg.includes("503") || msg.includes("unavailable") || msg.includes("high demand")) {
      return "Gemini is temporarily busy due to high demand. Please try again in a moment.";
    }
    if (msg.includes("401") || msg.includes("api key")) {
      return "Your API key looks wrong";
    }
    if (msg.includes("429") || msg.includes("rate limit")) {
      return "Too many requests, wait a minute";
    }
    if (msg.includes("402") || msg.includes("quota") || msg.includes("limit")) {
      return "Daily free limit reached";
    }
    return err.message;
  }
  return "Something went wrong while searching for opportunities.";
}

export async function POST(req: NextRequest) {
  let body: {
    lookingFor?: string;
    profile?: string;
    categories?: SourceCategory[] | "All";
  };

  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const lookingFor = (body.lookingFor ?? "").trim();
  const profile = (body.profile ?? "").trim();
  const selectedCategories: SourceCategory[] | "All" =
    Array.isArray(body.categories) && body.categories.length > 0
      ? body.categories.filter((c) => ALL_CATEGORIES.includes(c))
      : "All";

  if (!lookingFor) {
    return new Response(
      JSON.stringify({ error: "Please tell us what you are looking for." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarSSEEvent) => {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          // Stream closed by client
        }
      };

      try {
        const todayIso = formatDateIso(new Date());
        const afterDate = daysAgoIso(60);

        // STEP 1: UNDERSTAND
        send({
          type: "step",
          step: "understand",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUserQuery({
          lookingFor,
          profile,
          selectedCategories,
          todayIso,
        });

        console.log("[Radar Step 1 - Understand]", {
          categories: understood.categories,
          keywords: understood.keywords,
          queries: understood.search_queries,
          level: understood.level,
          location: understood.location_preference,
        });

        send({
          type: "keywords",
          keywords: understood.keywords,
          categories: understood.categories,
        });

        // Determine active sources for selected categories
        const activeSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const includeDomains = activeSources.map((s) => s.domain);

        // STEP 2: GATHER (A + B in parallel)
        send({
          type: "step",
          step: "search",
          message: `Searching ${activeSources.length} trusted sites and live listings...`,
        });

        // A) Keyword searches on trusted domains + 1 open-web search
        const searchPromises: Array<Promise<SearchResultItem[]>> =
          understood.search_queries.map((query) =>
            tinyfishSearch({
              query,
              location: "IN",
              language: "en",
              after_date: afterDate,
              include_domains: includeDomains,
            })
          );

        if (understood.search_queries[0]) {
          searchPromises.push(
            tinyfishSearch({
              query: understood.search_queries[0],
              location: "IN",
              language: "en",
              after_date: afterDate,
              exclude_domains: OPEN_WEB_EXCLUDE_DOMAINS,
            })
          );
        }

        // B) Source listing URLs + Internshala keyword URLs
        const listingUrls = activeSources.map((s) => s.url);
        const internshalaKeywordUrls: string[] = [];
        if (understood.categories.includes("Internships")) {
          for (const kw of understood.keywords.slice(0, 2)) {
            const slug = slugifyKeyword(kw);
            if (slug) {
              internshalaKeywordUrls.push(
                `https://internshala.com/internships/${slug}-internship/`
              );
            }
          }
        }

        const [searchSettled, listingFetchOutcome] = await Promise.all([
          Promise.allSettled(searchPromises),
          tinyfishFetch([...listingUrls, ...internshalaKeywordUrls]),
        ]);

        // Merge & dedupe search results, max 3 URLs per domain
        const rawSearchResults: SearchResultItem[] = [];
        for (const res of searchSettled) {
          if (res.status === "fulfilled") {
            rawSearchResults.push(...res.value);
          } else {
            console.warn("[Radar Step 2A - Search error]", res.reason);
            if (
              res.reason instanceof TinyFishError &&
              (res.reason.status === 401 || res.reason.status === 402)
            ) {
              throw res.reason;
            }
          }
        }

        const seenUrls = new Set<string>();
        const domainCounts = new Map<string, number>();
        const mergedResults: SearchResultItem[] = [];

        for (const item of rawSearchResults) {
          if (!item.url || seenUrls.has(item.url)) continue;
          const host = getHostname(item.url);
          const count = domainCounts.get(host) ?? 0;
          if (count >= 3) continue;
          seenUrls.add(item.url);
          domainCounts.set(host, count + 1);
          mergedResults.push(item);
        }

        console.log(
          `[Radar Step 2 - Gather] Search results: raw=${rawSearchResults.length}, merged=${mergedResults.length}`
        );

        // STEP 3: TRIAGE SEARCH RESULTS
        const triaged = await triageSearchResults({
          results: mergedResults,
          keywords: understood.keywords,
          todayIso,
        });

        console.log("[Radar Step 3 - Triage]", triaged);

        // STEP 4: FETCH triaged URLs (listing URLs were already fetched in parallel in Step 2B)
        send({
          type: "step",
          step: "fetch",
          message: "Reading live opportunity pages...",
        });

        const triagedUrlsToFetch = triaged
          .map((t) => t.url)
          .filter(
            (u) =>
              !listingFetchOutcome.pages.has(u) &&
              !listingFetchOutcome.errors.has(u)
          );

        for (const url of [...listingUrls, ...triagedUrlsToFetch]) {
          send({
            type: "page_pill",
            url,
            label: findSourceNameForUrl(url),
            status: "reading",
          });
        }

        const triagedFetchOutcome =
          triagedUrlsToFetch.length > 0
            ? await tinyfishFetch(triagedUrlsToFetch)
            : { pages: new Map(), errors: new Map() };

        // Combine fetched pages & errors
        const allPages = new Map(listingFetchOutcome.pages);
        for (const [k, v] of triagedFetchOutcome.pages) {
          allPages.set(k, v);
        }
        const allErrors = new Map(listingFetchOutcome.errors);
        for (const [k, v] of triagedFetchOutcome.errors) {
          allErrors.set(k, v);
        }

        // Emit page pills & build source status map
        const sourceStatusMap = new Map<
          string,
          { status: SourceStatus; chars: number }
        >();

        for (const src of activeSources) {
          const page = allPages.get(src.url);
          if (page) {
            const chars = page.text.length;
            const status: SourceStatus = chars >= 500 ? "ok" : "thin";
            sourceStatusMap.set(src.url, { status, chars });
            console.log(`[Radar Step 4 - Fetch] ${src.name} (${src.url}): ${status}, ${chars} chars`);
            send({
              type: "page_pill",
              url: src.url,
              label: src.name,
              status,
            });
          } else {
            sourceStatusMap.set(src.url, { status: "failed", chars: 0 });
            console.log(
              `[Radar Step 4 - Fetch] ${src.name} (${src.url}): failed (${allErrors.get(src.url) ?? "unknown"})`
            );
            send({
              type: "page_pill",
              url: src.url,
              label: src.name,
              status: "failed",
            });
          }
        }

        for (const url of triagedUrlsToFetch) {
          const page = allPages.get(url);
          const label = findSourceNameForUrl(url);
          if (page) {
            const chars = page.text.length;
            const status = chars >= 500 ? "ok" : "thin";
            console.log(`[Radar Step 4 - Fetch Triaged] ${url}: ${status}, ${chars} chars`);
            send({ type: "page_pill", url, label, status });
          } else {
            console.log(`[Radar Step 4 - Fetch Triaged] ${url}: failed`);
            send({ type: "page_pill", url, label, status: "failed" });
          }
        }

        // Filter pages to extract from:
        // - Ignore Internshala keyword URLs if failed or thin (< 500 chars)
        const internshalaSet = new Set(internshalaKeywordUrls);
        const pagesToExtract: Array<{
          url: string;
          text: string;
          sourceName: string;
        }> = [];

        for (const [url, page] of allPages) {
          if (internshalaSet.has(url) && page.text.length < 500) {
            console.log(`[Radar Step 4] Ignoring thin Internshala keyword URL: ${url}`);
            continue;
          }
          if (page.text.trim().length < 150) continue;
          pagesToExtract.push({
            url,
            text: page.text,
            sourceName: findSourceNameForUrl(url),
          });
        }

        // STEP 5: EXTRACT AND MATCH (max 4 Gemini calls in parallel)
        send({
          type: "step",
          step: "match",
          message: `Matching opportunities from ${pagesToExtract.length} pages to your profile...`,
        });

        const geminiLimit = createLimiter(4);
        const extractedPerSource = new Map<string, number>();

        const extractionResults = await Promise.allSettled(
          pagesToExtract.map((page) =>
            geminiLimit(async () => {
              const items = await extractOpportunitiesFromPage({
                text: page.text,
                url: page.url,
                sourceName: page.sourceName,
                todayIso,
                keywords: understood.keywords,
                profile,
              });
              console.log(
                `[Radar Step 5 - Extract] ${page.sourceName} (${page.url}): extracted ${items.length} items`
              );
              return items;
            })
          )
        );

        const allExtracted: Opportunity[] = [];
        for (const res of extractionResults) {
          if (res.status === "fulfilled") {
            allExtracted.push(...res.value);
          } else {
            console.warn("[Radar Step 5 - Extract error]", res.reason);
          }
        }

        // STEP 6: VALIDATE AND RANK
        const { ranked, droppedExpiredCount } = validateAndRankOpportunities(
          allExtracted,
          todayIso
        );

        for (const opp of ranked) {
          extractedPerSource.set(
            opp.source_name,
            (extractedPerSource.get(opp.source_name) ?? 0) + 1
          );
        }

        console.log(
          `[Radar Step 6 - Rank] totalExtracted=${allExtracted.length}, droppedExpired=${droppedExpiredCount}, finalReturned=${ranked.length}`
        );

        const sourceReport: SourceReportItem[] = TRUSTED_SOURCES.map((src) => {
          const isUsed = understood.categories.includes(src.category);
          const stat = sourceStatusMap.get(src.url);
          return {
            name: src.name,
            url: src.url,
            domain: src.domain,
            category: src.category,
            jsHeavy: src.jsHeavy,
            status: isUsed ? stat?.status ?? "failed" : "unused",
            chars: stat?.chars ?? 0,
            opportunitiesFound: extractedPerSource.get(src.name) ?? 0,
          };
        });

        send({
          type: "results",
          opportunities: ranked,
          sources: sourceReport,
          droppedExpiredCount,
        });

        send({
          type: "step",
          step: "done",
          message: `Done! Found ${ranked.length} open opportunities.`,
        });
      } catch (err) {
        console.error("[Radar Pipeline Error]", err);
        send({
          type: "error",
          message: mapFriendlyError(err),
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
