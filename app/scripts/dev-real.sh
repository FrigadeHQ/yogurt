#!/bin/sh
# Electron for "pnpm dev:real" (scripts/dev.mjs has electron-vite run this in Electron's place): opens Electron the
# way Finder does. A Mac asks for the microphone and the computer's sound in the name of the app that was opened.
# Started from a terminal that is the terminal, and everything else run in that terminal could then listen too.
# The settings Yogurt reads are handed over by name, whether or not the terminal's own come along, and what it
# prints is only in its log (logs/main.log in the profile).
app=$(cd "$(dirname "$0")/.." && pwd)
# Ctrl-C ends this script, which Electron is no child of, so Electron is asked to quit. It is found by its command
# line: with a character in the folder's path that a search pattern reads specially, quit Electron by hand.
trap 'pkill -f "Contents/MacOS/Electron $app"' INT TERM HUP
shift # the app's folder, given as "." from inside it: Electron is opened elsewhere, so it gets the whole path
open -n -W -a "$YOGURT_DEV_ELECTRON" --env "ELECTRON_RENDERER_URL=$ELECTRON_RENDERER_URL" \
  --env "YOGURT_USER_DATA=$YOGURT_USER_DATA" --env "YOGURT_MODELS_DIR=$YOGURT_MODELS_DIR" --args "$app" "$@" &
wait $!
