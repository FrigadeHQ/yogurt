import Foundation

/// The heading and optional detail depend on calendar days, even across a clock change.
public enum MeetingDay: Sendable, Equatable {
    case today, yesterday, weekday, date, dateWithYear

    public init(_ date: Date, now: Date, calendar: Calendar = .current) {
        let start = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        switch calendar.dateComponents([.day], from: start, to: today).day ?? 0 {
        case 0: self = .today
        case 1: self = .yesterday
        case 2...6: self = .weekday
        default:
            self = calendar.component(.year, from: date) == calendar.component(.year, from: now) ? .date : .dateWithYear
        }
    }
}
