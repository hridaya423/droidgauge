<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="droidgauge: Factory Droid limits in T3 Code" src=".github/assets/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center">A local bridge that shows Factory Droid usage limits in T3 Code. Plain Node.js, no dependencies.</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square">
  <img alt="Node.js 18 or later" src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square">
  <img alt="macOS" src="https://img.shields.io/badge/platform-macOS-lightgrey?style=flat-square">
</p>

[T3 Code](https://github.com/pingdotgg/t3code) runs Factory Droid through the ACP Registry, but Droid does not report its plan limits over ACP. droidgauge reads the same numbers that Droid's `/limits` command shows: the 5-hour, weekly, and monthly windows for Standard usage and for Droid Core. It serves them to T3 Code as an HTTP quota source.

```console
$ curl -s http://127.0.0.1:47615/quota | jq -c '.accounts[] | {label, windows: [.windows[] | {label, usedPercent, resetsAt}]}'
{"label":"Droid Standard","windows":[{"label":"5-hour","usedPercent":0,"resetsAt":null},{"label":"Weekly","usedPercent":9,"resetsAt":"2026-12-18T18:44:37.002Z"},{"label":"Monthly","usedPercent":21,"resetsAt":"2027-01-02T20:49:21.337Z"}]}
{"label":"Droid Core","windows":[{"label":"5-hour","usedPercent":0,"resetsAt":null},{"label":"Weekly","usedPercent":0,"resetsAt":null},{"label":"Monthly","usedPercent":0,"resetsAt":null}]}
```

## Install

You need macOS, Node.js 18 or later, and a Droid that is signed in.

```sh
git clone https://github.com/hridaya423/droidgauge.git
cd droidgauge
./install.sh
```

The script registers a launchd agent. The agent starts at login and restarts if it stops. The script prints the URL when the bridge is up:

```console
droidgauge is running at http://127.0.0.1:47615/quota
```

## Connect T3 Code

1. In T3 Code, open **Settings → Providers → Usage providers → Add HTTP source**.
2. Enter `http://127.0.0.1:47615/quota` as the URL. Leave the token empty.
3. Open **Usage → Limits**. The **Droid Standard** and **Droid Core** windows appear there.

T3 Code reads the source again on its own schedule. droidgauge caches each Factory response for 60 seconds.

> [!NOTE]
> T3 Code lists HTTP quota windows as text rows today. Pull request [pingdotgg/t3code#55915](https://github.com/pingdotgg/t3code/pull/55915) draws them as limit bars with the agent's icon. droidgauge already binds its accounts to the Droid provider, so the bars appear when that change ships.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `47615` | The port on `127.0.0.1`. Pass it to `install.sh`. |
| `T3_DROID_INSTANCE_ID` | `acpRegistry_factory_droid` | The T3 Code provider instance that the windows belong to. |
| `FACTORY_API_KEY` | unset | If set, droidgauge uses this key instead of Droid's login. |
| `FACTORY_HOME` | `~/.factory` | The folder that holds Droid's credential file. |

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

Then remove the source in **Settings → Providers → Usage providers**.

## Development

```sh
npm test
npm start
```

`quota.mjs` holds the credential reader and the conversion. `server.mjs` holds the HTTP server.

droidgauge is a community project. Factory and T3 Code do not maintain it.

## License

[MIT](LICENSE)
