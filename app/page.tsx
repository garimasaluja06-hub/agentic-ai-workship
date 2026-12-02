"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Moon,
  Radar,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import { ALL_CATEGORIES, type SourceCategory } from "@/config/sources";
import {
  OpportunityCard,
  daysUntilDeadline,
} from "@/components/OpportunityCard";
import { SourcesPanel } from "@/components/SourcesPanel";
import type {
  Opportunity,
  OpportunityType,
  PipelineStepId,
  RadarSSEEvent,
  SourceReportItem,
} from "@/lib/types";

const STEP_ORDER: Array<{ id: PipelineStepId; label: string }> = [
  { id: "understand", label: "Understanding you" },
  { id: "search", label: "Searching trusted sites" },
  { id: "fetch", label: "Reading pages" },
  { id: "match", label: "Matching" },
  { id: "done", label: "Done" },
];

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bengaluru",
    profile:
      "3rd year B.Tech CSE student in India, strong in Python, PyTorch, scikit-learn, and FastAPI. Built NLP projects and looking for summer/remote internships.",
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or hybrid web development hackathons with prizes",
    profile:
      "2nd year B.Tech IT student, knows React, Next.js, Tailwind CSS, and Node.js. First-time hackathon participant.",
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Currently open scholarships and fellowships for Indian engineering students",
    profile:
      "2nd year B.E. Mechanical/CS student from Pune, 8.7 CGPA, looking for merit or need-based scholarships and research fellowships.",
  },
];

const OPPORTUNITY_TYPES: Array<"All" | OpportunityType> = [
  "All",
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

export default function HomePage() {
  const [darkMode, setDarkMode] = useState(false);

  // Form state
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<
    SourceCategory[] | "All"
  >("All");

  // Pipeline / SSE state
  const [isLoading, setIsLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState<PipelineStepId | null>(null);
  const [stepMessage, setStepMessage] = useState("");
  const [extractedKeywords, setExtractedKeywords] = useState<string[]>([]);
  const [pagePills, setPagePills] = useState<
    Map<string, { label: string; status: "reading" | "ok" | "thin" | "failed" }>
  >(new Map());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Results state
  const [hasSearched, setHasSearched] = useState(false);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [sources, setSources] = useState<SourceReportItem[]>([]);

  // Results filters
  const [typeFilter, setTypeFilter] = useState<"All" | OpportunityType>("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");

  useEffect(() => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    setDarkMode(prefersDark);
    document.documentElement.classList.toggle("dark", prefersDark);
  }, []);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  };

  const toggleCategory = (cat: SourceCategory | "All") => {
    if (cat === "All") {
      setSelectedCategories("All");
      return;
    }
    setSelectedCategories((prev) => {
      if (prev === "All") return [cat];
      if (prev.includes(cat)) {
        const next = prev.filter((c) => c !== cat);
        return next.length === 0 ? "All" : next;
      }
      return [...prev, cat];
    });
  };

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategories("All");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() || isLoading) return;

    setIsLoading(true);
    setHasSearched(true);
    setErrorMessage(null);
    setCurrentStep("understand");
    setStepMessage("Starting Opportunity Radar...");
    setExtractedKeywords([]);
    setPagePills(new Map());
    setOpportunities([]);
    setSources([]);
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        setErrorMessage(errData.error || "Couldn't reach TinyFish");
        setIsLoading(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const chunk of parts) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr) continue;

          try {
            const event = JSON.parse(jsonStr) as RadarSSEEvent;
            if (event.type === "step") {
              setCurrentStep(event.step);
              setStepMessage(event.message);
            } else if (event.type === "keywords") {
              setExtractedKeywords(event.keywords);
            } else if (event.type === "page_pill") {
              setPagePills((prev) => {
                const next = new Map(prev);
                next.set(event.url, {
                  label: event.label,
                  status: event.status,
                });
                return next;
              });
            } else if (event.type === "results") {
              setOpportunities(event.opportunities);
              setSources(event.sources);
            } else if (event.type === "error") {
              setErrorMessage(event.message);
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch {
      setErrorMessage("Couldn't reach TinyFish");
    } finally {
      setIsLoading(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    const list = opportunities.filter((item) => {
      if (typeFilter !== "All" && item.type !== typeFilter) return false;
      if (closingSoonOnly) {
        const days = daysUntilDeadline(item.deadline_iso);
        if (days === null || days < 0 || days > 7) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "deadline") {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso && !b.deadline_iso) return -1;
        if (!a.deadline_iso && b.deadline_iso) return 1;
      }
      return b.fit_score - a.fit_score;
    });
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  const currentStepIndex = currentStep
    ? STEP_ORDER.findIndex((s) => s.id === currentStep)
    : -1;

  return (
    <div className="min-h-screen">
      {/* Top Bar */}
      <header className="border-b border-slate-200/70 bg-white/80 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Radar className="h-5 w-5" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              Opportunity Radar
            </span>
          </div>

          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {darkMode ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero */}
        <section className="mx-auto max-w-3xl text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
            Opportunity Radar
          </h1>
          <p className="mt-2.5 text-base text-slate-600 dark:text-slate-400">
            Live opportunities from 20 trusted sources, matched to you
          </p>
        </section>

        {/* Search Form */}
        <section className="mx-auto mt-8 max-w-3xl rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="lookingFor"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                What are you looking for?
              </label>
              <input
                id="lookingFor"
                type="text"
                required
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons"
                className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-950"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                About you{" "}
                <span className="font-normal text-slate-400">
                  (course, year, college/city, skills, interests)
                </span>
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="e.g. 3rd year B.Tech CSE in Bengaluru. Skills: Python, PyTorch, React. Interested in AI/ML internships and open-source programs."
                className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-950"
              />
            </div>

            {/* Category Chips */}
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Categories
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => toggleCategory("All")}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    selectedCategories === "All"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All
                </button>
                {ALL_CATEGORIES.map((cat) => {
                  const active =
                    selectedCategories !== "All" &&
                    selectedCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Example Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-medium text-slate-400">Try:</span>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => applyExample(ex)}
                  className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-1 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70"
                >
                  {ex.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isLoading || !lookingFor.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning live opportunities...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Find opportunities
                </>
              )}
            </button>
          </form>
        </section>

        {/* Live Progress Tracker */}
        {(isLoading || currentStep !== null) && (
          <section className="mx-auto mt-6 max-w-3xl rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {STEP_ORDER.map((step, idx) => {
                const isDone =
                  currentStep === "done" || idx < currentStepIndex;
                const isActive =
                  currentStep !== "done" && idx === currentStepIndex;
                return (
                  <div
                    key={step.id}
                    className={`flex items-center gap-1.5 text-xs font-medium ${
                      isDone
                        ? "text-emerald-600 dark:text-emerald-400"
                        : isActive
                          ? "text-indigo-600 dark:text-indigo-400"
                          : "text-slate-400 dark:text-slate-600"
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : isActive ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <span className="h-2 w-2 rounded-full bg-current" />
                    )}
                    <span>{step.label}</span>
                  </div>
                );
              })}
            </div>

            {stepMessage && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                {stepMessage}
              </p>
            )}

            {/* Extracted Keywords */}
            {extractedKeywords.length > 0 && (
              <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  <Sparkles className="h-3 w-3 text-indigo-500" />
                  AI Understood:
                </span>
                {extractedKeywords.map((kw) => (
                  <span
                    key={kw}
                    className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}

            {/* Page Pills */}
            {pagePills.size > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {Array.from(pagePills.entries()).map(([url, info]) => {
                  const pillColor =
                    info.status === "ok"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                      : info.status === "thin"
                        ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800"
                        : info.status === "failed"
                          ? "bg-red-50 text-red-600 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800"
                          : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

                  return (
                    <span
                      key={url}
                      title={url}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${pillColor}`}
                    >
                      {info.status === "reading" && (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      )}
                      {info.label}
                    </span>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Friendly Error Banner */}
        {errorMessage && (
          <div className="mx-auto mt-6 flex max-w-3xl items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-500" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Results Section */}
        {hasSearched && !isLoading && !errorMessage && (
          <div className="mt-10 space-y-6">
            {/* Filters Bar */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap gap-1.5">
                {OPPORTUNITY_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setTypeFilter(type)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      typeFilter === type
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setClosingSoonOnly((p) => !p)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    closingSoonOnly
                      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as "fit" | "deadline")
                  }
                  aria-label="Sort opportunities"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="fit">Sort: Best match</option>
                  <option value="deadline">Sort: Deadline</option>
                </select>
              </div>
            </div>

            {/* Results Grid or Friendly Empty State */}
            {filteredOpportunities.length > 0 ? (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item, idx) => (
                  <OpportunityCard
                    key={`${item.link}-${item.title}-${idx}`}
                    item={item}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <Radar className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
                <h2 className="mt-3 text-base font-semibold text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched those filters
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  We automatically hide expired deadlines. Try broadening your
                  keywords, selecting &ldquo;All&rdquo; categories, or turning off
                  the &ldquo;Closing soon&rdquo; filter.
                </p>
              </div>
            )}

            {/* Collapsible Sources Panel */}
            <SourcesPanel sources={sources} />
          </div>
        )}
      </main>
    </div>
  );
}
