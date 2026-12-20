use crate::{control, screen, workflows, Reply, Store, DB};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{
    os::windows::fs::MetadataExt,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{State, WebviewWindow};
pub fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS routine(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);INSERT OR IGNORE INTO routine VALUES(1,'null');CREATE TABLE IF NOT EXISTS outcomes(id TEXT PRIMARY KEY,kind TEXT,at INTEGER DEFAULT(unixepoch()),done INTEGER DEFAULT 0);CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY,plan TEXT NOT NULL,at INTEGER DEFAULT(unixepoch()));CREATE TABLE IF NOT EXISTS watch(id INTEGER PRIMARY KEY CHECK(id=1),kind TEXT,value TEXT,prev TEXT,pending TEXT);CREATE TABLE IF NOT EXISTS reminders(id INTEGER PRIMARY KEY AUTOINCREMENT,space TEXT NOT NULL,kind TEXT NOT NULL,value TEXT NOT NULL,prev TEXT NOT NULL,pending TEXT NOT NULL,ready INTEGER NOT NULL DEFAULT 0,UNIQUE(space,kind,value));")?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS reminder_links(reminder INTEGER PRIMARY KEY,routine INTEGER NOT NULL,revision INTEGER NOT NULL); CREATE TRIGGER IF NOT EXISTS cleanup_links AFTER DELETE ON reminders BEGIN DELETE FROM reminder_links WHERE reminder=OLD.id;END;")?;
    let tx = db.unchecked_transaction()?;
    tx.execute("INSERT OR IGNORE INTO reminders(space,kind,value,prev,pending) SELECT COALESCE((SELECT json_extract(value,'$.space') FROM options WHERE id=1),'personal'),kind,value,prev,pending FROM watch",[])?;
    tx.execute("DELETE FROM watch", [])?;
    tx.commit()
}
fn space(db: &Connection) -> Reply<String> {
    let p = control::read(db)?;
    Ok(if p["space"] == "work" {
        "work"
    } else {
        "personal"
    }
    .into())
}
#[tauri::command]
pub fn routine_info(store: State<Store>) -> Reply<Value> {
    let db = store.0.lock().map_err(|_| DB)?;
    let mut q = db
        .prepare("SELECT id,at,plan FROM revisions ORDER BY id DESC")
        .map_err(|_| DB)?;
    let result=q.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"at":r.get::<_,i64>(1)?,"plan":r.get::<_,String>(2)?}))).map_err(|_|DB)?;
    let revisions = result
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| DB)?;
    let mut query = db
        .prepare("SELECT kind,value,id,ready,routine,revision FROM reminders LEFT JOIN reminder_links ON reminder=id WHERE space=?1 ORDER BY id DESC")
        .map_err(|_| DB)?;
    let watches = query
        .query_map([space(&db)?], |r| {
            Ok(json!([
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, bool>(3)?,
                r.get::<_, Option<i64>>(4)?,
                r.get::<_, Option<i64>>(5)?
            ]))
        })
        .map_err(|_| DB)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| DB)?;
    Ok(json!({"watch":watches.first(),"watches":watches,"revisions":revisions}))
}
fn probe(window: &WebviewWindow, store: &Store, kind: &str, value: &str) -> Reply<String> {
    let invalid = "Tetikleyiciyi ve erişim izinlerini denetle.";
    control::session_ticket()?;
    match kind {
        "time" | "skip" => {
            let secs = value.parse::<u64>().map_err(|_| invalid)?;
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| invalid)?
                .as_secs();
            Ok(if kind == "skip" && now > secs.saturating_add(60) {
                "2"
            } else if now >= secs {
                "1"
            } else {
                "0"
            }
            .into())
        }
        "window" | "appWindow" => {
            if control::preferences_read(store)?["captureEnabled"] != true {
                return Err(invalid);
            }
            let own = window.hwnd().map_err(|_| DB)?.0;
            let (key, title) = if kind == "appWindow" {
                let (key, title) = value.split_once('|').ok_or(invalid)?;
                if key.len() != 16 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(invalid);
                }
                (key, title)
            } else {
                ("", value)
            };
            Ok(if screen::windows(own).iter().any(|w| {
                screen::title(*w)
                    .to_lowercase()
                    .contains(&title.to_lowercase())
                    && (key.is_empty()
                        || crate::operation::identity_for(*w).is_ok_and(|v| v["key"] == key))
            }) {
                "1"
            } else {
                "0"
            }
            .into())
        }
        "folder" => {
            let folder = workflows::local_path(value)?;
            let mut entries = Vec::new();
            for (index, f) in std::fs::read_dir(folder).map_err(|_| invalid)?.enumerate() {
                if index >= 2000 {
                    return Err(invalid);
                }
                let f = f.map_err(|_| invalid)?;
                let meta = f.metadata().map_err(|_| invalid)?;
                if !meta.is_file() || meta.file_attributes() & 0x1400 != 0 {
                    continue;
                }
                let name = f.file_name().to_string_lossy().to_lowercase();
                if [".tmp", ".part", ".crdownload", ".download"]
                    .iter()
                    .any(|ext| name.ends_with(ext))
                {
                    continue;
                }
                use std::{
                    hash::{Hash, Hasher},
                    os::windows::fs::OpenOptionsExt,
                };
                if std::fs::OpenOptions::new()
                    .read(true)
                    .share_mode(1)
                    .open(f.path())
                    .is_err()
                {
                    return Err("Klasörde kullanımdaki dosya bekleniyor.");
                }
                let mut id = std::hash::DefaultHasher::new();
                name.hash(&mut id);
                entries.push((id.finish(), meta.len(), meta.last_write_time()));
            }
            entries.sort();
            serde_json::to_string(&entries).map_err(|_| invalid)
        }
        _ => Err(invalid),
    }
}
#[tauri::command]
pub async fn routine_watch(
    window: WebviewWindow,
    store: State<'_, Store>,
    kind: String,
    value: String,
    binding: Option<(i64, i64)>,
) -> Reply<()> {
    if window.label() != "main" || value.len() > 512 {
        return Err(DB);
    }
    control::session_ticket()?;
    let scope = space(&*store.0.lock().map_err(|_| DB)?)?;
    if matches!(kind.as_str(), "off" | "remove" | "consume") {
        let db = store.0.lock().map_err(|_| DB)?;
        if space(&db)? != scope {
            return Err(DB);
        }
        if kind == "off" {
            db.execute("DELETE FROM reminders WHERE space=?1", [scope])
                .map_err(|_| DB)?;
        } else {
            let id = value.parse::<i64>().map_err(|_| DB)?;
            let count = if kind == "remove" {
                db.execute(
                    "DELETE FROM reminders WHERE id=?1 AND space=?2",
                    rusqlite::params![id, scope],
                )
            } else {
                db.execute(
                    "UPDATE reminders SET ready=0 WHERE id=?1 AND space=?2 AND ready=1",
                    rusqlite::params![id, scope],
                )
            }
            .map_err(|_| DB)?;
            if count != 1 {
                return Err("Koşul artık etkin değil.");
            }
        }
        return Ok(());
    }
    if value.trim().is_empty() {
        return Err(DB);
    }
    control::guard(&window, &store, false).await?;
    let baseline = probe(&window, &store, &kind, &value)?;
    if matches!(kind.as_str(), "time" | "skip") && baseline != "0" {
        return Err("Gelecek bir saat seç.");
    }
    let db = store.0.lock().map_err(|_| DB)?;
    if space(&db)? != scope {
        return Err(DB);
    }
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    if tx.execute("INSERT OR IGNORE INTO reminders(space,kind,value,prev,pending) SELECT ?1,?2,?3,?4,'' WHERE (SELECT count(*) FROM reminders WHERE space=?1)<8",rusqlite::params![scope,kind,value,baseline]).map_err(|_|DB)?!=1{
        return Err("Bu koşul zaten var veya sekiz koşul sınırına ulaşıldı.")
    }
    if let Some((id, revision)) = binding {
        let row = tx.last_insert_rowid();
        if tx.execute("INSERT INTO reminder_links SELECT ?1,id,revision FROM named_routines WHERE id=?2 AND space=?3 AND revision=?4",rusqlite::params![row,id,scope,revision]).map_err(|_|DB)?!=1{return Err("Seçilen rutin değişmiş. Yeniden seç.")}
    }
    tx.commit().map_err(|_| DB)
}
#[tauri::command]
pub async fn routine_tick(window: WebviewWindow, store: State<'_, Store>) -> Reply<Value> {
    if window.label() != "main" {
        return Err(DB);
    }
    let ticket = control::session_ticket()?;
    let (scope, items) = {
        let db = store.0.lock().map_err(|_| DB)?;
        let scope = space(&db)?;
        let mut query=db.prepare("SELECT id,kind,value,prev,pending FROM reminders WHERE space=?1 AND ready=0 AND (kind NOT IN ('time','skip') OR prev='0') ORDER BY id LIMIT 8").map_err(|_|DB)?;
        let items = query
            .query_map([&scope], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })
            .map_err(|_| DB)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|_| DB)?;
        (scope, items)
    };
    let mut failed = false;
    for (id, kind, value, prev, pending) in items {
        control::validate_session(ticket)?;
        let Ok(current) = probe(&window, &store, &kind, &value) else {
            failed = true;
            continue;
        };
        let mut hit = current != prev && current == "1";
        let mut next = current.as_str();
        let mut wait = "";
        if kind == "folder" && current != prev {
            if pending == current {
                hit = new_entry(&prev, &current)
            } else {
                wait = &current;
                next = &prev
            }
        }
        if next != prev || wait != pending {
            let db = store.0.lock().map_err(|_| DB)?;
            db.execute("UPDATE reminders SET prev=?1,pending=?2,ready=?3 WHERE id=?4 AND space=?5 AND prev=?6 AND pending=?7 AND ready=0",rusqlite::params![next,wait,hit,id,scope,prev,pending]).map_err(|_|DB)?;
        }
    }
    control::validate_session(ticket)?;
    let db = store.0.lock().map_err(|_| DB)?;
    if space(&db)? != scope {
        return Ok(Value::Null);
    }
    use rusqlite::OptionalExtension;
    let ready=db.query_row("SELECT id,kind,value,routine,revision FROM reminders LEFT JOIN reminder_links ON reminder=id WHERE space=?1 AND ready=1 ORDER BY id LIMIT 1",[&scope],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"kind":r.get::<_,String>(1)?,"value":r.get::<_,String>(2)?,"space":scope,"routine":r.get::<_,Option<i64>>(3)?,"revision":r.get::<_,Option<i64>>(4)?}))).optional().map_err(|_|DB)?;
    if ready.is_none() && failed {
        return Err("Koşul denetlenemedi. İzinleri ve klasörü kontrol et.");
    }
    Ok(ready.unwrap_or(Value::Null))
}
#[tauri::command]
pub async fn resource_action(window: WebviewWindow, action: String, model: String) -> Reply<Value> {
    use std::process::Stdio;
    use tokio::{io::AsyncWriteExt, process::Command};
    let err = "Yerel Ollama hizmeti veya ACPI sıcaklık sensörü kullanılamıyor.";
    if window.label() != "main"
        || !matches!(
            action.as_str(),
            "memory" | "list" | "load" | "unload" | "temperature"
        )
        || model.len() > 160
        || !model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_:/".contains(&b))
    {
        return Err(err);
    }
    let ticket = control::session_ticket()?;
    if action == "memory" {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut info = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if unsafe { GlobalMemoryStatusEx(&mut info) } == 0 {
            return Err("RAM bilgisi alınamadı.");
        }
        return Ok(json!(info.ullAvailPhys / 1048576));
    }
    let ps = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(err)?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut child = Command::new(ps)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("power.ps1"),
        ])
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| err)?;
    child
        .stdin
        .take()
        .ok_or(err)?
        .write_all(
            json!({"action":action,"model":model})
                .to_string()
                .as_bytes(),
        )
        .await
        .map_err(|_| err)?;
    let result = tokio::time::timeout(std::time::Duration::from_secs(60), child.wait_with_output())
        .await
        .map_err(|_| err)?
        .map_err(|_| err)?;
    control::validate_session(ticket)?;
    if !result.status.success() || result.stdout.len() > 32000 {
        return Err(err);
    }
    serde_json::from_slice(&result.stdout).map_err(|_| err)
}

#[tauri::command]
pub fn outcomes(
    window: WebviewWindow,
    store: State<Store>,
    op: String,
    id: String,
    kind: String,
) -> Reply<Value> {
    if window.label() != "main" {
        return Err(DB);
    }
    let db = store.0.lock().map_err(|_| DB)?;
    db.execute(
        "DELETE FROM outcomes WHERE done=1 AND at<unixepoch()-10",
        [],
    )
    .map_err(|_| DB)?;
    if op == "list" {
        let mut statement = db
            .prepare("SELECT id,kind,at FROM outcomes WHERE done=0 ORDER BY at DESC LIMIT 100")
            .map_err(|_| DB)?;
        let entries=statement.query_map([],|r|Ok(json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"at":r.get::<_,i64>(2)?}))).map_err(|_|DB)?.collect::<rusqlite::Result<Vec<_>>>().map_err(|_|DB)?;
        return Ok(json!(entries));
    }
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) || kind.len() > 64 {
        return Err(DB);
    }
    match op.as_str() {
        "hold" => {
            if db
                .execute(
                    "INSERT OR IGNORE INTO outcomes(id,kind) VALUES(?1,?2)",
                    rusqlite::params![id, kind],
                )
                .map_err(|_| DB)?
                == 0
            {
                return Err("İşlem zaten başlatıldı. Sonucu kontrol et. Belirsiz işlemler Ayarlar → Otomasyon bölümünde.");
            }
        }
        "done" => {
            db.execute(
                "UPDATE outcomes SET done=1,at=unixepoch() WHERE id=?1",
                [id],
            )
            .map_err(|_| DB)?;
        }
        "clear" => {
            db.execute(
                "DELETE FROM outcomes WHERE done=0 AND id=?1 AND at<unixepoch()-30",
                [id],
            )
            .map_err(|_| DB)?;
        }
        _ => return Err(DB),
    }
    Ok(Value::Null)
}

fn new_entry(prev: &str, current: &str) -> bool {
    type Entries = Vec<(u64, u64, u64)>;
    let (Ok(old), Ok(now)) = (
        serde_json::from_str::<Entries>(prev),
        serde_json::from_str::<Entries>(current),
    ) else {
        return false;
    };
    now.iter()
        .any(|v| old.binary_search_by_key(&v.0, |x| x.0).is_err())
}
#[test]
fn trigger_replacement() {
    assert!(new_entry("[[1,2,3]]", "[[2,2,3]]"));
    assert!(!new_entry("[[1,2,3]]", "[[1,4,5]]"));
    assert!(!new_entry("1-345", "[[1,4,5]]"));
}
