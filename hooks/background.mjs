import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const LAUNCH_EXECUTE = /^Background process started \(PID: (\d+)\)/;
const LAUNCH_OUTPUT = /^Output: (.+)$/m;
const LAUNCH_TASK = "Task launched in background.";
const TASK_SESSION = /^session_id: ([\w-]+)$/m;
const COMPLETION_PREFIXES = ["execute-completion:", "task-completion:"];
const HOOK_CONTINUATION_PREFIX = "stop-hook-continuation:";

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (typeof part === "string" ? part : (part?.text ?? ""))).join("\n");
}

/** Background jobs the session started whose completion event is not in the transcript yet. */
export function pendingBackgroundJobs(transcriptLines) {
  const launched = new Map();
  const completed = new Set();
  const continuations = [];
  for (const line of transcriptLines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type !== "message") continue;
    const prefix = COMPLETION_PREFIXES.find((p) => typeof entry.id === "string" && entry.id.startsWith(p));
    if (prefix) {
      completed.add(entry.id.slice(prefix.length));
      continue;
    }
    if (typeof entry.id === "string" && entry.id.startsWith(HOOK_CONTINUATION_PREFIX)) {
      continuations.push(textOf(entry.message?.content));
      continue;
    }
    for (const part of entry.message?.content ?? []) {
      if (part?.type !== "tool_result") continue;
      const text = textOf(part.content);
      const execute = LAUNCH_EXECUTE.exec(text);
      if (execute) {
        launched.set(part.tool_use_id, {
          id: part.tool_use_id,
          kind: "command",
          pid: Number(execute[1]),
          outputPath: LAUNCH_OUTPUT.exec(text)?.[1]?.trim(),
        });
      } else if (text.includes(LAUNCH_TASK)) {
        launched.set(part.tool_use_id, {
          id: part.tool_use_id,
          kind: "task",
          sessionId: TASK_SESSION.exec(text)?.[1],
        });
      }
    }
  }
  return [...launched.values()].filter(
    (job) => !completed.has(job.id) && !continuations.some((text) => text.includes(job.id)),
  );
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export function readTail(path, maxBytes = 4000) {
  if (!path || !existsSync(path)) return "";
  const text = readFileSync(path, "utf8");
  return text.length > maxBytes ? `…${text.slice(-maxBytes)}` : text;
}

/** The subagent's final reply once its transcript records a finished turn, else undefined. */
export function finishedTaskReport(transcriptPath, sessionId) {
  if (!sessionId) return undefined;
  const path = join(dirname(transcriptPath), `${sessionId}.jsonl`);
  if (!existsSync(path)) return undefined;
  let finished = false;
  let lastText = "";
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === "agent_turn_outcome") finished = true;
    if (entry?.type === "message" && entry.message?.role === "assistant") {
      const text = textOf(entry.message.content.filter?.((part) => part?.type === "text") ?? []);
      if (text.trim()) lastText = text.trim();
    }
  }
  return finished ? lastText || "(no text reply)" : undefined;
}
