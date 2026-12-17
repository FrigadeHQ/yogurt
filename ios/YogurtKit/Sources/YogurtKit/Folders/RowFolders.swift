import Foundation

/// How much a list of meetings says about the folders each meeting is in. The filters above the list are the way to
/// see a folder's meetings, and a meeting names its folders once it is open, so by default a row says nothing.
public enum RowFolders: String, Sendable, CaseIterable, Hashable {
    /// nothing in the row
    case hidden = "none"
    /// a small dot in each folder's colour at the row's trailing edge, without the name
    case dot
    /// each folder by name, after its dot, at the end of the row's quiet line
    case inline

    public static let standard = RowFolders.hidden

    /// A row has room for this many dots.
    public static let mostDots = 2

    /// From a setting's words ("none", "dot", "inline"); anything else, or nothing, is the standard.
    public init(setting: String?) {
        self = setting.flatMap { RowFolders(rawValue: $0.lowercased()) } ?? RowFolders.standard
    }

    /// The folders a row names at the end of its quiet line, of those its meeting is in: all of them, in their
    /// order, but never the folder the whole list is already filtered to.
    public func named(_ folders: [Folder], listFolder: String?) -> [Folder] {
        self == .inline ? folders.filter { $0.id != listFolder } : []
    }

    /// The folders a row shows as dots, of those its meeting is in: the first two, and never the folder the whole
    /// list is already filtered to.
    public func dots(_ folders: [Folder], listFolder: String?) -> [Folder] {
        self == .dot ? Array(folders.filter { $0.id != listFolder }.prefix(RowFolders.mostDots)) : []
    }
}
