# Remove unused exports, icons and assets

## Summary

Make a conservative, reference-verified cleanup of Yogurt's private application code: remove the unused `Globe` icon, unused MCP `folderArg`, and two obsolete documentation images; remove `export` from symbols used only within their defining module; and share the MCP meeting/folder schema arguments instead of maintaining copies.

This document designs the implementation; this documentation change does not perform the cleanup. Repository observations below were checked at `f4c54221`. The brief's paths are relative to `app/src/`, and its line numbers are hints rather than stable identifiers.

## Goals and non-goals

### Goals

- Delete definitions/files with no consumers, without changing live behavior.
- Make genuinely file-local helpers private while preserving their bodies, types, and call sites.
- Give MCP reading and changing tools one source for `idArg` and `inFolder` without creating a runtime import cycle.
- Retain every used icon, active README image, public workspace-package export, and test-consumed helper.
- Leave an auditable record of reference checks and validation in the implementation PR.

### Non-goals

- Redesign icons, settings, recording, updates, notes, pairing, or MCP permissions.
- Remove dependencies, redesign module boundaries generally, or change package APIs.
- Add a repository-wide dead-code analyzer, lint rule, or new CI workflow.
- Sweep unrelated assets or native/iOS code, or change tests solely to make an otherwise-used export look unused.
- Promise a runtime performance or bundle-size improvement: tree shaking may already eliminate unused exports.

## Current state and evidence

The root workspace uses pnpm 10.7.0; the application is the private `@yogurt/app` package. `app/tsconfig.json` includes source, unit tests, and E2E tests, but not `app/scripts/`, so typechecking alone cannot prove a helper is safe to un-export.

A word-boundary search across `app/src/`, `app/test/`, `app/e2e/`, and `app/scripts/` found no outside users of the named local-export candidates below. An additional search of `packages/`, `integrations/`, `catalog/`, and `.github/` found none. Re-run these checks against the implementation branch before each edit, including module-level imports and re-exports: absence of a symbol's name does not rule out namespace indexing or dynamically constructed access.

| Defining file | Make file-local |
| --- | --- |
| `app/src/main/capture.ts` | `startCapture` |
| `app/src/main/detect.ts` | `matchEvent` |
| `app/src/main/notes/enhance.ts` | `withoutCopies` |
| `app/src/main/companion/pairing.ts` | `readHello` |
| `app/src/main/engine.ts` | `deviceLost` |
| `app/src/main/updates.ts` | `feedFile` |
| `app/src/main/library/conversations.ts` | `titleOf` |
| `app/src/main/preCallLog.ts` | `preCallError` |
| `app/src/main/callNames/parse.ts` | `redact` |
| `app/src/main/mcp/index.ts` | `mcpHelperPath` |
| `app/src/shared/agendaCard.ts` | `agendaCardHysteresis` (a constant, not a function) |
| `app/src/renderer/src/useCitationIntent.ts` | `selectionIn` |
| `app/src/renderer/src/components/Shortcuts.tsx` | `appShortcuts` |

Other findings:

- `app/src/renderer/src/components/Icons.tsx` defines `Globe`, but no source/test/script imports it. The E2E reference to a keyboard's “Globe” key is unrelated and must stay.
- `app/src/main/mcp/server.ts` exports unused `folderArg`, exports locally used `idArg`, and defines locally used `inFolder`.
- `app/src/main/mcp/changes.ts` defines `id` identical to `idArg` and `folder` with the description “The folder: its id or name, from list_folders”. Its import from `server.ts` is currently type-only.
- `server.ts` imports `changeTools` and constructs `MCP_TOOLS` at module initialization. Making `changes.ts` import runtime constants from `server.ts` would introduce a cycle with eager access to those constants.
- Tracked references to `docs/assets/readme-header.svg` and `docs/assets/yogurt-screenshot.webp` are absent. All root translated READMEs and the English README use `readme-banner-app-dark.webp` and `readme-banner-app-light.webp` instead.

## Proposed changes

### 1. Verify references before narrowing exports

For each candidate, run an individual whole-word search, for example:

```sh
git grep -n -w startCapture -- app/src app/test app/e2e app/scripts
```

Also search all tracked files for the symbol and its module path. Inspect named imports (including aliases), namespace imports, re-export barrels, dynamic imports, generated entrypoint strings in scripts, and string-key access. Classify unrelated matches explicitly rather than treating every textual occurrence as a consumer. This design itself will contain candidate names and asset paths; design prose is not a runtime consumer.

For each listed helper with only local references, remove only its `export` modifier. Keep the function/constant and all existing behavior. Preserve exports referenced by tests, even when production uses are local. If a new outside consumer appears, keep the export and record the reason; do not delete or rewrite the consumer to meet a count.

Interpret the brief's “etc.” as a bounded review of other exports in these touched modules, not permission for a whole-workspace sweep. Any additional file-local candidates must meet the same proof standard and be enumerated in the PR. Symbols with uncertain consumers stay exported.

### 2. Share MCP arguments through the existing leaf module

Use `app/src/main/mcp/args.ts`, which already contains shared argument helpers and has no imports, as the common home for two small exported schema constants:

- Move `idArg` from `server.ts` unchanged.
- Move `inFolder` from `server.ts` unchanged, adding `export` in its shared home.
- Delete `folderArg` entirely.
- Import `idArg` and `inFolder` from `./args` in `server.ts` alongside its current helpers. Do not retain unused forwarding exports from `server.ts` after confirming no consumers.
- Import the same constants in `changes.ts`. Delete its `id` and `folder` definitions and replace property shorthand with explicit mappings (`id: idArg`, `folder: inFolder`). Keep wire-property names `id` and `folder` unchanged.
- Keep `Ctx`, `SaveOutcome`, and `Tool` imports from `server.ts` type-only. Do not broaden this refactor to `importMeeting.ts` or introduce a new schema abstraction.

The resulting runtime dependency direction is `server.ts -> changes.ts -> args.ts` and `server.ts -> args.ts`. No runtime edge back from `changes.ts` to `server.ts` is added. Moving two constants into the existing leaf is preferable to a new module or changing eager tool construction to hide a cycle.

**Intentional externally visible difference:** change-tool folder properties will now advertise the existing `inFolder` description, “Only meetings in this folder: its id or name, from list_folders”, rather than their current “The folder…” wording. This is the reasonable interpretation of the explicit instruction to reuse `inFolder`; do not silently rewrite the canonical description. All property types, required arrays, names, tool ordering, annotations, validation, and permission checks remain unchanged. The special `restore_meeting` ID description (“from list_trash”) remains specialized, as do other semantically different schemas.

Shared schemas are static objects. Consumers must not mutate them. Current tools only embed them in schema descriptions; no new mutation, freezing, or schema-builder machinery is needed.

### 3. Delete only proven-unused code and files

- Remove the complete `Globe` declaration and SVG node array from `app/src/renderer/src/components/Icons.tsx`. Leave the icon factory and every other icon unchanged.
- Delete `docs/assets/readme-header.svg` and `docs/assets/yogurt-screenshot.webp`.
- Leave both active banner images and all README references untouched. Do not replace these images with placeholders or add redirects in the repository.

A repository reference check cannot prove nobody has bookmarked a raw GitHub image URL. Treat these obsolete documentation assets as unversioned internal assets, not supported external APIs; record that limitation rather than retaining unused files indefinitely.

## Implementation sequence

1. Capture fresh symbol/module/asset reference checks, including scripts and translated READMEs.
2. Move the MCP constants and update consumers as one coherent change; run focused MCP tests immediately. Add the schema regression coverage below before expanding the edit set.
3. Un-export the verified helpers, remove `Globe`, and delete the two assets. Keep the diff mechanical and list any candidates deliberately retained.
4. Run affected tests, workspace checks, an application build, and required platform gates. Document actual manual testing and any unavailable environment instead of claiming it was done.

No new dependency or lockfile change is expected. The implementation can ship as one cleanup PR and be reverted as one unit.

## Validation and acceptance criteria

### Focused implementation validation

Use existing scripts from `app/package.json`:

```sh
pnpm -C app typecheck
pnpm -C app test test/mcp.test.ts test/mcpChanges.test.ts test/mcpRead.test.ts test/mcpImport.test.ts test/mcpPaths.test.ts
pnpm -C app test test/capture.test.ts test/detect.test.ts test/enhance.test.ts test/companionPairing.test.ts test/engineHandler.test.ts test/engineOutOfMemory.test.ts test/updates.test.ts test/libraryChat.test.ts test/preCallLog.test.ts test/callParse.test.ts test/agendaCard.test.ts test/citationInteraction.test.ts test/iconDots.test.ts
```

Extend existing MCP coverage (rather than adding a new harness) to assert that advertised meeting-ID schemas remain intact; reading and changing folder schemas use the canonical description; `restore_meeting` retains its specialized ID schema; and required fields/annotations remain unchanged. Exercise normal `tools/list` initialization through `createMcp` and directly import `changeTools` in a focused regression test to catch entrypoint-dependent initialization cycles. Assertions should compare serialized schema values, not object identity.

Existing behavior tests should continue exercising local helpers via their exported callers. Do not add tests that depend on the absence of an `export` keyword or re-export helpers solely for new tests.

### Final implementation gates

```sh
pnpm -r typecheck
pnpm -r test
pnpm -C app build
```

Follow `docs/building.md` for Node 24, native build prerequisites, and setup. `.github/workflows/ci.yml` runs Linux checks/build/helpers/platform E2E on PRs; main adds macOS full E2E and Windows installer/platform validation. Do not substitute a fake-only run for real native evidence. The existing Linux CI build uses `YOGURT_NO_WHISPER=1`; that is an existing test optimization, not a deployment requirement introduced here.

Run the existing MCP E2E spec (`pnpm -C app e2e e2e/mcp.spec.ts`) on a supported environment. In line with `CONTRIBUTING.md`, manually launch with an isolated profile, record/stop a short meeting, view notes and shortcuts, and connect an MCP client to list tools and exercise a permitted folder operation. Record computer/OS and outcomes under a **Manual testing** heading in the implementation PR. No before/after screenshot is needed because this cleanup has no intended visible UI change. Fake mode is useful for smoke checks but must be labeled as simulated.

Acceptance requires:

- Every changed export has a recorded no-outside-consumer check; no live helper body is deleted.
- `Globe`, `folderArg`, and the two obsolete assets are gone; other icons and active README banners remain.
- MCP schemas share `idArg`/`inFolder` through `args.ts`, without duplicate definitions or a new runtime cycle.
- Only the documented folder-description difference appears in the advertised protocol; existing handlers, permissions, and behavior still pass.
- Required checks pass, or any environment blocker and still-required owner validation are explicitly reported before merge.

For this design-only commit, validate file paths, Markdown structure, scope, and `git diff --check`; application tests/builds are not evidence of an implementation that has not yet been made. The CI workflow intentionally ignores docs-only changes. `app/test/noPlanDocs.test.ts` rejects certain plan paths and `*-design.md` filenames, but the explicitly requested `docs/fallow/remove-unused-exports-icons-and-assets/design.md` does not match its current patterns; do not change that test.

## Before merging

- **No new secret, environment variable, feature flag, migration, or rollout ordering is required.** Existing MCP opt-in/changes settings remain unchanged.
- **Review the MCP folder-description difference.** It changes text read by external models, even though validation and tool semantics do not change. The chosen design follows the brief and avoids a broader wording redesign.
- **Compatibility assumptions:** these application exports are private implementation details, and obsolete raw image URLs are not supported APIs. Repository searches cannot detect out-of-tree scripts or external image links. If the owner knows of such consumers, retain the affected export/asset until that consumer is addressed; do not silently break a known dependency.
- **Implementation merge gate:** report actual manual smoke testing and required CI results. If native or platform validation is unavailable to the implementer, the owner must ensure it occurs before merging the cleanup. No application validation is claimed for this documentation-only commit.

## Risks and rollback

The primary risks are an overlooked dynamic consumer, a circular initialization error, or accidentally altering an MCP wire schema while replacing shorthand properties. Module-path searches, the shared leaf dependency direction, schema assertions, and the normal test/build gates address these respectively.

Rollback is an ordinary revert restoring the exports, icon declaration, local MCP definitions, and deleted assets. No persisted data, migrations, or user-setting changes need reversal.

## Scope follow-ups

No concrete independent out-of-scope project was identified during this inspection. Do not add speculative analyzer/CI infrastructure to this cleanup or create suggestion entries merely to fill the allowed quota.
