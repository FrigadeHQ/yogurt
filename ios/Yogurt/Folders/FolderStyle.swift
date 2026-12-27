import SwiftUI
import UIKit
import YogurtKit

/// A folder's colour and icon as the phone draws them: the computer's inks (app/src/renderer/src/workspace.css,
/// `[data-folder-color]`), light and dark, and the nearest system symbol for each of its icons.
@MainActor
enum FolderStyle {
    static func ink(_ color: FolderColor) -> Color {
        switch color {
        case .default: Theme.written
        case .violet: Theme.accent
        case .blue: dynamic(0x2868BA, 0x87B5F4)
        case .teal: dynamic(0x157D80, 0x72CECE)
        case .green: dynamic(0x388044, 0x92C88A)
        case .amber: dynamic(0x976B0D, 0xE5BD68)
        case .orange: dynamic(0xB5581E, 0xEFA777)
        case .rose: dynamic(0xBE4675, 0xE99DBB)
        }
    }

    /// the soft fill behind a folder's name or icon
    static func tint(_ color: FolderColor) -> Color {
        color == .default ? Theme.control : ink(color).opacity(0.12)
    }

    /// how much of its ink a quiet dot keeps
    static let quietStrength = 0.5

    /// An icon as the phone draws it: the computer's own rocket and handshake (Assets.xcassets, from Icons.tsx),
    /// as iOS has no symbol for either, and the nearest system symbol for the rest.
    static func image(_ icon: FolderIcon) -> Image {
        switch icon {
        case .rocket: Image("FolderRocket")
        case .handshake: Image("FolderHandshake")
        default: Image(systemName: symbol(icon))
        }
    }

    /// The system symbol for an icon; the plain folder if this iPhone has no symbol by that name.
    private static func symbol(_ icon: FolderIcon) -> String {
        let name: String = switch icon {
        case .folder: "folder"
        case .star: "star"
        case .heart: "heart"
        case .flag: "flag"
        case .bookmark: "bookmark"
        case .briefcase: "briefcase"
        case .users: "person.2"
        case .handshake: "hand.wave"
        case .message: "bubble.left.and.bubble.right"
        case .video: "video"
        case .calendar: "calendar"
        case .clock: "clock"
        case .target: "target"
        case .lightbulb: "lightbulb"
        case .rocket: "paperplane"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .palette: "paintpalette"
        case .megaphone: "megaphone"
        case .graduation: "graduationcap"
        case .book: "book"
        case .flask: "flask"
        case .coffee: "cup.and.saucer"
        case .house: "house"
        case .plane: "airplane"
        }
        return UIImage(systemName: name) == nil ? "folder" : name
    }

    // nonisolated: SwiftUI resolves dynamic colours on its async render thread during animations; a provider
    // closure inheriting the enum's main-actor isolation traps there (crash on picking an icon in the folder card)
    nonisolated private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

/// A folder's icon in its colour.
struct FolderGlyph: View {
    let appearance: FolderAppearance

    var body: some View {
        FolderStyle.image(appearance.icon)
            .foregroundStyle(FolderStyle.ink(appearance.color))
            .accessibilityHidden(true)
    }
}

/// The small dot that stands for a folder beside its name.
struct FolderDot: View {
    let color: FolderColor
    /// beside words that should be read first (a filter that isn't the one showing, a meeting's row): the same dot
    /// with its colour at reduced strength
    var quiet = false

    var body: some View {
        Circle()
            .fill(FolderStyle.ink(color).opacity(quiet ? FolderStyle.quietStrength : 1))
            .frame(width: 6, height: 6)
            .accessibilityHidden(true)
    }
}

/// A folder's name as a small pill in its own colour, as on the computer.
struct FolderPill: View {
    let folder: Folder

    var body: some View {
        HStack(spacing: 6) {
            FolderDot(color: folder.appearance.color)
            Text(folder.name).lineLimit(2)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(FolderStyle.ink(folder.appearance.color))
        .padding(.horizontal, 9)
        .padding(.vertical, 3)
        .frame(minHeight: 24)
        .background(FolderStyle.tint(folder.appearance.color), in: RoundedRectangle(cornerRadius: Theme.Radius.pill, style: .continuous))
    }
}

/// What the folder editor opens with: a folder to change, or nothing for a new one.
struct FolderDraft: Identifiable {
    let id = UUID()
    var folder: Folder? = nil
    /// asked for by "Rename": the editor opens with the keyboard up, on the name
    var rename = false
}
