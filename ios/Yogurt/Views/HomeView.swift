import SwiftUI
import YogurtKit

enum Route: Hashable {
    case meeting(String)
    /// a meeting's transcript, scrolled to this moment (ms)
    case transcript(String, Int)
    /// a meeting's transcript where it says this (an Ask answer's claim from the notes); the notes when it doesn't
    case cited(String, String)
    case search
    /// Settings, a screen of its own with the way back at the top
    case settings
    /// a page under Settings
    case settingsPage(SettingsPage)
}

/// What the Ask sheet opens with: the meeting it is about (from a note), and a question to ask right away (from Search).
struct AskRequest: Identifiable {
    let id = UUID()
    var meetingId: String? = nil
    var question: String? = nil
}

/// Meetings by day, newest first, with Record and Ask at the thumb.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.undoManager) private var undoManager
    @State private var path: [Route] = []
    @State private var filter = MeetingFilter.all
    @State private var trashNotice: (id: UUID, text: String)?
    @State private var showConnect = false
    /// the computer's card, which the sync glyph opens
    @State private var showSync = false
    /// Ask, as a sheet over wherever you are
    @State private var asking: AskRequest?
    /// folders on the phone: the picker a row's long press opens, and the folders list
    @State private var folderPick: FolderPick?
    @State private var showFolders = false
    @State private var folderFromCard: String?
    /// a new folder, or one the folder row's menu picked to change or to delete
    @State private var folderDraft: FolderDraft?
    @State private var folderToDelete: Folder?
    @AccessibilityFocusState private var recordFocused: Bool
    @State private var showRecord = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack(path: $path) {
            list
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case .meeting(let id): NoteView(meetingId: id, trashed: didTrash, ask: askAbout)
                    case .transcript(let id, let atMs): NoteView(meetingId: id, atMs: atMs, trashed: didTrash, ask: askAbout)
                    case .cited(let id, let claim): NoteView(meetingId: id, claim: claim, trashed: didTrash, ask: askAbout)
                    case .search:
                        SearchView(open: { path.append(.meeting($0)) }, ask: { asking = AskRequest(question: $0) })
                            .id(model.storeFolder)
                    case .settings:
                        SettingsView(open: { path.append(.settingsPage($0)) })
                    case .settingsPage(let page):
                        // unpairing leaves Settings altogether, as it always has
                        SettingsDetail(page: page, leave: { path = [] })
                    }
                }
        }
        .overlay(alignment: .bottom) {
            if let trashNotice { NoteToast(text: trashNotice.text) }
        }
        .task(id: trashNotice?.id) {
            guard trashNotice != nil else { return }
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            withAnimation { trashNotice = nil }
        }
        .sheet(isPresented: $showConnect) { ConnectSheet() }
        .modalCard(isPresented: $showSync) { close in
            SyncSheet(settings: openSettings, close: close)
        }
        .sheet(item: $asking) { request in
            // at very large text half a screen can't hold the top, the questions and the question box: full height
            AskView(meetingId: request.meetingId, searchQuestion: request.question, open: openFromAsk)
                .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.medium, .large])
                .presentationDragIndicator(.visible)
        }
        // folders on the phone: their sheets; a folder tapped in the list shows its meetings here
        .modifier(HomeFolderSheets(picking: $folderPick, showFolders: $showFolders, editing: $folderDraft,
                                   deleting: $folderToDelete) { folderFromCard = $0 })
        .onChange(of: showFolders) { _, showing in
            guard !showing, let folderFromCard else { return }
            pickFilter(.folder(folderFromCard))
            self.folderFromCard = nil
        }
        .fullScreenCover(isPresented: $showRecord) {
            RecordView(saved: { path.append(.meeting($0)) }, preview: previewRecording)
        }
        .onAppear(perform: applyLaunch)
        // recordings a crash left behind, and notes not written yet
        .task(id: phase) {
            if phase == .active {
                await openRecording()
                await PhoneDrafts.shared.resume(model: model)
            }
        }
        .task(id: RecordingNavigation.shared.recordingID) { await openRecording() }
        // Shortcuts, the Action Button or the Record control: Record asked for, or a recording started out of sight
        .task(id: RecordingNavigation.shared.recordAsked) { await openRecording() }
        .task(id: model.recording?.id) { await openRecording() }
    }

    private var previewRecording: Bool {
        #if DEBUG
        return RecordingController.active == nil && UserDefaults.standard.bool(forKey: "previewRecording")
        #else
        return false
        #endif
    }

    private func openRecording() async {
        guard phase == .active else { return }
        guard let destination = await RecordingNavigation.shared.destination(model: model) else { return }
        showConnect = false
        showSync = false
        asking = nil
        folderPick = nil
        folderFromCard = nil
        showFolders = false
        folderDraft = nil
        folderToDelete = nil
        switch destination {
        case .live: showRecord = true
        case .saved(let id): path = [.meeting(id)]
        }
    }

    private var list: some View {
        let _ = model.revision
        let folders = model.store.folders()
        let hasTrash = model.store.hasTrashedMeetings
        // folders on the phone: with them off both lists are empty and `known` is the computer's folders, as before
        let phoneFolders = model.phoneFolders()
        let inFolders = model.phoneFoldersByMeeting()
        // what a row says about them: nothing, as the filter row is where folders are (a debug launch can ask for more)
        let rowFolders = FolderFeature.rowFolders
        let known = FolderFeature.isOn ? phoneFolders.map(\.id) : folders.map(\.id)
        let shown: MeetingFilter = switch filter {
        case .trash where !hasTrash: .all
        case .folder(let id) where !known.contains(id): .all
        default: filter
        }
        let meetings = model.meetings(inFolder: shown.folderID, trashed: shown == .trash)
        let recordingID = RecordingController.active?.id
        let filed = !FolderFeature.isOn && shown == .all ? folderMap(folders) : [:]
        let recordings = Dictionary(model.store.localRecordings().map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        // nothing to list, but meetings are still coming from the computer: the sync line stands where "nothing here" would
        let stillComing = meetings.isEmpty && shown != .trash
            && model.engine.status.meetingsStillComing(holdsMeetings: shown != .all && !model.store.meetings().isEmpty)
        // a List, not a stack: it gives every meeting the standard swipe to the Trash
        return List {
            Group {
                if FolderFeature.isOn {
                    // folders on the phone: the same quiet row, each folder with its dot. This is where a folder is
                    // made (also the first), changed and deleted, and the way to the list, so it is there as soon as
                    // there is a meeting to put in one; an empty Home stays empty
                    if !phoneFolders.isEmpty || hasTrash || !meetings.isEmpty {
                        HomeFolderRow(folders: phoneFolders, hasTrash: hasTrash, selected: shown.folderID, trashSelected: shown == .trash,
                                      awaitingPick: folderFromCard != nil,
                                      pickAll: { pickFilter(.all) }, pickFolder: { pickFilter(.folder($0)) },
                                      pickTrash: { pickFilter(.trash) }, manage: { showFolders = true },
                                      create: { folderDraft = FolderDraft() },
                                      edit: { folder, rename in folderDraft = FolderDraft(folder: folder, rename: rename) },
                                      delete: { folderToDelete = $0 })
                            .padding(.top, 2)
                            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                    }
                } else if !folders.isEmpty || hasTrash {
                    // no animation: the list below is a different list, and animating the swap slid every title and day
                    FolderFilter(folders: folders, hasTrash: hasTrash, selected: shown) { picked in filter = picked }
                    .padding(.top, 2)
                    .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                }
                if stillComing {
                    StatusPill(status: model.engine.status, action: openSettings)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 120)
                        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                } else if meetings.isEmpty {
                    EmptyMeetings(inFolder: shown.folderID != nil,
                                  folderName: phoneFolders.first(where: { $0.id == shown.folderID })?.name)
                        .padding(.top, 120)
                        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                } else {
                    ForEach(days(meetings), id: \.label) { day in
                        DayHeader(label: day.label, detail: day.meetings.first.flatMap { Format.dayDetail($0.startedAt) })
                            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                        ForEach(day.meetings) { m in
                            // a button, not a NavigationLink: inside a List that would add a chevron the design has no room for
                            Button { path.append(.meeting(m.id)) } label: {
                                MeetingRow(meeting: m, folders: filed[m.id] ?? [],
                                           detail: recordedDetail(m, recordings), status: recordedStatus(m, recordings),
                                           metaFolders: rowFolders.named(inFolders[m.id] ?? [], listFolder: shown.folderID),
                                           dotFolders: rowFolders.dots(inFolders[m.id] ?? [], listFolder: shown.folderID))
                            }
                            .buttonStyle(RowButtonStyle())
                            // folders on the phone: a long press offers Add to folder
                            .modifier(FolderRowMenu(on: m.trashedAt == nil) { folderPick = FolderPick(meetingId: m.id) })
                            .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
                            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                if m.canMoveToTrash(recordingID: recordingID) {
                                    Button(role: .destructive) { trash(m.id) } label: { Label(S.trash, systemImage: "trash") }
                                }
                            }
                        }
                    }
                }
                // how sync stands is not a line of the list: it is the glyph beside the buttons at the top
            }
            .listRowSeparator(.hidden)
            .listRowBackground(Theme.bg)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .onChange(of: shown) { _, value in filter = value }
        .scrollIndicators(.hidden)
        .background(Theme.bg)
        .refreshable { await model.engine.syncNow() }
        .homeHeader { header }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            recordBar
                .padding(.top, 16)
                .frame(maxWidth: .infinity)
                .background {
                    LinearGradient(stops: [.init(color: Theme.bg.opacity(0), location: 0),
                                           .init(color: Theme.bg, location: 0.4)],
                                   startPoint: .top, endPoint: .bottom)
                        .ignoresSafeArea(edges: .bottom)
                        .allowsHitTesting(false)
                }
        }
        // another folder is another list: it is swapped in place, with nothing sliding to its new spot
        .animation(nil, value: shown)
    }

    /// Not paired: the pairing screen. Paired: the computer's card (its name, how things stand, Sync now, Settings).
    private func openDevices() {
        if model.engine.status.isPaired { showSync = true } else { showConnect = true }
    }

    /// Settings is a screen of its own, pushed over Home with the way back at its top.
    private func openSettings() {
        if path.last != .settings { path.append(.settings) }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            if folderTitle != nil {
                // a folder's name is one line beside the buttons, however long: the header keeps the height it has
                // for "Meetings", so picking a folder moves nothing under it
                HStack {
                    title
                    Spacer(minLength: 8)
                    tools.fixedSize()
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack {
                        title.fixedSize()
                        Spacer(minLength: 8)
                        tools.fixedSize()
                    }
                    // the title has the line to itself: whole, at the largest text size it fits, never hyphenated
                    VStack(alignment: .leading, spacing: 0) {
                        WholeWords(text: S.meetings)
                            .font(Theme.Typo.screenTitle)
                            .foregroundStyle(Theme.heading)
                            .accessibilityAddTraits(.isHeader)
                        tools
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .padding(.bottom, 6)
        .background(Theme.bg)
    }

    private var title: some View {
        Text(folderTitle ?? S.meetings)
            .font(Theme.Typo.screenTitle)
            .foregroundStyle(Theme.heading)
            .lineLimit(folderTitle == nil ? nil : 1)
            .accessibilityAddTraits(.isHeader)
    }

    /// Folders on the phone: a folder's page is this list under the folder's name.
    private var folderTitle: String? {
        guard FolderFeature.isOn, case .folder(let id) = filter else { return nil }
        return model.phoneFolders().first(where: { $0.id == id })?.name
    }

    /// No animation: the list below is a different list, and animating the swap slid every title and day header.
    private func pickFilter(_ picked: MeetingFilter) {
        filter = picked
    }

    /// Three round buttons alike: the computer, search and settings.
    private var tools: some View {
        HStack(spacing: 4) {
            SyncedDevicesButton(status: model.engine.status, action: openDevices)
            RoundIconButton(symbol: "magnifyingglass", label: S.search) { path.append(.search) }
            RoundIconButton(symbol: "gearshape", label: S.settings, action: openSettings)
                .accessibilityIdentifier("home-settings")
        }
    }

    /// The wide Record bar, with Ask beside it.
    private var recordBar: some View {
        HStack(spacing: 10) {
            Button { showRecord = true } label: {
                // one line, never broken inside the word: when it does not fit beside the mark (very large text, a
                // long language) it steps down to the largest text size that does, and the mark stands alone before
                // the word would be cut
                ViewThatFits(in: .horizontal) {
                    recordWords
                    recordWords.dynamicTypeSize(...DynamicTypeSize.accessibility4)
                    recordWords.dynamicTypeSize(...DynamicTypeSize.accessibility3)
                    recordWords.dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    recordWords.dynamicTypeSize(...DynamicTypeSize.accessibility1)
                    recordWords.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    recordWords.dynamicTypeSize(...DynamicTypeSize.large)
                    RecordingMark(size: 26, ink: Theme.onAccent).accessibilityHidden(true)
                }
            }
            .buttonStyle(RecordBarStyle())
            .accessibilityLabel(S.record)
            .background {
                RecordRevealAnchor(available: path.isEmpty && !showConnect && !showRecord) {
                    recordFocused = true
                }
            }
            .accessibilityFocused($recordFocused)
            .accessibilityIdentifier("record")
            RoundIconButton(symbol: "bubble.left", label: S.ask, size: Theme.Size.largeRoundButton) { asking = AskRequest() }
                .accessibilityIdentifier("ask")
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
    }

    /// The mark and "Record", on one line at whatever size they are given.
    private var recordWords: some View {
        HStack(spacing: 9) {
            RecordingMark(size: 26, ink: Theme.onAccent).accessibilityHidden(true)
            Text(S.record).lineLimit(1)
        }
        .fixedSize()
    }

    /// Ask from a note: about that meeting first.
    private func askAbout(_ meetingId: String) {
        asking = AskRequest(meetingId: meetingId)
    }

    /// A source or Search tapped in the Ask sheet: the sheet goes, and it opens on the stack underneath.
    private func openFromAsk(_ route: Route) {
        asking = nil
        path.append(route)
    }

    /// In place of who was there, for a recording made on this iPhone or Apple Watch that names nobody: "Voice note",
    /// and that it still waits for the computer.
    private func recordedDetail(_ m: Meeting, _ recordings: [String: LocalRecording]) -> String? {
        guard let rec = recordings[m.id], m.attendees.isEmpty else { return nil }
        let kind = rec.source == .watch ? S.recordedOnWatch : S.voiceNote
        let draft = model.store.notes(m.id)?.summarySource == .phoneDraft
        let paired = model.engine.status != .notPaired
        let unsent = rec.uploadedAt == nil && !model.store.audioDeleted(m.id)
        let waiting = draft && paired && unsent && !PhoneDrafts.shared.isWriting(m.id)
        return waiting ? "\(kind) · \(S.waitingForComputer)" : kind
    }

    /// At the right of a recording's row while its notes are being written.
    private func recordedStatus(_ m: Meeting, _ recordings: [String: LocalRecording]) -> String? {
        guard recordings[m.id] != nil, PhoneDrafts.shared.isWriting(m.id) else { return nil }
        return S.writingNotes
    }

    /// Computer folder labels in All meetings, in membership order.
    private func folderMap(_ folders: [Folder]) -> [String: [Folder]] {
        let byId = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return model.store.memberships().mapValues { $0.compactMap { byId[$0] } }
    }

    private func days(_ meetings: [Meeting]) -> [(label: String, meetings: [Meeting])] {
        var out: [(label: String, meetings: [Meeting])] = []
        for m in meetings {
            let label = Format.day(m.startedAt)
            if out.last?.label == label { out[out.count - 1].meetings.append(m) } else { out.append((label, [m])) }
        }
        return out
    }

    /// the swipe: to the Trash like the note's menu does, with Undo (shake) and a word when it waits for the computer
    private func trash(_ id: String) {
        do { try model.send(Op(kind: .trash, meetingId: id)) } catch { trashNotice = (UUID(), S.notSaved); return }
        didTrash(id)
    }

    private func didTrash(_ id: String) {
        if model.waitsToSync(id) { trashNotice = (UUID(), S.changeQueued) }
        if let undoManager {
            model.registerTrashUndo(id, with: undoManager) { [notice = $trashNotice] text in
                notice.wrappedValue = (UUID(), text)
            }
        }
    }

    private func applyLaunch() {
        #if DEBUG
        let d = UserDefaults.standard
        if let id = d.string(forKey: "openMeeting"), path.isEmpty {
            path = [d.object(forKey: "openAtMs") != nil ? .transcript(id, d.integer(forKey: "openAtMs")) : .meeting(id)]
        }
        if d.string(forKey: "openSearch") != nil, path.isEmpty { path = [.search] }
        if d.object(forKey: "openAsk") != nil, path.count <= 1 { asking = AskRequest(meetingId: path.isEmpty ? nil : d.string(forKey: "openMeeting")) }
        // `-openSettings YES`: the Settings screen; `-openSettingsPage computer|language`: that page under it
        if path.isEmpty {
            if let page = SettingsPage(setting: d.string(forKey: "openSettingsPage")) {
                path = [.settings, .settingsPage(page)]
            } else if d.bool(forKey: "openSettings") {
                path = [.settings]
            }
        }
        if d.bool(forKey: "openConnect") { showConnect = true }
        if d.bool(forKey: "openSync") { showSync = true }
        if d.bool(forKey: "openRecord") { showRecord = true }
        if let f = d.string(forKey: "openFolder") { filter = .folder(f) }
        if FolderFeature.isOn {
            model.seedPhoneFolders()
            if d.bool(forKey: "openFolders") { showFolders = true }
            // what the folder row opens: `-homeNewFolder YES`, `-homeEditFolder <name>`, `-homeDeleteFolder <name>`
            if d.bool(forKey: "homeNewFolder") { folderDraft = FolderDraft() }
            if let name = d.string(forKey: "homeEditFolder"), let folder = model.phoneFolders().first(where: { $0.name == name }) {
                folderDraft = FolderDraft(folder: folder)
            }
            if let name = d.string(forKey: "homeDeleteFolder"), let folder = model.phoneFolders().first(where: { $0.name == name }) {
                folderToDelete = folder
            }
            if let id = d.string(forKey: "openFolderPicker") { folderPick = FolderPick(meetingId: id) }
            if let name = d.string(forKey: "openFolderNamed"), let folder = model.phoneFolders().first(where: { $0.name == name }) {
                filter = .folder(folder.id)
            }
        }
        #endif
    }
}

struct IconButton: View {
    let symbol: String
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

private enum MeetingFilter: Equatable {
    case all, folder(String), trash

    var folderID: String? {
        if case .folder(let id) = self { return id }
        return nil
    }
}

private struct FolderFilter: View {
    let folders: [Folder]
    let hasTrash: Bool
    let selected: MeetingFilter
    let pick: (MeetingFilter) -> Void

    var body: some View {
        // the same row of chips as with folders on the phone
        ChipRow(revealFolder: selected.folderID) { room in
            chip(S.allMeetings, id: .all).wholeChip(in: room)
            ForEach(folders) { chip($0.name, id: .folder($0.id)).wholeChip(in: room).folderChip($0.id) }
            if hasTrash { chip(S.trash, id: .trash).wholeChip(in: room) }
        }
    }

    private func chip(_ name: String, id: MeetingFilter) -> some View {
        let on = selected == id
        return Button { pick(id) } label: {
            // quiet words in a row: only the one showing has a soft neutral fill, and the accent stays with Record
            Text(name)
            .lineLimit(1)
            .truncationMode(.tail)
            .font(.footnote.weight(.medium))
            .foregroundStyle(on ? Theme.ink : Theme.muted)
            .padding(.horizontal, 11)
            .padding(.vertical, 6)
            .frame(minHeight: 30)
            .background(on ? Theme.control : .clear, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Nothing here yet: one calm line. Record, right below, does the inviting.
struct EmptyMeetings: View {
    let inFolder: Bool
    /// folders on the phone: the folder showing, so the line can name it
    var folderName: String? = nil

    var body: some View {
        Text(folderName.map(S.nothingIn) ?? (inFolder ? S.emptyFolder : S.emptyHome))
            .font(.body)
            .foregroundStyle(Theme.muted)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 32)
            .accessibilityIdentifier("home-empty")
    }
}

/// Measures only the styled Record or Stop capsule, before its container adds outer padding.
struct RecordRevealAnchor: UIViewRepresentable {
    let available: Bool
    let focus: () -> Void
    func makeUIView(context: Context) -> RecordRevealTarget {
        let view = RecordRevealTarget()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        return view
    }
    func updateUIView(_ view: RecordRevealTarget, context: Context) {
        view.available = available
        view.focus = focus
    }
}

final class RecordRevealTarget: UIView {
    var available = false
    var focus: () -> Void = {}

    static func find(in overlay: UIWindow) -> RecordRevealTarget? {
        func find(_ view: UIView) -> RecordRevealTarget? {
            if let target = view as? RecordRevealTarget, target.frame(in: overlay) != nil { return target }
            for child in view.subviews { if let target = find(child) { return target } }
            return nil
        }
        for window in overlay.windowScene?.windows ?? [] where window !== overlay && window.windowLevel == .normal && !window.isHidden {
            window.layoutIfNeeded()
            if let target = find(window) { return target }
        }
        return nil
    }

    func frame(in overlay: UIWindow) -> CGRect? {
        guard available, let window, window.windowScene === overlay.windowScene else { return nil }
        var front = window.rootViewController
        while let presented = front?.presentedViewController { front = presented }
        // RecordView is a full-screen cover; only controls in the frontmost presentation can receive the reveal.
        guard let content = front?.view, isDescendant(of: content) else { return nil }
        var ancestor: UIView? = self
        while let view = ancestor {
            if view.isHidden || view.alpha <= 0.01 { return nil }
            ancestor = view.superview
        }
        let frame = convert(bounds, to: overlay)
        guard frame.width > 0, frame.height > 0, !frame.isInfinite, !frame.isNull,
              overlay.bounds.contains(frame) else { return nil }
        return frame
    }
}

private extension View {
    @ViewBuilder
    func homeHeader<Header: View>(@ViewBuilder content: () -> Header) -> some View {
        if #available(iOS 26, *) {
            safeAreaBar(edge: .top, content: content)
        } else {
            safeAreaInset(edge: .top, spacing: 0, content: content)
        }
    }
}
