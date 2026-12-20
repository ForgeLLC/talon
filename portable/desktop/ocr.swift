import Foundation
import Vision
let data = FileHandle.standardInput.readDataToEndOfFile()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
let supported = try request.supportedRecognitionLanguages()
let languages = ["tr-TR","en-US"].filter { supported.contains($0) }
if !languages.isEmpty { request.recognitionLanguages = languages }
try VNImageRequestHandler(data: data, options: [:]).perform([request])
if CommandLine.arguments.contains("--lines") {
 struct Line: Encodable {let text: String; let x,y,w,h: Double}
 var lines: [Line] = []
 for observation in request.results ?? [] {
   guard let sentence = observation.topCandidates(1).first else {continue}
   let rect = observation.boundingBox.intersection(CGRect(x:0,y:0,width:1,height:1))
   if !rect.isEmpty { lines.append(Line(text:sentence.string,x:Double(rect.minX),y:Double(max(0,1-rect.maxY)),w:Double(rect.width),h:Double(rect.height))) }
 }
 FileHandle.standardOutput.write(try JSONEncoder().encode(lines))
} else {
for observation in request.results ?? [] {
    if let text = observation.topCandidates(1).first { print(text.string) }
}

}
