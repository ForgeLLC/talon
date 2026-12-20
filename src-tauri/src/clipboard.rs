use crate::{control, screen, Reply};
use tauri::WebviewWindow;
use windows_sys::Win32::{
    Foundation::{GlobalFree, HGLOBAL, HWND},
    System::{
        DataExchange::{
            CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard,
            SetClipboardData,
        },
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
    },
    UI::WindowsAndMessaging::GetForegroundWindow,
};
const FAILED: &str = "Pano kullanılamıyor. Bağlantıyı elle kopyala.";
const CHANGED: &str = "Yeni giriş veya kopyalama algılandı. Pano değiştirilmedi.";
pub(crate) fn stamp() -> Reply<[u32; 2]> {
    let sequence = unsafe { GetClipboardSequenceNumber() };
    if sequence == 0 {
        return Err(FAILED);
    }
    Ok([sequence, screen::last_input()?])
}
fn owner(window: &WebviewWindow) -> Reply<HWND> {
    control::session_ticket()?;
    if window.label() != "main" {
        return Err(FAILED);
    }
    let handle = window.hwnd().map_err(|_| FAILED)?.0;
    if handle.is_null() || unsafe { GetForegroundWindow() } != handle {
        return Err(CHANGED);
    }
    Ok(handle)
}
#[tauri::command]
pub fn copy_mark(window: WebviewWindow) -> Reply<[u32; 2]> {
    owner(&window)?;
    stamp()
}
struct Open;
impl Drop for Open {
    fn drop(&mut self) {
        unsafe {
            CloseClipboard();
        }
    }
}
struct Payload(HGLOBAL);
impl Drop for Payload {
    fn drop(&mut self) {
        unsafe {
            GlobalFree(self.0);
        }
    }
}
fn valid(text: &str) -> bool {
    !text.is_empty() && text.len() <= 8192 && !text.chars().any(char::is_control)
}
fn unchanged(first: [u32; 2], last: [u32; 2]) -> Reply<()> {
    if first[0] == 0 || first != last {
        return Err(CHANGED);
    }
    Ok(())
}
#[tauri::command]
pub fn copy_text(window: WebviewWindow, text: String, mark: [u32; 2]) -> Reply<()> {
    let hwnd = owner(&window)?;
    if !valid(&text) {
        return Err(FAILED);
    }
    let chars: Vec<u16> = text.encode_utf16().chain([0]).collect();
    let bytes = std::mem::size_of_val(chars.as_slice());
    unsafe {
        let raw = GlobalAlloc(GMEM_MOVEABLE, bytes);
        if raw.is_null() {
            return Err(FAILED);
        }
        let payload = Payload(raw);
        let dst = GlobalLock(raw);
        if dst.is_null() {
            return Err(FAILED);
        }
        std::ptr::copy_nonoverlapping(chars.as_ptr(), dst.cast::<u16>(), chars.len());
        GlobalUnlock(raw);
        if OpenClipboard(hwnd) == 0 {
            return Err(FAILED);
        }
        let _lock = Open;
        owner(&window)?;
        unchanged(mark, stamp()?)?;
        if EmptyClipboard() == 0 {
            return Err(FAILED);
        }
        if SetClipboardData(13, raw).is_null() {
            return Err("Kopyalama tamamlanamadı. Pano boşalmış olabilir.");
        }
        std::mem::forget(payload);
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn newer_copy_or_user_input_wins() {
        assert!(unchanged([41, 20], [41, 20]).is_ok());
        for changed in [[42, 20], [41, 21], [41, 0], [0, 20]] {
            assert!(unchanged([41, 20], changed).is_err())
        }
        assert!(unchanged([0, 2], [0, 2]).is_err());
    }
    #[test]
    fn copy_bounds() {
        assert!(valid("https://örnek.invalid/Çığ"));
        for invalid in ["", "x\0x", "a\nb", &"x".repeat(8193)] {
            assert!(!valid(invalid))
        }
    }
}
