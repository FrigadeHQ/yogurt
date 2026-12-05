# Yogurt share server

Share a meeting as a link: its summary, and the transcript if you choose, with an expiry if you want one. The server stores
only encrypted data and never has the key, so whoever runs it can't read a single meeting.

## How the encryption works

- The app makes a random 256-bit key for each share and encrypts every part with AES-256-GCM before uploading.
- The key goes only in the link's fragment: `https://share.yogurt.so/<id>#<key>`. Browsers never send the part after `#`
  to any server, so the viewer page reads it in the browser and decrypts there.
- The summary and the transcript are separate parts, so a page opens without downloading the transcript. Each part is
  bound to its name, so the server can't serve one as the other.
- Changing or deleting a share takes the owner token the app got when it created it. The server keeps only its hash.
- `src/client.ts` is the reference: `newShareKey`, `seal`, `open`, `shareLink`, `parseLink`. It runs in Node and browsers.

Because the server can't read anything, link previews (Slack, iMessage) can't show the meeting's title.

## API

| | |
|---|---|
| `POST /v1/shares` | `{ summary, transcript?, expiresAt? }` (parts sealed by `client.ts`, expiry in ms or `null`) → `201 { id, ownerToken }` |
| `GET /v1/shares/:id` | `{ id, summary, hasTranscript, expiresAt, createdAt, updatedAt }`, or `404` when missing or expired |
| `GET /v1/shares/:id/transcript` | the sealed transcript, or `404` |
| `PUT /v1/shares/:id` | with `Authorization: Bearer <ownerToken>`: any of `summary`, `transcript` (`null` stops sharing it), `expiresAt` (`null`: never) → `204` |
| `DELETE /v1/shares/:id` | with the owner token → `204` |
| `GET /health` | `{ ok: true }` |

Limits: 60 new shares per address per hour; parts up to 2 MB (summary) and 12 MB (transcript) encoded. Expired shares
answer `404` at once and are deleted for good within 5 minutes.

## Run it

Needs Node 24 and pnpm.

    pnpm install --ignore-workspace
    pnpm dev                 # http://localhost:3100, with a local database in .data (PGlite, no setup)

With your own Postgres (Neon, Supabase, RDS, or a server of your own), set `DATABASE_URL`. The server applies its
migrations when it starts.

    DATABASE_URL=postgres://user:pass@host:5432/db pnpm start

Or with Docker:

    docker build -t yogurt-share .
    docker run -p 3100:3100 -e DATABASE_URL=postgres://user:pass@host:5432/db yogurt-share

| Variable | |
|---|---|
| `DATABASE_URL` | Postgres connection string. Unset: a local PGlite database in `SHARE_DATA_DIR` (default `.data`) |
| `PORT` | default `3100` |

Run it behind a proxy that sets `X-Forwarded-For` (for the rate limit) and terminates HTTPS.

## Develop

- `pnpm test`, `pnpm typecheck`. Tests run on PGlite; CI runs them on a real Postgres too (`SHARE_TEST_DATABASE_URL`).
- The schema is `src/schema.ts`. Change it, then `pnpm db:generate` writes the next SQL migration into `drizzle/`; commit it.
- Take down a reported link: `pnpm admin remove <id>`. The server can't read it, but it can delete it.
