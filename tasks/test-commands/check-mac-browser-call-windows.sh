#!/bin/bash
# Exercise the actual Swift window selector with synthetic Accessibility windows.
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
from pathlib import Path
import subprocess

source = Path('app/native/yogurt-mac/main.swift').read_text()
start = source.index('func isMeetTitle(')
end = source.index('/// The app a process on the mic belongs to:', start)
fixture = r'''
import AppKit
import Foundation
import CoreFoundation
class AXUIElement: NSObject {
  let title: String
  let controls: Bool
  var windows: [AXUIElement] = []
  var focused: AXUIElement? = nil
  init(_ title: String, controls: Bool = false) { self.title = title; self.controls = controls }
}
let kAXWindowsAttribute = "windows", kAXChildrenAttribute = "children", kAXRoleAttribute = "role"
let kAXTitleAttribute = "title", kAXIdentifierAttribute = "id", kAXFocusedWindowAttribute = "focused"
let kCFBooleanTrue = true
func AXUIElementSetAttributeValue(_ w: AXUIElement, _ key: CFString, _ value: Bool) {}
func CFGetTypeID(_ w: AnyObject) -> Int { w is AXUIElement ? 1 : 0 }
func AXUIElementGetTypeID() -> Int { 1 }
func CFEqual(_ a: AXUIElement, _ b: AnyObject) -> Bool { a === b }
func axAttr(_ e: AXUIElement, _ key: String) -> AnyObject? {
  switch key {
  case "windows": return e.windows as NSArray
  case "title": return e.title as NSString
  case "focused": return e.focused
  default: return nil
  }
}
func axText(_ value: AnyObject?) -> String? { value as? String }
func hasCallControl(_ w: AXUIElement) -> Bool { w.controls }
let chromium: Set<String> = ["com.google.Chrome"]
var frontTab: String? = nil
func browserTitle(_ id: String) -> String? { frontTab }
'''
cases = r'''
let app = AXUIElement("Chrome")
let chrome = "com.google.Chrome"
let teams = AXUIElement("Project sync | Microsoft Teams", controls: true)
let chat = AXUIElement("Chat | Microsoft Teams")
let meet = AXUIElement("Meet - abc-defg-hij")
func check(_ name: String, _ condition: Bool) {
  if !condition { FileHandle.standardError.write(Data("FAIL: \(name)\n".utf8)); exit(1) }
  print("PASS: \(name)")
}
app.windows = [chat, teams]
check("Teams call selected, Teams chat ignored", callWindows(app, chrome).wins == [teams])
app.windows = [chat, meet]
check("Teams chat does not mask Meet", callWindows(app, chrome).wins == [meet])
app.windows = [meet, teams]; app.focused = teams
check("A focused Teams call is not sent with Meet windows", callWindows(app, chrome).wins == [teams])
app.focused = meet
check("A focused Meet call is not sent with Teams windows", callWindows(app, chrome).wins == [meet])
let focused = AXUIElement("Chrome", controls: true)
app.windows = [focused]; app.focused = focused; frontTab = teams.title
let fallback = callWindows(app, chrome)
check("Teams active tab selects the focused window and forwards its title", fallback.wins == [focused] && fallback.tab == teams.title)
app.focused = chat
check("Teams active tab without call controls is rejected", callWindows(app, chrome).wins.isEmpty)
frontTab = meet.title
check("Meet active tab fallback is unchanged", callWindows(app, chrome).wins == [chat])
app.windows = [chat, teams]
check("Desktop Teams still requires call controls", callWindows(app, "com.microsoft.teams2").wins == [teams])
let meetAppCall = AXUIElement("", controls: true)
let launcher = AXUIElement("Google Meet")
app.windows = [launcher, meetAppCall]
check("Installed Meet selects its untitled call, not its launcher", callWindows(app, chrome, installedMeet: true).wins == [meetAppCall])
app.windows = [launcher]
check("Installed Meet launcher is not a call", callWindows(app, chrome, installedMeet: true).wins.isEmpty)
'''
subprocess.run(['swift', '-'], input=fixture + source[start:end] + cases, text=True, check=True)
PY
