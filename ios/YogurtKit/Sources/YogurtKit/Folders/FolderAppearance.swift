import Foundation

// A folder's icon and colour, by the names the computer keeps them under (app/src/shared/folderAppearance.ts), so a
// folder made on the phone has the same fields as one made there.

public enum FolderIcon: String, Sendable, Codable, CaseIterable, Hashable {
    case folder, star, heart, flag, bookmark, briefcase, users, handshake, message, video, calendar, clock, target, lightbulb
    case rocket, code, palette, megaphone, graduation, book, flask, coffee, house, plane
}

public enum FolderColor: String, Sendable, Codable, CaseIterable, Hashable {
    case `default`, violet, blue, teal, green, amber, orange, rose
}

public struct FolderAppearance: Sendable, Codable, Hashable {
    public var icon: FolderIcon
    public var color: FolderColor

    public init(icon: FolderIcon = .folder, color: FolderColor = .default) {
        self.icon = icon
        self.color = color
    }

    /// A plain folder in the default ink: what the computer gives a folder nobody dressed.
    public static let standard = FolderAppearance()

    enum CodingKeys: String, CodingKey { case icon, color }

    /// An icon or colour this version doesn't know (or none at all) reads as the plain one, as on the computer.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let iconName = (try? c.decodeIfPresent(String.self, forKey: .icon)) ?? ""
        let colorName = (try? c.decodeIfPresent(String.self, forKey: .color)) ?? ""
        icon = FolderIcon(rawValue: iconName) ?? .folder
        color = FolderColor(rawValue: colorName) ?? .default
    }
}
