<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="droidgauge: Factory Droid limits in T3 Code" src=".github/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">A local bridge that shows Factory Droid usage limits in T3 Code. Plain Node.js, no dependencies.</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square">
  <img alt="Node.js 20.11 or later" src="https://img.shields.io/badge/node-%3E%3D20.11-339933?style=flat-square">
  <img alt="macOS" src="https://img.shields.io/badge/platform-macOS-lightgrey?style=flat-square">
</p>

[T3 Code](https://github.com/pingdotgg/t3code) runs Factory Droid through the ACP Registry. droidgauge fixes three gaps in that setup without changes to T3 Code or Droid:

- **Limits.** It serves the 5-hour, weekly, and monthly windows for Standard usage and for Droid Core to T3 Code as an HTTP quota source.
- **Background results.** A Droid Stop hook keeps the turn open until background commands and background Tasks finish, so their results reach the T3 Code thread ([t3code#33186](https://github.com/pingdotgg/t3code/issues/33186)).
- **Limit recovery.** A watcher resumes Droid threads that fail on a Factory limit. While Standard usage is used up, it moves them to a Droid Core model, and it moves them back when Standard resets.

```console
$ curl -s http://127.0.0.1:47615/quota | jq -c '.accounts[] | {label, windows: [.windows[] | {label, usedPercent, resetsAt}]}'
{"label":"Droid Standard","windows":[{"label":"5-hour","usedPercent":0,"resetsAt":null},{"label":"Weekly","usedPercent":9,"resetsAt":"2026-12-18T18:44:37.002Z"},{"label":"Monthly","usedPercent":21,"resetsAt":"2027-01-02T20:49:21.337Z"}]}
{"label":"Droid Core","windows":[{"label":"5-hour","usedPercent":0,"resetsAt":null},{"label":"Weekly","usedPercent":0,"resetsAt":null},{"label":"Monthly","usedPercent":0,"resetsAt":null}]}
```

## Install

You need macOS, Node.js 20.11 or later, and a Droid that is signed in.

```sh
git clone https://github.com/hridaya423/droidgauge.git
cd droidgauge
./install.sh
```

The script registers a launchd agent and adds a Stop hook to `~/.factory/hooks.json`. The agent starts at login and restarts if it stops. The script keeps your other hooks and saves a backup at `~/.factory/hooks.json.bak-droidgauge`.

```console
Registered the Stop hook in /Users/you/.factory/hooks.json
droidgauge is running at http://127.0.0.1:47615/quota
```

## Connect T3 Code

1. In T3 Code, open **Settings → Providers → Usage providers → Add HTTP source**.
2. Enter `http://127.0.0.1:47615/quota` as the URL. Leave the token empty.
3. Open **Usage → Limits**. The **Droid Standard** and **Droid Core** windows appear there.

T3 Code reads the source again on its own schedule. droidgauge caches each Factory response for 60 seconds.

> [!NOTE]
> T3 Code lists HTTP quota windows as text rows today. Pull request [pingdotgg/t3code#55915](https://github.com/pingdotgg/t3code/pull/55915) draws them as limit bars with the agent's icon. droidgauge already binds its accounts to the Droid provider, so the bars appear when that change ships.

## Background results

When Droid starts a background command or a background Task, it ends the turn at once. It delivers the result later as a new turn, and T3 Code does not show turns that start after a prompt ends.

The Stop hook acts only in sessions that T3 Code starts, which set `T3CODE_THREAD_ID`. If the transcript has unfinished background jobs, the hook waits for them. A command is finished when its process exits. A Task is finished when its subagent transcript records a finished turn. The hook then keeps the turn open and gives the agent the output, so the agent reports it in the same T3 Code run.

The hook waits up to 25 minutes and continues a session at most 3 times. Its log is `~/Library/Logs/droidgauge-hook.log`.

Droid also delivers its own completion event in that turn, so the agent can reply twice to one job.

## Limit recovery

The watcher runs in the same launchd agent once a minute. It looks at Droid threads from the last two days and acts on runs that failed after the watcher started:

1. A run counts as a limit failure if its error mentions a usage limit, or if the model's pool (Standard or Droid Core) is at 100%.
2. If Standard is used up and Droid Core is not, the watcher switches the thread to the Core model and sends the resume message.
3. If no pool has room, the watcher waits and resumes the thread when its pool resets.
4. When Standard resets, the watcher switches each thread it moved back to its first model and options. It waits until the thread is idle. If you change the model yourself, the watcher leaves the thread alone.

The watcher resumes one thread at most 3 times in 6 hours. It shows a macOS notification for each switch and each resume.

> [!NOTE]
> If your Factory overage preference is **Droid Core**, Droid moves to a Core model inside the session on its own, and runs do not fail. The watcher matters when that preference is off or Droid cannot swap.

To change the watcher, create `~/.config/droidgauge/config.json`. Every key is optional:

```json
{
  "autoResume": true,
  "coreFallback": { "enabled": true, "model": "glm-5.3", "options": {} },
  "resumeMessage": "Continue from where you stopped."
}
```

The watcher reads T3 Code's database in read-only mode and makes changes only through the `t3` command: `t3 thread configure` and `t3 thread send`. Its state is `~/.config/droidgauge/state.json`. To test it without side effects, run `node watcher/cli.mjs --dry-run`. To try other limits, add `--limits <file>` with a copy of Factory's response.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `47615` | The port on `127.0.0.1`. Pass it to `install.sh`. |
| `T3_DROID_INSTANCE_ID` | `acpRegistry_factory_droid` | The T3 Code provider instance that the windows belong to. |
| `FACTORY_API_KEY` | unset | If set, droidgauge uses this key instead of Droid's login. |
| `FACTORY_HOME` | `~/.factory` | The folder that holds Droid's credential file and `hooks.json`. |
| `DROIDGAUGE_WATCH` | `1` | Set to `0` to turn off limit recovery. |
| `DROIDGAUGE_BG_MAX_WAIT_SECS` | `1500` | How long the Stop hook waits for background jobs. |

If you set a variable other than `PORT`, add it to the `EnvironmentVariables` block in `~/Library/LaunchAgents/dev.droidgauge.plist`.

## How it works

1. droidgauge reads Droid's encryption key from the login Keychain with `/usr/bin/security`. Droid stores the key the same way, so macOS shows no prompt.
2. It decrypts `~/.factory/auth.v2.loginkeychain` (AES-256-GCM) to get the access token. Droid refreshes this token each time it runs.
3. It calls `GET https://api.factory.ai/api/billing/limits`, the endpoint behind Droid's `/limits` command.
4. It converts each window to T3 Code's quota format and serves it on `127.0.0.1` only.

The token goes only to `api.factory.ai`. The bridge writes nothing to disk except its log at `~/Library/Logs/droidgauge.log`.

> [!WARNING]
> If you do not run Droid for about a day, the access token expires and T3 Code shows "Could not read the HTTP quota source". Run Droid once to refresh the token.

Factory does not document `/api/billing/limits`. If Factory changes the response, droidgauge can break until it is updated.

## Uninstall

```sh
./uninstall.sh
```

The script stops the agent and removes the Stop hook. Then remove the source in **Settings → Providers → Usage providers**.

## Development

```sh
npm test
npm start
```

| Path | Role |
| --- | --- |
| `quota.mjs` | Credential reader and conversion to T3 Code's quota format |
| `server.mjs` | HTTP server and the watcher timer |
| `hooks/` | The Stop hook and its registration |
| `watcher/plan.mjs` | Limit-recovery decisions, without side effects |
| `watcher/run.mjs` | Reads T3 Code's database and runs the `t3` commands |

droidgauge is a community project. Factory and T3 Code do not maintain it.

## License

[MIT](LICENSE)
