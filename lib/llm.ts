import https from "node:https";
import { ALL_CATEGORIES, type SourceCategory } from "@/config/sources";
import type {
  Opportunity,
  OpportunityMode,
  OpportunityType,
  SearchResultItem,
  TriagedUrl,
  UnderstandResult,
} from "@/lib/types";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

const DEFAULT_OPENROUTER_MODEL = "openrouter/free";
const FALLBACK_OPENROUTER_MODELS = [
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-3-27b-it:free",
  "mistralai/mistral-small-3.1-24b-instruct:free",
];

function getOpenRouterApiKey(): string {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    throw new Error("OPENROUTER_API_KEY is missing in .env.local");
  }
  return key;
}

function getModelName(): string {
  return process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 404;
}

function postJsonIpv4(
  url: string,
  headers: Record<string, string>,
  payload: string,
  timeoutMs: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: "POST",
        family: 4,
        headers: {
          ...headers,
          "Content-Length": Buffer.byteLength(payload).toString(),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 500,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("OpenRouter request timed out"));
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

async function callOpenRouter(
  model: string,
  prompt: string,
  useJsonMode: boolean
): Promise<{ ok: true; text: string } | { ok: false; status: number; body: string }> {
  const apiKey = getOpenRouterApiKey();
  const body: Record<string, unknown> = {
    model,
    messages: [
      {
        role: "system",
        content: "You are a precise assistant. Always respond with valid JSON only, with no markdown fences or extra commentary.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
    temperature: 0.2,
  };

  if (useJsonMode) {
    body.response_format = { type: "json_object" };
  }

  const res = await postJsonIpv4(
    OPENROUTER_URL,
    {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "Opportunity Radar",
    },
    JSON.stringify(body),
    45_000
  );

  if (res.status < 200 || res.status >= 300) {
    return { ok: false, status: res.status, body: res.body };
  }

  const data = JSON.parse(res.body);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    return { ok: false, status: 502, body: "Empty response from OpenRouter" };
  }

  return { ok: true, text: content };
}

async function generateJsonText(prompt: string, expectArray = false): Promise<string> {
  const primary = getModelName();
  const candidates = [
    primary,
    ...FALLBACK_OPENROUTER_MODELS.filter((m) => m !== primary),
  ];

  let lastError = "OpenRouter request failed";

  for (const model of candidates) {
    // OpenRouter json_object mode only allows JSON objects on some providers;
    // skip response_format when expecting a top-level JSON array.
    let result = await callOpenRouter(model, prompt, !expectArray);

    // If a model rejects response_format (400), retry without it
    if (!result.ok && result.status === 400 && !expectArray) {
      result = await callOpenRouter(model, prompt, false);
    }

    if (result.ok) {
      return result.text;
    }

    lastError = `OpenRouter ${result.status}: ${result.body.slice(0, 200)}`;
    if (result.status === 401 || result.status === 402) {
      throw new Error(lastError);
    }

    if (isRetryableStatus(result.status)) {
      console.warn(`[OpenRouter] ${model} failed (${result.status}); trying fallback...`);
      await sleep(1000);
      continue;
    }

    throw new Error(lastError);
  }

  throw new Error(lastError);
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();

    try {
      return JSON.parse(cleaned) as T;
    } catch {
      // Extract first JSON object or array if model added surrounding prose
      const objStart = cleaned.indexOf("{");
      const arrStart = cleaned.indexOf("[");
      const start =
        objStart === -1
          ? arrStart
          : arrStart === -1
            ? objStart
            : Math.min(objStart, arrStart);
      if (start !== -1) {
        const endChar = cleaned[start] === "[" ? "]" : "}";
        const end = cleaned.lastIndexOf(endChar);
        if (end > start) {
          return JSON.parse(cleaned.slice(start, end + 1)) as T;
        }
      }
      throw new Error("No JSON found");
    }
  } catch (err) {
    console.warn("[OpenRouter] JSON parse failed:", err, "Raw snippet:", raw.slice(0, 300));
    return fallback;
  }
}

export async function understandUserQuery(params: {
  lookingFor: string;
  profile: string;
  selectedCategories: SourceCategory[] | "All";
  todayIso: string;
}): Promise<UnderstandResult> {
  const categoryHint =
    params.selectedCategories === "All" || params.selectedCategories.length === 0
      ? `Choose the most relevant categories from: ${ALL_CATEGORIES.join(", ")}.`
      : `The user specifically selected these categories: ${params.selectedCategories.join(", ")}. Use those categories.`;

  const prompt = `You are an expert career & opportunity advisor for Indian college students.
Today's date is ${params.todayIso}.

Student's goal ("What are you looking for?"):
${params.lookingFor}

Student's profile:
${params.profile || "Not specified"}

${categoryHint}

Return ONLY a valid JSON object with:
{
  "categories": [array of 1 to 6 strings from: ${ALL_CATEGORIES.map((c) => `"${c}"`).join(", ")}],
  "keywords": [5 to 8 specific keywords, e.g. "machine learning", "NLP", "Python", "stipend"],
  "skills": [list of technical or domain skills inferred from input],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": [5 short, specific search queries combining keywords with opportunity words like "internship apply", "hackathon registration open", "scholarship 2026-27 last date", "fellowship 2027 apply"]
}`;

  const text = (await generateJsonText(prompt, false)) || "{}";
  const parsed = parseJsonSafe<Partial<UnderstandResult>>(text, {});

  const validCategories = (parsed.categories ?? []).filter((c): c is SourceCategory =>
    ALL_CATEGORIES.includes(c as SourceCategory)
  );

  const finalCategories: SourceCategory[] =
    params.selectedCategories !== "All" && params.selectedCategories.length > 0
      ? params.selectedCategories
      : validCategories.length > 0
        ? validCategories
        : ["Internships", "Hackathons"];

  return {
    categories: finalCategories,
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 8) : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    level: typeof parsed.level === "string" ? parsed.level : "graduate",
    location_preference:
      typeof parsed.location_preference === "string" ? parsed.location_preference : "any",
    search_queries: Array.isArray(parsed.search_queries)
      ? parsed.search_queries.slice(0, 5)
      : [params.lookingFor],
  };
}

export async function triageSearchResults(params: {
  results: SearchResultItem[];
  keywords: string[];
  todayIso: string;
}): Promise<TriagedUrl[]> {
  if (params.results.length === 0) return [];

  const compactResults = params.results.slice(0, 40).map((r) => ({
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `You are triaging web search results for an Indian college student looking for CURRENTLY OPEN opportunities.
Today's date is ${params.todayIso}.
Target keywords: ${params.keywords.join(", ")}

Search results:
${JSON.stringify(compactResults, null, 2)}

Pick the 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page.
Reject listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Return ONLY a valid JSON array of objects:
[
  { "url": "...", "reason": "short reason why this URL is promising" }
]`;

  const text = (await generateJsonText(prompt, true)) || "[]";
  const parsed = parseJsonSafe<TriagedUrl[]>(text, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item) => typeof item?.url === "string" && item.url.startsWith("http"))
    .slice(0, 8);
}

const VALID_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

const VALID_MODES: OpportunityMode[] = [
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
];

export async function extractOpportunitiesFromPage(params: {
  text: string;
  url: string;
  sourceName: string;
  todayIso: string;
  keywords: string[];
  profile: string;
}): Promise<Opportunity[]> {
  const truncatedText = params.text.slice(0, 20_000);

  const prompt = `Today's date is ${params.todayIso}.
Page URL: ${params.url}
Source Name: ${params.sourceName}
Student keywords: ${params.keywords.join(", ")}
Student profile: ${params.profile || "Indian college student"}

Page content (first 20000 chars):
"""
${truncatedText}
"""

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}).
Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array [].
NEVER invent or guess deadlines.
Return ONLY a valid JSON array, max 10 items:
[
  {
    "title": "string",
    "organization": "string",
    "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
    "mode": "Online|In-person|Hybrid|Remote|Unknown",
    "location": "string",
    "deadline_text": "string or null",
    "deadline_iso": "YYYY-MM-DD or null",
    "eligibility": "one line",
    "stipend_or_prize": "string or null",
    "link": "the specific opportunity URL if present in the page, otherwise ${params.url}",
    "evidence": "short quote from the page showing the deadline or open status",
    "keyword_matches": ["which user keywords it matches"],
    "fit_score": 1,
    "why_it_fits": "one sentence written directly to the student"
  }
]`;

  const text = (await generateJsonText(prompt, true)) || "[]";
  const parsed = parseJsonSafe<Array<Record<string, unknown>>>(text, []);
  if (!Array.isArray(parsed)) return [];

  return parsed.slice(0, 10).map((raw) => {
    const rawType = String(raw.type ?? "Internship");
    const type: OpportunityType = VALID_TYPES.includes(rawType as OpportunityType)
      ? (rawType as OpportunityType)
      : "Internship";

    const rawMode = String(raw.mode ?? "Unknown");
    const mode: OpportunityMode = VALID_MODES.includes(rawMode as OpportunityMode)
      ? (rawMode as OpportunityMode)
      : "Unknown";

    const scoreNum = Number(raw.fit_score);
    const fit_score = Number.isFinite(scoreNum)
      ? Math.max(1, Math.min(10, Math.round(scoreNum)))
      : 5;

    const rawLink = typeof raw.link === "string" && raw.link.startsWith("http")
      ? raw.link
      : params.url;

    const rawIso =
      typeof raw.deadline_iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline_iso.trim())
        ? raw.deadline_iso.trim()
        : null;

    return {
      title: String(raw.title ?? "Untitled Opportunity").trim(),
      organization: String(raw.organization ?? params.sourceName).trim(),
      type,
      mode,
      location: String(raw.location ?? "India").trim(),
      deadline_text:
        typeof raw.deadline_text === "string" && raw.deadline_text.trim()
          ? raw.deadline_text.trim()
          : null,
      deadline_iso: rawIso,
      eligibility: String(raw.eligibility ?? "Check opportunity page").trim(),
      stipend_or_prize:
        typeof raw.stipend_or_prize === "string" && raw.stipend_or_prize.trim()
          ? raw.stipend_or_prize.trim()
          : null,
      link: rawLink,
      evidence: String(raw.evidence ?? "").trim(),
      keyword_matches: Array.isArray(raw.keyword_matches)
        ? raw.keyword_matches.map((k) => String(k))
        : [],
      fit_score,
      why_it_fits: String(raw.why_it_fits ?? "Matches your profile and interests.").trim(),
      source_name: params.sourceName,
    };
  });
}
