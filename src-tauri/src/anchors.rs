use crate::{control, drafts, workflows, Reply, Store, DB};
use rusqlite::params;
use std::{
    fs::OpenOptions,
    io::Write,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
use tauri::{State, WebviewWindow};
const ERR:&str="Sabit diskte normal bir belge seçin. Bağlantılar, çevrimiçi dosyalar ve 16 MiB üzeri belgeler desteklenmez.";
fn document(value: &str) -> Reply<&Path> {
    if value.len() > 512
        || value.chars().any(|v| v.is_control())
        || value.chars().skip(2).any(|v| matches!(v, ':' | '/'))
    {
        return Err(ERR);
    }
    let path = Path::new(value);
    workflows::local_path(path.parent().and_then(Path::to_str).ok_or(ERR)?)?;
    if !matches!(
        path.extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "txt" | "pdf" | "png" | "jpg" | "jpeg" | "docx" | "pptx" | "xlsx" | "csv" | "md"
    ) {
        return Err(ERR);
    }
    let meta = path.symlink_metadata().map_err(|_| ERR)?;
    if !meta.is_file() || meta.file_attributes() & 0x1400 != 0 || meta.len() > 16777216 {
        return Err(ERR);
    }
    Ok(path)
}
fn place(source: &str, reference: &str, write: bool) -> Reply<String> {
    let from = document(source)?;
    let target = document(reference)?
        .parent()
        .ok_or(ERR)?
        .join(from.file_name().ok_or(ERR)?);
    if target.try_exists().map_err(|_| ERR)? {
        return Err("Bu adda bir dosya var. Üzerine yazılmadı.");
    }
    if write {
        let mut handle = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .custom_flags(0x00200000)
            .open(from)
            .map_err(|_| ERR)?;
        let info = handle.metadata().map_err(|_| ERR)?;
        if info.len() > 16777216 || info.file_attributes() & 0x1400 != 0 {
            return Err(ERR);
        }
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .open(&target)
            .map_err(|_| ERR)?;
        let fail = "Kopya tamamlanamadı. Hedef dosyayı kontrol edin.";
        if std::io::copy(&mut handle, &mut file).map_err(|_| fail)? != info.len() {
            return Err(fail);
        }
        file.flush()
            .and_then(|_| file.sync_all())
            .map_err(|_| fail)?;
    }
    Ok(target.to_string_lossy().into_owned())
}
fn history(db: &rusqlite::Connection, space: &str, days: i64, clear: bool) -> Reply<()> {
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS file_anchor(space TEXT PRIMARY KEY,data BLOB,stamp INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS anchor_history(id INTEGER PRIMARY KEY AUTOINCREMENT,space TEXT NOT NULL,data BLOB NOT NULL,stamp INTEGER NOT NULL);
    INSERT INTO anchor_history(space,data,stamp) SELECT space,data,stamp FROM file_anchor;
    DELETE FROM file_anchor;").map_err(|_|DB)?;
    tx.execute("DELETE FROM anchor_history WHERE space=?1 AND (?2 OR stamp<=unixepoch()-?3 OR id NOT IN (SELECT id FROM anchor_history WHERE space=?1 ORDER BY stamp DESC,id DESC LIMIT 12))",params![space,clear,days*86400]).map_err(|_|DB)?;
    tx.commit().map_err(|_| DB)
}
#[tauri::command]
pub async fn anchor(
    window: WebviewWindow,
    store: State<'_, Store>,
    action: String,
    path: String,
    expected: String,
) -> Reply<String> {
    if window.label() != "main" || path.len() > 512 || expected.len() > 1100 {
        return Err(ERR);
    }
    let ticket = control::session_ticket()?;
    if action == "copy" {
        crate::operation::require_normal(&store)?;
    }
    if action == "copy" || action == "save" {
        control::guard(&window, &store, false).await?
    }
    control::validate_session(ticket)?;
    let reference = {
        let db = store.0.lock().map_err(|_| DB)?;
        let p = control::read(&db)?;
        let space = p["space"].as_str().unwrap_or("personal");
        let days = p["days"].as_i64().unwrap_or(7).clamp(0, 90);
        history(&db, space, days, action == "clear")?;
        if action == "clear" {
            return Ok("Dosya referansı temizlendi.".into());
        }
        if days == 0 || p["temporary"] == true || p["captureEnabled"] != true {
            return Err("Geçmiş veya masaüstü izni kapalı.");
        }
        let ctx = format!("talon:anchor:{space}");
        let mut rows=db.prepare("SELECT id,data,datetime(stamp,'unixepoch','localtime') FROM anchor_history WHERE space=?1 AND (?2=0 OR date(stamp,'unixepoch','localtime')=date('now','localtime','-1 day')) ORDER BY stamp DESC,id DESC LIMIT 12").map_err(|_|DB)?;
        let mut entries = Vec::new();
        let result = rows
            .query_map(
                params![space, matches!(action.as_str(), "dates" | "yesterday")],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, Vec<u8>>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .map_err(|_| DB)?;
        for row in result {
            let (id, bytes, date) = row.map_err(|_| DB)?;
            let file = String::from_utf8(drafts::protect(&bytes, &ctx, false)?).map_err(|_| ERR)?;
            entries.push((id, file, date));
        }
        drop(rows);
        if matches!(action.as_str(), "dates" | "list") {
            return serde_json::to_string(&entries).map_err(|_| DB);
        }
        if action == "save" {
            document(&path)?;
            let payload = drafts::protect(path.as_bytes(), &ctx, true)?;
            let tx = db.unchecked_transaction().map_err(|_| DB)?;
            for (id, file, _) in entries {
                if file.eq_ignore_ascii_case(&path) {
                    tx.execute("DELETE FROM anchor_history WHERE id=?1", [id])
                        .map_err(|_| DB)?;
                }
            }
            tx.execute(
                "INSERT INTO anchor_history(space,data,stamp) VALUES(?,?,unixepoch())",
                params![space, payload],
            )
            .map_err(|_| DB)?;
            tx.execute("DELETE FROM anchor_history WHERE space=?1 AND id NOT IN (SELECT id FROM anchor_history WHERE space=?1 ORDER BY stamp DESC,id DESC LIMIT 12)",[space]).map_err(|_|DB)?;
            tx.commit().map_err(|_| DB)?;
            return Ok("Referans şifreli kaydedildi.".into());
        }
        if !matches!(action.as_str(), "plan" | "copy" | "yesterday") {
            return Err(ERR);
        }
        entries
            .into_iter()
            .find(|(id, file, _)| {
                if action == "copy" {
                    expected.lines().next() == Some(file.as_str())
                } else {
                    id.to_string() == expected
                }
            })
            .map(|(_, file, _)| file)
            .ok_or("Kaydedilmiş dosya referansı bulunamadı.")?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let target = place(&path, &reference, false)?;
        let plan = format!("{reference}\n{target}");
        if action != "copy" {
            return Ok(plan);
        }
        if plan != expected {
            return Err("Hedef değişti. Planı tekrar açın.");
        }
        control::validate_session(ticket)?;
        place(&path, &reference, true)
    })
    .await
    .map_err(|_| ERR)?
}
#[test]
fn no_overwrite() {
    let dir = std::env::temp_dir().join(format!("talon-anchor-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let sub = dir.join("target");
    std::fs::create_dir(&sub).unwrap();
    let source = dir.join("test.txt");
    let reference = sub.join("anchor.txt");
    std::fs::write(&source, b"sample").unwrap();
    std::fs::write(&reference, b"ref").unwrap();
    let run = |b| place(source.to_str().unwrap(), reference.to_str().unwrap(), b);
    let name = run(false).unwrap();
    assert!(!Path::new(&name).exists());
    run(true).unwrap();
    assert!(run(true).is_err());
    assert_eq!(std::fs::read(&name).unwrap(), b"sample");
    std::fs::remove_file(name).unwrap();
    std::fs::remove_file(reference).unwrap();
    std::fs::remove_file(source).unwrap();
    std::fs::remove_dir(sub).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

#[test]
fn history_separates_workspaces() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    history(&db, "work", 7, false).unwrap();
    for _ in 0..15 {
        db.execute(
            "INSERT INTO anchor_history(space,data,stamp) VALUES('work',X'01',unixepoch())",
            [],
        )
        .unwrap();
    }
    history(&db, "work", 7, false).unwrap();
    history(&db, "personal", 7, true).unwrap();
    let count = || {
        db.query_row("SELECT count(*) FROM anchor_history", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    assert_eq!(count(), 12);
    history(&db, "work", 7, true).unwrap();
    assert_eq!(count(), 0);
}
