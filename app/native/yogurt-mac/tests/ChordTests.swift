import CoreGraphics
import Foundation

// swiftc native/yogurt-mac/Chord.swift native/yogurt-mac/tests/ChordTests.swift -o /tmp/chord-tests && /tmp/chord-tests
private let ctrl = CGEventFlags.maskControl
private let ctrlOption: CGEventFlags = [.maskControl, .maskAlternate]

private func expect(_ got: [String], _ want: [String], _ what: String) {
    precondition(got == want, "\(what): got \(got), wanted \(want)")
}

@main struct ChordTests {
    static func main() {
        // Held: down once the hold-off ends, up when a key is let go
        var c = ChordPress(ctrlOption)
        expect(c.modifiers(ctrl).edges, [], "Control alone")
        var step = c.modifiers(ctrlOption)
        precondition(step.holdOff && step.edges.isEmpty, "the hold-off starts with the chord")
        expect(c.holdOffEnded(), ["down"], "held through the hold-off")
        expect(c.modifiers(ctrl).edges, ["up"], "Option let go")
        expect(c.modifiers([]).edges, [], "Control let go after")

        // Either key order, either key let go first
        c = ChordPress(ctrlOption)
        _ = c.modifiers(.maskAlternate)
        precondition(c.modifiers(ctrlOption).holdOff, "Option then Control")
        expect(c.holdOffEnded(), ["down"], "Option then Control, held")
        expect(c.modifiers(.maskAlternate).edges, ["up"], "Control let go first")

        // A tap shorter than the hold-off is told whole when it ends, and the late hold-off tells nothing
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        expect(c.modifiers(ctrl).edges, ["down", "up"], "quick tap")
        expect(c.holdOffEnded(), [], "hold-off after a tap")

        // Control+Option+C within the hold-off: nothing at all, then or when the keys come up
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        expect(c.cancel(), [], "a key within the hold-off")
        expect(c.holdOffEnded(), [], "hold-off after the key")
        expect(c.modifiers(ctrl).edges, [], "Option let go after the key")
        expect(c.modifiers([]).edges, [], "Control let go after the key")

        // A key after down: cancel, then nothing when the keys come up
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        expect(c.holdOffEnded(), ["down"], "held")
        expect(c.cancel(), ["cancel"], "a key after down")
        expect(c.cancel(), [], "a second key")
        expect(c.modifiers(ctrl).edges, [], "Option let go after the cancel")

        // After a cancel, nothing starts until both keys are up
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        _ = c.cancel()
        _ = c.modifiers(ctrl)
        step = c.modifiers(ctrlOption)
        precondition(!step.holdOff && step.edges.isEmpty, "Option pressed again with Control still down")
        _ = c.modifiers([])
        precondition(c.modifiers(ctrlOption).holdOff, "a fresh press once both were up")

        // Shift joins: cancel (silent within the hold-off), and letting Shift go doesn't start a press
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        expect(c.modifiers(ctrlOption.union(.maskShift)).edges, [], "Shift within the hold-off")
        step = c.modifiers(ctrlOption)
        precondition(!step.holdOff && step.edges.isEmpty, "Shift let go")
        c = ChordPress(ctrlOption)
        _ = c.modifiers(ctrlOption)
        _ = c.holdOffEnded()
        expect(c.modifiers(ctrlOption.union(.maskShift)).edges, ["cancel"], "Shift after down")

        // Command already down: never the chord
        c = ChordPress(ctrlOption)
        step = c.modifiers([.maskCommand, .maskControl, .maskAlternate])
        precondition(!step.holdOff && step.edges.isEmpty, "Command+Control+Option")
        expect(c.holdOffEnded(), [], "no hold-off for Command+Control+Option")
        // ...and letting Command go first, as another shortcut ends, doesn't start a press either
        step = c.modifiers(ctrlOption)
        precondition(!step.holdOff && step.edges.isEmpty, "Command let go first")
        expect(c.modifiers(.maskAlternate).edges, [], "Control let go after Command")
        expect(c.modifiers([]).edges, [], "Option let go last")
        precondition(c.modifiers(ctrlOption).holdOff, "a fresh press once all three were up")

        // Shift down before the chord is whole, then let go first: nothing, however the keys come up
        c = ChordPress(ctrlOption)
        _ = c.modifiers(.maskShift)
        _ = c.modifiers([.maskShift, .maskControl])
        step = c.modifiers(ctrlOption.union(.maskShift))
        precondition(!step.holdOff && step.edges.isEmpty, "Shift+Control+Option")
        step = c.modifiers(ctrlOption)
        precondition(!step.holdOff && step.edges.isEmpty, "Shift let go first")
        expect(c.holdOffEnded(), [], "no hold-off after Shift was let go")
        expect(c.modifiers(ctrl).edges, [], "Option let go after Shift")

        // Shift let go before the chord is whole: a fresh press
        c = ChordPress(ctrlOption)
        _ = c.modifiers(.maskShift)
        _ = c.modifiers([.maskShift, .maskControl])
        _ = c.modifiers(ctrl)
        precondition(c.modifiers(ctrlOption).holdOff, "the chord made after Shift came up")

        // Keys typed while the chord isn't held tell nothing
        c = ChordPress(ctrlOption)
        expect(c.cancel(), [], "typing")
        precondition(c.modifiers(ctrlOption).holdOff, "the chord right after typing")

        // Caps Lock and Fn don't change what is held
        c = ChordPress(ctrlOption)
        precondition(c.modifiers(ctrlOption.union([.maskAlphaShift, .maskSecondaryFn])).holdOff, "with Caps Lock on")

        print("ChordTests passed")
    }
}
