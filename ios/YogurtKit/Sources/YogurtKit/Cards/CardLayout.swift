import Foundation

/// The card that short forms, choices and questions open in: a rounded sheet of glass floating over the screen, held
/// in from its edges, resting on the foot of the screen or just above the keyboard. Its measurements and the few
/// rules about where it sits and when a pull puts it away are kept here, away from the drawing, so they can be checked.
public enum CardLayout {
    /// from the screen's edges to the card, and from the keyboard to the card
    public static let inset: CGFloat = 12
    /// the card's corners
    public static let radius: CGFloat = 36
    /// from the card's edge to its fields, rows and buttons
    public static let padding: CGFloat = 16
    /// from the card's edge to its title and the rules under and over what it holds
    public static let titleInset: CGFloat = 20
    /// the title's row
    public static let titleRow: CGFloat = 56
    /// the round close mark in the title's row (its place to tap is the usual 44)
    public static let closeMark: CGFloat = 24
    /// the place to tap that a button has, whatever is drawn of it
    public static let control: CGFloat = 44
    /// a button's capsule as it is drawn
    public static let button: CGFloat = 40
    /// a field to type in
    public static let field: CGFloat = 40
    /// a field's corners
    public static let controlRadius: CGFloat = 12
    /// one row in a list of things to choose from
    public static let row: CGFloat = 46
    /// the corners of a list of rows
    public static let groupRadius: CGFloat = 16
    /// how far the end of a row of chips fades out over the chip that is cut there
    public static let chipFade: CGFloat = 32
    /// how far the end of a row of chips fades out where no cut chip shows: less than a chip's own edge, so it never
    /// reaches a name
    public static let chipEdge: CGFloat = 10
    /// from a chip's leading edge to the first letter of its name, past its dot
    public static let chipName: CGFloat = 23
    /// the least of a cut chip's name worth showing, at the ordinary text size: about three letters
    public static let chipLetters: CGFloat = 24
    /// between two things in the card
    public static let gap: CGFloat = 14
    /// between the two buttons at the foot, and between two rows to choose from
    public static let buttonGap: CGFloat = 8
    /// how long the card takes to go
    public static let leave: TimeInterval = 0.16

    /// A bottom safe area this deep or deeper is the keyboard; the strip under the Home indicator is far shallower.
    static let keyboardFrom: CGFloat = 100

    /// How far the card stands off the bottom of the room it is given, which ends where the bottom safe area starts.
    /// Above the keyboard: the same gap as at its sides. With no keyboard it rests on the line over the Home
    /// indicator, which is already further from the screen's edge than the gap; on a screen with no such strip it
    /// keeps the gap from the edge itself.
    public static func bottomGap(safeAreaBottom: CGFloat) -> CGFloat {
        if keyboardUp(safeAreaBottom: safeAreaBottom) { return inset }
        return max(0, inset - max(0, safeAreaBottom))
    }

    /// Whether the bottom safe area is the keyboard's. Then the gap under the card is filled in plain, so no line of
    /// the screen behind shows cut off between the card and the keyboard.
    public static func keyboardUp(safeAreaBottom: CGFloat) -> Bool {
        safeAreaBottom >= keyboardFrom
    }

    /// The widest a chip may be in a row this wide: the row less the fade at its end, so a chip at rest is never
    /// partly faded, and never narrower than a place to tap.
    public static func chipCap(row: CGFloat) -> CGFloat {
        max(control, row - chipFade)
    }

    /// Reveal a picked chip cut by either edge or under the long fade. The short fade only covers padding.
    public static func folderToReveal(_ picked: String?, frame: CGRect?, row: CGFloat, fade: CGFloat, rightToLeft: Bool) -> String? {
        guard let picked, let frame, row > 0, row.isFinite else { return nil }
        let covered = fade > chipEdge ? fade : 0
        let leading = rightToLeft ? row - frame.maxX : frame.minX
        let trailing = rightToLeft ? frame.minX : row - frame.maxX
        return leading < -0.5 || trailing < covered - 0.5 ? picked : nil
    }

    /// How a row of chips stands, given each chip's width in order, the space between two chips, the row's width
    /// and `need`: how much of a chip has to be inside the row for it to be worth showing (its edge, its dot and the
    /// first letters of its name; never less than the fade).
    ///
    /// At rest at its start:
    /// - Every chip fits: nothing is added and nothing fades.
    /// - The first chip that does not fit has at least `need` inside the row: it is drawn, cut by the row's end and
    ///   fading out under the full fade, so the row reads as going on.
    /// - It has less than that inside the row: none of it shows. The room it leaves is shared out between the chips
    ///   before it, so the last of them ends where the row ends and the cut chip starts beyond it; only the row's
    ///   very edge fades. Nothing is left that reads as a chip gone missing, or as a dot with no name. (With one
    ///   chip before it there is nothing to share the room between: that chip stays where it is, and the cut chip
    ///   is still put beyond the row's end.)
    ///
    /// At rest at its end: the row only ever rests with a chip at its leading edge, so room is kept after the last
    /// chip (`tail`) to make the row's end such a place: the first one where the last chip is whole and clear of
    /// the fade. Without it the row would stop one chip short, with the last chip cut and out of reach.
    public static func chipRest(widths: [CGFloat], spacing: CGFloat, row: CGFloat, need: CGFloat) -> ChipRest {
        let start = chipStart(widths: widths, spacing: spacing, row: row, need: need)
        guard start.fade > 0 else { return ChipRest(spread: 0, fade: 0, tail: 0) }
        let gap = spacing + start.spread
        // what the fade covers of the row's end, where a chip's name could be: the short fade never reaches one
        let covered = start.fade > chipEdge ? start.fade : 0
        var starts: [CGFloat] = []
        var next: CGFloat = 0
        for width in widths {
            starts.append(next)
            next += width + gap
        }
        // where the last chip ends
        let end = next - gap
        // the least the row has to move for the last chip to be whole and clear of the fade
        let reach = end + covered - row
        // the first place it can rest from there on; a point to spare, so that place is inside what can be reached
        let stop = starts.first(where: { $0 >= reach }) ?? starts.last ?? 0
        let room = max(covered, stop + 1 - (end - row))
        return ChipRest(spread: start.spread, fade: start.fade, tail: max(0, room - gap))
    }

    /// The places a row of chips can come to rest, as how far it has moved from its start: the start, then each
    /// chip at the row's leading edge for as far as there is row to move. The last of them is the row's end.
    public static func chipStops(widths: [CGFloat], spacing: CGFloat, row: CGFloat, rest: ChipRest) -> [CGFloat] {
        guard !widths.isEmpty else { return [] }
        // everything fits: the row does not move
        guard rest.fade > 0, row.isFinite else { return [0] }
        let gap = spacing + rest.spread
        var starts: [CGFloat] = []
        var next: CGFloat = 0
        for width in widths {
            starts.append(next)
            next += width + gap
        }
        // what moves in the row is the chips, then the usual space and the room kept after them
        let furthest = next + rest.tail - row
        return starts.filter { $0 <= furthest }
    }

    /// The part of `chipRest` that is about the row's start: what is added between chips, and how far the end fades.
    private static func chipStart(widths: [CGFloat], spacing: CGFloat, row: CGFloat, need: CGFloat) -> (spread: CGFloat, fade: CGFloat) {
        guard row.isFinite, row > 0 else { return (0, 0) }
        let need = max(need, chipFade)
        // where the chip in hand starts
        var start: CGFloat = 0
        for (index, width) in widths.enumerated() {
            let end = start + width
            if end > row + 0.5 {
                if row - start >= need { return (0, chipFade) }
                // not even the first chip fits: there is nothing to move
                guard index > 0 else { return (0, chipEdge) }
                // the room after the last whole chip, shared between the gaps before it; added to every gap, it
                // puts this chip beyond the row's end
                let left = max(0, row - (start - spacing))
                return (left / CGFloat(max(1, index - 1)), chipEdge)
            }
            start = end + spacing
        }
        return (0, 0)
    }

    /// How much of a chip this wide has to be inside the row for it to be drawn, as a part of its width, wherever
    /// the row has been moved to: what the row needs of a cut chip (a little under, so a chip showing exactly that
    /// is drawn), or all of a chip narrower than that. A chip not yet measured is drawn from half of it.
    public static func chipPart(width: CGFloat, need: CGFloat) -> Double {
        guard width > 0, width.isFinite else { return 0.5 }
        return min(0.98, max(0.05, Double((max(need, chipFade) - 2) / width)))
    }

    /// A pull down on the card lets go: it closes when it was pulled far enough, or was flicked so that it would
    /// have travelled far. Anything less, or a pull upward, and it springs back.
    public static func pullCloses(moved: CGFloat, heading: CGFloat) -> Bool {
        guard moved > 0 else { return false }
        return moved > 90 || heading > 240
    }

    /// How many icons or colours stand in one row of the folder card: eight across, so the 24 icons are three full
    /// rows and the eight colours one row under the same columns; four across at very large text, where eight would
    /// leave each no room.
    public static func swatchColumns(largeText: Bool) -> Int { largeText ? 4 : 8 }
}

/// The chip's frame is in the stack, so a change in folder order counts as a new layout and a drag does not.
public struct FolderChipLayout: Equatable, Sendable {
    private let selected: String?
    private let frame: CGRect?
    private let row: CGFloat
    private let fade: CGFloat

    public init?(selected: String?, frame: CGRect?, row: CGFloat, fade: CGFloat) {
        guard row.isFinite, row > 0 else { return nil }
        if selected != nil {
            guard let frame, !frame.isEmpty, frame.minX.isFinite, frame.maxX.isFinite else { return nil }
        }
        self.selected = selected
        self.frame = frame
        self.row = row
        self.fade = fade
    }

    /// Only a new pick in a measured row moves with animation.
    public func reveal(after previous: Self?, stackX: CGFloat, rightToLeft: Bool, reduceMotion: Bool) -> (id: String, animated: Bool)? {
        let visibleFrame = frame?.offsetBy(dx: stackX, dy: 0)
        guard let id = CardLayout.folderToReveal(selected, frame: visibleFrame, row: row, fade: fade, rightToLeft: rightToLeft)
        else { return nil }
        return (id, previous != nil && previous?.selected != selected && !reduceMotion)
    }
}

/// How a row of chips stands at rest: see `CardLayout.chipRest`.
public struct ChipRest: Equatable, Sendable {
    /// added to the space between every two chips
    public let spread: CGFloat
    /// how far the row's end fades out
    public let fade: CGFloat
    /// room kept after the last chip and the usual space, so the row can rest at its end with that chip whole
    public let tail: CGFloat

    public init(spread: CGFloat, fade: CGFloat, tail: CGFloat) {
        self.spread = spread
        self.fade = fade
        self.tail = tail
    }
}

/// The pages under Settings that a row with a chevron opens.
public enum SettingsPage: String, Sendable, CaseIterable, Hashable {
    /// the paired computer: how the two stand, Sync now, Unpair
    case computer
    /// the language spoken in meetings
    case language

    /// From a setting's word ("computer", "language"); anything else, or nothing, is no page.
    public init?(setting: String?) {
        guard let page = setting.flatMap({ SettingsPage(rawValue: $0.lowercased()) }) else { return nil }
        self = page
    }
}
