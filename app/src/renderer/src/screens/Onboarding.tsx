import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Check, ChevronLeft, ExternalLink, LoaderCircle } from '../components/Icons'
import type { Access, OnboardingPlan, OnboardingStep, PermissionKind, SetupState } from '../../../shared/types'
import { isEssential, pageBefore, pagesOf, stillNeeded, viaSystemSettings, type OnboardingPage } from '../../../shared/onboarding'
import { DEFAULT_SHORTCUT, type DictationSettings } from '../../../shared/dictation'
import type { GranolaMethod } from '../../../shared/granola'
import { GranolaMethodPicker, quotaMessage, useGranolaImport } from '../components/GranolaImport'
import { Wordmark } from '../components/Logo'
import { DictationArt, GranolaArt, ReadyArt, RecordArt, ScreenArt, WelcomeArt } from '../components/OnboardingArt'
import { SettingsGuide } from '../components/SettingsGuide'
import { CalendarLinkForm } from '../components/CalendarLinkForm'
import { ShortcutSetting } from '../components/ShortcutSetting'
import { SetupStatus, transcriptionPhase, transcriptionPercent } from '../components/SetupStatus'
import { finishSetupReason, permissionCopy, screenCopy } from '../permissionCopy'
import { usePermissionFlow } from '../permissionFlow'
import { onMac, osWords } from '../keys'
import { t } from '../../../shared/i18n'

/** What changes: a page going forward or back (the words and the picture), or only the picture */
type Change = (update: () => void, kind?: 'next' | 'back' | 'art') => void

/**
 * The old view fades into the new one where the browser can do that (a view transition, styled in setup.css from the
 * kind set on the root element); otherwise the change is immediate. The frame around the page never takes part.
 */
function useChange(): Change {
  const running = useRef<ViewTransition | null>(null)
  useEffect(() => () => running.current?.skipTransition(), [])
  return useCallback((update, kind = 'next') => {
    running.current?.skipTransition()
    if (!document.startViewTransition) { update(); return }
    const root = document.documentElement
    root.dataset.obChange = kind
    const transition = running.current = document.startViewTransition(() => flushSync(update))
    const settle = () => { if (running.current === transition) { running.current = null; delete root.dataset.obChange } }
    void transition.ready.catch(() => {})
    void transition.finished.then(settle, settle)
  }, [])
}

/**
 * First run, one page per idea: welcome, every permission still open on one page, optional meeting import,
 * dictation and a last page with the download, Open at login and what happens next. Nothing has to be
 * answered ("Not now", "Set up later"); home's Finish setup and Settings have it all again. The models download the whole time.
 * A later launch that still waits for a model has no pages: only the download shows.
 */
export function Onboarding({ state, plan, onDone }: { state: SetupState; plan: OnboardingPlan; onDone(): void }) {
  const pages = useMemo(() => pagesOf(plan), [plan])
  const [page, setPage] = useState<OnboardingPage | undefined>(pages[0])
  const [dictation, setDictation] = useState<DictationSettings>()
  const change = useChange()
  const root = useRef<HTMLElement>(null)
  // what the permissions page has learned so far, so coming Back to it shows the rows as they are now
  const answered = useRef<Answered>({ access: {} })
  useEffect(() => { if (pages.includes('dictation')) void window.yogurt.dictation.settings().then(setDictation, () => {}) }, [pages])
  // Enter answers the page: its main button, unless the keyboard is on a control of its own
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const at = document.activeElement
      if (at && at !== document.body && !at.matches('.ob-title')) return
      root.current?.querySelector<HTMLButtonElement>('[data-primary]:not(:disabled)')?.click()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const at = page ? pages.indexOf(page) : -1
  const show = (to: OnboardingPage | undefined, kind: 'next' | 'back') => { if (to) change(() => setPage(to), kind) }
  const next = () => {
    if (page === 'welcome') void window.yogurt.onboarding.introSeen()
    show(pages[at + 1], 'next')
  }
  const before = page && pageBefore(pages, page)
  const back = before ? () => show(before, 'back') : undefined
  const finish = (openAtLogin: boolean) => { void window.yogurt.onboarding.done({ openAtLogin }).finally(onDone) }
  return (
    <div data-testid="onboarding" data-phase={state.phase} data-stage={page ?? 'progress'} className="setup-screen">
      <section ref={root} data-step={page ?? 'ready'} className="ob">
        <div className="ob-brand"><Wordmark height={22} /></div>
        {page === 'welcome' ? <Welcome key={page} onNext={next} />
          : page === 'permissions' ? <Permissions key={page} steps={plan.steps} answered={answered.current} back={back} change={change} onNext={next} />
            : page === 'import' ? <Import key={page} back={back} onNext={() => { void window.yogurt.granola.dismiss().finally(next) }} />
              : page === 'dictation' ? <Dictation key={page} s={dictation} onChange={setDictation} back={back} onNext={next} />
                : <Ready key="ready" state={state} back={back} finish={page ? finish : undefined} />}
        <div className="ob-foot">
          {page && <Steps n={at} total={pages.length} />}
          {page !== 'ready' && page && <SetupStatus state={state} />}
        </div>
      </section>
    </div>
  )
}

/**
 * One page inside the frame: the words (headline, sentence, what the page asks, its buttons) and the picture on the
 * stage beside them. The frame (wordmark, steps, status) belongs to Onboarding and stays as it is from page to page.
 * The headline takes the keyboard focus when the page arrives, so a screen reader reads the new page.
 * Back starts the row. The page's primary action ends it, beside any alternative.
 */
function Page({ testId, title, chooser, text, textTestId = 'step-reason', brand, children, back, actions, note, art, artLabel }: {
  testId: string; title: string; chooser?: ReactNode; text?: string; textTestId?: string; brand?: boolean; children?: ReactNode
  back?: () => void; actions: ReactNode; note?: ReactNode; art: ReactNode; artLabel?: string
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  return (
    <>
      <div data-testid={testId} className="ob-main">
        <div className="ob-copy">
          {brand && <div className="ob-brand ob-intro-brand"><Wordmark height={22} /></div>}
          <h1 ref={heading} tabIndex={-1} data-testid="step-title" className="ob-title"><span>{title}</span></h1>
          {chooser}
          {text !== undefined && <p id="step-reason" data-testid={textTestId} className="ob-text">{text}</p>}
          {children}
          <div className="ob-actions">{back && <BackButton onClick={back} />}{actions}</div>
          <div className="ob-note-slot">{note}</div>
        </div>
      </div>
      <div className="ob-stage" role={artLabel ? 'region' : undefined} aria-label={artLabel} aria-hidden={artLabel ? undefined : true}>
        <div className="ob-stage-art">{art}</div>
      </div>
    </>
  )
}

/** Back to the page before: at the start of the row on every page, across from the page's own button */
function BackButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" data-testid="step-back" onClick={onClick} className="workspace-button ob-back no-drag">
      <ChevronLeft size={14} aria-hidden="true" className="rtl:-scale-x-100" />{t('Back')}
    </button>
  )
}

/** A quiet bar of segments, one per page: the ones done and this one filled, the rest waiting */
function Steps({ n, total }: { n: number; total: number }) {
  return (
    <div className="ob-steps" role="img" aria-label={t('Step {n} of {total}', { n: n + 1, total })}>
      {Array.from({ length: total }, (_, k) => <span key={k} data-done={k <= n} />)}
    </div>
  )
}

/** What Yogurt is, in the website's words */
function Welcome({ onNext }: { onNext(): void }) {
  const c = screenCopy('welcome')
  return <Page testId="intro-page" brand title={c.title} text={c.text} art={<WelcomeArt />}
    actions={<button data-testid="intro-next" data-primary onClick={onNext} className="ob-button primary no-drag">{t('Get started')}</button>} />
}

type RowState = 'open' | 'denied' | 'asking' | 'away' | 'failed' | 'done'
/** what each row last was: its access, and the calendar that was connected (Windows and Linux) */
type Answered = { access: Partial<Record<PermissionKind, Access>>; calendar?: string }
type Report = (kind: PermissionKind, state: RowState, words?: string) => void
/** allowed, or asked for and not refused (notifications): the row is done either way */
const isOn = (access?: Access) => access === 'granted' || access === 'asked'
/** Windows and Linux: the calendar is a pasted calendar address, not a permission */
const linksCalendar = (kind: PermissionKind) => kind === 'calendar' && window.yogurt.capabilities.calendarLink
/** A row is called what the Mac calls it in System Settings, so the name matches where it is turned on */
const rowTitle = (kind: PermissionKind) => (onMac() ? permissionCopy(kind).pane : permissionCopy(kind).name)

/**
 * Every permission still open, each on its own row with its own Allow, answered in any order. On a Mac the rows are in
 * two groups: Required (the two that recording needs, which hold Continue until both are on) and Optional (the rest,
 * which never hold it). "Set up later" goes on anyway: home's Finish setup has whatever is left. One picture stays
 * beside the rows: the two sounds a recording is made of, each coming alive as its row turns on. While System Settings
 * is open for a row, the guide for that row takes the picture's place. Windows and Linux ask for less (often only the
 * calendar address), so there is one group and nothing holds the page: "Not now" until every row is on.
 */
function Permissions({ steps, answered, back, change, onNext }: { steps: OnboardingStep[]; answered: Answered; back?: () => void; change: Change; onNext(): void }) {
  // what was turned on before going Back is on from the first look, so Continue is not shut for a moment
  const [states, setStates] = useState<Partial<Record<PermissionKind, RowState>>>(() => Object.fromEntries(steps.filter((s) => isOn(answered.access[s.kind])).map((s) => [s.kind, 'done'])))
  const [guide, setGuide] = useState<PermissionKind>()
  const [said, setSaid] = useState('')
  const known = useRef<Partial<Record<PermissionKind, RowState>>>({})
  const main = useRef<HTMLDivElement>(null)
  const report = useCallback<Report>((kind, state, words) => {
    const was = known.current[kind]
    known.current[kind] = state
    setStates((s) => (s[kind] === state ? s : { ...s, [kind]: state }))
    if (state === 'away') setGuide(kind)
    // said aloud only when a row changes under the person, not as the page arrives
    if (was && was !== state && words) setSaid(words)
  }, [])
  const on = steps.filter((s) => states[s.kind] === 'done').map((s) => s.kind)
  const gated = onMac()
  const need = gated ? stillNeeded(steps, on) : []
  const away = guide && states[guide] === 'away' ? guide : steps.find((s) => states[s.kind] === 'away')?.kind
  useEffect(() => {
    if (!onMac() || away !== 'accessibility') return
    window.yogurt.permissions.accessibilityPanel(true)
    return () => window.yogurt.permissions.accessibilityPanel(false)
  }, [away])
  const reopen = (kind: PermissionKind) => {
    void window.yogurt.permissions.open(kind)
    if (onMac() && kind === 'accessibility' && away === kind) window.yogurt.permissions.accessibilityPanel(true)
  }
  const [shown, setShown] = useState(away)
  useEffect(() => { if (away !== shown) change(() => setShown(away), 'art') }, [away, shown, change])
  // a row that turned on took its button with it: the keyboard moves to the next Allow, or to the page's own button
  const arrived = useRef(false)
  useEffect(() => {
    if (arrived.current && document.activeElement === document.body) main.current?.closest('.ob-main')?.querySelector<HTMLElement>('.ob-rows button:not(:disabled),.ob-actions button:not(:disabled):not(.ob-back)')?.focus({ preventScroll: true })
    arrived.current = true
  }, [on.length])
  // Windows and Linux usually have only the calendar address to ask for: the page is named and pictured for it
  const calendarOnly = steps.length === 1 && linksCalendar(steps[0].kind)
  const groups = (gated
    ? [{ id: 'required', label: t('Required'), rows: steps.filter((s) => isEssential(s.kind)) }, { id: 'optional', label: t('Optional'), rows: steps.filter((s) => !isEssential(s.kind)) }]
    : [{ id: 'all', label: undefined, rows: steps }]).filter((g) => g.rows.length > 0)
  // a sound that is not asked for here was allowed before
  const heard = (['mic', 'systemAudio'] as const).filter((kind) => on.includes(kind) || !steps.some((s) => s.kind === kind))
  return (
    <Page testId="onboarding-permissions" back={back} title={calendarOnly ? t('Connect your calendar') : t('Permissions')}
      art={shown
        ? <SettingsGuide kind={shown} canRelaunch waiting={t('Access is checked automatically.')} onOpenAgain={() => reopen(shown)} />
        : calendarOnly ? <ScreenArt kind="calendar" /> : <RecordArt active={heard} />}
      artLabel={shown ? t('Turn on Yogurt in System Settings') : undefined}
      actions={gated || on.length === steps.length
        ? <>
          {need.length > 0 && <button data-testid="step-later" onClick={onNext} className="workspace-button no-drag">{t('Set up later')}</button>}
          <button data-testid="step-continue" data-primary disabled={need.length > 0} onClick={onNext} className="ob-button primary no-drag">{t('Continue')}</button>
        </>
        : <button data-testid="step-later" onClick={onNext} className="workspace-button no-drag">{t('Not now')}</button>}
    >
      <div ref={main} data-testid="permission-rows" className="ob-groups">
        {groups.map((group) => (
          <section key={group.id} data-testid="permission-group" aria-labelledby={group.label ? `permissions-${group.id}` : undefined} className="ob-group">
            {group.label && <h2 id={`permissions-${group.id}`} className="ob-group-label">{group.label}</h2>}
            <ul className="ob-rows settings-group">
              {group.rows.map((step) => linksCalendar(step.kind)
                ? <CalendarLinkRow key={step.kind} answered={answered} report={report} />
                : <PermissionRow key={step.kind} step={step} answered={answered} group={group.label ? `permissions-${group.id}` : undefined} report={report} />)}
            </ul>
          </section>
        ))}
      </div>
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
    </Page>
  )
}

/** group: the id of the heading the row is under (Required, Optional), read after the button's name */
function PermissionRow({ step, answered, group, report }: { step: OnboardingStep; answered: Answered; group?: string; report: Report }) {
  const { kind } = step
  const flow = usePermissionFlow(kind, answered.access[kind] ?? step.status)
  const on = isOn(flow.status)
  const state: RowState = on ? 'done' : flow.phase === 'asking' ? 'asking' : flow.phase === 'away' ? 'away' : flow.phase === 'failed' ? 'failed' : flow.status === 'denied' ? 'denied' : 'open'
  const title = rowTitle(kind)
  const detail = state === 'denied' ? osWords({ mac: t('Turned off before. Turn it on in System Settings.'), other: t('Turned off before. Turn it on in Settings.') })
    : state === 'failed' ? t("Couldn't check access.") : finishSetupReason(kind)
  const words = state === 'done' ? t('{name} is on. You can change this any time in Settings.', { name: title })
    : state === 'away' ? t('System Settings is open at {pane}.', { pane: permissionCopy(kind).pane })
      : state === 'denied' || state === 'failed' ? `${title}. ${detail}` : undefined
  if (flow.status) answered.access[kind] = flow.status
  // turned on in System Settings: nothing left to wait for
  useEffect(() => { if (on && flow.phase !== 'idle') flow.stop() }, [on, flow.phase, flow.stop])
  useEffect(() => { report(kind, state, words) }, [kind, state, words, report])
  if (onMac() && kind === 'accessibility' && state === 'away') {
    return <li data-testid="permission-row" data-kind={kind} data-state={state} className="ob-row">
      <span id={`permission-title-${kind}`} className="sr-only">{title}</span>
      <span data-testid="permission-waiting" className="ob-settings-slot">{t('Finish in System Settings')}</span>
    </li>
  }
  return (
    <li data-testid="permission-row" data-kind={kind} data-state={state} className="finish-setup-item ob-row">
      <div className="finish-setup-copy">
        <p id={`permission-title-${kind}`}>{title}</p>
        <p id={`permission-detail-${kind}`} data-testid="permission-detail" className="finish-setup-detail">{detail}</p>
      </div>
      {state === 'done' ? <span data-testid="permission-on" className="ob-row-state"><Check size={14} aria-hidden="true" />{t('On')}</span>
        : state === 'away' ? <span data-testid="permission-waiting" className="ob-row-state"><LoaderCircle size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />{t('Waiting')}</span>
          : <button id={`permission-allow-${kind}`} data-testid="permission-allow" disabled={state === 'asking'}
            aria-labelledby={`permission-allow-${kind} permission-title-${kind}`} aria-describedby={`${group ? `${group} ` : ''}permission-detail-${kind}`}
            onClick={() => void flow.allow()} className="workspace-button no-drag">
            {state === 'asking' && <LoaderCircle size={13} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
            {t('Allow')}
            {state !== 'asking' && viaSystemSettings(kind, flow.status ?? 'unknown') && <ExternalLink size={12} aria-hidden="true" className="rtl:-scale-x-100" />}
          </button>}
    </li>
  )
}

/** The calendar row on Windows and Linux: the very form Settings shows (CalendarLinkForm), until a calendar is connected */
function CalendarLinkRow({ answered, report }: { answered: Answered; report: Report }) {
  const [name, setName] = useState(answered.calendar)
  const words = name ? t('{name} is connected. You can change this any time in Settings.', { name }) : undefined
  answered.calendar = name
  useEffect(() => { report('calendar', name ? 'done' : 'open', words) }, [name, words, report])
  return (
    <li data-testid="permission-row" data-kind="calendar" data-state={name ? 'done' : 'open'} className="finish-setup-item ob-row">
      <div className="finish-setup-copy"><p>{permissionCopy('calendar').name}</p>
        <p data-testid="permission-detail" className="finish-setup-detail">{name ?? finishSetupReason('calendar')}</p>
      </div>
      {name ? <span data-testid="permission-on" className="ob-row-state"><Check size={14} aria-hidden="true" />{t('Connected')}</span>
        : <CalendarLinkForm onConnected={setName} />}
    </li>
  )
}

/**
 * Dictation, asked once: the shortcut (Settings' own picker) with the demo beside it, then Turn on or Not now. Either
 * answer also puts away the sidebar's dictation card for good. Nothing is tried here: the speech model may still be
 * downloading.
 */
function Dictation({ s, onChange, back, onNext }: { s?: DictationSettings; onChange(s: DictationSettings): void; back?: () => void; onNext(): void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const act = async (run: () => Promise<DictationSettings | void>) => {
    if (busy) return
    setBusy(true); setFailed(false)
    try {
      const next = await run()
      if (next) onChange(next)
      // Stay if another app holds the shortcut. Otherwise keep the buttons pending until the next page takes over.
      if (!next?.taken) { onNext(); return }
    } catch { setFailed(true) }
    setBusy(false)
  }
  const changeShortcut = useCallback((shortcut: string) => window.yogurt.dictation.set({ shortcut }).then((next) => { onChange(next); return next }), [onChange])
  const refresh = useCallback(() => { void window.yogurt.dictation.settings().then(onChange, () => {}) }, [onChange])
  const shortcut = s?.shortcut ?? DEFAULT_SHORTCUT
  return (
    <Page testId="onboarding-dictation" title={t('Type with your voice')} back={back}
      text={t('Works wherever you can type. Speech is processed on this computer.')}
      art={<DictationArt shortcut={shortcut} />}
      actions={s?.on && !busy ? <>
        <button data-testid="dictation-continue" data-primary onClick={onNext} className="ob-button primary no-drag">{t('Continue')}</button>
        <span data-testid="dictation-on" className="ob-row-state"><Check size={14} aria-hidden="true" />{t('On')}</span>
      </> : <>
        <button data-testid="dictation-later" disabled={busy} onClick={() => void act(() => window.yogurt.dictation.dismiss())} className="workspace-button no-drag">{t('Not now')}</button>
        <button data-testid="dictation-turn-on" data-primary disabled={!s || busy} onClick={() => void act(() => window.yogurt.dictation.set({ on: true }))} className="ob-button primary no-drag">{t('Turn on')}</button>
      </>}
      note={failed && <p role="alert" className="ob-note ob-note-error">{t("Couldn't save your changes")}</p>}
    >
      {/* Let people pick a shortcut before they turn on dictation. */}
      {s && <ShortcutSetting kind="dictation" onboarding s={{ ...s, on: true }} onChange={changeShortcut} onRefresh={refresh} />}
    </Page>
  )
}

function Import({ back, onNext }: { back?: () => void; onNext(): void }) {
  const { status, error, retryStatus, clearError, busy, act, input, choose, key, setKey, find } = useGranolaImport()
  const [method, setMethod] = useState<GranolaMethod>('connect')
  const select = (value: GranolaMethod) => { setMethod(value); setKey(''); clearError() }
  const phase = status?.phase ?? 'idle'
  const matching = status?.source === method
  const result = matching ? status.result : null
  const problem = error || (matching && status.error)
  const active = phase === 'finding' || phase === 'importing' || phase === 'waiting'
  const found = method === 'key' && matching && status.available != null ? status.available : null
  const done = phase === 'idle' && (!!result || found === 0) && !problem
  const picking = phase === 'idle' && !done
  const selectingKey = picking && method === 'key' && !status?.hasKey
  const background = t("You can continue setup and track progress in Settings.")
  let title = t('Bring your notes from Granola')
  let text = t("Sign in to Granola and Yogurt brings in your meetings.")
  if (method === 'csv') text = t("Works on any Granola plan. In Granola, open Settings → Profile → Generate CSV, then choose the file Granola emails you.")
  if (method === 'key') text = t("For Granola Business and Enterprise. In Granola, open Settings → Connectors → API keys and create a key.")
  if (found && !result) text = t('{count} meetings', { count: found })
  if (phase === 'connecting') { title = t('Connect Granola'); text = t("Finish signing in to Granola in your browser.") }
  else if (phase === 'listing') { title = t('Searching your meetings…') }
  else if (phase === 'finding') { title = t('Searching your meetings…'); text = background }
  else if (phase === 'waiting' && status?.retryAt) { title = t('Import paused'); text = quotaMessage(status.retryAt) }
  else if (phase === 'importing') { title = t('Importing…'); text = background }
  else if (problem) { title = t("Couldn't import notes"); text = problem }
  else if (matching && status.stopped) { title = t('Import cancelled.'); text = background }
  else if (matching && status.cancelled) { title = t('Sign-in cancelled.'); text = t("Sign in to Granola and Yogurt brings in your meetings.") }
  else if (done) {
    title = result?.total ? (result.failures.length ? t("Couldn't import notes") : t('All set')) : t('No meetings')
    text = result?.total ? t('Open Meetings to read your notes.') : t('No meetings found in Granola.')
    if (result?.total && !result.added && !result.skipped) text = ''
    if (status?.notice) text = status.notice
  }
  const next = active || done
  const methodLabels = {
    connect: status?.connected ? t('Import notes') : t('Connect Granola'),
    csv: t('Choose CSV'),
    key: found ? t('Import notes') : t('Find meetings'),
  }
  const label = phase === 'connecting' ? t('Cancel') : next ? t('Continue') : problem ? t('Try again') : methodLabels[method]
  const mainAction = () => {
    if (!status) retryStatus()
    else if (phase === 'connecting') void window.yogurt.granola.cancelConnect()
    else if (next) onNext()
    else if (method === 'csv') choose()
    else if (method === 'key') { if (found) void act(() => window.yogurt.granola.importApi()); else void find() }
    else void act(() => status?.connected ? window.yogurt.granola.importConnected() : window.yogurt.granola.connect(true))
  }
  const disabled = !status ? !error : !next && phase !== 'connecting' && (busy || (selectingKey && !key.trim()))
  return <Page testId="granola-onboarding" title={title} text={text} art={<GranolaArt status={status} />} artLabel={t('Your meetings')}
    chooser={picking && <GranolaMethodPicker method={method} onChange={select} />}
    actions={<form className="granola-actions" data-waiting={phase === 'connecting'} onSubmit={e => { e.preventDefault(); if (!disabled) mainAction() }}>
      {selectingKey && <label className="settings-label" htmlFor="granola-onboarding-key">{t('API key')}</label>}
      {selectingKey && <input id="granola-onboarding-key" type="password" autoComplete="off" spellCheck={false} className="settings-name-field" aria-label={t('API key')} aria-describedby="step-reason" value={key} onChange={e => setKey(e.target.value)} />}
      <div>
        {back && <BackButton onClick={back} />}
        {!next && phase !== 'connecting' && <button data-testid="granola-skip" type="button" className="workspace-button no-drag" onClick={onNext}>{t('Skip')}</button>}
        <button data-primary className={`${phase === 'connecting' ? 'workspace-button' : 'ob-button primary'} no-drag`} disabled={disabled}>{label}</button>
      </div>
    </form>}
    note={<div className="ob-note">
      <div role="status" aria-live="polite">
        <span className="sr-only">{title}</span>
        {phase === 'waiting' && <p>{background}</p>}
        {done && !!result?.skipped && <p>{t('{count} were already here.', { count: result.skipped })}</p>}
        {result && result.failures.length > 0 && <details><summary>{t('Failed imports · {n}', { n: result.failures.length })}</summary>
          <ul>{result.failures.map((f,i) => <li key={i}>{f.title} — {f.reason}</li>)}</ul></details>}
      </div>
      {input}
      {done && (status?.notice || !result?.total || result.failures.length > 0) && <button className="text-action no-drag" disabled={busy} onClick={() => { select('csv'); choose() }}>{t("Choose CSV")}</button>}
    </div>}
  />
}

/**
 * The last page. finish: the first run ends here, on one line about what happens next, the download and Open at
 * login (on unless turned off). Get started finishes setup once recording is ready. Without finish (a later launch that
 * waits for a model) it is only the download, and home takes over by itself.
 */
function Ready({ state, back, finish }: { state: SetupState; back?: () => void; finish?: (openAtLogin: boolean) => void }) {
  const [shown, setShown] = useState(0)
  const [login, setLogin] = useState(true)
  const [leaving, setLeaving] = useState(false)
  const pct = Math.floor(shown * 100 + 1e-8)
  const error = state.phase === 'error'
  const ready = state.phase === 'ready'
  const c = screenCopy('ready')
  const progress = (
    <div className="ob-progress">
      <div data-testid="setup-progress" role="progressbar" aria-label={transcriptionPhase(state)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="notes-download-progress ob-progress-track">
        <span className="ob-progress-fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      <p id="setup-percent" role="status" data-testid="setup-percent" className="ob-progress-label tabular-nums">
        <span>{ready ? t('Transcription ready') : transcriptionPhase(state)}</span><span className="ob-progress-percent">{transcriptionPercent({ ...state, fraction: shown + Number.EPSILON })}</span>
      </p>
    </div>
  )
  const retry = <button data-testid="setup-retry" data-primary className="ob-button primary no-drag" onClick={() => void window.yogurt.setup.retry()}>{t('Try again')}</button>
  const art = <ReadyArt fraction={state.fraction} paused={error} onShown={setShown} />
  if (error) return <Page testId="setup-ready" back={back} title={t("Couldn't finish setting up")} text={state.message ?? ''} textTestId="setup-error" art={art} actions={retry} />
  if (!finish) return <Page testId="setup-ready" title={c.title} text={c.text} art={art} actions={progress} />
  return (
    <Page testId="setup-ready" back={back} art={art} title={ready ? t('All set') : c.title}
      text={t('Join your next call and Yogurt will offer to take notes.')} textTestId="setup-next"
      actions={<button data-testid="setup-open" data-primary aria-describedby="setup-percent" disabled={!ready || leaving} className="ob-button primary no-drag"
        onClick={() => { setLeaving(true); finish(login) }}>{t('Get started')}</button>}
    >
      {progress}
      <div className="finish-setup-item ob-row ob-login settings-group">
        <div className="finish-setup-copy"><p id="setup-login-label">{t('Open at login')}</p>
          <p id="setup-login-detail" className="finish-setup-detail">{t('Yogurt is ready when your calls start.')}</p>
        </div>
        <button type="button" data-testid="setup-login" role="switch" aria-checked={login} aria-labelledby="setup-login-label" aria-describedby="setup-login-detail" onClick={() => setLogin((v) => !v)} className="settings-toggle no-drag">
          <span className="settings-toggle-knob" />
        </button>
      </div>
    </Page>
  )
}
