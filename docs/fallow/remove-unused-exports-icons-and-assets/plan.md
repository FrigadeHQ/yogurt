# Implementation plan: remove unused exports, icons and assets

## Objective and boundaries

Implement [design.md](design.md) as one conservative cleanup PR. Remove only proven-unused definitions/assets, narrow private application exports without changing helper bodies, and share the MCP meeting/folder schemas through the existing import-free `args.ts` module.

This plan is documentation only; none of the application changes or application validation below has been performed. Planning inspection used branch `fallow/remove-unused-exports-icons-and-assets` at `260f447e` (application baseline `f4c54221`). No `../attachments/` directory or existing `suggestions.json` was present. No concrete independent follow-up project was identified, so no speculative suggestions file is needed.

Do not change package APIs, dependencies/lockfiles, permission handling, native/iOS code, active README banners, or unrelated assets. Do not introduce a dead-code analyzer, new CI workflow, schema abstraction, or new MCP module. Interpret “etc.” as a bounded review of exports in the touched modules only; uncertain consumers mean retaining the export, not rewriting consumers.

## Decisions and compatibility assumptions

- These exports belong to the private `@yogurt/app` application, not supported workspace-package APIs. Tests and scripts still count as consumers.
- Use the existing canonical `inFolder` wording unchanged: **“Only meetings in this folder: its id or name, from list_folders”**. The four change-tool folder properties currently say “The folder…”. Updating those descriptions is the sole intended MCP protocol difference.
- Preserve specialized schemas, especially `restore_meeting`'s **“The meeting id, from list_trash”** and `ask`'s distinct folder description. Keep all names, types, required arrays, annotations, order, validation and handlers unchanged.
- Shared schema objects remain static, unmutated objects. Do not add freezing or builders.
- Repository checks cannot discover external scripts or bookmarked raw image URLs. Treat obsolete documentation assets as internal, unsupported assets; record this limitation in the PR. Retain any candidate if a known external consumer is discovered.
- No new environment variables, secrets, flags, migrations, rollout sequencing, or screenshots are required. Existing MCP opt-in and changes permission settings remain unchanged.

## Step 1 — Refresh and record reference evidence

**Files:** all candidate modules below; `app/src/main/mcp/{server,changes,args}.ts`; `app/src/renderer/src/components/Icons.tsx`; `docs/assets/`; root `README*.md`.

1. Record the implementation baseline commit and clean/dirty working-tree state. Follow `docs/building.md` for Node 24, pnpm 10.7.0 and platform prerequisites. Install with `pnpm install --frozen-lockfile` when needed; do not change the lockfile.
2. Before editing each candidate, search its whole-word name across application source, tests, E2E and scripts, then all tracked files. For example:

   ```sh
   git grep -n -w startCapture -- app/src app/test app/e2e app/scripts
   git grep -n -w startCapture
   ```

3. Search the defining module's path and import specifiers as well, including relative forms. Inspect aliased/named imports, namespace imports and property/index access, re-export barrels, dynamic imports, and generated/string entrypoints. Include `packages/`, `integrations/`, `catalog/`, `.github/` and remaining tracked files. Name searches alone are insufficient. `app/tsconfig.json` excludes `app/scripts/`, so typechecking cannot replace these checks.
4. Record a compact evidence table in the implementation PR: symbol/file, search commands and baseline, local uses, outside matches and their classification, and action. Design/plan prose is not a runtime consumer; unrelated matches such as the keyboard Globe-key comment and the store's `inFolder` field are not schema/icon consumers.
5. Search both full paths and basenames of the obsolete images throughout tracked files. Check every translated README still references the two active banners. Planning inspection found no obsolete-image references outside design prose and confirmed all 13 root READMEs use the active banners; refresh this evidence before deletion.
6. Review other exports only within touched modules. Add any extra verified candidates explicitly to the evidence table, or retain them if uncertain. Do not chase unrelated cleanup.

**Exit condition:** every proposed removal/narrowing has fresh no-outside-consumer evidence, or is explicitly retained with a reason. Planning inspection confirmed the named helper references are local in the searched application/workspace areas, but implementation still needs the module-level checks.

## Step 2 — Establish MCP schema regression coverage

**Tests:** extend `app/test/mcp.test.ts` and `app/test/mcpChanges.test.ts`; reuse `app/test/mcpRig.ts` without exposing private helpers or creating a new harness.

1. Use `setup()` (which calls `createMcp`) and `handle({ jsonrpc: '2.0', id, method: 'tools/list' })` to inspect the actually advertised schemas. Retain existing tool-order and destructive/read-only annotation assertions.
2. Compare serialized schema values with explicit expected literals, not schema-object identity and not only constants imported from production. Cover:
   - Canonical meeting-ID properties in reading tools (`get_meeting`, `get_transcript`, `export_meeting`, `get_audio`) and every change tool currently using the local `id` schema.
   - Canonical reading folder properties in `list_meetings` and `search`.
   - Canonical folder properties of `rename_folder`, `delete_folder`, `add_to_folder` and `remove_from_folder` (all four changing tools that currently use the local folder schema).
   - `restore_meeting`'s specialized ID and `ask`'s distinct folder schema remain unchanged.
   - Required-field lists, absence of `required` on optional-ID recording controls, and complete affected-tool annotations remain unchanged.
3. Add a focused direct-entrypoint regression in the existing MCP test files: reset Vitest's module registry with `vi.resetModules()`, dynamically import `../src/main/mcp/changes` first, and then dynamically import `../src/main/mcp/server`. Assert `changeTools` and the resulting tool schemas are initialized and complete. Use this separately from the normal rig-based `createMcp` test; a static import or a warm registry would conceal an entrypoint-dependent cycle.
4. Run the new tests on the baseline: existing-schema assertions and direct imports should pass. Canonical change-folder expectations may fail only on the known wording difference until Step 3; document that expected red result and immediately complete the refactor. Do not leave a failing intermediate commit.

**Exit condition after Step 3:** normal server initialization and fresh changes-first imports both pass, with explicit schema expectations protecting the intended protocol contract.

## Step 3 — Share MCP arguments as one vertical slice

**Files:** `app/src/main/mcp/args.ts`, `server.ts`, `changes.ts`.

1. Move `idArg` and `inFolder` from `server.ts` to `args.ts` with unchanged object contents, exporting both from the leaf module. Keep `args.ts` free of imports.
2. Delete unused `folderArg` completely after the reference check. Remove the old schema declarations from `server.ts` and import the shared constants alongside its current `./args` helpers. Do not leave forwarding exports.
3. Delete duplicate `id` and `folder` schema definitions from `changes.ts`; import `idArg` and `inFolder` from `./args`. Replace shorthand properties with explicit wire-name mappings (`id: idArg`, `folder: inFolder`) at every existing use. Do not replace the specialized restore ID or any unrelated schema.
4. Keep `Ctx`, `SaveOutcome` and `Tool` imports from `server.ts` type-only. The runtime graph must be `server -> changes -> args` and `server -> args`, with no new `changes -> server` runtime edge. Leave `importMeeting.ts` untouched.
5. Inspect the full advertised-schema diff: only the four change tools' folder descriptions may differ. Check all affected required arrays and annotations against their pre-edit values.
6. Immediately run:

   ```sh
   pnpm -C app typecheck
   pnpm -C app test test/mcp.test.ts test/mcpChanges.test.ts test/mcpRead.test.ts test/mcpImport.test.ts test/mcpPaths.test.ts
   ```

**Exit condition:** shared definitions have one home, there is no eager initialization cycle, and focused MCP tests/typecheck pass before expanding the edit set.

## Step 4 — Apply mechanical export and deletion cleanup

Remove only the `export` modifier for the following freshly verified candidates; retain each declaration, signature, body and local call site:

| File | Symbol |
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
| `app/src/shared/agendaCard.ts` | `agendaCardHysteresis` (constant) |
| `app/src/renderer/src/useCitationIntent.ts` | `selectionIn` |
| `app/src/renderer/src/components/Shortcuts.tsx` | `appShortcuts` |

Then:

1. Remove the complete `Globe` icon declaration and SVG node array from `app/src/renderer/src/components/Icons.tsx`. Leave the factory and every other icon unchanged. Preserve the unrelated Globe-key E2E comment.
2. Delete only `docs/assets/readme-header.svg` and `docs/assets/yogurt-screenshot.webp`. Keep `readme-banner-app-dark.webp`, `readme-banner-app-light.webp` and all README contents unchanged.
3. Re-run application typecheck and affected behavior tests through existing exported callers; do not add assertions about source-level export syntax or re-export helpers for testing:

   ```sh
   pnpm -C app typecheck
   pnpm -C app test test/capture.test.ts test/detect.test.ts test/enhance.test.ts test/companionPairing.test.ts test/engineHandler.test.ts test/engineOutOfMemory.test.ts test/updates.test.ts test/libraryChat.test.ts test/preCallLog.test.ts test/callParse.test.ts test/agendaCard.test.ts test/citationInteraction.test.ts test/iconDots.test.ts
   ```

**Exit condition:** helper bodies are untouched, test-consumed exports are preserved, only the named unused icon/assets are deleted, and focused checks pass.

## Step 5 — Final validation and implementation handoff

1. Re-run reference checks and review `git diff --check`, `git diff --stat` and the full diff. Verify no accidental helper-body changes, forwarding exports, extra asset deletions, dependency changes or runtime imports from `changes.ts` to `server.ts`.
2. Run the final implementation gates once the full change is coherent:

   ```sh
   pnpm -r typecheck
   pnpm -r test
   pnpm -C app build
   pnpm -C app e2e e2e/mcp.spec.ts
   ```

   Both build and E2E scripts invoke native helper builds. Use the documented platform prerequisites; do not silently bypass a failing native build. The existing MCP E2E spec launches fake-mode Electron and the real helper: report it as simulated application data, not real recording/model evidence. Run on a supported environment (macOS is the documented full-E2E environment); headless Linux requires appropriate display/sandbox setup and is not proof of macOS behavior.
3. Require the existing Linux PR CI checks/build/helper smoke/platform E2E results. Main's existing macOS full E2E and Windows installer/platform gates remain required in their normal workflow; do not invent new platform jobs for this cleanup. If using the existing CI build's `YOGURT_NO_WHISPER=1`, label that optimization and do not claim full transcription validation.
4. Perform manual testing with an isolated profile (`YOGURT_USER_DATA`): launch the real application, record and stop a short meeting, inspect notes and shortcuts, connect an MCP client, list tools, and exercise a permitted folder operation. Confirm existing disabled/changes-disabled behavior remains protected by automated tests. Do not alter a real user's meetings or permissions for testing.
5. Under **Manual testing** in the implementation PR, record computer/OS, exact actions, outcomes and whether any run used fake mode. No screenshots are needed because no UI change is intended. If native, graphical, client or platform access is unavailable, report exact blockers and the still-required validation for the owner before merge; never fabricate a pass.
6. Include the reference-evidence table, retained/extra candidate list, intentional folder-description change, commands/results and compatibility limitations. Ship the cleanup and its regression tests together in one PR.

### Acceptance checklist

- Every changed export has documented reference evidence; local helper implementations and outside/test consumers remain intact.
- `Globe`, `folderArg` and the two obsolete image files are removed; all other icons and active banners remain.
- `idArg` and `inFolder` have one definition in `args.ts`; both consumers import them without a runtime cycle.
- Advertised schema values change only for the four change tools' folder descriptions; specialized schemas, names, order, required fields, annotations, permissions and handlers are preserved.
- Focused and full gates pass; manual/native/platform evidence is accurately reported, with unavailable required checks completed by the owner before merge.

## Planning-only validation and rollback

For this documentation commit, validate referenced paths, command/script names, Markdown structure, the requested path against `app/test/noPlanDocs.test.ts`'s existing patterns, and `git diff --check`. Do not modify that test: `docs/fallow/remove-unused-exports-icons-and-assets/plan.md` does not match its forbidden-path patterns. Docs-only changes are ignored by the current CI triggers; application tests/builds are reserved for implementation and are not claimed here.

Implementation rollback is one ordinary revert restoring exports, the icon, local MCP declarations and deleted assets. No persisted-data or settings rollback is needed.
