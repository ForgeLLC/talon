import AppKit
import ApplicationServices

struct Control: Codable, Equatable {
    let role: String
    let name: String
    let path: [Int]
    let enabled: Bool
}
struct View: Encodable {
    let pid: Int32
    let app: String
    let title: String
    let items: [Control]
}
struct Request: Decodable {
    let pid: Int32?
    let app: String?
    let title: String?
    let control: Control?
    let operation: String?
    let text: String?
}
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}
func string(_ element: AXUIElement, _ key: String) -> String {
    return (attribute(element, key) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
}
func safe(_ value: String) -> Bool {
    return !value.isEmpty && value.utf16.count <= 160 && value.rangeOfCharacter(from: .controlCharacters) == nil
}
let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
guard AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication,
      let name = app.localizedName, safe(name) else { exit(1) }
let pid = app.processIdentifier
let root = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(root, 0.35)
func window() -> AXUIElement? {
    guard let value = attribute(root, "AXFocusedWindow"), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}
guard let first = window() else { exit(1) }
let title = string(first, "AXTitle")
guard safe(title) else { exit(1) }
if request.control != nil && (request.pid != pid || request.app != name || request.title != title) { exit(1) }
func buttonName(_ element: AXUIElement) -> String {
    let label = string(element, "AXTitle")
    return label.isEmpty ? string(element, "AXDescription") : label
}
let roles = ["AXButton":"button","AXGroup":"group","AXMenuButton":"menu","AXTextField":"field","AXCheckBox":"check","AXLink":"link","AXTabGroup":"tab"]
var items: [Control] = []
var cursor = 0
var nodes: [(AXUIElement,[Int])] = [(first,[])]
var target: AXUIElement?
while cursor < nodes.count && items.count < 100 {
    let (element,path) = nodes[cursor]
    cursor += 1
    let role = string(element,"AXRole")
    if role == "AXWebArea" || role == "AXBrowser" || string(element,"AXSubrole") == "AXSecureTextField" { continue }
    if let mapped = roles[role] {
        var label = string(element,"AXTitle")
        if label.isEmpty { label = string(element,"AXDescription") }
        if safe(label) {
            let control = Control(role:mapped,name:label,path:path,enabled:attribute(element,"AXEnabled") as? Bool == true)
            items.append(control)
            if control == request.control { target = element }
        }
    }
    if path.count >= 16 || nodes.count >= 512 || role == "AXTextField" { continue }
    var children: CFArray?
    if AXUIElementCopyAttributeValues(element, "AXChildren" as CFString, 0, 512 - nodes.count, &children) == .success,
        let list = children as? [AXUIElement] {
        for (index,child) in list.enumerated() { nodes.append((child,path+[index])) }
    }
}
guard let current = window(), CFEqual(first,current), string(current,"AXTitle") == title,
      NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(1) }
func geometry(_ element: AXUIElement) -> CGRect? {
    guard let origin = attribute(element,"AXPosition"), let size = attribute(element,"AXSize"),
          CFGetTypeID(origin) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {return nil}
    var point = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(origin as! AXValue,.cgPoint,&point), AXValueGetValue(size as! AXValue,.cgSize,&dimensions) else {return nil}
    return CGRect(origin:point,size:dimensions)
}
if let operation = request.operation, let control = request.control {
    guard ["locate","wait","reveal","write"].contains(operation),let element = target,
          items.filter({$0.name == control.name && $0.role == control.role}).count == 1 else {exit(1)}
    if operation == "reveal" {
        _ = AXUIElementPerformAction(element,"AXScrollToVisible" as CFString)
        Thread.sleep(forTimeInterval:0.32)
    }
    guard let frame = geometry(element), let bounds = geometry(current), bounds.contains(frame), !frame.isEmpty,
          roles[string(element,"AXRole")] == control.role, buttonName(element) == control.name,
          operation != "wait" || attribute(element,"AXEnabled") as? Bool == true,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
          let latest = window(), CFEqual(current,latest), string(latest,"AXTitle") == title else {exit(1)}
    if operation == "write" {
        var writable: DarwinBoolean = false
        guard let text = request.text, safe(text), text.utf16.count <= 128,
              control.role == "field", control.enabled,
              attribute(element,"AXEnabled") as? Bool == true,
              string(element,"AXSubrole") != "AXSecureTextField",
              AXUIElementIsAttributeSettable(element, "AXValue" as CFString, &writable) == .success, writable.boolValue,
              attribute(element,"AXValue") as? String == "",
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let focused = window(), CFEqual(focused, current), string(current,"AXTitle") == title,
              AXUIElementSetAttributeValue(element, "AXValue" as CFString, text as CFString) == .success,
              attribute(element,"AXValue") as? String == text else { exit(1) }
        print("ok")
        exit(0)
    }
    let rect = ["x":frame.minX,"y":frame.minY,"width":frame.width,"height":frame.height]
    FileHandle.standardOutput.write(try JSONEncoder().encode(rect))
} else if let control = request.control {
    let permitted = ["Zoom In", "Zoom Out", "Show Sidebar", "Hide Sidebar", "Yakınlaştır", "Uzaklaştır", "Kenar Çubuğunu Göster", "Kenar Çubuğunu Gizle"]
    guard permitted.contains(where: { $0.caseInsensitiveCompare(control.name) == .orderedSame }),
          let element = target, control.role == "button", control.enabled,
          items.filter({ $0.name == control.name && $0.role == "button" }).count == 1,
          string(element,"AXRole") == "AXButton", buttonName(element) == control.name, attribute(element,"AXEnabled") as? Bool == true,
          AXUIElementPerformAction(element, "AXPress" as CFString) == .success else { exit(1) }
    print("ok")
} else {
    FileHandle.standardOutput.write(try JSONEncoder().encode(View(pid:pid,app:name,title:title,items:items)))
}
