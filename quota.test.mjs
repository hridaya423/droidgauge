import assert from "node:assert/strict";
import { test } from "node:test";
import { toT3Quota } from "./quota.mjs";

const window = (usedPercent, windowEnd = null) => ({ usedPercent, windowEnd, secondsRemaining: null });

test("maps Standard and Droid Core windows to T3 quota accounts", () => {
  const quota = toT3Quota(
    {
      limits: {
        standard: {
          fiveHour: window(0),
          weekly: window(9, "2026-12-18T18:44:37.002Z"),
          monthly: window(140, "2027-01-02T20:49:21.337Z"),
        },
        core: { fiveHour: window(0), weekly: window(0), monthly: window(0) },
      },
    },
    "droid",
  );
  assert.deepEqual(quota, {
    version: 1,
    accounts: [
      {
        id: "droid-standard",
        label: "Droid Standard",
        providerInstanceId: "droid",
        windows: [
          { id: "five-hour", kind: "session", label: "5-hour", usedPercent: 0, windowDurationMins: 300 },
          { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 9, resetsAt: "2026-12-18T18:44:37.002Z", windowDurationMins: 10_080 },
          { id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 100, resetsAt: "2027-01-02T20:49:21.337Z", windowDurationMins: 44_640 },
        ],
      },
      {
        id: "droid-core",
        label: "Droid Core",
        providerInstanceId: "droid",
        windows: [
          { id: "five-hour", kind: "session", label: "5-hour", usedPercent: 0, windowDurationMins: 300 },
          { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 0, windowDurationMins: 10_080 },
          { id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 0 },
        ],
      },
    ],
  });
});

test("a plan without limits yields no accounts", () => {
  assert.deepEqual(toT3Quota({ hasActiveSubscription: false }), { version: 1, accounts: [] });
});
