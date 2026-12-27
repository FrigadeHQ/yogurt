import Foundation
import YogurtKit

/// Folders on the phone, in the computer's own words where it has them (app/src/renderer/src/components/FolderDialogs.tsx).
extension S {
    static let newFolder = String(localized: "New folder")
    static let folderName = String(localized: "Folder name")
    static let createFolder = String(localized: "Create folder")
    static let folderIcon = String(localized: "Icon")
    static let folderColor = String(localized: "Color")
    static let deleteFolder = String(localized: "Delete folder")
    /// a folder's menu, as on the computer: opens the editor, where the icon and the colour are
    static let changeIcon = String(localized: "Change icon")
    static func deleteFolderTitle(_ name: String) -> String { String(localized: "Delete “\(name)”?") }
    /// with no computer paired
    static let deleteFolderBody = String(localized: "Only the folder is deleted. Its meetings stay in Meetings.")
    /// with a computer paired: the folder goes there too
    static let deleteFolderEverywhere = String(localized: "The folder is deleted on your computer too. Its meetings stay in Meetings.")
    static let cantCreateFolder = String(localized: "Couldn't create this folder.")
    static let cantRenameFolder = String(localized: "Couldn't rename this folder.")
    static let cantChangeFolderIcon = String(localized: "Couldn't change this folder's icon.")
    static let cantDeleteFolder = String(localized: "Couldn't delete this folder.")
    /// a folder's page with no meetings in it
    static func nothingIn(_ name: String) -> String { String(localized: "Nothing in \(name) yet") }
    static let cantAddToFolder = String(localized: "Yogurt couldn't add this note to the folder. Try again.")
}

extension FolderColor {
    /// what VoiceOver calls it
    var label: String {
        switch self {
        case .default: String(localized: "Default")
        case .violet: String(localized: "Purple")
        case .blue: String(localized: "Blue")
        case .teal: String(localized: "Teal")
        case .green: String(localized: "Green")
        case .amber: String(localized: "Amber")
        case .orange: String(localized: "Orange")
        case .rose: String(localized: "Pink")
        }
    }
}

extension FolderIcon {
    /// what VoiceOver calls it
    var label: String {
        switch self {
        case .folder: S.folder
        case .star: String(localized: "Star")
        case .heart: String(localized: "Heart")
        case .flag: String(localized: "Flag")
        case .bookmark: String(localized: "Bookmark")
        case .briefcase: String(localized: "Briefcase")
        case .users: S.people
        case .handshake: String(localized: "Handshake")
        case .message: String(localized: "Conversation")
        case .video: String(localized: "Video")
        case .calendar: String(localized: "Calendar")
        case .clock: String(localized: "Clock")
        case .target: String(localized: "Target")
        case .lightbulb: String(localized: "Idea")
        case .rocket: String(localized: "Rocket")
        case .code: String(localized: "Code")
        case .palette: String(localized: "Palette")
        case .megaphone: String(localized: "Megaphone")
        case .graduation: String(localized: "Graduation cap")
        case .book: String(localized: "Book")
        case .flask: String(localized: "Flask")
        case .coffee: String(localized: "Coffee")
        case .house: String(localized: "House")
        case .plane: String(localized: "Plane")
        }
    }
}
