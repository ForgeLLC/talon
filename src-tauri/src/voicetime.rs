use crate::{screen::Apartment, Reply};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use windows::{
    core::{Interface, HSTRING},
    Media::{Core::SpeechCue, SpeechSynthesis::SpeechSynthesizer},
    Storage::Streams::DataReader,
};
const FAIL: &str = "Konuşma zaman bilgisi okunamadı.";
fn make(text: &str, choice: &str) -> windows::core::Result<Value> {
    let _guard = Apartment::new()?;
    let synth = SpeechSynthesizer::new()?;
    for voice in SpeechSynthesizer::AllVoices()? {
        if (choice.is_empty() && voice.Language()?.to_string().starts_with("tr"))
            || voice.Id()?.to_string() == choice
        {
            synth.SetVoice(&voice)?;
            break;
        }
    }
    synth.Options()?.SetIncludeWordBoundaryMetadata(true)?;
    let stream = synth
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))?
        .join()?;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let length = reader
        .LoadAsync(stream.Size()?.min(6000000) as u32)?
        .join()?;
    let mut data = vec![0; length as usize];
    reader.ReadBytes(&mut data)?;
    let mut cues: Vec<(f64, i32)> = Vec::new();
    for track in stream.TimedMetadataTracks()? {
        for cue in track.Cues()? {
            if let Ok(word) = cue.cast::<SpeechCue>() {
                if let Ok(start) = word.StartPositionInInput().and_then(|s| s.Value()) {
                    if start >= 0 {
                        cues.push((word.StartTime()?.Duration as f64 / 10_000_000.0, start));
                    }
                }
            }
        }
    }
    cues.sort_by_key(|(_, offset)| *offset);
    Ok(json!({"audio":STANDARD.encode(data),"cues":cues}))
}
#[tauri::command]
pub async fn timed_voice(text: String, voice: String) -> Reply<Value> {
    if text.is_empty() || text.chars().count() > 320 || voice.len() > 1024 {
        return Err(FAIL);
    }
    tauri::async_runtime::spawn_blocking(move || make(&text, &voice).map_err(|_| FAIL))
        .await
        .map_err(|_| FAIL)?
}

#[tauri::command]
pub fn move_dock(window: tauri::WebviewWindow, direction: String) -> Reply<()> {
    const ERROR: &str = "Çubuk taşınamadı.";
    if window.label() != "main" {
        return Err(ERROR);
    }
    let monitor = window.current_monitor().map_err(|_| ERROR)?.ok_or(ERROR)?;
    let area = monitor.work_area();
    let pos = window.outer_position().map_err(|_| ERROR)?;
    let size = window.outer_size().map_err(|_| ERROR)?;
    let left = area.position.x;
    let top = area.position.y;
    let right = left + area.size.width.saturating_sub(size.width) as i32;
    let bottom = top + area.size.height.saturating_sub(size.height) as i32;
    let (x, y) = match direction.as_str() {
        "left" => (left + 12, pos.y),
        "right" => (right - 12, pos.y),
        "top" => (pos.x, top + 12),
        "bottom" => (pos.x, bottom - 12),
        "center" => ((left + right) / 2, pos.y),
        _ => return Err(ERROR),
    };
    window
        .set_position(tauri::PhysicalPosition::new(
            x.clamp(left, right),
            y.clamp(top, bottom),
        ))
        .map_err(|_| ERROR)
}
#[cfg(test)]
mod tests {
    #[test]
    fn word_metadata() {
        let packet = super::make("Merhaba güzel dünya.", "").unwrap();
        assert!(packet["audio"].as_str().unwrap().len() > 1000);
        let cues = packet["cues"].as_array().unwrap();
        assert!(cues.len() >= 3, "{cues:?}");
        assert!(cues[1][0].as_f64().unwrap() > 0.0);
    }
}
