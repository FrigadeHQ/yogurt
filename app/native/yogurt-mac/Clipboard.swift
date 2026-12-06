import AppKit
import Carbon.HIToolbox
import Foundation

enum DictationTarget {
    case editable, copyOnly, protected

    var allowsSound: Bool { self != .protected }

    static func current() -> Self {
        let target = classify(secureInput: IsSecureEventInputEnabled(), trusted: AXIsProcessTrusted(), focused: focusedControl)
        return IsSecureEventInputEnabled() ? .protected : target
    }

    static func classify(secureInput: Bool, trusted: Bool, focused: () -> Self?) -> Self {
        if secureInput { return .protected }
        // If AX cannot identify the control, only the system secure-input signal is available.
        return trusted ? focused() ?? .copyOnly : .copyOnly
    }

    static func control(role: String, subrole: String?, canEdit: () -> Bool) -> Self {
        if role == kAXSecureTextFieldSubrole || subrole == kAXSecureTextFieldSubrole { return .protected }
        return canEdit() ? .editable : .copyOnly
    }

    private static func focusedControl() -> Self? {
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.25)
        var focused: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused)
        guard status == .success, let focused, CFGetTypeID(focused) == AXUIElementGetTypeID() else { return nil }
        let field = focused as! AXUIElement
        AXUIElementSetMessagingTimeout(field, 0.25)
        func attribute(_ name: String, _ value: inout CFTypeRef?) -> AXError {
            AXUIElementCopyAttributeValue(field, name as CFString, &value)
        }
        func writable(_ name: String) -> Bool {
            var settable = DarwinBoolean(false)
            return AXUIElementIsAttributeSettable(field, name as CFString, &settable) == .success && settable.boolValue
        }
        var role: CFTypeRef?, subrole: CFTypeRef?, enabled: CFTypeRef?, editable: CFTypeRef?
        let roleStatus = attribute(kAXRoleAttribute, &role)
        let sub = attribute(kAXSubroleAttribute, &subrole)
        if role as? String == kAXSecureTextFieldSubrole || subrole as? String == kAXSecureTextFieldSubrole { return .protected }
        guard roleStatus == .success, let role = role as? String else { return nil }
        guard sub == .success || sub == .attributeUnsupported || sub == .noValue else { return nil }
        if sub == .success && !(subrole is String) { return nil }
        return control(role: role, subrole: subrole as? String) {
            if attribute(kAXEnabledAttribute, &enabled) == .success && enabled as? Bool == false { return false }
            if attribute(kAXIsEditableAttribute, &editable) == .success, let editable = editable as? Bool { return editable }
            let textRole = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role)
            return writable(kAXSelectedTextAttribute) || (textRole && writable(kAXValueAttribute))
        }
    }
}

enum DictationClipboardStatus: Int32 { case pasted = 0, failed = 1, copied = 2, protected = 3 }

protocol DictationPasteboard {
    var changeCount: Int { get }
    var pasteboardItems: [NSPasteboardItem]? { get }
    var types: [NSPasteboard.PasteboardType]? { get }
    func prepareForNewContents(with options: NSPasteboard.ContentsOptions) -> Int
    func setString(_ string: String, forType dataType: NSPasteboard.PasteboardType) -> Bool
    func writeObjects(_ objects: [any NSPasteboardWriting]) -> Bool
}
extension NSPasteboard: DictationPasteboard {}

private func snapshot(_ board: some DictationPasteboard) -> [NSPasteboardItem]? {
    guard let items = board.pasteboardItems, !items.isEmpty else { return board.types?.isEmpty == true ? [] : nil }
    var saved: [NSPasteboardItem] = []
    for item in items {
        let copy = NSPasteboardItem()
        for type in item.types {
            guard let data = item.data(forType: type), copy.setData(data, forType: type) else { return nil }
        }
        saved.append(copy)
    }
    return saved
}

func waitForPasteModifiers() {
    let held: CGEventFlags = [.maskCommand, .maskShift, .maskAlternate, .maskControl]
    for _ in 0..<20 {
        let flags = CGEventSource.flagsState(.hidSystemState).union(CGEventSource.flagsState(.combinedSessionState))
        if flags.intersection(held).isEmpty { break }
        usleep(20_000)
    }
}

func sendPasteShortcut() -> Bool {
    let src = CGEventSource(stateID: .privateState)
    guard let down = CGEvent(keyboardEventSource: src, virtualKey: 9, keyDown: true),
          let up = CGEvent(keyboardEventSource: src, virtualKey: 9, keyDown: false) else { return false }
    for key in [down, up] {
        key.flags = .maskCommand
        key.post(tap: .cghidEventTap)
        usleep(8_000)
    }
    usleep(30_000)
    return true
}

func dictationClipboard(_ board: NSPasteboard, automatic: Bool) -> DictationClipboardStatus {
    guard let line = readLine(), let text = try? JSONDecoder().decode(String.self, from: Data(line.utf8)) else { return .failed }
    return withDictationClipboard(board, text: text, automatic: automatic, target: DictationTarget.current, approve: { willPaste in
        if willPaste { waitForPasteModifiers() }
        print(willPaste ? "paste" : "copy")
        fflush(stdout)
        return readLine() == "commit"
    }, paste: sendPasteShortcut)
}

func withDictationClipboard(_ board: some DictationPasteboard, text: String, automatic: Bool,
                            target: () -> DictationTarget, approve: (Bool) -> Bool, paste: () -> Bool) -> DictationClipboardStatus {
    let previous = board.changeCount
    let initial = automatic ? target() : .copyOnly
    guard initial != .protected else { return .protected }
    if initial == .copyOnly {
        guard approve(false) else { return .failed }
        if automatic {
            guard target() != .protected else { return .protected }
            guard board.changeCount == previous else { return .failed }
        }
        // An intentional copy only needs a local text write, even when another window has focus.
        _ = board.prepareForNewContents(with: .currentHostOnly)
        return board.setString(text, forType: .string) ? .copied : .failed
    }
    // Restore old formats only if delivery is interrupted before paste or focus becomes protected.
    let saved = snapshot(board)
    let item = NSPasteboardItem()
    // Identify our write even if someone copies the same text before we can send paste.
    let ownerType = NSPasteboard.PasteboardType("so.yogurt.dictation-owner")
    let token = UUID().uuidString
    // Wait for the live session before publishing anything to local history.
    guard item.setString(text, forType: .string), item.setString(token, forType: ownerType),
          approve(true) else { return .failed }
    let destination = target()
    guard destination != .protected else { return .protected }
    guard board.changeCount == previous else { return .failed }
    let cleared = board.prepareForNewContents(with: .currentHostOnly)
    let written = board.writeObjects([item])
    let owner = written ? board.changeCount : cleared
    func stillOwns() -> Bool {
        (!written || board.pasteboardItems?.first?.string(forType: ownerType) == token) && board.changeCount == owner
    }
    func rollBack() {
        guard stillOwns() else { return }
        _ = board.prepareForNewContents(with: .currentHostOnly)
        if let saved, !saved.isEmpty { _ = board.writeObjects(saved) }
    }
    guard written else { rollBack(); return .failed }
    guard stillOwns() else { return .failed }
    if destination == .editable {
        let focused = target()
        if focused == .protected { rollBack(); return .protected }
        guard stillOwns() else { return .failed }
        if focused == .editable && paste() { return .pasted }
    }
    return stillOwns() ? .copied : .failed
}
