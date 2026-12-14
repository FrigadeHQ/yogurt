import Foundation
import Testing
@testable import YogurtKit

@Test func watchImportCommitsOneRecordingAndRemembersItAfterDeletion() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let database = folder.appending(path: "test.sqlite")
    let store = try Store(url: database)
    let id = UUID().uuidString.lowercased()
    let rec = LocalRecording(id: id, title: "Watch recording", startedAt: Date(timeIntervalSince1970: 10),
        endedAt: Date(timeIntervalSince1970: 20), attendees: [], audioURL: folder.appending(path: "audio.m4a"),
        myNotes: "", transcript: [], summary: nil)
    try store.importWatchRecording(rec, fingerprint: "20:verified-hash")
    try store.importWatchRecording(rec, fingerprint: "20:verified-hash")
    #expect(store.localRecordings().count == 1)
    #expect(store.localRecordings().first?.source == .watch)
    #expect(try store.localRecording(id)?.source == .watch)
    #expect(try store.db.query("SELECT json_extract(data, '$.source') FROM local_recordings WHERE id = ?", [.text(id)]).first?.first?.string == "watch")
    #expect(store.awaitsFirstUpload(id))
    // Simulate a crash after the store transaction but before the external receipt journal.
    let reopened = try Store(url: database)
    try reopened.importWatchRecording(rec, fingerprint: "20:verified-hash")
    #expect(reopened.localRecordings().count == 1)
    // A recording from before source was stored is identified by its receipt.
    try reopened.db.run("UPDATE local_recordings SET data = json_remove(data, '$.source') WHERE id = ?", [.text(id)])
    #expect(reopened.localRecordings().first?.source == .watch)
    #expect(try reopened.localRecording(id)?.source == .watch)
    try reopened.markUploaded(id)
    #expect(try reopened.localRecording(id)?.source == .watch)
    try reopened.db.run("DELETE FROM local_recordings WHERE id = ?", [.text(id)])
    try reopened.db.run("DELETE FROM meetings WHERE id = ?", [.text(id)])
    try reopened.importWatchRecording(rec, fingerprint: "20:verified-hash")
    #expect(reopened.localRecordings().isEmpty)
    #expect(reopened.meeting(id) == nil)
    #expect(throws: DatabaseError.self) { try reopened.importWatchRecording(rec, fingerprint: "changed") }
}

@Test func watchRecordingGetsItsPhoneTranscriptOnce() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let store = try Store(url: folder.appending(path: "test.sqlite"))
    func watch(_ id: String, at start: Double) throws {
        let rec = LocalRecording(id: id, title: "Watch recording", startedAt: Date(timeIntervalSince1970: start),
            endedAt: Date(timeIntervalSince1970: start + 10), attendees: [], audioURL: folder.appending(path: "\(id).m4a"),
            myNotes: "", transcript: [], summary: nil)
        try store.importWatchRecording(rec, fingerprint: "20:\(id)")
    }
    try watch("later", at: 50)
    try watch("earlier", at: 10)
    try watch("sent", at: 30)
    try store.markUploaded("sent")
    // one made on the phone has its language from the start, even when nothing was said
    try store.saveLocalRecording(LocalRecording(id: "phone", title: "Phone recording", startedAt: Date(timeIntervalSince1970: 20),
        endedAt: Date(timeIntervalSince1970: 25), attendees: [], audioURL: folder.appending(path: "phone.m4a"),
        myNotes: "", transcript: [], summary: nil, language: "en-US"))

    // oldest first; not one made on the phone, nor one the computer already has
    #expect(store.localRecordings().filter(\.needsPhoneTranscript).map(\.id) == ["earlier", "later"])

    let lines = [LocalRecording.Line(startMs: 0, endMs: 900, text: "The oven goes in on Tuesday.")]
    #expect(try store.saveWatchTranscript("earlier", lines: lines, language: "en-GB"))
    let saved = try #require(try store.localRecording("earlier"))
    #expect(saved.transcript == lines)
    #expect(saved.language == "en-GB")
    #expect(saved.source == .watch)
    #expect(store.segments("earlier").map(\.text) == ["The oven goes in on Tuesday."])
    #expect(store.notes("earlier")?.summarySource == .phoneDraft)

    // a second pass never replaces it, also after the app was killed and opened again
    let again = [LocalRecording.Line(startMs: 0, endMs: 500, text: "Something else.")]
    #expect(try !store.saveWatchTranscript("earlier", lines: again, language: "de-DE"))
    #expect(try !Store(url: folder.appending(path: "test.sqlite")).saveWatchTranscript("earlier", lines: again, language: "de-DE"))
    #expect(try store.localRecording("earlier")?.transcript == lines)

    // nothing was said: still done, so it is not transcribed at every launch
    #expect(try store.saveWatchTranscript("later", lines: [], language: "en-GB"))
    #expect(store.localRecordings().filter(\.needsPhoneTranscript).isEmpty)

    // the computer has it, or it isn't from the Watch: left alone
    #expect(try !store.saveWatchTranscript("sent", lines: again, language: "en-GB"))
    #expect(try !store.saveWatchTranscript("phone", lines: again, language: "en-GB"))
    #expect(try !store.saveWatchTranscript("missing", lines: again, language: "en-GB"))
    #expect(try store.localRecording("sent")?.transcript == [])
    #expect(try store.localRecording("phone")?.transcript == [])
}
