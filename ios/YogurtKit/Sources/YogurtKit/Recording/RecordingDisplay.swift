import Foundation

/// Stop follows a syllable more closely than the wash behind it.
public struct RecordingLevels: Sendable {
    public private(set) var energy = 0.0
    public private(set) var ring = 0.0
    public private(set) var swell = 0.0
    public private(set) var distance = 0.0
    public private(set) var elapsed = 0.0
    private var last: TimeInterval?

    public init() {}

    public mutating func update(_ level: Double, at now: TimeInterval) {
        guard now.isFinite else { return }
        let dt = now - (last ?? now)
        guard last == nil || dt > 0 else { return }
        last = now
        energy = level.isFinite ? min(1, max(0, level)) : 0
        // A gap between frames mustn't count as speech while the screen was away.
        guard dt <= 0.3 else {
            ring = 0
            swell = 0
            return
        }
        ring += (energy - ring) * (1 - exp(-dt / 0.10))
        swell += (energy - swell) * (1 - exp(-dt / 0.42))
        distance += dt * energy * energy.squareRoot()
        elapsed += dt
    }
}

/// Measure from the newest line up, including the gaps between stretches of speech.
public struct TranscriptFade: Equatable, Sendable {
    private static let full = 9, fading = 8
    public static let lineLimit = full + fading
    private let start: CGFloat
    private let span: CGFloat

    public init(lineTops: [CGFloat]) {
        let count = min(Self.lineLimit, lineTops.count)
        guard count > Self.full else {
            start = 0
            span = 0
            return
        }
        start = lineTops[Self.full - 1]
        // Until all eight older lines are present, keep the same share of the fade per line.
        span = (start - lineTops[count - 1]) * CGFloat(Self.fading) / CGFloat(count - Self.full)
    }

    public func opacity(at y: CGFloat, height: CGFloat) -> Double {
        guard height > 0 else { return 1 }
        let top = min(1, max(0, y / (height / 3)))
        let age = span > 0 ? min(1, max(0, (start - y) / span)) : 0
        return Double(top * (1 - 0.5 * age))
    }

    /// Only where the two fades overlap does the ink change along a curve.
    public func stops(height: CGFloat) -> [CGFloat] {
        let top = height / 3
        guard start > 0, span > 0 else { return [0, top] }
        let finish = start - span
        var stops: Set<CGFloat> = [0, top, min(height, start), min(height, max(0, finish))]
        for y in stride(from: CGFloat(4), to: min(top, start), by: 4) where y > finish {
            stops.insert(y)
        }
        return stops.sorted()
    }
}
