use crate::Reply;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{mem::size_of, ptr::null_mut};
use windows::{
    core::HSTRING,
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::{Ocr::OcrEngine, SpeechSynthesis::SpeechSynthesizer},
    Storage::Streams::{DataReader, DataWriter},
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, POINT, RECT},
    Graphics::Gdi::*,
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    },
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
#[path = "screen_tab.rs"]
mod tab;
const SCREEN: &str = "Ekran alınamadı.";
const CHROME: &str = "Önce Chrome penceresini öne getir.";
pub(crate) struct Apartment;
impl Apartment {
    pub(crate) fn new() -> windows::core::Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}
fn permit(window: &tauri::WebviewWindow, key: &str) -> Reply<()> {
    use tauri::Manager;
    crate::control::session_ticket()?;
    if window.label() != "main"
        || crate::control::preferences_read(&window.state::<crate::Store>())?[key] == false
    {
        return Err("İzin merkezinde bu işlem kapalı.");
    }
    Ok(())
}
#[tauri::command]
pub async fn reading_point(window: tauri::WebviewWindow, x: i32, y: i32) -> Reply<()> {
    use tauri::Manager;
    permit(&window, "captureEnabled")?;
    if x.unsigned_abs() > 65535 || y.unsigned_abs() > 65535 {
        return Err(STALE);
    }
    tauri::async_runtime::spawn_blocking(move || {
        crate::pointer::point(window.app_handle(), "read", x, y)
    })
    .await
    .map_err(|_| SCREEN)?
}
fn uncached_ocr(
    data: &[u8],
    w: i32,
    h: i32,
    area: RECT,
) -> windows::core::Result<(String, String)> {
    let _guard = Apartment::new()?;
    let writer = DataWriter::new()?;
    writer.WriteBytes(data)?;
    let bmp = SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Bgra8,
        w,
        h,
    )?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let result = engine.RecognizeAsync(&bmp)?.join()?;
    let mut lines = Vec::new();
    let mut coords = Vec::new();
    let mut offset = 0;
    for line in result.Lines()? {
        let text = line.Text()?.to_string();
        let words = line.Words()?;
        if words.Size()? > 0 {
            let rect = words.GetAt(0)?.BoundingRect()?;
            let x = area.left + (rect.X as i32 * (area.right - area.left) / w);
            let y = area.top + ((rect.Y + rect.Height / 2.) as i32 * (area.bottom - area.top) / h);
            coords.push((offset, x, y));
        }
        offset += text.split_whitespace().count();
        lines.push(text);
    }
    Ok((
        lines.join("\n").chars().take(9000).collect(),
        serde_json::json!(coords).to_string(),
    ))
}
fn synthesize(text: &str, choice: &str) -> windows::core::Result<String> {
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
    let stream = synth
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))?
        .join()?;
    let length = stream.Size()?.min(6000000) as u32;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let loaded = reader.LoadAsync(length)?.join()?;
    let mut data = vec![0; loaded as usize];
    reader.ReadBytes(&mut data)?;
    Ok(STANDARD.encode(data))
}
#[tauri::command]
pub async fn speak(text: String, voice: Option<String>) -> Reply<String> {
    tauri::async_runtime::spawn_blocking(move || {
        synthesize(
            &text.chars().take(320).collect::<String>(),
            &voice.unwrap_or_default(),
        )
        .map_err(|_| "Seslendirme kullanılamıyor.")
    })
    .await
    .map_err(|_| SCREEN)?
}
pub(crate) fn target(own: HWND) -> HWND {
    unsafe {
        let mut h = GetForegroundWindow();
        if h == own {
            for _ in 0..80 {
                h = GetWindow(h, GW_HWNDNEXT);
                if h.is_null() {
                    break;
                }
                if IsWindowVisible(h) != 0
                    && IsIconic(h) == 0
                    && GetWindowTextLengthW(h) > 0
                    && (GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW) == 0
                {
                    break;
                }
            }
        }
        h
    }
}
#[link(name = "user32")]
extern "system" {
    fn PrintWindow(hwnd: HWND, dc: HDC, flags: u32) -> i32;
}
const STALE: &str = "Kaynak değişti. Ekran ayarlarından yeniden seçin.";
pub(crate) fn window_key(hwnd: HWND) -> String {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    format!("w:{}:{}:{}", std::process::id(), pid, hwnd as usize)
}
pub(crate) fn monitor_key(m: HMONITOR) -> String {
    format!("m:{}:{}", std::process::id(), m as usize)
}
pub(crate) fn title(hwnd: HWND) -> String {
    let mut text = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, text.as_mut_ptr(), 512) };
    String::from_utf16_lossy(&text[..n as usize])
}
pub(crate) fn windows(own: HWND) -> Vec<HWND> {
    let mut list = vec![];
    unsafe {
        let mut h = GetTopWindow(null_mut());
        for _ in 0..512 {
            if h.is_null() {
                break;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(h, &mut pid);
            if h != own
                && pid != std::process::id()
                && IsWindowVisible(h) != 0
                && IsIconic(h) == 0
                && GetWindowTextLengthW(h) > 0
                && (GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW) == 0
            {
                list.push(h)
            }
            h = GetWindow(h, GW_HWNDNEXT)
        }
    }
    list
}
pub(crate) fn monitors() -> Vec<HMONITOR> {
    unsafe extern "system" fn collect(m: HMONITOR, _: HDC, _: *mut RECT, context: isize) -> i32 {
        let list = &mut *(context as *mut Vec<HMONITOR>);
        list.push(m);
        i32::from(list.len() < 16)
    }
    let mut list = Vec::new();
    unsafe {
        EnumDisplayMonitors(
            null_mut(),
            std::ptr::null(),
            Some(collect),
            &mut list as *mut _ as isize,
        );
    }
    list
}
#[tauri::command]
pub async fn sources(window: tauri::WebviewWindow) -> Reply<Vec<serde_json::Value>> {
    permit(&window, "captureEnabled")?;
    let own = window.hwnd().map_err(|_| SCREEN)?.0 as usize;
    tauri::async_runtime::spawn_blocking(move||{
        let mut result=vec![];
        for (i,m) in monitors().into_iter().enumerate() {
            let preview=capture(m,null_mut(),true,240,false,None).map(|v|v.0).unwrap_or_default();
            result.push(serde_json::json!({"key":monitor_key(m),"title":format!("Monitör {}",i+1),"preview":preview}));
        }
        for h in windows(own as HWND) {
            result.push(serde_json::json!({"key":window_key(h),"title":title(h),"preview":""}));
        }
        result
    }).await.map_err(|_|SCREEN)
}
#[tauri::command]
pub fn arrange(window: tauri::WebviewWindow, monitor: String, keys: Vec<String>) -> Reply<()> {
    crate::operation::interactive(&window)?;
    permit(&window, "captureEnabled")?;
    if keys.is_empty() || keys.len() > 4 {
        return Err(STALE);
    }
    let m = monitors()
        .into_iter()
        .find(|m| monitor_key(*m) == monitor)
        .ok_or(STALE)?;
    let available = windows(window.hwnd().map_err(|_| SCREEN)?.0);
    let mut selected = vec![];
    for key in &keys {
        let h = *available
            .iter()
            .find(|h| window_key(**h) == *key)
            .ok_or(STALE)?;
        if selected.contains(&h) {
            return Err(STALE);
        }
        selected.push(h)
    }
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        if GetMonitorInfoW(m, &mut info) == 0 {
            return Err(SCREEN);
        }
        let r = info.rcWork;
        let cols = if selected.len() > 1 { 2 } else { 1 };
        let rows = if selected.len() > 2 { 2 } else { 1 };
        let w = (r.right - r.left) / cols;
        let h = (r.bottom - r.top) / rows;
        for (i, win) in selected.into_iter().enumerate() {
            if window_key(win) != keys[i] {
                return Err(STALE);
            }
            if IsZoomed(win) != 0 {
                ShowWindow(win, SW_RESTORE);
            }
            if SetWindowPos(
                win,
                null_mut(),
                r.left + i as i32 % cols * w,
                r.top + i as i32 / cols * h,
                w,
                h,
                SWP_NOACTIVATE | SWP_NOZORDER | SWP_ASYNCWINDOWPOS,
            ) == 0
            {
                return Err(STALE);
            }
        }
    }
    Ok(())
}
pub(crate) fn capture(
    monitor: HMONITOR,
    locked: HWND,
    vision: bool,
    max_size: i32,
    inspect: bool,
    tiles: Option<&mut crate::pointer::Tiles>,
) -> Reply<(String, String)> {
    let (data, w, h, area) = unsafe {
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut info) == 0 {
            return Err(SCREEN);
        }
        let mut r = info.rcMonitor;
        if !locked.is_null() && GetWindowRect(locked, &mut r) == 0 {
            return Err(STALE);
        }
        let sw = r.right - r.left;
        let sh = r.bottom - r.top;
        if sw < 1
            || sh < 1
            || sw > 16384
            || sh > 16384
            || (!locked.is_null() && sw * sh > 17_000_000)
        {
            return Err(SCREEN);
        }
        let factor = if locked.is_null() {
            (max_size as f64 / sw.max(sh) as f64).min(1.)
        } else {
            1.
        };
        let (w, h) = ((sw as f64 * factor) as i32, (sh as f64 * factor) as i32);
        let dc = GetDC(null_mut());
        if dc.is_null() {
            return Err(SCREEN);
        }
        let mem = CreateCompatibleDC(dc);
        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        };
        let mut pixels = null_mut();
        let bitmap = CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
        let mut bytes = Vec::new();
        if !mem.is_null() && !bitmap.is_null() && !pixels.is_null() {
            let old = SelectObject(mem, bitmap);
            SetStretchBltMode(mem, HALFTONE);
            let ok = if locked.is_null() {
                StretchBlt(mem, 0, 0, w, h, dc, r.left, r.top, sw, sh, SRCCOPY)
            } else {
                PrintWindow(locked, mem, 2)
            };
            if ok != 0 {
                GdiFlush();
                bytes =
                    std::slice::from_raw_parts(pixels.cast::<u8>(), (w * h * 4) as usize).to_vec();
            }
            SelectObject(mem, old);
        }
        if !bitmap.is_null() {
            DeleteObject(bitmap);
        }
        if !mem.is_null() {
            DeleteDC(mem);
        }
        ReleaseDC(null_mut(), dc);
        if bytes.is_empty() {
            return Err(SCREEN);
        }
        (bytes, w, h, r)
    };
    if let Some(target) = tiles {
        *target = crate::pointer::Tiles::build(&data, w as usize, h as usize);
    }
    let (data, w, h) = if w.max(h) > max_size {
        let nw = (w * max_size / w.max(h)).max(1);
        let nh = (h * max_size / w.max(h)).max(1);
        let mut reduced = Vec::with_capacity((nw * nh * 4) as usize);
        for y in 0..nh {
            for x in 0..nw {
                let idx = ((y * h / nh * w + x * w / nw) * 4) as usize;
                reduced.extend_from_slice(&data[idx..idx + 4]);
            }
        }
        (reduced, nw, nh)
    } else {
        (data, w, h)
    };
    if !vision {
        return ocr(&data, w, h, area).map_err(|_| "Windows OCR metni okuyamadı.");
    }
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, 78)
        .encode(&data, w as u16, h as u16, jpeg_encoder::ColorType::Bgra)
        .map_err(|_| SCREEN)?;
    if out.len() > if max_size > 1920 { 8000000 } else { 2000000 } {
        return Err(SCREEN);
    }
    Ok((
        STANDARD.encode(out),
        if inspect {
            ocr(&data, w, h, area)
                .map(|p| p.0)
                .map_err(|_| "Ekran güvenlik taraması tamamlanamadı.")?
        } else {
            String::new()
        },
    ))
}
#[tauri::command]
pub async fn observe(
    window: tauri::WebviewWindow,
    vision: bool,
    source: Option<String>,
    guard: Option<bool>,
    reading: Option<bool>,
) -> Reply<String> {
    read_source(window, vision, source, guard, false, false)
        .await
        .map(|(p, _)| {
            if reading == Some(true) && !vision {
                serde_json::json!(p).to_string()
            } else {
                p.0
            }
        })
}
#[tauri::command]
pub async fn inspect_frame(
    window: tauri::WebviewWindow,
    source: Option<String>,
    detail: Option<bool>,
) -> Reply<(String, String, u64)> {
    read_source(window, true, source, Some(true), true, detail == Some(true))
        .await
        .map(|((a, b), id)| (a, b, id))
}
async fn read_source(
    window: tauri::WebviewWindow,
    vision: bool,
    source: Option<String>,
    guard: Option<bool>,
    inspect: bool,
    detail: bool,
) -> Reply<((String, String), u64)> {
    permit(&window, "captureEnabled")?;
    let session = crate::control::session_ticket()?;
    let hwnd = window.hwnd().map_err(|_| SCREEN)?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let key = source.unwrap_or_default();
        let own = hwnd as HWND;
        let locked = if key.starts_with("w:") {
            windows(own)
                .into_iter()
                .find(|h| window_key(*h) == key)
                .ok_or(STALE)?
        } else {
            null_mut()
        };
        let monitor = if key.is_empty() || !locked.is_null() {
            unsafe {
                MonitorFromWindow(
                    if locked.is_null() {
                        target(own)
                    } else {
                        locked
                    },
                    MONITOR_DEFAULTTOPRIMARY,
                )
            }
        } else {
            monitors()
                .into_iter()
                .find(|m| monitor_key(*m) == key)
                .ok_or(STALE)?
        };
        let rules = tab::rules(&window)?;
        let check = || -> Reply<Vec<(usize, String)>> {
            crate::control::validate_session(session)?;
            let mut urls = Vec::new();
            if !locked.is_null() && (window_key(locked) != key || unsafe { IsIconic(locked) } != 0)
            {
                return Err(STALE);
            }
            if guard == Some(true) {
                for h in windows(own) {
                    if !locked.is_null() && h != locked {
                        continue;
                    }
                    if locked.is_null() && !tab::intersects(h, monitor) {
                        continue;
                    }
                    if tab::is_browser(h) {
                        let url = tab::url(h, &rules)?;
                        urls.push((h as usize, url));
                    }
                    let name = title(h).to_lowercase();
                    if [
                        "banka",
                        "bankası",
                        "banking",
                        "bireysel şube",
                        "internet şube",
                        "e-nabız",
                        "e-nabiz",
                        "mhrs",
                        "hastane",
                        "sağlık",
                        "health portal",
                        "patient portal",
                        "online bank",
                        "garanti bbva",
                        "akbank",
                        "yapı kredi",
                        "ziraat bank",
                    ]
                    .iter()
                    .any(|s| name.contains(s))
                    {
                        return Err("Hassas pencere algılandı. Güvenli bir pencere seçin.");
                    }
                }
            }
            urls.sort();
            Ok(urls)
        };
        let before = check()?;
        let geometry = if inspect {
            Some(crate::pointer::bounds(monitor, locked)?)
        } else {
            None
        };
        let mut tiles = crate::pointer::Tiles::default();
        let result = capture(
            monitor,
            locked,
            vision,
            if detail { 3840 } else { 1920 },
            inspect,
            (inspect && !locked.is_null()).then_some(&mut tiles),
        )?;
        crate::control::validate_session(session)?;
        if before != check()? {
            return Err("Yakalama sırasında sekme değişti. Paylaşım durdu.");
        }
        let id = if let Some(area) = geometry {
            if crate::pointer::bounds(monitor, locked)? != area {
                return Err(STALE);
            }
            crate::pointer::remember(monitor, locked, area, session, detail, tiles)?
        } else {
            0
        };
        Ok((result, id))
    })
    .await
    .map_err(|_| SCREEN)?
}
use std::sync::atomic::{AtomicU64, Ordering as NavOrder};
static NAVIGATION: AtomicU64 = AtomicU64::new(0);
pub fn halt_navigation() {
    NAVIGATION.fetch_add(1, NavOrder::SeqCst);
}
#[derive(Clone, Copy)]
struct NavigationGuard {
    epoch: u64,
    input: u32,
}
impl NavigationGuard {
    fn check(self) -> Reply<()> {
        if NAVIGATION.load(NavOrder::SeqCst) != self.epoch || last_input()? != self.input {
            return Err("Durduruldu. Fare veya klavye müdahalesinden sonra hedefi yeniden seç.");
        }
        crate::control::session_ticket()?;
        Ok(())
    }
}

#[tauri::command]
pub async fn navigate(
    window: tauri::WebviewWindow,
    action: String,
    link: Option<String>,
    verify: Option<bool>,
) -> Reply<bool> {
    crate::operation::interactive(&window)?;
    permit(&window, "browser")?;
    use tauri::Manager;
    let settings = crate::control::preferences_read(&window.state::<crate::Store>())?;
    let tool = format!("nav_{action}");
    if settings["disabledTools"]
        .as_array()
        .is_some_and(|items| items.iter().any(|item| item == &tool))
    {
        return Err("Bu gezinme komutu izinlerde kapalı.");
    }
    let guard = NavigationGuard {
        epoch: NAVIGATION.fetch_add(1, NavOrder::SeqCst) + 1,
        input: last_input()?,
    };
    tauri::async_runtime::spawn_blocking(move || {
        execute(
            window,
            action,
            link,
            guard,
            verify == Some(true) && settings["captureEnabled"] != false,
        )
    })
    .await
    .map_err(|_| CHROME)?
}
fn execute(
    window: tauri::WebviewWindow,
    action: String,
    link: Option<String>,
    guard: NavigationGuard,
    verify: bool,
) -> Reply<bool> {
    use tauri::Manager;
    let keys: &[u16] = match action.as_str() {
        "click" | "button" => &[],
        "down" => &[VK_NEXT],
        "up" => &[VK_PRIOR],
        "home" => &[VK_CONTROL, VK_HOME],
        "end" => &[VK_CONTROL, VK_END],
        "back" => &[VK_MENU, VK_LEFT],
        "forward" => &[VK_MENU, VK_RIGHT],
        "refresh" => &[VK_F5],
        "new" => &[VK_CONTROL, 0x54],
        "next" => &[VK_CONTROL, VK_TAB],
        "previous" => &[VK_CONTROL, VK_SHIFT, VK_TAB],
        "zoomIn" => &[VK_CONTROL, VK_OEM_PLUS],
        "zoomOut" => &[VK_CONTROL, VK_OEM_MINUS],
        "reset" => &[VK_CONTROL, 0x30],
        _ => return Err(CHROME),
    };
    unsafe {
        let mut cursor = POINT::default();
        if GetCursorPos(&mut cursor) == 0 {
            return Err(CHROME);
        }
        let own = window.hwnd().map_err(|_| CHROME)?.0;
        let h = target(own);
        if h.is_null() || IsIconic(h) != 0 {
            return Err(CHROME);
        }
        if cfg!(debug_assertions) && std::env::args().any(|a| a == "--test-memory") {
            let mut title = [0u16; 256];
            let len = GetWindowTextW(h, title.as_mut_ptr(), 256);
            if !String::from_utf16_lossy(&title[..len as usize]).contains("Talon Yerel Deneme") {
                return Err("Test penceresi değişti.");
            }
        }
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return Err(CHROME);
        }
        let mut path = [0u16; 1024];
        let mut count = 1024;
        let ok = QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut count);
        CloseHandle(process);
        if ok == 0
            || !String::from_utf16_lossy(&path[..count as usize])
                .to_ascii_lowercase()
                .ends_with("\\chrome.exe")
        {
            return Err(CHROME);
        }
        guard.check()?;
        if GetForegroundWindow() == own {
            SetForegroundWindow(h);
        }
        if GetForegroundWindow() != h
            || [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
                .iter()
                .any(|k| GetAsyncKeyState(*k as i32) < 0)
        {
            return Err(CHROME);
        }
        let original = title(h);
        wait_for_idle(h, &mut cursor, &original)?;
        guard.check()?;
        if action == "click" || action == "button" {
            return follow_link(
                window.app_handle(),
                h,
                &link.ok_or(CHROME)?,
                action == "button",
                cursor,
                guard,
            )
            .map(|_| false);
        }
        crate::pointer::gesture(window.app_handle(), h, &action);
        wait_for_idle(h, &mut cursor, &original)?;
        guard.check()?;
        if GetForegroundWindow() != h {
            return Err(CHROME);
        }
        let before = if verify && matches!(action.as_str(), "down" | "up" | "home" | "end") {
            tab::scroll_level(h, &tab::rules(&window)?).ok()
        } else {
            None
        };
        let mut events = Vec::new();
        for (k, flags) in keys
            .iter()
            .map(|v| (v, 0))
            .chain(keys.iter().rev().map(|v| (v, KEYEVENTF_KEYUP)))
        {
            events.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: *k,
                        dwFlags: flags,
                        ..Default::default()
                    },
                },
            })
        }
        guard.check()?;
        if SendInput(
            events.len() as u32,
            events.as_ptr(),
            size_of::<INPUT>() as i32,
        ) != events.len() as u32
        {
            return Err(CHROME);
        }
        if let Some((url, level)) = before {
            let rules = tab::rules(&window)?;
            let after = NavigationGuard {
                epoch: guard.epoch,
                input: last_input()?,
            };
            for _ in 0..8 {
                std::thread::sleep(std::time::Duration::from_millis(85));
                after.check()?;
                if GetForegroundWindow() != h {
                    return Err(STALE);
                }
                let Ok((current, next)) = tab::scroll_level(h, &rules) else {
                    break;
                };
                after.check()?;
                if current != url {
                    return Err(STALE);
                }
                if match action.as_str() {
                    "down" => next > level,
                    "up" => next < level,
                    "home" => next == 0.,
                    "end" => next == 100.,
                    _ => false,
                } {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}
fn wait_for_idle(h: HWND, cursor: &mut POINT, original: &str) -> Reply<()> {
    let mut still = 0;

    for _ in 0..160 {
        std::thread::sleep(std::time::Duration::from_millis(20));
        let mut p = POINT::default();
        unsafe {
            if GetForegroundWindow() != h
                || GetCursorPos(&mut p) == 0
                || [
                    VK_LBUTTON, VK_RBUTTON, VK_MBUTTON, VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN,
                    VK_RWIN,
                ]
                .iter()
                .any(|k| GetAsyncKeyState(*k as i32) < 0)
            {
                return Err("Kullanıcı kontrolü devraldı. Eylem iptal edildi.");
            }
        }
        if cursor.x != p.x || cursor.y != p.y {
            return Err("Fare hareket etti. İşlem durduruldu.");
        } else {
            still += 1
        }
        if still >= 6 {
            if title(h) != original {
                return Err(STALE);
            }
            return Ok(());
        }
    }
    Err("Fare hareketi sürüyor. Komutu yeniden ver.")
}
pub(crate) fn last_input() -> Reply<u32> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut event = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if unsafe { GetLastInputInfo(&mut event) } == 0 {
        return Err(STALE);
    }
    Ok(event.dwTime)
}
#[tauri::command]
pub fn input_mark(window: tauri::WebviewWindow) -> Reply<u32> {
    if window.label() != "main" {
        return Err(STALE);
    }
    crate::control::session_ticket()?;
    last_input()
}
fn mouse_still(start: POINT) -> Reply<()> {
    let mut current = POINT::default();
    if unsafe { GetCursorPos(&mut current) } == 0 || start.x != current.x || start.y != current.y {
        return Err("Fare hareket etti. İşlem durduruldu.");
    }
    Ok(())
}
fn follow_link(
    app: &tauri::AppHandle,
    h: HWND,
    name: &str,
    button: bool,
    mut cursor: POINT,
    guard: NavigationGuard,
) -> Reply<()> {
    use windows::Win32::{
        System::{
            Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
            Variant::VARIANT,
        },
        UI::Accessibility::*,
    };
    const MISSING: &str = "Chrome’da bu isimde görünür bağlantı bulunamadı.";
    const CHANGED: &str = "Hedef değişti. İşlem iptal edildi.";
    let normalize = |s: &str| {
        s.replace('İ', "i")
            .replace('I', "ı")
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    if name.is_empty() || name.chars().count() > 96 {
        return Err(MISSING);
    }
    let original = title(h);
    let _apt = Apartment::new().map_err(|_| MISSING)?;
    unsafe {
        let client: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|_| MISSING)?;
        let root = client
            .ElementFromHandle(windows::Win32::Foundation::HWND(h))
            .map_err(|_| MISSING)?;
        let root = if button {
            let document = client
                .CreatePropertyCondition(
                    UIA_ControlTypePropertyId,
                    &VARIANT::from(UIA_DocumentControlTypeId.0),
                )
                .map_err(|_| MISSING)?;
            root.FindFirst(TreeScope_Descendants, &document)
                .map_err(|_| "Chrome sayfasında erişilebilir belge bulunamadı.")?
        } else {
            root
        };
        let condition = client
            .CreatePropertyCondition(
                UIA_ControlTypePropertyId,
                &VARIANT::from(if button {
                    UIA_ButtonControlTypeId.0
                } else {
                    UIA_HyperlinkControlTypeId.0
                }),
            )
            .map_err(|_| MISSING)?;
        let mut items = root
            .FindAll(TreeScope_Descendants, &condition)
            .map_err(|_| MISSING)?;
        for _ in 0..3 {
            if items.Length().map_err(|_| MISSING)? > 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
            if GetForegroundWindow() != h {
                return Err(CHANGED);
            }
            items = root
                .FindAll(TreeScope_Descendants, &condition)
                .map_err(|_| MISSING)?;
        }
        let n = items.Length().map_err(|_| MISSING)?;
        if n > 350 {
            return Err("Çok fazla bağlantı var. Sayfa içinde arama yapın.");
        }
        if n == 0 {
            return Err("Chrome erişilebilirlik ağacında bağlantı yok.");
        }
        let mut found = None;
        for i in 0..n {
            let item = items.GetElement(i).map_err(|_| CHANGED)?;
            if !item.CurrentIsOffscreen().map_err(|_| CHANGED)?.as_bool()
                && item.CurrentIsEnabled().map_err(|_| CHANGED)?.as_bool()
                && normalize(&item.CurrentName().map_err(|_| CHANGED)?.to_string())
                    == normalize(name)
            {
                if found.is_some() {
                    return Err("Aynı isimde birden çok bağlantı var.");
                }
                found = Some(item);
            }
        }
        let item = found.ok_or(MISSING)?;
        let bounds = item.CurrentBoundingRectangle().map_err(|_| CHANGED)?;
        if bounds.right <= bounds.left || bounds.bottom <= bounds.top {
            return Err(CHANGED);
        }
        let invoke: IUIAutomationInvokePattern = item
            .GetCurrentPatternAs(UIA_InvokePatternId)
            .map_err(|_| "Bağlantı etkinleştirilemiyor.")?;
        crate::pointer::point(
            app,
            "click",
            (bounds.left + bounds.right) / 2,
            (bounds.top + bounds.bottom) / 2,
        )?;
        wait_for_idle(h, &mut cursor, &original)?;
        guard.check()?;
        let mark = last_input()?;
        if GetForegroundWindow() != h
            || item.CurrentBoundingRectangle().map_err(|_| CHANGED)? != bounds
            || item.CurrentIsOffscreen().map_err(|_| CHANGED)?.as_bool()
            || normalize(&item.CurrentName().map_err(|_| CHANGED)?.to_string()) != normalize(name)
        {
            return Err(CHANGED);
        }
        mouse_still(cursor)?;
        if last_input()? != mark {
            return Err(CHANGED);
        }
        guard.check()?;
        let center = POINT {
            x: bounds.left + (bounds.right - bounds.left) / 2,
            y: bounds.top + (bounds.bottom - bounds.top) / 2,
        };
        if GetAncestor(WindowFromPoint(center), GA_ROOT) != h
            || !item.CurrentIsEnabled().map_err(|_| CHANGED)?.as_bool()
        {
            return Err("Hedefin üzeri kapalı veya denetim pasif. Yeniden gözlemle.");
        }
        guard.check()?;
        invoke.Invoke().map_err(|_| CHANGED)
    }
}

#[tauri::command]
pub async fn voices() -> Reply<Vec<(String, String)>> {
    tauri::async_runtime::spawn_blocking(|| -> windows::core::Result<_> {
        let _guard = Apartment::new()?;
        let mut result = Vec::new();
        for voice in SpeechSynthesizer::AllVoices()? {
            result.push((voice.Id()?.to_string(), voice.DisplayName()?.to_string()));
        }
        Ok(result)
    })
    .await
    .map_err(|_| SCREEN)?
    .map_err(|_| SCREEN)
}
#[tauri::command]
pub async fn meeting(window: tauri::WebviewWindow) -> bool {
    let browser = permit(&window, "captureEnabled").is_ok() && permit(&window, "browser").is_ok();
    static PROBE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let check = tauri::async_runtime::spawn_blocking(move || {
        let Ok(_guard) = PROBE.try_lock() else {
            return true;
        };
        tab::meeting(browser)
    });
    tokio::time::timeout(std::time::Duration::from_millis(1500), check)
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or(true)
}
#[tauri::command]
pub async fn read_tab(window: tauri::WebviewWindow, source: String) -> Reply<serde_json::Value> {
    permit(&window, "captureEnabled")?;
    permit(&window, "browser")?;
    let rules = tab::rules(&window)?;
    let own = window.hwnd().map_err(|_| CHROME)?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || tab::snapshot(own as HWND, &source, &rules))
        .await
        .map_err(|_| CHROME)?
}
#[tauri::command]
pub async fn focus_field(
    window: tauri::WebviewWindow,
    source: String,
    url: String,
    name: String,
) -> Reply<()> {
    crate::operation::interactive(&window)?;
    permit(&window, "captureEnabled")?;
    permit(&window, "browser")?;
    let rules = tab::rules(&window)?;
    let own = window.hwnd().map_err(|_| CHROME)?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        tab::focus(own as HWND, &source, &url, &name, &rules)
    })
    .await
    .map_err(|_| CHROME)?
}

type Frame = (
    std::time::Instant,
    u64,
    i32,
    i32,
    [i32; 4],
    Vec<u8>,
    (String, String),
);
static FRAME: std::sync::Mutex<Option<Frame>> = std::sync::Mutex::new(None);
static EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[tauri::command]
pub fn forget_frame() {
    crate::pointer::forget_target();
    EPOCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut frame) = FRAME.lock() {
        *frame = None;
    }
}
fn ocr(data: &[u8], w: i32, h: i32, area: RECT) -> windows::core::Result<(String, String)> {
    let generation = EPOCH.load(std::sync::atomic::Ordering::SeqCst);
    let bounds = [area.left, area.top, area.right, area.bottom];
    if let Ok(slot) = FRAME.lock() {
        if let Some((at, g, x, y, r, image, value)) = &*slot {
            if *g == generation
                && at.elapsed().as_secs() < 6
                && *x == w
                && *y == h
                && *r == bounds
                && image.as_slice() == data
            {
                return Ok(value.clone());
            }
        }
    }
    let value = uncached_ocr(data, w, h, area)?;
    if data.len() <= 16_000_000 {
        if let Ok(mut slot) = FRAME.lock() {
            if generation == EPOCH.load(std::sync::atomic::Ordering::SeqCst) {
                let now = std::time::Instant::now();
                *slot = Some((now, generation, w, h, bounds, data.to_vec(), value.clone()));
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(6));
                    if let Ok(mut s) = FRAME.lock() {
                        if s.as_ref().is_some_and(|f| f.0 == now) {
                            *s = None;
                        }
                    }
                });
            }
        }
    }
    Ok(value)
}

#[tauri::command]
pub fn open_research_source(window: tauri::WebviewWindow, url: String) -> Reply<()> {
    use tauri::Manager;
    crate::operation::interactive(&window)?;
    permit(&window, "browser")?;
    if url.len() > 420
        || !url.starts_with("https://")
        || url.contains(['\\', '"', '?', '#'])
        || url.chars().any(char::is_whitespace)
        || tab::checked(&url, &tab::rules(&window)?)? != url
    {
        return Err("Yalnızca doğrulanmış HTTPS kaynakları açılabilir.");
    }
    let state = window.state::<crate::Store>();
    if crate::control::preferences_read(&state)?["offline"] == true {
        return Err("Çevrimdışı kilit açık.");
    }
    crate::connect::open_source(&window, &url)
}
