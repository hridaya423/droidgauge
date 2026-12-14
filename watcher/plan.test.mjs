import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONFIG, planActions, poolStates } from "./plan.mjs";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const STATE = { watchingSince: "2026-12-14T11:00:00Z", handledRuns: [], switched: {}, resumes: {} };
const window = (usedPercent, windowEnd = null) => ({ usedPercent, windowEnd });
const limits = ({ standard = 10, core = 0 } = {}) => ({
  limits: {
    standard: { fiveHour: window(standard, "2026-12-14T15:00:00Z"), weekly: window(20), monthly: window(30) },
    core: { fiveHour: window(core, "2026-12-14T14:00:00Z"), weekly: window(0), monthly: window(0) },
  },
});
const options = [
  { id: "autonomy_level", value: "auto-high" },
  { id: "reasoning_effort", value: "high" },
];
const thread = (overrides = {}) => ({
  threadId: "t1",
  model: "claude-opus-5-5",
  options,
  running: false,
  latestRun: { id: "run-1", status: "failed", completedAt: "2026-12-14T11:30:00Z", error: "Internal error" },
  ...overrides,
});

test("pool states follow windows at 100% and their latest reset", () => {
  assert.deepEqual(poolStates(limits({ standard: 100 })), {
    standard: { exhausted: true, resetAt: "2026-12-14T15:00:00.000Z" },
    core: { exhausted: false },
  });
});

test("a Standard limit switches the thread to the Core model and resumes it", () => {
  const { actions, state } = planActions({ limits: limits({ standard: 100 }), threads: [thread()], state: STATE, now: NOW });
  assert.deepEqual(
    actions.map(({ type, model, options }) => ({ type, model, options })),
    [
      { type: "configure", model: "glm-5.3", options: [{ id: "autonomy_level", value: "auto-high" }] },
      { type: "resume", model: undefined, options: undefined },
    ],
  );
  assert.deepEqual(state.switched.t1, { model: "claude-opus-5-5", options });
  assert.deepEqual(state.handledRuns, ["run-1"]);
});

test("a switched thread goes back to its model once Standard resets", () => {
  const switchedState = { ...STATE, handledRuns: ["run-1"], switched: { t1: { model: "claude-opus-5-5", options } } };
  const idle = thread({ model: "glm-5.3", latestRun: { id: "run-2", status: "completed" } });
  const { actions, state } = planActions({ limits: limits(), threads: [idle], state: switchedState, now: NOW });
  assert.deepEqual(actions, [
    { type: "configure", threadId: "t1", model: "claude-opus-5-5", options, why: "Standard usage is back" },
  ]);
  assert.deepEqual(state.switched, {});
});

test("a switched thread that is running waits before switching back", () => {
  const switchedState = { ...STATE, switched: { t1: { model: "claude-opus-5-5", options } } };
  const running = thread({ model: "glm-5.3", running: true, latestRun: { id: "run-2", status: "running" } });
  const { actions, state } = planActions({ limits: limits(), threads: [running], state: switchedState, now: NOW });
  assert.deepEqual(actions, []);
  assert.ok(state.switched.t1);
});

test("a user who changes the model takes the thread back", () => {
  const switchedState = { ...STATE, switched: { t1: { model: "claude-opus-5-5", options } } };
  const changed = thread({ model: "gpt-6.1-sol", latestRun: { id: "run-2", status: "completed" } });
  const { actions, state } = planActions({ limits: limits({ standard: 100 }), threads: [changed], state: switchedState, now: NOW });
  assert.deepEqual(actions, []);
  assert.deepEqual(state.switched, {});
});

test("with Core fallback off, the thread waits and resumes when Standard resets", () => {
  const config = { ...DEFAULT_CONFIG, coreFallback: { enabled: false } };
  const waiting = planActions({ limits: limits({ standard: 100 }), threads: [thread()], state: STATE, config, now: NOW });
  assert.deepEqual(waiting.actions, []);
  assert.deepEqual(waiting.state.handledRuns, []);
  const reset = planActions({ limits: limits(), threads: [thread({ latestRun: { ...thread().latestRun, error: "Unrecoverable 402: usage limit reached" } })], state: waiting.state, config, now: NOW });
  assert.deepEqual(reset.actions.map((action) => action.type), ["resume"]);
});

test("a Core thread that hits Core's limit goes back to its Standard model when Standard is free", () => {
  const switchedState = { ...STATE, switched: { t1: { model: "claude-opus-5-5", options } } };
  const coreFailed = thread({ model: "glm-5.3", latestRun: { id: "run-3", status: "failed", completedAt: "2026-12-14T11:45:00Z", error: "" } });
  const { actions } = planActions({ limits: limits({ core: 100 }), threads: [coreFailed], state: switchedState, now: NOW });
  assert.deepEqual(actions.map(({ type, model }) => [type, model]), [["configure", "claude-opus-5-5"], ["resume", undefined]]);
});

test("failures from before the watcher started, or unrelated to limits, are left alone", () => {
  const old = thread({ latestRun: { id: "run-old", status: "failed", completedAt: "2026-12-14T10:00:00Z", error: "usage limit" } });
  const unrelated = thread({ threadId: "t2", latestRun: { id: "run-x", status: "failed", completedAt: "2026-12-14T11:30:00Z", error: "Internal error" } });
  const { actions, state } = planActions({ limits: limits(), threads: [old, unrelated], state: STATE, now: NOW });
  assert.deepEqual(actions, []);
  assert.deepEqual(state.handledRuns, ["run-x"]);
});

test("auto-resume stops after three tries in six hours", () => {
  const busy = { ...STATE, resumes: { t1: ["2026-12-14T11:00:00Z", "2026-12-14T11:10:00Z", "2026-12-14T11:20:00Z"] } };
  const { actions } = planActions({ limits: limits({ standard: 100 }), threads: [thread()], state: busy, now: NOW });
  assert.deepEqual(actions.map((action) => action.type), ["notify"]);
});
