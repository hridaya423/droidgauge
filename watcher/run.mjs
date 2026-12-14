import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DROID_INSTANCE_ID } from "../quota.mjs";
import { DEFAULT_CONFIG, planActions } from "./plan.mjs";

const run = promisify(execFile);
const CONFIG_DIR = join(homedir(), ".config", "droidgauge");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");
const STATE_PATH = join(CONFIG_DIR, "state.json");
const T3_HOME = process.env.T3CODE_HOME ?? join(homedir(), ".t3");
const T3_DB = join(T3_HOME, "userdata", "statev2.sqlite");
const T3_CLI = process.env.T3CODE_CLI_PATH ?? join(T3_HOME, "bin", "t3");
const TERMINAL = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);

const log = (message, extra = {}) => console.log(new Date().toISOString(), message, JSON.stringify(extra));

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

export function loadConfig() {
  const user = readJson(CONFIG_PATH, {});
  return {
    ...DEFAULT_CONFIG,
    ...user,
    coreFallback: { ...DEFAULT_CONFIG.coreFallback, ...user.coreFallback },
  };
}

function saveState(state) {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(`${STATE_PATH}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${STATE_PATH}.tmp`, STATE_PATH);
}

const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`;

async function readThreads(state) {
  const query = `
    SELECT t.thread_id, json_extract(t.payload_json, '$.modelSelection.model') AS model,
           json_extract(t.payload_json, '$.modelSelection.options') AS options,
           r.run_id, r.status, r.completed_at
    FROM orchestration_v2_projection_threads t
    JOIN orchestration_v2_projection_runs r ON r.thread_id = t.thread_id
      AND r.ordinal = (SELECT max(ordinal) FROM orchestration_v2_projection_runs WHERE thread_id = t.thread_id)
    WHERE t.provider_instance_id = ${sqlString(DROID_INSTANCE_ID)}
      AND t.deleted_at IS NULL AND t.archived_at IS NULL
      AND t.updated_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 days')`;
  const { stdout } = await run("/usr/bin/sqlite3", ["-readonly", "-json", T3_DB, query], { maxBuffer: 16 << 20 });
  const rows = stdout.trim() ? JSON.parse(stdout) : [];
  const since = Date.parse(state?.watchingSince ?? new Date().toISOString());
  return Promise.all(
    rows.map(async (row) => {
      const candidate =
        row.status === "failed" && Date.parse(row.completed_at) >= since && !state?.handledRuns?.includes(row.run_id);
      return {
        threadId: row.thread_id,
        model: row.model,
        options: row.options ? JSON.parse(row.options) : [],
        running: !TERMINAL.has(row.status),
        latestRun: {
          id: row.run_id,
          status: row.status,
          completedAt: row.completed_at,
          ...(candidate ? { error: await threadError(row.thread_id) } : {}),
        },
      };
    }),
  );
}

async function threadError(threadId) {
  try {
    const { stdout } = await run(T3_CLI, ["thread", "show", threadId, "--json", "--messages", "1"]);
    return JSON.parse(stdout).error ?? "";
  } catch {
    return "";
  }
}

async function perform(action) {
  if (action.type === "configure") {
    const args = ["thread", "configure", action.threadId, "--provider", DROID_INSTANCE_ID, "--model", action.model];
    for (const option of action.options ?? []) args.push("--option", `${option.id}=${option.value}`);
    await run(T3_CLI, args);
    notify(`Droid thread switched to ${action.model}`, action.why);
  } else if (action.type === "resume") {
    await run(T3_CLI, ["thread", "send", action.threadId, action.message]);
    notify("Droid thread resumed", action.why);
  } else if (action.type === "notify") {
    notify("droidgauge", action.why);
  }
}

function notify(title, body) {
  const quote = (text) => JSON.stringify(String(text));
  execFile("/usr/bin/osascript", ["-e", `display notification ${quote(body)} with title ${quote(title)}`], () => {});
}

/** One pass: read limits and Droid threads, act, save state. */
export async function tick({ limits, dryRun = false, now = Date.now() }) {
  if (!existsSync(T3_DB)) return { actions: [] };
  const config = loadConfig();
  const previous = readJson(STATE_PATH, null);
  const threads = await readThreads(previous);
  const { actions, state, pools } = planActions({ limits, threads, state: previous, config, now });
  for (const action of actions) {
    log(dryRun ? "would run" : "run", action);
    if (dryRun) continue;
    try {
      await perform(action);
    } catch (error) {
      log("action failed", { action, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!dryRun) saveState(state);
  return { actions, pools, threads: threads.length };
}
