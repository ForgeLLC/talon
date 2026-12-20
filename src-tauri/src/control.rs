use crate::{Reply, Store, DB};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};
use windows::{
    core::{factory, HSTRING},
    Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier},
    Win32::System::WinRT::IUserConsentVerifierInterop,
};
use windows_sys::Win32::System::StationsAndDesktops::{
    CloseDesktop, OpenInputDesktop, DESKTOP_SWITCHDESKTOP,
};

pub fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS options(id INTEGER PRIMARY KEY,value TEXT NOT NULL);
 INSERT OR IGNORE INTO options VALUES(1,'{}');
 CREATE TABLE IF NOT EXISTS dock_style(name TEXT PRIMARY KEY,width INTEGER,edge TEXT);
 CREATE TABLE IF NOT EXISTS dock(name TEXT PRIMARY KEY,x INTEGER,y INTEGER);
 CREATE TABLE IF NOT EXISTS spaces(name TEXT PRIMARY KEY,prefs TEXT NOT NULL,routing TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY,at INTEGER,host TEXT,kind TEXT);",
    )?;
    if !db.prepare("SELECT outcome FROM receipts LIMIT 0").is_ok() {
        db.execute(
            "ALTER TABLE receipts ADD COLUMN outcome TEXT NOT NULL DEFAULT 'İstek'",
            [],
        )?;
    }
    prune(db, &read(db).unwrap_or_default()).map_err(|_| rusqlite::Error::InvalidQuery)
}
pub fn read(db: &Connection) -> Reply<Value> {
    let raw: String = db
        .query_row("SELECT value FROM options WHERE id=1", [], |r| r.get(0))
        .map_err(|_| DB)?;
    serde_json::from_str(&raw).map_err(|_| DB)
}
#[tauri::command]
pub fn preferences(window: WebviewWindow, store: State<Store>) -> Reply<Value> {
    display_preferences(&window, &store)
}
fn display_id(window: &WebviewWindow) -> Reply<String> {
    let monitor = window.current_monitor().map_err(|_| DB)?.ok_or(DB)?;
    Ok(monitor
        .name()
        .cloned()
        .unwrap_or_else(|| format!("{:?}", monitor.position())))
}
pub fn display_preferences(window: &WebviewWindow, store: &Store) -> Reply<Value> {
    let id = display_id(window)?;
    let db = store.0.lock().map_err(|_| DB)?;
    let mut prefs = read(&db)?;
    if cfg!(debug_assertions) && prefs.get("language").is_none()
        && std::env::args().any(|arg| arg == "--test-memory")
    {
        prefs["language"] = json!("tr");
    }
    if let Ok((width, edge)) = db.query_row(
        "SELECT width,edge FROM dock_style WHERE name=?",
        [id],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
    ) {
        prefs["width"] = json!(width);
        prefs["edge"] = json!(edge);
    }
    Ok(prefs)
}
const HELLO: &str = "Windows Hello doğrulaması başarısız veya kullanılamıyor.";
pub async fn guard(window: &WebviewWindow, store: &Store, force: bool) -> Reply<()> {
    if !force && preferences_read(store)?["hello"] != true {
        return Ok(());
    }
    let handle = window.hwnd().map_err(|_| HELLO)?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let _apt = crate::screen::Apartment::new().map_err(|_| HELLO)?;
        let interop =
            factory::<UserConsentVerifier, IUserConsentVerifierInterop>().map_err(|_| HELLO)?;
        let op: windows_future::IAsyncOperation<UserConsentVerificationResult> = unsafe {
            interop.RequestVerificationForWindowAsync(
                windows::Win32::Foundation::HWND(handle as _),
                &HSTRING::from("Talon ayar değişikliğini onayla"),
            )
        }
        .map_err(|_| HELLO)?;
        if op.join().map_err(|_| HELLO)? == UserConsentVerificationResult::Verified {
            Ok(())
        } else {
            Err(HELLO)
        }
    })
    .await
    .map_err(|_| HELLO)?
}
pub fn preferences_read(store: &Store) -> Reply<Value> {
    read(&*store.0.lock().map_err(|_| DB)?)
}
#[tauri::command]
pub async fn set_preferences(
    window: WebviewWindow,
    store: State<'_, Store>,
    value: Value,
    dock_changed: bool,
) -> Reply<()> {
    let raw = value.to_string();
    if raw.len() > 64000 || !value["offline"].is_boolean() || !value["hello"].is_boolean() {
        return Err(DB);
    }
    let old = preferences_read(&store)?;
    if old["hello"] == true || value["hello"] == true {
        guard(&window, &store, true).await?;
    }
    let monitor = display_id(&window)?;
    let mut global = value.clone();
    global["width"] = old["width"].as_i64().unwrap_or(622).into();
    global["edge"] = old["edge"].as_str().unwrap_or("center").into();
    let updated = crate::bar::preferred(&value);
    if crate::bar::preferred(&old) != updated {
        crate::bar::rebind(updated)?;
    }
    let db = store.0.lock().map_err(|_| DB)?;
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    if dock_changed {
        let (Some(width @ 590..=900), Some(edge @ ("center" | "left" | "right"))) =
            (value["width"].as_i64(), value["edge"].as_str())
        else {
            return Err(DB);
        };
        tx.execute(
            "INSERT OR REPLACE INTO dock_style VALUES(?,?,?)",
            rusqlite::params![monitor, width, edge],
        )
        .map_err(|_| DB)?;
    }
    tx.execute(
        "UPDATE options SET value=? WHERE id=1",
        [global.to_string()],
    )
    .map_err(|_| DB)?;
    prune(&tx, &value)?;
    tx.commit().map_err(|_| DB)?;
    Ok(())
}
fn prune(db: &Connection, p: &Value) -> Reply<()> {
    let days = p["days"].as_i64().unwrap_or(7).clamp(0, 90);
    crate::job_journal::prune(db, p["space"].as_str().unwrap_or("personal"), days)?;
    db.execute("DELETE FROM receipts WHERE at<=unixepoch()-? OR id NOT IN (SELECT id FROM receipts ORDER BY id DESC LIMIT 500)",[days*86400]).map_err(|_|DB)?;
    Ok(())
}
#[tauri::command]
pub fn receipts(store: State<Store>) -> Reply<Vec<Value>> {
    let db = store.0.lock().map_err(|_| DB)?;
    prune(&db, &read(&db)?)?;
    let mut stmt = db
        .prepare("SELECT at,host,kind,outcome FROM receipts ORDER BY id DESC LIMIT 500")
        .map_err(|_| DB)?;
    let list=stmt.query_map([],|r|Ok(json!({"time":r.get::<_,i64>(0)?,"host":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"outcome":r.get::<_,String>(3)?}))).map_err(|_|DB)?;
    list.collect::<rusqlite::Result<Vec<_>>>().map_err(|_| DB)
}
pub fn authorize(
    db: &Connection,
    id: &str,
    config: &Value,
    request: &Value,
    refreshing: bool,
) -> Reply<Option<i64>> {
    let p = read(db)?;
    let u = tauri::Url::parse(config["url"].as_str().ok_or(DB)?).map_err(|_| DB)?;
    let host = u.host_str().ok_or(DB)?;
    if p["offline"] == true && (refreshing || !matches!(host, "127.0.0.1" | "[::1]" | "localhost"))
    {
        return Err("Çevrimdışı kilit açık. Yalnızca yerel sunucular kullanılabilir.");
    }
    if p["blocked"]
        .as_array()
        .is_some_and(|ids| ids.iter().any(|v| v == id))
    {
        return Err("Bu profilin izni kaldırıldı.");
    }
    let kind = if request["mode"] == "tts" {
        "Seslendirme metni"
    } else if request["audio"].is_string() {
        "Ses"
    } else if request["screen"]["image"].is_string() {
        "Görüntü ve metin"
    } else if request["screen"]["ocr"].is_string() {
        "Ekran metni"
    } else if request["mode"] == "computer" {
        "Not alanı"
    } else {
        "Metin"
    };
    if request["screen"].is_object() && p["captureEnabled"] == false {
        return Err("Ekran izni kapalı.");
    }
    if p["days"] != 0 {
        if refreshing {
            db.execute(
                "INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),?,?)",
                params!["oauth2.googleapis.com", "Yetki yenileme"],
            )
            .map_err(|_| DB)?;
        }
        db.execute(
            "INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),?,?)",
            params![host, kind],
        )
        .map_err(|_| DB)?;
        let id = db.last_insert_rowid();
        prune(db, &p)?;
        return Ok(Some(id));
    }
    Ok(None)
}
#[tauri::command]
pub fn on_battery() -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status) != 0 && status.ACLineStatus == 0 }
}
fn session_locked() -> bool {
    use windows_sys::Win32::System::RemoteDesktop::*;
    unsafe {
        let mut info = std::ptr::null_mut();
        let mut bytes = 0;
        if WTSQuerySessionInformationW(
            std::ptr::null_mut(),
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut info,
            &mut bytes,
        ) == 0
            || info.is_null()
        {
            return false;
        }
        let result = if bytes as usize >= std::mem::size_of::<WTSINFOEXW>() {
            let v = &*(info as *const WTSINFOEXW);
            v.Level == 1
                && (v.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32
                    || v.Data.WTSInfoExLevel1.SessionState == WTSDisconnected)
        } else {
            false
        };
        WTSFreeMemory(info.cast());
        result
    }
}
static SESSION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
const PAUSED: &str = "Windows oturumu değişti veya kilitli. İşlem durduruldu.";
fn desktop_unavailable() -> bool {
    unsafe {
        let d = OpenInputDesktop(0, 0, DESKTOP_SWITCHDESKTOP);
        if d.is_null() {
            return true;
        }
        CloseDesktop(d);
    }
    session_locked()
}
fn advance_session(epoch: u64, unavailable: bool) -> u64 {
    if (epoch & 1 != 0) != unavailable {
        epoch.wrapping_add(1)
    } else {
        epoch
    }
}
pub fn session_ticket() -> Reply<u64> {
    let epoch = SESSION.load(std::sync::atomic::Ordering::Acquire);
    if epoch & 1 != 0 || desktop_unavailable() {
        return Err(PAUSED);
    }
    Ok(epoch)
}
pub fn validate_session(ticket: u64) -> Reply<()> {
    if session_ticket()? != ticket {
        return Err(PAUSED);
    }
    Ok(())
}
#[test]
fn lock_invalidates_inflight_work_even_after_unlock() {
    let mut epoch = 0;
    for (locked, expected) in [
        (false, 0),
        (true, 1),
        (true, 1),
        (false, 2),
        (false, 2),
        (true, 3),
        (false, 4),
    ] {
        epoch = advance_session(epoch, locked);
        assert_eq!(epoch, expected);
    }
}
pub fn watch(window: WebviewWindow) {
    std::thread::spawn(move || {
        use tauri::Manager;
        let mut epoch = 0;
        let mut last = std::time::Instant::now();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(450));
            let unavailable = desktop_unavailable();
            let next = advance_session(epoch, unavailable);
            if next != epoch {
                SESSION.store(next, std::sync::atomic::Ordering::Release);
                epoch = next;
                if unavailable {
                    if let Some(job) = window.try_state::<crate::Job>() {
                        crate::stop(job)
                    }
                    crate::downloads::pause_download();
                    crate::screen::forget_frame();
                    let _ = window.eval("window.dispatchEvent(new Event('talon-lock'))");
                }
            }
            if last.elapsed().as_secs() >= 60 {
                if let Some(store) = window.try_state::<Store>() {
                    if let Ok(db) = store.0.lock() {
                        if let Ok(p) = read(&db) {
                            let _ = prune(&db, &p);
                        }
                    }
                }
                last = std::time::Instant::now();
            }
        }
    });
}

fn swap_space(db: &mut Connection, name: &str) -> Reply<Value> {
    if !matches!(name, "personal" | "work") {
        return Err(DB);
    }
    let tx = db.transaction().map_err(|_| DB)?;
    let mut value = read(&tx)?;
    let from = value["space"].as_str().unwrap_or("personal").to_owned();
    if name == from {
        return Ok(value);
    }
    let keys = [
        "pointerModel",
        "operation",
        "apps",
        "disabledTools",
        "allowedSite",
        "browser",
        "captureEnabled",
        "blocked",
        "speaker",
        "voiceName",
        "notes",
        "voice",
        "screen",
        "temporary",
    ];
    let mut saved = json!({});
    for key in keys {
        if let Some(v) = value.as_object_mut().ok_or(DB)?.remove(key) {
            saved[key] = v;
        }
    }
    tx.execute("INSERT OR REPLACE INTO spaces(name,prefs,routing) SELECT ?1,?2,json_group_object(role,profile) FROM routes",params![from,saved.to_string()]).map_err(|_|DB)?;
    tx.execute("DELETE FROM routes", []).map_err(|_| DB)?;
    use rusqlite::OptionalExtension;
    let prior: Option<(String, String)> = tx
        .query_row(
            "SELECT prefs,routing FROM spaces WHERE name=?",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| DB)?;
    if let Some((old, routing)) = prior {
        let old: Value = serde_json::from_str(&old).map_err(|_| DB)?;
        for key in keys {
            if let Some(v) = old.get(key) {
                value[key] = v.clone()
            }
        }
        tx.execute("INSERT INTO routes SELECT key,CASE WHEN value IN (SELECT id FROM profiles) THEN value ELSE '' END FROM json_each(?1)",[routing]).map_err(|_|DB)?;
    } else {
        value["browser"] = json!(false);
        value["captureEnabled"] = json!(false);
    }
    tx.execute("INSERT OR IGNORE INTO routes VALUES('chat','')", [])
        .map_err(|_| DB)?;
    value["space"] = json!(name);
    tx.execute(
        "UPDATE options SET value=?1 WHERE id=1",
        [value.to_string()],
    )
    .map_err(|_| DB)?;
    tx.commit().map_err(|_| DB)?;
    Ok(value)
}
#[tauri::command]
pub async fn switch_space(
    window: WebviewWindow,
    store: State<'_, Store>,
    name: String,
) -> Reply<Value> {
    guard(&window, &store, false).await?;
    let mut db = store.0.lock().map_err(|_| DB)?;
    swap_space(&mut db, &name)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn policies_and_spaces() {
        let mut db = Connection::open_in_memory().unwrap();
        setup(&db).unwrap();
        db.execute_batch("CREATE TABLE profiles(id TEXT);INSERT INTO profiles VALUES('abc');CREATE TABLE routes(role TEXT PRIMARY KEY,profile TEXT);INSERT INTO routes VALUES('chat','abc');").unwrap();
        db.execute(
            "UPDATE options SET value=?",
            [json!({"offline":true,"captureEnabled":true,"notes":["test"]}).to_string()],
        )
        .unwrap();
        let next = swap_space(&mut db, "work").unwrap();
        assert!(next["notes"].is_null());
        assert_eq!(next["captureEnabled"], false);
        let request = json!({"mode":"chat"});
        assert!(authorize(
            &db,
            "abc",
            &json!({"url":"https://example.org"}),
            &request,
            false
        )
        .is_err());
        assert!(authorize(
            &db,
            "abc",
            &json!({"url":"http://127.0.0.1:8000"}),
            &request,
            false
        )
        .is_ok());
        assert_eq!(swap_space(&mut db, "personal").unwrap()["notes"][0], "test");
        assert_eq!(
            db.query_row("SELECT profile FROM routes WHERE role='chat'", [], |r| {
                r.get::<_, String>(0)
            })
            .unwrap(),
            "abc"
        );
    }
}

#[tauri::command]
pub fn startup_ready(window: WebviewWindow) {
    if window.label() != "main" {
        return;
    }
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some("--verify-start") {
        return;
    }
    if let Some(id) = args
        .next()
        .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        use std::io::Write;
        let marker = std::env::temp_dir().join(format!("talon-ready-{id}"));
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(marker)
        {
            let _ = write!(f, "{}", std::process::id());
        }
    }
}

#[tauri::command]
pub fn focus_settings() -> Reply<()> {
    let base = std::env::var_os("SystemRoot").ok_or(DB)?;
    std::process::Command::new(std::path::PathBuf::from(base).join("explorer.exe"))
        .arg("ms-settings:quiethours")
        .spawn()
        .map_err(|_| "Ayarlar açılamadı.")?;
    Ok(())
}

fn focus_deadline(now: i64, end: i64) -> Reply<windows::Foundation::DateTime> {
    if end <= now || end > now.saturating_add(7200000) {
        return Err("Geçersiz odak süresi.");
    }
    let ticks = end
        .checked_add(11644473600000)
        .and_then(|v| v.checked_mul(10000))
        .ok_or("Geçersiz odak süresi.")?;
    Ok(windows::Foundation::DateTime {
        UniversalTime: ticks,
    })
}
#[test]
fn focus_duration_and_windows_ticks() {
    assert!(focus_deadline(60000, 60000).is_err());
    assert!(focus_deadline(0, 7200001).is_err());
    assert!(focus_deadline(0, 7200000).is_ok());
    assert_eq!(
        focus_deadline(0, 300000).unwrap().UniversalTime,
        116444739000000000
    );
}
#[tauri::command]
pub async fn focus_system(end: i64) -> Reply<()> {
    static CURRENT: std::sync::Mutex<Option<windows::UI::Shell::FocusSession>> =
        std::sync::Mutex::new(None);
    let fail = "Windows odak izni kullanılamıyor. Windows odak ayarlarından açabilirsin.";
    tauri::async_runtime::spawn_blocking(move || {
        let _apt = crate::screen::Apartment::new().map_err(|_| fail)?;
        let mut state = CURRENT.lock().map_err(|_| fail)?;
        if end == 0 {
            let session = state
                .as_ref()
                .ok_or("Talon tarafından başlatılmış Windows odağı yok.")?;
            session.End().map_err(|_| fail)?;
            *state = None;
            return Ok(());
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| fail)?
            .as_millis() as i64;
        let expires = focus_deadline(now, end)?;
        let mgr = windows::UI::Shell::FocusSessionManager::GetDefault().map_err(|_| fail)?;
        if mgr.IsFocusActive().map_err(|_| fail)? {
            return Err("Windows odak oturumu zaten açık.");
        }

        *state = Some(mgr.TryStartFocusSession2(expires).map_err(|_| fail)?);
        Ok(())
    })
    .await
    .map_err(|_| fail)?
}
