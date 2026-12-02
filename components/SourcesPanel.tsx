"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Globe } from "lucide-react";
import type { SourceHealthStatus, SourceStatusReport } from "@/lib/types";

const STATUS_DOT: Record<SourceHealthStatus, { color: string; label: string }> = {
  ok: { color: "bg-emerald-500", label: "OK" },
  thin: { color: "bg-amber-500", label: "Thin text" },
  failed: { color: "bg-red-500", label: "Failed" },
  unused: { color: "bg-slate-300 dark:bg-slate-600", label: "Not used" },
};

export function SourcesPanel({ sources }: { sources: SourceStatusReport[] }) {
  const [open, setOpen] = useState(false);

  if (sources.length === 0) return null;

  const okCount = sources.filter((s) => s.status === "ok").length;
  const usedCount = sources.filter((s) => s.status !== "unused").length;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left"
      >
        <div className="flex items-center gap-2.5">
          <Globe className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Sources ({sources.length})
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {okCount}/{usedCount} active sources returned rich content
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-500" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {sources.map((src) => {
              const dot = STATUS_DOT[src.status];
              return (
                <a
                  key={src.name}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2 text-xs transition hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      title={dot.label}
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot.color}`}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {src.name}
                      </p>
                      <p className="truncate text-[11px] text-slate-400 dark:text-slate-500">
                        {src.category} · {dot.label}
                      </p>
                    </div>
                  </div>
                  <span className="ml-2 shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {src.opportunitiesFound}
                  </span>
                </a>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
