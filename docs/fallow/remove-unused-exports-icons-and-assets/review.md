# Review: unused exports, icons and assets

## Latest review against origin/HEAD

Fetched origin and merged `origin/HEAD` (`origin/main`, `d2683aadef4936f2fadcc58efa400b38fbeeecb5`) into `fallow/remove-unused-exports-icons-and-assets`. The working tree started clean. Merge commit `3ff0baec` completed without conflicts; the automatic merge of `Icons.tsx` preserves upstream's new sharing icons and this branch's Globe removal. Re-ran unit tests after merging, then reviewed the complete branch diff against the fetched upstream and `plan.md`/`design.md`.

### What I checked

- Refreshed whole-word symbol searches across tracked files and inspected module import/export/dynamic-import consumers, including tests, E2E, scripts and workspace integrations. The reference table below remains valid after the merge: no runtime outside consumers of the thirteen narrowed helpers, `Globe` or `folderArg` were found.
- Verified that the thirteen helper-file diffs contain only removal of `export`; no bodies, signatures or callers changed. Every other icon, including upstream's additions, remains intact.
- Checked deleted image paths/basenames and all 13 root READMEs: both active banners are still referenced, with no obsolete-image consumers outside planning prose. No README, dependency/lockfile, native/iOS or package-API change is introduced relative to fetched upstream.
- Reviewed the import-free shared `args.ts`, type-only `changes.ts -> server.ts` edge, normal `tools/list` and fresh changes-first regressions. Tool order, required fields, annotations, specialized restore/ask schemas, validation, handlers and permissions are preserved. The generated launcher schema diff still changes exactly the four intended folder descriptions.
- Opened the existing review and validation evidence. No `../attachments/` directory exists. Existing dependencies were usable, so no new `pnpm install` was necessary; Chromium installation was explicitly re-run successfully.

### What I changed

1. **Strengthened regression coverage:** the normal change-schema assertions previously tested properties only if those properties existed, so accidentally omitting an expected `id` or `folder` could evade the assertions. Assertions now select expected properties by tool name. The fresh changes-first test additionally asserts explicit folder literals for all four affected tools, independently of the server's copy. No assertion was relaxed or test skipped.
2. **Corrected the follow-up artifact:** moved the existing root launcher suggestion to [`suggestions.json`](suggestions.json) in this review directory, using the requested `{ title, description, rationale }` format. Preserved the independent project and refreshed its evidence by reproducing the same failure directly from fetched upstream; did not expand this cleanup into launcher error handling.
3. **Corrected evidence hygiene:** removed trailing whitespace from two historical browser logs. `git diff --check origin/HEAD` now passes; the old review's whitespace-pass statement had not covered these added log lines.
4. Added current validation logs and this review update. No additional production-code repair was needed.

### Current validation

Environment: headless Linux, Node `v24.22.1`, pnpm `10.7.0`. The runner's elevated Linux capabilities bypass chmod-based non-writable-folder checks; using `setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all` corrects the environment without changing tests.

| Command | Current result |
| --- | --- |
| `pnpm exec playwright install chromium` | **Pass**, Chromium already available |
| `pnpm check` | **Cannot run**, exit 254: no `check` script/command exists; no artificial script added |
| Plain `pnpm test` immediately after merge | **Fail**, one `autoExport.test.ts` non-writable-folder assertion due to runner capabilities |
| Capability-dropped `pnpm test` after merge and again after review fixes | **Pass**, picker 82; app 5,573 passed, 30 existing skips; 407 app files passed, 4 skipped. [Final log](validation/workspace-current.txt) |
| `pnpm -r typecheck`, including after test changes | **Pass**, picker and app. [Log](validation/typecheck-current.txt) |
| Six focused MCP/launcher-schema Vitest files | **Pass**, 102 tests. [Log](validation/mcp-current.txt) |
| `YOGURT_NO_WHISPER=1 setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all xvfb-run -a pnpm -C app e2e` | **Build passes; browser suite fails**, completed all 426 registered tests in 35.0 minutes: **272 passed / 153 failed / 1 existing skip**, exit 1. [Complete current build/browser log](validation/browser-current.txt) |
| MCP Electron/helper E2E within that full run | **Pass**, 35.8 seconds; isolated profile, fake application data and real MCP helper |
| `pnpm -C integrations/mcp test` | **9 pass / 1 fail**; identical invalid-executable fallback failure reproduced from an isolated `git archive origin/HEAD`. [Upstream reproduction](validation/launcher-upstream.txt) |
| `git diff --check origin/HEAD` | **Pass** after log cleanup |

The current browser run is complete, unlike the historical timed-out run below, but **is not green**. Failures include Mac-specific text/permission expectations on Linux (for example “this Mac” versus “this computer”), native window appearance, widget state, and UI/shortcut/transcript timing assertions. Not every failure has been baseline-attributed; do not claim that all are pre-existing or that this branch is fully regression-free. The full log contains every failure and stack trace. No browser tests, expectations, retries, timeouts or configuration were changed. The build uses the existing CI optimization omitting whisper-server and is not real transcription validation.

## Before merging

- Obtain the existing Linux PR checks/build/helper smoke/platform-E2E results and normal macOS full-E2E / Windows installer-platform results. Reproduce and resolve the **153 current browser failures** on supported infrastructure; this unattended headless Linux run cannot establish macOS behavior or remote CI status. Do not treat the passing MCP spec as a substitute for the full suite.
- A maintainer must decide how to satisfy the requested `pnpm check` gate, since the repository defines no such script. Workspace typechecks passed, but are reported separately rather than silently substituted.
- The invalid-executable launcher failure also occurs on fetched upstream. Its repair is the independent project in `suggestions.json`; a maintainer should account for that known red gate rather than attributing it to this schema-copy change.
- Complete the plan's genuine manual smoke test on a supported computer using an isolated `YOGURT_USER_DATA` profile: launch, record/stop, inspect notes/shortcuts, connect an external MCP client, list tools and perform a permitted folder operation. No real microphone/model or manual desktop validation was possible here; all current browser evidence uses fake-mode fixtures.
- Confirm the documented compatibility assumption if any out-of-tree consumer is known: private app exports and obsolete raw image URLs are not supported APIs. Review the intentional four folder-description changes read by external models.
- **No new deployment secret, environment variable, feature switch, migration or rollout order is required.** Existing MCP opt-in and changes permissions remain unchanged. No application-data or settings rollback is needed.

## Historical implementation evidence

The sections below retain the earlier implementation evidence and older run results. The current results above supersede them where counts or run status differ.

### Outcome and decisions

Implemented the bounded private-app cleanup from `plan.md`. Commits:

- `555d0b28`: shared MCP arguments and advertised-contract regressions.
- `72fde307`: thirteen file-local helpers, unused Globe icon and obsolete images.
- `f60d5c4e`: synchronize the launcher's generated MCP schema copy.

The generated `integrations/mcp/tools.json` was an additional necessary file: the existing launcher/app equality test correctly failed after the planned folder-description change. Regenerating with `pnpm -C integrations/mcp tools` changed exactly four descriptions, not package code/API, versions, dependencies or lockfiles. No tests were removed, weakened, skipped or reconfigured. No helper implementation bodies changed.

**Only intended advertised-protocol change:** `rename_folder`, `delete_folder`, `add_to_folder` and `remove_from_folder` now describe `folder` as “Only meetings in this folder: its id or name, from list_folders”, matching the unchanged canonical reading schema. Specialized `restore_meeting` and `ask` schemas remain unchanged. Names, property types, required arrays, tool ordering, annotations, handlers and opt-in permissions are preserved.

`args.ts` remains import-free. Both consumers import the shared constants; `changes.ts` still imports server types only, avoiding eager initialization cycles. Added regressions assert serialized advertised values, complete annotations, required fields and changes-first fresh module initialization. The new regression failed on the old folder wording before implementation and passed afterward.

No relevant attachment directory/files were found during repository inspection. No screenshots are needed for this nonvisual cleanup. Existing suggestions were absent at implementation time; one concrete independent launcher follow-up was originally added at the root after reproducing its failure on the baseline, and has now been moved to this review directory as described above.

## Reference evidence

Baseline: `85385446`. Before editing, searched each symbol with `git grep -n -w SYMBOL -- app/src app/test app/e2e app/scripts` and `git grep -n -w SYMBOL` across tracked files. Also inspected module-path matches and import/re-export/mock/dynamic-access usage across application, packages, integrations, catalog and workflow files. Module consumers use other retained exports; no namespace/dynamic consumer of a narrowed symbol was identified. Planning prose is not a runtime consumer.

| File | Symbol | Local uses (excluding declaration) | Outside matches and decision |
| --- | --- | --- | --- |
| `app/src/main/capture.ts` | `startCapture` | Default starter in `hookCapture` | Plan/design only; make local |
| `app/src/main/detect.ts` | `matchEvent` | `decide` | Plan/design only; make local |
| `app/src/main/notes/enhance.ts` | `withoutCopies` | Final enhance result | Plan/design only; make local |
| `app/src/main/companion/pairing.ts` | `readHello` | `pair` | Plan/design only; make local |
| `app/src/main/engine.ts` | `deviceLost` | GPU fallback error handling | Plan/design only; make local |
| `app/src/main/updates.ts` | `feedFile` | `feedUrl` | Plan/design only; make local |
| `app/src/main/library/conversations.ts` | `titleOf` | Initial conversation rename | Plan/design only; make local |
| `app/src/main/preCallLog.ts` | `preCallError` | Log formatter | Plan/design only; make local |
| `app/src/main/callNames/parse.ts` | `redact` | Window title and node text formatting | Plan/design only; make local |
| `app/src/main/mcp/index.ts` | `mcpHelperPath` | Installation and status command | Plan/design only; make local |
| `app/src/shared/agendaCard.ts` | `agendaCardHysteresis` | `agendaCardSide` | Plan/design only; make local |
| `app/src/renderer/src/useCitationIntent.ts` | `selectionIn` | Pointer/selection guards | Plan/design only; make local |
| `app/src/renderer/src/components/Shortcuts.tsx` | `appShortcuts` | General shortcut group | iOS AppShortcuts is unrelated; make local |
| `app/src/renderer/src/components/Icons.tsx` | `Globe` | None | Keyboard Globe-key comments in E2E/native code are unrelated; delete icon only |
| `app/src/main/mcp/server.ts` | `folderArg` | None | Plan/design only; delete |
| `app/src/main/mcp/server.ts`, `changes.ts` | `idArg`, `inFolder`, duplicate `id`/`folder` schemas | Reading/changing tool definitions | Store/Swift `inFolder` fields are unrelated; share through `args.ts` |
| `docs/assets/readme-header.svg`, `docs/assets/yogurt-screenshot.webp` | Images | None | Planning references only; delete |

Rechecked references and full diff after cleanup. A baseline/current comparison stripping `export ` verified that all thirteen helper files otherwise match exactly. No forwarding exports or runtime server import were added. `git diff --check` passes.

**Retained candidates:** every other export in the touched modules. Test-consumed examples include `captureArgs`, `zoomTile`, `zoomLinuxTile`, `fewerLayers`, `agendaCardSpace` and `agendaCardSide`; public application callers and their other helpers remain exported. No extra export candidates were narrowed. Icon factory and every other icon remain intact. Active `readme-banner-app-dark.webp` and `readme-banner-app-light.webp` are still referenced by English/localized READMEs; no README content changed. No permissions, persisted settings, native/iOS source, dependencies or lockfiles changed.

Repository searches cannot prove absence of out-of-tree scripts or bookmarked raw asset URLs. These are private application exports and obsolete internal documentation assets, not supported package APIs. An owner aware of an external consumer should resolve it before merge. No runtime performance or bundle-size improvement is claimed.

## Validation

Environment: headless Linux `6.12.118-fly`, Node `v24.22.1`, pnpm `10.7.0`, UID 1001 with ambient Linux capabilities. Installed dependencies using `pnpm install --frozen-lockfile` and Chromium using `pnpm exec playwright install chromium`. Installation warned about ignored `electron-winstaller` build scripts and CPU fallback for node-llama-cpp. Installed missing system CMake/PulseAudio development dependencies and Electron GTK/NSS/XSS/ALSA runtime libraries. Runtime apt installation hit the command timeout during package configuration, but subsequent `ldd` found no missing Electron libraries and Electron launched successfully.

| Command/check | Result |
| --- | --- |
| `pnpm check` | **Unavailable:** exit 254, `Command "check" not found`; root/workspaces define no check script. Did not invent a script to manufacture a pass. |
| `pnpm -r typecheck` | **Pass**, picker and app, including final rerun |
| Five focused MCP Vitest files listed in the plan | **Pass**, 101 tests |
| Final `noPlanDocs`, MCP reading/changing and launcher equality Vitest rerun | **Pass**, 69 tests; generated artifact comparison confirms exactly four folder-description differences |
| Thirteen focused helper Vitest files listed in the plan | **Pass**, 362 tests, 1 existing skip |
| `pnpm -C integrations/mcp tools` | **Pass**, existing equality regression, only four generated descriptions changed |
| Initial `pnpm test` | Failed on generated MCP copy and auto-export nonwritable-folder test; copy corrected as above |
| `setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all pnpm test` | **Pass:** picker 82 tests; app 5,478 tests, 30 existing skips (403 passed files, 4 skipped). See [workspace log](validation/workspace-tests.txt). |
| Initial `pnpm -C app build` and full/focused `e2e` scripts | Blocked before tests by missing CMake; resolved by system dependency installation |
| `YOGURT_NO_WHISPER=1 pnpm -C app build` | **Pass**, native helpers and Electron bundles; existing CI optimization omits whisper-server, not full transcription validation. Chunk-size/plugin timing warnings remain. |
| Focused MCP browser test after installing runtime libraries | **Pass:** `setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all xvfb-run -a pnpm -C app exec playwright test e2e/mcp.spec.ts`, 1 test (57.5 seconds) |
| Full browser suite | **Not green:** details below; no tests or expectations changed |
| Separate launcher Node suite | **9 pass, 1 fail**, identical failure reproduced from `85385446` using `git archive` into an isolated temporary directory; see [baseline log](validation/launcher-baseline.txt) |

The runner is not root, but has `CAP_DAC_OVERRIDE`, which bypasses the auto-export test's `chmod(0555)` protection. Removing **all** inherited/ambient/bounding capabilities lets the unchanged test pass (52/52 focused auto-export tests) and the entire workspace pass. Dropping just that capability using `capsh` did not suffice in this runner. This is an environment correction, not an assertion change. Workspace tests retain a `MaxListenersExceededWarning` on `ServerResponse`.

### Browser results and unresolved gates

The first full script, `YOGURT_NO_WHISPER=1 xvfb-run -a pnpm -C app e2e`, built successfully but all 425 runnable tests failed to launch Electron; 1 existing skip. A focused `DEBUG=pw:browser` run identified missing `libgtk-3.so.0`. Runtime installation resolved launch failure; the MCP spec then passed.

Ran the complete suite again with the prepared build and normal test configuration:

```sh
setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
  xvfb-run -a pnpm -C app exec playwright test
```

This hit the 1,800-second command limit, after **257 pass / 141 fail / 1 skipped** result lines, with in-flight and remaining tests interrupted. Full output: [browser-full.txt](validation/browser-full.txt). No completed full-suite pass is claimed.

To exercise the unfinished tests without another unchanged 30-minute run, ran entire `e2e/transcript.spec.ts`, `e2e/widget.spec.ts`, `e2e/windowChrome.spec.ts` (**30 pass / 9 fail**) and the two unfinished Trash tests at lines 211 and 257 (**1 pass / 1 fail**). Output: [browser-remaining.txt](validation/browser-remaining.txt), [browser-trash.txt](validation/browser-trash.txt). Compared unique test identities against `playwright test --list`: **all 426 registered tests have observed results** across these runs; latest observed outcomes are **276 pass / 149 fail / 1 existing skip**. This aggregate includes overlapping reruns and is not a completed single full run or a green suite.

Representative unresolved failures:

- Linux wording differs from Mac-specific expectations: Empty Trash expects “this Mac”, receives “this computer”; widget hint expects System Settings wording, receives generic computer wording.
- Native window background expects `#000000`, receives `#F3F3F3` on Linux.
- Widget-close polling remains false after Stop/Pause/crash; widget mute confirmation hits the test timeout.
- Transcript playback/performance and other UI/shortcut/calendar expectations fail in this headless Linux full run. All individual observed failures are retained in the linked logs. Attribution to pre-existing behavior is **not proven for every browser failure**; no broad regression-free claim is made.

The separate pre-existing launcher failure is `a helper that can't be started leaves a working server that says so`, at `integrations/mcp/tests/launcher.test.mjs:168`: invalid executable content is interpreted by a shell (`not: not found`), no replies arrive, and the assertion reads `undefined.result`. Reproduced on the unchanged baseline, with and without capabilities. This cleanup changes only its generated tool descriptions; executable fallback is deferred as an independent suggestion.

**Before merge:** owner must obtain existing Linux PR checks/build/helper smoke/platform E2E and normal macOS full-E2E / Windows installer-platform CI results. This runner cannot establish those remote results or macOS behavior. Resolve/reproduce browser failures on the supported platform; the full-suite timeout and absent `pnpm check` gate remain explicit limitations. No new CI jobs or test exemptions are proposed.

## Manual testing

No genuine manual recording/model smoke test was performed: this is a headless Linux environment without a validated microphone/call, macOS permissions/native desktop, or real meeting/model configuration. Did not alter real profiles, meetings or permissions.

The passing existing MCP Electron spec used isolated temporary user data, **fake application data**, and the real built MCP helper to exercise opt-in/client behavior. It is automated simulated smoke evidence, not real audio or model inference. Other browser tests likewise use existing fake-mode fixtures. Owner still needs the plan's isolated-profile manual launch, short record/stop, notes/shortcuts inspection, external MCP client tool listing and permitted folder operation on a supported computer, recording OS/actions/outcomes before merge.

## Rollback

Ordinary reverts of the implementation commits restore exports, icon, assets and original schema descriptions/copy. No migration, persisted-data rollback, feature flag or rollout ordering is required.
