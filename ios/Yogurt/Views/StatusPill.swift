import SwiftUI
import YogurtKit

/// The connection as a line of words, standing where "nothing here" would while meetings are still coming: green when synced, a spinner while working, red on a problem.
/// Quick changes are held back (CalmStatus), so it never flickers between labels; each change crossfades.
struct StatusPill: View {
    let status: ConnectionStatus
    let action: () -> Void
    @State private var calm: CalmStatus

    init(status: ConnectionStatus, action: @escaping () -> Void = {}) {
        self.status = status
        self.action = action
        _calm = State(initialValue: CalmStatus(status, at: .now))
    }

    private var shown: ConnectionStatus { calm.shown }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                // both always there, faded in and out, so the dot's colour and the spinner change smoothly
                ZStack {
                    Circle().fill(tone).frame(width: 7, height: 7).opacity(busy ? 0 : 1)
                    ProgressView().controlSize(.mini).tint(Theme.accent).opacity(busy ? 1 : 0)
                }
                .frame(width: 8, height: 8)
                // refreshed every minute so "last synced 2 h ago" stays true
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    line(shown.label(now: context.date))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Keep brief changes from flickering between connection states.
        .animation(.easeInOut(duration: 0.35), value: shown)
        .onChange(of: status) { _, now in calm.update(now, at: .now) }
        .task(id: calm.nextCheck) {
            guard let at = calm.nextCheck else { return }
            try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            calm.settle(at: max(at, .now))
        }
        .accessibilityLabel(shown.label)
        .accessibilityHint(S.settings)
        .accessibilityIdentifier("status-pill")
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(isError ? Theme.danger : Theme.muted)
            .contentTransition(.opacity)
    }

    private var busy: Bool { shown.isBusy }

    private var isError: Bool { if case .error = shown { true } else { false } }

    private var tone: Color {
        switch shown {
        case .connected: Theme.live
        case .error: Theme.danger
        default: Theme.muted.opacity(0.7)
        }
    }
}

/// Home's one control for the computer this iPhone syncs with: a round button drawn as search and settings are,
/// always there. A computer in the circle, with a small badge on it for how the two stand: a green tick when
/// connected, a grey dash when the computer isn't in reach, a red mark when something needs attention (the only red),
/// and no badge before a computer is connected. While syncing, the loading indicator takes the computer's place (a
/// still glyph with Reduce Motion). Quick changes are held back (CalmStatus), so it never flickers. VoiceOver reads
/// the state in words.
struct SyncedDevicesButton: View {
    let status: ConnectionStatus
    let action: () -> Void
    @State private var calm: CalmStatus
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(status: ConnectionStatus, action: @escaping () -> Void) {
        self.status = status
        self.action = action
        _calm = State(initialValue: CalmStatus(status, at: .now))
    }

    private var shown: ConnectionStatus { calm.shown }

    var body: some View {
        Button(action: action) {
            if shown.isBusy && !reduceMotion {
                // the same disc, shadow and place to tap as a round button, with the loading indicator in it
                ProgressView()
                    .controlSize(.small)
                    .tint(Theme.accent)
                    .frame(width: Theme.Size.roundButton, height: Theme.Size.roundButton)
                    .background(Theme.float, in: Circle())
                    .softShadow()
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            } else {
                RoundIcon(symbol: shown.isBusy ? "arrow.triangle.2.circlepath" : "laptopcomputer")
                    .overlay(alignment: .bottomTrailing) {
                        if let badge {
                            // small, on the disc's own colour so it stands clear of the computer under it
                            Image(systemName: badge.symbol)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(badge.color)
                                .background(Theme.float, in: Circle())
                                .padding(7)
                                .accessibilityHidden(true)
                        }
                    }
            }
        }
        .buttonStyle(.plain)
        .animation(.easeInOut(duration: 0.35), value: shown)
        .onChange(of: status) { _, now in calm.update(now, at: .now) }
        .task(id: calm.nextCheck) {
            guard let at = calm.nextCheck else { return }
            try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            calm.settle(at: max(at, .now))
        }
        .accessibilityLabel(shown == .notPaired ? S.connectComputer : shown.label)
        .accessibilityHint(S.computer)
        .accessibilityIdentifier("home-sync")
    }

    /// The small mark on the computer; none while syncing (a still glyph then) and none before one is connected.
    private var badge: (symbol: String, color: Color)? {
        if shown.isBusy { return nil }
        switch shown {
        case .notPaired: return nil
        case .connected: return ("checkmark.circle.fill", Theme.live)
        case .error: return ("exclamationmark.circle.fill", Theme.danger)
        default: return ("minus.circle.fill", Theme.muted)
        }
    }
}

/// What Home's computer button opens once paired, in the card: the computer this iPhone is paired with and how the
/// two stand (connected or not, and when they last synced, in the same words as everywhere else), and at the foot
/// Settings, where pairing lives, beside Sync now.
struct SyncSheet: View {
    /// Settings was asked for: the card closes, and Settings opens under it
    let settings: () -> Void
    let close: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var syncing = false

    var body: some View {
        let status = model.engine.status
        let large = typeSize.isAccessibilitySize
        ModalCard(title: S.computer,
                  primary: CardAction(title: S.syncNow, busy: syncing, identifier: "sync-now", action: sync),
                  secondary: CardAction(title: S.settings, kind: .secondary, identifier: "sync-settings") {
                      close()
                      settings()
                  },
                  close: close) {
            // facts, not something to type in: a block, as a list of choices is
            CardGroup {
                Group {
                    if large {
                        // the name, then how things stand, each across the whole block; the symbol sits over them
                        VStack(alignment: .leading, spacing: 6) {
                            Image(systemName: "laptopcomputer")
                                .font(.body)
                                .foregroundStyle(Theme.muted)
                                .accessibilityHidden(true)
                            details(status, large: true)
                        }
                    } else {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: "laptopcomputer")
                                .font(.body)
                                .foregroundStyle(Theme.muted)
                                .accessibilityHidden(true)
                            details(status, large: false)
                            Spacer(minLength: 0)
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("sync-status")
        }
    }

    private func sync() {
        syncing = true
        Task {
            await model.engine.syncNow()
            syncing = false
        }
    }

    /// The computer's name and how things stand. At very large text each has the whole width, breaks between words,
    /// and shrinks a little before a single long word would have to break.
    private func details(_ status: ConnectionStatus, large: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            if let name = computerName(status) {
                Text(name)
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                    .lineLimit(large ? 3 : nil)
                    .minimumScaleFactor(large ? 0.8 : 1)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // refreshed every minute so "last synced 2 h ago" stays true
            TimelineView(.periodic(from: .now, by: 60)) { context in
                Group {
                    if large {
                        // each part on its own line with no dot leading it, every word whole
                        StatusLines(parts: status.labelParts(now: context.date))
                    } else {
                        Text(status.label(now: context.date))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(isError(status) ? Theme.danger : Theme.muted)
            }
        }
        .multilineTextAlignment(.leading)
    }

    private func computerName(_ status: ConnectionStatus) -> String? {
        switch status {
        case .connecting(let name): return name
        case .connected(let name, _): return name
        case .offline(let name, _): return name
        case .notPaired, .searching, .error: return nil
        }
    }

    private func isError(_ status: ConnectionStatus) -> Bool {
        if case .error = status { return true }
        return false
    }
}

#Preview {
    VStack(alignment: .leading, spacing: 12) {
        StatusPill(status: .connected("MacBook", syncing: nil))
        StatusPill(status: .connected("MacBook", syncing: 12))
        StatusPill(status: .offline("MacBook", lastSync: .now.addingTimeInterval(-7200)))
        StatusPill(status: .searching)
        StatusPill(status: .notPaired)
        StatusPill(status: .error("This computer doesn't recognise this iPhone any more. Pair again."))
    }
    .padding()
}
