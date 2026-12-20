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
for observation in request.results ?? [] {
    if let text = observation.topCandidates(1).first { print(text.string) }
}
