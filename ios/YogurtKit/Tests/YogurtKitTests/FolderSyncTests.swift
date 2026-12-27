import Foundation
import Testing
@testable import YogurtKit

/// Two folders as a computer that syncs folders sends them: each with its icon, colour and place in its list.
private let twoFolders = """
[
  {"entity":"meeting","id":"m1","record":{"id":"m1","title":"Banana sync","startedAt":1000}},
  {"entity":"meeting","id":"m2","record":{"id":"m2","title":"Cherry review","startedAt":5000}},
  {"entity":"folder","id":"f1","record":{"id":"f1","name":"Fruit","createdAt":300,"icon":"star","color":"teal","position":1}},
  {"entity":"folder","id":"f2","record":{"id":"f2","name":"Zebra","createdAt":400,"icon":"folder","color":"default","position":0}},
  {"entity":"folderMembers","id":"f1","record":{"folderId":"f1","meetingIds":["m1"]}}
]
"""

private func syncedStore() throws -> Store {
    let store = try Store(url: tempStoreURL())
    try store.apply(changes(twoFolders), cursor: 5, epoch: "epoch-1")
    return store
}

/// A fresh folder for a folders file of the kind earlier builds kept.
private func tempFoldersURL() -> URL {
    tempStoreURL().deletingLastPathComponent().appendingPathComponent("folders.json")
}

/// Folders as the phone shows them: the computer's, with what was made and changed here and not yet sent laid over.
@Suite struct FolderSyncTests {
    // MARK: - What the computer sends

    @Test func aFolderComesWithItsIconColourAndTheComputersOrder() throws {
        let store = try syncedStore()
        // by place in the computer's list, not by name
        #expect(store.folders().map(\.name) == ["Zebra", "Fruit"])
        #expect(store.folders().map(\.appearance) == [.standard, FolderAppearance(icon: .star, color: .teal)])
        #expect(store.shownFolders() == store.folders())

        // the computer sends every folder again when the order changes
        try store.apply(changes("""
        [{"entity":"folder","id":"f1","record":{"id":"f1","name":"Fruit","createdAt":300,"icon":"star","color":"teal","position":0}},
         {"entity":"folder","id":"f2","record":{"id":"f2","name":"Zebra","createdAt":400,"icon":"heart","color":"rose","position":1}}]
        """), cursor: 7)
        #expect(store.folders().map(\.name) == ["Fruit", "Zebra"])
        #expect(store.folders().last?.appearance == FolderAppearance(icon: .heart, color: .rose))
    }

    @Test func anOlderComputersFoldersArePlainAndListedByName() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(pageOne), cursor: 7)
        try store.apply(changes(#"[{"entity":"folder","id":"f2","record":{"id":"f2","name":"apples","createdAt":400}}]"#), cursor: 8)
        #expect(store.folders().map(\.name) == ["apples", "Fruit"])
        #expect(store.folders().map(\.appearance) == [.standard, .standard])
    }

    @Test func anIconOrColourThisVersionDoesNotKnowIsPlain() throws {
        let store = try Store(url: tempStoreURL())
        try store.apply(changes(#"[{"entity":"folder","id":"f1","record":{"id":"f1","name":"Later","createdAt":1,"icon":"dragon","color":"gold","position":0}}]"#), cursor: 1)
        #expect(store.folders().map(\.appearance) == [.standard])
    }

    @Test func theLooksMatchTheComputers() {
        // the names the computer stores (app/src/shared/folderAppearance.ts), in its order
        #expect(FolderIcon.allCases.map(\.rawValue) == [
            "folder", "star", "heart", "flag", "bookmark", "briefcase", "users", "handshake", "message", "video", "calendar",
            "clock", "target", "lightbulb", "rocket", "code", "palette", "megaphone", "graduation", "book", "flask", "coffee",
            "house", "plane",
        ])
        #expect(FolderColor.allCases.map(\.rawValue) == ["default", "violet", "blue", "teal", "green", "amber", "orange", "rose"])
    }

    // MARK: - Changes made here, before the computer has them

    @Test func aFolderMadeHereShowsAtOnceAfterTheComputers() throws {
        let store = try syncedStore()
        let at = Date(timeIntervalSince1970: 1_700_000_000.4)
        let made = try store.createFolder(name: "  Apple \n ideas  ", appearance: FolderAppearance(icon: .rocket, color: .rose), at: at)

        #expect(made.name == "Apple ideas")
        #expect(made.appearance == FolderAppearance(icon: .rocket, color: .rose))
        // the computer takes a new folder's id only as a lowercase UUID
        #expect(made.id == made.id.lowercased())
        #expect(UUID(uuidString: made.id) != nil)
        #expect(store.pendingOps().first?.op == Op.createFolder(made.id, name: "Apple ideas", appearance: FolderAppearance(icon: .rocket, color: .rose), at: at))
        // still waiting to be sent: after the computer's, whatever its name
        #expect(store.shownFolders().map(\.name) == ["Zebra", "Fruit", "Apple ideas"])
        #expect(store.shownFolders().last == made)
        // nothing waiting is written into the computer's folders
        #expect(store.folders().map(\.id) == ["f2", "f1"])

        let later = try store.createFolder(name: "Aardvark")
        #expect(store.shownFolders().map(\.id) == ["f2", "f1", made.id, later.id])
    }

    @Test func aBlankNameMakesNoFolder() throws {
        let store = try syncedStore()
        #expect(throws: FolderEditError.blankName) { _ = try store.createFolder(name: " \n ") }
        #expect(store.pendingOps().isEmpty)
    }

    @Test func aNameIsOneLineOfAtMost200Units() {
        #expect(Folder.name("a\tb\n\nc") == "a b c")
        #expect(Folder.name(String(repeating: "x", count: 300)).utf16.count == 200)
        // an emoji is two units: it is kept whole or left out, never cut in half
        #expect(Folder.name(String(repeating: "x", count: 199) + "🙂") == String(repeating: "x", count: 199))
        #expect(Folder.name(" \n ") == "")
    }

    @Test func twoFoldersMayShareAName() throws {
        let store = try syncedStore()
        try store.createFolder(name: "Fruit")
        #expect(store.shownFolders().map(\.name) == ["Zebra", "Fruit", "Fruit"])
    }

    @Test func aRenameAndANewLookLieOverTheComputersFolder() throws {
        let store = try syncedStore()
        try store.changeFolder("f1", name: " Fruit  and veg ", appearance: nil)
        try store.changeFolder("f2", name: nil, appearance: FolderAppearance(icon: .heart, color: .green))

        let shown = store.shownFolders()
        // in the computer's order still
        #expect(shown.map(\.name) == ["Zebra", "Fruit and veg"])
        #expect(shown.map(\.appearance) == [FolderAppearance(icon: .heart, color: .green), FolderAppearance(icon: .star, color: .teal)])
        #expect(store.pendingOps().map(\.op.kind) == [.renameFolder, .setFolderAppearance])
        // what the computer sent is untouched
        #expect(store.folders().map(\.name) == ["Zebra", "Fruit"])
        #expect(store.folders().first?.appearance == .standard)
    }

    @Test func aNameAndALookSavedTogetherAreTwoChanges() throws {
        let store = try syncedStore()
        let look = FolderAppearance(icon: .lightbulb, color: .amber)
        try store.changeFolder("f1", name: "Ideas", appearance: look)
        #expect(store.pendingOps().map(\.op.kind) == [.renameFolder, .setFolderAppearance])
        #expect(store.shownFolders().last?.name == "Ideas")
        #expect(store.shownFolders().last?.appearance == look)
        // a blank name keeps the one it had
        try store.changeFolder("f1", name: "   ", appearance: nil)
        #expect(store.pendingOps().count == 2)
    }

    @Test func aFolderMadeHereCanBeChangedBeforeItIsSent() throws {
        let store = try syncedStore()
        let made = try store.createFolder(name: "Ideas")
        try store.changeFolder(made.id, name: "Better ideas", appearance: FolderAppearance(icon: .star, color: .blue))
        let shown = try #require(store.shownFolders().last)
        #expect(shown.id == made.id)
        #expect(shown.name == "Better ideas")
        #expect(shown.appearance == FolderAppearance(icon: .star, color: .blue))
        // in the order made: the folder, then what was done to it
        #expect(store.pendingOps().map(\.op.kind) == [.createFolder, .renameFolder, .setFolderAppearance])
    }

    @Test func aDeletedFolderIsGoneAtOnceAndItsMeetingsStay() throws {
        let store = try syncedStore()
        try store.deleteFolder("f1")
        #expect(store.shownFolders().map(\.id) == ["f2"])
        #expect(store.meetings().map(\.id) == ["m2", "m1"])
        // the computer's folder is still what the computer sent, until it answers
        #expect(store.folders().map(\.id) == ["f2", "f1"])

        let made = try store.createFolder(name: "Ideas")
        try store.deleteFolder(made.id)
        #expect(store.shownFolders().map(\.id) == ["f2"])
    }

    @Test func aMeetingPutInAFolderMadeAMomentAgoQueuesBehindTheFolder() throws {
        let store = try syncedStore()
        let made = try store.createFolder(name: "Ideas")
        try store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m2", folderId: made.id)))
        try store.enqueue(PendingOp(Op(kind: .removeFromFolder, meetingId: "m1", folderId: "f1")))

        #expect(store.pendingOps().map(\.op.kind) == [.createFolder, .addToFolder, .removeFromFolder])
        #expect(store.shownMemberships() == ["m1": [], "m2": [made.id]])
        // the computer's memberships are untouched
        #expect(store.memberships() == ["m1": ["f1"]])
    }

    // MARK: - After the computer has answered

    @Test func onceTheComputerHasTheFolderItsRecordIsWhatShows() throws {
        let store = try syncedStore()
        let made = try store.createFolder(name: "Apple ideas", appearance: FolderAppearance(icon: .rocket, color: .rose))
        let op = try #require(store.pendingOps().first)
        // the computer took it, and puts it where its own list has it
        try store.apply(changes("""
        [{"entity":"folder","id":"\(made.id)","record":{"id":"\(made.id)","name":"Apple ideas","createdAt":500,"icon":"rocket","color":"rose","position":0}},
         {"entity":"folder","id":"f2","record":{"id":"f2","name":"Zebra","createdAt":400,"icon":"folder","color":"default","position":2}},
         {"entity":"folder","id":"f1","record":{"id":"f1","name":"Fruit","createdAt":300,"icon":"star","color":"teal","position":1}}]
        """), cursor: 8)
        // with the change still queued, the folder shows once, as the computer's
        #expect(store.shownFolders().map(\.name) == ["Apple ideas", "Fruit", "Zebra"])
        try store.markSent(op.id)
        #expect(store.shownFolders().map(\.name) == ["Apple ideas", "Fruit", "Zebra"])
        #expect(store.shownFolders() == store.folders())
    }

    @Test func aChangeTheComputerDroppedEndsWithTheComputersFolderShowing() throws {
        let store = try syncedStore()
        try store.changeFolder("f1", name: "Renamed here", appearance: FolderAppearance(icon: .heart, color: .green))
        #expect(store.shownFolders().last?.name == "Renamed here")
        // the computer kept its own name and look (or the folder is gone there): the queued changes go, nothing else
        for op in store.pendingOps() { try store.markSent(op.id) }
        #expect(store.shownFolders().map(\.name) == ["Zebra", "Fruit"])
        #expect(store.shownFolders().last?.appearance == FolderAppearance(icon: .star, color: .teal))
    }

    // MARK: - The queue

    @Test func eachChangeEncodesAsItsWireBody() throws {
        func body(_ op: Op) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: JSONEncoder().encode(op)) as? [String: Any] ?? [:]
        }
        let at = Date(timeIntervalSince1970: 1_700_000_000.5)
        let look = FolderAppearance(icon: .rocket, color: .violet)

        // no meetingId in any of the four, and `at` a whole number of milliseconds
        let create = try body(Op.createFolder("f9", name: "Ideas", appearance: look, at: at))
        #expect(Set(create.keys) == ["kind", "folderId", "name", "icon", "color", "at"])
        #expect(create["kind"] as? String == "createFolder")
        #expect(create["folderId"] as? String == "f9")
        #expect(create["name"] as? String == "Ideas")
        #expect(create["icon"] as? String == "rocket")
        #expect(create["color"] as? String == "violet")
        #expect(create["at"] as? Int == 1_700_000_000_500)

        let rename = try body(Op.renameFolder("f9", to: "Plans", at: at))
        #expect(Set(rename.keys) == ["kind", "folderId", "name", "at"])
        #expect(rename["kind"] as? String == "renameFolder")
        #expect(rename["name"] as? String == "Plans")
        #expect(rename["at"] as? Int == 1_700_000_000_500)

        // the icon and the colour always go together
        let dress = try body(Op.setFolderAppearance("f9", to: look, at: at))
        #expect(Set(dress.keys) == ["kind", "folderId", "icon", "color", "at"])
        #expect(dress["kind"] as? String == "setFolderAppearance")
        #expect(dress["icon"] as? String == "rocket")
        #expect(dress["color"] as? String == "violet")

        let delete = try body(Op.deleteFolder("f9", at: at))
        #expect(Set(delete.keys) == ["kind", "folderId", "at"])
        #expect(delete["kind"] as? String == "deleteFolder")
        #expect(delete["folderId"] as? String == "f9")

        // a meeting put in a folder is what it always was
        let add = try body(Op(kind: .addToFolder, meetingId: "m1", folderId: "f9"))
        #expect(add as? [String: String] == ["kind": "addToFolder", "meetingId": "m1", "folderId": "f9"])
    }

    @Test func queuedFolderChangesSurviveReopen() throws {
        let url = tempStoreURL()
        let at = Date(timeIntervalSince1970: 1_700_000_000)
        var id = ""
        do {
            let store = try Store(url: url)
            id = try store.createFolder(name: "Ideas", appearance: FolderAppearance(icon: .flask, color: .orange), at: at).id
            try store.deleteFolder("f1", at: at)
        }
        let again = try Store(url: url)
        let ops = again.pendingOps().map(\.op)
        #expect(ops == [Op.createFolder(id, name: "Ideas", appearance: FolderAppearance(icon: .flask, color: .orange), at: at), Op.deleteFolder("f1", at: at)])
        #expect(ops.map(\.meetingId) == ["", ""])
        #expect(again.shownFolders().map(\.name) == ["Ideas"])
    }

    /// A meetings file as the version before folder sync left it, with one edit waiting in it.
    @Test func aFileFromBeforeFolderSyncKeepsItsQueueAndTakesFolderChanges() throws {
        let url = tempStoreURL()
        do {
            let old = try Database(url: url)
            for sql in [
                "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
                """
                CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
                  attendees TEXT NOT NULL, app TEXT, trashed_at INTEGER, language TEXT, source TEXT NOT NULL)
                """,
                "CREATE TABLE notes (meeting_id TEXT PRIMARY KEY, mine TEXT NOT NULL, summary TEXT, mine_hash TEXT NOT NULL, summary_source TEXT NOT NULL)",
                "CREATE TABLE segments (meeting_id TEXT NOT NULL, idx INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, speaker TEXT, text TEXT NOT NULL, PRIMARY KEY (meeting_id, idx))",
                "CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL)",
                "CREATE TABLE folder_members (folder_id TEXT NOT NULL, meeting_id TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (folder_id, meeting_id))",
                "CREATE INDEX folder_members_meeting ON folder_members (meeting_id)",
                "CREATE TABLE people (email TEXT PRIMARY KEY, display_name TEXT)",
                "CREATE TABLE pending_ops (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, created_at REAL NOT NULL, kind TEXT NOT NULL, meeting_id TEXT NOT NULL, folder_id TEXT, text TEXT, title TEXT, base_hash TEXT)",
                "CREATE TABLE op_aliases (old_id TEXT PRIMARY KEY, live_id TEXT NOT NULL, text TEXT NOT NULL)",
                "CREATE TABLE local_recordings (id TEXT PRIMARY KEY, started_at REAL NOT NULL, data TEXT NOT NULL)",
                "CREATE TABLE one_mic (meeting_id TEXT PRIMARY KEY)",
                "CREATE VIRTUAL TABLE search USING fts5 (meeting_id UNINDEXED, title, attendees, mine, summary, transcript, tokenize = 'unicode61 remove_diacritics 2')",
                "CREATE TABLE search_documents (rowid INTEGER PRIMARY KEY, meeting_id TEXT NOT NULL UNIQUE, title_key TEXT NOT NULL)",
                "CREATE TABLE search_attendees (meeting_id TEXT NOT NULL, person_key TEXT NOT NULL, name TEXT, domain TEXT, PRIMARY KEY (meeting_id, person_key))",
                "CREATE INDEX search_people ON search_attendees (person_key, meeting_id)",
                "CREATE INDEX search_companies ON search_attendees (domain, meeting_id)",
                "CREATE INDEX search_contact_email ON people (lower(trim(email)))",
                "CREATE INDEX active_meeting_dates ON meetings (started_at DESC, id) WHERE trashed_at IS NULL",
                "INSERT INTO folders (id, name, created_at) VALUES ('f1', 'Fruit', 300)",
                "INSERT INTO pending_ops (id, created_at, kind, meeting_id, folder_id) VALUES ('op-1', 10.5, 'addToFolder', 'm1', 'f1')",
                "PRAGMA user_version = 5",
            ] { try old.run(sql) }
        }
        let store = try Store(url: url)
        #expect(store.pendingOps().map(\.id) == ["op-1"])
        #expect(store.pendingOps().first?.op == Op(kind: .addToFolder, meetingId: "m1", folderId: "f1"))
        #expect(store.folders() == [Folder(id: "f1", name: "Fruit", createdAt: Date(timeIntervalSince1970: 0.3))])
        try store.changeFolder("f1", name: "Fruit and veg", appearance: nil)
        #expect(store.shownFolders().map(\.name) == ["Fruit and veg"])
        #expect(store.shownMemberships() == ["m1": ["f1"]])
        // and it opens again as the version it now is
        #expect(try Store(url: url).pendingOps().count == 2)
    }

    @Test func unpairingKeepsFoldersMadeHereAndDropsChangesToTheComputers() throws {
        let store = try syncedStore()
        let made = try store.createFolder(name: "Ideas")
        try store.changeFolder(made.id, name: "Better ideas", appearance: nil)
        try store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: made.id)))
        try store.changeFolder("f1", name: "Renamed here", appearance: nil)
        try store.deleteFolder("f2")
        // what unpairing would lose: the meeting put in a folder, and the two changes to the computer's folders
        #expect(store.unsentEdits() == 3)

        try store.forgetDesktop()
        // the folder made here is for whichever computer comes next; the rest went with the computer
        #expect(store.pendingOps().map(\.op.kind) == [.createFolder, .renameFolder])
        #expect(store.shownFolders().map(\.name) == ["Better ideas"])
        #expect(store.unsentEdits() == 0)
    }

    // MARK: - The folders file of earlier builds

    @Test func theOldFoldersFileIsMovedOnce() throws {
        let store = try syncedStore()
        let file = tempFoldersURL()
        try Data("""
        {"version":1,
         "made":[{"id":"aaaaaaaa-0000-4000-8000-000000000001","name":"Ideas","createdAt":1700000000000,"appearance":{"icon":"lightbulb","color":"rose"}},
                 {"id":"aaaaaaaa-0000-4000-8000-000000000002","name":"Later","createdAt":1700000001000,"appearance":{"icon":"dragon","color":"gold"}}],
         "members":{"aaaaaaaa-0000-4000-8000-000000000001":["m2","m1"]},
         "edited":{"f1":{"name":"Fruit and veg"},"f2":{"appearance":{"icon":"heart","color":"green"}}},
         "removed":["f2"]}
        """.utf8).write(to: file)

        store.moveOldFolders(from: file)

        let ops = store.pendingOps().map(\.op)
        #expect(ops.map(\.kind) == [.createFolder, .addToFolder, .addToFolder, .createFolder, .renameFolder, .setFolderAppearance])
        #expect(ops[0] == Op.createFolder("aaaaaaaa-0000-4000-8000-000000000001", name: "Ideas", appearance: FolderAppearance(icon: .lightbulb, color: .rose),
                                        at: Date(timeIntervalSince1970: 1_700_000_000)))
        // in the order they were added: the file listed the last one first
        #expect(ops[1...2].map(\.meetingId) == ["m1", "m2"])
        // a look this version doesn't know is the plain one
        #expect(ops[3] == Op.createFolder("aaaaaaaa-0000-4000-8000-000000000002", name: "Later", appearance: .standard,
                                        at: Date(timeIntervalSince1970: 1_700_000_001)))
        #expect(ops[4].folderId == "f1")
        #expect(ops[4].name == "Fruit and veg")
        #expect(ops[5].folderId == "f2")
        #expect(ops[5].icon == FolderIcon.heart)
        #expect(ops[5].color == FolderColor.green)
        // a folder that was only hidden here is not deleted on the computer: it shows again
        #expect(ops.allSatisfy { $0.kind != .deleteFolder })
        #expect(store.shownFolders().map(\.name) == ["Zebra", "Fruit and veg", "Ideas", "Later"])
        #expect(store.shownMemberships()["m2"] == ["aaaaaaaa-0000-4000-8000-000000000001"])
        #expect(!FileManager.default.fileExists(atPath: file.path))

        // nothing left to move
        store.moveOldFolders(from: file)
        #expect(store.pendingOps().count == 6)
    }

    @Test func aFoldersFileThatCannotBeReadIsRemovedAndNothingIsQueued() throws {
        let store = try syncedStore()
        let file = tempFoldersURL()
        try Data("not json".utf8).write(to: file)
        store.moveOldFolders(from: file)
        #expect(store.pendingOps().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }
}

/// Folder changes on their way to the computer, and what its answers leave showing.
@MainActor @Suite struct FolderSyncEngineTests {
    /// Takes changes to folders as the computer does: a made folder joins its list, and every folder's record goes
    /// out again with its place in it.
    private func takeFolderEdits(_ rig: Rig, keeping kept: String? = nil) {
        let desk = rig.desktop
        var folders = rig.store.folders().map {
            (id: $0.id, name: $0.name, icon: $0.appearance.icon.rawValue, color: $0.appearance.color.rawValue)
        }
        desk.opReply = { body in
            if let kept, body["kind"] as? String == kept { return .success(["applied": true, "kept": true]) }
            let id = body["folderId"] as? String ?? ""
            switch body["kind"] as? String {
            case "createFolder":
                if folders.contains(where: { $0.id == id }) { return .success(["applied": true]) }
                folders.append((id, body["name"] as? String ?? "", body["icon"] as? String ?? "folder", body["color"] as? String ?? "default"))
            case "renameFolder":
                guard let i = folders.firstIndex(where: { $0.id == id }) else { return .failure(.remote("gone")) }
                folders[i].name = body["name"] as? String ?? ""
            case "setFolderAppearance":
                guard let i = folders.firstIndex(where: { $0.id == id }) else { return .failure(.remote("gone")) }
                folders[i].icon = body["icon"] as? String ?? "folder"
                folders[i].color = body["color"] as? String ?? "default"
            case "deleteFolder":
                guard let i = folders.firstIndex(where: { $0.id == id }) else { return .success(["applied": true]) }
                folders.remove(at: i)
                desk.log.append(["entity": "folder", "id": id, "deleted": true])
            case "addToFolder", "removeFromFolder":
                guard folders.contains(where: { $0.id == id }) else { return .failure(.remote("gone")) }
                let ids = body["kind"] as? String == "addToFolder" ? [body["meetingId"] as? String ?? ""] : []
                desk.log.append(["entity": "folderMembers", "id": id, "record": ["folderId": id, "meetingIds": ids]])
                return .success(["applied": true])
            default:
                return .success(["applied": true])
            }
            folders.sort { $0.name < $1.name }
            for (position, folder) in folders.enumerated() {
                desk.addFolder(folder.id, name: folder.name, icon: folder.icon, color: folder.color, position: position)
            }
            return .success(["applied": true])
        }
    }

    private func connectedRig(can: [String] = ["folderEdits"]) async throws -> Rig {
        let rig = try Rig { d in
            d.can = can
            d.addMeeting("m1", title: "One")
            d.addFolder("f1", name: "Fruit", position: 0)
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.folders().count == 1 })
        return rig
    }

    @Test func aFolderMadeHereReachesTheComputerBeforeTheMeetingPutInIt() async throws {
        let rig = try await connectedRig()
        takeFolderEdits(rig)
        rig.engine.setForeground(false)
        let made = try rig.store.createFolder(name: "Apple ideas", appearance: FolderAppearance(icon: .rocket, color: .rose),
                                              at: Date(timeIntervalSince1970: 1_700_000_000))
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: made.id)))
        // waiting: after the computer's
        #expect(rig.store.shownFolders().map(\.name) == ["Fruit", "Apple ideas"])

        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        let sent = rig.desktop.requests("op")
        #expect(sent.map { $0["kind"] as? String } == ["createFolder", "addToFolder"])
        #expect(sent[0]["folderId"] as? String == made.id)
        #expect(sent[0]["meetingId"] == nil)
        #expect(sent[0]["name"] as? String == "Apple ideas")
        #expect(sent[0]["icon"] as? String == "rocket")
        #expect(sent[0]["color"] as? String == "rose")
        // when the folder was made here, in whole milliseconds
        #expect(sent[0]["at"] as? Int == 1_700_000_000_000)
        // now the computer's folder, in the computer's place for it
        #expect(rig.store.shownFolders().map(\.name) == ["Apple ideas", "Fruit"])
        #expect(rig.store.shownFolders() == rig.store.folders())
        #expect(rig.store.shownMemberships()["m1"] == [made.id])
    }

    @Test func theFolderNeverLeavesTheListWhileTheComputerAnswers() async throws {
        let rig = try await connectedRig()
        takeFolderEdits(rig)
        let made = try rig.store.createFolder(name: "Ideas")
        // looked at every time the computer is asked anything while the change goes: the folder is always there
        var missing = false
        rig.desktop.dropWhen = { _, _ in
            if !rig.store.shownFolders().contains(where: { $0.id == made.id }) { missing = true }
            return false
        }
        await rig.engine.syncNow()
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        #expect(!missing)
        #expect(rig.store.folders().contains { $0.id == made.id })
    }

    @Test func aChangeTheComputerKeptItsOwnOverEndsWithTheComputersFolder() async throws {
        let rig = try await connectedRig()
        // the computer's own change is newer: it says so, and sends nothing new
        rig.desktop.opReply = { _ in .success(["applied": true, "kept": true]) }
        try rig.store.changeFolder("f1", name: "Renamed here", appearance: FolderAppearance(icon: .heart, color: .green))
        #expect(rig.store.shownFolders().map(\.name) == ["Renamed here"])
        await rig.engine.syncNow()
        #expect(rig.store.pendingOps().isEmpty)
        #expect(rig.store.shownFolders().map(\.name) == ["Fruit"])
        #expect(rig.store.shownFolders().first?.appearance == .standard)
        #expect(rig.connected)
    }

    @Test func aChangeToAFolderThatIsGoneIsDropped() async throws {
        let rig = try await connectedRig()
        // deleted on the computer meanwhile
        rig.desktop.log.append(["entity": "folder", "id": "f1", "deleted": true])
        rig.desktop.opReply = { _ in .failure(.remote("gone")) }
        try rig.store.changeFolder("f1", name: "Renamed here", appearance: nil)
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: "f1")))
        await rig.engine.syncNow()
        #expect(rig.store.pendingOps().isEmpty)
        #expect(rig.store.shownFolders().isEmpty)
        #expect((rig.store.shownMemberships()["m1"] ?? []).isEmpty)
        // not sent again
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").count == 2)
    }

    @Test func aChangeTheComputerRefusesIsDroppedAndItsFolderShows() async throws {
        let rig = try await connectedRig()
        for code in ["bad-op", "bad-request"] {
            rig.desktop.opReply = { _ in .failure(.remote(code)) }
            try rig.store.changeFolder("f1", name: "Renamed here", appearance: nil)
            await rig.engine.syncNow()
            #expect(rig.store.pendingOps().isEmpty)
            #expect(rig.store.shownFolders().map(\.name) == ["Fruit"])
        }
    }

    @Test func aBusyComputerKeepsTheFolderAndItsMeetingWaitingInOrder() async throws {
        let rig = try await connectedRig()
        rig.desktop.opReply = { body in body["kind"] as? String == "createFolder" ? .failure(.remote("busy")) : .success(["applied": true]) }
        let made = try rig.store.createFolder(name: "Ideas")
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: made.id)))
        try rig.store.changeFolder(made.id, name: "Better ideas", appearance: nil)
        // a meeting's own edit doesn't wait for the folder
        try rig.store.enqueue(PendingOp(Op(kind: .rename, meetingId: "m1", title: "Uno")))
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["createFolder", "rename"])
        #expect(rig.store.pendingOps().map(\.op.kind) == [.createFolder, .addToFolder, .renameFolder])
        #expect(rig.store.shownFolders().map(\.name) == ["Fruit", "Better ideas"])
    }

    @Test func aPhoneFolderAndItsMeetingWaitThroughPairingUntilTheComputerUpdates() async throws {
        let rig = try Rig(paired: false) { $0.can = [] }
        let audio = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".m4a")
        defer { try? FileManager.default.removeItem(at: audio) }
        try Data([10, 20, 30]).write(to: audio)
        let start = Date(timeIntervalSince1970: 10)
        let rec = LocalRecording(id: "m1", title: "One", startedAt: start, endedAt: start.addingTimeInterval(1),
                                 attendees: [], audioURL: audio, myNotes: "", transcript: [], summary: nil)
        try rig.store.saveLocalRecording(rec)
        let made = try rig.store.createFolder(name: "Ideas")
        #expect(rig.store.shownFolders() == [made])

        let hello = Gate()
        rig.network.holdOpen = { await hello.wait() }
        rig.engine.setForeground(true)
        rig.engine.lookForComputers(true)
        #expect(await eventually { !rig.engine.discovered.isEmpty })
        try await rig.engine.pair(with: rig.engine.discovered[0], code: "123456")
        #expect(rig.engine.takesFolderEdits == nil)
        try rig.store.changeFolder(made.id, name: "Plans", appearance: nil)
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: rec.id, folderId: made.id)))
        let waiting = rig.store.pendingOps().map(\.id)
        #expect(rig.store.shownFolders().map(\.name) == ["Plans"])
        #expect(rig.store.shownMemberships()[rec.id] == [made.id])
        #expect(rig.desktop.requests("op").isEmpty)
        hello.open()

        #expect(await eventually { rig.connected && rig.desktop.imported[rec.id] == 1 })
        #expect(rig.engine.takesFolderEdits == false)
        rig.desktop.log.append(["entity": "folder", "id": "f1", "record": ["id": "f1", "name": "Fruit", "createdAt": 300]])
        await rig.engine.syncNow()
        #expect(rig.store.shownFolders().map(\.name) == ["Fruit", "Plans"])
        #expect(rig.store.shownMemberships()[rec.id] == [made.id])
        #expect(rig.store.pendingOps().map(\.id) == waiting)
        #expect(rig.desktop.requests("op").isEmpty)

        rig.engine.setForeground(false)
        rig.desktop.can = ["folderEdits"]
        rig.desktop.addFolder("f1", name: "Fruit", position: 0)
        takeFolderEdits(rig)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["createFolder", "renameFolder", "addToFolder"])
        #expect(rig.store.folders().map(\.id) == ["f1", made.id])
        #expect(rig.store.folders().map(\.name) == ["Fruit", "Plans"])
        #expect(rig.store.folderIds(of: rec.id) == [made.id])
        #expect(rig.desktop.imported[rec.id] == 1)
    }

    @Test func anOlderComputerStillTakesMeetingsIntoItsOwnFolders() async throws {
        let rig = try await connectedRig(can: [])
        let made = try rig.store.createFolder(name: "Ideas")
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: made.id)))
        try rig.store.changeFolder("f1", name: "Renamed here", appearance: nil)
        takeFolderEdits(rig)
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: "f1")))
        await rig.engine.syncNow()
        #expect(rig.store.folderIds(of: "m1") == ["f1"])
        #expect(rig.store.shownMemberships()["m1"] == ["f1", made.id])
        try rig.store.enqueue(PendingOp(Op(kind: .removeFromFolder, meetingId: "m1", folderId: "f1")))
        await rig.engine.syncNow()

        let sent = rig.desktop.requests("op")
        #expect(sent.map { $0["kind"] as? String } == ["addToFolder", "removeFromFolder"])
        #expect(sent.allSatisfy { $0["folderId"] as? String == "f1" })
        #expect(rig.store.shownMemberships()["m1"] == [made.id])
        #expect(rig.store.pendingOps().map(\.op.kind) == [.createFolder, .addToFolder, .renameFolder])
        #expect(rig.connected)
    }

    @Test func phoneChangesStayOverOlderRecordsAndArriveOnceInOrderAfterAnUpdate() async throws {
        let rig = try await connectedRig(can: [])
        rig.desktop.addFolder("f2", name: "Later", position: 1)
        await rig.engine.syncNow()
        let made = try rig.store.createFolder(name: "Weekend", appearance: FolderAppearance(icon: .plane, color: .blue))
        let look = FolderAppearance(icon: .star, color: .rose)
        try rig.store.enqueue(PendingOp(Op(kind: .addToFolder, meetingId: "m1", folderId: made.id)))
        try rig.store.changeFolder("f1", name: "Plans", appearance: look)
        try rig.store.deleteFolder("f2")
        let waiting = rig.store.pendingOps().map(\.id)

        // The older computer sends both folders again, without icons or colours, and a meeting in the deleted one.
        for _ in 0..<2 {
            for (id, name) in [("f1", "Fruit"), ("f2", "Later")] {
                rig.desktop.log.append(["entity": "folder", "id": id, "record": ["id": id, "name": name, "createdAt": 300]])
            }
            rig.desktop.log.append(["entity": "folderMembers", "id": "f2", "record": ["folderId": "f2", "meetingIds": ["m1"]]])
            await rig.engine.syncNow()
            #expect(rig.connected)
            #expect(rig.desktop.requests("op").isEmpty)
            #expect(rig.store.pendingOps().map(\.id) == waiting)
            #expect(rig.store.folders().map(\.name) == ["Fruit", "Later"])
            #expect(rig.store.shownFolders().map(\.name) == ["Plans", "Weekend"])
            #expect(rig.store.shownFolders().map(\.appearance) == [look, made.appearance])
            #expect(rig.store.shownMemberships()["m1"] == [made.id])
        }

        let choices = try rig.store.searchCatalog().choices(.folder)
        #expect(choices.map(\.name) == ["Weekend", "Plans"])
        #expect(choices.map(\.count) == [1, 0])
        var query = MeetingSearch()
        query.toggle(try #require(choices.first))
        #expect(try rig.store.searchResults(query, limit: 10).rows.map(\.id) == ["m1"])
        query.text = "One"
        #expect(try rig.store.searchTitles(query).map(\.id) == ["m1"])

        try rig.store.enqueue(PendingOp(Op(kind: .removeFromFolder, meetingId: "m1", folderId: made.id)))
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").isEmpty)
        #expect(rig.store.shownMemberships()["m1"] == [])
        #expect(try rig.store.searchResults(query, limit: 10).total == 0)

        rig.engine.setForeground(false)
        rig.desktop.can = ["folderEdits"]
        rig.desktop.addFolder("f1", name: "Fruit", icon: "heart", color: "green", position: 0)
        rig.desktop.addFolder("f2", name: "Changed on Mac", icon: "flag", color: "blue", position: 1)
        takeFolderEdits(rig)
        // Check between pull pages too, while the computer answers one change at a time.
        rig.desktop.hold = { _, _ in
            let shown = rig.store.shownFolders()
            #expect(shown.map(\.name) == ["Plans", "Weekend"])
            #expect(shown.map(\.appearance) == [look, made.appearance])
            #expect((rig.store.shownMemberships()["m1"] ?? []).isEmpty)
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        rig.desktop.hold = nil
        rig.engine.setForeground(false)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected })
        await rig.engine.syncNow()
        let sent = rig.desktop.requests("op")
        #expect(sent.map { $0["kind"] as? String } == ["createFolder", "addToFolder", "renameFolder", "setFolderAppearance", "deleteFolder", "removeFromFolder"])
        #expect(sent.map { $0["folderId"] as? String } == [made.id, made.id, "f1", "f1", "f2", made.id])
        #expect(rig.store.folders().map(\.name) == ["Plans", "Weekend"])
        #expect(rig.store.folders().map(\.appearance) == [look, made.appearance])
        #expect(rig.store.folderIds(of: "m1").isEmpty)
        #expect(rig.store.meeting("m1") != nil)
    }

    @Test func aRenameOnOneSideAndANewLookOnTheOtherBothStay() async throws {
        let rig = try await connectedRig(can: [])
        rig.desktop.addFolder("f2", name: "Later", position: 1)
        await rig.engine.syncNow()
        let look = FolderAppearance(icon: .star, color: .rose)
        try rig.store.changeFolder("f1", name: "Plans", appearance: nil)
        try rig.store.changeFolder("f2", name: nil, appearance: look)
        rig.desktop.addFolder("f1", name: "Fruit", icon: "flag", color: "green", position: 0)
        rig.desktop.addFolder("f2", name: "Work", position: 1)
        await rig.engine.syncNow()
        let shown = rig.store.shownFolders()
        #expect(shown.map(\.name) == ["Plans", "Work"])
        #expect(shown.map(\.appearance) == [FolderAppearance(icon: .flag, color: .green), look])
        #expect(rig.desktop.requests("op").isEmpty)

        rig.engine.setForeground(false)
        rig.desktop.can = ["folderEdits"]
        takeFolderEdits(rig)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["renameFolder", "setFolderAppearance"])
        #expect(rig.store.shownFolders() == shown)
    }

    @Test func theComputerCanKeepTheLaterNameOrLookAndTakeTheOther() async throws {
        for keepsName in [true, false] {
            let rig = try await connectedRig(can: [])
            let phoneLook = FolderAppearance(icon: .star, color: .rose)
            let deskLook = FolderAppearance(icon: .flag, color: .green)
            try rig.store.changeFolder("f1", name: "Plans", appearance: phoneLook, at: Date(timeIntervalSince1970: 3))
            rig.desktop.addFolder("f1", name: "Work", icon: "flag", color: "green", position: 0)
            await rig.engine.syncNow()
            #expect(rig.store.shownFolders().first?.name == "Plans")
            #expect(rig.store.shownFolders().first?.appearance == phoneLook)
            #expect(rig.desktop.requests("op").isEmpty)

            rig.engine.setForeground(false)
            rig.desktop.can = ["folderEdits"]
            takeFolderEdits(rig, keeping: keepsName ? "renameFolder" : "setFolderAppearance")
            rig.engine.setForeground(true)
            #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
            await rig.engine.syncNow()
            let sent = rig.desktop.requests("op")
            #expect(sent.map { $0["kind"] as? String } == ["renameFolder", "setFolderAppearance"])
            #expect(sent.map { $0["at"] as? Int } == [3000, 3000])
            #expect(rig.store.shownFolders().first?.name == (keepsName ? "Work" : "Plans"))
            #expect(rig.store.shownFolders().first?.appearance == (keepsName ? phoneLook : deskLook))
        }
    }

    @Test func aDesktopDeleteWinsOverAPhoneRenameAndLookOrAnotherDelete() async throws {
        let rig = try await connectedRig(can: [])
        rig.desktop.addFolder("f2", name: "Later", position: 1)
        await rig.engine.syncNow()
        try rig.store.changeFolder("f1", name: "Plans", appearance: FolderAppearance(icon: .star, color: .rose))
        try rig.store.deleteFolder("f2")
        for id in ["f1", "f2"] { rig.desktop.log.append(["entity": "folder", "id": id, "deleted": true]) }
        await rig.engine.syncNow()
        #expect(rig.store.shownFolders().isEmpty)
        #expect(rig.desktop.requests("op").isEmpty)

        rig.engine.setForeground(false)
        rig.desktop.can = ["folderEdits"]
        takeFolderEdits(rig)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["renameFolder", "setFolderAppearance", "deleteFolder"])
        #expect(rig.store.shownFolders().isEmpty)
    }

    @Test func foldersMadeWithTheSameNameAreSeparateOnlyForDifferentIds() async throws {
        let rig = try await connectedRig(can: [])
        let made = try rig.store.createFolder(name: "Fruit", appearance: FolderAppearance(icon: .heart, color: .rose))
        #expect(rig.store.shownFolders().map(\.id) == ["f1", made.id])
        rig.desktop.log.append(["entity": "folder", "id": made.id, "record": ["id": made.id, "name": "Old name", "createdAt": 300]])
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").isEmpty)
        #expect(rig.store.shownFolders().map(\.id) == ["f1", made.id])
        #expect(rig.store.shownFolders().last == made)

        // The computer already has this id. It acknowledges the create without changing its copy.
        rig.engine.setForeground(false)
        rig.desktop.can = ["folderEdits"]
        rig.desktop.addFolder(made.id, name: "Fruit", icon: "flag", color: "blue", position: 1)
        takeFolderEdits(rig)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        await rig.engine.syncNow()
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["createFolder"])
        #expect(rig.store.shownFolders().map(\.id) == ["f1", made.id])
        #expect(rig.store.shownFolders().map(\.name) == ["Fruit", "Fruit"])
        #expect(rig.store.shownFolders().last?.appearance == FolderAppearance(icon: .flag, color: .blue))
    }

    @Test func whatTheComputerCanTakeIsRememberedWhileItIsAway() async throws {
        let rig = try await connectedRig(can: [])
        #expect(rig.engine.takesFolderEdits == false)
        rig.engine.setForeground(false)
        #expect(rig.engine.takesFolderEdits == false)
        // the app starts again with the computer out of reach
        let later = SyncEngine(store: rig.store, vault: rig.vault, network: FakeNetwork(FakeDesktop()), defaults: rig.defaults, config: testConfig())
        #expect(later.takesFolderEdits == false)

        // the computer is updated: known from its next hello
        rig.desktop.can = ["folderEdits"]
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected })
        rig.engine.setForeground(false)
        #expect(rig.engine.takesFolderEdits == true)

        // another pairing starts from not knowing
        rig.engine.unpair()
        #expect(rig.engine.takesFolderEdits == nil)
    }

    @Test func foldersKeptFromAnOlderComputerGetTheirLookWhenTheUpdatedComputerSendsThemAgain() async throws {
        // synced with an older Yogurt on the computer: folders with no icon, colour or place, listed by name
        let apples: [String: Any] = ["id": "f1", "name": "Apples", "createdAt": 300]
        let zebra: [String: Any] = ["id": "f2", "name": "Zebra", "createdAt": 400]
        let rig = try Rig { d in
            d.can = []
            d.log.append(["entity": "folder", "id": "f1", "record": apples])
            d.log.append(["entity": "folder", "id": "f2", "record": zebra])
        }
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.folders().count == 2 })
        #expect(rig.store.folders().map(\.name) == ["Apples", "Zebra"])
        #expect(rig.store.folders().first?.appearance == FolderAppearance.standard)
        rig.engine.setForeground(false)

        // the computer is updated: it sends every folder again, now with its look and its place in its list
        rig.desktop.can = ["folderEdits"]
        rig.desktop.addFolder("f1", name: "Apples", icon: "star", color: "teal", position: 1)
        rig.desktop.addFolder("f2", name: "Zebra", icon: "heart", color: "rose", position: 0)
        rig.engine.setForeground(true)
        #expect(await eventually { rig.connected && rig.store.folders().map(\.name) == ["Zebra", "Apples"] })
        #expect(rig.store.folders().first?.appearance == FolderAppearance(icon: .heart, color: .rose))
        #expect(rig.store.folders().last?.appearance == FolderAppearance(icon: .star, color: .teal))
        // through the usual pull, from where the phone had got to: nothing is fetched from the start again
        #expect(rig.desktop.requests("pull").filter { $0["since"] as? Int == 0 }.count == 1)
    }

    @Test func beforeAComputerHasSaidFoldersAreMadeHereAndWait() async throws {
        let rig = try Rig(paired: false)
        #expect(rig.engine.takesFolderEdits == nil)
        let made = try rig.store.createFolder(name: "Ideas")
        await rig.engine.syncNow()
        #expect(rig.store.shownFolders() == [made])

        // the first computer paired gets it
        takeFolderEdits(rig)
        rig.engine.setForeground(true)
        rig.engine.lookForComputers(true)
        #expect(await eventually { !rig.engine.discovered.isEmpty })
        try await rig.engine.pair(with: rig.engine.discovered[0], code: "123456")
        #expect(await eventually { rig.connected && rig.store.pendingOps().isEmpty })
        #expect(rig.desktop.requests("op").map { $0["kind"] as? String } == ["createFolder"])
        #expect(rig.store.folders().map(\.name) == ["Ideas"])
    }
}
