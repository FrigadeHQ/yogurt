import Foundation
import YogurtKit

/// Dates, durations and people, written the way desktop Yogurt writes them (app/src/shared/dates.ts).
enum Format {
    /// "Today", "Yesterday", a weekday this week, else "Tue, Nov 4" (with the year when it isn't this one).
    static func day(_ date: Date, now: Date = Date()) -> String {
        switch MeetingDay(date, now: now) {
        case .today: return S.today
        case .yesterday: return S.yesterday
        case .weekday: return date.formatted(.dateTime.weekday(.wide))
        case .date: return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        case .dateWithYear: return date.formatted(.dateTime.month(.abbreviated).day().year())
        }
    }

    /// The date beside a day's name on Home: "Tue, Dec 15" after Yesterday, "Dec 14" after a weekday. Nothing for Today,
    /// or for a day already written as its date.
    static func dayDetail(_ date: Date, now: Date = Date()) -> String? {
        switch MeetingDay(date, now: now) {
        case .yesterday: return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        case .weekday: return date.formatted(.dateTime.month(.abbreviated).day())
        case .today, .date, .dateWithYear: return nil
        }
    }

    static func time(_ date: Date) -> String { date.formatted(date: .omitted, time: .shortened) }

    static func duration(_ m: Meeting) -> String? {
        guard let end = m.endedAt else { return nil }
        return S.minutes(max(1, Int((end.timeIntervalSince(m.startedAt) / 60).rounded())))
    }

    /// First names, up to three, then "+ n".
    static func people(_ attendees: [Attendee], limit: Int = 3) -> String {
        let names = attendees.compactMap { a in
            (a.name?.split(separator: " ").first).map(String.init) ?? a.email
        }
        guard !names.isEmpty else { return S.personalNotes }
        let shown = names.prefix(limit).joined(separator: ", ")
        return names.count > limit ? S.andMore(shown, names.count - limit) : shown
    }

    /// "3:05" into a transcript.
    static func offset(_ ms: Int) -> String {
        let s = ms / 1000
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    static func bytes(_ n: Int64) -> String { n.formatted(.byteCount(style: .file)) }
}
