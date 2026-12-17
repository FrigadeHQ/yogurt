import SwiftUI
import YogurtKit

/// Home's quiet filter row with folders on the phone, and the place folders are made and looked after: All meetings,
/// each folder with its dot and the Trash when it holds something scroll sideways (the chip cut by the row's end fades
/// out there when its dot and the start of its name are in the row, and is not drawn at all when less is, so the row
/// never ends in a folder's dot with no name); at the end of the row,
/// always in reach and never scrolled away, one small button opens the list of folders, where each can be changed and
/// a new one made. Pressing and holding a folder is the shortcut: Change icon, Rename and Delete, as its menu on the
/// computer. Before the first folder exists the row is only "New folder" (with the Trash and All meetings when there
/// is a Trash).
struct HomeFolderRow: View {
    let folders: [Folder]
    let hasTrash: Bool
    /// the folder whose meetings are showing, if one is
    let selected: String?
    let trashSelected: Bool
    let awaitingPick: Bool
    let pickAll: () -> Void
    let pickFolder: (String) -> Void
    let pickTrash: () -> Void
    let manage: () -> Void
    let create: () -> Void
    /// the folder, and whether its name is what is being changed
    let edit: (Folder, Bool) -> Void
    let delete: (Folder) -> Void

    var body: some View {
        HStack(spacing: 0) {
            chips
            // outside the scrolling part, so it is there however many folders there are
            if !folders.isEmpty { manageButton }
        }
        .padding(.trailing, folders.isEmpty ? 0 : -12)
    }

    private var chips: some View {
        // Reveal after the card closes, even if it picked the current folder again.
        ChipRow(revealFolder: awaitingPick ? nil : selected) { room in
            // with nothing to choose between, "All meetings" would be a filter of one
            if !folders.isEmpty || hasTrash {
                chip(S.allMeetings, on: selected == nil && !trashSelected, action: pickAll)
                    .accessibilityIdentifier("home-filter-all")
                    .wholeChip(in: room)
            }
            ForEach(folders) { folder in
                chip(folder.name, dot: folder.appearance.color, on: selected == folder.id) { pickFolder(folder.id) }
                    .modifier(FolderEditMenu(edit: { rename in edit(folder, rename) }, delete: { delete(folder) }))
                    .accessibilityIdentifier("home-filter-\(folder.id)")
                    .wholeChip(in: room)
                    .folderChip(folder.id)
            }
            if hasTrash {
                chip(S.trash, on: trashSelected, action: pickTrash)
                    .accessibilityIdentifier("home-filter-trash")
                    .wholeChip(in: room)
            }
            // the way to the first folder; after that, folders are made in the list the end button opens
            if folders.isEmpty { newButton.wholeChip(in: room) }
        }
    }

    private func chip(_ name: String, dot: FolderColor? = nil, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                // the name is read first: the dot is quiet, and has its full colour only on the filter showing
                if let dot { FolderDot(color: dot, quiet: !on) }
                Text(name).lineLimit(1).truncationMode(.tail)
            }
            // quiet words in a row: only the one showing has a soft neutral fill, and the accent stays with Record
            .font(.footnote.weight(.medium))
            .foregroundStyle(on ? Theme.ink : Theme.muted)
            .padding(.horizontal, 11)
            // room over and under the words at every text size, so the fill never crowds them
            .padding(.vertical, 6)
            .frame(minHeight: 30)
            .background(on ? Theme.control : .clear, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// "New folder", in the row's own quiet words: the way to the first folder and to every one after it.
    private var newButton: some View {
        Button(action: create) {
            HStack(spacing: 5) {
                Image(systemName: "plus")
                    .font(.caption.weight(.semibold))
                    .accessibilityHidden(true)
                Text(S.newFolder).lineLimit(1)
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(Theme.muted)
            .padding(.horizontal, 11)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("home-new-folder")
    }

    private var manageButton: some View {
        Button(action: manage) {
            // "more about folders": the list, where each can be changed and a new one made
            Image(systemName: "ellipsis")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.muted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(S.folders)
        .accessibilityIdentifier("home-folders")
    }
}

/// A folder's long press: Change icon, Rename and Delete, as its menu on the computer.
struct FolderEditMenu: ViewModifier {
    /// true when the name is what is being changed
    let edit: (Bool) -> Void
    let delete: () -> Void

    func body(content: Content) -> some View {
        content.contextMenu { FolderActions(edit: edit, delete: delete) }
    }
}

/// The same actions for the ellipsis and a long press.
struct FolderActions: View {
    let edit: (Bool) -> Void
    let delete: () -> Void

    var body: some View {
        Button(S.changeIcon, systemImage: "paintpalette") { edit(false) }
            .tint(Theme.ink)
        Button(S.rename, systemImage: "pencil") { edit(true) }
            .tint(Theme.ink)
        Button(S.deleteFolder, systemImage: "trash", role: .destructive, action: delete)
            .tint(Color(uiColor: .systemRed))
    }
}

/// A meeting row's quiet line with its folders at the end: "9:05 AM · 3 min · ● Team", each dot in the folder's colour.
/// Only for a row that names its folders (`RowFolders.inline`); with none to name it is the plain line.
@MainActor
enum FolderMeta {
    static func text(_ meta: String, folders: [Folder]) -> Text {
        guard !folders.isEmpty else { return Text(meta) }
        var line = AttributedString(meta)
        var spoken = meta
        // two by name, the rest as a count, as on the computer
        for folder in folders.prefix(2) {
            line += AttributedString(" · ")
            var dot = AttributedString("●\u{00A0}")
            dot.foregroundColor = FolderStyle.ink(folder.appearance.color)
            line += dot
            line += AttributedString(folder.name)
            spoken += ", " + folder.name
        }
        if folders.count > 2 {
            let more = " +" + String(folders.count - 2)
            line += AttributedString(more)
            spoken += more
        }
        // VoiceOver reads the names, not the dots
        return Text(line).accessibilityLabel(Text(spoken))
    }
}

/// Under a note's title with folders on the phone: each folder the note is in as a pill in its colour, or a quiet
/// "Add to folder" when it is in none. A tap on any of them opens the folder picker.
struct NoteFolderPills: View {
    let meetingId: String
    let pick: () -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        let _ = model.revision
        let folders = model.phoneFolders(of: meetingId)
        if folders.isEmpty {
            Button(action: pick) {
                HStack(spacing: 6) {
                    Image(systemName: "folder").font(.caption2).accessibilityHidden(true)
                    Text(S.addToFolder).lineLimit(2)
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 9)
                .padding(.vertical, 3)
                .frame(minHeight: 24)
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.pill, style: .continuous).strokeBorder(Theme.line))
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // a full-height place to tap, without pushing the lines around it apart
            .padding(.vertical, -10)
            .accessibilityIdentifier("note-add-to-folder")
        } else {
            ForEach(folders) { folder in
                let spoken = S.folder + ", " + folder.name
                Button(action: pick) {
                    FolderPill(folder: folder)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.vertical, -10)
                .accessibilityLabel(spoken)
                .accessibilityIdentifier("note-folder-\(folder.id)")
            }
        }
    }
}

/// A Home row's long press with folders on the phone: Add to folder. With them off, or for a meeting in the Trash, the
/// row has no menu at all.
struct FolderRowMenu: ViewModifier {
    let on: Bool
    let pick: () -> Void

    @ViewBuilder func body(content: Content) -> some View {
        if FolderFeature.isOn && on {
            content.contextMenu {
                Button(action: pick) { Label(S.addToFolder, systemImage: "folder") }
                    .tint(Theme.ink)
            }
        } else {
            content
        }
    }
}

/// The meeting a row's long press picked folders for.
struct FolderPick: Identifiable {
    let id = UUID()
    let meetingId: String
}

/// What Home opens for folders, each in the card: the folders a meeting is in, the list of folders, a new folder or
/// one the row's menu picked, and the question before a folder is deleted. None opens with folders off.
struct HomeFolderSheets: ViewModifier {
    @Binding var picking: FolderPick?
    @Binding var showFolders: Bool
    @Binding var editing: FolderDraft?
    @Binding var deleting: Folder?
    /// a folder was tapped in the list: show its meetings
    let open: (String) -> Void

    func body(content: Content) -> some View {
        content
            .modalCard(item: $picking) { pick, close in FolderPickerSheet(meetingId: pick.meetingId, close: close) }
            .modalCard(isPresented: $showFolders) { close in FoldersCard(open: open, close: close) }
            .modalCard(item: $editing, followsKeyboard: editing?.rename == true) { draft, close in
                FolderEditView(draft: draft, close: close)
            }
            .modifier(FolderDeleteQuestion(folder: $deleting))
    }
}

/// Asks before a folder is deleted, in a card, in the edit card's own words: it says the folder is deleted on the
/// computer too (when one is paired) and that its meetings stay.
struct FolderDeleteQuestion: ViewModifier {
    @Binding var folder: Folder?

    func body(content: Content) -> some View {
        content.modalCard(item: $folder) { picked, close in FolderDeleteCard(folder: picked, close: close) }
    }
}
