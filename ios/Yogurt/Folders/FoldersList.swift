import SwiftUI
import YogurtKit

/// The folders, in the card: one list with every folder as a row (its icon on a small tile of its own colour, its
/// name, how many meetings it holds, and "…" for its menu), and New folder as the last row. A tap on a folder closes
/// the card and shows that folder's meetings. "…", or a press and hold, is Change icon, Rename and Delete; the first
/// two open the folder's card and Delete asks first, each in this card's place. With many folders the list scrolls
/// under the card's title.
struct FoldersCard: View {
    /// a folder was tapped: show its meetings
    let open: (String) -> Void
    let close: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(CardPresentation.self) private var presentation
    @State private var editing: FolderDraft?
    @State private var deleting: Folder?
    /// the small tile a folder's icon stands on
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 30
    /// between a folder's count and its menu at very large text, where the menu's dots fill their place to tap
    @ScaledMetric(relativeTo: .subheadline) private var menuGap: CGFloat = 6
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let _ = model.revision
        let folders = model.phoneFolders()
        let counts = model.folderCounts()
        // meetings still coming from the computer: a folder with none yet shows no count, not "0"
        let stillComing = model.engine.status.meetingsStillComing(holdsMeetings: true)
        ModalCard(title: S.folders, close: close) {
            VStack(alignment: .leading, spacing: CardLayout.buttonGap) {
                CardGroup {
                    ForEach(Array(folders.enumerated()), id: \.element.id) { index, folder in
                        row(folder, count: counts[folder.id] ?? 0, stillComing: stillComing)
                            .cardRow(first: index == 0)
                            .modifier(FolderEditMenu(edit: { rename in editing = FolderDraft(folder: folder, rename: rename) },
                                                     delete: { deleting = folder }))
                    }
                    CardOption(title: S.newFolder, first: folders.isEmpty,
                               action: { editing = FolderDraft() }) {
                        if !typeSize.isAccessibilitySize {
                            Image(systemName: "plus")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.muted)
                                .frame(width: tile, height: tile)
                                .background(Theme.control, in: RoundedRectangle(cornerRadius: tile * 0.3, style: .continuous))
                                .accessibilityHidden(true)
                        }
                    }
                    .accessibilityIdentifier("folders-new")
                }
                if model.folderChangesWait {
                    // as under a meeting's notes: the change is kept here and goes when the two next connect
                    note(S.changeQueued).accessibilityIdentifier("folders-waiting")
                }
            }
        }
        .cardDetail(item: $editing) { draft, done in FolderEditView(draft: draft, close: done) }
        .cardDetail(item: $deleting) { folder, done in FolderDeleteCard(folder: folder, close: done) }
        .onChange(of: presentation.settled) { if presentation.settled { applyLaunch() } }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(Theme.muted)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14)
            .padding(.top, 2)
    }

    private func row(_ folder: Folder, count: Int, stillComing: Bool) -> some View {
        let unknown = count == 0 && stillComing
        let spoken = unknown ? "" : S.meetingCount(count)
        let large = typeSize.isAccessibilitySize
        let tap: () -> Void = {
            close()
            open(folder.id)
        }
        return Group {
            if large {
                // very large text: still one row. The icon's tile stops growing, the count and the menu keep their
                // places at the end, and only the name wraps, between words and never inside one. Every name is the
                // same size: a word too wide for the room it has ends in an ellipsis
                HStack(spacing: 0) {
                    Button(action: tap) {
                        HStack(spacing: 12) {
                            glyph(folder)
                            WholeWords(text: folder.name, steady: true)
                                .font(.body.weight(.medium))
                                .foregroundStyle(Theme.ink)
                                .multilineTextAlignment(.leading)
                            // the count has its room first: the name takes what is left
                            Text(verbatim: unknown ? "" : "\(count)")
                                .font(.subheadline)
                                .monospacedDigit()
                                .foregroundStyle(Theme.muted)
                                .fixedSize()
                                .layoutPriority(1)
                        }
                        .padding(.vertical, 8)
                        .frame(minHeight: CardLayout.row)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(folder.name)
                    .accessibilityValue(spoken)
                    .accessibilityIdentifier("folder-row-\(folder.id)")
                    menuButton(folder).padding(.leading, menuGap).layoutPriority(1)
                }
                .padding(.leading, 14)
                .padding(.trailing, 2)
            } else {
                HStack(spacing: 0) {
                    Button(action: tap) {
                        HStack(spacing: 12) {
                            glyph(folder)
                            Text(folder.name)
                                .font(.body.weight(.medium))
                                .foregroundStyle(Theme.ink)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 8)
                            Text(verbatim: unknown ? "" : "\(count)")
                                .font(.subheadline)
                                .monospacedDigit()
                                .foregroundStyle(Theme.muted)
                        }
                        .padding(.vertical, 8)
                        .frame(minHeight: CardLayout.row)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(folder.name)
                    .accessibilityValue(spoken)
                    .accessibilityIdentifier("folder-row-\(folder.id)")
                    menuButton(folder)
                }
                .padding(.leading, 14)
                .padding(.trailing, 2)
            }
        }
    }

    /// A folder's icon on a small tile of its own colour, as the folder's card shows the one picked. The tile grows
    /// with the text up to the size of a place to tap and no further, and the icon on it stops growing with it, so at
    /// the largest text the row's width is the name's.
    private func glyph(_ folder: Folder) -> some View {
        let side = min(tile, CardLayout.control)
        return FolderGlyph(appearance: folder.appearance)
            .font(.subheadline)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .frame(width: side, height: side)
            .background(FolderStyle.tint(folder.appearance.color),
                        in: RoundedRectangle(cornerRadius: side * 0.3, style: .continuous))
    }

    /// "…" at the end of a folder's row: Change icon, Rename and Delete, as a press and hold on the row gives.
    private func menuButton(_ folder: Folder) -> some View {
        Menu {
            FolderActions(edit: { rename in editing = FolderDraft(folder: folder, rename: rename) },
                          delete: { deleting = folder })
        } label: {
            Image(systemName: "ellipsis")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.muted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape([.interaction, .contextMenuPreview], Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(S.more)
        .accessibilityValue(folder.name)
        .accessibilityIdentifier("folder-edit-\(folder.id)")
    }

    /// DEBUG launch arguments for captures: `-newFolder YES` opens the folder's card empty, `-editFolder <id>` on that
    /// folder, `-deleteFolder <id>` the question before deleting it.
    private func applyLaunch() {
        #if DEBUG
        let d = UserDefaults.standard
        if let id = d.string(forKey: "editFolder"), let folder = model.phoneFolders().first(where: { $0.id == id }) {
            editing = FolderDraft(folder: folder)
        } else if d.bool(forKey: "newFolder") {
            editing = FolderDraft()
        } else if let id = d.string(forKey: "deleteFolder"), let folder = model.phoneFolders().first(where: { $0.id == id }) {
            deleting = folder
        }
        #endif
    }
}
