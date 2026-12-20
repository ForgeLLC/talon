use crate::{Reply, Store, DB};
use serde_json::{json, Value};
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Component, Path},
};
use tauri::State;

#[tauri::command]
pub fn workflow_load(store: State<Store>) -> Reply<Value> {
    let db = store.0.lock().map_err(|_| DB)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS routine(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);INSERT OR IGNORE INTO routine VALUES(1,'null');").map_err(|_|DB)?;
    let data: String = db
        .query_row("SELECT data FROM routine WHERE id=1", [], |row| row.get(0))
        .map_err(|_| DB)?;
    serde_json::from_str(&data).map_err(|_| DB)
}

#[tauri::command]
pub fn workflow_save(store: State<Store>, data: Value, expected: Option<Value>) -> Reply<()> {
    let version = data["plan"].to_string();
    let data = data.to_string();
    if data.len() > 16384 {
        return Err("Akış sınırı aşıldı.");
    }
    let db = store.0.lock().map_err(|_| DB)?;
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    if let Some(prior) = expected {
        let current: String = tx
            .query_row("SELECT data FROM routine WHERE id=1", [], |row| row.get(0))
            .map_err(|_| DB)?;
        if serde_json::from_str::<Value>(&current).map_err(|_| DB)? != prior {
            return Err("Akış başka bir işlem tarafından değiştirildi. Yeniden açın.");
        }
    }
    tx.execute("INSERT INTO revisions(plan) SELECT ?1 WHERE coalesce((SELECT plan FROM revisions ORDER BY id DESC LIMIT 1),'')<>?1",[version]).map_err(|_|DB)?;
    tx.execute("DELETE FROM revisions WHERE id NOT IN (SELECT id FROM revisions ORDER BY id DESC LIMIT 30)",[]).map_err(|_|DB)?;
    if tx
        .execute("UPDATE routine SET data=?1 WHERE id=1", [data])
        .map_err(|_| DB)?
        != 1
    {
        return Err(DB);
    }
    tx.commit().map_err(|_| DB)
}

const INVALID: &str =
    "Sabit diskteki yerel bir klasörün tam yolunu girin. Bağlantı ve ağ yolları desteklenmez.";
#[link(name = "kernel32")]
extern "system" {
    fn GetDriveTypeW(root: *const u16) -> u32;
}
pub(crate) fn local_path(folder: &str) -> Reply<&Path> {
    let bytes = folder.as_bytes();
    if !(4..=512).contains(&bytes.len())
        || !bytes[0].is_ascii_alphabetic()
        || &bytes[1..3] != b":\\"
        || folder[3..].contains([':', '/'])
    {
        return Err(INVALID);
    }
    let root = [bytes[0] as u16, 58, 92, 0];
    if unsafe { GetDriveTypeW(root.as_ptr()) } != 3 {
        return Err(INVALID);
    }
    let mut current = std::path::PathBuf::new();
    let path = Path::new(folder);
    for part in path.components() {
        current.push(part.as_os_str());
        match part {
            Component::Normal(_) => {
                let info = current.symlink_metadata().map_err(|_| INVALID)?;
                if !info.is_dir() || info.file_attributes() & 0x400 != 0 {
                    return Err(INVALID);
                }
            }
            Component::Prefix(_) | Component::RootDir => (),
            _ => return Err(INVALID),
        }
    }
    if path.parent().is_none() {
        return Err(INVALID);
    }
    Ok(path)
}
fn plan(folder: String) -> Reply<Value> {
    let path = local_path(&folder)?;
    let mut rows: Vec<Value> = Vec::new();
    let mut names: std::collections::HashMap<String, usize> = Default::default();
    let mut skipped = 0;
    let mut todo = vec![path.to_path_buf()];
    let mut seen = 0;
    while let Some(dir) = todo.pop() {
        let Ok(files) = fs::read_dir(&dir) else {
            if dir == path {
                return Err(INVALID);
            }
            skipped += 1;
            continue;
        };
        for file in files {
            seen += 1;
            if seen > 20000 {
                return Err("20.000 öğe sınırını aştın. Daha küçük bir klasör seç.");
            }
            let Ok(entry) = file else {
                skipped += 1;
                continue;
            };
            let Ok(metadata) = entry.metadata() else {
                skipped += 1;
                continue;
            };
            let source = entry.path();
            if metadata.file_attributes() & 0x406 != 0 || source.as_os_str().len() > 1024 {
                skipped += 1;
                continue;
            }
            if metadata.is_dir() {
                todo.push(source);
                continue;
            }
            if !metadata.is_file() {
                skipped += 1;
                continue;
            }
            let Some(name) = source.file_name().and_then(|v| v.to_str()) else {
                skipped += 1;
                continue;
            };
            let group = match source
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "pdf" | "doc" | "docx" | "xlsx" | "pptx" | "txt" | "md" | "csv" => "Belgeler",
                "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" => "Görseller",
                "mp4" | "avi" | "webm" | "mp3" | "wav" | "m4a" => "Medya",
                "zip" | "7z" | "rar" | "tar" | "gz" => "Arşivler",
                _ => "Diğer",
            };
            let target = path.join(group);
            if source.parent() == Some(target.as_path()) {
                skipped += 1;
                continue;
            }
            let original = source
                .strip_prefix(path)
                .map_err(|_| INVALID)?
                .to_str()
                .ok_or(INVALID)?;
            let duplicate = names.insert(format!("{group}/{name}").to_lowercase(), rows.len());
            if let Some(previous) = duplicate {
                rows[previous]["conflict"] = json!(true)
            }
            let mut conflict = duplicate.is_some();
            match target.symlink_metadata() {
                Ok(m) => {
                    conflict |= !m.is_dir()
                        || m.file_attributes() & 0x400 != 0
                        || !matches!(target.join(name).symlink_metadata(),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
                }
                Err(e) => conflict |= e.kind() != std::io::ErrorKind::NotFound,
            }
            rows.push(json!({"group":group,"name":name,"original":original,"bytes":metadata.len(),"modified":metadata.last_write_time().to_string(),"conflict":conflict}));
        }
    }
    rows.sort_by(|a, b| a["original"].as_str().cmp(&b["original"].as_str()));
    Ok(json!({"rows":rows,"skipped":skipped}))
}
#[tauri::command]
pub async fn file_plan(folder: String) -> Reply<Value> {
    tauri::async_runtime::spawn_blocking(move || plan(folder))
        .await
        .map_err(|_| INVALID)?
}

#[tauri::command]
pub async fn move_planned(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    folder: String,
    selected: Value,
) -> Reply<()> {
    crate::operation::require_normal(&store)?;
    crate::control::guard(&window, &store, false).await?;
    crate::operation::require_normal(&store)?;
    tauri::async_runtime::spawn_blocking(move || move_single(folder, selected))
        .await
        .map_err(|_| INVALID)?
}
fn move_single(folder: String, selected: Value) -> Reply<()> {
    let preview = plan(folder.clone())?;
    if selected["conflict"] != false
        || !preview["rows"]
            .as_array()
            .ok_or(INVALID)?
            .contains(&selected)
    {
        return Err("Plan değişti veya çakışma var. Önizlemeyi yenile.");
    }
    let root = local_path(&folder)?;
    let source = root.join(selected["original"].as_str().ok_or(INVALID)?);
    let target = root.join(selected["group"].as_str().ok_or(INVALID)?);
    if !target.exists() {
        fs::create_dir(&target).map_err(|_| INVALID)?;
    }
    local_path(target.to_str().ok_or(INVALID)?)?;
    local_path(source.parent().and_then(Path::to_str).ok_or(INVALID)?)?;
    let dest = target.join(selected["name"].as_str().ok_or(INVALID)?);
    use std::os::windows::ffi::OsStrExt;
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let (a, b) = (wide(&source), wide(&dest));
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileW(existing: *const u16, new_path: *const u16) -> i32;
    }
    if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } == 0 {
        return Err("Dosya taşınamadı. Var olan dosyanın üzerine yazılmaz.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_plan_rejects_remote_and_relative_inputs() {
        for folder in [r"\\host\share", r"..\klasör", r"C:\", r"\\?\C:\folder"] {
            assert!(local_path(folder).is_err());
        }
    }

    #[test]
    fn nested_plan_and_confirmed_move() -> std::io::Result<()> {
        let dir = std::env::temp_dir().join(format!("talon-nested-{}", std::process::id()));
        fs::create_dir(&dir)?;
        let nested = dir.join("alt");
        fs::create_dir(&nested)?;
        fs::write(nested.join("örnek.txt"), "test")?;
        let key = dir.to_string_lossy().into_owned();
        let row = plan(key.clone()).unwrap()["rows"][0].clone();
        move_single(key.clone(), row.clone()).unwrap();
        assert!(move_single(key, row).is_err());
        let target = dir.join("Belgeler").join("örnek.txt");
        assert_eq!(fs::read_to_string(&target)?, "test");
        fs::remove_file(target)?;
        fs::remove_dir(dir.join("Belgeler"))?;
        fs::remove_dir(nested)?;
        fs::remove_dir(dir)
    }
    #[test]
    fn plan_detects_collision_without_moving() -> std::io::Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "talon-preview-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir)?;
        let docs = dir.join("Belgeler");
        fs::create_dir(&docs)?;
        fs::write(dir.join("not.txt"), "yeni")?;
        fs::write(docs.join("not.txt"), "eski")?;
        let preview = plan(dir.to_string_lossy().into_owned()).unwrap();
        assert_eq!(preview["rows"][0]["conflict"], true);
        assert_eq!(fs::read_to_string(dir.join("not.txt"))?, "yeni");
        assert_eq!(fs::read_to_string(docs.join("not.txt"))?, "eski");
        fs::remove_file(dir.join("not.txt"))?;
        fs::remove_file(docs.join("not.txt"))?;
        fs::remove_dir(docs)?;
        fs::remove_dir(dir)
    }
}

#[tauri::command]
pub fn try_alias(store: State<Store>, text: String) -> Reply<bool> {
    let prefs = crate::control::preferences_read(&store)?;
    if text.len() > 180 {
        return Ok(false);
    }
    let norm = |value: &str| {
        value
            .trim()
            .trim_end_matches(['.', '!', '?'])
            .replace('İ', "i")
            .replace('I', "ı")
            .to_lowercase()
    };
    let name = norm(&text);
    if let Some(values) = prefs["apps"].as_array() {
        for a in values {
            let alias = norm(a["alias"].as_str().unwrap_or(""));
            if alias.is_empty() || !matches!(name.as_str(),v if v==alias||v==format!("{alias} aç"))
            {
                continue;
            }
            let tool = a["tool"].as_str().ok_or(INVALID)?;
            if tool == "site" {
                return Err("Web adresleri yalnızca onaylı akıştan açılabilir.");
            }
            dispatch(&store, tool, false)?;
            return Ok(true);
        }
    }
    Ok(false)
}
#[tauri::command]
pub fn run_tool(store: State<Store>, tool: String) -> Reply<()> {
    dispatch(&store, &tool, true)
}
pub fn dispatch(store: &Store, tool: &str, workflow: bool) -> Reply<()> {
    crate::operation::require_normal(store)?;
    let p = crate::control::preferences_read(store)?;
    let fail = "Araç izni kapalı. Ayarlar → İzinler bölümünü kontrol et.";
    let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(INVALID)?);
    if p["disabledTools"]
        .as_array()
        .is_some_and(|v| v.iter().any(|t| t == tool))
    {
        return Err(fail);
    }
    let binary = match tool {
        "calc" => system.join("System32/calc.exe"),
        "notepad" => system.join("System32/notepad.exe"),
        "paint" => system.join("System32/mspaint.exe"),
        "explorer" => system.join("explorer.exe"),
        "chrome" | "edge" | "site" => {
            if p["browser"] == false {
                return Err(fail);
            }
            let relative = if tool == "chrome" {
                "Google/Chrome/Application/chrome.exe"
            } else {
                "Microsoft/Edge/Application/msedge.exe"
            };
            ["ProgramFiles", "ProgramFiles(x86)"]
                .iter()
                .filter_map(std::env::var_os)
                .map(|v| std::path::PathBuf::from(v).join(relative))
                .find(|v| v.is_file())
                .ok_or("Tarayıcı kurulu değil.")?
        }
        _ => return Err(fail),
    };
    let mut cmd = std::process::Command::new(binary);
    if tool == "site" {
        if !workflow || p["offline"] == true {
            return Err(fail);
        }
        let u = tauri::Url::parse(p["allowedSite"].as_str().ok_or(fail)?).map_err(|_| fail)?;
        if u.scheme() != "https"
            || u.path() != "/"
            || u.port().is_some()
            || u.query().is_some()
            || u.fragment().is_some()
            || u.password().is_some()
            || !u.username().is_empty()
        {
            return Err(fail);
        }
        cmd.arg(u.as_str());
        let db = store.0.lock().map_err(|_| DB)?;
        if p["days"] != 0 {
            db.execute(
                "INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),?1,'Tarayıcıda açma')",
                [u.host_str().ok_or(fail)?],
            )
            .map_err(|_| DB)?;
        }
    }
    cmd.spawn().map_err(|_| "Uygulama başlatılamadı.")?;
    Ok(())
}
#[tauri::command]
pub async fn routine_library(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    action: String,
    id: i64,
    version: i64,
    data: Value,
) -> Reply<Value> {
    let ticket = crate::control::session_ticket()?;
    if window.label() != "main"
        || id < 0
        || version < 0
        || !matches!(action.as_str(), "list" | "save" | "delete")
    {
        return Err(DB);
    }
    crate::control::guard(&window, &store, false).await?;
    crate::control::validate_session(ticket)?;
    let db = store.0.lock().map_err(|_| DB)?;
    let p = crate::control::read(&db)?;
    if p["temporary"] == true {
        return Err("Geçici sohbette rutin kitaplığı kapalı.");
    }
    let space = p["space"].as_str().unwrap_or("personal");
    manage_library(&db, space, &action, id, version, &data)
}

fn manage_library(
    db: &rusqlite::Connection,
    space: &str,
    action: &str,
    id: i64,
    version: i64,
    data: &Value,
) -> Reply<Value> {
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS named_routines(id INTEGER PRIMARY KEY AUTOINCREMENT,space TEXT NOT NULL,revision INTEGER NOT NULL,body BLOB NOT NULL);").map_err(|_|DB)?;
    let ctx = format!("talon:routines:{space}");
    let conflict = "Kayıt değişti veya kitaplık doldu. Listeyi yenile.";
    if action == "save" {
        let raw = serde_json::to_vec(data).map_err(|_| DB)?;
        if raw.len() > 16000
            || !data["name"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 64)
        {
            return Err("Rutin adı veya boyutu geçersiz.");
        }
        let body = crate::drafts::protect(&raw, &ctx, true)?;
        let changed=if id==0{
        tx.execute("INSERT INTO named_routines(space,revision,body) SELECT ?1,1,?2 WHERE (SELECT COUNT(*) FROM named_routines WHERE space=?1)<50",rusqlite::params![space,body])
      }else{
        tx.execute("UPDATE named_routines SET body=?,revision=revision+1 WHERE space=? AND id=? AND revision=?",rusqlite::params![body,space,id,version])
      }.map_err(|_|DB)?;
        if changed != 1 {
            return Err(conflict);
        }
    } else if action == "delete"
        && tx
            .execute(
                "DELETE FROM named_routines WHERE space=? AND id=? AND revision=?",
                rusqlite::params![space, id, version],
            )
            .map_err(|_| DB)?
            != 1
    {
        return Err(conflict);
    }
    let mut result = vec![];
    {
        let mut query=tx.prepare("SELECT id,revision,body FROM named_routines WHERE space=? ORDER BY id DESC LIMIT 50").map_err(|_|DB)?;
        let mut rows = query.query([space]).map_err(|_| DB)?;
        while let Some(row) = rows.next().map_err(|_| DB)? {
            let bytes: Vec<u8> = row.get(2).map_err(|_| DB)?;
            let item: Value = serde_json::from_slice(&crate::drafts::protect(&bytes, &ctx, false)?)
                .map_err(|_| DB)?;
            result.push(json!({"id":row.get::<_,i64>(0).map_err(|_|DB)?,"version":row.get::<_,i64>(1).map_err(|_|DB)?,"data":item}));
        }
    }
    tx.commit().map_err(|_| DB)?;
    Ok(Value::Array(result))
}
#[test]
fn named_library_conflict() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    let run = |space, action, id, version| {
        manage_library(&db, space, action, id, version, &json!({"name":"İncele"}))
    };
    assert_eq!(run("a", "save", 0, 0).unwrap()[0]["data"]["name"], "İncele");
    assert_eq!(run("b", "list", 0, 0).unwrap(), json!([]));
    assert_eq!(run("a", "save", 1, 1).unwrap()[0]["version"], 2);
    assert!(run("a", "delete", 1, 1).is_err());
    assert_eq!(run("a", "delete", 1, 2).unwrap(), json!([]));
}
