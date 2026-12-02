# Opportunity Radar

**Opportunity Radar** helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

It combines **TinyFish Search & Fetch** with **Google Gemini** (`@google/genai`) over a streaming Server-Sent Events (SSE) pipeline:
1. **Understand**: Extracts categories, keywords, skills, and targeted search queries from your goal and profile.
2. **Gather**: Searches 20 trusted Indian & global student platforms (plus an open-web search) and fetches live listing pages in parallel.
3. **Triage**: Filters out listicles, news recaps, and past-cycle pages.
4. **Extract & Match**: Extracts only currently open or upcoming opportunities with evidence, deadlines, and a personalized `fit_score` (1–10).
5. **Validate & Rank**: Drops expired deadlines in code, deduplicates, and ranks by fit and nearest deadline.

---

## Setup in 4 Steps

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```

3. **Test the 20 trusted sources**
   ```bash
   npm run test:sources
   ```
   This fetches all 20 source URLs with TinyFish Fetch and prints a table of status, character count, and a 120-character preview.

4. **Start the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## How to Add or Remove Sources

All 20 trusted sources live in [`config/sources.ts`](config/sources.ts). Each entry has:
```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons",
  jsHeavy: false,
}
```
Add, edit, or remove entries in `TRUSTED_SOURCES`—both the `/api/radar` pipeline and `npm run test:sources` read directly from this file.

> **Note on `jsHeavy` sources:** Some platforms (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) rely heavily on client-side JavaScript rendering and may return thin text (`< 500` characters) with the TinyFish Fetch API. They are marked `jsHeavy: true` in `config/sources.ts` and are prime candidates for upgrading to the **TinyFish Agent API** in a future version.
