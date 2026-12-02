import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import { createLimiter } from "./concurrency";
import { FriendlyApiError } from "./tinyfish";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
  SearchResultItem,
  TriagedUrl,
  UnderstandResult,
} from "./types";

const geminiExtractLimiter = createLimiter(4);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new FriendlyApiError(401, "Your API key looks wrong");
  }
  return new GoogleGenAI({ apiKey });
}

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
}

async function generateJson<T>(prompt: string): Promise<T> {
  const ai = getGeminiClient();
  const model = getGeminiModel();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });

      const text = response.text?.trim() || "{}";
      return JSON.parse(text) as T;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      console.error("[Gemini] Error:", msg);

      if (msg.includes("401") || msg.includes("403") || lower.includes("api key")) {
        throw new FriendlyApiError(401, "Your API key looks wrong");
      }

      if (msg.includes("429") || lower.includes("quota") || lower.includes("rate")) {
        if (attempt === 0) {
          console.warn("[Gemini] 429 hit, retrying once after 3s...");
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        throw new FriendlyApiError(429, "Too many requests, wait a minute");
      }

      if (
        lower.includes("fetch failed") ||
        lower.includes("enotfound") ||
        lower.includes("econnrefused") ||
        lower.includes("etimedout") ||
        lower.includes("network")
      ) {
        throw new FriendlyApiError(
          503,
          "Couldn't reach Gemini — check your internet connection"
        );
      }

      throw err;
    }
  }

  throw new FriendlyApiError(429, "Too many requests, wait a minute");
}

export async function understandUser(
  lookingFor: string,
  profile: string,
  selectedCategories: OpportunityCategory[],
  todayIso: string
): Promise<UnderstandResult> {
  const categoryHint =
    selectedCategories.length > 0
      ? `The user explicitly selected these categories: ${selectedCategories.join(", ")}. Restrict "categories" to a subset of these or keep them.`
      : `Pick the most relevant categories from: ${ALL_CATEGORIES.join(", ")}.`;

  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date: ${todayIso}

Student's goal ("What are you looking for?"):
${lookingFor}

Student's profile:
${profile}

${categoryHint}

Return a single JSON object with these exact keys:
{
  "categories": ["...from: Internships, Hackathons, Competitions, Scholarships, Fellowships, Open Source..."],
  "keywords": ["5-8 specific keywords, e.g. machine learning, NLP, Python, stipend"],
  "skills": ["extracted technical or domain skills"],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": ["exactly 5 short, specific search queries combining keywords with opportunity words like 'internship apply', 'hackathon registration open', 'scholarship 2026-27 last date', 'fellowship 2027 apply'"]
}`;

  const raw = await generateJson<Partial<UnderstandResult>>(prompt);

  const validCategories = (raw.categories ?? []).filter((c): c is OpportunityCategory =>
    ALL_CATEGORIES.includes(c as OpportunityCategory)
  );

  return {
    categories:
      selectedCategories.length > 0
        ? selectedCategories
        : validCategories.length > 0
          ? validCategories
          : ["Internships", "Hackathons"],
    keywords: Array.isArray(raw.keywords) ? raw.keywords.slice(0, 8).map(String) : [],
    skills: Array.isArray(raw.skills) ? raw.skills.map(String) : [],
    level: String(raw.level || "undergraduate"),
    location_preference: String(raw.location_preference || "any"),
    search_queries: Array.isArray(raw.search_queries)
      ? raw.search_queries.slice(0, 5).map(String)
      : [lookingFor],
  };
}

export async function triageSearchResults(
  results: SearchResultItem[],
  keywords: string[],
  todayIso: string
): Promise<TriagedUrl[]> {
  if (results.length === 0) return [];

  const compact = results.map((r, idx) => ({
    index: idx,
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `Today's date: ${todayIso}
User keywords: ${keywords.join(", ")}

Below are web search results. Pick the 8 most promising URLs that look like a SPECIFIC opportunity page or a LIVE listing page.
Reject listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Search results:
${JSON.stringify(compact, null, 2)}

Return a JSON array of up to 8 objects:
[{ "url": "...", "reason": "short reason why it looks promising and live" }]`;

  const raw = await generateJson<unknown>(prompt);
  if (!Array.isArray(raw)) return [];

  return raw
    .filter(
      (item): item is TriagedUrl =>
        Boolean(item) &&
        typeof (item as TriagedUrl).url === "string" &&
        (item as TriagedUrl).url.startsWith("http")
    )
    .slice(0, 8)
    .map((item) => ({
      url: item.url,
      reason: String(item.reason || ""),
    }));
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

export async function extractAndMatchOpportunities(params: {
  pageText: string;
  pageUrl: string;
  sourceName: string;
  todayIso: string;
  keywords: string[];
  profile: string;
}): Promise<OpportunityItem[]> {
  const truncatedText = params.pageText.slice(0, 20000);

  const prompt = `Today's date: ${params.todayIso}
Source name: ${params.sourceName}
Page URL: ${params.pageUrl}
User keywords: ${params.keywords.join(", ")}
Student profile: ${params.profile}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}).
Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array [].
NEVER invent or guess deadlines.

Return a JSON array, max 10 items:
[
  {
    "title": "...",
    "organization": "...",
    "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
    "mode": "Online|In-person|Hybrid|Remote|Unknown",
    "location": "...",
    "deadline_text": "exact deadline text from page or 'Not listed'",
    "deadline_iso": "YYYY-MM-DD or null",
    "eligibility": "one line",
    "stipend_or_prize": "string or null",
    "link": "the specific opportunity URL if present in the page, otherwise ${params.pageUrl}",
    "evidence": "short quote from the page showing the deadline or open status",
    "keyword_matches": ["which user keywords it matches"],
    "fit_score": 1,
    "why_it_fits": "one sentence written directly to the student"
  }
]

Page text:
${truncatedText}`;

  return geminiExtractLimiter(async () => {
    const raw = await generateJson<unknown>(prompt);
    if (!Array.isArray(raw)) return [];

    return raw.slice(0, 10).map((item: Record<string, unknown>) => {
      const rawType = String(item?.type ?? "Internship");
      const type: OpportunityType = VALID_TYPES.includes(rawType as OpportunityType)
        ? (rawType as OpportunityType)
        : "Internship";

      const rawMode = String(item?.mode ?? "Unknown");
      const mode: OpportunityMode = VALID_MODES.includes(rawMode as OpportunityMode)
        ? (rawMode as OpportunityMode)
        : "Unknown";

      const rawScore = Number(item?.fit_score ?? 5);
      const fitScore = Number.isFinite(rawScore)
        ? Math.max(1, Math.min(10, Math.round(rawScore)))
        : 5;

      const rawIso = item?.deadline_iso ? String(item.deadline_iso).trim() : null;
      const deadlineIso =
        rawIso && /^\d{4}-\d{2}-\d{2}$/.test(rawIso) ? rawIso : null;

      const rawLink = item?.link ? String(item.link).trim() : "";
      const link = rawLink.startsWith("http") ? rawLink : params.pageUrl;

      return {
        title: String(item?.title ?? "Untitled Opportunity").trim(),
        organization: String(item?.organization ?? params.sourceName).trim(),
        type,
        mode,
        location: String(item?.location ?? "India / Online").trim(),
        deadline_text: String(item?.deadline_text ?? "Not listed").trim(),
        deadline_iso: deadlineIso,
        eligibility: String(item?.eligibility ?? "See opportunity page").trim(),
        stipend_or_prize: item?.stipend_or_prize
          ? String(item.stipend_or_prize).trim()
          : null,
        link,
        evidence: String(item?.evidence ?? "").trim(),
        keyword_matches: Array.isArray(item?.keyword_matches)
          ? item.keyword_matches.map(String)
          : [],
        fit_score: fitScore,
        why_it_fits: String(item?.why_it_fits ?? "").trim(),
        source_name: params.sourceName,
      };
    });
  });
}
