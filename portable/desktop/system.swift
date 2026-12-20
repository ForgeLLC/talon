import AppKit
import CoreAudio
import ApplicationServices

struct Frame: Codable {
    let x, y, width, height: Int
}
struct Window: Codable, Equatable {
    let token, app, title: String
    let pid: Int32
    let x, y, width, height: Int
}
struct Request: Decodable {
    let action: String
    let device: String?
    let target: Window?
    let bounds: Frame?
}
func attr(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element,key as CFString,&v) == .success else { return nil }
    return v
}
func geometry(_ element: AXUIElement) -> Frame? {
    guard let p = attr(element,"AXPosition"), let s = attr(element,"AXSize"),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue,.cgPoint,&point), AXValueGetValue(s as! AXValue,.cgSize,&size) else { return nil }
    return Frame(x:Int(point.x),y:Int(point.y),width:Int(size.width),height:Int(size.height))
}
let req = try JSONDecoder().decode(Request.self,from:FileHandle.standardInput.readDataToEndOfFile())

struct Output: Encodable {
    let id: String
    let name: String
    let selected: Bool
}
func audioOutputs() {
    let host = AudioObjectID(kAudioObjectSystemObject)
    func address(_ key:AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        return AudioObjectPropertyAddress(mSelector:key,mScope:kAudioObjectPropertyScopeGlobal,mElement:kAudioObjectPropertyElementMain)
    }
    func text(_ id:AudioDeviceID,_ key:AudioObjectPropertySelector) -> String? {
        var a = address(key)
        var v: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id,&a,0,nil,&size,&v) == noErr, let v = v else { return nil }
        return v.takeRetainedValue() as String
    }
    var devices = address(kAudioHardwarePropertyDevices)
    var defaultOutput = address(kAudioHardwarePropertyDefaultOutputDevice)
    var bytes: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(host,&devices,0,nil,&bytes) == noErr,bytes>0,bytes<=4096 else { exit(1) }
    var list = [AudioDeviceID](repeating:0,count:Int(bytes)/MemoryLayout<AudioDeviceID>.size)
    let status = list.withUnsafeMutableBytes { ptr in
        AudioObjectGetPropertyData(host,&devices,0,nil,&bytes,ptr.baseAddress!)
    }
    var active: AudioDeviceID = 0
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    guard status == noErr, AudioObjectGetPropertyData(host,&defaultOutput,0,nil,&size,&active) == noErr else { exit(1) }
    var outputs = [Output]()
    for id in list {
        var streams = address(kAudioDevicePropertyStreams)
        streams.mScope = kAudioDevicePropertyScopeOutput
        var count:UInt32 = 0
        guard AudioObjectGetPropertyDataSize(id,&streams,0,nil,&count) == noErr, count>0,
              let name = text(id,kAudioObjectPropertyName), let uid = text(id,kAudioDevicePropertyDeviceUID) else { continue }
        if req.action == "selectOutput" && req.device == uid {
            var selected = id
            guard AudioObjectSetPropertyData(host,&defaultOutput,0,nil,size,&selected) == noErr else { exit(1) }
            print("ok")
            exit(0)
        }
        outputs.append(Output(id:uid,name:name,selected:id==active))
    }
    guard req.action == "outputs", let result = try? JSONEncoder().encode(outputs) else { exit(1) }
    FileHandle.standardOutput.write(result)
}
if req.action == "outputs" || req.action == "selectOutput" {
    audioOutputs()
    exit(0)
}
guard AXIsProcessTrusted() else { exit(1) }
var rows = [Window]()
for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
    let pid = app.processIdentifier
    if let target = req.target, target.pid != pid { continue }
    guard let name = app.localizedName else { continue }
    let root = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(root,0.3)
    guard let windows = attr(root,"AXWindows") as? [AXUIElement] else { continue }
    for (i,w) in windows.prefix(50).enumerated() {
        guard let title = attr(w,"AXTitle") as? String, !title.isEmpty, title.utf16.count <= 320,
              let g = geometry(w) else { continue }
        let row = Window(token:String(i),app:name,title:title,pid:pid,x:g.x,y:g.y,width:g.width,height:g.height)
        if req.action == "active",NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
           let focused = attr(root,"AXFocusedWindow"),CFEqual(focused,w) {
            FileHandle.standardOutput.write(try JSONEncoder().encode(row))
            exit(0)
        }
        if rows.count < 100 { rows.append(row) }
        guard let target = req.target, row == target else { continue }
        guard windows.filter({attr($0,"AXTitle") as? String == title}).count == 1 else { exit(1) }
        switch req.action {
        case "focus":
            if attr(w,"AXMinimized") as? Bool == true {
                guard AXUIElementSetAttributeValue(w,"AXMinimized" as CFString,kCFBooleanFalse) == .success else { exit(1) }
            }
            guard app.activate(options:[]), AXUIElementPerformAction(w,"AXRaise" as CFString) == .success else { exit(1) }
            Thread.sleep(forTimeInterval:0.25)
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                  let current = attr(root,"AXFocusedWindow"),CFEqual(w,current) else { exit(1) }
        case "minimize":
            guard AXUIElementSetAttributeValue(w,"AXMinimized" as CFString,kCFBooleanTrue) == .success else { exit(1) }
            Thread.sleep(forTimeInterval:0.3)
            guard attr(w,"AXMinimized") as? Bool == true else { exit(1) }
        case "place":
            guard let b = req.bounds, attr(w,"AXFullScreen") as? Bool != true else { exit(1) }
            var point = CGPoint(x:b.x,y:b.y), size = CGSize(width:b.width,height:b.height)
            guard let p = AXValueCreate(.cgPoint,&point), let s = AXValueCreate(.cgSize,&size),
                  AXUIElementSetAttributeValue(w,"AXPosition" as CFString,p) == .success,
                  AXUIElementSetAttributeValue(w,"AXSize" as CFString,s) == .success else { exit(1) }
            Thread.sleep(forTimeInterval:0.2)
            guard let actual = geometry(w), abs(actual.x-b.x)<40,abs(actual.y-b.y)<40,
                  abs(actual.width-b.width)<40,abs(actual.height-b.height)<40 else { exit(1) }
        default: exit(1)
        }
        print("ok")
        exit(0)
    }
}
guard req.action == "list" else { exit(1) }
FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
