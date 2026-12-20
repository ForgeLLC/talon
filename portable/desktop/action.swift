import AppKit
import CoreGraphics

guard CommandLine.arguments.count == 2, AXIsProcessTrusted(),
      let app = NSWorkspace.shared.frontmostApplication,
      let point = CGEvent(source: nil)?.location else { exit(1) }
let action = CommandLine.arguments[1]
let data = FileHandle.standardInput.readDataToEndOfFile()
guard let text = String(data: data, encoding: .utf8), text.utf16.count <= 128 else { exit(1) }
func attribute(_ element: AXUIElement, _ name: CFString) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name, &result) == .success else { return nil }
    return result
}
let target = AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetMessagingTimeout(target, 0.3)
let field = action == "type" ? attribute(target, kAXFocusedUIElementAttribute as CFString) : nil
Thread.sleep(forTimeInterval: 0.18)
if action == "type" {
    guard let field = field, CFGetTypeID(field) == AXUIElementGetTypeID(),
          let current = attribute(target, kAXFocusedUIElementAttribute as CFString),
          CFEqual(field, current) else { exit(1) }
    let focused = field as! AXUIElement
    if attribute(focused, kAXSubroleAttribute as CFString) as? String == "AXSecureTextField" { exit(1) }
}
guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
      CGEvent(source: nil)?.location == point,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .leftMouseDown) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .mouseMoved) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .scrollWheel) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .rightMouseDown) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .otherMouseDown) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyUp) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .flagsChanged) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .leftMouseUp) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .rightMouseUp) >= 0.16,
      CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .otherMouseUp) >= 0.16,
      NSEvent.pressedMouseButtons == 0,
      NSEvent.modifierFlags.intersection([.command,.option,.control,.shift]).isEmpty else { exit(1) }
switch action {
case "click":
    guard let down = CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:point,mouseButton:.left),
          let up = CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:point,mouseButton:.left) else { exit(1) }
    down.post(tap:.cghidEventTap)
    up.post(tap:.cghidEventTap)
case "up","down":
    guard let scroll = CGEvent(scrollWheelEvent2Source:nil,units:.line,wheelCount:1,wheel1:action == "up" ? 3 : -3,wheel2:0,wheel3:0) else { exit(1) }
    scroll.post(tap:.cghidEventTap)
case "type":
    let chars = Array(text.utf16)
    guard !chars.isEmpty, let down = CGEvent(keyboardEventSource:nil,virtualKey:0,keyDown:true),
          let up = CGEvent(keyboardEventSource:nil,virtualKey:0,keyDown:false) else { exit(1) }
    down.keyboardSetUnicodeString(stringLength:chars.count,unicodeString:chars)
    up.keyboardSetUnicodeString(stringLength:chars.count,unicodeString:chars)
    down.postToPid(app.processIdentifier)
    up.postToPid(app.processIdentifier)
default: exit(1)
}
