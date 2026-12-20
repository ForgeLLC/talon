use crate::{Reply, Store};
use serde_json::{json, Value};
use std::{
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{State, WebviewWindow};
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};

static BUSY: AtomicBool = AtomicBool::new(false);
struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}
const ERROR: &str =
    "Windows işlemi tamamlanamadı. Uygulamanın izinlerini ve yanıt durumunu denetle.";
const SCRIPT: &str = include_str!("desktop.ps1");
fn valid(op: &str, arg: &str) -> bool {
    matches!(
        op,
        "windows"
            | "capabilities"
            | "write"
            | "focus"
            | "bookmark"
            | "return"
            | "activate"
            | "recover"
            | "pin"
            | "controls"
            | "locate"
            | "invoke"
            | "ready"
            | "scroll"
            | "grid"
            | "icon"
            | "store"
            | "launch"
            | "open"
            | "settings"
            | "printers"
            | "retry"
            | "disk"
            | "startup"
            | "performance"
            | "restart"
            | "usb"
            | "eject"
            | "volume"
            | "sessions"
            | "route"
            | "locks"
            | "folder"
            | "dropcheck"
    ) && arg.len() <= 4096
        && !arg.chars().any(|c| c.is_control())
}
pub async fn perform(
    window: WebviewWindow,
    store: State<'_, Store>,
    op: String,
    arg: String,
    param: String,
    pin: Option<bool>,
    mark: Option<[u32; 2]>,
) -> Reply<Value> {
    use std::os::windows::ffi::OsStrExt;
    let epoch = crate::control::session_ticket()?;
    if window.label() != "main" || !valid(&op, &arg) || param.len() > 4096 {
        return Err(ERROR);
    }
    let policy = crate::control::preferences_read(&store)?;
    let passive = crate::operation::desk_mode(&policy, &op)?;
    if op == "restart" && arg == "release" {
        restart::set(&window, false).await?;
        return Ok(json!({"note":"Yeniden başlatma koruması kapalı.","rows":[]}));
    }
    if policy["captureEnabled"] == false {
        return Err("Masaüstü incelemesi için İzinler bölümünde ekran erişimini açıp kaydet.");
    }
    let days = policy["days"].as_i64().unwrap_or(7).clamp(0, 90);
    if matches!(op.as_str(), "controls" | "capabilities") {
        let db = store.0.lock().map_err(|_| ERROR)?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS desk_caps(app TEXT,version TEXT,details TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(app,version))").map_err(|_| ERROR)?;
        db.execute(
            "DELETE FROM desk_caps WHERE ?1=0 OR at<unixepoch()-86400*?1",
            [days],
        )
        .map_err(|_| ERROR)?;
        if op == "capabilities" {
            let mut query = db.prepare("SELECT app,version,details,datetime(at,'unixepoch','localtime') FROM desk_caps ORDER BY at DESC LIMIT 300").map_err(|_| ERROR)?;
            let rows = query.query_map([], |row| {
                let app: String = row.get(0)?;
                let version: String = row.get(1)?;
                let details: String = row.get(2)?;
                let time: String = row.get(3)?;
                Ok(json!({"id":format!("{app}/{version}"),"name":format!("{app} · {version}"),"details":format!("{details} · {time}")}))
            }).map_err(|_| ERROR)?.collect::<Result<Vec<_>,_>>().map_err(|_| ERROR)?;
            let note = if days == 0 {
                "Geçmiş kapalı. Yetenek haritası saklanmıyor."
            } else {
                "Her sürümün son görünür komutları. Kayıt eklemek için bir pencereyi incele."
            };
            return Ok(json!({"note":note,"rows":rows}));
        }
    }
    if matches!(op.as_str(), "open" | "launch")
        && (policy["offline"] == true
            || policy["disabledTools"]
                .as_array()
                .is_some_and(|v| !v.is_empty()))
    {
        return Err("Çevrimdışı kilit veya araç kısıtlaması açık.");
    }
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("Bekleyen Windows işleminin tamamlanmasını bekle.");
    }
    let _guard = Guard;
    let root = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(ERROR)?);
    let ps = root.join(r"System32\WindowsPowerShell\v1.0");
    let (common, tools) = SCRIPT.split_once("# desktop-tools").ok_or(ERROR)?;
    let (system, windows) = tools.split_once("# window-tools").ok_or(ERROR)?;
    let drop_script;
    let script = if op == "dropcheck" {
        drop_script = format!("{common}\n{}", include_str!("desktop-drop.ps1"));
        &drop_script
    } else {
        let sys = matches!(
            op.as_str(),
            "settings"
                | "store"
                | "launch"
                | "open"
                | "folder"
                | "printers"
                | "retry"
                | "disk"
                | "startup"
                | "performance"
                | "restart"
                | "usb"
                | "eject"
                | "locks"
                | "volume"
                | "sessions"
                | "route"
        );
        drop_script = if sys {
            format!("{common}{system}")
        } else {
            window_script(common, windows, &op)?
        };
        &drop_script
    };
    if script.encode_utf16().count() + ps.as_os_str().encode_wide().count() > 32000 {
        return Err(ERROR);
    }
    let input =
        serde_json::to_vec(&json!({"op":op,"mark":mark,"arg":arg,"param":param,"pin":pin.unwrap_or(false)&&!passive,"passive":passive,"owner":std::process::id()}))
            .map_err(|_| ERROR)?;
    let mut child = Command::new(ps.join("powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-NoLogo",
            "-Command",
            script,
        ])
        .current_dir(root.join("System32"))
        .env("PSModulePath", ps.join("Modules"))
        .env(
            "PATH",
            std::env::join_paths([root.join("System32"), root.clone(), ps]).map_err(|_| ERROR)?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| ERROR)?;
    child
        .stdin
        .take()
        .ok_or(ERROR)?
        .write_all(&input)
        .await
        .map_err(|_| ERROR)?;
    let result=timeout(Duration::from_secs(40),async {
        let done=child.wait_with_output();
        tokio::pin!(done);
        loop {
            tokio::select! {
                out=&mut done=>return out.map_err(|_| ERROR),
                _=tokio::time::sleep(Duration::from_millis(300))=>{crate::control::validate_session(epoch)?;}
            }
        }
    }).await.map_err(|_|"Windows zaman aşımı. Tekrarlamadan önce sonucu denetle.")??;
    crate::control::validate_session(epoch)?;
    if !result.status.success() || result.stdout.len() > 2_000_000 {
        return Err(ERROR);
    }
    let mut response: Value = serde_json::from_slice(&result.stdout).map_err(|_| ERROR)?;
    if op == "restart" && !passive && arg == "protect" {
        let risk = response["blocked"].as_bool().ok_or(ERROR)? || param == "busy";
        restart::set(&window, risk).await?;
        let message = if risk {
            "Risk algılandı. Talon normal kapanışı ve yeniden başlatmayı en fazla 10 dakika erteleyecek. Windows'ta zorla devam etmek korumayı geçersiz kılar."
        } else {
            "Engel saptanmadı. Koruma kapalı. Açık belgeleri ayrıca kontrol et."
        };
        response["note"] = json!(message);
    }
    if op == "controls" && days > 0 {
        if let (Some(app), Some(version), Some(summary)) = (
            response["app"].as_str(),
            response["version"].as_str(),
            response["summary"].as_str(),
        ) {
            let db = store.0.lock().map_err(|_| ERROR)?;
            db.execute(
                "INSERT OR REPLACE INTO desk_caps VALUES(?1,?2,?3,unixepoch())",
                rusqlite::params![app, version, summary],
            )
            .map_err(|_| ERROR)?;
        }
    }
    if op == "disk" {
        let db = store.0.lock().map_err(|_| ERROR)?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS desk_space(folder TEXT PRIMARY KEY,bytes INTEGER NOT NULL,at INTEGER NOT NULL)").map_err(|_|ERROR)?;
        db.execute(
            "DELETE FROM desk_space WHERE ?1=0 OR at<unixepoch()-86400*?1",
            [days],
        )
        .map_err(|_| ERROR)?;
        if let Some(rows) = response["rows"].as_array_mut() {
            for row in rows.iter_mut() {
                let folder = row["id"].as_str().ok_or(ERROR)?.to_owned();
                let size = row["bytes"].as_i64().ok_or(ERROR)?;
                if days > 0 {
                    if let Ok(old) = db.query_row(
                        "SELECT bytes FROM desk_space WHERE folder=?1",
                        [&folder],
                        |r| r.get::<_, i64>(0),
                    ) {
                        row["growth"] = json!(size - old);
                    }
                    db.execute(
                        "INSERT OR REPLACE INTO desk_space VALUES(?1,?2,unixepoch())",
                        rusqlite::params![folder, size],
                    )
                    .map_err(|_| ERROR)?;
                }
            }
            rows.sort_by_key(|v| std::cmp::Reverse(v["growth"].as_i64().unwrap_or_default()));
        }
    }
    Ok(response)
}
#[test]
fn desktop_boundary() {
    assert!(valid("controls", "12:41"));
    assert!(!valid("script", ""));
    assert!(!valid("open", "abc\0def"));
    let (common, parts) = SCRIPT.split_once("# desktop-tools").unwrap();
    for part in parts.split("# window-tools") {
        assert!(common.encode_utf16().count() + part.encode_utf16().count() < 31500);
    }
    assert!(valid("route", "1|2"));
    assert!(valid("locks", "D:|abc"));
}

fn window_script(common: &str, windows: &str, op: &str) -> Reply<String> {
    if !matches!(op, "invoke" | "write") {
        return Ok(format!("{common}{windows}"));
    }
    let (head, rest) = windows.split_once("# window-list-start").ok_or(ERROR)?;
    let (_, tail) = rest.split_once("# window-list-end").ok_or(ERROR)?;
    let (start, rest) = tail.split_once("# move-start").ok_or(ERROR)?;
    let (_, end) = rest
        .split_once("# move-end")
        .ok_or(ERROR)?;
    let guard = include_str!("desktop-intervention.ps1");
    let api = if op == "invoke" {
        include_str!("desktop-api.ps1")
    } else {
        ""
    };
    Ok(
        format!("{common}\n{guard}\n{head}{start}{end}")
            .replace("# application-api", api)
            .replace("#ci\n", "checkIntervention\n")
            .replace("#ci\r\n", "checkIntervention\r\n"),
    )
}

mod restart {
    use super::*;
    use std::{cell::Cell, time::Instant};
    use windows_sys::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{WM_NCDESTROY, WM_QUERYENDSESSION},
    };
    type Proc = unsafe extern "system" fn(HWND, u32, usize, isize, usize, usize) -> isize;
    #[link(name = "comctl32")]
    extern "system" {
        fn SetWindowSubclass(h: HWND, handler: Proc, id: usize, data: usize) -> i32;
        fn RemoveWindowSubclass(h: HWND, handler: Proc, id: usize) -> i32;
        fn DefSubclassProc(h: HWND, msg: u32, w: usize, l: isize) -> isize;
    }
    #[link(name = "user32")]
    extern "system" {
        fn ShutdownBlockReasonCreate(h: HWND, reason: *const u16) -> i32;
        fn ShutdownBlockReasonDestroy(h: HWND) -> i32;
    }
    thread_local! {
        static UNTIL:Cell<Option<Instant>>=const{Cell::new(None)};
    }
    fn should_defer(flags: isize, until: Option<Instant>) -> bool {
        flags == 0 && until.is_some_and(|t| Instant::now() < t)
    }
    unsafe fn release(h: HWND) {
        if UNTIL.take().is_some() {
            ShutdownBlockReasonDestroy(h);
            RemoveWindowSubclass(h, handle, 1);
        }
    }
    unsafe extern "system" fn handle(
        h: HWND,
        msg: u32,
        w: usize,
        l: isize,
        _id: usize,
        _data: usize,
    ) -> isize {
        if msg == WM_NCDESTROY {
            release(h);
        }
        if msg == WM_QUERYENDSESSION && should_defer(l, UNTIL.get()) {
            return 0;
        }
        DefSubclassProc(h, msg, w, l)
    }
    unsafe fn change(h: HWND, until: Option<Instant>) -> bool {
        release(h);
        if let Some(deadline) = until {
            let reason:Vec<u16>="Talon · Açık belge, aktarım veya bekleyen görev var. Denetleyip korumayı kaldırın.\0".encode_utf16().collect();
            if SetWindowSubclass(h, handle, 1, 0) == 0 {
                return false;
            }
            if ShutdownBlockReasonCreate(h, reason.as_ptr()) == 0 {
                RemoveWindowSubclass(h, handle, 1);
                return false;
            }
            UNTIL.set(Some(deadline));
        }
        true
    }
    pub(super) async fn set(window: &WebviewWindow, enabled: bool) -> Reply<()> {
        let id = window.hwnd().map_err(|_| ERROR)?.0 as usize;
        let until = enabled.then(|| Instant::now() + Duration::from_secs(600));
        let (tx, rx) = tokio::sync::oneshot::channel();
        window
            .run_on_main_thread(move || {
                if tx.is_closed() {
                    return;
                }
                let ok = unsafe { change(id as HWND, until) };
                if tx.send(ok).is_err() && enabled {
                    unsafe { release(id as HWND) }
                }
            })
            .map_err(|_| ERROR)?;
        if !timeout(Duration::from_secs(3), rx)
            .await
            .map_err(|_| ERROR)?
            .map_err(|_| ERROR)?
        {
            return Err(ERROR);
        }
        if let Some(deadline) = until {
            let app = window.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep_until(deadline.into()).await;
                let _ = app.run_on_main_thread(move || {
                    if UNTIL.get() == Some(deadline) {
                        unsafe { release(id as HWND) }
                    }
                });
            });
        }
        Ok(())
    }
    #[test]
    fn shutdown_policy() {
        let future = Some(Instant::now() + Duration::from_secs(5));
        assert!(should_defer(0, future));
        for flag in [1, 0x40000000, 0x80000000u32 as isize] {
            assert!(!should_defer(flag, future))
        }
        assert!(!should_defer(0, None));
        assert!(!should_defer(0, Some(Instant::now())));
    }
}
#[test]
fn app_script_bound() {
    let (common, tools) = SCRIPT.split_once("# desktop-tools").unwrap();
    let (_, windows) = tools.split_once("# window-tools").unwrap();
    let script = window_script(common, windows, "invoke").unwrap();
    assert!(script.encode_utf16().count() < 31500);
    assert!(!script.contains("#ci"));
    assert!(script.contains("checkIntervention"));
    assert!(script.contains("Shell.Application"));
    assert!(!script.contains("# application-api"));
}
