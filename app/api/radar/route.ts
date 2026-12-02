import { NextRequest } from "next/server";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
  type SourceConfig,
} from "@/config/sources";
import {
  extractAndMatchOpportunities,
  triageSearchResults,
  understandUser,
} from "@/lib/gemini";
import { validateAndRankOpportunities } from "@/lib/ranker";
import {
  FriendlyApiError,
  tinyfishFetchBatch,
  tinyfishSearch,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  RadarSSEEvent,
  ReadingPagePill,
  SearchResultItem,
  SourceStatusReport,
} from "@/lib/types";

export const maxDuration = 300;

const EXCLUDED_OPEN_WEB_DOMAINS = [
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

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function findMatchingSource(url: string): SourceConfig | undefined {
  const host = getHostname(url);
  if (!host) return undefined;
  return TRUSTED_SOURCES.find((s) => {
    const srcDomain = s.domain.replace(/^www\./, "").toLowerCase();
    return host === srcDomain || host.endsWith(`.${srcDomain}`);
  });
}

function slugifyKeyword(kw: string): string {
  return kw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function dedupeAndCapSearchResults(
  items: SearchResultItem[],
  maxPerDomain = 3
): SearchResultItem[] {
  const seenUrls = new Set<string>();
  const domainCounts = new Map<string, number>();
  const out: SearchResultItem[] = [];

  for (const item of items) {
    if (!item.url || seenUrls.has(item.url)) continue;
    const domain = getHostname(item.url);
    if (!domain) continue;
    const count = domainCounts.get(domain) ?? 0;
    if (count >= maxPerDomain) continue;

    seenUrls.add(item.url);
    domainCounts.set(domain, count + 1);
    out.push(item);
  }
  return out;
}

export async function POST(req: NextRequest) {
  let body: {
    lookingFor?: string;
    profile?: string;
    categories?: string[];
  };

  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const lookingFor = String(body.lookingFor ?? "").trim();
  const profile = String(body.profile ?? "").trim();
  const rawCategories = Array.isArray(body.categories) ? body.categories : [];
  const selectedCategories = rawCategories.filter((c): c is OpportunityCategory =>
    ALL_CATEGORIES.includes(c as OpportunityCategory)
  );

  if (!lookingFor) {
    return new Response(
      JSON.stringify({ error: "Please describe what you are looking for." }),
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
        const now = new Date();
        const todayIso = formatDateIso(now);
        const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
        const afterDate = formatDateIso(sixtyDaysAgo);

        // ============================================================
        // STEP 1: UNDERSTAND (Gemini)
        // ============================================================
        send({
          type: "step",
          step: "understand",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUser(
          lookingFor,
          profile,
          selectedCategories,
          todayIso
        );

        console.log("[Step 1 - Understand] Categories:", understood.categories);
        console.log("[Step 1 - Understand] Keywords:", understood.keywords);
        console.log(
          "[Step 1 - Understand] Queries generated:",
          understood.search_queries
        );

        send({
          type: "keywords",
          keywords: understood.keywords,
          categories: understood.categories,
        });

        // Active sources for selected/understood categories
        const activeSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const includeDomains = Array.from(
          new Set(activeSources.map((s) => s.domain))
        );

        // ============================================================
        // STEP 2: GATHER (A: Search + B: Source listing URLs in parallel)
        // ============================================================
        send({
          type: "step",
          step: "gather",
          message: `Searching ${activeSources.length} trusted sources & live web...`,
        });

        const queries = understood.search_queries.slice(0, 5);
        const bestQuery = queries[0] || lookingFor;

        const searchPromises: Promise<SearchResultItem[]>[] = [
          ...queries.map((q, idx) =>
            tinyfishSearch({
              query: q,
              afterDate,
              includeDomains,
              logRawResponse: idx === 0,
            })
          ),
          // One extra open-web search excluding social/forum noise
          tinyfishSearch({
            query: bestQuery,
            afterDate,
            excludeDomains: EXCLUDED_OPEN_WEB_DOMAINS,
          }),
        ];

        // B) Listing URLs + Internshala keyword URLs for top 2 keywords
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

        const searchBatches = await Promise.all(searchPromises);
        const mergedSearchResults = dedupeAndCapSearchResults(
          searchBatches.flat(),
          3
        );
        console.log(
          `[Step 2 - Gather] Search results merged & deduped: ${mergedSearchResults.length}`
        );

        // ============================================================
        // STEP 3: TRIAGE SEARCH RESULTS (Gemini)
        // ============================================================
        const triaged = await triageSearchResults(
          mergedSearchResults,
          understood.keywords,
          todayIso
        );
        console.log(
          `[Step 3 - Triage] Selected ${triaged.length} URLs:`,
          triaged
        );

        // Combine listing URLs, Internshala keyword URLs, and triaged URLs
        const internshalaKeywordSet = new Set(internshalaKeywordUrls);
        const allFetchUrls = Array.from(
          new Set([
            ...listingUrls,
            ...internshalaKeywordUrls,
            ...triaged.map((t) => t.url),
          ])
        );

        // ============================================================
        // STEP 4: FETCH
        // ============================================================
        send({
          type: "step",
          step: "read",
          message: `Reading ${allFetchUrls.length} live pages...`,
        });

        const initialPills: ReadingPagePill[] = allFetchUrls.map((url) => {
          const src = findMatchingSource(url);
          return {
            url,
            label: src ? src.name : getHostname(url) || url,
            status: "reading",
          };
        });
        send({ type: "reading", pages: initialPills });

        const fetchedMap = await tinyfishFetchBatch(allFetchUrls);

        for (const url of allFetchUrls) {
          const page = fetchedMap.get(url);
          console.log(
            `[Step 4 - Fetch] ${url} -> status=${page?.status ?? "failed"}, chars=${page?.chars ?? 0}${page?.fromCache ? " (cached)" : ""}`
          );
        }

        const updatedPills: ReadingPagePill[] = allFetchUrls.map((url) => {
          const src = findMatchingSource(url);
          const page = fetchedMap.get(url);
          return {
            url,
            label: src ? src.name : getHostname(url) || url,
            status: page?.status ?? "failed",
          };
        });
        send({ type: "reading", pages: updatedPills });

        // ============================================================
        // STEP 5: EXTRACT AND MATCH (Gemini, max 4 parallel)
        // ============================================================
        send({
          type: "step",
          step: "match",
          message: "Extracting open opportunities and matching your profile...",
        });

        const extractableUrls = allFetchUrls.filter((url) => {
          const page = fetchedMap.get(url);
          if (!page || page.status === "failed" || page.text.trim().length === 0) {
            return false;
          }
          // Ignore Internshala keyword URLs if they return thin text
          if (internshalaKeywordSet.has(url) && page.status === "thin") {
            return false;
          }
          return true;
        });

        const extractedPerUrl = await Promise.all(
          extractableUrls.map(async (url) => {
            const page = fetchedMap.get(url)!;
            const src = findMatchingSource(url);
            const sourceName = src ? src.name : getHostname(url) || "Web";
            try {
              const items = await extractAndMatchOpportunities({
                pageText: page.text,
                pageUrl: url,
                sourceName,
                todayIso,
                keywords: understood.keywords,
                profile,
              });
              console.log(
                `[Step 5 - Extract] ${sourceName} (${url}) -> ${items.length} items`
              );
              return items;
            } catch (err) {
              if (err instanceof FriendlyApiError) throw err;
              console.error(`[Step 5 - Extract] Failed for ${url}:`, err);
              return [] as OpportunityItem[];
            }
          })
        );

        const allExtracted = extractedPerUrl.flat();

        // ============================================================
        // STEP 6: VALIDATE AND RANK (in code)
        // ============================================================
        const { opportunities, droppedExpiredCount } =
          validateAndRankOpportunities(allExtracted, todayIso);

        console.log(
          `[Step 6 - Rank] Extracted=${allExtracted.length}, DroppedExpired=${droppedExpiredCount}, Final=${opportunities.length}`
        );

        // Build source status report for all 20 sources
        const oppCountBySource = new Map<string, number>();
        for (const opp of opportunities) {
          oppCountBySource.set(
            opp.source_name,
            (oppCountBySource.get(opp.source_name) ?? 0) + 1
          );
        }

        const activeSourceNames = new Set(activeSources.map((s) => s.name));
        const sourcesReport: SourceStatusReport[] = TRUSTED_SOURCES.map((s) => {
          if (!activeSourceNames.has(s.name)) {
            return {
              ...s,
              status: "unused",
              chars: 0,
              opportunitiesFound: 0,
            };
          }
          const page = fetchedMap.get(s.url);
          return {
            ...s,
            status: page?.status ?? "failed",
            chars: page?.chars ?? 0,
            opportunitiesFound: oppCountBySource.get(s.name) ?? 0,
          };
        });

        send({
          type: "step",
          step: "done",
          message: `Found ${opportunities.length} open opportunities.`,
        });

        send({
          type: "result",
          opportunities,
          sources: sourcesReport,
          droppedExpiredCount,
        });
      } catch (err: unknown) {
        const message =
          err instanceof FriendlyApiError
            ? err.message
            : "Something went wrong while scanning opportunities. Please try again.";
        console.error("[Pipeline Error]", err);
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
