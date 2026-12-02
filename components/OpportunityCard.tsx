import {
  Award,
  Calendar,
  ExternalLink,
  MapPin,
  Sparkles,
  UserCheck,
} from "lucide-react";
import type { Opportunity, OpportunityType } from "@/lib/types";

const TYPE_BADGE_STYLES: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800",
  Competition:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  "Open Source":
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
};

export function daysUntilDeadline(deadlineIso: string | null): number | null {
  if (!deadlineIso) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const [y, m, d] = deadlineIso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.ceil((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

function getScoreCircleStyle(score: number): string {
  if (score >= 8) {
    return "bg-emerald-100 text-emerald-800 ring-emerald-500/30 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-500/40";
  }
  if (score >= 5) {
    return "bg-amber-100 text-amber-800 ring-amber-500/30 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-500/40";
  }
  return "bg-slate-100 text-slate-600 ring-slate-400/30 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-600";
}

export function OpportunityCard({ item }: { item: Opportunity }) {
  const daysLeft = daysUntilDeadline(item.deadline_iso);
  const isClosingSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;
  const hasNoDeadline = !item.deadline_iso;

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div>
        {/* Top row: Type badge + Fit Score circle */}
        <div className="flex items-start justify-between gap-3">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${TYPE_BADGE_STYLES[item.type]}`}
          >
            {item.type}
          </span>

          <div
            title={`Fit score: ${item.fit_score}/10`}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ring-2 ${getScoreCircleStyle(item.fit_score)}`}
          >
            {item.fit_score}
          </div>
        </div>

        {/* Title & Organization */}
        <h3 className="mt-3 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
          {item.title}
        </h3>
        <p className="mt-1 text-sm font-medium text-slate-600 dark:text-slate-400">
          {item.organization}
        </p>

        {/* Meta: Mode + Location, Deadline, Stipend, Eligibility */}
        <div className="mt-3.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {item.mode}
              {item.location ? ` • ${item.location}` : ""}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar
              className={`h-3.5 w-3.5 shrink-0 ${
                isClosingSoon
                  ? "text-red-500"
                  : hasNoDeadline
                    ? "text-slate-400"
                    : "text-slate-400"
              }`}
            />
            {hasNoDeadline ? (
              <span className="text-slate-400 dark:text-slate-500">
                Deadline not listed
              </span>
            ) : (
              <span
                className={
                  isClosingSoon
                    ? "font-semibold text-red-600 dark:text-red-400"
                    : "text-slate-700 dark:text-slate-300"
                }
              >
                {item.deadline_text || item.deadline_iso}
                {isClosingSoon && daysLeft !== null
                  ? ` (${daysLeft === 0 ? "Today!" : `${daysLeft}d left`})`
                  : ""}
              </span>
            )}
          </div>

          {item.stipend_or_prize && (
            <div className="flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {item.stipend_or_prize}
              </span>
            </div>
          )}

          {item.eligibility && (
            <div className="flex items-start gap-1.5">
              <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="line-clamp-2">{item.eligibility}</span>
            </div>
          )}
        </div>

        {/* Why it fits */}
        {item.why_it_fits && (
          <div className="mt-3.5 flex items-start gap-1.5 rounded-xl bg-indigo-50/60 p-2.5 text-xs italic text-indigo-950 dark:bg-indigo-950/30 dark:text-indigo-200">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
            <span>{item.why_it_fits}</span>
          </div>
        )}

        {/* Matched keywords */}
        {item.keyword_matches.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.keyword_matches.slice(0, 5).map((kw) => (
              <span
                key={kw}
                className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              >
                {kw}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Footer: Source + Apply button */}
      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
        <span className="truncate text-xs text-slate-400 dark:text-slate-500">
          via {item.source_name}
        </span>
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900"
        >
          Apply / View
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
