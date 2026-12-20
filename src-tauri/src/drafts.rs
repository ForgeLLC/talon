use crate::{control, Reply, Store, DB};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};
const ERR: &str = "Taslak açılamadı. Windows hesabını ve profili kontrol et.";
pub fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS draft_queue(k INTEGER PRIMARY KEY AUTOINCREMENT,space TEXT NOT NULL,profile TEXT NOT NULL,payload BLOB NOT NULL,created INTEGER DEFAULT(unixepoch()));
CREATE TRIGGER IF NOT EXISTS remove_saved_drafts AFTER DELETE ON profiles BEGIN DELETE FROM draft_queue WHERE profile=OLD.id; END;")
}
pub(crate) fn protect(input: &[u8], context: &str, encode: bool) -> Reply<Vec<u8>> {
    if input.is_empty() || input.len() > 40000 {
        return Err(ERR);
    }
    let data = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: context.len() as u32,
        pbData: context.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    use std::ptr::{null, null_mut};
    unsafe {
        let ok = if encode {
            CryptProtectData(
                &data,
                null(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &data,
                null_mut(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 || out.pbData.is_null() {
            return Err(ERR);
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}
#[tauri::command]
pub async fn drafts(
    window: WebviewWindow,
    store: State<'_, Store>,
    op: String,
    profile: String,
    key: i64,
    text: String,
) -> Reply<Value> {
    if window.label() != "main" || profile.len() > 64 || text.chars().count() > 6000 {
        return Err(ERR);
    }
    let ticket = control::session_ticket()?;
    if matches!(op.as_str(), "open" | "clear") {
        control::guard(&window, &store, false).await?;
    }
    control::validate_session(ticket)?;
    let db = store.0.lock().map_err(|_| DB)?;
    let prefs = control::read(&db)?;
    let space = prefs["space"].as_str().unwrap_or("personal");
    if prefs["temporary"] == true {
        return Err("Geçici sohbette kayıt kapalı.");
    }
    let days = prefs["days"].as_i64().unwrap_or(7).clamp(0, 90);
    db.execute(
        "DELETE FROM draft_queue WHERE space=? AND created<=unixepoch()-?",
        params![space, days * 86400],
    )
    .map_err(|_| DB)?;
    let ctx = format!("talon:draft:{space}:{profile}");
    match op.as_str() {
        "save" => {
            if days == 0 || text.trim().is_empty() {
                return Err("Taslak için kayıt süresini kontrol et.");
            }
            let payload = protect(text.as_bytes(), &ctx, true)?;
            let changed=db.execute("INSERT INTO draft_queue(space,profile,payload) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM profiles WHERE id=?2) AND (SELECT COUNT(*) FROM draft_queue WHERE space=?1)<10",params![space,profile,payload]).map_err(|_|DB)?;
            if changed != 1 {
                return Err("Profil bulunamadı veya taslak sırası dolu.");
            }
        }
        "clear" => {
            db.execute("DELETE FROM draft_queue WHERE space=?", [space])
                .map_err(|_| DB)?;
        }
        "delete" => {
            db.execute(
                "DELETE FROM draft_queue WHERE space=? AND profile=? AND k=?",
                params![space, profile, key],
            )
            .map_err(|_| DB)?;
        }
        "open" => {
            let data: Vec<u8> = db
                .query_row(
                    "SELECT payload FROM draft_queue WHERE space=? AND profile=? AND k=?",
                    params![space, profile, key],
                    |r| r.get(0),
                )
                .map_err(|_| ERR)?;
            let value = String::from_utf8(protect(&data, &ctx, false)?).map_err(|_| ERR)?;
            return Ok(json!(value));
        }
        "list" => {}
        _ => return Err(ERR),
    }
    let mut q = db
        .prepare("SELECT k,profile,created FROM draft_queue WHERE space=? ORDER BY k LIMIT 10")
        .map_err(|_| DB)?;
    let result=q.query_map([space],|r|Ok(json!({"key":r.get::<_,i64>(0)?,"id":r.get::<_,String>(1)?,"created":r.get::<_,i64>(2)?}))).map_err(|_|DB)?.collect::<rusqlite::Result<Vec<_>>>().map_err(|_|DB)?;
    Ok(json!(result))
}
#[test]
fn windows_user_drafts() {
    let data = "İstanbul için çevrimdışı taslak".as_bytes();
    let stored = protect(data, "work", true).unwrap();
    assert_ne!(stored, data);
    assert_eq!(protect(&stored, "work", false).unwrap(), data);
    assert!(protect(&stored, "personal", false).is_err());
}
