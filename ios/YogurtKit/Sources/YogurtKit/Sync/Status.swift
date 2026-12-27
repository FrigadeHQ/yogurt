import Foundation
import Observation

/// Where the phone stands with its computer, shown at the top of Home at all times so a failed connection is never silent.
public enum ConnectionStatus: Sendable, Hashable {
    case notPaired
    /// paired, looking for the computer on this Wi-Fi
    case searching
    case connecting(String)
    /// syncing: set while a sync is under way, nil once up to date. The number is the size of the batch in hand (or
    /// the recordings left to send), not how many meetings remain, so it is never shown.
    case connected(String, syncing: Int?)
    case offline(String, lastSync: Date?)
    /// a sentence the person can act on, e.g. "This computer doesn't recognise this iPhone any more. Pair again."
    case error(String)

    public var label: String { label(now: Date()) }

    // Looked up in the app's Localizable.xcstrings (the main bundle); English, the keys, where there is none (tests).
    public func label(now: Date) -> String {
        labelParts(now: now).joined(separator: " · ")
    }

    /// Only the separator in the translation starts a new line. Names and errors are opaque.
    public func labelParts(now: Date) -> [String] {
        switch self {
        case .notPaired: return [String(localized: "On this iPhone only")]
        case .searching: return [String(localized: "Looking for your computer…")]
        case .connecting(let name): return [String(localized: "Connecting to \(name)…")]
        case .connected(let name, nil):
            let format = NSLocalizedString("Connected to %@ · Synced just now", comment: "Connection and sync status")
            return Self.connectedParts(format, name: name)
        case .connected(_, syncing: _?): return [String(localized: "Syncing…")]
        case .offline(_, let last?):
            return String(localized: "Not on the same Wi-Fi · last synced \(relativeTime(last, now: now))")
                .components(separatedBy: " · ")
        case .offline(_, nil):
            return String(localized: "Not on the same Wi-Fi · not synced yet").components(separatedBy: " · ")
        case .error(let message): return [message]
        }
    }

    static func connectedParts(_ format: String, name: String) -> [String] {
        format.components(separatedBy: " · ").map { String(format: $0, name) }
    }

    /// The same, without the computer's name, for when the full one doesn't fit beside Home's buttons.
    public func shortLabel(now: Date) -> String {
        switch self {
        case .notPaired: label(now: now)
        case .searching: String(localized: "Looking…")
        case .connecting: String(localized: "Connecting…")
        case .connected(_, nil): String(localized: "Synced just now")
        case .offline(_, let last?): String(localized: "Offline · synced \(relativeTime(last, now: now))")
        case .offline(_, nil): String(localized: "Offline · not synced yet")
        case .connected, .error: label(now: now)
        }
    }

    /// Paired with a computer, whether or not it's reachable right now.
    public var isPaired: Bool { self != .notPaired }

    /// Home's pill is all about the computer, so a phone on its own shows none: only Settings mentions connecting.
    public var showsPill: Bool { isPaired }

    /// Meetings may still be on their way from the computer, so a list that is empty isn't known to be empty yet and
    /// must not say so. True while a sync is bringing meetings in batches or sending recordings. A sync that has only
    /// just begun (connecting, or "Syncing…") counts only while this iPhone holds no meeting at all (the first sync
    /// after pairing): once it holds some, that moment is the brief check each time the app opens, and an empty
    /// folder then really is empty. Finished is `.connected` with nothing left to sync; offline, looking for the
    /// computer and a problem aren't bringing anything, and say so in their own words.
    public func meetingsStillComing(holdsMeetings: Bool) -> Bool {
        switch self {
        case .connected(_, syncing: let n?): n > 0 || !holdsMeetings
        case .connecting: !holdsMeetings
        case .notPaired, .searching, .connected(_, syncing: nil), .offline, .error: false
        }
    }

    /// The paired computer's name, when the status knows it.
    public var computerName: String? {
        switch self {
        case .connecting(let name), .connected(let name, _), .offline(let name, _): name
        case .notPaired, .searching, .error: nil
        }
    }
}

/// "just now", "5 min ago", "2 h ago", "yesterday", "3 days ago": short enough for the status pill.
public func relativeTime(_ date: Date, now: Date = Date()) -> String {
    let s = max(0, now.timeIntervalSince(date))
    switch s {
    case ..<60: return String(localized: "just now")
    case ..<3600: let n = Int(s / 60); return String(localized: "\(n) min ago")
    case ..<86400: let n = Int(s / 3600); return String(localized: "\(n) h ago")
    case ..<(2 * 86400): return String(localized: "yesterday")
    default: let n = Int(s / 86400); return String(localized: "\(n) days ago")
    }
}

/// A computer running Yogurt seen on this Wi-Fi (Bonjour `_yogurt._tcp`).
public struct DiscoveredDesktop: Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    /// its Phone settings are open and showing a code
    public var pairing: Bool
    public init(id: String, name: String, pairing: Bool) { self.id = id; self.name = name; self.pairing = pairing }
}

/// What `ask` covers; nil asks across everything.
public struct AskScope: Sendable, Hashable, Codable {
    public var folderId: String?
    public var meetingIds: [String]?
    public init(folderId: String? = nil, meetingIds: [String]? = nil) { self.folderId = folderId; self.meetingIds = meetingIds }

    /// The computer cannot answer about an explicitly selected recording until it has received it.
    public func requiresPhone(in store: Store) -> Bool {
        meetingIds?.contains(where: store.awaitsFirstUpload) == true
    }
}

/// What the Ask sheet is set to cover: one meeting (opened from its note), a folder, or every meeting.
public enum AskChoice: Sendable, Hashable {
    case meeting(String), folder(String), all

    /// What Ask covers right now. Until a chip is tapped: the meeting whose note it was opened from, else every
    /// meeting, whichever list was showing behind the sheet (a folder picked on Home never narrows a question
    /// unseen). A tapped chip wins, unless it is a folder that no longer exists.
    public static func current(picked: AskChoice?, meetingId: String?, folderIds: [String]) -> AskChoice {
        switch picked {
        case .some(.folder(let id)) where !folderIds.contains(id): return .all
        case .some(let choice): return choice
        case .none: return meetingId.map(AskChoice.meeting) ?? .all
        }
    }

    /// What goes with the question; nil asks across everything.
    public var scope: AskScope? {
        switch self {
        case .meeting(let id): return AskScope(meetingIds: [id])
        case .folder(let id): return AskScope(folderId: id)
        case .all: return nil
        }
    }
}

/// Where a question in Ask is answered: the paired computer, which has every meeting and transcript, or this iPhone,
/// from what it holds itself. The person picks; the pick is remembered.
public enum AskPlace: String, Sendable, Hashable, Codable, CaseIterable {
    case computer, phone

    /// where the pick is kept
    public static let defaultsKey = "askPlace"

    /// The remembered pick: the computer until one is made, or when what is stored is not a place.
    public static func saved(in defaults: UserDefaults) -> AskPlace {
        guard let raw = defaults.string(forKey: defaultsKey), let place = AskPlace(rawValue: raw) else { return .computer }
        return place
    }

    public func save(in defaults: UserDefaults) {
        defaults.set(rawValue, forKey: AskPlace.defaultsKey)
    }

    /// What the next question will use. The pick, when it can answer right now; else the other one, when that can;
    /// nil when neither can (no computer connected, and no model on this iPhone).
    public static func used(picked: AskPlace, computerConnected: Bool, phoneCanAnswer: Bool, phoneOnly: Bool = false) -> AskPlace? {
        if phoneOnly { return phoneCanAnswer ? .phone : nil }
        switch picked {
        case .computer:
            if computerConnected { return .computer }
            return phoneCanAnswer ? .phone : nil
        case .phone:
            if phoneCanAnswer { return .phone }
            return computerConnected ? .computer : nil
        }
    }

    /// The computer was asked and did not answer, and this iPhone answered in its place: the answer has to say so.
    /// Not when the computer answered after all (a second try), and not when this iPhone was the one asked.
    public static func phoneSteppedIn(computerFailed: Bool?, answeredBy: AskAnswer.By) -> Bool {
        computerFailed == true && answeredBy == .phone
    }
}

/// The computer's answer to `ask`, with the passages it was drawn from.
public struct RemoteAnswer: Sendable, Hashable, Codable {
    public struct Source: Sendable, Hashable, Codable {
        /// the number the answer's [n] citations use for it (left out by an older desktop)
        public var n: Int?
        public var meetingId: String
        public var title: String
        public var atMs: Int?
        public var text: String
        public init(n: Int? = nil, meetingId: String, title: String, atMs: Int?, text: String) {
            self.n = n; self.meetingId = meetingId; self.title = title; self.atMs = atMs; self.text = text
        }
    }
    public var answer: String
    public var sources: [Source]
    public init(answer: String, sources: [Source]) { self.answer = answer; self.sources = sources }
}

/// The live and preview engines expose the same sync operations to the screens.
@MainActor
public protocol SyncEngineProtocol: AnyObject, Observable {
    var status: ConnectionStatus { get }
    /// computers seen on this Wi-Fi, for the pairing screen
    var discovered: [DiscoveredDesktop] { get }
    /// goes up each time synced data lands in the Store, so screens read it again
    var revision: Int { get }
    /// Whether the paired computer takes folders made, changed and deleted here: false for an older Yogurt on the
    /// computer, nil while that isn't known (no computer paired, or not connected since pairing).
    var takesFolderEdits: Bool? { get }
    func pair(with desktop: DiscoveredDesktop, code: String) async throws
    func syncNow() async
    func unpair()
    func ask(_ question: String, scope: AskScope?) async throws -> RemoteAnswer
    /// the app came to the front (true) or went to the background (false)
    func setForeground(_ on: Bool)
    /// Not paired: look for computers on this Wi-Fi while the connect screen is open. Looking makes iOS ask for the
    /// local network, so it never starts on its own.
    func lookForComputers(_ on: Bool)
}

public extension SyncEngineProtocol {
    func setForeground(_ on: Bool) {}
    func lookForComputers(_ on: Bool) {}
}
