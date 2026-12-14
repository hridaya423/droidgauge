#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchFactoryLimits } from "../quota.mjs";
import { tick } from "./run.mjs";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    limits: { type: "string" },
  },
});

const limits = values.limits ? JSON.parse(readFileSync(values.limits, "utf8")) : await fetchFactoryLimits();
const result = await tick({ limits, dryRun: values["dry-run"] });
console.log(JSON.stringify({ pools: result.pools, threads: result.threads, actions: result.actions.length }));
