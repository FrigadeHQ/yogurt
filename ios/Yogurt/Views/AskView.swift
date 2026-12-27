import SwiftUI
import YogurtKit

/// Ask across meetings, like desktop's Ask, as a sheet over wherever you are: a question box with scope chips, and the
/// answer as plain text with its sources folded into one quiet line. A source opens the meeting at the moment it comes
/// from. Where it is answered is picked at the top, like picking a model: the computer while it's on the same Wi-Fi, or
/// Apple's model on this iPhone.
struct AskView: View {
    /// opened from a note: asks about that meeting first
    let meetingId: String?
    var searchQuestion: String?
    /// a source, or Search: closes the sheet and opens it underneath
    let open: (Route) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var receivedQuestion = false
    @Environment(AppModel.self) private var model
    @State private var session = AskSession.shared
    @State private var text = ""
    @State private var scope: Choice?
    /// where questions go: the computer or this iPhone; remembered from one time to the next
    @State private var place = AskPlace.saved(in: .standard)
    @FocusState private var focused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// what Ask covers; the rule for where it starts is YogurtKit's AskChoice
    typealias Choice = AskChoice

    private var key: String { meetingId ?? "home" }

    var body: some View {
        let _ = model.revision
        let turns = session.turns(key)
        let phoneOnly = chosen.scope?.requiresPhone(in: model.store) == true
        let connected = computerConnected
        let used = AskPlace.used(picked: place, computerConnected: connected, phoneCanAnswer: AskSession.onThisPhone,
                                 phoneOnly: phoneOnly)
        let picker = model.engine.status.isPaired && !phoneOnly ? used : nil
        let large = typeSize.isAccessibilitySize
        // Two parts, one above the other: everything that scrolls, and under it the question box, which is the last
        // thing in the sheet and sits on its foot (on the keyboard when that is up). Nothing scrolls under or past the
        // box: the scrolling part ends where the box begins.
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        // at very large text the top is tall, so it scrolls with the rest and leaves the room to read
                        if large { header(hasTurns: !turns.isEmpty, picker: picker, connected: connected) }
                        VStack(alignment: .leading, spacing: 0) {
                            if turns.isEmpty {
                                intro(available: used != nil, phoneOnly: phoneOnly)
                            }
                            ForEach(turns) { turn in
                                TurnView(turn: turn, proxy: proxy, open: open, askAll: askAll(after: turn, last: turns.last)) {
                                    session.retry(turn.id, key: key, model: model, place: place)
                                }
                                .padding(.top, 24)
                                .id(turn.id)
                            }
                        }
                        .padding(.horizontal, 20)
                        .padding(.bottom, 24)
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: turns.count) { _, _ in
                    if let last = turns.last {
                        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(last.id, anchor: .top) }
                    }
                }
                .safeAreaInset(edge: .top, spacing: 0) {
                    if !large { header(hasTurns: !turns.isEmpty, picker: picker, connected: connected) }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()
            if used == nil {
                if phoneOnly { chips }
                // The way on when nothing can answer: a plain wide button in the neutral fill, since the accent is for
                // asking. At very large text the words have the whole width, with no symbol, and take two lines at most.
                Button { open(.search) } label: {
                    HStack(spacing: 8) {
                        if !large {
                            Image(systemName: "magnifyingglass")
                                .accessibilityHidden(true)
                        }
                        Text(S.searchMeetings)
                            .lineLimit(2)
                            .minimumScaleFactor(0.7)
                            .multilineTextAlignment(.center)
                    }
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, large ? 12 : 20)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .accessibilityIdentifier("ask-search")
            } else {
                askBar(picker: picker, connected: connected)
            }
        }
        .background(Theme.bg)
        .tint(Theme.ink)
        .onAppear(perform: launch)
    }

    // MARK: - The sheet's top: Ask, New chat and Close

    private func header(hasTurns: Bool, picker: AskPlace?, connected: Bool) -> some View {
        // the computer is the pick and is not connected: said plainly, and this iPhone answers
        let away = picker == .phone && place == .computer && !connected
        return Group {
            if typeSize.isAccessibilitySize {
                // very large text: "Ask" and the round buttons share the first line, and the rest has the sheet's
                // whole width under it, so nothing is cut short
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .center, spacing: 4) {
                        heading
                        Spacer(minLength: 8)
                        headerButtons(hasTurns: hasTurns)
                    }
                    scopeLine
                    if away { awayLine }
                }
            } else {
                HStack(alignment: .top, spacing: 4) {
                    VStack(alignment: .leading, spacing: 1) {
                        heading
                        scopeLine
                        if away { awayLine }
                    }
                    .padding(.top, 3)
                    Spacer(minLength: 8)
                    headerButtons(hasTurns: hasTurns)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 14)
        .padding(.bottom, 4)
        .background(Theme.bg)
    }

    /// what the next question covers, always in sight: the chips can scroll out of view
    private var scopeLine: some View {
        Text(S.askIn(chosenName))
            .font(.caption)
            .foregroundStyle(Theme.muted)
            .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            .accessibilityIdentifier("ask-scope")
    }

    private var awayLine: some View {
        Text(S.askComputerAway)
            .font(.caption)
            .foregroundStyle(Theme.muted)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 2)
            .accessibilityIdentifier("ask-computer-away")
    }

    @ViewBuilder private func headerButtons(hasTurns: Bool) -> some View {
        if hasTurns {
            RoundIconButton(symbol: "square.and.pencil", label: S.newChat) {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { session.newChat(key) }
                text = ""
            }
            .accessibilityIdentifier("ask-new-chat")
        }
        RoundIconButton(symbol: "xmark", label: S.close) { dismiss() }
            .accessibilityIdentifier("ask-close")
    }

    private var heading: some View {
        Text(S.ask)
            .font(.headline.weight(.bold))
            .foregroundStyle(Theme.heading)
            .accessibilityAddTraits(.isHeader)
    }

    private var computerConnected: Bool {
        if case .connected = model.engine.status { return true }
        return false
    }

    /// Where questions are answered, as a small menu inside the question box, beside Send: My computer (it has every
    /// meeting and transcript) or This iPhone. The glyph is the one the next question will use (a laptop or a phone),
    /// and VoiceOver reads its name; a place that can't answer now is greyed in the menu and says why.
    private func placeMenu(_ used: AskPlace, connected: Bool) -> some View {
        let onPhone = AskSession.onThisPhone
        let name = used == .computer ? S.askMyComputer : S.askThisPhone
        return Menu {
            Button { pick(.computer) } label: {
                Label {
                    Text(S.askMyComputer)
                    Text(connected ? S.askComputerHasAll : S.askNotConnected)
                } icon: {
                    Image(systemName: used == .computer ? "checkmark" : "laptopcomputer")
                }
            }
            .disabled(!connected)
            .accessibilityIdentifier("ask-place-computer")
            Button { pick(.phone) } label: {
                Label {
                    Text(S.askThisPhone)
                    if !onPhone { Text(S.askNeedsModelAlone) }
                } icon: {
                    Image(systemName: used == .phone ? "checkmark" : "iphone")
                }
            }
            .disabled(!onPhone)
            .accessibilityIdentifier("ask-place-phone")
        } label: {
            HStack(spacing: 2) {
                Image(systemName: used == .computer ? "laptopcomputer" : "iphone")
                    .font(.subheadline)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(Theme.muted)
            .frame(minWidth: 40, minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(name)
        .accessibilityIdentifier("ask-place")
    }

    private func pick(_ picked: AskPlace) {
        place = picked
        picked.save(in: .standard)
    }

    // MARK: - Before the first question

    @ViewBuilder private func intro(available: Bool, phoneOnly: Bool) -> some View {
        // at very large text the sheet's own "Ask" is the title: the room goes to the questions to start from
        if !typeSize.isAccessibilitySize {
            Text(S.askTitle)
                .font(.title2.weight(.bold))
                .accessibilityAddTraits(.isHeader)
                .foregroundStyle(Theme.heading)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)
        }
        if !available {
            unavailable(phoneOnly: phoneOnly).padding(.top, 20)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(starters, id: \.self) { q in
                    Button { send(q) } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(q)
                                .font(.body)
                                .foregroundStyle(Theme.ink)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                            Image(systemName: "arrow.up.right")
                                .font(.footnote)
                                .foregroundStyle(Theme.muted)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                        .frame(minHeight: 54)
                    }
                    .buttonStyle(RowButtonStyle())
                }
            }
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 18))
            .padding(.top, 24)
        }
    }

    /// No computer nearby and no Apple Intelligence here: say so, and offer Search, which always works.
    private func unavailable(phoneOnly: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            // on its own the phone doesn't mention a computer outside Settings
            Label(model.engine.status.isPaired && !phoneOnly ? S.askNeedsModel : S.askNeedsModelAlone, systemImage: "iphone")
                .font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Text(S.askSearchInstead).font(.subheadline).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var starters: [String] {
        meetingId != nil && chosen == .meeting(meetingId!)
            ? [S.askMeetingStarter1, S.askMeetingStarter2, S.askMeetingStarter3]
            : [S.askStarter1, S.askStarter2, S.askStarter3]
    }

    // MARK: - The question box

    private var chosen: Choice {
        AskChoice.current(picked: scope, meetingId: meetingId, folderIds: model.askFolders().map(\.id))
    }

    /// "This meeting", the folder's name, "All meetings"
    private var chosenName: String {
        switch chosen {
        case .meeting: return S.askThisMeeting
        case .folder(let id): return model.askFolders().first { $0.id == id }?.name ?? S.allMeetings
        case .all: return S.allMeetings
        }
    }

    private func askBar(picker: AskPlace?, connected: Bool) -> some View {
        let busy = session.busy
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(spacing: 2) {
            chips
            HStack(alignment: .bottom, spacing: 8) {
                // a placeholder is one line and is cut when it doesn't fit: at very large text it is the one word
                TextField(typeSize.isAccessibilitySize ? S.ask : (chosen == .meeting(meetingId ?? "") ? S.askAnything : S.askPrompt),
                          text: $text, axis: .vertical)
                    .lineLimit(1...5)
                    .focused($focused)
                    .tint(Theme.accent)
                    .submitLabel(.send)
                    .onSubmit { send(q) }
                    .padding(.leading, 14).padding(.vertical, 12)
                    .accessibilityIdentifier("ask-field")
                if let picker {
                    placeMenu(picker, connected: connected)
                }
                Button { send(q) } label: {
                    Image(systemName: "arrow.up")
                        .font(.body.weight(.semibold)).foregroundStyle(q.isEmpty || busy ? Theme.accent : Theme.onAccent)
                        .frame(width: 38, height: 38)
                        .background(q.isEmpty || busy ? Theme.accentSoft : Theme.accent, in: Circle())
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(q.isEmpty || busy)
                .accessibilityLabel(S.askSend)
                .accessibilityIdentifier("ask-send")
            }
            .padding(4)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 24))
            .padding(.horizontal, 20)
        }
        .padding(.top, 6).padding(.bottom, 8)
        .background(Theme.bg)
    }

    /// This meeting (from a note), each folder, All meetings
    private var chips: some View {
        let folders = model.askFolders()
        return ScrollView(.horizontal) {
            HStack(spacing: 8) {
                if let meetingId { chip(S.askThisMeeting, .meeting(meetingId)) }
                chip(S.allMeetings, .all)
                ForEach(folders) { chip($0.name, .folder($0.id)) }
            }
            .padding(.horizontal, 20)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(_ name: String, _ choice: Choice) -> some View {
        let on = chosen == choice
        return Button { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { scope = choice } } label: {
            Text(name).lineLimit(1)
            .font(.footnote.weight(.medium))
            .foregroundStyle(on ? Theme.accent : Theme.muted)
            .padding(.horizontal, 11)
            .frame(minHeight: 30)
            .background(on ? Theme.accentSoft : .clear, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func send(_ question: String) {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !session.busy else { return }
        session.ask(q, scope: chosen.scope, scopeName: chosenName, key: key, model: model, place: place)
        text = ""
        focused = false
    }

    /// Under the newest answer, when it was asked of one folder and names no source: the same question, of every
    /// meeting. How answers are produced is untouched; this only asks again.
    private func askAll(after turn: AskSession.Turn, last: AskSession.Turn?) -> (() -> Void)? {
        guard turn.id == last?.id, turn.scope?.folderId != nil else { return nil }
        let question = turn.question
        return {
            guard !session.busy else { return }
            session.ask(question, scope: nil, scopeName: S.allMeetings, key: key, model: model, place: place)
        }
    }

    private func launch() {
        if let searchQuestion {
            guard !receivedQuestion else { return }
            receivedQuestion = true
            text = searchQuestion
            if AskSession.onThisPhone || (computerConnected && chosen.scope?.requiresPhone(in: model.store) != true) {
                send(searchQuestion)
            }
            return
        }
        #if DEBUG
        // screenshots: -openAsk "question" asks it once
        if let q = UserDefaults.standard.string(forKey: "openAsk") {
            if !q.isEmpty, session.turns(key).isEmpty { send(q) }
            return
        }
        #endif
    }
}

/// One question and its answer.
private struct TurnView: View {
    let turn: AskSession.Turn
    let proxy: ScrollViewProxy
    let open: (Route) -> Void
    /// asks the same question of every meeting; nil unless this answer was asked of one folder
    let askAll: (() -> Void)?
    let retry: () -> Void
    @State private var citation: CitationRequest?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // the question, quiet above its answer
            Text(turn.question)
                .font(.subheadline.weight(.medium)).foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            switch turn.state {
            case .answering:
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small).tint(Theme.muted)
                    Text(S.askReading).font(.subheadline).foregroundStyle(Theme.muted)
                }
            case .failed:
                VStack(alignment: .leading, spacing: 8) {
                    Text(S.askFailed).font(.subheadline).foregroundStyle(Theme.danger)
                    Button(S.tryAgain, action: retry).font(.subheadline.weight(.semibold))
                }
            case .answered(let a):
                // the computer was asked and did not answer: said before the answer, quietly, in a soft box
                if AskPlace.phoneSteppedIn(computerFailed: turn.computerFailed, answeredBy: a.by) {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Image(systemName: "iphone").font(.caption).accessibilityHidden(true)
                        Text(S.askPhoneSteppedIn).fixedSize(horizontal: false, vertical: true)
                    }
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Theme.written)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("ask-stepped-in")
                }
                AnswerBody(answer: a) { source in citation = CitationRequest(number: source.n) }
                HStack(spacing: 6) {
                    Image(systemName: a.by == .computer ? "laptopcomputer" : "iphone").font(.caption)
                    Text([a.by == .computer ? S.askByComputer : S.askByPhone, S.askIn(turn.scopeName)].joined(separator: " · "))
                }
                .font(.caption).foregroundStyle(Theme.muted)
                .accessibilityElement(children: .combine)
                if !a.sources.isEmpty {
                    SourcesView(answer: a, turnID: turn.id, proxy: proxy, open: open, citation: $citation)
                }
                // one folder was asked and the answer names no source: one tap asks every meeting
                if a.sources.isEmpty, let askAll {
                    Button(S.askAllMeetings, action: askAll)
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("ask-all-meetings")
                }
            }
        }
    }
}

/// A repeated tap on the same number should scroll again and restart the highlight.
private struct CitationRequest: Identifiable {
    let id = UUID()
    let number: Int
}

private extension AskSource {
    var sourceLabel: String {
        S.sourceAt(title.isEmpty ? S.untitled : title, atMs.map(Format.offset) ?? S.notesSource)
    }
}

private struct CitationAttribute: TextAttribute {
    let number: Int?
}

/// Measure all the marks together so taps between lines and beside bullets use the same coordinates.
private struct AnswerBody: View {
    let answer: AskAnswer
    let reveal: (AskSource) -> Void
    @State private var marks: [CitationMark] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(answer.text.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                let t = line.trimmingCharacters(in: .whitespaces)
                if t.hasPrefix("- ") || t.hasPrefix("* ") {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•").foregroundStyle(Theme.muted)
                        styled(String(t.dropFirst(2)))
                    }
                } else if !t.isEmpty {
                    styled(t)
                }
            }
        }
        .font(.body)
        .foregroundStyle(Theme.ink)
        .lineSpacing(4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .backgroundPreferenceValue(Text.LayoutKey.self) { layouts in
            GeometryReader { proxy in
                Color.clear.onChange(of: measuredMarks(layouts, in: proxy), initial: true) { _, value in
                    marks = value
                }
            }
            .allowsHitTesting(false)
        }
        // Reach past the first and last lines without putting a button over selectable text.
        .contentShape(Rectangle().inset(by: -16))
        .simultaneousGesture(SpatialTapGesture().onEnded { tap in
            guard let number = CitationMark.number(at: tap.location, in: marks),
                  let source = answer.sources.first(where: { $0.n == number }) else { return }
            reveal(source)
        })
    }

    private func measuredMarks(_ layouts: Text.LayoutKey.Value, in proxy: GeometryProxy) -> [CitationMark] {
        var result: [CitationMark] = []
        for text in layouts {
            let origin = proxy[text.origin]
            for line in text.layout {
                for run in line {
                    guard let mark = run[CitationAttribute.self] else { continue }
                    let bounds = run.typographicBounds.rect.offsetBy(dx: origin.x, dy: origin.y)
                    result.append(CitationMark(number: mark.number, bounds: bounds))
                }
            }
        }
        return result
    }

    private func styled(_ line: String) -> some View {
        let parts = answer.inlineParts(line)
        var out = Text(verbatim: "")
        for part in parts {
            switch part {
            case .text(let text):
                out = Text("\(out)\(Text(inline(text)))")
            case .citation(let mark, let source):
                let cite = Text(verbatim: mark)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(source == nil ? Theme.muted : Theme.accent)
                    .underline(source != nil)
                    .customAttribute(CitationAttribute(number: source?.n))
                out = Text("\(out)\(cite)")
            }
        }
        return out
            .textSelection(.enabled)
            .accessibilityRepresentation {
                VStack {
                    ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                        switch part {
                        case .text(let text): Text(inline(text))
                        case .citation(let mark, nil): Text(verbatim: mark)
                        case .citation(_, let source?):
                            Button(S.sourceAt(source.n.formatted(), source.sourceLabel)) { reveal(source) }
                        }
                    }
                }
            }
    }

    private func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}

/// The sources as one quiet line naming the meetings; tapped, it unfolds into the numbered sources. Each opens its
/// meeting's transcript at the moment. The notes have no moment of their own: they open the transcript where it says
/// what the answer took from them, else the notes.
private struct SourcesView: View {
    /// Numbers start again at one for every answer in the scroll view.
    private struct Target: Hashable {
        let turnID: UUID
        let number: Int
    }

    let answer: AskAnswer
    let turnID: UUID
    let proxy: ScrollViewProxy
    let open: (Route) -> Void
    @Binding var citation: CitationRequest?
    @State private var expanded = false
    @AccessibilityFocusState(for: .voiceOver) private var focused: Int?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button {
                citation = nil
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { expanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Text(S.askSources).font(.footnote.weight(.semibold))
                    if !typeSize.isAccessibilitySize { Text(titles).font(.footnote).lineLimit(1) }
                    Image(systemName: expanded ? "chevron.down" : "chevron.forward")
                        .font(.caption2.weight(.semibold))
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.muted)
                .frame(minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(S.askSources)
            .accessibilityValue(titles)
            .accessibilityIdentifier("ask-sources")
            if expanded {
                ForEach(answer.sources) { s in
                    let target = Target(turnID: turnID, number: s.n)
                    let marked = citation?.number == s.n
                    Button { open(route(s)) } label: { row(s, marked: marked) }
                        .buttonStyle(RowButtonStyle())
                        .background(marked ? Theme.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 10))
                        .padding(.horizontal, -8)
                        .accessibilityAddTraits(marked ? .isSelected : [])
                        .accessibilityFocused($focused, equals: s.n)
                        .accessibilityHint(S.openInTranscript)
                        .id(target)
                        .task(id: citation?.id) { await reveal(target) }
                }
            }
        }
        .onChange(of: citation?.id) {
            if citation != nil { expanded = true }
        }
    }

    /// Run on the row so a folded list has expanded before we scroll.
    private func reveal(_ target: Target) async {
        guard let request = citation, request.number == target.number else { return }
        await Task.yield()
        guard !Task.isCancelled, citation?.id == request.id else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
            proxy.scrollTo(target, anchor: typeSize.isAccessibilitySize ? .top : .center)
        } completion: {
            if citation?.id == request.id { focused = target.number }
        }
        do { try await Task.sleep(for: .seconds(2)) } catch { return }
        if citation?.id == request.id { citation = nil }
    }

    /// each meeting once, in the order the answer cites them
    private var titles: String {
        var seen: [String] = []
        for s in answer.sources {
            let title = s.title.isEmpty ? S.untitled : s.title
            if !seen.contains(title) { seen.append(title) }
        }
        return seen.joined(separator: ", ")
    }

    private func route(_ s: AskSource) -> Route {
        if let atMs = s.atMs { return .transcript(s.meetingId, atMs) }
        return .cited(s.meetingId, CitedMoment.claim(for: s.n, in: answer.text))
    }

    /// the excerpt as one line of plain words: no headings, bullets or bold marks
    private func plain(_ text: String) -> String {
        text.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces).replacing(/^(#+|[-*]|\d+\.)\s+/, with: "") }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
            .replacingOccurrences(of: "**", with: "")
    }

    private func row(_ s: AskSource, marked: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(s.n)")
                .font(.caption.weight(.semibold).monospacedDigit())
                .foregroundStyle(marked ? Theme.accent : Theme.written)
                .fixedSize()
                .frame(minWidth: 22, minHeight: 22)
                .background(marked ? Theme.float : Theme.control, in: Capsule())
            VStack(alignment: .leading, spacing: 3) {
                Text(s.sourceLabel)
                    .font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                if !s.excerpt.isEmpty {
                    Text(plain(s.excerpt))
                        .font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
                }
            }
            Spacer(minLength: 4)
            Image(systemName: "chevron.forward").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
        }
        .padding(.vertical, 10).padding(.horizontal, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
