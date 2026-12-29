import Foundation
@preconcurrency import Speech
import YogurtKit

/// The spoken language picked in Settings, read where recording and notes need it.
enum Spoken {
    static var picked: String? { UserDefaults.standard.string(forKey: SpokenLanguage.defaultsKey) }

    /// The language to listen in now: the pick, else the iPhone's.
    static var current: Locale { SpokenLanguage.locale(picked: picked, phone: .current) }

    /// Every language this iPhone can transcribe on the device: SpeechAnalyzer's two modules (their models download
    /// when first used), and the older recogniser's on-device ones.
    static func supported() async -> [Locale] {
        var list: [Locale] = []
        if #available(iOS 26, *) {
            if SpeechTranscriber.isAvailable { list = await SpeechTranscriber.supportedLocales }
            list += await DictationTranscriber.supportedLocales
        }
        list += await Task.detached(priority: .utility) { olderOnDevice() }.value
        return list
    }

    /// Whether this iPhone can transcribe the language at all.
    static func transcribes(_ locale: Locale) async -> Bool {
        if #available(iOS 26, *), await OnDeviceSpeech.best(for: locale, live: true) != nil { return true }
        return await Task.detached(priority: .utility) { SFSpeechRecognizer(locale: locale)?.supportsOnDeviceRecognition == true }.value
    }

    private static func olderOnDevice() -> [Locale] {
        SFSpeechRecognizer.supportedLocales().filter { SFSpeechRecognizer(locale: $0)?.supportsOnDeviceRecognition == true }
    }
}

extension LocalRecording {
    /// What it was recorded in; one from before the setting was recorded in the iPhone's language.
    var spokenLocale: Locale { language.map(Locale.init(identifier:)) ?? .current }
}
