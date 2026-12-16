import CoreGraphics

/// A chord of modifiers held alone as a shortcut (Control+Option for dictation, the way other dictation apps do it): what each
/// input means. The helper's event tap (yogurt-mac fn-watch ctrl-option) feeds it the modifiers down, any other key or
/// click, and the end of the hold-off, and tells the edges it returns, in order.
/// - down: the chord has been held alone for the hold-off (or was let go before it ended: a tap, told whole)
/// - up: one of its keys was let go
/// - cancel: a key, a click or another modifier joined it after down was told (Control+Option+C stays the app's)
/// A key or click within the hold-off tells nothing at all. After a cancel nothing starts until all its keys are up.
/// The same goes when the chord became whole with another modifier already down (Shift, then Control+Option): letting
/// that one go first leaves the chord's keys held alone, but that is the end of another shortcut and never a press.
struct ChordPress {
    let chord: CGEventFlags
    /** the chord is held alone, and nothing else was pressed since */
    private(set) var pressed = false
    /** down was told for this press */
    private(set) var told = false
    /** cancelled, or whole only with another modifier down: no new press until its keys are all up */
    private(set) var spoiled = false
    init(_ chord: CGEventFlags) { self.chord = chord }

    /// The modifiers down now (a flagsChanged event's flags). holdOff: a new press began; down waits for holdOffEnded.
    mutating func modifiers(_ flags: CGEventFlags) -> (edges: [String], holdOff: Bool) {
        let now = flags.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift])
        if now.intersection(chord).isEmpty { spoiled = false }
        if now == chord {
            guard !pressed, !spoiled else { return ([], false) }
            pressed = true; told = false
            return ([], true)
        }
        // a modifier outside the chord makes it another shortcut, whether it joined the chord or was down first
        if !now.subtracting(chord).isEmpty {
            let edges = cancel()
            if now.isSuperset(of: chord) { spoiled = true }
            return (edges, false)
        }
        guard pressed else { return ([], false) }
        // one of its keys let go ends the press
        let edges = told ? ["up"] : ["down", "up"]
        pressed = false; told = false
        return (edges, false)
    }

    /// The hold-off ended: down, if the chord is still held alone
    mutating func holdOffEnded() -> [String] {
        guard pressed, !told else { return [] }
        told = true
        return ["down"]
    }

    /// Any key or click while the chord is held, or the tap was switched off: this press isn't dictation
    mutating func cancel() -> [String] {
        guard pressed else { return [] }
        pressed = false; spoiled = true
        if told { told = false; return ["cancel"] }
        return []
    }
}
