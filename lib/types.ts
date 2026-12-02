import type { SourceCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface UnderstandResult {
  categories: SourceCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface SearchResultItem {
  position?: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TriagedUrl {
  url: string;
  reason: string;
}

export interface Opportunity {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string | null;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
}

export type SourceStatus = "ok" | "thin" | "failed" | "unused";

export interface SourceReportItem {
  name: string;
  url: string;
  domain: string;
  category: SourceCategory;
  jsHeavy: boolean;
  status: SourceStatus;
  chars: number;
  opportunitiesFound: number;
}

export type PipelineStepId =
  | "understand"
  | "search"
  | "fetch"
  | "match"
  | "done";

export type RadarSSEEvent =
  | {
      type: "step";
      step: PipelineStepId;
      message: string;
    }
  | {
      type: "keywords";
      keywords: string[];
      categories: SourceCategory[];
    }
  | {
      type: "page_pill";
      url: string;
      label: string;
      status: "reading" | "ok" | "thin" | "failed";
    }
  | {
      type: "results";
      opportunities: Opportunity[];
      sources: SourceReportItem[];
      droppedExpiredCount: number;
    }
  | {
      type: "error";
      message: string;
    };
