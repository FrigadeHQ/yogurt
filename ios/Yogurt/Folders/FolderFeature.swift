import Foundation
import YogurtKit

/// The one switch for folders on the phone: seen, made, changed and deleted here, and kept the same on the computer.
/// On in every build. A debug build can be launched with `-phoneFolders NO` to see the app without them: then no
/// folder screen exists and every screen shows the computer's folders the way it did before.
enum FolderFeature {
    static let defaultsKey = "phoneFolders"

    static let isOn: Bool = {
        #if DEBUG
        if UserDefaults.standard.object(forKey: defaultsKey) != nil { return UserDefaults.standard.bool(forKey: defaultsKey) }
        #endif
        return true
    }()

    /// What a meeting's row on Home says about its folders: nothing, in every build, as the filters above the list
    /// are where folders are. A debug build can be launched with `-rowFolders dot` (a quiet dot per folder at the
    /// row's trailing edge) or `-rowFolders inline` (each folder by name at the end of the quiet line) to compare.
    static let rowFolders: RowFolders = {
        #if DEBUG
        return RowFolders(setting: UserDefaults.standard.string(forKey: "rowFolders"))
        #else
        return RowFolders.standard
        #endif
    }()

    /// Earlier builds kept the folders made on the phone in this file beside the meetings. What it holds joins the
    /// queue for the computer once, and the file goes.
    @MainActor static func moveOldFile(in library: Library) {
        guard isOn else { return }
        library.store.moveOldFolders(from: library.folder.appending(path: "folders.json"))
    }
}

/// Folders as the screens ask for them. Every read is empty with the feature off.
extension AppModel {
    /// Every folder to show: the computer's in its order, with changes made here and not yet sent laid over, then the
    /// ones made here that it doesn't have yet.
    func phoneFolders() -> [Folder] {
        guard FolderFeature.isOn else { return [] }
        return store.shownFolders()
    }

    /// The folders one meeting is in, in the order `phoneFolders` lists them.
    func phoneFolders(of meetingId: String) -> [Folder] {
        guard FolderFeature.isOn else { return [] }
        let ids = store.shownMemberships()[meetingId] ?? []
        return phoneFolders().filter { ids.contains($0.id) }
    }

    /// Every meeting's folders in a few reads, for the list.
    func phoneFoldersByMeeting() -> [String: [Folder]] {
        guard FolderFeature.isOn else { return [:] }
        let folders = phoneFolders()
        var out: [String: [Folder]] = [:]
        for (meeting, ids) in store.shownMemberships() {
            let shown = folders.filter { ids.contains($0.id) }
            if !shown.isEmpty { out[meeting] = shown }
        }
        return out
    }

    /// Home's list: every meeting, the Trash, or one folder's meetings, newest first.
    func meetings(inFolder folderId: String?, trashed: Bool) -> [Meeting] {
        guard FolderFeature.isOn, let folderId else { return store.meetings(folder: folderId, trashed: trashed) }
        let members = store.shownMemberships()
        return store.meetings(trashed: trashed).filter { members[$0.id]?.contains(folderId) == true }
    }

    /// How many meetings each folder holds, not counting the Trash (as the computer counts them).
    func folderCounts() -> [String: Int] {
        guard FolderFeature.isOn else { return [:] }
        return (try? store.shownFolderCounts()) ?? [:]
    }

    /// The folders a question can be asked about: the ones the computer has, under the name they show by here.
    func askFolders() -> [Folder] {
        guard FolderFeature.isOn else { return store.folders() }
        return store.shownFolders(includingLocal: false)
    }

    /// Only a computer that already takes folder changes can receive them on the next connection.
    var folderChangesWait: Bool {
        guard engine.takesFolderEdits == true else { return false }
        if case .connected = engine.status { return false }
        return store.pendingOps().contains { $0.op.kind.isFolderEdit }
    }

    /// What the question before deleting a folder says under its title: with a computer paired, that the folder goes
    /// there too.
    var deleteFolderBody: String { engine.status.isPaired ? S.deleteFolderEverywhere : S.deleteFolderBody }

    func createFolder(name: String, appearance: FolderAppearance) throws -> Folder {
        let made = try store.createFolder(name: name, appearance: appearance)
        folderChanged()
        return made
    }

    /// The name and look from the edit screen, saved over what the folder had.
    func saveFolder(_ folder: Folder, name: String, appearance: FolderAppearance) throws {
        try store.changeFolder(folder.id, name: Folder.name(name) == folder.name ? nil : name,
                               appearance: appearance == folder.appearance ? nil : appearance)
        folderChanged()
    }

    func deleteFolder(_ folder: Folder) throws {
        try store.deleteFolder(folder.id)
        folderChanged()
    }

    /// A change to a folder is queued: show it everywhere now, and send it if the computer is in reach.
    private func folderChanged() {
        edited()
        Task { await engine.syncNow() }
    }

    /// A meeting filed in a new folder goes to the computer after the folder.
    @discardableResult
    func setFolder(_ folder: Folder, holds: Bool, meeting meetingId: String) throws -> String? {
        let note = try send(Op(kind: holds ? .addToFolder : .removeFromFolder, meetingId: meetingId, folderId: folder.id))
        return engine.takesFolderEdits == true ? note : nil
    }

    #if DEBUG
    /// For captures, made once. `-seedPhoneFolders YES`: "Ideas" with the newest meeting in it, and "Later", empty.
    /// `-seedPhoneFolders <n>` (2 or more): those and then others, their names of mixed length and one of them
    /// long, until there are n folders in all, the ones already there counted.
    func seedPhoneFolders() {
        let d = UserDefaults.standard
        // a number such as "6" reads as false through bool(forKey:), so take either form
        guard FolderFeature.isOn, d.bool(forKey: "seedPhoneFolders") || d.integer(forKey: "seedPhoneFolders") > 0 else { return }
        let asked = d.integer(forKey: "seedPhoneFolders")
        let seeds: [(name: String, icon: FolderIcon, color: FolderColor)] = [
            ("Ideas", .lightbulb, .rose), ("Later", .clock, .teal), ("Customer interviews", .message, .blue),
            ("Ops", .flag, .amber), ("Reading list", .book, .green), ("Q3", .target, .orange), ("Offsite", .plane, .violet),
        ]
        let there = phoneFolders()
        var count = there.count
        var made = false
        for (index, seed) in seeds.enumerated() {
            // a number asks for that many folders in all; YES, for the first two
            guard asked > 1 ? count < asked : index < 2 else { break }
            if there.contains(where: { $0.name == seed.name }) { continue }
            guard let folder = try? store.createFolder(name: seed.name, appearance: FolderAppearance(icon: seed.icon, color: seed.color))
            else { continue }
            count += 1
            made = true
            if index == 0, let newest = store.meetings().first {
                try? store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: newest.id, folderId: folder.id)))
            }
        }
        if made { folderChanged() }
    }
    #endif
}
