import SwiftUI
import YogurtKit

/// A new folder, or one being changed, in the card: its name in a field, its icon (the computer's set) from a block of
/// eight across, so the 24 icons are three rows, its colour from the row of eight under that, and at the foot Cancel
/// beside the one thing to do. The name's field shows the icon in its colour as they are picked. A folder that
/// exists has a quiet Delete under the colours; it asks first, in the same card, and says the folder is deleted on
/// the computer too and that its meetings stay.
struct FolderEditView: View {
    let draft: FolderDraft
    /// a new folder was made
    let made: (Folder) -> Void
    let close: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(CardPresentation.self) private var presentation
    @State private var name: String
    @State private var appearance: FolderAppearance
    @State private var confirmDelete = false
    @State private var problem: String?
    /// the card has opened: coming back from the question about deleting is not opening it again
    @State private var opened = false
    @FocusState private var nameFocused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(draft: FolderDraft, made: @escaping (Folder) -> Void = { _ in }, close: @escaping () -> Void) {
        self.draft = draft
        self.made = made
        self.close = close
        _name = State(initialValue: draft.folder?.name ?? "")
        _appearance = State(initialValue: draft.folder?.appearance ?? FolderAppearance.standard)
    }

    var body: some View {
        Group {
            if confirmDelete, let folder = draft.folder {
                // the question takes the editor's place in the card; Cancel brings the editor back
                FolderDeleteCard(folder: folder, back: {
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { confirmDelete = false }
                }, close: close)
            } else {
                editor
            }
        }
        // Start Rename with the page so the keyboard lifts the card during the crossfade.
        .onChange(of: draft.rename || presentation.settled, initial: true) { _, ready in
            if ready { appeared() }
        }
    }

    private var editor: some View {
        let blank = Folder.name(name).isEmpty
        return ModalCard(title: draft.folder == nil ? S.newFolder : S.folder,
                         primary: CardAction(title: draft.folder == nil ? S.createFolder : S.save, disabled: blank,
                                             identifier: "folder-save", action: save),
                         secondary: CardAction(title: S.cancel, kind: .secondary, identifier: "folder-cancel", action: close),
                         close: close) {
            VStack(alignment: .leading, spacing: CardLayout.gap) {
                nameField
                iconGrid
                colorGrid
                if let problem {
                    CardText(text: problem, problem: true)
                        .accessibilityIdentifier("folder-problem")
                }
                if draft.folder != nil { deleteButton }
            }
            .sensoryFeedback(.selection, trigger: appearance)
        }
    }

    private var nameField: some View {
        HStack(spacing: 10) {
            FolderGlyph(appearance: appearance)
                .font(.body)
                .frame(minWidth: 24)
            TextField(S.folderName, text: $name)
                .focused($nameFocused)
                .submitLabel(.done)
                // Return is the card's one thing to do once there is a name; before that it puts the keyboard away
                .onSubmit {
                    if Folder.name(name).isEmpty { nameFocused = false } else { save() }
                }
                .foregroundStyle(Theme.ink)
                .accessibilityIdentifier("folder-name")
        }
        .cardField(lit: nameFocused)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: nameFocused)
    }

    /// How many stand in a row. The icons and the colours share it, so each colour stands under a column of icons.
    private var across: Int { CardLayout.swatchColumns(largeText: typeSize.isAccessibilitySize) }

    /// Rows of `across`, each cell as wide as the next: every row is full (24 icons, eight colours).
    private func grid<Item: Hashable, Cell: View>(_ items: [Item], @ViewBuilder cell: @escaping (Item) -> Cell) -> some View {
        let count = across
        let rows = stride(from: 0, to: items.count, by: count).map { Array(items[$0..<min($0 + count, items.count)]) }
        return VStack(spacing: 6) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(spacing: 6) {
                    ForEach(row, id: \.self) { item in
                        cell(item).frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }

    /// How a pick settles in: with a small spring, or at once with Reduce Motion.
    private var pick: Animation? {
        reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.6)
    }

    /// The icons in one block, as a list of choices is; the colours stand under it on the card itself.
    private var iconGrid: some View {
        CardGroup {
            grid(FolderIcon.allCases) { icon in iconTile(icon) }
                .padding(6)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(S.folderIcon)
    }

    /// One icon: plain on the card, and on a soft tile of the folder's colour with an edge when it is the one picked.
    private func iconTile(_ icon: FolderIcon) -> some View {
        let on = appearance.icon == icon
        return Button { appearance.icon = icon } label: {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(on ? FolderStyle.tint(appearance.color) : Color.clear)
                .aspectRatio(1, contentMode: .fit)
                .overlay {
                    FolderStyle.image(icon)
                        .font(.callout)
                        .foregroundStyle(on ? FolderStyle.ink(appearance.color) : Theme.muted)
                        .scaleEffect(on && !reduceMotion ? 1.12 : 1)
                }
                .overlay {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(FolderStyle.ink(appearance.color), lineWidth: 1.5)
                        .opacity(on ? 1 : 0)
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(pick, value: on)
        .accessibilityLabel(icon.label)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("folder-icon-\(icon.rawValue)")
    }

    private var colorGrid: some View {
        grid(FolderColor.allCases) { color in colorDot(color) }
            // as far in as the icons are in their block, so each colour stands under a column of icons
            .padding(.horizontal, 6)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(S.folderColor)
    }

    /// One colour: a dot, with a ring of its own colour round it when it is the one picked. At very large text the
    /// columns are wide, and the dot stops growing at the size of a place to tap.
    private func colorDot(_ color: FolderColor) -> some View {
        let on = appearance.color == color
        return Button { appearance.color = color } label: {
            Circle()
                .fill(FolderStyle.ink(color))
                .padding(on ? 5 : 6)
                .overlay {
                    Circle()
                        .strokeBorder(FolderStyle.ink(color), lineWidth: 2)
                        .opacity(on ? 1 : 0)
                }
                .aspectRatio(1, contentMode: .fit)
                .frame(maxWidth: 44)
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(pick, value: on)
        .accessibilityLabel(color.label)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("folder-color-\(color.rawValue)")
    }

    private var deleteButton: some View {
        Button(role: .destructive) {
            nameFocused = false
            problem = nil
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { confirmDelete = true }
        } label: {
            Label(S.deleteFolder, systemImage: "trash")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Theme.danger)
                .multilineTextAlignment(.leading)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .tint(Theme.danger)
        // a full-height place to tap, without pushing the card's foot away
        .padding(.vertical, -8)
        .accessibilityIdentifier("folder-delete")
    }

    private func appeared() {
        guard !opened else { return }
        opened = true
        // a new folder, and one being renamed, start with the keyboard up, on the name
        if draft.folder == nil || draft.rename { nameFocused = true }
        #if DEBUG
        // for captures: `-confirmDeleteFolder YES` with `-editFolder <id>` shows the question
        if draft.folder != nil, UserDefaults.standard.bool(forKey: "confirmDeleteFolder") {
            confirmDelete = true
        }
        #endif
    }

    private func save() {
        do {
            if let folder = draft.folder {
                try model.saveFolder(folder, name: name, appearance: appearance)
            } else {
                let folder = try model.createFolder(name: name, appearance: appearance)
                made(folder)
            }
            close()
        } catch {
            if let folder = draft.folder {
                problem = Folder.name(name) != folder.name ? S.cantRenameFolder : S.cantChangeFolderIcon
            } else {
                problem = S.cantCreateFolder
            }
        }
    }
}

/// The question before a folder is deleted, as a card: the folder's name in the title, what deleting does (with a
/// computer paired, that the folder goes there too; either way, that its meetings stay), Cancel and the red Delete.
/// When deleting fails the card stays and says so.
struct FolderDeleteCard: View {
    let folder: Folder
    /// Cancel, when the question stands in another card's place: back to that card. Else Cancel closes.
    var back: (() -> Void)? = nil
    let close: () -> Void
    @Environment(AppModel.self) private var model
    @State private var problem: String?

    var body: some View {
        ModalCard(title: S.deleteFolderTitle(folder.name),
                  primary: CardAction(title: S.deleteFolder, kind: .destructive, identifier: "folder-delete-confirm", action: delete),
                  secondary: CardAction(title: S.cancel, kind: .secondary, identifier: "folder-delete-cancel", action: back ?? close),
                  close: close) {
            VStack(alignment: .leading, spacing: CardLayout.gap) {
                CardText(text: model.deleteFolderBody)
                if let problem {
                    CardText(text: problem, problem: true)
                        .accessibilityIdentifier("folder-problem")
                }
            }
        }
    }

    private func delete() {
        do {
            try model.deleteFolder(folder)
            close()
        } catch {
            problem = S.cantDeleteFolder
        }
    }
}
