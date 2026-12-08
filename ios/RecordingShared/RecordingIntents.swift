import ActivityKit
import AppIntents

struct RecordingAttributes: ActivityAttributes {
    typealias ContentState = RecordingActivityState
    let recordingID: String
}

@MainActor
private func performRecording(_ command: RecordingCommand, recordingID: String = "") async throws {
    #if RECORDING_APP
    try await RecordingCommands.perform(command, recordingID: recordingID)
    #else
    throw RecordingIntentError.openApp
    #endif
}

struct StopRecordingIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Stop recording"
    static let isDiscoverable = false
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed
    @Parameter(title: "Recording", default: "") var recordingID: String

    init() { recordingID = "" }
    init(recordingID: String) { self.recordingID = recordingID }

    func perform() async throws -> some IntentResult {
        try await performRecording(.stop, recordingID: recordingID)
        return .result()
    }
}

struct PauseRecordingIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Pause or resume recording"
    static let isDiscoverable = false
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed
    @Parameter(title: "Recording", default: "") var recordingID: String

    init() { recordingID = "" }
    init(recordingID: String) { self.recordingID = recordingID }

    func perform() async throws -> some IntentResult {
        try await performRecording(.togglePause, recordingID: recordingID)
        return .result()
    }
}
