import Foundation

/// dBFS of a buffer's samples, by RMS; silence is −∞.
public func dbfs(rms samples: UnsafeBufferPointer<Float>) -> Double {
    guard !samples.isEmpty else { return -.infinity }
    var sum: Double = 0
    for s in samples { sum += Double(s) * Double(s) }
    let rms = (sum / Double(samples.count)).squareRoot()
    return rms > 0 ? 20 * log10(rms) : -.infinity
}

public func dbfs(rms samples: [Float]) -> Double { samples.withUnsafeBufferPointer { dbfs(rms: $0) } }

/// Follows the microphone from −60 to 0 dBFS, including changes within a single stretch of speech.
public struct InputEnvelope: Sendable {
    private static let attack = 0.045, release = 0.14, hold = 0.3
    private var start = 0.0, target = 0.0, at = 0.0

    public init() {}

    public mutating func hear(_ sample: SpeechWave.Sample) {
        guard sample.at.isFinite, sample.at > at else { return }
        start = level(at: sample.at)
        at = sample.at
        // Give changes at speaking levels more range than those near silence or clipping.
        let drive = sample.db.isFinite ? min(1, max(0, (sample.db + 60) / 60)) : 0
        target = drive * drive * (3 - 2 * drive)
    }

    /// Project from the capture time so repeated reads never prolong a stale packet.
    public func level(at now: TimeInterval) -> Double {
        let elapsed = max(0, now - at)
        let active = min(elapsed, Self.hold)
        let time = target > start ? Self.attack : Self.release
        let value = start + (target - start) * (1 - exp(-active / time))
        return value * exp(-(elapsed - active) / Self.release)
    }

    public mutating func pause(at now: TimeInterval) {
        start = 0
        target = 0
        at = now
    }
}

/// Desktop's speech gate and travelling wave (app/src/shared/speechWave.ts), in seconds and raw dBFS.
public struct SpeechWave: Sendable {
    static let rise = 0.3, fall = 0.52, period = 0.9, hold = 0.3

    public struct Sample: Sendable {
        public var db: Double
        public var at: TimeInterval

        public init(db: Double = -.infinity, at: TimeInterval = 0) {
            self.db = db; self.at = at
        }
    }

    public struct State: Sendable {
        public var drive = 0.0, phase = 0.0
        public var energy: Double { drive * drive * (3 - 2 * drive) }
        public var alpha: Double { 0.45 + 0.55 * energy }

        public func heights(reduced: Bool) -> [Double] {
            (0..<5).map { i in
                let angle = reduced ? Double(i - 2) / 5
                    : phase.truncatingRemainder(dividingBy: SpeechWave.period) / SpeechWave.period + Double(i - 4) / 5
                return 0.7 * energy * (0.11 + 0.89 * (1 + cos(2 * .pi * angle)) / 2)
            }
        }
    }

    private var last = State(), at = 0.0
    private(set) var speaking = false
    private var recent: [Double] = []

    public init() {}

    public func state(at now: TimeInterval) -> State {
        let elapsed = max(0, now - at)
        let rise = speaking ? min(elapsed, Self.hold) : 0
        let peak = min(1, last.drive + rise / Self.rise)
        let fall = min(elapsed - rise, peak * Self.fall)
        return State(drive: max(0, peak - (elapsed - rise) / Self.fall), phase: last.phase + rise + fall)
    }

    public mutating func hear(_ sample: Sample) {
        // Rendering the same capture packet again must not hold speech open or fill the noise history.
        guard sample.at.isFinite, sample.at > at else { return }
        let db = sample.db.isFinite ? sample.db : -Double.infinity
        recent.append(db)
        if recent.count > 600 { recent.removeFirst() }
        let floor = recent.count < 50 ? -Double.infinity : recent.sorted()[recent.count / 10]
        let held = speaking && sample.at - at <= Self.hold
        last = state(at: sample.at)
        at = sample.at
        speaking = db >= max(-44.4, floor + 10) || (held && db > max(-49.2, floor + 6))
    }

    public mutating func pause(at now: TimeInterval) {
        last = State(drive: 0, phase: state(at: now).phase)
        at = now
        speaking = false
    }
}
