import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type SourceCategory } from "@/config/sources";
import type {
  Opportunity,
  OpportunityMode,
  OpportunityType,
  SearchResultItem,
  TriagedUrl,
  UnderstandResult,
} from "@/lib/types";

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in .env.local");
  }
  return new GoogleGenAI({ apiKey });
}

function getModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
}

const FALLBACK_FLASH_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("404") ||
    msg.includes("not_found") ||
    msg.includes("fetch failed") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout")
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJsonText(prompt: string): Promise<string> {
  const ai = getGeminiClient();
  const primary = getModelName();
  const candidates = [
    primary,
    ...FALLBACK_FLASH_MODELS.filter((m) => m !== primary),
  ];

  let lastErr: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });
      return response.text ?? "";
    } catch (err) {
      lastErr = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }
      console.warn(
        `[Gemini] ${model} returned transient 503/429 error; trying fallback...`
      );
      await sleep(1000);
    }
  }

  throw lastErr;
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    return JSON.parse(cleaned) as T;
  } catch (err) {
    console.warn("[Gemini] JSON parse failed:", err, "Raw snippet:", raw.slice(0, 300));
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

Return a JSON object with:
{
  "categories": [array of 1 to 6 strings from: ${ALL_CATEGORIES.map((c) => `"${c}"`).join(", ")}],
  "keywords": [5 to 8 specific keywords, e.g. "machine learning", "NLP", "Python", "stipend"],
  "skills": [list of technical or domain skills inferred from input],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": [5 short, specific search queries combining keywords with opportunity words like "internship apply", "hackathon registration open", "scholarship 2026-27 last date", "fellowship 2027 apply"]
}`;

  const text = (await generateJsonText(prompt)) || "{}";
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

Return a JSON array of objects:
[
  { "url": "...", "reason": "short reason why this URL is promising" }
]`;

  const text = (await generateJsonText(prompt)) || "[]";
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
Return a JSON array, max 10 items:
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

  const text = (await generateJsonText(prompt)) || "[]";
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
