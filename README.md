# Opportunity Radar

**Opportunity Radar** is a Next.js (App Router) web app that helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data from [TinyFish](https://tinyfish.ai) and [Google Gemini](https://ai.google.dev/).

## What It Does

1. **Understands your goal & profile** with Gemini (`@google/genai`), extracting structured keywords, skills, level, and targeted search queries.
2. **Searches & fetches live pages** across 20 trusted Indian and global student opportunity sources using TinyFish Search (`GET https://api.search.tinyfish.ai`) and TinyFish Fetch (`POST https://api.fetch.tinyfish.ai`).
3. **Triages, extracts, and filters** only currently open or upcoming opportunities (expired deadlines are strictly dropped in code) and streams live progress to the UI via Server-Sent Events (SSE).
4. **Ranks & explains** matches with fit scores, matched keyword chips, deadline urgency badges, and a collapsible 20-source health panel.

## Setup (4 Steps)

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`**
   Copy `.env.example` to `.env.local` (already created) and fill in:
   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   OPENROUTER_API_KEY=your_openrouter_api_key_here
   OPENROUTER_MODEL=openrouter/free
   ```

3. **Test the 20 trusted sources**
   ```bash
   npm run test:sources
   ```
   This fetches all 20 source URLs and prints a table of status, character count, and a 120-character preview.

4. **Run the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Adding or Removing Sources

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

## Note on `jsHeavy` Sources

Sources marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) rely heavily on client-side JavaScript rendering and may return thin text (`< 500` characters) when fetched with TinyFish Fetch. These sources are ideal candidates for upgrading to the **TinyFish Agent API** (`POST https://agent.tinyfish.ai/v1/automation/run-sse`) in a future version.
