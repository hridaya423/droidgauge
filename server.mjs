import { createServer } from "node:http";
import { fetchFactoryLimits, toT3Quota } from "./quota.mjs";

const PORT = Number(process.env.PORT ?? 47615);
const CACHE_MS = 60_000;

let cache = null;

async function quota() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.body;
  const body = JSON.stringify(toT3Quota(await fetchFactoryLimits()));
  cache = { at: Date.now(), body };
  return body;
}

createServer(async (request, response) => {
  if (request.method !== "GET" || request.url !== "/quota") {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await quota();
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(body);
  } catch (error) {
    console.error(new Date().toISOString(), error instanceof Error ? error.message : error);
    response
      .writeHead(502, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: "Could not read Factory usage limits." }));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`droid-usage-bridge on http://127.0.0.1:${PORT}/quota`));
