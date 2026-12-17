import SwiftUI
import YogurtKit

/// One meeting in the list: the title, then one quiet line with the time, how long it ran and who was there. No rule
/// between meetings: the space between days does the grouping. The row says nothing about folders unless it is handed
/// some to name or to mark with a dot.
struct MeetingRow: View {
    let meeting: Meeting
    var folders: [Folder] = []
    /// in place of who was there: "Voice note" for a recording made on this iPhone
    var detail: String? = nil
    /// at the right while the note is still being written: "Writing notes…"
    var status: String? = nil
    /// folders on the phone: folders to name at the end of the quiet line
    var metaFolders: [Folder] = []
    /// folders on the phone: folders to mark with a quiet dot each, in one column at the row's trailing edge
    var dotFolders: [Folder] = []

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(meeting.title.isEmpty ? S.personalNotes : meeting.title)
                    .font(Theme.Typo.rowTitle)
                    .foregroundStyle(Theme.rowInk)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                FolderMeta.text(meta, folders: metaFolders)
                    .font(Theme.Typo.meta)
                    .foregroundStyle(Theme.muted)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                if !folders.isEmpty {
                    HStack(spacing: 6) { ForEach(folders) { MeetingFolderLabel(folder: $0) } }
                        .padding(.top, 4)
                }
                if typeSize.isAccessibilitySize, let status { statusLabel(status) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !typeSize.isAccessibilitySize, let status {
                statusLabel(status).frame(maxWidth: 150, alignment: .trailing)
            }
            // at very large text the words have the whole row: no dots
            if !typeSize.isAccessibilitySize, !dotFolders.isEmpty { folderDots }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 8)
        .frame(minHeight: 56)
        .accessibilityElement(children: .combine)
    }

    /// "9:05 AM · 3 min · Voice note", with only the parts this meeting has
    private var meta: String {
        var parts = [Format.time(meeting.startedAt)]
        if let duration = Format.duration(meeting) { parts.append(duration) }
        if let detail {
            parts.append(detail)
        } else if !meeting.attendees.isEmpty {
            parts.append(Format.people(meeting.attendees))
        }
        return parts.joined(separator: " · ")
    }

    /// The folders as dots only, centred on the row and ending at its trailing edge, so the dots of every row stand in
    /// one column. As wide for one dot as for two, so titles wrap at the same place. VoiceOver reads the names.
    private var folderDots: some View {
        HStack(spacing: 4) {
            ForEach(dotFolders) { FolderDot(color: $0.appearance.color, quiet: true) }
        }
        .frame(minWidth: 16, alignment: .trailing)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(dotFolders.map(\.name).joined(separator: ", "))
    }

    private func statusLabel(_ text: String) -> some View {
        HStack(alignment: .center, spacing: 6) {
            Circle().fill(Theme.accent).frame(width: 6, height: 6)
            Text(text)
                .font(Theme.Typo.status)
                .foregroundStyle(Theme.muted)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
        }
    }
}

/// A day's name over its meetings, with the date beside it when the name alone doesn't say it. Quiet, with more air
/// above it than there is between two meetings, so a day reads as one group without a rule.
///
/// The two are never squeezed into one line: when they do not fit side by side (very large text, a long language) the
/// date drops to its own line under the name, so no word is broken with a hyphen.
struct DayHeader: View {
    let label: String
    var detail: String? = nil

    var body: some View {
        Group {
            if let detail {
                ViewThatFits(in: .horizontal) {
                    // side by side, each on one line
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        name.fixedSize()
                        date(detail).fixedSize()
                    }
                    // the date under the name, each on one line
                    VStack(alignment: .leading, spacing: 2) {
                        name.fixedSize()
                        date(detail).fixedSize()
                    }
                    // wider than the screen even alone: the name a little smaller before it would break
                    VStack(alignment: .leading, spacing: 2) {
                        name.lineLimit(2).minimumScaleFactor(0.7)
                        date(detail)
                    }
                }
            } else {
                // a name alone has the whole line: it wraps between its words, and shrinks a little before a word breaks
                name.lineLimit(2).minimumScaleFactor(0.7)
            }
        }
        .padding(.top, 26)
        .padding(.bottom, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var name: some View {
        Text(label)
            .font(Theme.Typo.dayHeader)
            .foregroundStyle(Theme.muted)
    }

    private func date(_ detail: String) -> some View {
        Text(detail)
            .font(Theme.Typo.dayDetail)
            .foregroundStyle(Theme.faint)
    }
}

/// A folder name under a meeting title.
struct MeetingFolderLabel: View {
    let folder: Folder
    var body: some View {
        HStack(spacing: 5) {
            FolderDot(color: folder.appearance.color)
            Text(folder.name).lineLimit(1)
        }
        .font(.caption)
        .foregroundStyle(Theme.written)
    }
}

/// Who was there, as a small pill beside the folder's.
struct MeetingPeoplePill: View {
    let names: String
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "person.2").font(.caption2).accessibilityHidden(true)
            Text(names).lineLimit(2)
        }
        .font(.caption.weight(.medium))
        .foregroundStyle(Theme.written)
        .padding(.horizontal, 9)
        .padding(.vertical, 3)
        .frame(minHeight: 24)
        .background(Theme.control, in: RoundedRectangle(cornerRadius: Theme.Radius.pill, style: .continuous))
    }
}

#Preview {
    let start = Date().addingTimeInterval(-3600)
    VStack(spacing: 0) {
        DayHeader(label: "Yesterday", detail: "Tue, Dec 15")
        MeetingRow(meeting: Meeting(id: "1", title: "Weekly product sync", startedAt: start, endedAt: start.addingTimeInterval(2520),
                                    attendees: [Attendee(name: "Maya Chen", email: nil), Attendee(name: "Leo Park", email: nil)],
                                    app: "Zoom", trashedAt: nil, language: nil),
                   folders: [Folder(id: "f", name: "Product", createdAt: start)])
        MeetingRow(meeting: Meeting(id: "2", title: "Coffee with Priya", startedAt: start, endedAt: nil,
                                    attendees: [Attendee(name: "Priya Nair", email: nil)], app: nil, trashedAt: nil, language: nil),
                   detail: "Voice note", status: "Writing notes…")
    }
    .padding()
}
