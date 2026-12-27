import Foundation
import Testing
@testable import YogurtKit

private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
private func at(_ s: TimeInterval) -> Date { t0.addingTimeInterval(s) }
private func ok(_ b: Bool, _ loc: SourceLocation = #_sourceLocation) { #expect(b, sourceLocation: loc) }
private func no(_ b: Bool, _ loc: SourceLocation = #_sourceLocation) { #expect(!b, sourceLocation: loc) }

@Suite struct RecordingStateTests {
    @Test func countsOnlyTheTimeRecorded() {
        var r = RecordingState()
        #expect(r.phase == .idle)
        ok(r.begin())
        #expect(r.phase == .starting)
        ok(r.started(at: at(0)))
        #expect(r.isLive)
        #expect(r.elapsed(at: at(30)) == 30)
        ok(r.pause(.byYou, at: at(30)))
        #expect(r.isLive)
        #expect(r.elapsed(at: at(90)) == 30)
        ok(r.resume(at: at(90)))
        #expect(r.elapsed(at: at(100)) == 40)
        ok(r.stop(at: at(100)))
        #expect(r.phase == .stopping)
        #expect(r.elapsed(at: at(500)) == 40)
        ok(r.finished())
        #expect(r.phase == .finished)
        #expect(!r.isLive)
    }

    @Test func aCallPausesAndItsEndResumes() {
        var r = RecordingState()
        _ = r.begin(); _ = r.started(at: at(0))
        ok(r.pause(.interrupted, at: at(10)))
        #expect(r.phase == .paused(.interrupted))
        #expect(r.isLive)
        ok(r.interruptionEnded(at: at(70)))
        #expect(r.phase == .recording)
        #expect(r.elapsed(at: at(80)) == 20)
    }

    @Test func aCallWhilePausedByYouStaysPausedAfterIt() {
        var r = RecordingState()
        _ = r.begin(); _ = r.started(at: at(0))
        _ = r.pause(.byYou, at: at(5))
        // already paused: a call doesn't take over the pause
        no(r.pause(.interrupted, at: at(6)))
        no(r.interruptionEnded(at: at(9)))
        #expect(r.phase == .paused(.byYou))
    }

    @Test func eventsOutOfOrderAreRefused() {
        var r = RecordingState()
        no(r.started(at: at(0)))
        no(r.pause(.byYou, at: at(0)))
        no(r.resume(at: at(0)))
        no(r.stop(at: at(0)))
        _ = r.begin()
        no(r.begin())
        _ = r.started(at: at(0))
        no(r.resume(at: at(1)))
        _ = r.stop(at: at(2))
        no(r.pause(.byYou, at: at(3)))
        no(r.stop(at: at(3)))
    }

    @Test func stoppingWhilePausedKeepsTheTimeSoFar() {
        var r = RecordingState()
        _ = r.begin(); _ = r.started(at: at(0))
        _ = r.pause(.interrupted, at: at(12))
        ok(r.stop(at: at(50)))
        #expect(r.elapsed(at: at(60)) == 12)
    }

    @Test func aFailedStartCanStartAgain() {
        var r = RecordingState()
        _ = r.begin()
        r.fail("The microphone is off.")
        #expect(r.phase == .failed("The microphone is off."))
        ok(r.begin())
    }
}

@Suite struct LiveTranscriptTests {
    @Test func changingLanguagesKeepsTheLastWordsAndContinuesOnTheAudioTimeline() {
        var t = LiveTranscript()
        t.update("one moment", startMs: 300, endMs: 900, isFinal: false)
        t.restart(at: 1000)
        t.update("bonjour", startMs: 100, endMs: 900, isFinal: true)
        #expect(t.settled == [.init(startMs: 300, endMs: 900, text: "one moment"),
                              .init(startMs: 1100, endMs: 1900, text: "bonjour")])
    }

    @Test func volatileTextIsReplacedThenSettles() {
        var t = LiveTranscript()
        t.update("we ship", startMs: 0, endMs: 900, isFinal: false)
        t.update("we ship on thurs", startMs: 0, endMs: 1500, isFinal: false)
        #expect(t.lines.isEmpty)
        #expect(t.volatile == "we ship on thurs")
        t.update("We ship on Thursday.", startMs: 0, endMs: 1800, isFinal: true)
        #expect(t.volatile == "")
        #expect(t.lines == [.init(startMs: 0, endMs: 1800, text: "We ship on Thursday.")])
    }

    @Test func fragmentsOfOneSentenceJoinOneLine() {
        var t = LiveTranscript()
        t.update("So the plan is", startMs: 0, endMs: 1200, isFinal: true)
        t.update("to ship on Thursday.", startMs: 1300, endMs: 2600, isFinal: true)
        t.update("Maya writes the post.", startMs: 2700, endMs: 4000, isFinal: true)
        #expect(t.lines == [
            .init(startMs: 0, endMs: 2600, text: "So the plan is to ship on Thursday."),
            .init(startMs: 2700, endMs: 4000, text: "Maya writes the post."),
        ])
    }

    @Test func aLongPauseStartsANewLine() {
        var t = LiveTranscript()
        t.update("Okay so", startMs: 0, endMs: 800, isFinal: true)
        t.update("next topic", startMs: 6000, endMs: 7000, isFinal: true)
        #expect(t.lines.count == 2)
    }

    @Test func emptyResultsAndOverlapsAreTidied() {
        var t = LiveTranscript()
        t.update("  ", startMs: 0, endMs: 500, isFinal: true)
        #expect(t.lines.isEmpty)
        t.update("First.", startMs: 0, endMs: 2000, isFinal: true)
        // a restarted recogniser can report a start before the last end
        t.update("Second.", startMs: 1500, endMs: 3000, isFinal: true)
        #expect(t.lines[1].startMs == 2000)
        #expect(t.lines.allSatisfy { $0.endMs >= $0.startMs })
    }

    @Test func savedLinesIncludeWhatIsStillBeingHeard() {
        var t = LiveTranscript()
        t.update("Done.", startMs: 0, endMs: 1000, isFinal: true)
        t.update("and one more", startMs: 1100, endMs: 2000, isFinal: false)
        #expect(t.settled.map(\.text) == ["Done.", "and one more"])
        #expect(t.lines.count == 1)
    }

    /// The older recognizer, as it behaves on device: after a pause it settles what was said (metadata, not isFinal) and
    /// its next words start over; only the request's last words come as isFinal. Then a new request takes over.
    @Test func olderRecognizerKeepsEverySentenceAcrossPausesAndRequests() {
        var t = LiveTranscript()
        var request = RecognizerUtterances()
        func hear(_ text: String, _ start: Int, _ end: Int, settled: Bool = false) {
            guard let r = request.take(text, settled: settled) else { return }
            t.update(r.text, startMs: start, endMs: end, isFinal: r.isFinal)
        }
        hear("The garden", 0, 0)
        hear("The garden club meets", 0, 0)
        hear("The garden club meets on Tuesday.", 0, 2400, settled: true)
        // after the pause the recognizer starts over with only the new words
        hear("Bring", 0, 0)
        #expect(t.lines.map(\.text) == ["The garden club meets on Tuesday."])
        #expect(t.volatile == "Bring")
        hear("Bring the seed trays", 0, 0)
        hear("Bring the seed trays.", 5000, 6600, settled: true)
        hear("And", 0, 0)
        hear("And the watering cans", 0, 0)
        #expect(t.lines.map(\.text) == ["The garden club meets on Tuesday.", "Bring the seed trays."])
        #expect(t.volatile == "And the watering cans")
        // Stop: what's still being heard is saved too
        #expect(t.settled.map(\.text) == ["The garden club meets on Tuesday.", "Bring the seed trays.", "And the watering cans"])
        // the request's own final has only its last words
        hear("And the watering cans.", 9000, 10_500, settled: true)
        // a recognizer that repeats what it settled, at the end or in the next words, adds it once
        hear("And the watering cans.", 9000, 10_500, settled: true)
        // the next request (each covers under a minute) starts its own
        request = RecognizerUtterances()
        hear("Thanks", 55_000, 55_000)
        hear("Thanks everyone.", 55_000, 56_000, settled: true)
        #expect(t.lines.map(\.text) == ["The garden club meets on Tuesday.", "Bring the seed trays.",
                                        "And the watering cans.", "Thanks everyone."])
        #expect(t.volatile == "")
    }

    @Test func olderRecognizerThatKeepsEarlierWordsInItsResultsAddsThemOnce() {
        var request = RecognizerUtterances()
        #expect(request.take("Lunch is at noon.", settled: true)! == ("Lunch is at noon.", true))
        #expect(request.take("Lunch is at noon. Then", settled: false)! == ("Then", false))
        #expect(request.take("Lunch is at noon. Then a walk.", settled: true)! == ("Then a walk.", true))
        #expect(request.take("Lunch is at noon. Then a walk.", settled: true) == nil)
    }

    @Test func aVeryLongRunIsSplitIntoReadableLines() {
        var t = LiveTranscript()
        for i in 0..<40 { t.update("and then we talked about item \(i)", startMs: i * 1000, endMs: i * 1000 + 900, isFinal: true) }
        #expect(t.lines.count > 1)
        #expect(t.lines.allSatisfy { $0.text.count <= LiveTranscript.maxLine + 60 })
    }
}

@Suite struct TranscriptFadeTests {
    private let tops: [CGFloat] = [860, 830, 800, 770, 740, 710, 680, 650, 620,
                                   590, 560, 530, 500, 470, 440, 410, 380]

    @Test func newestNineLinesKeepFullInkAndOlderInkLevelsOffAtHalf() {
        let fade = TranscriptFade(lineTops: tops + [350, 320])
        for y in tops.prefix(9) { #expect(fade.opacity(at: y, height: 900) == 1) }
        #expect(fade.opacity(at: 605, height: 900) == 0.96875)
        #expect(fade.opacity(at: 500, height: 900) == 0.75)
        #expect(fade.opacity(at: 380, height: 900) == 0.5)
        #expect(fade.opacity(at: 300, height: 900) == 0.5)
    }

    @Test func firstOlderLineFadesByOnlyOneEighthOfTheRange() {
        let short = TranscriptFade(lineTops: Array(tops.prefix(9)))
        #expect(short.opacity(at: 620, height: 900) == 1)
        let longer = TranscriptFade(lineTops: Array(tops.prefix(10)))
        #expect(longer.opacity(at: 590, height: 900) == 0.9375)
    }

    @Test func gapsBetweenLinesCountAndTheTwoFadesOverlap() {
        let fade = TranscriptFade(lineTops: [560, 530, 500, 470, 420, 390, 360, 330, 300,
                                              275, 250, 225, 200, 160, 135, 110, 60])
        #expect(fade.opacity(at: 150, height: 900) == 0.34375)
        #expect(fade.opacity(at: 0, height: 900) == 0)
        #expect(TranscriptFade(lineTops: []).opacity(at: 150, height: 900) == 0.5)
    }

    @Test func anOlderLineAboveTheScreenStillSetsTheFade() {
        let fade = TranscriptFade(lineTops: tops.map { $0 - 437 })
        #expect(fade.opacity(at: 183, height: 450) == 1)
        #expect(fade.opacity(at: 63, height: 450) == 0.315)
        let stops = fade.stops(height: 450)
        #expect(stops.first == 0 && stops.last == 183)
        #expect(stops.contains(150))
    }
}

@Suite struct LevelTests {
    @Test func displayLevelsFollowElapsedTimeEvenWithRepeatedReads() {
        var levels = RecordingLevels()
        levels.update(0, at: 0)
        levels.update(1, at: 0.1)
        #expect(abs(levels.ring - (1 - exp(-1.0))) < 1e-9)
        #expect(abs(levels.swell - (1 - exp(-0.1 / 0.42))) < 1e-9)
        var frequent = levels
        frequent.update(0, at: 0.1)
        frequent.update(0, at: 0.05)
        #expect(frequent.energy == 1)
        frequent.update(1, at: 0.15)
        frequent.update(1, at: 0.2)
        levels.update(1, at: 0.2)
        #expect(abs(frequent.ring - levels.ring) < 1e-9)
        #expect(abs(frequent.swell - levels.swell) < 1e-9)
    }

    @Test func displayLevelsEaseBackInSilenceAndForgetStaleInput() {
        var levels = RecordingLevels()
        levels.update(1, at: 0)
        levels.update(1, at: 0.2)
        let peak = levels
        levels.update(0, at: 0.3)
        #expect(levels.ring > 0 && levels.ring < peak.ring)
        #expect(levels.swell > 0 && levels.swell < peak.swell)
        #expect(levels.distance == peak.distance)
        levels.update(1, at: 60)
        #expect(levels.ring == 0 && levels.swell == 0)
        #expect(levels.distance == peak.distance)
    }

    @Test func inputTracksChangesEvenAfterSustainedSound() {
        var input = InputEnvelope()
        for i in 1...60 { input.hear(.init(db: -35, at: Double(i) / 10)) }
        let steady = input.level(at: 6.1)
        #expect(steady > 0 && steady < 1)
        input.hear(.init(db: -31, at: 6.1))
        let louder = input.level(at: 6.2)
        #expect(louder > steady)
        input.hear(.init(db: -38, at: 6.2))
        #expect(input.level(at: 6.3) < louder)
    }

    @Test func inputRisesSmoothlyAndReleasesMoreSlowly() {
        var input = InputEnvelope()
        input.hear(.init(db: 0, at: 1))
        #expect(input.level(at: 1) == 0)
        let peak = input.level(at: 1.1)
        #expect(peak > 0 && peak < 1)
        input.hear(.init(db: -.infinity, at: 1.1))
        #expect(input.level(at: 1.1) == peak)
        let tail = input.level(at: 1.2)
        #expect(tail < peak && tail > 1 - peak)
    }

    @Test func repeatedAndOldPacketsCannotKeepInputAlive() {
        var input = InputEnvelope()
        input.hear(.init(db: -12, at: 1))
        let level = input.level(at: 1.1)
        input.hear(.init(db: 0, at: 1))
        input.hear(.init(db: 0, at: 0.9))
        #expect(input.level(at: 1.1) == level)
        #expect(input.level(at: 3) < 0.001)
        input.hear(.init(db: -12, at: 3))
        #expect(input.level(at: 3.1) > 0.5)
        input.pause(at: 3.1)
        input.hear(.init(db: -12, at: 3))
        #expect(input.level(at: 3.2) == 0)
        input.hear(.init(db: -12, at: 3.2))
        #expect(input.level(at: 3.3) > 0)
    }

    @Test func invalidInputIsSilent() {
        var input = InputEnvelope()
        for (i, db) in [Double.nan, .infinity, -.infinity, -90].enumerated() {
            input.hear(.init(db: db, at: Double(i + 1)))
            #expect(input.level(at: Double(i + 1) + 0.1) == 0)
        }
        input.hear(.init(db: 0, at: .nan))
        input.hear(.init(db: 0, at: .infinity))
        input.hear(.init(db: -30, at: 5))
        #expect(input.level(at: 5.1) > 0)
    }

    @Test func speechGateHasDesktopHysteresis() {
        var wave = SpeechWave()
        wave.hear(.init(db: -45, at: 1))
        #expect(!wave.speaking)
        wave.hear(.init(db: -44.4, at: 1.1))
        #expect(wave.speaking)
        wave.hear(.init(db: -48, at: 1.2))
        #expect(wave.speaking)
        wave.hear(.init(db: -49.2, at: 1.3))
        #expect(!wave.speaking)
    }

    @Test func roomNoiseDoesNotKeepTheGateOpen() {
        var wave = SpeechWave()
        for i in 1...60 { wave.hear(.init(db: -43, at: Double(i) / 10)) }
        #expect(!wave.speaking)
        wave.hear(.init(db: -32, at: 6.1))
        #expect(wave.speaking)
        wave.hear(.init(db: -36, at: 6.2))
        #expect(wave.speaking)
        wave.hear(.init(db: -37, at: 6.3))
        #expect(!wave.speaking)
    }

    @Test func repeatedPacketsDoNotTrainTheNoiseFloor() {
        var wave = SpeechWave()
        for _ in 0..<100 { wave.hear(.init(db: -30, at: 1)) }
        wave.hear(.init(db: -30, at: 1.1))
        #expect(wave.speaking)
        wave.pause(at: 1.2)
        wave.hear(.init(db: -30, at: 1.1))
        #expect(!wave.speaking)
        #expect(wave.state(at: 1.2).drive == 0)
    }

    @Test func invalidMicrophoneReadingsAreSilent() {
        var wave = SpeechWave()
        for (i, db) in [Double.nan, .infinity, -.infinity].enumerated() {
            wave.hear(.init(db: db, at: Double(i + 1)))
            #expect(!wave.speaking)
        }
        wave.hear(.init(db: -30, at: .nan))
        #expect(!wave.speaking)
    }

    @Test func rmsOfSilenceAndASine() {
        #expect(dbfs(rms: [Float](repeating: 0, count: 100)) == -.infinity)
        let sine = (0..<4800).map { Float(sin(Double($0) * 2 * .pi / 48)) }
        #expect(abs(dbfs(rms: sine) - -3.01) < 0.05)
    }
}

@Suite struct DraftNoticeTests {
    @Test func whatTheSummaryPaneSays() {
        #expect(DraftNotice.for(hasSummary: true, writing: true, modelAvailable: true, paired: true) == nil)
        #expect(DraftNotice.for(hasSummary: false, writing: true, modelAvailable: true, paired: false) == .writing)
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, paired: true) == .computerWillWrite)
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, paired: false) == .needsAppleIntelligence)
        // the model is there but writing failed or didn't start: the computer still can
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: true, paired: true) == .computerWillWrite)
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: true, paired: false) == .notWritten)
        // the model is downloading: it writes them once it's ready
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, modelPreparing: true, paired: false) == .modelPreparing)
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, modelPreparing: true, paired: true) == .computerWillWrite)
    }

    @Test func noTranscriptIsTheReasonBeforeAppleIntelligence() {
        // nothing to write notes from: waiting for Apple Intelligence would never help
        #expect(DraftNotice.for(hasSummary: false, writing: false, hasTranscript: false, modelAvailable: false, modelPreparing: true, paired: false) == .noTranscript)
        #expect(DraftNotice.for(hasSummary: false, writing: false, hasTranscript: false, modelAvailable: true, paired: false) == .noTranscript)
        // paired, the computer transcribes the audio and writes them
        #expect(DraftNotice.for(hasSummary: false, writing: false, hasTranscript: false, modelAvailable: false, paired: true) == .computerWillWrite)
    }

    @Test func anUnsupportedLanguageIsTheReasonBeforeAModelStillGettingReady() {
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, modelPreparing: true, languageSupported: false, paired: false) == .languageNotSupported)
        #expect(DraftNotice.for(hasSummary: false, writing: false, modelAvailable: false, languageSupported: false, paired: false) == .languageNotSupported)
    }
}

@Suite struct TranscriptNoticeTests {
    @Test func aMeetingWithATranscriptNeedsNoNotice() {
        #expect(TranscriptNotice.for(hasTranscript: true, phoneRecording: true, paired: false, staysOnPhone: false, transcribesHere: false) == nil)
    }

    @Test func theComputerTranscribesAPhoneRecordingItGets() {
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: true, paired: true, staysOnPhone: false, transcribesHere: false) == .computerWillWrite)
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: true, paired: true, staysOnPhone: true, transcribesHere: false) == .languageNotSupported(pairToTranscribe: false))
    }

    @Test func onItsOwnItSaysThisIPhoneCantTranscribeTheLanguage() {
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: true, paired: false, staysOnPhone: false, transcribesHere: false) == .languageNotSupported(pairToTranscribe: true))
        // the language works here: nothing was heard
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: true, paired: false, staysOnPhone: false, transcribesHere: true) == .nothingHeard)
        // not known yet
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: true, paired: false, staysOnPhone: false, transcribesHere: nil) == .nothingHeard)
    }

    @Test func aComputersMeetingWithoutATranscriptSaysSo() {
        #expect(TranscriptNotice.for(hasTranscript: false, phoneRecording: false, paired: true, staysOnPhone: false, transcribesHere: false) == .nothingHeard)
    }
}

@Suite struct RecordingInProgressTests {
    @Test func aCrashedRecordingBecomesAMeeting() throws {
        let folder = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Yogurt test recordings")
        var p = RecordingInProgress(id: "rec-1", startedAt: t0, audioFile: "rec-1.m4a")
        p.myNotes = "budget"
        p.lines = [.init(startMs: 0, endMs: 1000, text: "Hello.")]
        let data = try JSONEncoder().encode(p)
        let back = try JSONDecoder().decode(RecordingInProgress.self, from: data)
        #expect(back == p)

        let rec = back.recording(in: folder, title: "Meeting at 3:40 PM", durationMs: 65_000)
        #expect(rec.id == "rec-1")
        #expect(rec.endedAt == t0.addingTimeInterval(65))
        #expect(rec.audioURL == folder.appendingPathComponent("rec-1.m4a"))
        #expect(rec.myNotes == "budget")
        #expect(rec.transcript.count == 1)
        #expect(rec.summary == nil && rec.uploadedAt == nil)
    }

    @Test(arguments: [0, 85])
    func trashInTheFirstBufferIsAtomicAndRecoveryHonorsRestore(_ ms: Int) throws {
        let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try Store(url: folder.appendingPathComponent("store.sqlite"))
        var p = RecordingInProgress(id: "brief", startedAt: t0, audioFile: "brief.m4a")
        p.myNotes = "First thought"
        p.lines = [.init(startMs: 0, endMs: 50, text: "Hi")]
        p.trashedAt = t0
        p.finishedDurationMs = ms
        let audio = folder.appendingPathComponent(p.audioFile), journal = folder.appendingPathComponent("brief.json")
        let bytes = Data([1, 2, 3])
        try bytes.write(to: audio)
        try JSONEncoder().encode(p).write(to: journal)
        let recovered = try JSONDecoder().decode(RecordingInProgress.self, from: Data(contentsOf: journal))
        #expect(recovered.trashedAt == t0 && recovered.finishedDurationMs == ms)
        func finish() throws {
            try recovered.finish(in: folder, title: "Brief", durationMs: ms, store: store)
        }
        try store.db.run("CREATE TRIGGER fail_trash BEFORE INSERT ON pending_ops BEGIN SELECT RAISE(ABORT, 'test'); END")
        #expect(throws: DatabaseError.self) { try finish() }
        #expect(store.meeting(p.id) == nil && store.localRecordings().isEmpty)
        #expect(try Data(contentsOf: audio) == bytes && FileManager.default.fileExists(atPath: journal.path))
        try store.db.run("DROP TRIGGER fail_trash")
        try finish()
        #expect(store.hasTrashedMeetings && store.meetings().isEmpty)
        #expect(store.meetings(trashed: true).map(\.trashedAt) == [t0])
        #expect(store.notes(p.id)?.mine == "First thought")
        #expect(store.segments(p.id).map(\.text) == ["Hi"])
        #expect(store.meeting(p.id)?.endedAt == t0.addingTimeInterval(Double(ms == 0 ? 50 : ms) / 1000))
        #expect(store.staysOnPhone(p.id) == (ms == 0))
        #expect(FileManager.default.fileExists(atPath: audio.path) == (ms > 0))
        #expect(!FileManager.default.fileExists(atPath: journal.path))
        try store.enqueue(PendingOp(Op(kind: .restore, meetingId: p.id)))
        try finish()
        #expect(store.meetings().map(\.id) == [p.id])
        #expect(!store.hasTrashedMeetings)
        #expect(store.pendingOps().map(\.op.kind) == [.trash, .restore])
    }

    @Test func withoutAKnownLengthTheLastLineSetsTheEnd() {
        var p = RecordingInProgress(id: "r", startedAt: t0, audioFile: "r.m4a")
        p.lines = [.init(startMs: 0, endMs: 42_000, text: "x")]
        let rec = p.recording(in: URL(fileURLWithPath: "/tmp"), title: "t", durationMs: nil)
        #expect(rec.endedAt == t0.addingTimeInterval(42))
    }
}

@Suite struct PhoneDraftStoreTests {
    private func recording(summary: String?) -> LocalRecording {
        LocalRecording(id: "p1", title: "Meeting at 3:40 PM", startedAt: t0, endedAt: t0.addingTimeInterval(60), attendees: [],
                       audioURL: URL(fileURLWithPath: "/tmp/p1.m4a"), myNotes: "budget", transcript: [.init(startMs: 0, endMs: 900, text: "Hello.")],
                       summary: summary)
    }

    /// Uploaded within seconds on the same Wi-Fi, the computer's copy (still transcribing) lands before the phone's
    /// draft notes are written: they still show until the computer writes its own.
    @Test func draftNotesWrittenAfterTheComputerTookTheMeetingStillShow() throws {
        let store = try Store(url: tempStoreURL())
        try store.saveLocalRecording(recording(summary: nil))
        try store.apply(try changes("""
        [{"entity":"meeting","id":"p1","record":{"id":"p1","title":"Meeting at 3:40 PM","startedAt":1000,"endedAt":2000,"attendees":[]}},
         {"entity":"notes","id":"p1","record":{"meetingId":"p1","mine":"budget","summary":null}}]
        """), cursor: 1)
        try store.saveLocalRecording(recording(summary: "## Budget\n- Agreed"))
        #expect(store.notes("p1")?.summary == "## Budget\n- Agreed")
        #expect(store.notes("p1")?.summarySource == .phoneDraft)
        #expect(store.notes("p1")?.mine == "budget")

        // the computer's own notes replace the draft, and a late phone draft never comes back over them
        try store.apply(try changes("""
        [{"entity":"notes","id":"p1","record":{"meetingId":"p1","mine":"budget","summary":"## From the computer"}}]
        """), cursor: 2)
        try store.saveLocalRecording(recording(summary: "## Late draft"))
        #expect(store.notes("p1")?.summary == "## From the computer")
        #expect(store.notes("p1")?.summarySource == .desktop)
    }
}

@Suite struct RoomTranscriptTests {
    private func words(_ bubble: RoomBubble) -> String {
        [bubble.text, bubble.liveText].filter { !$0.isEmpty }.joined(separator: " ")
    }

    @Test func everySnapshotKeepsTheLiveBubbleThroughCorrectionsAndFinalization() throws {
        var transcript = LiveTranscript()
        transcript.update("The first topic is ready.", startMs: 0, endMs: 1000, isFinal: true)
        for (partial, final) in [("Next we", false), ("Next we can review", false), ("Next we could review it.", true)] {
            transcript.update(partial, startMs: 3000, endMs: 5000, isFinal: final)
            let bubbles = transcript.bubbles()
            #expect(bubbles.map(\.id) == [0, 1])
            #expect(bubbles.map(words) == ["The first topic is ready.", partial])
            #expect(bubbles.allSatisfy { !words($0).isEmpty })
            #expect(bubbles.last?.startMs == 3000)
        }
        #expect(try #require(transcript.bubbles().last).liveText.isEmpty)
    }

    @Test func continuousSpeechSplitsWithoutRemovingEarlierBubbles() {
        var transcript = LiveTranscript()
        var expected = [String]()
        for i in 0..<200 {
            let phrase = "We can review the next part of the plan."
            let before = transcript.bubbles()
            transcript.update(phrase, startMs: i * 1000, endMs: i * 1000 + 900, isFinal: false)
            let partial = transcript.bubbles()
            #expect(Array(partial.map(\.id).prefix(before.count)) == before.map(\.id))
            #expect(Array(partial.dropLast().map(words).prefix(max(0, before.count - 1))) == before.dropLast().map(words))
            transcript.update(phrase, startMs: i * 1000, endMs: i * 1000 + 900, isFinal: true)
            let final = transcript.bubbles()
            #expect(final.map(\.id) == partial.map(\.id))
            #expect(final.map(words) == partial.map(words))
            #expect(final.allSatisfy { !words($0).isEmpty && words($0).count <= RoomBubble.maxCharacters })
            expected.append(phrase)
            #expect(final.map(words).joined(separator: " ") == expected.joined(separator: " "))
        }
        #expect(transcript.bubbles().count > 20)
    }

    @Test func oneLongPartialAndFinalHaveTheSameBoundaries() {
        var transcript = LiveTranscript()
        let sentence = "We can review this part of the plan."
        let text = Array(repeating: sentence, count: 100).joined(separator: " ")
        transcript.update(text, startMs: 0, endMs: 60_000, isFinal: false)
        let partial = transcript.bubbles()
        transcript.update(text, startMs: 0, endMs: 60_000, isFinal: true)
        let final = transcript.bubbles()
        #expect(partial.map(\.id) == final.map(\.id))
        #expect(partial.map(words) == final.map(words))
        #expect(final.map(words).joined(separator: " ") == text)
        #expect(final.allSatisfy { words($0).count <= RoomBubble.maxCharacters })
        #expect(final == RoomBubble.group(transcript.settled))
        // Greedy whole-word boundaries do not depend on how the recognizer batches its results.
        var phrases = LiveTranscript()
        for i in 0..<100 { phrases.update(sentence, startMs: i * 600, endMs: (i + 1) * 600, isFinal: true) }
        #expect(phrases.bubbles().map(words) == final.map(words))
    }

    @Test func aGrowingPartialKeepsCompletedParagraphsAndSplitsAtASentence() {
        var transcript = LiveTranscript()
        let sentence = "We can review this part of the plan."
        var text = ""
        for i in 0..<100 {
            let before = transcript.bubbles()
            text += text.isEmpty ? sentence : " " + sentence
            transcript.update(text, startMs: 0, endMs: (i + 1) * 1000, isFinal: false)
            let after = transcript.bubbles()
            #expect(Array(after.map(\.id).prefix(before.count)) == before.map(\.id))
            #expect(Array(after.map(words).prefix(max(0, before.count - 1))) == before.dropLast().map(words))
            #expect(after.allSatisfy { !words($0).isEmpty && words($0).count <= RoomBubble.maxCharacters })
        }
        #expect(transcript.bubbles().first?.liveText == Array(repeating: sentence, count: 8).joined(separator: " "))
    }

    @Test(arguments: ["你好世界", "กขคง", "👩🏽‍💻", "a"])
    func textWithoutSpacesHasABoundAndKeepsWholeCharacters(_ unit: String) {
        let text = String(repeating: unit, count: 400)
        var transcript = LiveTranscript()
        transcript.update(text, startMs: 0, endMs: 60_000, isFinal: false)
        let partial = transcript.bubbles()
        #expect(partial.count > 1)
        #expect(partial.allSatisfy { !words($0).isEmpty && words($0).count <= RoomBubble.maxCharacters })
        #expect(partial.map(words).joined() == text)
        transcript.update(text, startMs: 0, endMs: 60_000, isFinal: true)
        #expect(transcript.bubbles().map(words) == partial.map(words))
        #expect(transcript.bubbles().map(\.id) == partial.map(\.id))
    }

    @Test func pauseAndLanguageRestartKeepTheDisplayedWordsAndIds() {
        var transcript = LiveTranscript()
        transcript.update("One more point", startMs: 0, endMs: 900, isFinal: false)
        let live = transcript.bubbles()
        #expect(transcript.bubbles(live: false).map(words) == live.map(words))
        transcript.restart(at: 1000)
        #expect(transcript.bubbles().map(\.id) == live.map(\.id))
        #expect(transcript.bubbles().map(words) == live.map(words))
        transcript.update("and the next point", startMs: 2000, endMs: 2900, isFinal: false)
        #expect(transcript.bubbles().map(\.id) == [0, 1])
        #expect(transcript.bubbles().first?.text == "One more point")
    }

    @Test func bubblesAndTimeLabelsUseDifferentPausesFromThePreviousEnd() {
        let bubbles = RoomBubble.group([
            .init(startMs: 2000, endMs: 6000, text: "One."),
            .init(startMs: 7499, endMs: 10_000, text: "Two."),
            .init(startMs: 11_500, endMs: 13_000, text: "Three."),
            .init(startMs: 42_999, endMs: 44_000, text: "Four."),
            .init(startMs: 57_000, endMs: 60_000, text: "  "),
            .init(startMs: 74_000, endMs: 78_000, text: "Five."),
        ])
        #expect(bubbles.map(\.text) == ["One. Two.", "Three.", "Four.", "Five."])
        #expect(bubbles.map(\.startMs) == [2000, 11_500, 42_999, 74_000])
        #expect(bubbles.map(\.showsTime) == [true, false, false, true])
    }

    @Test func partialSettlesInTheSameBubbleAndSurvivesSaving() {
        var transcript = LiveTranscript()
        transcript.update("Hello.", startMs: 0, endMs: 2000, isFinal: true)
        transcript.update("¿Qué tal?", startMs: 2800, endMs: 4900, isFinal: false)
        var live = RoomBubble.group(transcript.lines)
        RoomBubble.append(transcript.pendingLine!, live: true, to: &live)
        let saved = RoomBubble.group(transcript.settled)
        #expect(live.map(\.id) == saved.map(\.id))
        #expect(live.first?.text == "Hello.")
        #expect(live.first?.liveText == "¿Qué tal?")
        #expect(saved.first?.text == "Hello. ¿Qué tal?")
        #expect(saved.first?.liveText == "")
        transcript.update("¿Qué tal?", startMs: 2800, endMs: 4900, isFinal: true)
        #expect(transcript.pendingLine == nil)
        #expect(RoomBubble.group(transcript.lines) == saved)
    }

    @Test func aNewBubbleKeepsItsStartWhenTheRecognizerFinalizesMidSentence() {
        var transcript = LiveTranscript()
        transcript.update("We were thinking", startMs: 0, endMs: 1000, isFinal: true)
        transcript.update("maybe Thursday", startMs: 2500, endMs: 4000, isFinal: false)
        let interrupted = RoomBubble.group(transcript.settled)
        transcript.update("maybe Thursday", startMs: 2500, endMs: 4000, isFinal: true)
        #expect(interrupted.map(\.startMs) == [0, 2500])
        #expect(RoomBubble.group(transcript.lines) == interrupted)
    }

    @Test func correctionsAndCarriedWordsKeepTheirArrival() {
        var live = LiveWordArrivals()
        live.update("We can", at: at(1))
        live.update("We could ship", at: at(2))
        #expect(live.words.map(\.arrived) == [at(1), at(1), at(2)])
        live.update("could ship Thursday.", at: at(3))
        #expect(live.words.map(\.arrived) == [at(1), at(2), at(3)])
    }

    @Test(arguments: ["你好，世界！", "«أهلاً بالعالم»", "👍🏽", "", "  It’s  ready."])
    func wordBoundariesPreserveTheRecognizersText(_ text: String) {
        var live = LiveWordArrivals()
        live.update(text, at: at(1))
        #expect(live.words.map(\.text).joined() == text)
    }
}
