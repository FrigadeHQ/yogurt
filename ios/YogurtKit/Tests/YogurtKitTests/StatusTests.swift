import Foundation
import Testing
@testable import YogurtKit

@Suite struct StatusTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func labelsReadPlainly() {
        #expect(ConnectionStatus.notPaired.label(now: now) == "On this iPhone only")
        #expect(ConnectionStatus.searching.label(now: now) == "Looking for your computer…")
        #expect(ConnectionStatus.connecting("MacBook").label(now: now) == "Connecting to MacBook…")
        #expect(ConnectionStatus.connected("MacBook", syncing: nil).label(now: now) == "Connected to MacBook · Synced just now")
        #expect(ConnectionStatus.connected("MacBook", syncing: 0).label(now: now) == "Syncing…")
        #expect(ConnectionStatus.error("Pair again.").label(now: now) == "Pair again.")
    }

    @Test func statusPartsKeepNamesAndErrorsIntact() {
        let name = "Office · Upstairs"
        let status = ConnectionStatus.connected(name, syncing: nil)
        #expect(status.labelParts(now: now) == ["Connected to Office · Upstairs", "Synced just now"])
        #expect(ConnectionStatus.connecting(name).labelParts(now: now) == ["Connecting to Office · Upstairs…"])
        #expect(ConnectionStatus.error("Check · retry").labelParts(now: now) == ["Check · retry"])
        #expect(ConnectionStatus.offline(name, lastSync: nil).labelParts(now: now) == ["Not on the same Wi-Fi", "not synced yet"])
        #expect(ConnectionStatus.connectedParts("Conectado a %@ · Al día", name: name) == ["Conectado a Office · Upstairs", "Al día"])
        #expect(ConnectionStatus.connectedParts("%@ al día", name: name) == ["Office · Upstairs al día"])
    }

    @Test func syncingNeverShowsANumberItCannotStandBehind() {
        // the count is the batch in hand, not what remains: it went up and down during one sync
        for n in [1, 2, 12, 25] {
            #expect(ConnectionStatus.connected("MacBook", syncing: n).label(now: now) == "Syncing…")
        }
    }

    @Test func shortLabelsForANarrowScreenKeepWhatMatters() {
        #expect(ConnectionStatus.notPaired.shortLabel(now: now) == "On this iPhone only")
        #expect(ConnectionStatus.searching.shortLabel(now: now) == "Looking…")
        #expect(ConnectionStatus.connecting("A long computer name").shortLabel(now: now) == "Connecting…")
        #expect(ConnectionStatus.connected("A long computer name", syncing: nil).shortLabel(now: now) == "Synced just now")
        #expect(ConnectionStatus.connected("MacBook", syncing: 12).shortLabel(now: now) == "Syncing…")
        #expect(ConnectionStatus.offline("MacBook", lastSync: now.addingTimeInterval(-7200)).shortLabel(now: now) == "Offline · synced 2 h ago")
        #expect(ConnectionStatus.offline("MacBook", lastSync: nil).shortLabel(now: now) == "Offline · not synced yet")
        #expect(ConnectionStatus.error("Pair again.").shortLabel(now: now) == "Pair again.")
    }

    @Test func onlyAPairedPhoneShowsAConnectionOnHome() {
        // on its own the phone says nothing about a computer outside Settings
        #expect(!ConnectionStatus.notPaired.isPaired)
        #expect(!ConnectionStatus.notPaired.showsPill)
        let paired: [ConnectionStatus] = [.searching, .connecting("MacBook"), .connected("MacBook", syncing: nil),
                                          .connected("MacBook", syncing: 3), .offline("MacBook", lastSync: nil), .error("Pair again.")]
        for s in paired {
            #expect(s.isPaired)
            #expect(s.showsPill)
        }
    }

    @Test func anEmptyListWaitsWhileMeetingsAreStillComing() {
        // the first sync after pairing: nothing here yet, from connecting until the last batch is in
        #expect(ConnectionStatus.connecting("MacBook").meetingsStillComing(holdsMeetings: false))
        #expect(ConnectionStatus.connected("MacBook", syncing: 0).meetingsStillComing(holdsMeetings: false))
        #expect(ConnectionStatus.connected("MacBook", syncing: 25).meetingsStillComing(holdsMeetings: false))
        // some meetings are here and more are coming in batches: a folder with none yet may still get its own
        #expect(ConnectionStatus.connected("MacBook", syncing: 25).meetingsStillComing(holdsMeetings: true))
        #expect(ConnectionStatus.connected("MacBook", syncing: 1).meetingsStillComing(holdsMeetings: true))
    }

    @Test func anEmptyListSaysSoOnceSyncHasFinished() {
        for holds in [false, true] {
            #expect(!ConnectionStatus.connected("MacBook", syncing: nil).meetingsStillComing(holdsMeetings: holds))
            #expect(!ConnectionStatus.notPaired.meetingsStillComing(holdsMeetings: holds))
            // not reachable, or a problem: nothing is coming, and the status line says why
            #expect(!ConnectionStatus.offline("MacBook", lastSync: nil).meetingsStillComing(holdsMeetings: holds))
            #expect(!ConnectionStatus.offline("MacBook", lastSync: now).meetingsStillComing(holdsMeetings: holds))
            #expect(!ConnectionStatus.searching.meetingsStillComing(holdsMeetings: holds))
            #expect(!ConnectionStatus.error("Pair again.").meetingsStillComing(holdsMeetings: holds))
        }
    }

    @Test func theBriefCheckOnOpeningDoesNotHideAnEmptyFolder() {
        // meetings are already here: connecting and "Syncing…" pass in a moment and bring nothing in batches
        #expect(!ConnectionStatus.connecting("MacBook").meetingsStillComing(holdsMeetings: true))
        #expect(!ConnectionStatus.connected("MacBook", syncing: 0).meetingsStillComing(holdsMeetings: true))
    }

    @Test func offlineSaysWhenItLastSynced() {
        func offline(_ ago: TimeInterval?) -> String {
            ConnectionStatus.offline("MacBook", lastSync: ago.map { now.addingTimeInterval(-$0) }).label(now: now)
        }
        #expect(offline(2 * 3600) == "Not on the same Wi-Fi · last synced 2 h ago")
        #expect(offline(20) == "Not on the same Wi-Fi · last synced just now")
        #expect(offline(5 * 60) == "Not on the same Wi-Fi · last synced 5 min ago")
        #expect(offline(30 * 3600) == "Not on the same Wi-Fi · last synced yesterday")
        #expect(offline(3 * 86400) == "Not on the same Wi-Fi · last synced 3 days ago")
        #expect(offline(nil) == "Not on the same Wi-Fi · not synced yet")
    }

    @Test func relativeTimeRoundsDownAndNeverGoesNegative() {
        #expect(relativeTime(now.addingTimeInterval(-59), now: now) == "just now")
        #expect(relativeTime(now.addingTimeInterval(-60), now: now) == "1 min ago")
        #expect(relativeTime(now.addingTimeInterval(-(3600 - 1)), now: now) == "59 min ago")
        #expect(relativeTime(now.addingTimeInterval(-3600), now: now) == "1 h ago")
        #expect(relativeTime(now.addingTimeInterval(-(48 * 3600 - 1)), now: now) == "yesterday")
        // a clock that moved back still reads as now
        #expect(relativeTime(now.addingTimeInterval(300), now: now) == "just now")
    }

    @Test func computerNameIsKnownOnceThereIsOne() {
        #expect(ConnectionStatus.notPaired.computerName == nil)
        #expect(ConnectionStatus.searching.computerName == nil)
        #expect(ConnectionStatus.connecting("Mac mini").computerName == "Mac mini")
        #expect(ConnectionStatus.connected("Mac mini", syncing: 3).computerName == "Mac mini")
        #expect(ConnectionStatus.offline("Mac mini", lastSync: nil).computerName == "Mac mini")
        #expect(ConnectionStatus.error("x").computerName == nil)
    }

    @Test func askOpenedFromAListCoversEveryMeeting() {
        // from Home or Search, whatever folder is showing behind the sheet: nothing narrows the question unseen
        #expect(AskChoice.current(picked: nil, meetingId: nil, folderIds: ["customers", "team"]) == .all)
        #expect(AskChoice.current(picked: nil, meetingId: nil, folderIds: []) == .all)
        #expect(AskChoice.all.scope == nil)
    }

    @Test func askOpenedFromANoteStartsOnThatMeeting() {
        #expect(AskChoice.current(picked: nil, meetingId: "m1", folderIds: ["customers"]) == .meeting("m1"))
        #expect(AskChoice.meeting("m1").scope == AskScope(meetingIds: ["m1"]))
    }

    @Test func aTappedChipSetsWhatAskCovers() {
        #expect(AskChoice.current(picked: .folder("customers"), meetingId: nil, folderIds: ["customers"]) == .folder("customers"))
        #expect(AskChoice.folder("customers").scope == AskScope(folderId: "customers"))
        // from a note, All meetings can be picked instead of the meeting
        #expect(AskChoice.current(picked: .all, meetingId: "m1", folderIds: []) == .all)
        #expect(AskChoice.current(picked: .meeting("m1"), meetingId: "m1", folderIds: []) == .meeting("m1"))
    }

    @Test func aFolderThatIsGoneFallsBackToEveryMeeting() {
        #expect(AskChoice.current(picked: .folder("gone"), meetingId: nil, folderIds: ["customers"]) == .all)
        #expect(AskChoice.current(picked: .folder("gone"), meetingId: "m1", folderIds: []) == .all)
    }

    /// a settings store of its own, emptied before and after
    private func scratchDefaults(_ body: (UserDefaults) -> Void) {
        let name = "ask-place-tests-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        body(defaults)
        defaults.removePersistentDomain(forName: name)
    }

    @Test func askStartsOnTheComputerUntilThePersonPicks() {
        scratchDefaults { defaults in
            #expect(AskPlace.saved(in: defaults) == .computer)
        }
    }

    @Test func thePickedPlaceToAskIsRemembered() {
        scratchDefaults { defaults in
            AskPlace.phone.save(in: defaults)
            #expect(AskPlace.saved(in: defaults) == .phone)
            AskPlace.computer.save(in: defaults)
            #expect(AskPlace.saved(in: defaults) == .computer)
        }
    }

    @Test func aStoredPlaceThatIsNotOneReadsAsTheComputer() {
        scratchDefaults { defaults in
            defaults.set("tablet", forKey: AskPlace.defaultsKey)
            #expect(AskPlace.saved(in: defaults) == .computer)
        }
    }

    @Test func onlyThePhoneCanAnswerAboutAnUnsentRecording() throws {
        let store = try Store(url: tempStoreURL())
        let recording = LocalRecording(id: "local", title: "Planning", startedAt: now, endedAt: nil, attendees: [],
                                       audioURL: URL.temporaryDirectory.appending(path: "audio.m4a"),
                                       myNotes: "", transcript: [], summary: nil)
        try store.saveLocalRecording(recording)
        let scope = AskScope(meetingIds: [recording.id])
        func route(phoneAvailable: Bool) -> AskPlace? {
            AskPlace.used(picked: .computer, computerConnected: true, phoneCanAnswer: phoneAvailable,
                          phoneOnly: scope.requiresPhone(in: store))
        }
        #expect(route(phoneAvailable: true) == .phone)
        #expect(route(phoneAvailable: false) == nil)
        #expect(!AskScope(folderId: "f").requiresPhone(in: store))
        try store.markUploaded(recording.id)
        #expect(route(phoneAvailable: false) == .computer)
    }

    @Test func askUsesThePickWhenItCanAnswer() {
        #expect(AskPlace.used(picked: .computer, computerConnected: true, phoneCanAnswer: true) == .computer)
        #expect(AskPlace.used(picked: .phone, computerConnected: true, phoneCanAnswer: true) == .phone)
        #expect(AskPlace.used(picked: .phone, computerConnected: false, phoneCanAnswer: true) == .phone)
    }

    @Test func askUsesTheOtherPlaceWhenThePickCannotAnswer() {
        // the computer is not connected: this iPhone answers
        #expect(AskPlace.used(picked: .computer, computerConnected: false, phoneCanAnswer: true) == .phone)
        // this iPhone has no model: the computer answers while it is connected
        #expect(AskPlace.used(picked: .phone, computerConnected: true, phoneCanAnswer: false) == .computer)
        #expect(AskPlace.used(picked: .computer, computerConnected: true, phoneCanAnswer: false) == .computer)
    }

    @Test func askHasNowhereToGoWhenNeitherCanAnswer() {
        #expect(AskPlace.used(picked: .computer, computerConnected: false, phoneCanAnswer: false) == nil)
        #expect(AskPlace.used(picked: .phone, computerConnected: false, phoneCanAnswer: false) == nil)
    }

    @Test func anAnswerSaysWhenThisIPhoneSteppedInForTheComputer() {
        #expect(AskPlace.phoneSteppedIn(computerFailed: true, answeredBy: .phone))
        // the computer answered on a second try: nothing to say
        #expect(!AskPlace.phoneSteppedIn(computerFailed: true, answeredBy: .computer))
        // this iPhone was the one asked, or the question is from before this was kept
        #expect(!AskPlace.phoneSteppedIn(computerFailed: false, answeredBy: .phone))
        #expect(!AskPlace.phoneSteppedIn(computerFailed: nil, answeredBy: .phone))
        #expect(!AskPlace.phoneSteppedIn(computerFailed: nil, answeredBy: .computer))
    }

    @Test func remoteAnswerDecodesTheAskReply() throws {
        let json = #"{"answer":"Bananas.","sources":[{"meetingId":"m1","title":"Fruit","atMs":1200,"text":"we chose bananas"},{"meetingId":"m2","title":"Plan","text":"more"}]}"#
        let a = try JSONDecoder().decode(RemoteAnswer.self, from: Data(json.utf8))
        #expect(a.answer == "Bananas.")
        #expect(a.sources.map(\.meetingId) == ["m1", "m2"])
        #expect(a.sources[0].atMs == 1200)
        #expect(a.sources[1].atMs == nil)
    }
}
