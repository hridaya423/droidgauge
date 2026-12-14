#!/bin/sh
set -eu

LABEL="dev.droidgauge"
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || true)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PORT="${PORT:-47615}"

if [ "$(uname)" != "Darwin" ]; then
  echo "droidgauge reads Droid's login from the macOS Keychain, so it runs only on macOS." >&2
  exit 1
fi
if [ -z "$NODE" ]; then
  echo "Install Node.js 20.11 or later, then run this script again." >&2
  exit 1
fi
NODE="$(cd "$(dirname "$NODE")" && pwd -P)/$(basename "$NODE")"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$DIR/server.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PORT</key><string>$PORT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/droidgauge.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/droidgauge.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
"$NODE" "$DIR/hooks/register.mjs" install
echo "droidgauge is running at http://127.0.0.1:$PORT/quota"
