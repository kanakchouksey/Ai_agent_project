import "dotenv/config";
import dotenv from "dotenv";
import path from "path";
import { TRUSTED_SOURCES } from "../config/sources";
import { tinyfishFetchBatch } from "../lib/tinyfish";

// Load .env.local if present
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

async function main() {
  if (!process.env.TINYFISH_API_KEY) {
    console.error(
      "Missing TINYFISH_API_KEY. Add it to .env.local before running npm run test:sources."
    );
    process.exit(1);
  }

  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`);

  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const results = await tinyfishFetchBatch(urls, { skipCache: true });

  const rows = TRUSTED_SOURCES.map((src) => {
    const page = results.get(src.url);
    const status = page?.status ?? "failed";
    const chars = page?.chars ?? 0;
    const preview = (page?.text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);

    return {
      Name: src.name,
      Status: status,
      Chars: chars,
      Preview: preview || "(empty)",
    };
  });

  console.table(rows);

  const okCount = rows.filter((r) => r.Status === "ok").length;
  const thinCount = rows.filter((r) => r.Status === "thin").length;
  const failedCount = rows.filter((r) => r.Status === "failed").length;

  console.log(
    `\nSummary: ${okCount} ok, ${thinCount} thin (<500 chars), ${failedCount} failed.`
  );
}

main().catch((err) => {
  console.error("test-sources failed:", err);
  process.exit(1);
});
