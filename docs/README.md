# Yogurt help

Yogurt records your microphone and call audio, transcribes the meeting, and writes a Summary alongside your own notes. Processing stays on your computer. No bot joins the call.

## Install

Download Yogurt from [GitHub Releases](https://github.com/FrigadeHQ/yogurt/releases/latest). Every computer needs at least 8 GB of memory.

- **Mac:** Apple Silicon, macOS 14.4 or later. Open the DMG, drag Yogurt into Applications, then open it from Applications.
- **Windows:** Windows 10 version 2004 or later, x64. Run the `.exe` installer. It's signed by Frigade Inc.
- **Linux:** x64, Ubuntu 22.04 or a compatible newer system, with PulseAudio or PipeWire. Make the `.AppImage` executable in its file properties, then open it. If it doesn't open, install FUSE 2 first: `sudo apt install libfuse2` on Ubuntu 22.04, `sudo apt install libfuse2t64` on 24.04 and newer. GNOME needs the AppIndicator extension to show the tray icon.

On first run, Yogurt downloads the models it needs. Windows and Linux also check transcription speed; a computer that can't transcribe live still records, and its meetings are transcribed right after they end. Where only a small speech model keeps up live, meetings in other languages (Multi-language) are transcribed right after they end with a better one. Recording works as soon as setup finishes. The notes model keeps downloading in the background, and notes and questions work offline once it's in. Calendar access and speaker names from calls are available on Mac only.

## Mac permissions

Microphone and call audio access let Yogurt hear both sides of a meeting. Allow them during setup, or open Settings in Yogurt to change them later. macOS lists call audio under Screen & System Audio Recording.

The other permissions are optional:

- **Calendar:** show upcoming meetings and use their titles and attendees.
- **Notifications:** offer to take notes when a call starts.
- **Accessibility:** read speaker names from supported call apps.

If a permission is off, use its button in Yogurt's Settings to open the right system pane. After changing it, return to Yogurt. Recording always waits for your click.

## Linux: Bluetooth headsets

With PipeWire, a Bluetooth headset switches from music mode to hands-free mode when an app records from its microphone. The headset's sound output is rebuilt during the switch, so the call app can lose its devices for a moment, and both sides sound lower quality while hands-free is on. Yogurt keeps recording through the switch.

If your call keeps dropping its devices, turn the automatic switch off and use your computer's built-in microphone. Create `~/.config/wireplumber/wireplumber.conf.d/51-no-bt-autoswitch.conf` with:

```
wireplumber.settings = {
  bluetooth.autoswitch-to-headset-profile = false
}
```

Then run `systemctl --user restart wireplumber` and reconnect the headset. This is for WirePlumber 0.5 and newer (`wireplumber --version`). On 0.4, set `["media-role.use-headset-profile"] = false` in `bluetooth_policy.policy` in a copy of `policy.lua.d/10-default-policy.lua` under `~/.config/wireplumber/`.

## Privacy

Audio, transcripts, notes, and questions are processed locally. Meeting data stays on your computer by default, and there is no telemetry. If you configure a meeting webhook, Yogurt sends only the information enabled for that destination.

Yogurt connects to the internet to download models from Hugging Face, to get Apple's optional on-device speech assets (on a Mac), and to check GitHub for updates. After setup it keeps downloading in the background: first a smaller notes model, then the best one your computer can run, which can be large (about 14 GB on a Mac with 64 GB of memory, about 63 GB with 96 GB or more). Updates download in the background and install when you quit. Links open in your browser. Copying and exporting does not upload your content.

If you [connect an AI app](#connect-an-ai-app), it may send what it reads to its own online model.

## Your data

Meetings, recordings, settings and downloaded models live here:

| Computer | Folder |
| --- | --- |
| Mac | `~/Library/Application Support/Yogurt` |
| Windows | `%APPDATA%\Yogurt` |
| Linux | `~/.config/Yogurt` (or `$XDG_CONFIG_HOME/Yogurt` if set) |

## Backup and restore

Finish any recording, then open **Settings → Backup** to export your meetings and audio to one ZIP file. Meetings in the Trash are not included.

Import a backup from the same section. It adds meetings that are missing and leaves existing meetings unchanged. Backups work across Mac, Windows and Linux.

## Connect an AI app

In **Settings → AI apps**, turn on access, copy the helper command, and add it as a local MCP server in your AI app. MCP lets that app read your meetings, notes and transcripts; it cannot change them. Yogurt does not edit the other app's configuration.

Access is off by default. A connected AI app may send what it reads to its own online model. Turn access off in Yogurt to stop further reads.

## Meeting webhook

In **Settings → Meeting webhook**, set a receiver URL and a shared signing secret to receive a POST after a new meeting's transcript and generated summary have been saved. The webhook is off by default. Use HTTPS for a remote receiver, or HTTP for a receiver on localhost. Yogurt sends the meeting title and times. Select **Include transcript text and speaker names** to also send the visible transcript as structured segments. The summary, audio and attendee contact details stay out of the webhook. If summary generation fails or is canceled before a summary is saved, Yogurt waits for a saved summary before sending.

The first event schema has `schema_version: 1` and `type: "meeting.transcript_ready"`. Its `id` identifies a delivery, `revision` identifies saved transcript content, and `meeting.id` identifies the meeting across revisions. `revision_sequence` starts at 1, increases for each revision sent by this Yogurt installation, and stays fixed across retries. Receivers can see gaps if a newer revision replaces a pending delivery. The meeting object also contains `title`, `started_at`, `ended_at` and `language`. When transcript sharing is enabled, `segments` contains `start_ms`, `end_ms`, `speaker` (null when unnamed), `is_me` and `text`.

Verify `X-Yogurt-Signature` as `sha256=<hex>` using HMAC-SHA256 with the configured secret (UTF-8). The signed bytes are `X-Yogurt-Delivery.X-Yogurt-Timestamp.<raw request body>`. The timestamp is Unix time in seconds. Validate its freshness and deduplicate by the delivery ID before processing, then return a **2xx** status when the event is stored.

Yogurt retries failures in the background with increasing delays, even after a restart. Retries of the same transcript revision use the same delivery ID. Changing or turning off the integration stops pending deliveries to the old configuration. Only meetings ending after the new configuration takes effect are eligible.

## Uninstall

Quit Yogurt first. On Mac, move Yogurt from Applications to the Trash. On Windows, uninstall it from Settings → Apps. On Linux, delete the AppImage.

Removing the app keeps your data. To remove that too, export a backup if you want one, then delete the Yogurt data folder listed above. This permanently removes your local meetings, recordings, settings and models.

## Report a problem

[Open a GitHub issue](https://github.com/FrigadeHQ/yogurt/issues) with your operating system, Yogurt version, what you did, what you expected and what happened. Leave private meeting content out of screenshots and reports.

Yogurt keeps a log on your computer, in the `logs` folder inside the Yogurt data folder listed above: `main.log` is the newest, and `main.old.log` holds what came before it. Attaching both helps a lot.
