const LIMIT_TEXT = /usage limit|limit reached|standard usage|droid core|credit|quota|402|payment required/i;
const MAX_RESUMES = 3;
const RESUME_WINDOW_MS = 6 * 60 * 60 * 1000;

export const DEFAULT_CORE_PREFIXES = [
  "glm-",
  "kimi-",
  "qwen",
  "nemotron-",
  "deepseek-",
  "minimax-",
  "mistral-",
  "inkling",
  "muse-spark",
  "beam-",
  "ergo-",
];

export const DEFAULT_CONFIG = {
  autoResume: true,
  coreFallback: { enabled: true, model: "glm-5.3", options: {} },
  corePrefixes: DEFAULT_CORE_PREFIXES,
  resumeMessage:
    "Continue from where you stopped. Your last turn ended because a Factory usage limit was reached, and usage is available again.",
};

export function isCoreModel(model, prefixes = DEFAULT_CORE_PREFIXES) {
  return prefixes.some((prefix) => model.startsWith(prefix));
}

/** A pool is exhausted while any of its windows sits at 100%; it is back once all of those reset. */
export function poolStates(limits) {
  const pools = {};
  for (const key of ["standard", "core"]) {
    const windows = Object.values(limits?.limits?.[key] ?? {});
    const full = windows.filter((window) => window?.usedPercent >= 100);
    const resets = full.map((window) => Date.parse(window.windowEnd)).filter(Number.isFinite);
    pools[key] = {
      exhausted: full.length > 0,
      ...(resets.length > 0 ? { resetAt: new Date(Math.max(...resets)).toISOString() } : {}),
    };
  }
  return pools;
}

function emptyState(now) {
  return { watchingSince: new Date(now).toISOString(), handledRuns: [], switched: {}, resumes: {} };
}

/**
 * Decides what to do with Droid threads given Factory's limits.
 * threads: [{ threadId, model, options, running, latestRun: { id, status, completedAt, error } }]
 * Returns the actions to run, in order, and the next state.
 */
export function planActions({ limits, threads, state, config = DEFAULT_CONFIG, now = Date.now() }) {
  const next = structuredClone(state ?? emptyState(now));
  next.handledRuns ??= [];
  next.switched ??= {};
  next.resumes ??= {};
  const pools = poolStates(limits);
  const actions = [];
  const since = Date.parse(next.watchingSince);
  const coreModel = config.coreFallback?.model;
  const fallbackOptions = (thread) => ({ ...pick(thread.options, ["autonomy_level"]), ...config.coreFallback?.options });

  for (const thread of threads) {
    const failedModel = thread.model;
    let restored = false;
    const switched = next.switched[thread.threadId];
    if (switched && thread.model !== coreModel) delete next.switched[thread.threadId];
    if (switched && thread.model === coreModel && !pools.standard.exhausted && !thread.running) {
      actions.push({ type: "configure", threadId: thread.threadId, model: switched.model, options: switched.options, why: "Standard usage is back" });
      delete next.switched[thread.threadId];
      restored = true;
    }

    const run = thread.latestRun;
    if (!config.autoResume || thread.running || run?.status !== "failed") continue;
    if (next.handledRuns.includes(run.id)) continue;
    if (!(Date.parse(run.completedAt) >= since)) continue;

    const pool = isCoreModel(failedModel, config.corePrefixes) ? "core" : "standard";
    const limited = LIMIT_TEXT.test(run.error ?? "") || pools[pool].exhausted;
    if (!limited) {
      next.handledRuns.push(run.id);
      continue;
    }
    const recent = (next.resumes[thread.threadId] ?? []).filter((at) => now - Date.parse(at) < RESUME_WINDOW_MS);
    if (recent.length >= MAX_RESUMES) {
      next.handledRuns.push(run.id);
      actions.push({ type: "notify", threadId: thread.threadId, why: "auto-resume paused after 3 tries in 6 hours" });
      continue;
    }

    let resumeOn = null;
    if (pool === "standard" && !pools.standard.exhausted) {
      resumeOn = "standard";
    } else if (pool === "standard" && config.coreFallback?.enabled && coreModel && !pools.core.exhausted) {
      next.switched[thread.threadId] = { model: thread.model, options: thread.options ?? [] };
      actions.push({ type: "configure", threadId: thread.threadId, model: coreModel, options: toOptionList(fallbackOptions(thread)), why: "Standard usage is used up" });
      resumeOn = "core";
    } else if (pool === "core" && restored) {
      resumeOn = "standard";
    } else if (pool === "core" && !pools.core.exhausted) {
      resumeOn = "core";
    } else if (pool === "core" && next.switched[thread.threadId] && !pools.standard.exhausted) {
      const original = next.switched[thread.threadId];
      actions.push({ type: "configure", threadId: thread.threadId, model: original.model, options: original.options, why: "Droid Core is used up but Standard is back" });
      delete next.switched[thread.threadId];
      resumeOn = "standard";
    }
    if (resumeOn === null) continue;

    actions.push({ type: "resume", threadId: thread.threadId, message: config.resumeMessage, why: `resuming on ${resumeOn}` });
    next.handledRuns.push(run.id);
    next.resumes[thread.threadId] = [...recent, new Date(now).toISOString()];
  }
  next.handledRuns = next.handledRuns.slice(-500);
  return { actions, state: next, pools };
}

function pick(options = [], ids) {
  return Object.fromEntries(options.filter((option) => ids.includes(option.id)).map((option) => [option.id, option.value]));
}

function toOptionList(record) {
  return Object.entries(record).map(([id, value]) => ({ id, value }));
}
