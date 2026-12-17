import SwiftUI
import YogurtKit

/// Settings, a screen of its own: pushed over Home from the gear, with the way back at its top and its name large and
/// clear over everything. Under the name, each group has a bold name of its own and its rows in one soft card of even
/// rows: a small symbol in a grey tile, the row's words, then what it stands at, its switch or its chevron in one
/// column at the right. The computer leads. A row with a chevron opens a page of its own: the computer's (how the two
/// stand, Sync now, Unpair) and the spoken language's. The accent is kept for the one thing to do next (the words
/// "Connect to your computer", before one is connected) and for what is switched on; tiles, rows and the small
/// buttons in rows are neutral, nothing is a filled block of the accent, and green, grey and red say how things stand.
struct SettingsView: View {
    /// a row with a chevron was tapped: its page
    let open: (SettingsPage) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @AppStorage("lockWithFaceID") private var lockWithFaceID = false
    @AppStorage(RecordingActivityState.transcriptSetting) private var showLockTranscript = true
    /// empty: the iPhone's language
    @AppStorage(SpokenLanguage.defaultsKey) private var spoken = ""
    @State private var connecting = false
    @State private var space: Int64?
    @State private var access: [Permission: Permission.Access] = [:]
    @State private var lockAvailable = LockController.available
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let revision = model.revision
        let status = model.engine.status
        // the name also when the status is a sentence about a problem, which has no name in it
        let name = status.computerName ?? model.pairedComputerName
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                // the screen's name, whole at every text size, as Home's is
                WholeWords(text: S.settings)
                    .font(Theme.Typo.screenTitle)
                    .foregroundStyle(Theme.heading)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, 4)
                    .padding(.bottom, -8)
                computer(status, name: name)
                // folders are made and looked after on Home, where they are used: there is no row for them here,
                // and the card is named for the one thing it sets, the language of the transcript
                SettingsSection(S.transcript, footer: S.spokenFooter) {
                    spokenLanguage
                }
                SettingsSection(S.permissions, footer: S.permissionsFooter) {
                    ForEach(Permission.allCases, id: \.self) { p in
                        if p != Permission.allCases.first { SettingsRule() }
                        permissionRow(p)
                    }
                }
                SettingsSection(S.privacy, footer: (lockAvailable ? S.faceIDFooter : S.faceIDNeedsPasscode) + " " + S.privacyNote) {
                    Toggle(isOn: $showLockTranscript) {
                        SettingsLabel(title: String(localized: "Show transcript on the Lock Screen"), symbol: "text.bubble")
                    }
                    .tint(Theme.accent)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .frame(minHeight: settingsRowHeight)
                    .accessibilityIdentifier("settings-lock-screen-transcript")
                    .onChange(of: showLockTranscript) { _, _ in
                        Task { await RecordingController.active?.refreshActivity() }
                    }
                    SettingsRule()
                    Toggle(isOn: $lockWithFaceID) { SettingsLabel(title: S.faceIDLock, symbol: "faceid") }
                        .tint(Theme.accent)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .frame(minHeight: settingsRowHeight)
                        .disabled(!lockAvailable)
                }
                SettingsSection(S.storage) {
                    valueRow(S.meetingsOnPhone, symbol: "doc.text", value: "\(model.store.meetings().count)")
                    SettingsRule()
                    valueRow(S.spaceUsed, symbol: "internaldrive", value: space.map(Format.bytes) ?? "–")
                }
                #if DEBUG
                if model.preview.showingSamples {
                    Text(S.sampleOn)
                        .font(.footnote)
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 4)
                }
                #endif
                about
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 32)
        }
        .background(Theme.bg)
        .tint(Theme.accent)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $connecting) { ConnectSheet() }
        // the folder walk reads every file's size, so it runs off the main thread
        .task(id: revision) {
            let folder = model.storeFolder
            space = await Task.detached(priority: .utility) { Library.spaceUsed(in: folder) }.value
        }
        .onAppear(perform: recheck)
        .onChange(of: phase) { _, now in if now == .active { recheck() } }
    }

    // MARK: - The computer: the first card, since Home's button and the computer's card lead here

    @ViewBuilder private func computer(_ status: ConnectionStatus, name: String?) -> some View {
        if status == .notPaired {
            SettingsSection(S.computer) {
                ComputerSummary(status: status, name: name)
                    .padding(16)
                SettingsRule()
                ConnectRow { connecting = true }
            }
        } else {
            SettingsSection(S.computer) {
                // its name and how the two stand; its page has Sync now and Unpair
                Button { open(.computer) } label: {
                    HStack(alignment: .center, spacing: 12) {
                        ComputerSummary(status: status, name: name)
                        SettingsChevron()
                    }
                    .padding(16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("settings-computer")
            }
        }
    }

    // MARK: - Rows

    private func valueText(_ value: String) -> some View {
        Text(value)
            .font(.body)
            .foregroundStyle(Theme.muted)
            .lineLimit(1)
    }

    /// Words with what they stand at in the column at the right; under them at very large text, so neither is squeezed.
    private func valueRow(_ title: String, symbol: String, value: String) -> some View {
        SettingsRow {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 2) {
                    SettingsLabel(title: title, symbol: symbol)
                    Text(value).font(.body).foregroundStyle(Theme.muted)
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    SettingsLabel(title: title, symbol: symbol).layoutPriority(1)
                    valueText(value)
                        .monospacedDigit()
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// A row that opens another page: its words, what it stands at, and a small chevron, the last two in the column at
    /// the right. What it stands at stays on one line: in full when there is room, else in its shorter form.
    private func linkRow(_ title: String, symbol: String, value: String, short: String? = nil) -> some View {
        SettingsRow {
            HStack(alignment: .center, spacing: 12) {
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 2) {
                        SettingsLabel(title: title, symbol: symbol)
                        Text(value).font(.body).foregroundStyle(Theme.muted).multilineTextAlignment(.leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    SettingsLabel(title: title, symbol: symbol).layoutPriority(1)
                    ViewThatFits(in: .horizontal) {
                        valueText(value).fixedSize()
                        valueText(short ?? value).minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
                SettingsChevron()
            }
        }
    }

    private var spokenLanguage: some View {
        let value = Spoken.selectionName(spoken)
        // "Same as iPhone (English)" is longer than the row has room for on most iPhones: the language alone then
        let short = spoken.isEmpty ? SpokenLanguage.name(of: .current, in: .current) : nil
        return Button { open(.language) } label: {
            linkRow(S.spokenLanguage, symbol: "waveform.and.mic", value: value, short: short)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(S.spokenLanguage)
        .accessibilityValue(value)
        .accessibilityIdentifier("settings-spoken-language")
    }

    private func permissionRow(_ p: Permission) -> some View {
        let a = access[p] ?? p.access
        return SettingsRow {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    SettingsLabel(title: p.name, symbol: p.symbol)
                    permissionState(p, a)
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    SettingsLabel(title: p.name, symbol: p.symbol).layoutPriority(1)
                    permissionState(p, a)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(a == .on ? S.accessOn : a == .off ? S.accessOff : a == .restricted ? S.accessRestricted : S.accessNotAsked)
    }

    /// How a permission stands: a green tick and a word when it is on, a small button when there is something to do
    /// about it, plain words when nothing can be done here.
    @ViewBuilder private func permissionState(_ p: Permission, _ a: Permission.Access) -> some View {
        switch a {
        case .on:
            HStack(spacing: 6) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Theme.live)
                    .accessibilityHidden(true)
                Text(S.accessOn).foregroundStyle(Theme.muted)
            }
            .font(.body)
        case .off:
            Button { Permission.openSettings() } label: { pill(S.openSettings) }.buttonStyle(.plain)
        case .restricted:
            Text(S.accessRestricted)
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
        case .notAsked:
            Button { Task { _ = await p.request(); recheck() } } label: { pill(S.allow) }.buttonStyle(.plain)
        }
    }

    /// A small button in a row: plain words on a neutral pill with a thin edge. Not the accent: a row's own button is
    /// never the screen's main thing to do.
    private func pill(_ title: String) -> some View {
        Group {
            if typeSize.isAccessibilitySize {
                // one line, never broken inside a word: the largest text size at which it fits the row
                ViewThatFits(in: .horizontal) {
                    Text(title).lineLimit(1).fixedSize()
                    Text(title).lineLimit(1).fixedSize().dynamicTypeSize(...DynamicTypeSize.accessibility4)
                    Text(title).lineLimit(1).fixedSize().dynamicTypeSize(...DynamicTypeSize.accessibility3)
                    Text(title).lineLimit(1).fixedSize().dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    Text(title).lineLimit(1).fixedSize().dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    Text(title).lineLimit(1).fixedSize().dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    Text(title).lineLimit(1).minimumScaleFactor(0.6).dynamicTypeSize(...DynamicTypeSize.xLarge)
                }
            } else {
                Text(title).multilineTextAlignment(.center)
            }
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .frame(minHeight: 32)
        .background(Theme.float, in: Capsule())
        .overlay { Capsule().strokeBorder(Theme.line, lineWidth: 1) }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    /// The foot of the page: the app's name as it is drawn everywhere, and which version this is.
    private var about: some View {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        return VStack(spacing: 6) {
            Image("BrandLockup")
                .resizable()
                .scaledToFit()
                .frame(width: 84)
                .opacity(0.5)
            Text(verbatim: version)
                .font(.caption)
                .foregroundStyle(Theme.faint)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "Yogurt " + version))
    }

    /// Permissions and the passcode can change in the Settings app while Yogurt is open.
    private func recheck() {
        access = Dictionary(uniqueKeysWithValues: Permission.allCases.map { ($0, $0.access) })
        lockAvailable = LockController.available
        // the passcode was removed: the lock can't work, so the switch says so instead of showing On
        if !lockAvailable { lockWithFaceID = false }
    }
}

// MARK: - The pages under Settings

/// A page a row with a chevron opens, with its name in the bar and the way back beside it.
struct SettingsDetail: View {
    let page: SettingsPage
    /// leave Settings altogether, for Home
    let leave: () -> Void

    var body: some View {
        switch page {
        case .computer: ComputerSettings(leave: leave)
        case .language: SpokenLanguageSettings()
        }
    }
}

/// The spoken language's page: the list, and a pick goes back.
private struct SpokenLanguageSettings: View {
    /// empty: the iPhone's language
    @AppStorage(SpokenLanguage.defaultsKey) private var spoken = ""

    var body: some View {
        SpokenLanguageList(selection: $spoken)
            .navigationTitle(S.spokenLanguage)
            .navigationBarTitleDisplayMode(.inline)
    }
}

/// The computer's page: which computer and how the two stand, large and in the middle, then Sync now, and Unpair in a
/// card of its own. Unpair asks first, in a card. Before a computer is connected it is the way to connect one.
private struct ComputerSettings: View {
    let leave: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var confirmUnpair = false
    @State private var syncing = false
    @State private var connecting = false
    @State private var launched = false

    var body: some View {
        let status = model.engine.status
        // the name also when the status is a sentence about a problem, which has no name in it
        let name = status.computerName ?? model.pairedComputerName
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                ComputerSummary(status: status, name: name, centered: true)
                    .padding(.top, 8)
                    .padding(.bottom, 2)
                if status == .notPaired {
                    SettingsSection(nil) {
                        ConnectRow { connecting = true }
                    }
                } else {
                    // how the two talk, under the way to make them talk now
                    SettingsSection(nil, footer: S.privacyNote) {
                        Button {
                            syncing = true
                            Task { await model.engine.syncNow(); syncing = false }
                        } label: {
                            SettingsRow {
                                HStack(spacing: 12) {
                                    SettingsLabel(title: S.syncNow, symbol: "arrow.triangle.2.circlepath").layoutPriority(1)
                                    Spacer(minLength: 8)
                                    if syncing { ProgressView().controlSize(.small) }
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(syncing)
                        .accessibilityIdentifier("settings-sync-now")
                    }
                    SettingsSection(nil) {
                        Button(role: .destructive) { confirmUnpair = true } label: {
                            SettingsRow { SettingsLabel(title: S.unpair, symbol: "minus.circle", color: Theme.danger) }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("settings-unpair")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 32)
        }
        .background(Theme.bg)
        .tint(Theme.accent)
        .navigationTitle(S.computer)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $connecting) { ConnectSheet() }
        // the question before unpairing, in the card
        .modalCard(isPresented: $confirmUnpair) { close in
            ModalCard(title: name.map(S.unpairTitle) ?? S.unpairTitleNoName,
                      primary: CardAction(title: S.unpair, kind: .destructive, identifier: "unpair-confirm") {
                          model.engine.unpair()
                          AskSession.shared.clear()
                          close()
                          leave()
                      },
                      secondary: CardAction(title: S.cancel, kind: .secondary, identifier: "unpair-cancel", action: close),
                      close: close) {
                let unsent = model.store.unsentEdits()
                VStack(alignment: .leading, spacing: CardLayout.gap) {
                    CardText(text: S.unpairBody)
                    if unsent > 0 { CardText(text: S.unpairUnsent(unsent)) }
                }
            }
        }
        .onAppear {
            #if DEBUG
            // for captures: `-confirmUnpair YES` with `-openSettingsPage computer` shows the question
            guard !launched else { return }
            launched = true
            if status != .notPaired, UserDefaults.standard.bool(forKey: "confirmUnpair") {
                Task {
                    try? await Task.sleep(for: .milliseconds(700))
                    confirmUnpair = true
                }
            }
            #endif
        }
    }
}

// MARK: - Parts

/// A group: its name in bold, its rows in one soft card with a thin rule between them, and a line of small print when
/// there is one. The name and the small print start where the screen's own name does.
private struct SettingsSection<Content: View>: View {
    let title: String?
    let footer: String?
    let content: Content

    init(_ title: String?, footer: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.footer = footer
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                Text(title)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.heading)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, 4)
                    .padding(.bottom, 10)
            }
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.Radius.box, style: .continuous))
            if let footer {
                Text(footer)
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 4)
                    .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The thin rule between two rows of a card, starting where the rows' words do.
private struct SettingsRule: View {
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Rectangle()
            .fill(Theme.line)
            .frame(height: 1)
            .padding(.leading, typeSize.isAccessibilitySize ? 16 : 58)
            .accessibilityHidden(true)
    }
}

/// how tall every row is, at least
private let settingsRowHeight: CGFloat = 54

/// The room every row has: the same height, and the same edges as the rows above and below it.
private struct SettingsRow<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: settingsRowHeight, alignment: .leading)
            .contentShape(Rectangle())
    }
}

/// A row's words after its small symbol. At very large text the symbol steps aside and the words take the width.
private struct SettingsLabel: View {
    let title: String
    let symbol: String
    var color: Color = Theme.ink
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            if typeSize.isAccessibilitySize {
                // no tile, and the words have the row: they wrap between words and never inside one
                WholeWords(text: title)
                    .font(.body)
                    .foregroundStyle(color)
                    .multilineTextAlignment(.leading)
            } else {
                IconTile(symbol: symbol)
                Text(title)
                    .font(.body)
                    .foregroundStyle(color)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The small chevron at the end of a row that opens a page.
private struct SettingsChevron: View {
    var body: some View {
        Image(systemName: "chevron.forward")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.faint)
            .accessibilityHidden(true)
    }
}

/// "Connect to your computer": the one thing to do before a computer is connected, and the page's one touch of the
/// accent besides a switch that is on. A row of words, as a settings action is, not a filled block.
private struct ConnectRow: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            SettingsRow {
                HStack(alignment: .center, spacing: 12) {
                    // before the space beside them, so at very large text the words have the whole row
                    SettingsLabel(title: S.connectComputer, symbol: "link", color: Theme.accent).layoutPriority(1)
                    Spacer(minLength: 8)
                    SettingsChevron()
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("settings-connect")
    }
}

/// Which computer, and how the two stand: a neutral tile with the computer on it and a small mark for how things are
/// (as Home's button has), its name, and the status in the same words as everywhere else. In a row it reads from the
/// leading edge; `centered`, at the top of the computer's own page, it is larger and in the middle. Before a computer
/// is connected it says so, and what connecting gives.
private struct ComputerSummary: View {
    let status: ConnectionStatus
    let name: String?
    var centered = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let large = typeSize.isAccessibilitySize
        if centered && !large {
            VStack(alignment: .center, spacing: 12) {
                tile(72)
                words(alignment: .center)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
        } else {
            HStack(alignment: .center, spacing: 14) {
                // at very large text the words have the row
                if !large { tile(44) }
                words(alignment: .leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
        }
    }

    /// a neutral tile, as every row's; the mark on it says how the two stand, as Home's button does
    private func tile(_ size: CGFloat) -> some View {
        IconTile(symbol: status == .notPaired ? "iphone" : "laptopcomputer", size: size)
            .overlay(alignment: .bottomTrailing) {
                if let mark {
                    Image(systemName: mark.symbol)
                        .font(.system(size: size * 0.34, weight: .semibold))
                        .foregroundStyle(mark.color)
                        .background(centered ? Theme.bg : Theme.card, in: Circle())
                        .offset(x: 5, y: 5)
                        .accessibilityHidden(true)
                }
            }
    }

    private func words(alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 3) {
            if status == .notPaired {
                Text(S.onPhoneOnly)
                    .font(centered ? .title3.weight(.semibold) : .headline)
                    .foregroundStyle(Theme.ink)
                Text(S.connectFooter)
                    .font(.footnote)
                    .foregroundStyle(Theme.muted)
            } else {
                Text(name ?? S.computer)
                    .font(centered ? .title3.weight(.semibold) : .headline)
                    .foregroundStyle(Theme.ink)
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    Group {
                        if typeSize.isAccessibilitySize {
                            // each part on its own line, every word whole
                            StatusLines(parts: status.labelParts(now: context.date))
                        } else {
                            Text(status.label(now: context.date))
                        }
                    }
                    .font(.footnote)
                    .foregroundStyle(isError ? Theme.danger : Theme.muted)
                }
            }
        }
        .multilineTextAlignment(alignment == .center ? .center : .leading)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// The small mark on the computer's tile: none before one is connected or while the two are busy.
    private var mark: (symbol: String, color: Color)? {
        if status.isBusy { return nil }
        switch status {
        case .notPaired: return nil
        case .connected: return ("checkmark.circle.fill", Theme.live)
        case .error: return ("exclamationmark.circle.fill", Theme.danger)
        default: return ("minus.circle.fill", Theme.muted)
        }
    }

    private var isError: Bool { if case .error = status { true } else { false } }
}

/// A row's small symbol in its grey tile; the computer's is the same tile, larger.
private struct IconTile: View {
    let symbol: String
    var size: CGFloat = 30

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.5, weight: .medium))
            .foregroundStyle(Theme.written)
            .frame(width: size, height: size)
            .background(Theme.control, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
            .accessibilityHidden(true)
    }
}
