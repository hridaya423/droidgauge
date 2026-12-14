import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const action = process.argv[2];
const factoryHome = process.env.FACTORY_HOME ?? join(homedir(), ".factory");
const path = join(factoryHome, "hooks.json");
const command = `${process.execPath} ${join(import.meta.dirname, "stop.mjs")}`;

const hooks = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
if (existsSync(path) && !existsSync(`${path}.bak-droidgauge`)) copyFileSync(path, `${path}.bak-droidgauge`);

const others = (hooks.Stop ?? []).filter((entry) => !JSON.stringify(entry).includes("droidgauge"));
if (action === "install") {
  hooks.Stop = [...others, { hooks: [{ type: "command", command, timeout: 1800 }] }];
} else if (others.length > 0) {
  hooks.Stop = others;
} else {
  delete hooks.Stop;
}
writeFileSync(path, `${JSON.stringify(hooks, null, 2)}\n`);
console.log(action === "install" ? `Registered the Stop hook in ${path}` : `Removed the Stop hook from ${path}`);
