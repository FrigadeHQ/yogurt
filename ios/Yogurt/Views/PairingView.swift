import SwiftUI
import YogurtKit

/// Connecting is optional, so it opens as a sheet: from onboarding, the status pill, Home's hint and Settings.
/// It closes by itself once paired.
struct ConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: DiscoveredDesktop?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if let chosen {
                    CodeEntry(desktop: chosen) { withAnimation(.easeOut(duration: 0.2)) { self.chosen = nil } }
                        .transition(.opacity)
                } else {
                    finder.transition(.opacity)
                }
                Label(S.privacyNote, systemImage: "lock")
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .padding(.top, 24)
                #if DEBUG
                Button(S.trySample) { model.preview.loadSamples() }
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .underline()
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("try-sample")
                #endif
            }
            .padding(.horizontal, 24)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.bg)
        .safeAreaInset(edge: .top, spacing: 0) {
            SheetHeader(title: chosen.map { S.codeTitle($0.name) } ?? S.pairTitle, dismissLabel: S.close)
        }
        .onChange(of: model.engine.status == .notPaired) { _, unpaired in if !unpaired { dismiss() } }
        // looking makes iOS ask for the local network, so it happens only while this screen is open
        .onAppear { model.sync.lookForComputers(true); pickOnlyOne() }
        .onDisappear { model.sync.lookForComputers(false) }
        .onChange(of: model.engine.discovered) { _, _ in pickOnlyOne() }
    }

    private var localNetworkDenied: Bool {
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "previewLocalNetworkDenied") { return true }
        #endif
        return model.sync.localNetworkDenied
    }

    /// With just one computer showing a code, go straight to typing it.
    private func pickOnlyOne() {
        let ready = model.engine.discovered.filter(\.pairing)
        guard chosen == nil, ready.count == 1 else { return }
        withAnimation(.easeOut(duration: 0.2)) { chosen = ready[0] }
    }

    private var finder: some View {
        let found = model.engine.discovered
        return VStack(alignment: .leading, spacing: 0) {
            Text(S.pairIntro)
                .font(.body)
                .foregroundStyle(Theme.written)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 16) {
                step(1, S.pairStep1)
                step(2, S.pairStep2)
                step(3, S.pairStep3)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            // the page's one soft box, as on a note
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Radius.box, style: .continuous))
            .padding(.top, 24)
            if localNetworkDenied && found.isEmpty {
                // iOS said no to the local network: nothing can be found until it's allowed in Settings
                VStack(alignment: .leading, spacing: 12) {
                    Text(S.localNetworkDenied).font(.subheadline).foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Button { Permission.openSettings() } label: {
                        WholeWords(text: S.openSettings, alignment: .center).multilineTextAlignment(.center)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                        .accessibilityIdentifier("open-settings")
                }
                .padding(.top, 24)
            } else if found.isEmpty {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small).tint(Theme.muted)
                    Text(S.pairLooking).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
                }
                .padding(.top, 24)
            } else {
                // a quiet label, as Home's day names and Settings' sections
                Text(S.pairFound)
                    .font(Theme.Typo.dayHeader)
                    .accessibilityAddTraits(.isHeader)
                    .foregroundStyle(Theme.muted)
                    .padding(.top, 24).padding(.bottom, 8)
                VStack(spacing: 0) {
                    ForEach(found) { desktop in
                        Button {
                            withAnimation(.easeOut(duration: 0.2)) { chosen = desktop }
                        } label: { computerRow(desktop) }
                            .buttonStyle(RowButtonStyle())
                            .disabled(!desktop.pairing)
                    }
                }
                .padding(.horizontal, -8)
            }
            Label(S.localNetworkNote, systemImage: "wifi")
                .font(.footnote)
                .foregroundStyle(Theme.muted)
                .padding(.top, 12)
        }
    }

    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(n)")
                .font(.footnote.weight(.semibold).monospacedDigit())
                .foregroundStyle(Theme.muted)
                .frame(minWidth: 18, alignment: .leading)
            Text(text).font(.body).foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func computerRow(_ d: DiscoveredDesktop) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "laptopcomputer")
                .font(.body)
                .foregroundStyle(Theme.written)
                .frame(width: 38, height: 38)
                .background(Theme.control, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(S.computerName(d.name)).font(.body.weight(.medium)).foregroundStyle(Theme.ink)
                Text(d.pairing ? S.pairReady : S.pairNotReady)
                    .font(.footnote)
                    .foregroundStyle(d.pairing ? Theme.live : Theme.muted)
            }
            Spacer()
            if d.pairing { Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted) }
        }
        .padding(.vertical, 10).padding(.horizontal, 8)
        .opacity(d.pairing ? 1 : 0.6)
    }
}

/// Six boxes over one hidden number field: typing moves along by itself, delete goes back, and a pasted or
/// suggested code (from Messages, say) fills them all.
struct CodeEntry: View {
    let desktop: DiscoveredDesktop
    let back: () -> Void
    @Environment(AppModel.self) private var model
    @State private var code = ""
    @State private var busy = false
    @State private var failed: String?
    @State private var shake = 0
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .title) private var boxHeight: CGFloat = 60

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: back) {
                Label(S.otherComputer, systemImage: "chevron.backward").font(.subheadline.weight(.medium))
            }
            // the way back is not the thing to do next: neutral
            .foregroundStyle(Theme.muted)
            .frame(minHeight: 44)
            .padding(.bottom, 12)
            Text(S.codeHelp)
                .font(.body)
                .foregroundStyle(Theme.written)
            boxes
                .padding(.top, 24)
                .modifier(Shake(times: CGFloat(shake)))
            Group {
                if busy {
                    HStack(spacing: 8) { ProgressView().controlSize(.small); Text(S.pairing) }
                        .foregroundStyle(Theme.muted)
                } else if let failed {
                    Text(failed).foregroundStyle(Theme.danger)
                }
            }
            .font(.subheadline)
            .frame(minHeight: 44, alignment: .topLeading)
            .padding(.top, 16)
        }
        .onAppear {
            #if DEBUG
            if let c = UserDefaults.standard.string(forKey: "pairCode") { code = c; return }
            // `-pairDigits <digits>`: typed and left as they are, the field still the one being typed in
            if let typed = UserDefaults.standard.string(forKey: "pairDigits") {
                code = String(typed.filter(\.isASCII).filter(\.isNumber).prefix(6))
            }
            #endif
            focused = true
        }
    }

    private var boxes: some View {
        ZStack {
            TextField("", text: $code)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .focused($focused)
                .opacity(0.02)
                .accessibilityLabel(S.codeField)
                .accessibilityValue(S.codeDigits(code.count))
                .accessibilityIdentifier("pair-code")
                .onChange(of: code) { _, new in
                    let digits = String(new.filter(\.isASCII).filter(\.isNumber).prefix(6))
                    if digits != new { code = digits; return }
                    if !digits.isEmpty { failed = nil }
                    #if DEBUG
                    // digits put there for a capture are never sent
                    if UserDefaults.standard.object(forKey: "pairDigits") != nil { return }
                    #endif
                    if digits.count == 6 { submit() }
                }
            // a wider gap in the middle, so the code reads as 123 456
            HStack(spacing: 18) {
                HStack(spacing: 8) { ForEach(0..<3, id: \.self) { box($0) } }
                HStack(spacing: 8) { ForEach(3..<6, id: \.self) { box($0) } }
            }
            // a code is read from left to right in every language, as the computer shows it
            .environment(\.layoutDirection, .leftToRight)
            .allowsHitTesting(false)
        }
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .disabled(busy)
    }

    private func box(_ i: Int) -> some View {
        let chars = Array(code)
        let digit = i < chars.count ? String(chars[i]) : ""
        let current = focused && !busy && i == min(chars.count, 5)
        return Text(digit)
            .font(.title.weight(.semibold).monospacedDigit())
            .foregroundStyle(Theme.ink)
            .frame(maxWidth: .infinity)
            .frame(height: boxHeight)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(failed != nil ? Theme.danger : current ? Theme.accent : Theme.line, lineWidth: current || failed != nil ? 2 : 1)
            )
            .animation(.easeOut(duration: 0.12), value: current)
    }

    private func submit() {
        guard !busy else { return }
        busy = true
        Task {
            do {
                try await model.engine.pair(with: desktop, code: code)
            } catch SyncError.localNetworkDenied {
                failed = S.localNetworkDenied
                code = ""
                focused = true
            } catch {
                failed = switch error as? PairingError {
                case .expired: S.pairExpired
                case .tooMany: S.pairTooMany
                case .unreachable: S.pairUnreachable
                default: S.pairFailed
                }
                code = ""
                withAnimation(.default) { shake += 1 }
                focused = true
            }
            busy = false
        }
    }
}

/// a small side-to-side shake for a wrong code
struct Shake: GeometryEffect {
    var times: CGFloat
    var animatableData: CGFloat {
        get { times }
        set { times = newValue }
    }
    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 8 * sin(times * .pi * 4), y: 0))
    }
}
