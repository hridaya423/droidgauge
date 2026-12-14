#!/bin/sh
set -eu

LABEL="dev.droidgauge"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
node "$(cd "$(dirname "$0")" && pwd)/hooks/register.mjs" uninstall
echo "droidgauge is stopped and removed from login items."
