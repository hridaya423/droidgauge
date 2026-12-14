import { createServer } from "node:http";
import { fetchFactoryLimits, toT3Quota } from "./quota.mjs";
import { tick } from "./watcher/run.mjs";

const PORT = Number(process.env.PORT ?? 47615);
const CACHE_MS = 60_000;
const WATCH_MS = 60_000;

let cache = null;

async function limits() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.body;
  const body = await fetchFactoryLimits();
  cache = { at: Date.now(), body };
  return body;
}

createServer(async (request, response) => {
  if (request.method !== "GET" || request.url !== "/quota") {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = JSON.stringify(toT3Quota(await limits()));
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(body);
  } catch (error) {
    console.error(new Date().toISOString(), error instanceof Error ? error.message : error);
    response
      .writeHead(502, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: "Could not read Factory usage limits." }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`droidgauge on http://127.0.0.1:${PORT}/quota`));

async function watch() {
  try {
    await tick({ limits: await limits() });
  } catch (error) {
    console.error(new Date().toISOString(), "watcher", error instanceof Error ? error.message : error);
  }
}

if (process.env.DROIDGAUGE_WATCH !== "0") {
  watch();
  setInterval(watch, WATCH_MS);
}
