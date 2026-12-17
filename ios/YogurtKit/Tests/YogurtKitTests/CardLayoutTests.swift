import Foundation
import Testing
@testable import YogurtKit

/// Where the card sits, when a pull puts it away, and how its folder icons and colours are set out.
@Suite struct CardLayoutTests {
    @Test func theCardKeepsItsGapAboveTheKeyboard() {
        #expect(CardLayout.bottomGap(safeAreaBottom: 336) == CardLayout.inset)
        #expect(CardLayout.bottomGap(safeAreaBottom: 291) == CardLayout.inset)
        #expect(CardLayout.bottomGap(safeAreaBottom: 100) == CardLayout.inset)
    }

    @Test func theGapIsFilledInOnlyOverTheKeyboard() {
        #expect(CardLayout.keyboardUp(safeAreaBottom: 336))
        #expect(CardLayout.keyboardUp(safeAreaBottom: 100))
        // the strip under the Home indicator, or none at all, is not the keyboard
        #expect(!CardLayout.keyboardUp(safeAreaBottom: 34))
        #expect(!CardLayout.keyboardUp(safeAreaBottom: 0))
    }

    @Test func aChipAtRestStaysClearOfTheFade() {
        #expect(CardLayout.chipCap(row: 300) == 300 - CardLayout.chipFade)
        // an unmeasured row caps nothing
        #expect(CardLayout.chipCap(row: .infinity) == .infinity)
    }

    @Test func aChipIsNeverNarrowerThanAPlaceToTap() {
        #expect(CardLayout.chipCap(row: 50) == CardLayout.control)
        #expect(CardLayout.chipCap(row: 0) == CardLayout.control)
    }

    @Test func pickingAFolderOnlyRevealsItWhenOutOfView() {
        func reveal(_ picked: String?, at x: CGFloat, rtl: Bool = false, fade: CGFloat = CardLayout.chipFade) -> String? {
            CardLayout.folderToReveal(picked, frame: CGRect(x: x, y: 0, width: 80, height: 44),
                                      row: 300, fade: fade, rightToLeft: rtl)
        }
        #expect(reveal(nil, at: 400) == nil)
        #expect(reveal("second", at: 100) == nil)
        #expect(reveal("last", at: 400) == "last")
        // The same folder picked again after scrolling it past the leading edge.
        #expect(reveal("second", at: -20) == "second")
        // A whole chip against the end of the row is readable only with the short fade.
        #expect(reveal("last", at: 220) == "last")
        #expect(reveal("last", at: 220, fade: CardLayout.chipEdge) == nil)
        #expect(reveal("last", at: 220, rtl: true) == nil)
        #expect(reveal("last", at: 0, rtl: true) == "last")
    }

    @Test func aFolderSelectedBeforeLayoutWaitsForTheRowAndItsChip() {
        let chip = CGRect(x: 620, y: 0, width: 80, height: 44)
        func layout(_ row: CGFloat, _ frame: CGRect?) -> FolderChipLayout? {
            FolderChipLayout(selected: "last", frame: frame, row: row, fade: CardLayout.chipFade)
        }
        #expect(layout(.infinity, chip) == nil)
        #expect(layout(0, chip) == nil)
        #expect(layout(300, nil) == nil)
        #expect(layout(300, .zero) == nil)
        let ready = layout(300, chip)
        let first = ready?.reveal(after: nil, stackX: 0, rightToLeft: false, reduceMotion: false)
        #expect(first?.id == "last")
        #expect(first?.animated == false)
        let visible = ready?.reveal(after: ready, stackX: -500, rightToLeft: false, reduceMotion: false)
        #expect(visible?.id == nil)
        let faded = ready?.reveal(after: ready, stackX: -620, rightToLeft: true, reduceMotion: false)
        #expect(faded?.id == "last")
        #expect(faded?.animated == false)
    }

    @Test func theSameFolderIsRevealedOnAppearanceAndAfterAPick() {
        let chip = CGRect(x: 400, y: 0, width: 80, height: 44)
        let picked = FolderChipLayout(selected: "second", frame: chip, row: 300, fade: 0)
        let other = FolderChipLayout(selected: "first", frame: chip.offsetBy(dx: -100, dy: 0), row: 300, fade: 0)
        // The card clears the reveal while it closes, even for the same folder.
        let waiting = FolderChipLayout(selected: nil, frame: nil, row: 300, fade: 0)
        let returning = picked?.reveal(after: picked, stackX: 0, rightToLeft: false, reduceMotion: false)
        #expect(returning?.id == "second")
        #expect(returning?.animated == false)
        for previous in [other, waiting] {
            let move = picked?.reveal(after: previous, stackX: 0, rightToLeft: false, reduceMotion: false)
            #expect(move?.id == "second")
            #expect(move?.animated == true)
        }
        let reduced = picked?.reveal(after: waiting, stackX: 0, rightToLeft: false, reduceMotion: true)
        #expect(reduced?.id == "second")
        #expect(reduced?.animated == false)
    }

    @Test func aFolderThatChangesPlaceIsRevealedAgainWithoutAnimation() {
        let chip = CGRect(x: 820, y: 0, width: 80, height: 44)
        let before = FolderChipLayout(selected: "same", frame: chip, row: 300, fade: 0)
        let after = FolderChipLayout(selected: "same", frame: chip.offsetBy(dx: -300, dy: 0), row: 300, fade: 0)
        #expect(before != after)
        #expect(before?.reveal(after: nil, stackX: -600, rightToLeft: false, reduceMotion: false)?.id == nil)
        let move = after?.reveal(after: before, stackX: -600, rightToLeft: false, reduceMotion: false)
        #expect(move?.id == "same")
        #expect(move?.animated == false)
    }

    /// what a row asks of a cut chip at the ordinary text size: its edge and dot, and about three letters
    private let need = CardLayout.chipName + CardLayout.chipLetters
    /// All meetings and five folders, as they measure at the ordinary text size
    private let six: [CGFloat] = [99, 56, 71, 67, 68, 80]

    /// Where each chip starts and ends once the row has spread them.
    private func spans(_ widths: [CGFloat], spacing: CGFloat, rest: ChipRest) -> [(start: CGFloat, end: CGFloat)] {
        // summed as the row sums them, so a chip's start here is the very number the row rests at
        let gap = spacing + rest.spread
        var start: CGFloat = 0
        return widths.map { width in
            let span = (start: start, end: start + width)
            start += width + gap
            return span
        }
    }

    @Test func chipsThatAllFitAreLeftAsTheyAre() {
        let asItIs = ChipRest(spread: 0, fade: 0, tail: 0)
        #expect(CardLayout.chipRest(widths: [99, 56, 71], spacing: 2, row: 321, need: need) == asItIs)
        // to the point
        #expect(CardLayout.chipRest(widths: [100, 100], spacing: 2, row: 202, need: need) == asItIs)
        #expect(CardLayout.chipRest(widths: [], spacing: 2, row: 321, need: need) == asItIs)
    }

    @Test func aRowNotYetMeasuredChangesNothing() {
        #expect(CardLayout.chipRest(widths: six, spacing: 2, row: .infinity, need: need) == ChipRest(spread: 0, fade: 0, tail: 0))
        #expect(CardLayout.chipRest(widths: six, spacing: 2, row: 0, need: need) == ChipRest(spread: 0, fade: 0, tail: 0))
    }

    @Test func aCutChipWithTheStartOfItsNameInTheRowFadesOutThere() {
        // the fourth chip starts at 232, so 89 of it is in the row
        let rest = CardLayout.chipRest(widths: [99, 56, 71, 90], spacing: 2, row: 321, need: need)
        #expect(rest.spread == 0)
        #expect(rest.fade == CardLayout.chipFade)
    }

    @Test func aCutChipWithLessThanThatInTheRowIsNotShown() {
        // the fifth chip starts at 301, so 20 of it is in the row: its edge and its dot, and no letter
        let rest = CardLayout.chipRest(widths: six, spacing: 2, row: 321, need: need)
        #expect(rest.fade == CardLayout.chipEdge)
        let placed = spans(six, spacing: 2, rest: rest)
        // the four chips before it are spread to end the row, and it starts beyond the row
        #expect(abs(placed[3].end - 321) < 0.001)
        #expect(placed[4].start > 321)
        #expect(abs(rest.spread - 22.0 / 3) < 0.001)
    }

    @Test func theLineBetweenShownAndNotShownIsWhatTheRowNeeds() {
        // the second chip starts at 102
        let shown = CardLayout.chipRest(widths: [100, 200], spacing: 2, row: 102 + need, need: need)
        #expect(shown.fade == CardLayout.chipFade)
        let hidden = CardLayout.chipRest(widths: [100, 200], spacing: 2, row: 102 + need - 1, need: need)
        #expect(hidden.fade == CardLayout.chipEdge)
    }

    @Test func afterOneWholeChipTheCutChipIsStillPutOutOfTheRow() {
        // the second chip would start at 152, with 28 in the row: the one whole chip stays at the row's start
        let rest = CardLayout.chipRest(widths: [150, 120], spacing: 2, row: 180, need: need)
        #expect(rest.spread == 30)
        #expect(rest.fade == CardLayout.chipEdge)
        #expect(spans([150, 120], spacing: 2, rest: rest)[1].start > 180)
    }

    @Test func aRowTooNarrowForItsFirstChipMovesNothing() {
        let rest = CardLayout.chipRest(widths: [60, 60], spacing: 2, row: 44, need: need)
        #expect(rest.spread == 0)
        #expect(rest.fade == CardLayout.chipEdge)
    }

    @Test func aCutChipIsNeverShownByLessThanTheFadeCovers() {
        // whatever is asked for, a chip wholly under the fade would be a smudge: 23 in the row, then 32
        #expect(CardLayout.chipRest(widths: [100, 100], spacing: 2, row: 125, need: 10).fade == CardLayout.chipEdge)
        #expect(CardLayout.chipRest(widths: [100, 100], spacing: 2, row: 134, need: 10).fade == CardLayout.chipFade)
    }

    @Test func atRestNoNameIsUnderTheFadeAndNoRoomIsLeftOver() {
        for row in stride(from: CGFloat(120), through: 460, by: 1) {
            let rest = CardLayout.chipRest(widths: six, spacing: 2, row: row, need: need)
            let placed = spans(six, spacing: 2, rest: rest)
            let whole = placed.filter { $0.end <= row + 0.5 }
            #expect(rest.spread >= 0)
            if rest.fade == 0 {
                // everything fits
                #expect(whole.count == six.count)
            } else if rest.fade == CardLayout.chipFade {
                // the cut chip is under the fade with enough in the row to read, and the chip before it is clear of it
                #expect(whole.count < six.count)
                #expect(row - placed[whole.count].start >= need)
                if let last = whole.last { #expect(last.end <= row - CardLayout.chipFade) }
            } else {
                // nothing of the cut chip is in the row, and with two chips or more the last whole one ends the row
                #expect(rest.fade == CardLayout.chipEdge)
                #expect(whole.count < six.count)
                #expect(whole.isEmpty || placed[whole.count].start > row)
                if whole.count > 1, let last = whole.last { #expect(abs(last.end - row) < 0.001) }
            }
        }
    }

    @Test func theShortFadeStaysInsideAChipsOwnEdge() {
        // a chip's name starts 11 in from its edge
        #expect(CardLayout.chipEdge < 11)
    }

    /// All meetings and six folders, and with a seventh
    private let seven: [CGFloat] = [99, 56, 71, 67, 68, 80, 74]
    private let eight: [CGFloat] = [99, 56, 71, 67, 68, 80, 74, 62]

    /// The places a row can come to rest, as the row itself works them out.
    private func stops(_ widths: [CGFloat], spacing: CGFloat, row: CGFloat, rest: ChipRest) -> [CGFloat] {
        CardLayout.chipStops(widths: widths, spacing: spacing, row: row, rest: rest)
    }

    @Test func aRowThatHoldsAllItsChipsRestsOnlyAtItsStart() {
        let rest = CardLayout.chipRest(widths: [99, 56, 71], spacing: 2, row: 321, need: need)
        #expect(CardLayout.chipStops(widths: [99, 56, 71], spacing: 2, row: 321, rest: rest) == [0])
        #expect(CardLayout.chipStops(widths: [], spacing: 2, row: 321, rest: rest).isEmpty)
    }

    @Test func everyRestingPlaceHasAChipAtTheLeadingEdge() {
        let rest = CardLayout.chipRest(widths: eight, spacing: 2, row: 321, need: need)
        let starts = spans(eight, spacing: 2, rest: rest).map { $0.start }
        let places = stops(eight, spacing: 2, row: 321, rest: rest)
        #expect(places.first == 0)
        #expect(places.allSatisfy { place in starts.contains { abs($0 - place) < 0.001 } })
        #expect(places == places.sorted())
    }

    @Test func theRowCanRestAtItsEndWithItsLastChipWhole() {
        for widths in [six, seven, eight] {
            for row in stride(from: CGFloat(200), through: 430, by: 1) {
                let rest = CardLayout.chipRest(widths: widths, spacing: 2, row: row, need: need)
                // everything fits: the row does not move
                guard rest.fade > 0 else { continue }
                let placed = spans(widths, spacing: 2, rest: rest)
                let places = stops(widths, spacing: 2, row: row, rest: rest)
                guard let at = places.last, let last = placed.last else {
                    Issue.record("a row \(row) wide has nowhere to rest")
                    continue
                }
                // moved as far as it rests, the last chip is all in the row
                #expect(last.start >= at, "row \(row)")
                #expect(last.end - at <= row, "row \(row)")
                // and clear of the fade, where the fade is long enough to reach a name
                if rest.fade == CardLayout.chipFade { #expect(last.end - at <= row - CardLayout.chipFade, "row \(row)") }
                // it has moved at least once to get there
                #expect(rest.tail >= 0)
                #expect(places.count >= 2, "row \(row)")
            }
        }
    }

    @Test func theRowAsCapturedRestsAtItsEnd() {
        // All meetings and five folders in a row 321 wide: it rested one chip short, the last chip showing its dot
        let rest = CardLayout.chipRest(widths: six, spacing: 2, row: 321, need: need)
        let placed = spans(six, spacing: 2, rest: rest)
        let places = stops(six, spacing: 2, row: 321, rest: rest)
        // at the start, with the second chip leading, and with the third: there the last chip ends inside the row
        #expect(places.count == 3)
        #expect(placed[5].end - places[2] <= 321)
        #expect(placed[5].end - places[1] > 321)
    }

    @Test func noRestingPlaceShowsAChipByLessThanTheRowNeeds() {
        for widths in [six, seven, eight] {
            for row in stride(from: CGFloat(200), through: 430, by: 1) {
                let rest = CardLayout.chipRest(widths: widths, spacing: 2, row: row, need: need)
                let placed = spans(widths, spacing: 2, rest: rest)
                for at in stops(widths, spacing: 2, row: row, rest: rest) {
                    for chip in placed {
                        let width = chip.end - chip.start
                        let inside = max(0, min(chip.end, at + row) - max(chip.start, at))
                        // a chip is drawn while this much of it is in the row
                        let drawn = inside > 0 && Double(inside / width) >= CardLayout.chipPart(width: width, need: need)
                        // all of it, or its dot and the start of its name
                        if drawn { #expect(inside >= width * 0.98 || inside >= need - 2, "row \(row), at \(at)") }
                        if inside >= width { #expect(drawn, "row \(row), at \(at)") }
                    }
                }
            }
        }
    }

    @Test func theChipTheRowChoseToShowAtItsStartIsDrawn() {
        for row in stride(from: CGFloat(200), through: 430, by: 1) {
            let rest = CardLayout.chipRest(widths: eight, spacing: 2, row: row, need: need)
            guard rest.fade == CardLayout.chipFade else { continue }
            let placed = spans(eight, spacing: 2, rest: rest)
            guard let cut = placed.first(where: { $0.end > row + 0.5 }) else { continue }
            let width = cut.end - cut.start
            #expect(Double((row - cut.start) / width) >= CardLayout.chipPart(width: width, need: need), "row \(row)")
        }
    }

    @Test func aChipIsDrawnFromWhatTheRowNeedsOfIt() {
        // 80 wide, and the row needs 47: a little under that is enough, 40 is not
        let part = CardLayout.chipPart(width: 80, need: need)
        #expect(46.0 / 80 >= part)
        #expect(40.0 / 80 < part)
        // a chip narrower than that is drawn when all of it is in the row
        #expect(CardLayout.chipPart(width: 40, need: need) == 0.98)
        // one not yet measured, from half
        #expect(CardLayout.chipPart(width: 0, need: need) == 0.5)
    }

    @Test func aButtonIsDrawnNoTallerThanItsPlaceToTap() {
        #expect(CardLayout.button <= CardLayout.control)
    }

    @Test func withNoKeyboardTheCardRestsOverTheHomeIndicator() {
        // the strip under the Home indicator is already deeper than the gap
        #expect(CardLayout.bottomGap(safeAreaBottom: 34) == 0)
        #expect(CardLayout.bottomGap(safeAreaBottom: 21) == 0)
    }

    @Test func onAScreenWithNoStripTheCardKeepsItsGapFromTheEdge() {
        #expect(CardLayout.bottomGap(safeAreaBottom: 0) == CardLayout.inset)
        // a shallow strip counts toward the gap, and a negative inset is no strip at all
        #expect(CardLayout.bottomGap(safeAreaBottom: 5) == CardLayout.inset - 5)
        #expect(CardLayout.bottomGap(safeAreaBottom: -3) == CardLayout.inset)
    }

    @Test func theCardNeverStandsFurtherOffThanItsGap() {
        for bottom in stride(from: CGFloat(0), through: 400, by: 7) {
            let gap = CardLayout.bottomGap(safeAreaBottom: bottom)
            #expect(gap >= 0 && gap <= CardLayout.inset)
        }
    }

    @Test func aLongPullClosesTheCard() {
        #expect(CardLayout.pullCloses(moved: 91, heading: 91))
        #expect(CardLayout.pullCloses(moved: 200, heading: 180))
    }

    @Test func aShortFlickClosesTheCard() {
        #expect(CardLayout.pullCloses(moved: 30, heading: 320))
    }

    @Test func aSmallPullSpringsBack() {
        #expect(!CardLayout.pullCloses(moved: 40, heading: 120))
        #expect(!CardLayout.pullCloses(moved: 90, heading: 240))
    }

    @Test func aPullUpwardNeverClosesTheCard() {
        #expect(!CardLayout.pullCloses(moved: 0, heading: 500))
        #expect(!CardLayout.pullCloses(moved: -120, heading: -400))
        #expect(!CardLayout.pullCloses(moved: -5, heading: 300))
    }

    @Test func everyRowOfIconsAndColoursIsFull() {
        for largeText in [false, true] {
            let across = CardLayout.swatchColumns(largeText: largeText)
            #expect(FolderIcon.allCases.count % across == 0)
            #expect(FolderColor.allCases.count % across == 0)
        }
    }

    @Test func theColoursAreOneRowAtOrdinaryTextSizes() {
        #expect(CardLayout.swatchColumns(largeText: false) == FolderColor.allCases.count)
    }

    @Test func aSettingsPageIsReadByItsWord() {
        #expect(SettingsPage(setting: "computer") == .computer)
        #expect(SettingsPage(setting: "language") == .language)
        #expect(SettingsPage(setting: "Computer") == .computer)
    }

    @Test func anUnknownWordIsNoSettingsPage() {
        #expect(SettingsPage(setting: nil) == nil)
        #expect(SettingsPage(setting: "") == nil)
        #expect(SettingsPage(setting: "storage") == nil)
    }
}
