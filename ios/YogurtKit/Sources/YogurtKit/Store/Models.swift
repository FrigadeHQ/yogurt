import CryptoKit
import Foundation

// What the phone keeps, and the desktop records it is filled from (app/src/main/companion/records.ts).

public struct Attendee: Sendable, Codable, Hashable {
    public var name: String?
    public var email: String?
    public init(name: String?, email: String?) { self.name = name; self.email = email }
}

public struct Meeting: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var title: String
    public var startedAt: Date
    public var endedAt: Date?
    public var attendees: [Attendee]
    public var app: String?
    /// set while it is in the desktop's Trash
    public var trashedAt: Date?
    public var language: String?
    /// one microphone in a room (a phone recording, an uploaded file): nobody is named, each line stands alone
    public var oneMic: Bool

    public init(id: String, title: String, startedAt: Date, endedAt: Date?, attendees: [Attendee], app: String?,
                trashedAt: Date?, language: String?, oneMic: Bool = false) {
        self.id = id; self.title = title; self.startedAt = startedAt; self.endedAt = endedAt; self.attendees = attendees
        self.app = app; self.trashedAt = trashedAt; self.language = language; self.oneMic = oneMic
    }

    public func canMoveToTrash(recordingID: String?) -> Bool {
        trashedAt == nil && id != recordingID
    }
}

public struct Notes: Sendable, Codable, Identifiable, Hashable {
    public enum SummarySource: String, Sendable, Codable { case desktop, phoneDraft }
    public var meetingId: String
    /// My notes: what the person typed
    public var mine: String
    /// the written notes; nil until written
    public var summary: String?
    /// phoneDraft: written on the phone for a recording the desktop has not written its own notes for yet
    public var summarySource: SummarySource
    public var id: String { meetingId }
}

public struct Segment: Sendable, Codable, Identifiable, Hashable {
    /// its place in the transcript
    public var index: Int
    public var startMs: Int
    public var endMs: Int
    /// "me" on the mic, the call's name for the other side, nil for Them
    public var speaker: String?
    public var text: String
    public var id: Int { index }
}

public struct Folder: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var createdAt: Date
    /// its icon and colour; the plain folder when the computer sent none (an older version)
    public var appearance: FolderAppearance

    public init(id: String, name: String, createdAt: Date, appearance: FolderAppearance = .standard) {
        self.id = id; self.name = name; self.createdAt = createdAt; self.appearance = appearance
    }

    /// A folder name the way the computer keeps one: one line, trimmed, at most 200 UTF-16 units (cut at a whole
    /// character). Blank is no name.
    public static func name(_ typed: String) -> String {
        let oneLine = typed.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        var out = ""
        for c in oneLine {
            guard out.utf16.count + c.utf16.count <= 200 else { break }
            out.append(c)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public struct Person: Sendable, Codable, Identifiable, Hashable {
    public var email: String
    /// the name the person gave them on the desktop
    public var displayName: String?
    public var id: String { email }
    public init(email: String, displayName: String?) { self.email = email; self.displayName = displayName }
}

/// The wire `op` body.
public struct Op: Sendable, Codable, Hashable {
    public enum Kind: String, Sendable, Codable {
        case setMine, rename, addToFolder, removeFromFolder, trash, restore
        /// a folder made, renamed, given another icon or colour, or deleted here: these are about no meeting
        case createFolder, renameFolder, setFolderAppearance, deleteFolder

        /// a change to a folder itself, not to what is in it
        public var isFolderEdit: Bool {
            switch self {
            case .createFolder, .renameFolder, .setFolderAppearance, .deleteFolder: true
            case .setMine, .rename, .addToFolder, .removeFromFolder, .trash, .restore: false
            }
        }
    }
    public var kind: Kind
    /// empty for a change to a folder itself, and then left out of the wire body
    public var meetingId: String
    public var folderId: String?
    public var text: String?
    public var title: String?
    /// for setMine: the desktop's mineHash the edit started from, so the desktop can tell if both sides changed
    public var baseHash: String?
    /// a folder's name, for createFolder and renameFolder
    public var name: String?
    /// a folder's icon and colour, for createFolder and setFolderAppearance: always both
    public var icon: FolderIcon?
    public var color: FolderColor?
    /// for a change to a folder: when the person made it here (ms since 1970), not when it was sent, so the computer
    /// can tell which side changed the folder last
    public var at: Int64?

    public init(kind: Kind, meetingId: String, folderId: String? = nil, text: String? = nil, title: String? = nil, baseHash: String? = nil) {
        self.kind = kind; self.meetingId = meetingId; self.folderId = folderId; self.text = text; self.title = title; self.baseHash = baseHash
    }

    /// A folder made here. The phone picks its id, a lowercase UUID.
    public static func createFolder(_ folderId: String, name: String, appearance: FolderAppearance, at: Date) -> Op {
        var op = Op(kind: .createFolder, meetingId: "", folderId: folderId)
        op.name = name; op.icon = appearance.icon; op.color = appearance.color; op.at = ms(at)
        return op
    }

    public static func renameFolder(_ folderId: String, to name: String, at: Date) -> Op {
        var op = Op(kind: .renameFolder, meetingId: "", folderId: folderId)
        op.name = name; op.at = ms(at)
        return op
    }

    public static func setFolderAppearance(_ folderId: String, to appearance: FolderAppearance, at: Date) -> Op {
        var op = Op(kind: .setFolderAppearance, meetingId: "", folderId: folderId)
        op.icon = appearance.icon; op.color = appearance.color; op.at = ms(at)
        return op
    }

    /// Only the folder goes. Its meetings stay.
    public static func deleteFolder(_ folderId: String, at: Date) -> Op {
        var op = Op(kind: .deleteFolder, meetingId: "", folderId: folderId)
        op.at = ms(at)
        return op
    }

    enum CodingKeys: String, CodingKey { case kind, meetingId, folderId, text, title, baseHash, name, icon, color, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(Kind.self, forKey: .kind)
        meetingId = try c.decodeIfPresent(String.self, forKey: .meetingId) ?? ""
        folderId = try c.decodeIfPresent(String.self, forKey: .folderId)
        text = try c.decodeIfPresent(String.self, forKey: .text)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        baseHash = try c.decodeIfPresent(String.self, forKey: .baseHash)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        icon = try c.decodeIfPresent(FolderIcon.self, forKey: .icon)
        color = try c.decodeIfPresent(FolderColor.self, forKey: .color)
        at = try c.decodeIfPresent(Int64.self, forKey: .at)
    }

    /// Only what the kind carries: a change to a folder goes without a meetingId, and nothing is sent as null.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        if !meetingId.isEmpty { try c.encode(meetingId, forKey: .meetingId) }
        try c.encodeIfPresent(folderId, forKey: .folderId)
        try c.encodeIfPresent(text, forKey: .text)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(baseHash, forKey: .baseHash)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(icon, forKey: .icon)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(at, forKey: .at)
    }

    /// A title typed here, trimmed and cut to the 200 UTF-16 units the computer takes (it refuses a longer one), at
    /// a whole character.
    public static func title(_ typed: String) -> String {
        var out = ""
        for c in typed.trimmingCharacters(in: .whitespacesAndNewlines) {
            guard out.utf16.count + c.utf16.count <= 200 else { break }
            out.append(c)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// An edit made on the phone, kept until the desktop says ok.
public struct PendingOp: Sendable, Codable, Identifiable, Hashable {
    public var id: String
    public var createdAt: Date
    public var op: Op

    public init(_ op: Op, id: String = UUID().uuidString, createdAt: Date = Date()) {
        self.op = op; self.id = id; self.createdAt = createdAt
    }
}

/// A meeting recorded on the phone or watch, kept (with its audio) until the desktop has it.
public struct LocalRecording: Sendable, Codable, Identifiable, Hashable {
    public enum Source: String, Sendable, Codable { case phone, watch }
    /// who gave it its title, so the computer knows whether to name it: the default "Meeting at 3:04 PM", Apple's
    /// model, or the person (the wire's uploadMeeting titleSource)
    public enum TitleSource: String, Sendable, Codable { case `default`, model, typed }
    public struct Line: Sendable, Codable, Hashable {
        public var startMs: Int
        public var endMs: Int
        public var text: String
        public init(startMs: Int, endMs: Int, text: String) { self.startMs = startMs; self.endMs = endMs; self.text = text }
    }
    public var id: String
    public var title: String
    public var titleSource: TitleSource = .default
    public var source: Source = .phone
    public var startedAt: Date
    public var endedAt: Date?
    public var attendees: [Attendee]
    public var audioURL: URL
    public var myNotes: String
    public var transcript: [Line]
    /// the phone's draft notes
    public var summary: String?
    public var uploadedAt: Date?
    /// the spoken language (BCP-47) it was transcribed in, for its notes and the computer; nil from an older build
    public var language: String?

    /// From the Watch, and the phone hasn't transcribed its audio yet: one it has is given its language, words or none.
    public var needsPhoneTranscript: Bool { source == .watch && language == nil && uploadedAt == nil }

    enum CodingKeys: String, CodingKey { case id, title, titleSource, source, startedAt, endedAt, attendees, audioPath, myNotes, transcript, summary, uploadedAt, language }

    /// The app container's path changes with updates and restores, so the audio is kept relative to it.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        let home = URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL.path + "/"
        let path = audioURL.standardizedFileURL.path
        try c.encode(path.hasPrefix(home) ? String(path.dropFirst(home.count)) : path, forKey: .audioPath)
        try c.encode(id, forKey: .id)
        try c.encode(title, forKey: .title)
        try c.encode(titleSource, forKey: .titleSource)
        try c.encode(source, forKey: .source)
        try c.encode(startedAt, forKey: .startedAt)
        try c.encodeIfPresent(endedAt, forKey: .endedAt)
        try c.encode(attendees, forKey: .attendees)
        try c.encode(myNotes, forKey: .myNotes)
        try c.encode(transcript, forKey: .transcript)
        try c.encodeIfPresent(summary, forKey: .summary)
        try c.encodeIfPresent(uploadedAt, forKey: .uploadedAt)
        try c.encodeIfPresent(language, forKey: .language)
    }

    /// Every field but the id and audio has a default, so a recording saved by an older build still loads.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        // without its audio a recording is nothing to upload; resolving "" would point at the app's home folder
        let path = try c.decode(String.self, forKey: .audioPath)
        guard !path.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .audioPath, in: c, debugDescription: "no audio path") }
        audioURL = path.hasPrefix("/") ? URL(fileURLWithPath: path) : URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(path)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        titleSource = (try? c.decodeIfPresent(TitleSource.self, forKey: .titleSource)) ?? .default
        source = try c.decodeIfPresent(Source.self, forKey: .source) ?? .phone
        startedAt = try c.decodeIfPresent(Date.self, forKey: .startedAt) ?? Date(timeIntervalSince1970: 0)
        endedAt = try c.decodeIfPresent(Date.self, forKey: .endedAt)
        attendees = try c.decodeIfPresent([Attendee].self, forKey: .attendees) ?? []
        myNotes = try c.decodeIfPresent(String.self, forKey: .myNotes) ?? ""
        transcript = try c.decodeIfPresent([Line].self, forKey: .transcript) ?? []
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
        uploadedAt = try c.decodeIfPresent(Date.self, forKey: .uploadedAt)
        language = try c.decodeIfPresent(String.self, forKey: .language)
    }

    public init(id: String, title: String, startedAt: Date, endedAt: Date?, attendees: [Attendee], audioURL: URL,
                myNotes: String, transcript: [Line], summary: String?, uploadedAt: Date? = nil, language: String? = nil) {
        self.id = id; self.title = title; self.startedAt = startedAt; self.endedAt = endedAt; self.attendees = attendees
        self.audioURL = audioURL; self.myNotes = myNotes; self.transcript = transcript; self.summary = summary; self.uploadedAt = uploadedAt
        self.language = language
    }
}

/// sha256 hex of the NFC text, the same as the desktop's notesHash, so the same notes hash the same on both sides.
public func notesHash(_ text: String) -> String {
    SHA256.hash(data: Data(text.precomposedStringWithCanonicalMapping.utf8)).map { String(format: "%02x", $0) }.joined()
}

// MARK: - Desktop records

/// One entry of a `pull` reply. An entity this version doesn't know comes through with no record and is skipped,
/// so a newer desktop doesn't stop an older phone from syncing. A record that doesn't decode never fails the page:
/// it comes through `undecodable`, and the store logs its id and skips it.
public struct Change: Sendable, Codable {
    public enum Record: Sendable {
        case meeting(MeetingRecord), notes(NotesRecord), segments(SegmentsRecord)
        case folder(FolderRecord), folderMembers(FolderMembersRecord), people(PersonRecord)
    }
    public var entity: String
    public var id: String
    public var deleted: Bool
    public var record: Record?
    public var undecodable = false

    enum CodingKeys: String, CodingKey { case entity, id, deleted, record }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        entity = (try? c.decodeIfPresent(String.self, forKey: .entity)) ?? ""
        id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? ""
        deleted = (try? c.decodeIfPresent(Bool.self, forKey: .deleted)) ?? false
        record = nil
        guard !entity.isEmpty, !id.isEmpty else { undecodable = true; return }
        guard !deleted, c.contains(.record) else { return }
        do { record = try Change.record(entity, c) } catch { undecodable = true }
    }

    private static func record(_ entity: String, _ c: KeyedDecodingContainer<CodingKeys>) throws -> Record? {
        switch entity {
        case "meeting": .meeting(try c.decode(MeetingRecord.self, forKey: .record))
        case "notes": .notes(try c.decode(NotesRecord.self, forKey: .record))
        case "segments": .segments(try c.decode(SegmentsRecord.self, forKey: .record))
        case "folder": .folder(try c.decode(FolderRecord.self, forKey: .record))
        case "folderMembers": .folderMembers(try c.decode(FolderMembersRecord.self, forKey: .record))
        case "people": .people(try c.decode(PersonRecord.self, forKey: .record))
        default: nil
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(entity, forKey: .entity)
        try c.encode(id, forKey: .id)
        if deleted { try c.encode(true, forKey: .deleted) }
        switch record {
        case .meeting(let r): try c.encode(r, forKey: .record)
        case .notes(let r): try c.encode(r, forKey: .record)
        case .segments(let r): try c.encode(r, forKey: .record)
        case .folder(let r): try c.encode(r, forKey: .record)
        case .folderMembers(let r): try c.encode(r, forKey: .record)
        case .people(let r): try c.encode(r, forKey: .record)
        case nil: break
        }
    }
}

/// Times are ms since 1970, as JavaScript numbers.
public struct MeetingRecord: Sendable, Codable {
    public var id: String
    public var title: String?
    public var startedAt: Double
    public var endedAt: Double?
    public var attendees: [Attendee]?
    public var app: String?
    public var trashedAt: Double?
    public var language: String?
}

public struct NotesRecord: Sendable, Codable {
    public var meetingId: String?
    /// nil when the record leaves My notes out: the phone keeps what it has
    public var mine: String?
    public var summary: String?
    /// nil when left out: the hash of `mine` (what the desktop would have sent), else the one kept here
    public var mineHash: String?
}

public struct SegmentsRecord: Sendable, Codable {
    public struct Line: Sendable, Codable {
        public var startMs: Double
        public var endMs: Double
        public var speaker: String?
        public var text: String
    }
    public var meetingId: String
    /// one microphone in a room: every speaker is nil (left out by an older desktop)
    public var oneMic: Bool?
    public var segments: [Line]
}

public struct FolderRecord: Sendable, Codable {
    public var id: String
    public var name: String
    public var createdAt: Double
    /// the computer's names for the icon and colour; left out by an older computer
    public var icon: String?
    public var color: String?
    /// its place in the computer's list, lowest first; left out by an older computer
    public var position: Double?
}

public struct FolderMembersRecord: Sendable, Codable {
    public var folderId: String
    public var meetingIds: [String]
}

public struct PersonRecord: Sendable, Codable {
    public var email: String
    public var displayName: String?
}
