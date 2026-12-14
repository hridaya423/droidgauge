import { execFileSync } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DROID_INSTANCE_ID = process.env.T3_DROID_INSTANCE_ID ?? "acpRegistry_factory_droid";

const WINDOWS = [
  { key: "fiveHour", id: "five-hour", kind: "session", label: "5-hour", minutes: 300 },
  { key: "weekly", id: "weekly", kind: "weekly", label: "Weekly", minutes: 10_080 },
  { key: "monthly", id: "monthly", kind: "monthly", label: "Monthly" },
];

const POOLS = [
  { key: "standard", id: "droid-standard", label: "Droid Standard" },
  { key: "core", id: "droid-core", label: "Droid Core" },
];

/** Maps Factory's /api/billing/limits body to T3 Code's HTTP quota response (version 1). */
export function toT3Quota(body, providerInstanceId = DROID_INSTANCE_ID) {
  const accounts = [];
  for (const pool of POOLS) {
    const limits = body?.limits?.[pool.key];
    if (!limits) continue;
    const windows = [];
    for (const w of WINDOWS) {
      const window = limits[w.key];
      if (!window || !Number.isFinite(window.usedPercent)) continue;
      const resetsAt = typeof window.windowEnd === "string" ? new Date(window.windowEnd) : null;
      const minutes = w.minutes ?? (resetsAt ? monthMinutesEndingAt(resetsAt) : undefined);
      windows.push({
        id: w.id,
        kind: w.kind,
        label: w.label,
        usedPercent: Math.max(0, Math.min(100, window.usedPercent)),
        ...(resetsAt && !Number.isNaN(resetsAt.getTime()) ? { resetsAt: resetsAt.toISOString() } : {}),
        ...(minutes && Number.isFinite(minutes) ? { windowDurationMins: minutes } : {}),
      });
    }
    if (windows.length > 0) accounts.push({ id: pool.id, label: pool.label, providerInstanceId, windows });
  }
  return { version: 1, accounts };
}

function monthMinutesEndingAt(end) {
  const start = new Date(end);
  start.setUTCMonth(start.getUTCMonth() - 1);
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

let cachedKey = null;

function keychainKey() {
  cachedKey ??= Buffer.from(
    execFileSync("/usr/bin/security", [
      "find-generic-password",
      "-s",
      "Factory CLI",
      "-a",
      "auth-encryption-key-security-cli",
      "-w",
    ])
      .toString()
      .trim(),
    "base64",
  );
  return cachedKey;
}

function decrypt(key, text) {
  const [iv, tag, data] = text.trim().split(":").map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
}

/** Droid's own login (it refreshes the token on use); FACTORY_API_KEY wins when set. */
export function factoryToken() {
  if (process.env.FACTORY_API_KEY) return process.env.FACTORY_API_KEY;
  const factoryHome = process.env.FACTORY_HOME ?? join(homedir(), ".factory");
  const text = readFileSync(join(factoryHome, "auth.v2.loginkeychain"), "utf8");
  let credentials;
  try {
    credentials = decrypt(keychainKey(), text);
  } catch {
    cachedKey = null;
    credentials = decrypt(keychainKey(), text);
  }
  if (!credentials.access_token) throw new Error("Droid is not signed in.");
  return credentials.access_token;
}

export async function fetchFactoryLimits(token = factoryToken()) {
  const response = await fetch("https://api.factory.ai/api/billing/limits", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Factory returned HTTP ${response.status}.`);
  return response.json();
}
