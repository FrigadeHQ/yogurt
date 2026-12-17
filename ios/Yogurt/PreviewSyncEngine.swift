#if DEBUG
import Foundation
import YogurtKit

/// DEBUG only: "Try with sample meetings" and screenshots. Never touches the network. With sample meetings loaded it acts
/// like a connected computer, taking queued edits as the desktop would, so every screen can be tried for real.
@MainActor @Observable
final class PreviewSyncEngine: SyncEngineProtocol {
    private(set) var status: ConnectionStatus
    private(set) var discovered: [DiscoveredDesktop]
    private(set) var revision = 0
    @ObservationIgnored private let store: Store

    static let sampleKey = "previewSampleMeetings"
    static let computerName = "MacBook"
    /// a pretend computer for checking the pairing screen (DEBUG launch argument -previewComputer YES)
    static let demoComputer = DiscoveredDesktop(id: "preview", name: computerName, pairing: true)

    var showingSamples: Bool { UserDefaults.standard.bool(forKey: Self.sampleKey) }

    /// The pretend computer takes changes to folders, unless launched as an older one (`-previewOldComputer YES`).
    var takesFolderEdits: Bool? {
        guard showingSamples else { return nil }
        return !UserDefaults.standard.bool(forKey: "previewOldComputer")
    }

    init(store: Store, discovered: [DiscoveredDesktop] = []) {
        self.store = store
        self.discovered = discovered
        status = UserDefaults.standard.bool(forKey: Self.sampleKey) ? .connected(Self.computerName, syncing: nil) : .notPaired
    }

    func loadSamples() {
        try? store.apply(SampleData.changes(), cursor: 1)
        UserDefaults.standard.set(true, forKey: Self.sampleKey)
        status = .connected(Self.computerName, syncing: nil)
        revision += 1
    }

    /// For screenshots of the pill (DEBUG launch argument -previewStatus).
    /// With `hold`, the status stays: the pretend computer doesn't come back into reach when an edit asks to sync.
    func show(_ status: ConnectionStatus, hold: Bool = false) {
        self.status = status
        held = hold
    }
    @ObservationIgnored private var held = false
    func showDiscovered(_ desktops: [DiscoveredDesktop]) { discovered = desktops }

    func pair(with desktop: DiscoveredDesktop, code: String) async throws {
        try await Task.sleep(for: .milliseconds(700))
        guard desktop.id == Self.demoComputer.id, code == "123456" else { throw PreviewError.wrongCode }
        loadSamples()
    }

    func syncNow() async {
        guard showingSamples, !held else { return }
        let ops = store.pendingOps()
        status = .connected(Self.computerName, syncing: max(ops.count, 1))
        try? await Task.sleep(for: .milliseconds(ops.isEmpty ? 900 : 250))
        for pending in ops { takeAsDesktop(pending) }
        status = .connected(Self.computerName, syncing: nil)
        revision += 1
    }

    func unpair() {
        try? store.resetForNewEpoch()
        UserDefaults.standard.set(false, forKey: Self.sampleKey)
        status = .notPaired
        revision += 1
    }

    func ask(_ question: String, scope: AskScope?) async throws -> RemoteAnswer {
        try await Task.sleep(for: .milliseconds(600))
        // -previewAskFails YES: the pretend computer doesn't answer, to see this iPhone step in
        if UserDefaults.standard.bool(forKey: "previewAskFails") { throw AskError.noAnswer }
        // the phone's own passage search, so the sample answer's sources really match the question
        let found = LocalAsk.passages(for: question, scope: scope, in: store).prefix(2)
        let sources = found.map { RemoteAnswer.Source(meetingId: $0.meetingId, title: $0.title, atMs: $0.atMs, text: $0.text) }
        let answer = sources.isEmpty ? "These are sample meetings, so this is a sample answer."
            : "These are sample meetings, so this is a sample answer. It draws on **\(sources[0].title)** [1]"
                + (sources.count > 1 ? " and **\(sources[1].title)** [2]." : ".")
        return RemoteAnswer(answer: answer, sources: Array(sources))
    }

    /// Applies an edit the way the desktop would, then sends the records back as a pull would.
    private func takeAsDesktop(_ pending: PendingOp) {
        let op = pending.op
        if op.kind.isFolderEdit {
            // an older computer doesn't take these: they wait
            if takesFolderEdits == true { takeFolderEdit(pending) }
            return
        }
        guard var m = store.meeting(op.meetingId) else { try? store.markSent(pending.id); return }
        var records: [[String: Any]] = []
        switch op.kind {
        case .setMine:
            let text = op.text ?? ""
            let summary: Any = store.notes(m.id)?.summary ?? NSNull()
            records.append(["entity": "notes", "id": m.id, "record": [
                "meetingId": m.id, "mine": text, "summary": summary, "mineHash": notesHash(text),
            ] as [String: Any]])
        case .rename:
            m.title = op.title ?? m.title
            records.append(meetingRecord(m))
        case .trash, .restore:
            m.trashedAt = op.kind == .trash ? Date() : nil
            records.append(meetingRecord(m))
        case .addToFolder, .removeFromFolder:
            guard let folder = op.folderId else { break }
            if !store.folders().contains(where: { $0.id == folder }) {
                // a folder still waiting to be made (the pretend computer is an older one): the meeting waits behind
                // it. A folder that is gone: the change is dropped.
                if store.pendingOps().contains(where: { $0.op.kind == .createFolder && $0.op.folderId == folder }) { return }
                break
            }
            var ids = store.meetings(folder: folder).map(\.id).filter { $0 != m.id }
            if op.kind == .addToFolder { ids.insert(m.id, at: 0) }
            records.append(["entity": "folderMembers", "id": folder, "record": ["folderId": folder, "meetingIds": ids]])
        case .createFolder, .renameFolder, .setFolderAppearance, .deleteFolder:
            break
        }
        if let data = try? JSONSerialization.data(withJSONObject: records),
           let changes = try? JSONDecoder().decode([Change].self, from: data) {
            try? store.apply(changes, cursor: store.cursor + 1)
        }
        try? store.markSent(pending.id)
    }

    /// A folder made, changed or deleted on the phone, taken as the computer would. Its list is by name (nobody has
    /// dragged the pretend computer's folders), and every folder comes back with its place in it.
    private func takeFolderEdit(_ pending: PendingOp) {
        let op = pending.op
        var folders = store.folders()
        var records: [[String: Any]] = []
        if let id = op.folderId {
            let index = folders.firstIndex { $0.id == id }
            switch op.kind {
            case .createFolder:
                if index == nil, let name = op.name {
                    folders.append(Folder(id: id, name: name, createdAt: pending.createdAt,
                                          appearance: FolderAppearance(icon: op.icon ?? .folder, color: op.color ?? .default)))
                }
            case .renameFolder:
                if let index, let name = op.name { folders[index].name = name }
            case .setFolderAppearance:
                if let index, let icon = op.icon, let color = op.color { folders[index].appearance = FolderAppearance(icon: icon, color: color) }
            case .deleteFolder:
                if let index {
                    folders.remove(at: index)
                    records.append(["entity": "folder", "id": id, "deleted": true])
                    records.append(["entity": "folderMembers", "id": id, "deleted": true])
                }
            default:
                break
            }
        }
        folders.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        for (position, folder) in folders.enumerated() {
            records.append(["entity": "folder", "id": folder.id, "record": [
                "id": folder.id, "name": folder.name, "createdAt": ms(folder.createdAt),
                "icon": folder.appearance.icon.rawValue, "color": folder.appearance.color.rawValue, "position": position,
            ] as [String: Any]])
        }
        if let data = try? JSONSerialization.data(withJSONObject: records),
           let changes = try? JSONDecoder().decode([Change].self, from: data) {
            try? store.apply(changes, cursor: store.cursor + 1)
        }
        try? store.markSent(pending.id)
    }

    private func meetingRecord(_ m: Meeting) -> [String: Any] {
        let attendees: [[String: Any]] = m.attendees.map { a in
            ["name": a.name as Any? ?? NSNull(), "email": a.email as Any? ?? NSNull()]
        }
        var record: [String: Any] = ["id": m.id, "title": m.title, "startedAt": ms(m.startedAt), "attendees": attendees]
        record["endedAt"] = m.endedAt.map(ms) ?? NSNull()
        record["app"] = m.app ?? NSNull()
        record["trashedAt"] = m.trashedAt.map(ms) ?? NSNull()
        record["language"] = m.language ?? NSNull()
        return ["entity": "meeting", "id": m.id, "record": record]
    }

    enum PreviewError: Error { case wrongCode }
}

private func ms(_ d: Date) -> Double { (d.timeIntervalSince1970 * 1000).rounded() }
#endif
