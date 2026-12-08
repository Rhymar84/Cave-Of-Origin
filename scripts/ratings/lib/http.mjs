// Polite, cached HTTP for source scraping. Responses are cached verbatim under
// .cache/ratings so re-running the pipeline never re-downloads an event.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { CACHE_DIR } from "./paths.mjs";

const USER_AGENT = "cave-of-origin-ratings/1.0 (VGC ratings research)";
const MIN_GAP_MS = 1000;
let lastRequest = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch text, using the on-disk cache unless `refresh` is set.
 * `form` sends a urlencoded POST (pokedata's newer pages are POST-addressed).
 */
export async function fetchText(url, { form, refresh = false, retries = 3 } = {}) {
  const body = form ? new URLSearchParams(form).toString() : "";
  const key = createHash("sha256").update(`${url}\n${body}`).digest("hex").slice(0, 32);
  const file = path.join(CACHE_DIR, key);
  if (!refresh && fs.existsSync(file)) return fs.readFileSync(file, "utf8");

  for (let attempt = 1; ; attempt++) {
    const wait = lastRequest + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    try {
      const response = await fetch(url, {
        method: form ? "POST" : "GET",
        headers: {
          "User-Agent": USER_AGENT,
          ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: form ? body : undefined,
        signal: AbortSignal.timeout(90_000),
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} for ${url}`);
        error.status = response.status;
        throw error;
      }
      const text = await response.text();
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(file, text);
      return text;
    } catch (error) {
      if (attempt >= retries || error.status === 404) throw error;
      await sleep(2000 * attempt);
    }
  }
}

export async function fetchJson(url, options) {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Expected JSON from ${url}, got: ${text.slice(0, 120)}`);
  }
}
