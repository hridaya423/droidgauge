#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { finishedTaskReport, isAlive, pendingBackgroundJobs, readTail } from "./background.mjs";

const LOG = join(homedir(), "Library", "Logs", "droidgauge-hook.log");
const MAX_WAIT_MS = Number(process.env.DROIDGAUGE_BG_MAX_WAIT_SECS ?? 1500) * 1000;
const POLL_MS = 2000;
const MAX_CONTINUATIONS = 3;

const log = (message, extra = {}) => {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} ${message} ${JSON.stringify(extra)}\n`);
  } catch {}
};

if (!process.env.T3CODE_THREAD_ID) process.exit(0);

const input = JSON.parse(readFileSync(0, "utf8") || "{}");

const transcript = () => readFileSync(input.transcript_path, "utf8").split("\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!input.transcript_path) process.exit(0);
const lines = transcript();
if (lines.filter((line) => line.includes('"stop-hook-continuation:')).length >= MAX_CONTINUATIONS) {
  log("continuation cap reached", { thread: process.env.T3CODE_THREAD_ID });
  process.exit(0);
}
let pending = pendingBackgroundJobs(lines);
if (pending.length === 0) process.exit(0);

const started = Date.now();
const finished = new Map();
while (pending.length > 0 && Date.now() - started < MAX_WAIT_MS) {
  for (const job of pending) {
    if (job.kind === "command" && !isAlive(job.pid)) finished.set(job.id, job);
    if (job.kind === "task") {
      const report = finishedTaskReport(input.transcript_path, job.sessionId);
      if (report !== undefined) finished.set(job.id, { ...job, report });
    }
  }
  pending = pendingBackgroundJobs(transcript()).filter((job) => !finished.has(job.id));
  if (pending.length > 0) await sleep(POLL_MS);
}

if (pending.length > 0) {
  log("gave up waiting", { pending: pending.map((job) => job.id) });
  process.exit(0);
}

const reports = [...finished.values()].map((job) => {
  if (job.kind === "task") return `- Background Task ${job.id} finished. Its report:\n${job.report}`;
  const output = readTail(job.outputPath).trim();
  return `- Background command ${job.id} finished.${output ? `\n  Output:\n${output}` : ""}`;
});
const reason = [
  "Your background work finished while this turn was still open. Report the results to the user now; do not start the work again. If a completion event for the same job follows, do not repeat this report.",
  ...reports,
].join("\n");
log("blocked stop", { thread: process.env.T3CODE_THREAD_ID, waitedMs: Date.now() - started, jobs: [...finished.keys()] });
process.stdout.write(JSON.stringify({ decision: "block", reason }));
