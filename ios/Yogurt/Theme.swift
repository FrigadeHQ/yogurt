import SwiftUI
import UIKit
import YogurtKit

/// Desktop Yogurt's tokens (app/src/renderer/src/styles.css, the main window's `:root:not(.widget)` palette and its dark
/// twin), so the phone reads as the same app.
enum Theme {
    static let bg = dynamic(0xFAFAFA, 0x1B1B1D)
    static let chrome = dynamic(0xF3F3F3, 0x242425)
    static let card = dynamic(0xF0F0F1, 0x242426)
    static let float = dynamic(0xFFFFFF, 0x29292B)
    static let ink = dynamic(0x292929, 0xE7E6EB)
    static let muted = dynamic(0x68686D, 0xA7A4AD)
    /// a step quieter than muted: tabs not chosen, small markers
    static let faint = dynamic(0x9B9BA1, 0x77757D)
    static let heading = dynamic(0x292929, 0xE7E6EB)
    /// a meeting's title in a list: full ink in light, a step softer than ink on the dark page, where a column of
    /// bright titles glares
    static let rowInk = dynamic(0x292929, 0xD9D7DE)
    /// the written summary, a step softer than ink
    static let written = dynamic(0x505050, 0xC6C3CC)
    static let line = dynamic(0xE0E0E0, 0x343436)
    static let accent = dynamic(0x6F00FF, 0xB780FF)
    /// the lit top of the Record bar and Stop
    static let accentHi = dynamic(0x9443FF, 0xD2B0FF)
    static let accentSoft = dynamic(0xF1E6FF, 0x2C164A)
    static let onAccent = dynamic(0xFFFFFF, 0x1B1B1D)
    static let control = dynamic(0xECECEC, 0x333335)
    static let rowPressed = dynamic(0xF0F0F1, 0x262628)
    static let live = dynamic(0x416D48, 0xAED4B5)
    static let danger = dynamic(0xB63C4D, 0xF098A5)

    /// Record and Stop: lighter at the top, the accent below.
    static var accentFill: LinearGradient {
        LinearGradient(colors: [accentHi, accent], startPoint: .top, endPoint: .bottom)
    }

    enum Radius {
        /// soft boxes, like a note's Next steps
        static let box: CGFloat = 20
        /// small labels, like a folder's name
        static let pill: CGFloat = 8
    }

    enum Size {
        /// round buttons at the top of a screen
        static let roundButton: CGFloat = 40
        /// round buttons at the thumb: Ask, Pause, My notes
        static let largeRoundButton: CGFloat = 52
        static let recordBar: CGFloat = 56
        static let stop: CGFloat = 76
    }

    /// Text styles, so every size follows the person's text size setting.
    enum Typo {
        static var screenTitle: Font { Font.largeTitle.weight(.bold) }
        static var noteTitle: Font { Font.title.weight(.bold) }
        static var dayHeader: Font { Font.footnote.weight(.semibold) }
        static var dayDetail: Font { Font.caption }
        static var rowTitle: Font { Font.body.weight(.medium) }
        static var meta: Font { Font.footnote }
        static var status: Font { Font.caption.weight(.semibold) }
        static var sectionTitle: Font { Font.body.weight(.bold) }
        /// the words as they are heard on the recording screen
        static var liveLine: Font { Font.title3.weight(.medium) }
    }

    private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// A full-width purple button, like desktop's primary buttons.
struct PrimaryButtonStyle: ButtonStyle {
    var background: Color = Theme.accent
    var foreground: Color = Theme.onAccent
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(enabled ? foreground : Theme.accent)
            .padding(.horizontal, 22)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(enabled ? background : Theme.accentSoft, in: Capsule())
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The wide purple Record bar at the foot of Home.
struct RecordBarStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 22)
            .frame(maxWidth: .infinity, minHeight: Theme.Size.recordBar)
            .background(Theme.accentFill, in: Capsule())
            .shadow(color: Theme.accent.opacity(0.3), radius: 10, y: 8)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// A label's or a title's words at the text size asked for, wrapping between words and never inside one. When its
/// longest word is wider than the line (very large text, a long language) it steps down to the largest text size at
/// which every word stays whole, and no further: the longest word alone decides the size, however many lines the
/// words then take. It takes the whole width it is offered.
///
/// At very large text iOS hyphenates wrapped text to fill its lines, also when every word would fit. So at those
/// sizes the words are set one by one in lines (`WordFlow`), where the only place a line can end is between two
/// words. At ordinary sizes it is plain text, as it always was.
///
/// `paragraph` is for running text: it stays plain text (the system may hyphenate it), but still steps down when a
/// word with its punctuation is wider than the line, so no word is cut between two letters and no comma is left to
/// start a line.
struct WholeWords: View {
    let text: String
    var alignment: Alignment = .leading
    var paragraph = false
    /// one of several labels that should all be the same size (rows of a list): it keeps the size it is given, and
    /// a word wider than the line ends in an ellipsis
    var steady = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if WholeWords.breaksAnywhere(text) {
            words
        } else if steady && typeSize.isAccessibilitySize {
            flowed(cut: true)
        } else {
            ViewThatFits(in: .horizontal) {
                sized
                sized.dynamicTypeSize(...DynamicTypeSize.accessibility4)
                sized.dynamicTypeSize(...DynamicTypeSize.accessibility3)
                sized.dynamicTypeSize(...DynamicTypeSize.accessibility2)
                sized.dynamicTypeSize(...DynamicTypeSize.accessibility1)
                sized.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                words.dynamicTypeSize(...DynamicTypeSize.xLarge)
            }
        }
    }

    private var words: some View {
        Text(text)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: alignment)
    }

    /// One form of the label at whatever text size it is given. To the layout it is as wide as its longest word,
    /// which is what decides whether that size can be used.
    @ViewBuilder private var sized: some View {
        if typeSize.isAccessibilitySize && !paragraph {
            flowed(cut: false)
        } else {
            measured
        }
    }

    private var parts: [String] {
        text.split(whereSeparator: { $0 == " " || $0 == "\n" }).map(String.init)
    }

    /// The words set one by one in lines. VoiceOver reads them as the one label they are. `cut`: a word wider than
    /// the line stays on one line and ends in an ellipsis; otherwise it breaks inside.
    private func flowed(cut: Bool) -> some View {
        let list = parts
        return WordFlow(centered: alignment == .center) {
            // never seen: the difference in their widths is the space between two words
            Text(verbatim: "n n").hidden()
            Text(verbatim: "nn").hidden()
            ForEach(list.indices, id: \.self) { k in
                Text(verbatim: list[k])
                    .lineLimit(cut ? 1 : nil)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: text))
        .frame(maxWidth: .infinity, alignment: alignment)
    }

    /// Plain text, with each word alone laid out unseen above it: to the layout this is as wide as its longest word.
    /// Drawn, it is the words across the whole line.
    private var measured: some View {
        let list = parts
        return VStack(spacing: 0) {
            ForEach(list.indices, id: \.self) { k in
                Text(verbatim: list[k])
                    .lineLimit(1)
                    .fixedSize()
                    .frame(height: 0)
                    .hidden()
            }
            Text(text)
                .fixedSize(horizontal: false, vertical: true)
                .frame(minWidth: 0, idealWidth: 0, maxWidth: .infinity, alignment: alignment)
        }
    }

    /// Let the system find line breaks in scripts that can run without spaces.
    private static func breaksAnywhere(_ text: String) -> Bool {
        text.unicodeScalars.contains { scalar in
            switch scalar.value {
            case 0x0E00...0x0EFF, 0x1000...0x109F, 0x1780...0x17FF, // Thai, Lao, Myanmar, Khmer
                 0x1100...0x11FF, 0x3130...0x318F, 0xAC00...0xD7AF, // Hangul
                 0x3040...0x30FF, 0x31F0...0x31FF, 0xFF66...0xFF9F, // Kana
                 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xF900...0xFAFF, // Han
                 0x20000...0x2FA1F, 0x30000...0x323AF:
                return true
            default:
                return false
            }
        }
    }
}

/// Words in lines: every subview after the first two is one word, and a new line starts when the next word does not
/// fit, so a line can only end between two words. Asked how wide it would like to be, it answers with its widest
/// word. The first two subviews are never seen: "n n" and "nn", whose difference in width is the space between two
/// words in the font in use.
private struct WordFlow: Layout {
    var centered = false

    private struct Line {
        var words: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let room = lineWidth(proposal, subviews)
        let lines = wrap(subviews, sizes: measure(subviews, room: room), room: room, gap: gap(subviews))
        var width: CGFloat = 0
        var height: CGFloat = 0
        for line in lines {
            width = max(width, line.width)
            height += line.height
        }
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let room = bounds.width
        let sizes = measure(subviews, room: room)
        let space = gap(subviews)
        let lines = wrap(subviews, sizes: sizes, room: room, gap: space)
        // the two that are only measured still need a place
        for k in subviews.indices.prefix(2) {
            subviews[k].place(at: bounds.origin, anchor: .topLeading, proposal: .unspecified)
        }
        var y = bounds.minY
        for line in lines {
            var x = bounds.minX + (centered ? max(bounds.width - line.width, 0) / 2 : 0)
            for k in line.words {
                let size = sizes[k]
                subviews[k].place(at: CGPoint(x: x, y: y), anchor: .topLeading,
                                  proposal: ProposedViewSize(width: size.width, height: size.height))
                x += size.width + space
            }
            y += line.height
        }
    }

    /// The width a line may have: what is offered, or with nothing offered the widest word.
    private func lineWidth(_ proposal: ProposedViewSize, _ subviews: Subviews) -> CGFloat {
        if let offered = proposal.width { return offered }
        var widest: CGFloat = 0
        for k in subviews.indices.dropFirst(2) {
            widest = max(widest, subviews[k].sizeThatFits(.unspecified).width)
        }
        return widest
    }

    private func gap(_ subviews: Subviews) -> CGFloat {
        guard subviews.count >= 2 else { return 0 }
        let apart = subviews[0].sizeThatFits(.unspecified).width
        let together = subviews[1].sizeThatFits(.unspecified).width
        return max(apart - together, 0)
    }

    /// Each subview's size on one line; a word wider than the line even alone gets the line, and breaks inside it.
    private func measure(_ subviews: Subviews, room: CGFloat) -> [CGSize] {
        var sizes: [CGSize] = []
        for k in subviews.indices {
            let whole = subviews[k].sizeThatFits(.unspecified)
            if whole.width > room + 0.5 {
                sizes.append(subviews[k].sizeThatFits(ProposedViewSize(width: room, height: nil)))
            } else {
                sizes.append(whole)
            }
        }
        return sizes
    }

    private func wrap(_ subviews: Subviews, sizes: [CGSize], room: CGFloat, gap: CGFloat) -> [Line] {
        var lines: [Line] = []
        var line = Line()
        for k in subviews.indices.dropFirst(2) {
            let size = sizes[k]
            if !line.words.isEmpty && line.width + gap + size.width > room + 0.5 {
                lines.append(line)
                line = Line()
            }
            line.width += (line.words.isEmpty ? 0 : gap) + size.width
            line.height = max(line.height, size.height)
            line.words.append(k)
        }
        if !line.words.isEmpty { lines.append(line) }
        return lines
    }
}

/// Show the status on one line if it fits, otherwise stack its parts.
struct StatusLines: View {
    let parts: [String]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            Text(parts.joined(separator: " · ")).lineLimit(1).fixedSize()
            VStack(alignment: .leading, spacing: 2) {
                ForEach(parts.indices, id: \.self) { k in
                    WholeWords(text: parts[k])
                }
            }
        }
    }
}

/// One symbol on a round floating surface: the look of the search, settings and Ask buttons.
struct RoundIcon: View {
    let symbol: String
    var size: CGFloat = Theme.Size.roundButton

    var body: some View {
        Image(systemName: symbol).roundIcon(size: size)
    }
}

extension View {
    /// Keep the surface in place when the symbol inside it changes.
    func roundIcon(size: CGFloat) -> some View {
        self
            .font(.system(size: size > 44 ? 21 : 18, weight: .medium))
            .foregroundStyle(Theme.ink)
            .frame(width: size, height: size)
            .background(Theme.float, in: Circle())
            .softShadow()
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
    }
}

/// A round floating button with one symbol; VoiceOver reads the label.
struct RoundIconButton: View {
    let symbol: String
    let label: String
    var size: CGFloat = Theme.Size.roundButton
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            RoundIcon(symbol: symbol, size: size)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

extension View {
    /// The soft lift under floating buttons and bars.
    func softShadow() -> some View {
        shadow(color: Color.black.opacity(0.05), radius: 1, x: 0, y: 1)
            .shadow(color: Color.black.opacity(0.07), radius: 9, x: 0, y: 6)
    }
}

/// A list row that darkens a little while pressed, the phone's version of desktop's row hover.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(configuration.isPressed ? Theme.rowPressed : .clear, in: RoundedRectangle(cornerRadius: 10))
    }
}

/// One choice in a note's Summary, Transcript and My notes switch: plain words, in one weight whether chosen or not,
/// so choosing one never changes a width. The note draws the line under the one showing.
struct UnderlineTabStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(selected ? Theme.ink : Theme.muted)
            .multilineTextAlignment(.leading)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// A sheet's heading, drawn as a card's title row is: the title, wrapping between words at larger text sizes, and the
/// small round close mark after it.
struct SheetHeader: View {
    let title: String
    /// what VoiceOver calls the close mark
    var dismissLabel = S.done
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            WholeWords(text: title)
                .font(.headline)
                .foregroundStyle(Theme.heading)
                .accessibilityAddTraits(.isHeader)
            CardCloseButton(label: dismissLabel) { dismiss() }
                .layoutPriority(1)
        }
        .padding(.leading, CardLayout.titleInset)
        .padding(.trailing, CardLayout.titleInset - (44 - CardLayout.closeMark) / 2)
        .padding(.top, 8)
        .padding(.bottom, 4)
        .background(Theme.bg)
    }
}

// MARK: - The card

/// The small round close mark at the end of a card's or a sheet's title row. The mark is small; its place to tap is
/// the usual 44 points.
struct CardCloseButton: View {
    /// what VoiceOver calls it
    var label = S.close
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "xmark")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Color.white)
                .frame(width: CardLayout.closeMark, height: CardLayout.closeMark)
                .background(Theme.ink.opacity(0.24), in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// One button at the foot of a card.
struct CardAction {
    enum Kind { case primary, secondary, destructive }

    let title: String
    var kind: Kind = .primary
    var disabled = false
    /// at work: a spinner stands beside the words, and a second tap does nothing
    var busy = false
    var identifier = ""
    let action: () -> Void
}

/// A card's button, a capsule as wide as it is given, drawn a little lower than its place to tap. The one thing to
/// do is the app's violet, lit from the top as the Record bar is; the other is a quiet neutral with a thin edge; a
/// thing that deletes is the red. While the one thing to do can't be done yet it is the neutral with violet words,
/// plain to read, and it fills with the violet the moment it can. Each gives a little under the thumb and springs back.
struct CardButtonStyle: ButtonStyle {
    var kind: CardAction.Kind = .primary
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(kind == .secondary ? .medium : .semibold))
            .foregroundStyle(ink)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: CardLayout.button)
            .background(fill, in: Capsule())
            .overlay {
                if kind == .secondary { Capsule().strokeBorder(Theme.line, lineWidth: 1) }
            }
            .shadow(color: kind == .primary && enabled ? Theme.accent.opacity(0.28) : Color.clear, radius: 7, x: 0, y: 4)
            .padding(.vertical, (CardLayout.control - CardLayout.button) / 2)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.88 : 1)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.96 : 1)
            .animation(.spring(response: 0.24, dampingFraction: 0.62), value: configuration.isPressed)
            .animation(.easeOut(duration: 0.18), value: enabled)
    }

    private var ink: Color {
        switch kind {
        case .secondary: Theme.ink
        case .primary: enabled ? Theme.onAccent : Theme.accent
        case .destructive: Theme.onAccent
        }
    }

    private var fill: AnyShapeStyle {
        switch kind {
        case .secondary: AnyShapeStyle(Theme.control)
        case .primary: enabled ? AnyShapeStyle(Theme.accentFill) : AnyShapeStyle(Theme.control)
        case .destructive: AnyShapeStyle(Theme.danger)
        }
    }
}

/// The thin rule under a card's title and over its buttons.
struct CardRule: View {
    var body: some View {
        Rectangle()
            .fill(Theme.line)
            .frame(height: 1)
            .padding(.horizontal, CardLayout.titleInset)
            .accessibilityHidden(true)
    }
}

/// A card's plain words: what a question is asking, or, in red, what went wrong.
struct CardText: View {
    let text: String
    var problem = false

    var body: some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(problem ? Theme.danger : Theme.written)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    /// The look of a field to type in: set in from the card's edge, rounded, lighter than the card, with a thin edge.
    /// The edge is the accent while the field is being typed in. Only what is typed in looks like this; things to
    /// choose from are rows in a `CardGroup`.
    func cardField(lit: Bool = false) -> some View {
        self
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: CardLayout.field, alignment: .leading)
            .background(Theme.float, in: RoundedRectangle(cornerRadius: CardLayout.controlRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: CardLayout.controlRadius, style: .continuous)
                    .strokeBorder(lit ? Theme.accent : Theme.line, lineWidth: lit ? 1.5 : 1)
                    .allowsHitTesting(false)
            }
    }

    /// One row of a `CardGroup`: as wide as the group, at least a row high, with a thin rule over it unless it is
    /// the first.
    func cardRow(first: Bool) -> some View {
        self
            .frame(maxWidth: .infinity, minHeight: CardLayout.row, alignment: .leading)
            .overlay(alignment: .top) {
                if !first {
                    Rectangle()
                        .fill(Theme.line)
                        .frame(height: 1)
                        .padding(.horizontal, 14)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
            }
    }
}

/// Rows that belong together in a card (things to choose from, a list, or one block of facts): one rounded block,
/// lighter than the card, its rows one under the other with a thin rule between them.
struct CardGroup<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: CardLayout.groupRadius, style: .continuous)
        VStack(alignment: .leading, spacing: 0) { content() }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.float, in: shape)
            .clipShape(shape)
            .overlay {
                shape.strokeBorder(Theme.line.opacity(0.7), lineWidth: 1)
                    .allowsHitTesting(false)
            }
    }
}

/// A row darkens a little while it is pressed.
private struct CardRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Theme.rowPressed : Color.clear)
    }
}

/// One thing to choose in a card, a row of a `CardGroup`: what it is at the front, its name, a quiet line under the
/// name when there is more to say, and a tick at the end when it is the one chosen. The first row has no rule over it.
struct CardOption<Icon: View>: View {
    let title: String
    var detail: String? = nil
    var selected = false
    var first = false
    let action: () -> Void
    @ViewBuilder let icon: () -> Icon
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                icon()
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.body.weight(.medium))
                        .foregroundStyle(Theme.ink)
                    if let detail {
                        Text(detail)
                            .font(.footnote)
                            .foregroundStyle(Theme.muted)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Image(systemName: "checkmark")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Theme.accent)
                    .opacity(selected ? 1 : 0)
                    .scaleEffect(selected || reduceMotion ? 1 : 0.4)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: CardLayout.row, alignment: .leading)
            .contentShape(Rectangle())
            .opacity(enabled ? 1 : 0.5)
        }
        .buttonStyle(CardRowStyle())
        .cardRow(first: first)
        .animation(reduceMotion ? nil : .spring(response: 0.26, dampingFraction: 0.6), value: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The card itself: a compact title row with the small round close mark, a thin rule, what the card holds, and at
/// its foot a quiet button and the one thing to do side by side as capsules (one above the other at very large text,
/// the thing to do first). It is as tall as what it holds; when that is more than the screen has room for (very large
/// text, a long list, a small iPhone with the keyboard up) the middle scrolls and the title and the buttons stay.
/// On glass where the system has it, and on the system's material before that.
struct ModalCard<Content: View>: View {
    let title: String
    var primary: CardAction? = nil
    var secondary: CardAction? = nil
    let close: () -> Void
    @ViewBuilder let content: () -> Content
    /// how tall what the card holds is, once measured: the card is no taller, and the middle scrolls when the
    /// screen has less room than that
    @State private var contentHeight: CGFloat = .infinity
    /// how tall the room for it is
    @State private var viewport: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    /// there is more than fits: the middle scrolls
    private var scrolls: Bool { contentHeight.isFinite && viewport > 0 && contentHeight > viewport + 1 }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                WholeWords(text: title)
                    .font(.headline)
                    .foregroundStyle(Theme.heading)
                    .accessibilityAddTraits(.isHeader)
                CardCloseButton(action: close)
                    .layoutPriority(1)
                    .accessibilityIdentifier("card-close")
            }
            .padding(.leading, CardLayout.titleInset)
            .padding(.trailing, CardLayout.titleInset - (44 - CardLayout.closeMark) / 2)
            .padding(.vertical, 6)
            .frame(minHeight: CardLayout.titleRow)
            // the title is a label, not what is read here: past this size it would take the room from what is
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            CardRule()
            ScrollView {
                content()
                    .padding(.horizontal, CardLayout.padding)
                    .padding(.top, CardLayout.gap)
                    .padding(.bottom, CardLayout.padding)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { proxy in
                        proxy.size.height
                    } action: { height in
                        // at once: the card is as tall as what it holds, never on its way there
                        var still = Transaction()
                        still.disablesAnimations = true
                        withTransaction(still) { contentHeight = height }
                    }
            }
            .scrollBounceBehavior(.basedOnSize)
            // more than fits (very large text, the keyboard up): the bar at the side shows, the foot fades out, and
            // the first drag to see the rest puts the keyboard away, which gives the card the room back
            .scrollDismissesKeyboard(.immediately)
            .scrollIndicators(scrolls ? .visible : .hidden)
            .scrollIndicatorsFlash(trigger: scrolls)
            .frame(maxHeight: contentHeight)
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.size.height
            } action: { height in
                viewport = height
            }
            .mask {
                VStack(spacing: 0) {
                    Rectangle()
                    LinearGradient(colors: [Color.black, Color.black.opacity(scrolls ? 0 : 1)], startPoint: .top, endPoint: .bottom)
                        .frame(height: CardLayout.padding)
                }
            }
            if primary != nil || secondary != nil {
                CardRule()
                buttons
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    .padding(.horizontal, CardLayout.padding)
                    .padding(.top, CardLayout.gap)
                    .padding(.bottom, CardLayout.padding)
            }
        }
        .modifier(CardSurface())
        .tint(Theme.accent)
    }

    @ViewBuilder private var buttons: some View {
        if typeSize.isAccessibilitySize {
            // the words need the card's whole width: the thing to do, then the way out under it
            VStack(spacing: CardLayout.buttonGap) {
                if let primary { button(primary) }
                if let secondary { button(secondary) }
            }
        } else {
            HStack(spacing: CardLayout.buttonGap) {
                if let secondary { button(secondary) }
                if let primary { button(primary) }
            }
        }
    }

    private func button(_ act: CardAction) -> some View {
        Button(action: act.action) {
            HStack(spacing: 8) {
                if act.busy { ProgressView().controlSize(.small) }
                if typeSize.isAccessibilitySize {
                    WholeWords(text: act.title, alignment: .center)
                } else {
                    Text(act.title)
                        .lineLimit(2)
                        .minimumScaleFactor(0.75)
                }
            }
        }
        .buttonStyle(CardButtonStyle(kind: act.kind))
        .disabled(act.disabled || act.busy)
        .accessibilityIdentifier(act.identifier)
    }
}

/// What a card is made of: glass in the card's shape where the system has it, tinted well toward the app's soft grey
/// so its title and words read the same over any screen, and so its fields and lists, which are lighter, stand out on
/// it; before that, the system's material under the same grey, with a thin edge and a soft shadow. At very large
/// text the grey is whole: what is behind the card is larger too, and would show through behind the title.
private struct CardSurface: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: CardLayout.radius, style: .continuous)
        // what scrolls in the card stays inside its corners
        let held = content.clipShape(shape)
        let large = typeSize.isAccessibilitySize
        if #available(iOS 26.0, *) {
            held.glassEffect(.regular.tint(Theme.card.opacity(large ? 1 : 0.84)), in: shape)
        } else {
            held
                .background {
                    ZStack {
                        shape.fill(.regularMaterial)
                            .shadow(color: Color.black.opacity(0.16), radius: 24, x: 0, y: 10)
                        shape.fill(Theme.card.opacity(large ? 1 : 0.6))
                    }
                }
                .overlay {
                    shape.strokeBorder(Theme.line.opacity(0.7), lineWidth: 1)
                        .allowsHitTesting(false)
                }
        }
    }
}

extension View {
    /// Opens a card over the screen while there is something for it to show. The card floats over what is behind,
    /// which dims a little; it goes on its close mark, a tap beside it, a pull down, or VoiceOver's escape. `card`
    /// is given the thing to show and the way to close, which it calls when its own work is done.
    func modalCard<Item: Identifiable, Card: View>(item: Binding<Item?>, followsKeyboard: Bool = false,
                                                   @ViewBuilder card: @escaping (Item, @escaping () -> Void) -> Card) -> some View {
        modifier(ModalCardPresenter(item: item, followsKeyboard: followsKeyboard, card: card))
    }

    /// The same, for a card that is simply up or not.
    func modalCard<Card: View>(isPresented: Binding<Bool>,
                               @ViewBuilder card: @escaping (@escaping () -> Void) -> Card) -> some View {
        let flag = Binding<CardFlag?>(get: { isPresented.wrappedValue ? CardFlag() : nil },
                                      set: { if $0 == nil { isPresented.wrappedValue = false } })
        return modifier(ModalCardPresenter(item: flag) { _, close in card(close) })
    }

    /// A second page in the same card. Keep the list and its scroll position behind it.
    func cardDetail<Item: Identifiable, Detail: View>(item: Binding<Item?>,
                                                     @ViewBuilder detail: @escaping (Item, @escaping () -> Void) -> Detail) -> some View {
        modifier(CardDetail(item: item, detail: detail))
    }
}

private struct CardFlag: Identifiable {
    let id = 0
}

/// Puts the card up in a see-through cover over the whole screen, so it is over sheets and bars too and VoiceOver
/// keeps to it. The cover itself comes and goes without the system's slide: the card and the dimming have their own
/// way of arriving and leaving.
private struct ModalCardPresenter<Item: Identifiable, Card: View>: ViewModifier {
    @Binding var item: Item?
    var followsKeyboard = false
    let card: (Item, @escaping () -> Void) -> Card
    /// what the cover shows: it follows `item`
    @State private var shown: Item?

    func body(content: Content) -> some View {
        content
            .onChange(of: item?.id, initial: true) { _, _ in follow() }
            .fullScreenCover(item: $shown, onDismiss: { item = nil }) { showing in
                CardStage(done: { item = nil }, followsKeyboard: followsKeyboard) { close in card(showing, close) }
                    .presentationBackground(.clear)
            }
    }

    private func follow() {
        guard shown?.id != item?.id else { return }
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) { shown = item }
    }
}

/// A pull, a tap outside or Escape returns from the detail page first, just like its close button.
@MainActor @Observable
final class CardPresentation {
    var settled = false
    var back: (() -> Void)?
}

private struct CardDetail<Item: Identifiable, Detail: View>: ViewModifier {
    @Binding var item: Item?
    let detail: (Item, @escaping () -> Void) -> Detail
    @Environment(CardPresentation.self) private var parent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var page = CardPresentation()
    @State private var shown: Item?

    func body(content: Content) -> some View {
        ZStack(alignment: .bottom) {
            content
                .opacity(shown == nil ? 1 : 0)
                .allowsHitTesting(shown == nil)
                .accessibilityHidden(shown != nil)
            if let shown {
                detail(shown, { item = nil })
                    .id(shown.id)
                    .environment(page)
                    .transition(.opacity)
            }
        }
        .onChange(of: item?.id, initial: true) { _, id in
            guard id != shown?.id else { return }
            let selection = $item
            parent.back = id == nil ? nil : { selection.wrappedValue = nil }
            page.settled = false
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2), completionCriteria: .removed) {
                shown = item
            } completion: {
                if id != nil, item?.id == id { page.settled = true }
            }
        }
    }
}

/// Where a card stands and how it moves: at the foot of the screen, held in from the edges, just above the keyboard
/// when that is up. It rises a little as it arrives, with a soft spring, and sinks as it goes; with Reduce Motion it
/// only fades. A pull down moves it with the finger and, far enough, puts it away.
private struct CardStage<Card: View>: View {
    /// the card has gone: the cover can go
    let done: () -> Void
    let followsKeyboard: Bool
    let card: (@escaping () -> Void) -> Card
    @State private var up = false
    @State private var leaving = false
    @State private var pulled: CGFloat = 0
    @State private var presentation = CardPresentation()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        GeometryReader { room in
            ZStack(alignment: .bottom) {
                Color.black.opacity(up ? dim : 0)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: close)
                    .ignoresSafeArea()
                    .accessibilityHidden(true)
                if CardLayout.keyboardUp(safeAreaBottom: room.safeAreaInsets.bottom) {
                    CardSeat(dim: dim)
                        .opacity(up ? 1 : 0)
                }
                card(close)
                    .environment(presentation)
                    .frame(maxWidth: 560)
                    .padding(.horizontal, CardLayout.inset)
                    .padding(.top, CardLayout.inset)
                    .padding(.bottom, CardLayout.bottomGap(safeAreaBottom: room.safeAreaInsets.bottom))
                    .offset(y: offset)
                    .scaleEffect(up || reduceMotion ? 1 : 0.97, anchor: .bottom)
                    .opacity(up ? 1 : 0)
                    .gesture(pull)
            }
            .frame(width: room.size.width, height: room.size.height, alignment: .bottom)
        }
        .onAppear {
            // An immediately focused field brings the card up with the keyboard's safe area.
            if followsKeyboard {
                up = true
                presentation.settled = true
                return
            }
            let arrival: Animation = reduceMotion ? .easeOut(duration: 0.18) : .spring(response: 0.38, dampingFraction: 0.78)
            withAnimation(arrival, completionCriteria: .removed) {
                up = true
            } completion: {
                if !leaving { presentation.settled = true }
            }
        }
        .accessibilityAction(.escape, close)
    }

    private var offset: CGFloat {
        if up || reduceMotion { return pulled }
        return pulled + 36
    }

    /// how far the screen behind is dimmed
    private var dim: Double { scheme == .dark ? 0.5 : 0.28 }

    private var pull: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { drag in
                pulled = max(0, drag.translation.height)
            }
            .onEnded { drag in
                if CardLayout.pullCloses(moved: drag.translation.height, heading: drag.predictedEndTranslation.height) {
                    close()
                } else {
                    withAnimation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.8)) { pulled = 0 }
                }
            }
    }

    private func close() {
        guard !leaving else { return }
        if let back = presentation.back {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { pulled = 0 }
            back()
            return
        }
        leaving = true
        withAnimation(.easeIn(duration: CardLayout.leave), completionCriteria: .removed) {
            up = false
        } completion: {
            done()
        }
    }
}

/// What the card stands on while the keyboard is up: the gap between the two filled in with the screen's own plain
/// dimmed colour, so no line of what is behind shows cut off there. It fades in from above, behind the card's foot.
private struct CardSeat: View {
    let dim: Double

    var body: some View {
        ZStack {
            Theme.bg
            Color.black.opacity(dim)
        }
        .mask {
            LinearGradient(stops: [Gradient.Stop(color: Color.black.opacity(0), location: 0),
                                   Gradient.Stop(color: Color.black, location: 0.7),
                                   Gradient.Stop(color: Color.black, location: 1)],
                           startPoint: .top, endPoint: .bottom)
        }
        .frame(maxWidth: .infinity)
        .frame(height: CardLayout.radius + CardLayout.inset)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

// MARK: - Chips in a row

/// A row of chips that scrolls sideways and comes to rest with a chip at its leading edge. Where there are more chips
/// than it has room for, how it stands at rest at its start is `CardLayout.chipRest`: the chip cut by the row's end
/// is drawn and fades out there when enough of it is in the row to read (its dot and the first letters of its name);
/// when less is, none of it shows, and the chips before it are spread so the last of them ends the row. Either way
/// the row never ends in a folder's dot with no name, nor in room that reads as a chip gone missing. Room is kept
/// after the last chip so that the row can rest at its end, with that chip whole and clear of the fade. Wherever the
/// row has been moved to, a chip cut by either end is drawn only while that much of it is in the row (see
/// `wholeChip(in:)`). `chips` is given the row's width, to hand to each chip's `wholeChip(in:)`.
struct ChipRow<Chips: View>: View {
    var spacing: CGFloat = 2
    let revealFolder: String?
    @ViewBuilder let chips: (CGFloat) -> Chips
    @State private var room: CGFloat = .infinity
    /// how wide each chip is, in the order they stand
    @State private var widths: [CGFloat] = []
    /// the least of a cut chip's name worth showing: about three letters, the last of them all but faded away
    @ScaledMetric(relativeTo: .footnote) private var letters: CGFloat = CardLayout.chipLetters
    @Environment(\.layoutDirection) private var direction
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { proxy in row(proxy) }
    }

    private func row(_ proxy: ScrollViewProxy) -> some View {
        let rest = CardLayout.chipRest(widths: widths, spacing: spacing, row: room, need: CardLayout.chipName + letters)
        // held as a binding, so that what the chips report can be kept from wherever it is handed over
        let kept = $widths
        return ScrollView(.horizontal) {
            HStack(spacing: spacing + rest.spread) {
                chips(room)
                // the room after the last chip that lets the row rest at its end
                if rest.fade > 0 {
                    Color.clear
                        .frame(width: rest.tail, height: 1)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
            }
            .scrollTargetLayout()
            .onPreferenceChange(ChipWidths.self) { measured in
                kept.wrappedValue = measured
            }
            .overlayPreferenceValue(FolderChipBounds.self) { bounds in
                reveal(in: proxy, bounds: bounds, fade: rest.fade)
            }
        }
        .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
        .scrollIndicators(.hidden)
        .chipRowAtStop(CardLayout.chipStops(widths: widths, spacing: spacing, row: room, rest: rest))
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentSize.width > 0 ? geometry.containerSize.width : 0
        } action: { _, width in
            room = width
        }
        .mask { fade(rest.fade) }
    }

    private func reveal(in proxy: ScrollViewProxy, bounds: [String: Anchor<CGRect>], fade: CGFloat) -> some View {
        GeometryReader { stack in
            let frame = revealFolder.flatMap { bounds[$0] }.map { stack[$0] }
            let layout = FolderChipLayout(selected: revealFolder, frame: frame, row: widths.isEmpty ? 0 : room, fade: fade)
            let x = stack.frame(in: .scrollView(axis: .horizontal)).minX
            Color.clear.onChange(of: layout, initial: true) { previous, current in
                guard let move = current?.reveal(after: previous, stackX: x, rightToLeft: direction == .rightToLeft,
                                                 reduceMotion: reduceMotion) else { return }
                withAnimation(move.animated ? .easeOut(duration: 0.2) : nil) {
                    proxy.scrollTo(move.id, anchor: .leading)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// Everything but the row's end, which fades out over `width`. Set out by hand from left to right, so the fade is
    /// at the row's end in either reading direction.
    private func fade(_ width: CGFloat) -> some View {
        let rtl = direction == .rightToLeft
        let clear = Color.black.opacity(0)
        return HStack(spacing: 0) {
            if rtl {
                LinearGradient(colors: [clear, Color.black], startPoint: .leading, endPoint: .trailing)
                    .frame(width: width)
            }
            Rectangle()
            if !rtl {
                LinearGradient(colors: [Color.black, clear], startPoint: .leading, endPoint: .trailing)
                    .frame(width: width)
            }
        }
        .environment(\.layoutDirection, .leftToRight)
    }
}

private struct FolderChipBounds: PreferenceKey {
    static var defaultValue: [String: Anchor<CGRect>] { [:] }

    static func reduce(value: inout [String: Anchor<CGRect>], nextValue: () -> [String: Anchor<CGRect>]) {
        value.merge(nextValue()) { _, new in new }
    }
}

extension View {
    func folderChip(_ id: String) -> some View {
        self.id(id).anchorPreference(key: FolderChipBounds.self, value: .bounds) { [id: $0] }
    }
}

extension View {
    /// For captures (see `ChipRowAtStop`); in any other build, nothing.
    @ViewBuilder fileprivate func chipRowAtStop(_ stops: [CGFloat]) -> some View {
        #if DEBUG
        modifier(ChipRowAtStop(stops: stops))
        #else
        self
        #endif
    }
}

#if DEBUG
/// For captures, where nothing can drag the row: `-chipsAtStop <n>` moves a row of chips to its nth resting place
/// (0 is its start) and `-chipsAtEnd YES` to its last, shortly after its chips are measured. The row is moved as a
/// scroll view is moved, to where a drag would have let it settle; nothing about how it is set out changes.
private struct ChipRowAtStop: ViewModifier {
    /// where the row can rest, as how far it has moved from its start
    let stops: [CGFloat]
    @State private var position = ScrollPosition(edge: .leading)
    /// how far along the scroll view says it is
    @State private var offset: CGFloat = 0
    /// which move is the latest, so an earlier one gives way
    @State private var moves = 0

    /// the resting place asked for, if one was
    private var wanted: Int? {
        let d = UserDefaults.standard
        if d.bool(forKey: "chipsAtEnd") { return Int.max }
        return d.object(forKey: "chipsAtStop") == nil ? nil : d.integer(forKey: "chipsAtStop")
    }

    func body(content: Content) -> some View {
        if let wanted, wanted > 0 {
            content
                .scrollPosition($position)
                .onScrollGeometryChange(for: CGFloat.self) { geometry in
                    geometry.contentOffset.x
                } action: { _, now in
                    offset = now
                }
                .onChange(of: stops, initial: true) { move(to: wanted) }
        } else {
            content
        }
    }

    private func move(to wanted: Int) {
        guard stops.count > 1 else { return }
        moves += 1
        let mine = moves
        let stop = stops[min(wanted, stops.count - 1)]
        Task {
            // once the row has settled as it was set out
            try? await Task.sleep(for: .milliseconds(500))
            guard mine == moves else { return }
            position.scrollTo(edge: .leading)
            try? await Task.sleep(for: .milliseconds(150))
            let home = offset
            // to the end and back to the stop: which way the scroll view counts (it may count down where text
            // runs right to left) is read off the first move
            position.scrollTo(edge: .trailing)
            try? await Task.sleep(for: .milliseconds(250))
            guard mine == moves else { return }
            position.scrollTo(x: offset >= home ? home + stop : home - stop)
        }
    }
}
#endif

/// How wide each chip in a row is, in the order they stand.
private struct ChipWidths: PreferenceKey {
    static let defaultValue: [CGFloat] = []

    static func reduce(value: inout [CGFloat], nextValue: () -> [CGFloat]) {
        value.append(contentsOf: nextValue())
    }
}

extension View {
    /// One chip in a `ChipRow`: never wider than the row less its fade (a name too long for it, at very large text,
    /// ends in an ellipsis). It tells the row how wide it is, which is how the row knows where its chips end. Cut
    /// by either end of the row, it is drawn only while its dot and the start of its name are in the row, or all of
    /// it when it is narrower than that; with less in the row it is not drawn at all.
    func wholeChip(in room: CGFloat) -> some View {
        modifier(WholeChip(room: room))
    }
}

private struct WholeChip: ViewModifier {
    let room: CGFloat
    @State private var width: CGFloat = 0
    @ScaledMetric(relativeTo: .footnote) private var letters: CGFloat = CardLayout.chipLetters

    func body(content: Content) -> some View {
        let part = CardLayout.chipPart(width: width, need: CardLayout.chipName + letters)
        WidthCap(cap: CardLayout.chipCap(row: room)) { content }
            .background {
                GeometryReader { proxy in
                    Color.clear.preference(key: ChipWidths.self, value: [proxy.size.width])
                }
            }
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.size.width
            } action: { measured in
                width = measured
            }
            .scrollTransition(.animated(.easeOut(duration: 0.12)).threshold(.visible(part)), axis: .horizontal) { chip, phase in
                chip.opacity(phase.isIdentity ? 1 : 0)
            }
    }
}

/// At most `cap` wide: what it holds keeps its own width up to that, and beyond it is given `cap` to fit into.
private struct WidthCap: Layout {
    let cap: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        let own = view.sizeThatFits(ProposedViewSize(width: nil, height: proposal.height))
        if own.width <= cap { return own }
        return view.sizeThatFits(ProposedViewSize(width: cap, height: proposal.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, anchor: .topLeading,
                              proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}
