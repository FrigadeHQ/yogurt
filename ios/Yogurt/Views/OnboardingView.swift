import SwiftUI
import YogurtKit

/// First run, modelled on desktop's Onboarding.tsx: a welcome, then one screen per idea still to ask (microphone,
/// speech recognition, the computer), then Ready. Every step can be put off with
/// "Not now"; Settings has them all again. Permissions already on and a computer already paired are skipped.
/// It is set like a note: one bold title, a line or two of plain words under it, small print in grey, and one wide
/// button. The first screen has the recording screen's wash rising behind its button; each later one has a picture
/// made of the app's own parts in the middle (hidden at very large text, where the words fill the screen).
/// The words scroll; the button stays at the foot.
struct OnboardingView: View {
    enum Step: String, CaseIterable { case welcome, microphone, speech, computer, ready }

    let done: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    /// one step moves on at a time: the permission prompt's return and its button can both say "done"
    @State private var flow = StepFlow<Step>([])
    @State private var asking = false
    @State private var connecting = false

    var body: some View {
        let step = flow.current ?? .ready
        GeometryReader { viewport in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if step == .welcome {
                        Spacer(minLength: 32)
                        Image("BrandLockup").resizable().scaledToFit()
                            .frame(width: 192)
                            .frame(maxWidth: .infinity)
                            .padding(.bottom, 40)
                            .accessibilityLabel("Yogurt")
                    }
                    copy(step)
                    if step == .welcome {
                        Spacer(minLength: 32)
                    } else if let kind = art(step), !typeSize.isAccessibilitySize {
                        VStack(spacing: 0) {
                            Spacer(minLength: 24)
                            OnboardingArt(kind: kind).id(step)
                            Spacer(minLength: 24)
                        }
                        .frame(maxWidth: .infinity, minHeight: 230, maxHeight: .infinity)
                    } else {
                        Spacer(minLength: 32)
                    }
                    // at very large text the small print follows the words: kept at the foot with the button it
                    // would take the room the words scroll in
                    if typeSize.isAccessibilitySize {
                        note(step)
                            .font(.footnote)
                            .foregroundStyle(Theme.muted)
                            .padding(.top, 12)
                            .padding(.bottom, 24)
                    }
                }
                .frame(minHeight: viewport.size.height, alignment: .topLeading)
                .padding(.horizontal, 24)
            }
            .scrollBounceBehavior(.basedOnSize)
            // when a step's words are longer than the screen, the scroll bar shows for a moment as the step arrives
            .scrollIndicatorsFlash(trigger: step)
            .startingAtEnd(Self.capturesEnd)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack {
                if flow.count > 0 { Steps(n: flow.index, total: flow.count) }
                Spacer()
                if let p = permission(step), p.access != .restricted {
                    later(step)
                } else if step == .computer, pairedName == nil {
                    later(step)
                }
            }
            .frame(minHeight: 44)
            .padding(.horizontal, 24)
            .padding(.bottom, 20)
            .background(Theme.bg)
        }
        // The foot stays where it is on every step: the small print (at ordinary text sizes) and the one wide button.
        // Everything above it scrolls, and goes out softly under it when there is more than the screen holds.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                if !typeSize.isAccessibilitySize {
                    note(step)
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                actions(step)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            // on the first screen the wash shows behind the button
            .background(step == .welcome ? Color.clear : Theme.bg)
            .overlay(alignment: .top) {
                if step != .welcome {
                    LinearGradient(colors: [Theme.bg.opacity(0), Theme.bg], startPoint: .top, endPoint: .bottom)
                        .frame(height: 24)
                        .offset(y: -24)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
        }
        .background {
            // the recording screen's wash, on the first screen only: it leaves with it
            if step == .welcome {
                OnboardingWash()
                    .ignoresSafeArea()
                    .transition(.opacity)
            }
        }
        .background(Theme.bg)
        .onAppear(perform: plan)
        .sheet(isPresented: $connecting) { ConnectSheet() }
        // back from the Settings app with access turned on: move along by itself
        .onChange(of: phase) { _, now in
            // the system prompt itself makes the app inactive and active again; its button moves on in that case
            if now == .active, !asking, let p = permission(step), p.access == .on { next(from: step) }
        }
    }

    /// Screenshots: `-onboardingScrolled YES` starts each step at the end of what scrolls.
    private static var capturesEnd: Bool {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "onboardingScrolled")
        #else
        return false
        #endif
    }

    // MARK: - Plan

    private func plan() {
        guard flow.count == 0 else { return }
        var list: [Step] = [.welcome]
        if Permission.microphone.access != .on { list.append(.microphone) }
        if Permission.speech.access != .on { list.append(.speech) }
        if model.engine.status == .notPaired { list.append(.computer) }
        list.append(.ready)
        #if DEBUG
        // screenshots: every screen, starting at -onboardingStep
        if let start = UserDefaults.standard.string(forKey: "onboardingStep").flatMap(Step.init(rawValue:)) {
            flow = StepFlow(Step.allCases, startingAt: start)
            return
        }
        #endif
        flow = StepFlow(list)
    }

    /// Moves on only if `step` is still the one showing.
    private func next(from step: Step) {
        withAnimation(.easeOut(duration: 0.28)) {
            guard flow.advance(from: step) else { return }
            if flow.finished { done() }
        }
    }

    private func permission(_ s: Step) -> Permission? {
        switch s {
        case .microphone: .microphone
        case .speech: .speech
        default: nil
        }
    }

    private var pairedName: String? {
        model.engine.status == .notPaired ? nil : model.engine.status.computerName ?? model.sync.status.computerName
    }

    // MARK: - Parts

    /// Every step after the first has a picture: none of them leaves the middle of the screen empty.
    private func art(_ s: Step) -> OnboardingArtKind? {
        switch s {
        case .welcome: nil
        case .microphone: .microphone
        case .speech: .speech
        case .computer: .computer(pairedName)
        case .ready: .ready
        }
    }

    private func copy(_ step: Step) -> some View {
        let (title, text) = words(step)
        return VStack(alignment: step == .welcome ? .center : .leading, spacing: 8) {
            if let title {
                // the note's title
                // wraps between words; a word wider than the line makes the title a step smaller, never a hyphen
                WholeWords(text: title)
                    .font(Theme.Typo.noteTitle)
                    .foregroundStyle(Theme.heading)
                    .accessibilityAddTraits(.isHeader)
            }
            // under a title, the note's body; on the first screen, with no title, the sentence stands alone in the
            // type the live words have on the recording screen
            // running text: it steps down a size only when a word with its comma is wider than the line, so none is
            // cut between two letters and no comma starts a line
            WholeWords(text: text, alignment: step == .welcome ? .center : .leading, paragraph: true)
                .font(step == .welcome ? Theme.Typo.liveLine : .body)
                .foregroundStyle(step == .welcome ? Theme.ink : Theme.written)
                .lineSpacing(3)
        }
        .multilineTextAlignment(step == .welcome ? .center : .leading)
        .frame(maxWidth: .infinity, alignment: step == .welcome ? .center : .leading)
        .id(step)
        .transition(.opacity)
    }

    private func words(_ step: Step) -> (String?, String) {
        switch step {
        case .welcome: (nil, S.welcomeText)
        case .microphone: (S.micTitle, S.micText)
        case .speech: (S.speechTitle, S.speechText)
        case .computer:
            if let name = pairedName { (S.allSet, S.connectedTo(name)) } else { (S.computerTitle, S.computerText) }
        case .ready: (S.readyTitle, pairedName.map(S.readyTextPaired) ?? S.readyText)
        }
    }

    @ViewBuilder private func note(_ step: Step) -> some View {
        if let p = permission(step), p.access == .restricted {
            Text(S.restricted)
        } else if let p = permission(step), p.access == .off {
            Text(S.turnedOffBefore)
        } else if step == .computer, pairedName == nil {
            // iOS asks for the local network once Yogurt starts looking; this says why before it does
            Label(S.localNetworkNote, systemImage: "wifi")
        }
    }

    @ViewBuilder private func actions(_ step: Step) -> some View {
        switch step {
        case .welcome:
            wide(S.getStarted, id: "intro-next") { started(); next(from: step) }
        case .microphone, .speech:
            let p = permission(step)!
            if p.access == .restricted {
                // set by someone else (Screen Time, a school or work profile): nothing to press here
                wide(S.continueOn, id: "step-allow") { next(from: step) }
            } else if p.access == .off {
                wide(S.openSettings, id: "step-allow") { Permission.openSettings() }
            } else {
                wide(S.allow, id: "step-allow", busy: asking) {
                    asking = true
                    Task {
                        // yes or no, the next screen comes; a no can be changed in Settings
                        _ = await p.request()
                        asking = false
                        next(from: step)
                    }
                }
            }
        case .computer:
            if pairedName != nil {
                wide(S.continueOn, id: "step-allow") { next(from: step) }
            } else {
                wide(S.connect, id: "step-allow") { connecting = true }
            }
        case .ready:
            wide(S.startUsing, id: "onboarding-done") { done() }
        }
    }

    /// Onboarding shows once: from the moment it's started, a restart goes straight to Home.
    private func started() { UserDefaults.standard.set(true, forKey: "onboarded") }

    private func later(_ step: Step) -> some View {
        Button { next(from: step) } label: {
            Text(S.notNow)
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .disabled(asking)
        .accessibilityIdentifier("step-later")
    }

    private func wide(_ title: String, id: String, busy: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if busy { ProgressView().tint(Theme.accent).controlSize(.small) }
                // wraps between words and never inside one, however large the text or long the language
                WholeWords(text: title, alignment: .center).multilineTextAlignment(.center)
            }
            .padding(.vertical, 14)
        }
        .buttonStyle(PrimaryButtonStyle())
        .disabled(busy)
        .accessibilityIdentifier(id)
    }
}

private extension View {
    /// Start at the end of what scrolls, to see what lies below the first screenful without a gesture.
    @ViewBuilder func startingAtEnd(_ on: Bool) -> some View {
        if on { defaultScrollAnchor(.bottom) } else { self }
    }
}

/// A quiet bar of segments: the ones done and this one filled, the rest waiting.
private struct Steps: View {
    let n: Int
    let total: Int
    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<total, id: \.self) { k in
                // grey, not the accent: on these screens the accent is the one wide button
                Capsule().fill(k <= n ? Theme.muted : Theme.line).frame(width: 18, height: 3)
            }
        }
        .animation(.easeOut(duration: 0.25), value: n)
        .accessibilityElement()
        .accessibilityLabel(S.stepOf(n + 1, total))
    }
}
