import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingBackgroundJobs } from "./background.mjs";

const line = (entry) => JSON.stringify(entry);
const toolResult = (id, content) =>
  line({ type: "message", id: `r-${id}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const commandLaunch = toolResult(
  "call_cmd",
  "Background process started (PID: 4242)\nCommand: sleep 30\nOutput: /tmp/droid-bg.out\nStatus: Running in background",
);
const taskLaunch = toolResult(
  "call_task",
  "Task launched in background.\ntask_id: 1111\nsession_id: e1c3756e-c9b8-4ff6-8643-30a002905217\nsubagent_type: worker",
);

test("finds background commands and Tasks that have not completed", () => {
  assert.deepEqual(pendingBackgroundJobs([commandLaunch, taskLaunch]), [
    { id: "call_cmd", kind: "command", pid: 4242, outputPath: "/tmp/droid-bg.out" },
    { id: "call_task", kind: "task", sessionId: "e1c3756e-c9b8-4ff6-8643-30a002905217" },
  ]);
});

test("a completion event clears its job", () => {
  const completion = line({ type: "message", id: "execute-completion:call_cmd", message: { role: "user", content: [] } });
  assert.deepEqual(
    pendingBackgroundJobs([commandLaunch, completion]).map((job) => job.id),
    [],
  );
});

test("a job the hook already reported is not reported again", () => {
  const continuation = line({
    type: "message",
    id: "stop-hook-continuation:abc",
    message: { role: "user", content: [{ type: "text", text: "- Background Task call_task finished. Its report:\nok" }] },
  });
  assert.deepEqual(
    pendingBackgroundJobs([commandLaunch, taskLaunch, continuation]).map((job) => job.id),
    ["call_cmd"],
  );
});

test("plain tool results and malformed lines are ignored", () => {
  assert.deepEqual(pendingBackgroundJobs([toolResult("call_x", "file contents"), "not json", ""]), []);
});
