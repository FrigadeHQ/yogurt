# Yogurt for Hermes

Lets a Hermes agent search and read the meetings in [Yogurt](https://yogurt.so), the free meeting notes app that runs on your own computer: notes, summaries, transcripts and calendar details.

```sh
hermes plugins install yogurt
hermes plugins enable yogurt
```

## What you need

- Yogurt installed and opened once, on Mac, Windows or Linux. [Download it here](https://yogurt.so).
- In Yogurt, **Settings → AI apps → Let AI apps read your meetings** turned on. It is off until you turn it on.
- Hermes added there with **Add an app**, unless **Only apps added here** is off. Put the key Yogurt gives it in `~/.hermes/.env` as `YOGURT_MCP_TOKEN=yog_…`, then restart Hermes.
- Node.js 18 or newer, for `npx`.

## What's in it

- One MCP server, `yogurt`, run as `npx -y yogurt-mcp@0.1.0`, with `YOGURT_MCP_TOKEN` from Hermes's environment passed to it. That package ([source](../mcp)) finds the helper inside the installed Yogurt and starts it, and the helper says the key to Yogurt first. The MCP server itself is inside the app.
- One skill, `yogurt:yogurt`, on finding and reading meetings.

## Good to know

- **Network:** `npx` downloads the `yogurt-mcp` package from npm the first time. After that nothing here goes online: the package makes no network calls and has no telemetry, and it talks to Yogurt over a local socket (a named pipe on Windows).
- **What the agent reads:** your meetings, notes, transcripts and calendar details (attendees' names and emails) come back as tool results, so they reach whichever model Hermes is using.
- **The key:** Yogurt gives each app its own key, so it can tell Hermes from any other app on the computer and turn the others away. Removing Hermes in Yogurt ends its access at once. With no `YOGURT_MCP_TOKEN` set, the server starts without a key, which works only where **Only apps added here** is off.
- **Starting Yogurt:** when Yogurt is closed, its helper opens it in the background with no window, unless you quit it yourself.
- **Changes:** Yogurt can also let AI apps rename, file, edit and trash meetings and start or stop a recording. That is a second switch in Yogurt, off by default. The plugin marks the server untrusted, so Hermes asks before each of those tools as well, and they don't run unattended.
- **Tools:** the tool list comes from the installed Yogurt, so it follows the app's version, not this folder's.
- **Without Yogurt:** the server still starts, and every tool answers that Yogurt needs to be installed.
