use crate::Reply;
use std::{
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::Duration,
};
use tauri::{
    window::Color, AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::GetWindowRect};
static READY: AtomicBool = AtomicBool::new(false);
static SEQ: AtomicU64 = AtomicU64::new(0);
const ERROR: &str = "İşaretçi başlatılamadı.";
#[tauri::command]
pub fn pointer_ready(window: WebviewWindow) {
    if window.label() == "pointer" {
        READY.store(true, Ordering::Release)
    }
}
fn overlay(app: &AppHandle) -> Reply<WebviewWindow> {
    let window = if let Some(existing) = app.get_webview_window("pointer") {
        existing
    } else {
        READY.store(false, Ordering::Release);
        let cursor =
            WebviewWindowBuilder::new(app, "pointer", WebviewUrl::App("pointer.html".into()))
                .title("Talon İşaretçi")
                .inner_size(360., 220.)
                .transparent(true)
                .background_color(Color(0, 0, 0, 0))
                .decorations(false)
                .shadow(false)
                .resizable(false)
                .devtools(false)
                .skip_taskbar(true)
                .always_on_top(true)
                .focused(false)
                .focusable(false)
                .visible(false)
                .build()
                .map_err(|_| ERROR)?;
        cursor.set_ignore_cursor_events(true).map_err(|_| ERROR)?;
        cursor
    };
    for _ in 0..80 {
        if READY.load(Ordering::Acquire) {
            break;
        }
        std::thread::sleep(Duration::from_millis(15))
    }
    if !READY.load(Ordering::Acquire) {
        return Err(ERROR);
    }
    Ok(window)
}
pub fn point(app: &AppHandle, action: &str, x: i32, y: i32) -> Reply<()> {
    let window = overlay(app)?;
    window
        .set_size(tauri::LogicalSize::new(360., 220.))
        .map_err(|_| ERROR)?;
    let seq = SEQ.fetch_add(1, Ordering::AcqRel) + 1;
    let size = window.outer_size().map_err(|_| ERROR)?;
    window
        .set_position(PhysicalPosition::new(
            x - size.width as i32 / 2,
            y - size.height as i32 / 2,
        ))
        .map_err(|_| ERROR)?;
    window.show().map_err(|_| ERROR)?;
    let label = serde_json::to_string(action).map_err(|_| ERROR)?;
    window
        .eval(format!(
            "window.dispatchEvent(new CustomEvent('point',{{detail:{label}}}))"
        ))
        .map_err(|_| ERROR)?;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1420)).await;
        if SEQ.load(Ordering::Acquire) == seq {
            let _ = window.hide();
        }
    });
    Ok(())
}
pub fn gesture(app: &AppHandle, h: HWND, action: &str) {
    let mut r = Default::default();
    if unsafe { GetWindowRect(h, &mut r) } == 0 {
        return;
    }
    let (x, y) = match action {
        "back" | "forward" | "refresh" => (0.09, 0.09),
        "next" | "previous" | "new" => (0.4, 0.045),
        "up" | "home" => (0.77, 0.31),
        _ => (0.77, 0.64),
    };
    let _ = point(
        app,
        action,
        r.left + ((r.right - r.left) as f32 * x) as i32,
        r.top + ((r.bottom - r.top) as f32 * y) as i32,
    );
}

use crate::{control, screen};
use std::{sync::Mutex, time::Instant};
use windows_sys::Win32::{
    Foundation::{POINT, RECT},
    Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    },
    UI::WindowsAndMessaging::{
        GetAncestor, GetCursorPos, IsIconic, MessageBoxW, WindowFromPoint, GA_ROOT, IDYES,
        MB_DEFBUTTON2, MB_YESNO,
    },
};
const STALE: &str = "Görüntü veya hedef değişti. Tekrar incele.";
const DENY:&str="Yalnızca sabitlenmiş Windows Hesap Makinesi, Not Defteri veya Paint penceresindeki görünür düğmeler etkinleştirilebilir.";
#[derive(Clone)]
struct Frame {
    key: String,
    area: [i32; 4],
    session: u64,
    detail: bool,
    tiles: Tiles,
    title: String,
    id: u64,
    time: Instant,
}
static LAST: Mutex<Option<Frame>> = Mutex::new(None);
pub(crate) fn forget_target() {
    if let Ok(mut last) = LAST.lock() {
        *last = None;
    }
}
static IDS: AtomicU64 = AtomicU64::new(0);
#[derive(Default, Clone)]
pub(crate) struct Tiles {
    width: usize,
    height: usize,
    cells: Vec<u64>,
}
impl Tiles {
    const SIZE: usize = 32;
    pub(crate) fn build(data: &[u8], width: usize, height: usize) -> Self {
        use std::hash::{DefaultHasher, Hasher};
        let mut cells =
            Vec::with_capacity(width.div_ceil(Self::SIZE) * height.div_ceil(Self::SIZE));
        for y in (0..height).step_by(Self::SIZE) {
            for x in (0..width).step_by(Self::SIZE) {
                let mut h = DefaultHasher::new();
                for row in y..(y + Self::SIZE).min(height) {
                    let offset = (row * width + x) * 4;
                    h.write(&data[offset..offset + (width - x).min(Self::SIZE) * 4]);
                }
                cells.push(h.finish());
            }
        }
        Self {
            width,
            height,
            cells,
        }
    }
    fn matches(&self, next: &Self, rect: [i64; 4]) -> bool {
        let [l, t, r, b] = rect;
        if self.width != next.width
            || self.height != next.height
            || l < 0
            || t < 0
            || r <= l
            || b <= t
            || r > self.width as i64
            || b > self.height as i64
        {
            return false;
        }
        let stride = self.width.div_ceil(Self::SIZE);
        let first = (l as usize).saturating_sub(32) / Self::SIZE;
        let last = (r as usize + 32).min(self.width).div_ceil(Self::SIZE);
        ((t as usize).saturating_sub(32) / Self::SIZE
            ..(b as usize + 32).min(self.height).div_ceil(Self::SIZE))
            .all(|y| {
                let range = y * stride + first..y * stride + last;
                self.cells[range.clone()] == next.cells[range]
            })
    }
}
#[test]
fn target_tiles() {
    let mut raw = vec![0; 301 * 259 * 4];
    let base = Tiles::build(&raw, 301, 259);
    raw[0] = 1;
    let newer = Tiles::build(&raw, 301, 259);
    assert!(base.matches(&newer, [220, 205, 301, 259]));
    assert!(!base.matches(&newer, [12, 10, 16, 30]));
    assert!(!base.matches(&newer, [-1, 90, 12, 100]));
    assert!(!base.matches(&newer, [42, 42, 46, 50]));
}
pub(crate) fn bounds(m: HMONITOR, h: HWND) -> Reply<[i32; 4]> {
    let mut rect = RECT::default();
    unsafe {
        if h.is_null() {
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(m, &mut info) == 0 {
                return Err(STALE);
            }
            rect = info.rcMonitor
        } else if IsIconic(h) != 0 || GetWindowRect(h, &mut rect) == 0 {
            return Err(STALE);
        }
    }
    let w = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    if w < 1 || height < 1 || i64::from(w) * i64::from(height) > 35_000_000 {
        return Err(STALE);
    }
    Ok([rect.left, rect.top, w, height])
}
pub(crate) fn remember(
    m: HMONITOR,
    h: HWND,
    area: [i32; 4],
    session: u64,
    detail: bool,
    tiles: Tiles,
) -> Reply<u64> {
    let id = IDS.fetch_add(1, Ordering::Relaxed) + 1;
    let key = if h.is_null() {
        screen::monitor_key(m)
    } else {
        screen::window_key(h)
    };
    *LAST.lock().map_err(|_| ERROR)? = Some(Frame {
        key,
        area,
        session,
        detail,
        tiles,
        title: if h.is_null() {
            String::new()
        } else {
            screen::title(h)
        },
        id,
        time: Instant::now(),
    });
    Ok(id)
}
fn source(own: HWND, f: &Frame) -> Reply<(HMONITOR, HWND)> {
    control::validate_session(f.session)?;
    if f.time.elapsed() > Duration::from_secs(90) {
        return Err(STALE);
    }
    let h = if f.key.starts_with("w:") {
        screen::windows(own)
            .into_iter()
            .find(|h| screen::window_key(*h) == f.key)
            .ok_or(STALE)?
    } else {
        std::ptr::null_mut()
    };
    let m = if h.is_null() {
        screen::monitors()
            .into_iter()
            .find(|m| screen::monitor_key(*m) == f.key)
            .ok_or(STALE)?
    } else {
        unsafe { MonitorFromWindow(h, MONITOR_DEFAULTTOPRIMARY) }
    };
    if bounds(m, h)? != f.area {
        return Err(STALE);
    }
    Ok((m, h))
}
fn allowed(h: HWND) -> bool {
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::GetWindowThreadProcessId,
    };
    unsafe {
        let mut id = 0;
        GetWindowThreadProcessId(h, &mut id);
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
        if p.is_null() {
            return false;
        }
        let mut path = [0u16; 1024];
        let mut size = 1024;
        let ok = QueryFullProcessImageNameW(p, 0, path.as_mut_ptr(), &mut size);
        CloseHandle(p);
        if ok == 0 {
            return false;
        }
        let path = String::from_utf16_lossy(&path[..size as usize]).to_ascii_lowercase();
        let system = std::env::var("SystemRoot")
            .unwrap_or_default()
            .to_ascii_lowercase();
        let programs = std::env::var("ProgramFiles")
            .unwrap_or_default()
            .to_ascii_lowercase();
        !system.is_empty()
            && !programs.is_empty()
            && ["notepad.exe", "mspaint.exe", "calculatorapp.exe"]
                .iter()
                .any(|n| {
                    path == format!(r"{system}\system32\{n}")
                        || (path.starts_with(&format!(r"{programs}\windowsapps\microsoft."))
                            && path.ends_with(&format!(r"\{n}")))
                })
    }
}
fn activate(
    window: &WebviewWindow,
    f: &Frame,
    x: i32,
    y: i32,
    expected: Option<&str>,
) -> Reply<()> {
    use windows::Win32::{
        System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        UI::Accessibility::*,
    };
    let own = window.hwnd().map_err(|_| ERROR)?.0;
    let (m, h) = source(own, f)?;
    if h.is_null() || !allowed(h) {
        return Err(DENY);
    }
    let _apt = screen::Apartment::new().map_err(|_| DENY)?;
    let ui: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }
        .map_err(|_| DENY)?;
    let hit = || -> Reply<(IUIAutomationElement, String, [i64; 4], String)> {
        if crate::operation::mode(window)? != "drive" {
            return Err(DENY);
        }
        if source(own, f)?.1 != h
            || control::preferences_read(&window.state::<crate::Store>())?["captureEnabled"] != true
        {
            return Err(STALE);
        }
        if screen::title(h) != f.title {
            return Err(STALE);
        }
        unsafe {
            if GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) != h {
                return Err(STALE);
            }
            let element = ui
                .ElementFromPoint(windows::Win32::Foundation::POINT { x, y })
                .map_err(|_| DENY)?;
            if element.CurrentControlType().map_err(|_| DENY)? != UIA_ButtonControlTypeId
                || element.CurrentIsPassword().map_err(|_| DENY)?.as_bool()
                || element.CurrentIsOffscreen().map_err(|_| DENY)?.as_bool()
                || !element.CurrentIsEnabled().map_err(|_| DENY)?.as_bool()
            {
                return Err(DENY);
            }
            let label = element.CurrentName().map_err(|_| DENY)?.to_string();
            if label.trim().is_empty() || label.len() > 160 || label.chars().any(char::is_control) {
                return Err(DENY);
            }
            let rect = element.CurrentBoundingRectangle().map_err(|_| STALE)?;
            if x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom {
                return Err(STALE);
            }
            let [ox, oy, _, _] = f.area;
            let region = [
                i64::from(rect.left) - i64::from(ox),
                i64::from(rect.top) - i64::from(oy),
                i64::from(rect.right) - i64::from(ox),
                i64::from(rect.bottom) - i64::from(oy),
            ];
            let mut tiles = Tiles::default();
            screen::capture(
                m,
                h,
                true,
                if f.detail { 3840 } else { 1920 },
                false,
                Some(&mut tiles),
            )?;
            if !f.tiles.matches(&tiles, region)
                || source(own, f)?.1 != h
                || screen::title(h) != f.title
            {
                return Err(STALE);
            }
            let automation_id = element
                .CurrentAutomationId()
                .map_err(|_| STALE)?
                .to_string();
            Ok((element, label, region, automation_id))
        }
    };
    let (first, name, area, identity) = hit()?;
    if let Some(label) = expected {
        if label != name
            || !matches!(
                label,
                "Ayarlar"
                    | "Settings"
                    | "Görünüm"
                    | "View"
                    | "Genel"
                    | "General"
                    | "Yardım"
                    | "Help"
                    | "Menü"
                    | "Menu"
                    | "Geri"
                    | "Back"
                    | "Ara"
                    | "Search"
            )
        {
            return Err("Düğme adı değişti veya görsel gezinme kapsamı dışında.");
        }
    }
    let message: Vec<_> = format!(
        "“{name}” düğmesini bir kez etkinleştir?\nOnaydan sonra fareyi oynatırsan işlem durur."
    )
    .encode_utf16()
    .chain([0])
    .collect();
    let title: Vec<_> = "Talon · Düğme onayı".encode_utf16().chain([0]).collect();
    if unsafe {
        MessageBoxW(
            own,
            message.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_DEFBUTTON2,
        )
    } != IDYES
    {
        return Err("İptal edildi.");
    }
    let mark = screen::last_input()?;
    let mut start = POINT::default();
    if unsafe { GetCursorPos(&mut start) } == 0 {
        return Err(STALE);
    }
    let still = || -> Reply<()> {
        if screen::last_input()? != mark {
            return Err("Kullanıcı girişi algılandı. İşlem durdu.");
        }
        let mut now = POINT::default();
        if unsafe { GetCursorPos(&mut now) } == 0 || start.x != now.x || start.y != now.y {
            return Err("Fare hareketi algılandı. İşlem durdu.");
        }
        Ok(())
    };
    for _ in 0..24 {
        std::thread::sleep(Duration::from_millis(15));
        still()?;
    }
    let (second, label, current, control_id) = hit()?;
    unsafe {
        if name != label
            || area != current
            || identity != control_id
            || !ui
                .CompareElements(&first, &second)
                .map_err(|_| STALE)?
                .as_bool()
        {
            return Err(STALE);
        }
        let invoke: IUIAutomationInvokePattern = second
            .GetCurrentPatternAs(UIA_InvokePatternId)
            .map_err(|_| DENY)?;
        still()?;
        control::validate_session(f.session)?;
        invoke
            .Invoke()
            .map_err(|_| "Sonuç belirsiz. Düğmeyi tekrar çalıştırmadan önce kontrol et.")
    }
}
#[tauri::command]
pub async fn annotate(
    window: WebviewWindow,
    kind: String,
    points: Vec<f64>,
    label: Option<String>,
    ticket: u64,
    expected: Option<String>,
) -> Reply<()> {
    if window.label() != "main" {
        return Err(ERROR);
    }
    if kind == "clear" {
        SEQ.fetch_add(1, Ordering::AcqRel);
        if let Some(w) = window.app_handle().get_webview_window("pointer") {
            let _ = w.hide();
            let _ = w.eval("window.dispatchEvent(new Event('clearDrawing'))");
        }
        return Ok(());
    }
    let session = control::session_ticket()?;
    if control::preferences_read(&window.state::<crate::Store>())?["captureEnabled"] != true {
        return Err("Ekran iznini açın.");
    }
    if !matches!(
        kind.as_str(),
        "arrow" | "circle" | "box" | "line" | "point" | "activate" | "pen" | "text"
    ) || (kind == "pen" && (!(4..=1024).contains(&points.len()) || points.len() % 2 != 0))
        || (kind != "pen" && points.len() != 4)
        || (matches!(kind.as_str(), "pen" | "text") && ticket == 0)
        || (kind == "text"
            && !label.as_ref().is_some_and(|s| {
                !s.trim().is_empty() && s.chars().count() <= 96 && !s.chars().any(char::is_control)
            }))
        || (kind != "text" && label.is_some())
        || points.iter().any(|v| !(0.0..=1.0).contains(v))
    {
        return Err(ERROR);
    }
    let initial_seq = SEQ.load(Ordering::Acquire);
    tauri::async_runtime::spawn_blocking(move || {
        let own = window.hwnd().map_err(|_| ERROR)?.0;
        let (area, monitor, locked) = if ticket == 0 {
            if kind == "activate" {
                return Err(DENY);
            }
            let monitor =
                unsafe { MonitorFromWindow(screen::target(own), MONITOR_DEFAULTTOPRIMARY) };
            (
                bounds(monitor, std::ptr::null_mut())?,
                monitor,
                std::ptr::null_mut(),
            )
        } else {
            let f = {
                let mut last = LAST.lock().map_err(|_| STALE)?;
                if last.as_ref().map(|f| f.id) != Some(ticket) {
                    return Err(STALE);
                }
                last.take().ok_or(STALE)?
            };
            let (m, h) = source(own, &f)?;
            if !h.is_null() && screen::title(h) != f.title {
                return Err(STALE);
            }
            if kind == "activate" {
                let [x, y, w, h] = f.area;
                return activate(
                    &window,
                    &f,
                    x + (points[0] * w as f64).floor().min((w - 1) as f64) as i32,
                    y + (points[1] * h as f64).floor().min((h - 1) as f64) as i32,
                    expected.as_deref(),
                );
            }
            (f.area, m, h)
        };
        let w = overlay(window.app_handle())?;
        let seq = initial_seq.wrapping_add(1);
        SEQ.compare_exchange(initial_seq, seq, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| STALE)?;
        let [x, y, width, height] = area;
        w.hide().map_err(|_| ERROR)?;
        w.set_position(PhysicalPosition::new(x, y))
            .map_err(|_| ERROR)?;
        w.set_size(tauri::PhysicalSize::new(width as u32, height as u32))
            .map_err(|_| ERROR)?;
        let payload = serde_json::json!({"kind":kind,"points":points,"label":label});
        w.eval(format!(
            "window.dispatchEvent(new CustomEvent('drawing',{{detail:{payload}}}))"
        ))
        .map_err(|_| ERROR)?;
        control::validate_session(session)?;
        if bounds(monitor, locked)? != area || SEQ.load(Ordering::Acquire) != seq {
            return Err(STALE);
        }
        let foreground =
            unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as usize;
        let anchor = if locked.is_null() {
            foreground
        } else {
            locked as usize
        };
        let title = screen::title(anchor as HWND);
        let (monitor, locked) = (monitor as usize, locked as usize);
        w.show().map_err(|_| ERROR)?;
        if SEQ.load(Ordering::Acquire) != seq {
            let _ = w.hide();
            return Err(STALE);
        }
        tauri::async_runtime::spawn(async move {
            for _ in 0..30 {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if SEQ.load(Ordering::Acquire) != seq {
                    return;
                }
                let current =
                    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }
                        as usize;
                if current != foreground
                    || control::validate_session(session).is_err()
                    || bounds(monitor as HMONITOR, locked as HWND).ok() != Some(area)
                    || screen::title(anchor as HWND) != title
                {
                    break;
                }
            }
            if SEQ.load(Ordering::Acquire) == seq {
                let _ = w.hide();
                let _ = w.eval("window.dispatchEvent(new Event('clearDrawing'))");
            }
        });
        Ok(())
    })
    .await
    .map_err(|_| ERROR)?
}

#[tauri::command]
pub fn calibrate(
    window: WebviewWindow,
    store: tauri::State<'_, crate::Store>,
    profile: String,
    model: String,
    confidence: f64,
    correct: Option<bool>,
) -> Reply<(u32, u32)> {
    use rusqlite::params;
    control::session_ticket()?;
    let p = control::preferences_read(&store)?;
    if window.label() != "main"
        || p["captureEnabled"] != true
        || p["pointerModel"].as_str() != Some(&profile)
        || !(0.7..=1.0).contains(&confidence)
        || model.len() > 500
        || profile.len() > 160
    {
        return Err(DENY);
    }
    let space = p["space"].as_str().unwrap_or("personal");
    let db = store.0.lock().map_err(|_| ERROR)?;
    let current: String = db
        .query_row(
            "SELECT json_extract(config,'$.model') FROM profiles WHERE id=?1",
            [&profile],
            |r| r.get(0),
        )
        .map_err(|_| ERROR)?;
    if current != model {
        return Err(STALE);
    }
    let band = if confidence >= 0.9 {
        9
    } else if confidence >= 0.8 {
        8
    } else {
        7
    };
    db.execute_batch("CREATE TEMP TABLE IF NOT EXISTS pointer_feedback(space TEXT,profile TEXT,model TEXT,band INTEGER,hits INTEGER,n INTEGER,PRIMARY KEY(space,profile,model,band))").map_err(|_|ERROR)?;
    if let Some(hit) = correct {
        db.execute("INSERT INTO pointer_feedback VALUES(?1,?2,?3,?4,?5,1) ON CONFLICT(space,profile,model,band) DO UPDATE SET hits=hits+excluded.hits,n=n+1 WHERE n<100000",params![space,profile,model,band,hit]).map_err(|_|ERROR)?;
    }
    db.query_row("SELECT COALESCE(SUM(hits),0),COALESCE(SUM(n),0) FROM pointer_feedback WHERE space=?1 AND profile=?2 AND model=?3 AND band=?4",params![space,profile,model,band],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|ERROR)
}
