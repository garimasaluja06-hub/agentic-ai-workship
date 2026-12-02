import fs from "node:fs";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { tinyfishFetch } from "../lib/tinyfish";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

async function main() {
  loadEnvLocal();

  if (!process.env.TINYFISH_API_KEY) {
    console.error("Error: TINYFISH_API_KEY is not set in .env.local");
    process.exit(1);
  }

  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources via TinyFish Fetch...\n`);
  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const { pages, errors } = await tinyfishFetch(urls);

  const rows = TRUSTED_SOURCES.map((src) => {
    const page = pages.get(src.url);
    if (!page) {
      return {
        name: src.name,
        status: `failed (${errors.get(src.url) ?? "unknown"})`,
        chars: 0,
        preview: "",
      };
    }
    const chars = page.text.length;
    const status = chars >= 500 ? "ok" : "thin";
    const preview = page.text.replace(/\s+/g, " ").trim().slice(0, 120);
    return {
      name: src.name,
      status,
      chars,
      preview,
    };
  });

  console.table(rows);
}

main().catch((err) => {
  console.error("test:sources failed:", err);
  process.exit(1);
});
