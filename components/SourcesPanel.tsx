"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Globe } from "lucide-react";
import type { SourceReportItem, SourceStatus } from "@/lib/types";

const STATUS_DOT: Record<SourceStatus, string> = {
  ok: "bg-emerald-500",
  thin: "bg-amber-500",
  failed: "bg-red-500",
  unused: "bg-slate-300 dark:bg-slate-600",
};

const STATUS_LABEL: Record<SourceStatus, string> = {
  ok: "OK",
  thin: "Thin text",
  failed: "Failed",
  unused: "Not used",
};

export function SourcesPanel({ sources }: { sources: SourceReportItem[] }) {
  const [open, setOpen] = useState(false);

  if (sources.length === 0) return null;

  const okCount = sources.filter((s) => s.status === "ok").length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60"
      >
        <span className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-indigo-500" />
          Sources ({sources.length} total • {okCount} healthy)
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-100 p-4 dark:border-slate-800">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {sources.map((src) => (
              <a
                key={src.name}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs transition hover:border-indigo-200 hover:bg-indigo-50/40 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-indigo-900"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[src.status]}`}
                    title={STATUS_LABEL[src.status]}
                  />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {src.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {src.category} • {STATUS_LABEL[src.status]}
                    </p>
                  </div>
                </div>
                <span className="ml-2 shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
                  {src.opportunitiesFound}
                </span>
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
