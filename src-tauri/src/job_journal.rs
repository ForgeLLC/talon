use crate::{control, drafts::protect, Reply, Store, DB};
use rusqlite::{params, Connection};
use tauri::{State, WebviewWindow};

const ERR: &str = "Görev günlüğü açılamadı. Oturumu ve çalışma alanını denetle.";

pub(crate) fn prune(db: &Connection, space: &str, days: i64) -> Reply<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS dock_jobs(
        space TEXT NOT NULL, id TEXT NOT NULL, payload BLOB NOT NULL, updated INTEGER NOT NULL,
        PRIMARY KEY(space,id));",
    )
    .map_err(|_| DB)?;
    db.execute(
        "DELETE FROM dock_jobs WHERE space=? AND updated<=unixepoch()-?",
        params![space, days.clamp(0, 90) * 86400],
    )
    .map_err(|_| DB)?;
    Ok(())
}

fn operate(db: &Connection, space: &str, op: &str, id: &str, payload: &str) -> Reply<Vec<String>> {
    let context = |key: &str| format!("talon:dock:v1:{space}:{key}");
    if op == "list" {
        let mut query=db.prepare("SELECT id,payload FROM dock_jobs WHERE space=? ORDER BY updated DESC,rowid DESC LIMIT 40").map_err(|_|DB)?;
        let rows = query
            .query_map([space], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
            })
            .map_err(|_| DB)?;
        return rows
            .map(|row| {
                let (key, data) = row.map_err(|_| DB)?;
                String::from_utf8(protect(&data, &context(&key), false)?).map_err(|_| ERR)
            })
            .collect();
    }
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(ERR);
    }
    match op {
        "put" if !payload.is_empty() && payload.len() <= 36000 => {
            let encrypted = protect(payload.as_bytes(), &context(id), true)?;
            let changed=db.execute("INSERT INTO dock_jobs(space,id,payload,updated)
                SELECT ?1,?2,?3,unixepoch() WHERE EXISTS (SELECT 1 FROM dock_jobs WHERE space=?1 AND id=?2)
                OR (SELECT COUNT(*) FROM dock_jobs WHERE space=?1)<40
                ON CONFLICT(space,id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated",
                params![space,id,encrypted]).map_err(|_|DB)?;
            if changed != 1 {
                return Err("Görev günlüğü dolu. Eski kayıtları temizle.");
            }
        }
        "remove" => {
            db.execute(
                "DELETE FROM dock_jobs WHERE space=? AND id=?",
                params![space, id],
            )
            .map_err(|_| DB)?;
        }
        _ => return Err(ERR),
    }
    Ok(vec![])
}

#[tauri::command]
pub fn job_journal(
    window: WebviewWindow,
    store: State<'_, Store>,
    space: String,
    op: String,
    id: String,
    payload: String,
) -> Reply<Vec<String>> {
    if window.label() != "main" || !matches!(space.as_str(), "work" | "personal") {
        return Err(ERR);
    }
    let ticket = control::session_ticket()?;
    let db = store.0.lock().map_err(|_| DB)?;
    let prefs = control::read(&db)?;
    if prefs["space"].as_str().unwrap_or("personal") != space {
        return Err(ERR);
    }
    let days = prefs["days"].as_i64().unwrap_or(7);
    prune(&db, &space, days)?;
    if days <= 0 || prefs["temporary"] == true {
        return Err("Geçici oturumda görev kaydı kapalı.");
    }
    control::validate_session(ticket)?;
    let result = operate(&db, &space, &op, &id, &payload)?;
    control::validate_session(ticket)?;
    Ok(result)
}

#[test]
fn protected_checkpoints() {
    let db = Connection::open_in_memory().unwrap();
    let key = "12345678-1234-1234-1234-123456789abc";
    prune(&db, "work", 7).unwrap();
    operate(&db, "work", "put", key, "Birinci adım").unwrap();
    let bytes: Vec<u8> = db
        .query_row("SELECT payload FROM dock_jobs", [], |r| r.get(0))
        .unwrap();
    assert_ne!(bytes, "Birinci adım".as_bytes());
    assert!(operate(&db, "personal", "list", "", "").unwrap().is_empty());
    operate(&db, "work", "put", key, "İkinci adım").unwrap();
    assert_eq!(
        operate(&db, "work", "list", "", "").unwrap(),
        vec!["İkinci adım"]
    );
    prune(&db, "work", 0).unwrap();
    assert!(operate(&db, "work", "list", "", "").unwrap().is_empty());
}
