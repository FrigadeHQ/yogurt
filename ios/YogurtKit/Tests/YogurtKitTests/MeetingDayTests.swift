import Foundation
import Testing
@testable import YogurtKit

@Suite struct MeetingDayTests {
    private var calendar: Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        return cal
    }

    private func day(_ year: Int, _ month: Int, _ day: Int, hour: Int = 12) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    @Test func recentDaysGiveWayToDatesAfterSixDays() {
        let now = day(2026, 6, 10)
        #expect(MeetingDay(day(2026, 6, 10, hour: 1), now: now, calendar: calendar) == .today)
        #expect(MeetingDay(day(2026, 6, 9), now: now, calendar: calendar) == .yesterday)
        #expect(MeetingDay(day(2026, 6, 8), now: now, calendar: calendar) == .weekday)
        #expect(MeetingDay(day(2026, 6, 4), now: now, calendar: calendar) == .weekday)
        #expect(MeetingDay(day(2026, 6, 3), now: now, calendar: calendar) == .date)
    }

    @Test func recentDaysTakePrecedenceOverTheYear() {
        let now = day(2026, 1, 1)
        #expect(MeetingDay(day(2025, 12, 31), now: now, calendar: calendar) == .yesterday)
        #expect(MeetingDay(day(2025, 12, 30), now: now, calendar: calendar) == .weekday)
        #expect(MeetingDay(day(2025, 12, 25), now: now, calendar: calendar) == .dateWithYear)
    }

    @Test func clockChangesDoNotMoveDayBoundaries() {
        let spring = day(2026, 3, 8, hour: 0)
        let autumn = day(2026, 11, 1, hour: 0)
        #expect(MeetingDay(spring, now: day(2026, 3, 9, hour: 0), calendar: calendar) == .yesterday)
        #expect(MeetingDay(autumn, now: day(2026, 11, 1, hour: 23), calendar: calendar) == .today)
        #expect(MeetingDay(autumn, now: day(2026, 11, 2, hour: 0), calendar: calendar) == .yesterday)
    }
}
