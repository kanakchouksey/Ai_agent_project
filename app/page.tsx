"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Compass,
  Loader2,
  Radar,
  Search,
  Sparkles,
} from "lucide-react";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import { OpportunityCard, isClosingSoon } from "@/components/OpportunityCard";
import { SourcesPanel } from "@/components/SourcesPanel";
import type {
  OpportunityItem,
  OpportunityType,
  PipelineStepId,
  RadarSSEEvent,
  ReadingPagePill,
  SourceStatusReport,
} from "@/lib/types";

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bengaluru",
    profile:
      "3rd year B.Tech CSE student in Pune. Skills: Python, PyTorch, scikit-learn, FastAPI. Interested in NLP and applied ML.",
    category: "Internships" as const,
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or India hackathons in web development and AI",
    profile:
      "2nd year BCA student in Delhi. Skills: React, Next.js, TypeScript, Tailwind CSS, Node.js. Looking for team-based hackathons.",
    category: "Hackathons" as const,
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Merit or need-based scholarships and research fellowships for engineering students",
    profile:
      "2nd year B.E. Electronics & Communication student in Chennai. CGPA 8.7, interested in embedded systems and higher studies.",
    category: "Scholarships" as const,
  },
];

const PIPELINE_STEPS: { id: PipelineStepId; label: string }[] = [
  { id: "understand", label: "Understanding you" },
  { id: "gather", label: "Searching trusted sites" },
  { id: "read", label: "Reading pages" },
  { id: "match", label: "Matching" },
  { id: "done", label: "Done" },
];

const OPPORTUNITY_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

export default function HomePage() {
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<
    "All" | OpportunityCategory
  >("All");

  const [isLoading, setIsLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [currentStep, setCurrentStep] = useState<PipelineStepId | null>(null);
  const [stepMessage, setStepMessage] = useState<string>("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [readingPages, setReadingPages] = useState<ReadingPagePill[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [sources, setSources] = useState<SourceStatusReport[]>([]);
  const [droppedExpiredCount, setDroppedExpiredCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Result filters
  const [typeFilter, setTypeFilter] = useState<"All" | OpportunityType>("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategory(ex.category);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() || isLoading) return;

    setIsLoading(true);
    setHasSearched(true);
    setErrorMsg(null);
    setCurrentStep("understand");
    setStepMessage("Starting Opportunity Radar...");
    setKeywords([]);
    setReadingPages([]);
    setOpportunities([]);
    setSources([]);
    setDroppedExpiredCount(0);
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const response = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor: lookingFor.trim(),
          profile: profile.trim(),
          categories: selectedCategory === "All" ? [] : [selectedCategory],
        }),
      });

      if (!response.ok || !response.body) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to start Opportunity Radar.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() ?? "";

        for (const chunk of lines) {
          const dataLine = chunk
            .split("\n")
            .find((line) => line.startsWith("data: "));
          if (!dataLine) continue;

          const jsonStr = dataLine.slice(6).trim();
          if (!jsonStr) continue;

          const event = JSON.parse(jsonStr) as RadarSSEEvent;
          if (event.type === "step") {
            setCurrentStep(event.step);
            setStepMessage(event.message);
          } else if (event.type === "keywords") {
            setKeywords(event.keywords);
          } else if (event.type === "reading") {
            setReadingPages(event.pages);
          } else if (event.type === "result") {
            setOpportunities(event.opportunities);
            setSources(event.sources);
            setDroppedExpiredCount(event.droppedExpiredCount);
          } else if (event.type === "error") {
            setErrorMsg(event.message);
          }
        }
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Couldn't reach the server. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];

    if (typeFilter !== "All") {
      list = list.filter((item) => item.type === typeFilter);
    }

    if (closingSoonOnly) {
      list = list.filter((item) => isClosingSoon(item.deadline_iso));
    }

    if (sortBy === "deadline") {
      list.sort((a, b) => {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso && !b.deadline_iso) return -1;
        if (!a.deadline_iso && b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      });
    } else {
      list.sort((a, b) => b.fit_score - a.fit_score);
    }

    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  const currentStepIndex = currentStep
    ? PIPELINE_STEPS.findIndex((s) => s.id === currentStep)
    : -1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Hero */}
        <header className="text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1 text-xs font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
            <Radar className="h-3.5 w-3.5" />
            Live Web Opportunity Scanner
          </div>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
            Opportunity Radar
          </h1>
          <p className="mt-2 text-sm text-slate-600 sm:text-base dark:text-slate-400">
            Live opportunities from 20 trusted sources, matched to you
          </p>
        </header>

        {/* Search Form Card */}
        <form
          onSubmit={handleSubmit}
          className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="lookingFor"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                What are you looking for?
              </label>
              <textarea
                id="lookingFor"
                rows={3}
                required
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                About you
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="Course, year, college/city, skills, interests (e.g. 3rd year B.Tech CSE in Pune, Python, React, ML)"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
              />
            </div>
          </div>

          {/* Category chips */}
          <div className="mt-4">
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              Category
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              {(["All", ...ALL_CATEGORIES] as const).map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm dark:bg-indigo-500"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Example buttons + Submit */}
          <div className="mt-5 flex flex-col gap-4 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-400">Try:</span>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => applyExample(ex)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:text-indigo-400"
                >
                  {ex.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isLoading || !lookingFor.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-500 dark:hover:bg-indigo-600"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Scanning live sites...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Find opportunities
                </>
              )}
            </button>
          </div>
        </form>

        {/* Error banner */}
        {errorMsg && (
          <div className="mt-6 flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Live Progress Tracker */}
        {(isLoading || currentStep) && (
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {PIPELINE_STEPS.map((step, idx) => {
                  const isDone =
                    currentStep === "done" || idx < currentStepIndex;
                  const isActive =
                    isLoading && idx === currentStepIndex && currentStep !== "done";
                  return (
                    <div key={step.id} className="flex items-center gap-1.5">
                      {isDone ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      ) : isActive ? (
                        <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full bg-slate-300 dark:bg-slate-700" />
                      )}
                      <span
                        className={`text-xs font-medium ${
                          isDone
                            ? "text-emerald-700 dark:text-emerald-400"
                            : isActive
                              ? "text-indigo-700 dark:text-indigo-300"
                              : "text-slate-400 dark:text-slate-500"
                        }`}
                      >
                        {step.label}
                      </span>
                      {idx < PIPELINE_STEPS.length - 1 && (
                        <span className="mx-1 text-slate-300 dark:text-slate-700">
                          →
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {stepMessage && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {stepMessage}
                </span>
              )}
            </div>

            {/* Extracted keyword chips */}
            {keywords.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  Understood keywords:
                </span>
                {keywords.map((kw) => (
                  <span
                    key={kw}
                    className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}

            {/* Pills for pages being read */}
            {readingPages.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {readingPages.map((p) => {
                  const pillColor =
                    p.status === "ok"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : p.status === "thin"
                        ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300"
                        : p.status === "failed"
                          ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
                          : "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
                  return (
                    <span
                      key={p.url}
                      title={p.url}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${pillColor}`}
                    >
                      {p.status === "reading" && (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      )}
                      {p.label}
                    </span>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Results Section */}
        {hasSearched && !isLoading && (
          <section className="mt-8 space-y-5">
            {/* Filters bar */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["All", ...OPPORTUNITY_TYPES] as const).map((t) => {
                  const active = typeFilter === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600 text-white dark:bg-indigo-500"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setClosingSoonOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    closingSoonOnly
                      ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <select
                  aria-label="Sort opportunities"
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as "fit" | "deadline")
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="fit">Sort: Best match</option>
                  <option value="deadline">Sort: Deadline</option>
                </select>
              </div>
            </div>

            {/* Count & expired notice */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Showing{" "}
                <strong className="text-slate-800 dark:text-slate-200">
                  {filteredOpportunities.length}
                </strong>{" "}
                open opportunities
              </span>
              {droppedExpiredCount > 0 && (
                <span>
                  Filtered out {droppedExpiredCount} expired listing
                  {droppedExpiredCount === 1 ? "" : "s"}
                </span>
              )}
            </div>

            {/* Cards Grid or Friendly Empty State */}
            {filteredOpportunities.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item, idx) => (
                  <OpportunityCard
                    key={`${item.link}-${item.title}-${idx}`}
                    item={item}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <Compass className="mx-auto h-10 w-10 text-slate-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched these filters
                </h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  We strictly hide expired programs and past cycles. Try
                  broadening your keywords, switching category to All, or
                  clearing the Closing soon filter.
                </p>
              </div>
            )}

            {/* Collapsible Sources Panel */}
            <SourcesPanel sources={sources} />
          </section>
        )}
      </main>
    </div>
  );
}
