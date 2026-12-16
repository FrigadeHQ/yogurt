import CoreGraphics

/// A chord of modifiers held alone as a shortcut (Control+Option for dictation, the way Wispr Flow does it): what each
/// input means. The helper's event tap (yogurt-mac fn-watch ctrl-option) feeds it the modifiers down, any other key or
/// click, and the end of the hold-off, and tells the edges it returns, in order.
/// - down: the chord has been held alone for the hold-off (or was let go before it ended: a tap, told whole)
/// - up: one of its keys was let go
/// - cancel: a key, a click or another modifier joined it after down was told (Control+Option+C stays the app's)
/// A key or click within the hold-off tells nothing at all. After a cancel nothing starts until all its keys are up.
struct ChordPress {
    let chord: CGEventFlags
    /** the chord is held alone, and nothing else was pressed since */
    private(set) var pressed = false
    /** down was told for this press */
    private(set) var told = false
    /** cancelled while its keys are still down: no new press until they are all up */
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
        guard pressed else { return ([], false) }
        // a modifier added to the chord makes it another shortcut
        if !now.subtracting(chord).isEmpty { return (cancel(), false) }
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
