use crate::Reply;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    process::Stdio,
    sync::{
        mpsc::{self, Sender},
        Mutex, OnceLock,
    },
    time::Duration,
};
use tauri::{LogicalSize, Manager, PhysicalPosition, WebviewWindow};
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VK_SPACE,
    },
    WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY},
};
const WINDOW: &str = "Pencere boyutu değiştirilemedi.";
const AUDIO: &str = "Ses çözümlenemedi. Tekrar deneyin.";
static SHORTCUT: Mutex<String> = Mutex::new(String::new());
static CONTROL: OnceLock<Sender<(String, Sender<bool>)>> = OnceLock::new();
const KEYS: [&str; 3] = ["Ctrl+Alt+Space", "Ctrl+Shift+Space", "Ctrl+Alt+T"];
fn parse_key(name: &str) -> Option<(u32, u32)> {
    let mut pieces = name.split('+').collect::<Vec<_>>();
    let key = match pieces.pop()? {
        "Space" => VK_SPACE as u32,
        k if k.len() == 1 && k.as_bytes()[0].is_ascii_alphanumeric() => {
            k.as_bytes()[0].to_ascii_uppercase() as u32
        }
        _ => return None,
    };
    let mut mods = 0;
    for p in pieces {
        mods |= match p {
            "Ctrl" => MOD_CONTROL,
            "Alt" => MOD_ALT,
            "Shift" => MOD_SHIFT,
            _ => return None,
        };
    }
    if mods.count_ones() < 2 {
        return None;
    }
    Some((mods | MOD_NOREPEAT, key))
}
pub fn preferred(p: &serde_json::Value) -> String {
    p["hotkey"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(KEYS[p["shortcut"].as_u64().unwrap_or(0).min(2) as usize])
        .to_string()
}
pub fn rebind(key: String) -> Reply<()> {
    let (tx, rx) = mpsc::channel();
    CONTROL
        .get()
        .ok_or(WINDOW)?
        .send((key, tx))
        .map_err(|_| WINDOW)?;
    if rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false) {
        Ok(())
    } else {
        Err("Kısayol kullanımda veya geçersiz. Başka bir tuş birleşimi seç.")
    }
}

static WORKER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub fn register(window: WebviewWindow, key: String) {
    let (moved, changes) = mpsc::sync_channel(1);
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            let _ = moved.try_send(());
        }
    });
    let dock = window.clone();
    std::thread::spawn(move || {
        let mut region = None;
        while changes.recv().is_ok() {
            while changes.recv_timeout(Duration::from_millis(240)).is_ok() {}
            if dock.is_resizable().unwrap_or(true) || dock.is_minimized().unwrap_or(true) {
                continue;
            }
            if let (Ok(Some(display)), Ok(pos), Ok(size)) = (
                dock.current_monitor(),
                dock.outer_position(),
                dock.outer_size(),
            ) {
                let area = display.work_area();
                let key = (size, display.scale_factor());
                if region != Some(key) {
                    region = Some(key);
                    let _ = dock_region(
                        &dock,
                        size.width as i32,
                        size.height as i32,
                        display.scale_factor(),
                    );
                }
                let (x, y) = fit_dock(
                    (
                        area.position.x,
                        area.position.y,
                        area.position.x + area.size.width as i32,
                        area.position.y + area.size.height as i32,
                    ),
                    (size.width as i32, size.height as i32),
                    (pos.x, pos.y.saturating_add(size.height as i32)),
                );
                if (x, y) != (pos.x, pos.y) {
                    let _ = dock.set_position(PhysicalPosition::new(x, y));
                    continue;
                }
            }
            let _ = remember_dock(&dock);
        }
    });
    let (tx, rx) = mpsc::channel::<(String, Sender<bool>)>();
    let _ = CONTROL.set(tx);
    std::thread::spawn(move || unsafe {
        let mut active = 0;
        let mut bind = |name: &str| {
            let mut current = SHORTCUT.lock().unwrap_or_else(|e| e.into_inner());
            if *current == name {
                return true;
            }
            let Some((mods, vk)) = parse_key(name) else {
                return false;
            };
            let next = if active == 1 { 2 } else { 1 };
            if RegisterHotKey(std::ptr::null_mut(), next, mods, vk) == 0 {
                return false;
            }
            if active != 0 {
                UnregisterHotKey(std::ptr::null_mut(), active);
            }
            active = next;
            *current = name.to_string();
            true
        };
        if !bind(&key) {
            for other in KEYS {
                if bind(other) {
                    break;
                }
            }
        }
        let mut msg = MSG::default();
        loop {
            if let Ok((name, answer)) = rx.recv_timeout(Duration::from_millis(32)) {
                let _ = answer.send(bind(&name));
            }
            while PeekMessageW(
                &mut msg,
                std::ptr::null_mut(),
                WM_HOTKEY,
                WM_HOTKEY,
                PM_REMOVE,
            ) != 0
            {
                if window.is_visible().unwrap_or(false) {
                    let _ = window.eval("window.dispatchEvent(new Event('talon-mic'))");
                }
            }
        }
    });
}
#[tauri::command]
pub fn shortcut_ready() -> String {
    SHORTCUT
        .lock()
        .map(|s| s.replace("Space", "Boşluk").replace('+', " + "))
        .unwrap_or_default()
}
#[tauri::command]
pub fn drag_bar(window: WebviewWindow) -> Reply<()> {
    window.start_dragging().map_err(|_| WINDOW)
}
#[tauri::command]
pub fn quit_bar(window: WebviewWindow) -> Reply<()> {
    let _ = remember_dock(&window);
    window.close().map_err(|_| WINDOW)
}
#[tauri::command]
pub async fn layout(window: WebviewWindow, mode: String) -> Reply<()> {
    resize(&window, &mode)
}
fn dock_region(window: &WebviewWindow, width: i32, height: i32, dpi: f64) -> Reply<()> {
    use windows_sys::Win32::Graphics::Gdi::{
        CombineRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn, RGN_OR,
    };
    let hwnd = window.hwnd().map_err(|_| WINDOW)?.0;
    let px = |value: f64| (value * dpi).round() as i32;
    unsafe {
        if width == 0 {
            SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
            return Ok(());
        }
        let mini = height <= px(60.);
        let margin = if mini { 0 } else { px(6.) };
        let d = px(if mini { 44. } else { 48. });
        let bar = CreateRoundRectRgn(
            margin,
            if mini { 0 } else { height - px(78.) },
            width - margin + 1,
            height - margin + 1,
            d,
            d,
        );
        if bar.is_null() {
            return Err(WINDOW);
        }
        if height > px(100.) {
            let panel = CreateRoundRectRgn(
                margin,
                margin,
                width - margin + 1,
                height - px(87.) + 1,
                d,
                d,
            );
            if panel.is_null() {
                DeleteObject(bar);
                return Err(WINDOW);
            }
            let result = CombineRgn(bar, bar, panel, RGN_OR);
            DeleteObject(panel);
            if result == 0 {
                DeleteObject(bar);
                return Err(WINDOW);
            }
        }
        if SetWindowRgn(hwnd, bar, 1) == 0 {
            DeleteObject(bar);
            return Err(WINDOW);
        }
    }
    Ok(())
}
pub fn resize(window: &WebviewWindow, mode: &str) -> Reply<()> {
    if window.label() != "main" {
        return Err(WINDOW);
    }
    let monitor = window
        .current_monitor()
        .map_err(|_| WINDOW)?
        .ok_or(WINDOW)?;
    let area = monitor.work_area();
    let dpi = monitor.scale_factor();
    let pos = window.outer_position().map_err(|_| WINDOW)?;
    let size = window.outer_size().map_err(|_| WINDOW)?;

    let monitor_id = monitor
        .name()
        .map(|n| n.to_string())
        .unwrap_or_else(|| format!("{:?}", monitor.position()));
    let persisted = window.try_state::<crate::Store>().and_then(|store| {
        let db = store.0.lock().ok()?;
        if mode == "full" {
            let _ = db.execute(
                "INSERT OR REPLACE INTO dock VALUES(?1,?2,?3)",
                rusqlite::params![monitor_id, pos.x, pos.y + size.height as i32],
            );
        }
        db.query_row("SELECT x,y FROM dock WHERE name=?1", [&monitor_id], |r| {
            Ok((r.get::<_, i32>(0)?, r.get::<_, i32>(1)?))
        })
        .ok()
    });
    if mode == "full" {
        dock_region(window, 0, 0, dpi)?;
        window.set_always_on_top(false).map_err(|_| WINDOW)?;
        window.set_resizable(true).map_err(|_| WINDOW)?;

        window
            .set_min_size(Some(LogicalSize::new(780., 620.)))
            .map_err(|_| WINDOW)?;
        window
            .set_size(LogicalSize::new(
                1200f64.min(area.size.width as f64 / dpi),
                800f64.min(area.size.height as f64 / dpi - 44.),
            ))
            .map_err(|_| WINDOW)?;
        window.center().map_err(|_| WINDOW)?;
        let _ = window.set_focus();
        return Ok(());
    }
    let h = match mode {
        "mini" | "start" => 56.,
        "bar" | "return" => 84.,
        "reply" => 258.,
        _ => return Err(WINDOW),
    };
    if mode == "return" {
        if window.is_maximized().unwrap_or(false) {
            window.unmaximize().map_err(|_| WINDOW)?
        }
        window
            .set_min_size(None::<LogicalSize<f64>>)
            .map_err(|_| WINDOW)?;
        window.set_decorations(false).map_err(|_| WINDOW)?;
        window.set_resizable(false).map_err(|_| WINDOW)?;
    }

    let height = (h * dpi).round() as i32;
    let left = area.position.x;
    let top = area.position.y;
    let right = left + area.size.width as i32;
    let bottom = top + area.size.height as i32;
    let prefs = window
        .try_state::<crate::Store>()
        .and_then(|s| crate::control::display_preferences(window, &s).ok())
        .unwrap_or_default();
    let logical = if matches!(mode, "mini" | "start") {
        232.0_f64
    } else {
        prefs["width"].as_f64().unwrap_or(622.).clamp(590., 900.)
    }
    .min(area.size.width as f64 / dpi);
    let width = (logical * dpi).round() as i32;
    let initial = (
        match prefs["edge"].as_str() {
            Some("left") => left + 12,
            Some("right") => right - width - 12,
            _ => left + (right - left - width) / 2,
        },
        top + height + (12. * dpi) as i32,
    );
    let (x, y) = if mode == "start" {
        persisted_position(window, &monitor_id)
            .map(|(x, y)| (x, y + height))
            .unwrap_or(initial)
    } else if mode == "return" {
        if matches!(prefs["edge"].as_str(), Some("left" | "right")) {
            initial
        } else {
            persisted.unwrap_or(initial)
        }
    } else {
        let mid = pos.x + size.width as i32 / 2;
        let base = if pos.y + size.height as i32 / 2 < top + (bottom - top) / 2 {
            pos.y + height
        } else {
            pos.y + size.height as i32
        };
        (mid - width / 2, base)
    };
    let (x, y) = fit_dock((left, top, right, bottom), (width, height), (x, y));
    window
        .set_size(LogicalSize::new(logical, h))
        .map_err(|_| WINDOW)?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|_| WINDOW)?;
    dock_region(window, width, height, dpi)?;
    window.set_always_on_top(true).map_err(|_| WINDOW)?;
    Ok(())
}
#[tauri::command]
pub async fn transcribe(
    app: tauri::AppHandle,
    audio: String,
    auto: Option<bool>,
    preview: Option<bool>,
) -> Reply<String> {
    let _guard = WORKER.try_lock().map_err(|_| "Ses işleniyor.")?;
    if audio.len() > 1920060 {
        return Err(AUDIO);
    }
    let data = STANDARD.decode(audio).map_err(|_| AUDIO)?;
    if data.len() < 3244
        || data.len() > 1440044
        || data.len() % 2 != 0
        || &data[..4] != b"RIFF"
        || &data[8..16] != b"WAVEfmt "
        || data[16..36]
            != [
                16, 0, 0, 0, 1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0,
            ]
        || &data[36..40] != b"data"
        || data[4..8] != ((data.len() - 8) as u32).to_le_bytes()
        || data[40..44] != ((data.len() - 44) as u32).to_le_bytes()
    {
        return Err(AUDIO);
    }
    {
        let gpu = app
            .path()
            .resource_dir()
            .map_err(|_| AUDIO)?
            .join("engine/gpu");
        if let Ok(text) =
            crate::session::decode(gpu, &data[44..], preview == Some(true), auto == Some(true))
                .await
        {
            return if text.is_empty() {
                Err(AUDIO)
            } else {
                Ok(text)
            };
        }
    }
    let dir = app
        .path()
        .resource_dir()
        .map_err(|_| AUDIO)?
        .join("engine/voice");
    if !dir.join("whisper-cli.exe").is_file() || !dir.join("base.bin").is_file() {
        return Err("Whisper çalışmadı. Ayarlar → Mikrofon bölümünden CPU ses paketini indir. / Install the CPU voice pack from Settings → Microphone.");
    }
    let work = async {
        let mut child = Command::new(dir.join("whisper-cli.exe"))
            .current_dir(dir)
            .args([
                "-m",
                "base.bin",
                "-l",
                if auto == Some(true) { "auto" } else { "tr" },
                "-nt",
                "-np",
                "-ng",
                "-of",
                "transcript",
                "-f",
                "-",
            ])
            .creation_flags(0x08000000)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Yerel ses motoru bulunamadı.")?;
        child
            .stdin
            .take()
            .ok_or(AUDIO)?
            .write_all(&data)
            .await
            .map_err(|_| AUDIO)?;
        let output = child.wait_with_output().await.map_err(|_| AUDIO)?;
        let text = String::from_utf8(output.stdout)
            .map_err(|_| AUDIO)?
            .trim()
            .to_string();
        if !output.status.success() || text.is_empty() || text.len() > 6000 {
            return Err(AUDIO);
        }
        Ok(text)
    };
    timeout(Duration::from_secs(45), work)
        .await
        .unwrap_or(Err("Ses işleme süresi doldu."))
}

#[tauri::command]
pub fn frame_action(window: WebviewWindow, action: String) -> Reply<()> {
    match action.as_str() {
        "minimize" => window.minimize(),
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        _ => return Err(WINDOW),
    }
    .map_err(|_| WINDOW)
}

fn persisted_position(window: &WebviewWindow, monitor: &str) -> Option<(i32, i32)> {
    let store = window.try_state::<crate::Store>()?;
    let db = store.0.lock().ok()?;
    db.query_row(
        "SELECT x,y FROM dock WHERE name=?1",
        [format!("mini:{monitor}")],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .ok()
}
fn remember_dock(window: &WebviewWindow) -> Reply<()> {
    let display = window
        .current_monitor()
        .map_err(|_| WINDOW)?
        .ok_or(WINDOW)?;
    let name = display
        .name()
        .cloned()
        .unwrap_or_else(|| format!("{:?}", display.position()));
    let pos = window.outer_position().map_err(|_| WINDOW)?;
    let size = window.outer_size().map_err(|_| WINDOW)?;
    if (size.width as f64) < 300. * display.scale_factor() && !window.is_resizable().unwrap_or(true)
    {
        let store = window.state::<crate::Store>();
        let db = store.0.lock().map_err(|_| WINDOW)?;
        db.execute(
            "INSERT OR REPLACE INTO dock VALUES(?1,?2,?3)",
            rusqlite::params![format!("mini:{name}"), pos.x, pos.y],
        )
        .map_err(|_| WINDOW)?;
        return Ok(());
    }
    if size.height as f64 > 260. * display.scale_factor() || window.is_resizable().unwrap_or(true) {
        return Ok(());
    }
    let store = window.state::<crate::Store>();
    let db = store.0.lock().map_err(|_| WINDOW)?;
    db.execute(
        "INSERT OR REPLACE INTO dock VALUES(?1,?2,?3)",
        rusqlite::params![name, pos.x, pos.y.saturating_add(size.height as i32)],
    )
    .map_err(|_| WINDOW)?;
    Ok(())
}

fn fit_dock(
    (left, top, right, bottom): (i32, i32, i32, i32),
    (width, height): (i32, i32),
    (x, y): (i32, i32),
) -> (i32, i32) {
    (
        x.clamp(left, (right - width).max(left)),
        y.saturating_sub(height)
            .clamp(top, (bottom - height).max(top)),
    )
}
#[test]
fn display_bounds_and_dpi() {
    assert_eq!(
        fit_dock((-1920, -120, 0, 920), (900, 126), (300, 1200)),
        (-900, 794)
    );
    assert_eq!(
        fit_dock((0, 0, 2560, 1390), (1089, 147), (-1900, 80)),
        (0, 0)
    );
    assert_eq!(
        fit_dock((2560, 0, 4480, 1000), (590, 258), (2770, 920)),
        (2770, 662)
    );
    assert_eq!(fit_dock((0, 0, 480, 240), (590, 258), (100, 200)), (0, 0));
}

#[tauri::command]
pub fn voice_downloads() -> Reply<()> {
    let windows = std::env::var_os("SystemRoot").ok_or(AUDIO)?;
    std::process::Command::new(std::path::PathBuf::from(windows).join("explorer.exe"))
        .arg(concat!("https://github.com/ForgeLLC/talon/releases/tag/v", env!("CARGO_PKG_VERSION")))
        .spawn()
        .map(|_| ())
        .map_err(|_| "GitHub açılamadı.")
}
