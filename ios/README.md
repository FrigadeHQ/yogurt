# Yogurt for iPhone

Yogurt on your iPhone works on its own: it records, writes the transcript and draft notes, searches and answers questions, all on the phone. If you also use Yogurt on your computer, the two connect over your Wi-Fi and stay in sync. Nothing goes through the internet.

There's no App Store version yet. You install it yourself from Xcode onto your own iPhone.

## What you need

- A Mac with **Xcode 26** or newer (free from the Mac App Store).
- An **iPhone on iOS 18** or newer, and its cable.
- An **Apple Account**. A free one works; apps installed with a free account stop opening after 7 days, and you run them again from Xcode to renew.
- For notes and Ask on the phone: **iOS 26 or newer** and an iPhone with **Apple Intelligence** turned on (Settings → Apple Intelligence & Siri). Without it, recording, transcripts and Search still work, and Ask works whenever your computer is nearby.

## iOS 18 compatibility

On iOS 18, recording uses the older on-device speech recognizer, with support depending on the phone and spoken language. Audio is still recorded when transcription is unavailable. Search, pairing and desktop sync remain available.

Draft notes and Ask on the phone require iOS 26 and Apple Intelligence; a paired computer can provide notes and answers on iOS 18. Recording shortcuts and the Record control retain background recording when permitted; when the app must open, iOS 18 uses the older foreground continuation prompt.

The Apple Watch app supports watchOS 10 and later. Saved Watch recordings receive on-phone transcripts on iOS 26; on iOS 18 their audio syncs to the computer for transcription.

## Install it on your iPhone

1. **Sign in to Xcode.** Open Xcode, then Xcode → Settings → Accounts, click **+** and add your Apple Account.
2. **Plug in your iPhone** and unlock it. Tap **Trust** if it asks.
3. **Turn on Developer Mode** on the iPhone: Settings → Privacy & Security → Developer Mode → on. The iPhone restarts; confirm when it asks. (The option shows up after the iPhone has been plugged into Xcode once.)
4. **Open the project:** double-click `ios/Yogurt.xcodeproj` in this repository.
5. **Pick your team:** click **Yogurt** at the top of the file list, then the **Yogurt** target, then **Signing & Capabilities**. Under Team, choose `2JNSQVN3N8` if it's yours, otherwise your own name (Personal Team). If Xcode says the bundle identifier is taken, change `so.yogurt.ios` to something of your own, like `so.yogurt.ios.yourname`.
6. **Pick your iPhone** in the device menu at the top of the window.
7. Click **Run** (the play button, or Cmd-R). The first build takes a few minutes.
8. The first time, the iPhone won't open the app until you trust yourself as a developer: Settings → General → VPN & Device Management → your Apple Account → **Trust**. Then tap Yogurt.

## Connect it to Yogurt on your computer (optional)

Pairing works with Yogurt on Mac, Windows and Linux. On Windows, allow Yogurt on private networks when Windows asks.

1. Open Yogurt on your computer.
2. In Yogurt on the computer, open **Settings → Permissions & connections** and click **Pair a phone** under **iPhone**. A 6-digit code shows.
3. On the iPhone, tap the computer button at the top of Home, or go to **Settings → Connect to your computer**.
4. Tap **Allow** when the iPhone asks to find devices on your network. Pick your computer if asked, then type the code.

Both need to be on the same Wi-Fi. Your meetings come over, and what you record on the iPhone goes to the computer, which writes the final notes.

If the iPhone stays on "Looking for your computer on this Wi-Fi…":

- **Mac:** System Settings → Privacy & Security → Local Network: turn on Yogurt (under `pnpm dev` it's listed as Electron, or as your terminal app).
- **Windows:** when Windows Firewall asks about Yogurt, allow it on private networks, and check that your Wi-Fi is set to Private.

## For developers

### YogurtKit tests

YogurtKit is the app's logic as a Swift package (storage, search, sync and its encryption, Ask, notes). Its tests run on the Mac, no iPhone needed:

```sh
cd ios/YogurtKit && swift test
```

### Building without signing

```sh
cd ios && xcodebuild -project Yogurt.xcodeproj -scheme Yogurt -sdk iphoneos CODE_SIGNING_ALLOWED=NO build
```

A simulator build made with code signing off cannot save the pairing key to the Keychain, so pairing fails on the phone after the computer accepts it; to pair in the simulator, build with ad-hoc signing instead (`CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=`).

After adding or removing files, regenerate the project: `xcodegen --spec ios/project.yml`.

### Screenshots without opening the Simulator

A headless simulator plus the app's DEBUG launch arguments shows any screen without clicking:

```sh
xcodebuild -project ios/Yogurt.xcodeproj -scheme Yogurt -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO -derivedDataPath /tmp/yogurt-sim build
UDID=$(xcrun simctl create yogurt-shots com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro com.apple.CoreSimulator.SimRuntime.iOS-26-4)
xcrun simctl boot $UDID && xcrun simctl bootstatus $UDID -b
xcrun simctl install $UDID /tmp/yogurt-sim/Build/Products/Debug-iphonesimulator/Yogurt.app
xcrun simctl ui $UDID appearance dark        # or light
xcrun simctl launch $UDID so.yogurt.ios -onboarded YES -sample YES -openAsk "What did we decide about pricing?"
sleep 5 && xcrun simctl io $UDID screenshot ask.png
xcrun simctl delete $UDID                    # when done (shut it down first)
```

Useful launch arguments (DEBUG builds only):

- `-onboarded YES|NO`, `-onboardingStep welcome|microphone|speech|computer|ready`, `-onboardingScrolled YES` (the
  step starts at the end of its words: at very large text, what is below the first screenful)
- `-sample YES`: sample meetings, acting as if connected to a computer. They stay on that install from one launch to
  the next; `-sample NO` puts them away again, for the screens before a computer is connected
- `-previewStatus offline|syncing|searching|error`
- `-previewComputer YES` (a computer showing a code and one that isn't: with `-openConnect YES` this goes straight to
  typing the code), `-previewComputers 2` (two showing a code: the list to pick from), `-pairDigits <digits>` (on
  the screen for typing the code: those digits typed and not sent, however many)
- `-openMeeting <id>` (with `-openAtMs <ms>`: the transcript at that moment), `-openTab summary|mine|transcript`
- `-openSearch <words>`, `-openAsk <question>` (empty: just the Ask screen), `-previewNoAppleIntelligence YES` (or `-previewAppleIntelligence YES`:
  Ask's screen as if this iPhone can answer, for captures on a simulator without the model)
- `-typeMyNotes <words>` with `-openTab mine`: adds the words to My notes as if typed (with `-previewStatus offline`,
  the line about changes waiting for the computer shows a second later)
- `-askPlace computer|phone` (where Ask sends questions), `-previewAskFails YES` (the sample computer doesn't answer)
- `-openSync YES` (the card Home's computer button opens)
- `-openSettings YES` (the Settings screen), `-openSettingsPage computer|language` (a page under Settings; with
  `computer`, `-confirmUnpair YES` shows the question before unpairing)
- `-openConnect YES`, `-openRecord YES -previewRecording YES`
- with `-openMeeting <id>`: `-renameMeeting YES` (the card for the meeting's title, keyboard up),
  `-confirmDeleteAudio YES` (the question before its audio is deleted)
- with `-openSearch <words>` and `-sample YES`: `-searchState sheet-date|sheet-in|sheet-sort` (those choices, in the
  card), `-searchState sheet-with|sheet-company|sheet-folder` (those lists, as sheets)
- `-phoneFolders NO`: the app without folders made and edited on the phone (they are on in every build; only a
  DEBUG build can turn them off), `-previewOldComputer YES` (with `-sample YES`: the sample computer runs a Yogurt
  that can't take folder edits, so changes stay on the phone until the sample computer is upgraded)
- `-rowFolders none|dot|inline`: what a meeting's row on Home says about its folders. `none` (every build, and what a
  DEBUG build does without the argument): nothing, the filters above the list are where folders are. `dot`: a quiet
  dot per folder (two at most, no names) in one column at the row's trailing edge; not at the accessibility text
  sizes. `inline`: each folder by name, after its dot, at the end of the quiet line. A list showing one folder never
  shows that folder in its rows
- `-openFolder <id>` or `-openFolderNamed <name>` (a folder's meetings), `-openFolders YES` (the card that lists the
  folders; with it `-newFolder YES`, or `-editFolder <id>` and `-confirmDeleteFolder YES`, or `-deleteFolder <id>`:
  the question a row's menu asks), `-openFolderPicker <meeting id>` (the card to pick a meeting's folders),
  `-homeNewFolder YES`, `-homeEditFolder <name>`, `-homeDeleteFolder <name>` (the cards Home's folder row opens: a
  new folder with the keyboard up, that folder being changed, the question before deleting it;
  `-homeEditFolder <name> -confirmDeleteFolder YES` is the same question asked from inside the folder's card),
  `-sampleFolders NO` (with `-sample YES` on an install that has no samples yet: the sample meetings without their
  folders), `-seedPhoneFolders YES` (two folders made on the phone and sent to the computer when it is in reach:
  Ideas with the newest meeting, and Later, empty), `-seedPhoneFolders <n>` (those and then others, one with a long
  name, until there are n folders in all; they stay on that install), `-chipsAtStop <n>` (Home's row of folders
  moved to its nth resting place, 0 being its start) and `-chipsAtEnd YES` (to its last), for captures of the row
  where nothing can drag it

### Launch, lock and unlock

`LaunchGradient.storyboard` and `LaunchCover` share the 48 pt white mark and `LaunchPurple`, which matches the Record button in light and dark. After Face ID succeeds and the lock window hides, the cover drips into the actual Record capsule over 640 ms. If the button is absent or covered by a sheet, the cover drains below the screen; if it disappears mid-flight, the reveal clears. Reduce Motion keeps the stationary 200 ms fade. The app keeps its current screen and the real Record control throughout.

Run `python3 ios/Tests/check-lock.py` to check the launch resources and the lock controller's lifecycle without opening the app or a simulator. Add `--disable-macro-sandbox` if the Swift macro host can't create a nested sandbox.

### Apple Watch compatibility

The Watch app supports watchOS 10.0 and later, including 10.6.2. Recording, pause/resume,
local recovery, and transfer to the paired iPhone use the same implementation on all supported versions.
The Record, Pause, and Resume double-tap shortcuts require watchOS 11 and compatible hardware;
on watchOS 10, use the on-screen buttons. The companion iPhone requires iOS 18 or later.

Build the Watch app without signing:

```sh
xcodebuild -project ios/Yogurt.xcodeproj -scheme YogurtWatch -destination 'generic/platform=watchOS' CODE_SIGNING_ALLOWED=NO build
```

Before release, test on a watchOS 10 device: microphone permission (allow/deny), recording
with the screen asleep, pause/resume/stop, interrupted recording recovery, and queued delivery
when the iPhone reconnects. Confirm receipt on iPhone and check animation performance and
battery use during a longer recording. A build with a watchOS 10 deployment target does not
replace these device checks.
