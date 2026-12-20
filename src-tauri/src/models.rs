use crate::{vault, Reply, Store, DB, VAULT};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::State;
use tokio::{
    process::Command,
    time::{timeout, Duration},
};

fn ensure(db: &Connection) -> Reply<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS model_costs(id TEXT PRIMARY KEY, cap INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, minute INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, quota TEXT);
 CREATE TABLE IF NOT EXISTS model_requests(id TEXT PRIMARY KEY, total INTEGER NOT NULL DEFAULT 0, ceiling INTEGER NOT NULL DEFAULT 0, checked INTEGER); CREATE TRIGGER IF NOT EXISTS clear_requests AFTER DELETE ON profiles BEGIN DELETE FROM model_requests WHERE id=OLD.id; END; CREATE TRIGGER IF NOT EXISTS clear_model_costs AFTER DELETE ON profiles BEGIN DELETE FROM model_costs WHERE id=OLD.id; END;").map_err(|_|DB)
}

#[tauri::command]
pub async fn model_limits(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    id: String,
    pricing: Option<[i64; 3]>,
    ceiling: Option<u32>,
) -> Reply<Value> {
    if pricing.is_some() {
        crate::control::guard(&window, &store, false).await?;
    }
    let db = store.0.lock().map_err(|_| DB)?;
    ensure(&db)?;
    if let Some([cap, fee, minute]) = pricing {
        if ![cap, fee, minute]
            .iter()
            .all(|v| (0..=1_000_000_000_000).contains(v))
            || (cap > 0 && fee == 0 && minute == 0)
        {
            return Err("Geçerli ücret ve tavan girin.");
        }
        let tx = db.unchecked_transaction().map_err(|_| DB)?;
        if let Some(limit) = ceiling {
            tx.execute("INSERT INTO model_requests(id,ceiling) SELECT id,?2 FROM profiles WHERE id=?1 ON CONFLICT(id) DO UPDATE SET ceiling=?2",params![id,limit]).map_err(|_|DB)?;
        }
        tx.execute("INSERT INTO model_costs(id,cap,fee,minute) SELECT id,?2,?3,?4 FROM profiles WHERE id=?1 ON CONFLICT(id) DO UPDATE SET cap=?2,fee=?3,minute=?4",params![id,cap,fee,minute]).map_err(|_|DB)?;
        tx.commit().map_err(|_| DB)?;
    }
    db.query_row("SELECT coalesce(cap,0),coalesce(fee,0),coalesce(minute,0),coalesce(used,0),quota,coalesce(total,0),coalesce(ceiling,0),checked FROM profiles LEFT JOIN model_costs USING(id) LEFT JOIN model_requests USING(id) WHERE id=?1",[id],|r|Ok(json!({"cap":r.get::<_,i64>(0)?,"fee":r.get::<_,i64>(1)?,"minute":r.get::<_,i64>(2)?,"used":r.get::<_,i64>(3)?,"quota":r.get::<_,Option<String>>(4)?,"total":r.get::<_,i64>(5)?,"ceiling":r.get::<_,i64>(6)?,"checked":r.get::<_,Option<i64>>(7)?}))).map_err(|_|DB)
}

pub fn authorize(db: &Connection, id: &str, request: &Value) -> Reply<()> {
    ensure(db)?;
    db.execute(
        "INSERT OR IGNORE INTO model_costs(id) SELECT id FROM profiles WHERE id=?1",
        [id],
    )
    .map_err(|_| DB)?;
    let n = request["audio"]
        .as_str()
        .map(|s| {
            (s.len() / 4 * 3
                - s.bytes()
                    .rev()
                    .take(2)
                    .filter(|b| *b == b'=')
                    .count()
                    .min(s.len() / 4 * 3))
            .saturating_sub(44)
        })
        .unwrap_or(0);
    if n > 1440000 {
        return Err("Ses kaydı çok uzun.");
    }
    let tx = db.unchecked_transaction().map_err(|_| DB)?;
    tx.execute(
        "INSERT OR IGNORE INTO model_requests(id) SELECT id FROM profiles WHERE id=?1",
        [id],
    )
    .map_err(|_| DB)?;
    if tx
        .execute(
            "UPDATE model_requests SET total=total+1 WHERE id=?1 AND (ceiling=0 OR total<ceiling)",
            [id],
        )
        .map_err(|_| DB)?
        == 0
    {
        return Err("Profilin kesin istek sınırına ulaşıldı.");
    }
    let updated=tx.execute("UPDATE model_costs SET used=used+fee+((minute*?2+1919999)/1920000) WHERE id=?1 AND used<=9007199254740991-fee-((minute*?2+1919999)/1920000) AND (cap=0 OR (fee>0 OR ?2>0) AND used+fee+((minute*?2+1919999)/1920000)<=cap)",params![id,n as i64]).map_err(|_|DB)?;
    if updated == 0 {
        return Err("Tahmini harcama sınırı aşıldı veya işlem ücreti tanımsız.");
    }
    tx.commit().map_err(|_| DB)
}

pub fn validate_candidate(key: &str, request: &Value) -> Reply<()> {
    if key.is_empty()
        || key.len() > 1200
        || !key.bytes().all(|b| b.is_ascii_graphic())
        || !matches!(request["mode"].as_str(), Some("test" | "stt"))
    {
        return Err("Yeni anahtarı kontrol edin.");
    }
    Ok(())
}

pub fn finish(db: &Connection, id: &str, reply: &Value, candidate: Option<String>) -> Reply<()> {
    if let Some(q) = reply["quota"].as_str().filter(|q| q.len() < 1024) {
        let tx = db.unchecked_transaction().map_err(|_| DB)?;
        tx.execute(
            "UPDATE model_requests SET checked=unixepoch() WHERE id=?1",
            [id],
        )
        .map_err(|_| DB)?;
        tx.execute(
            "UPDATE model_costs SET quota=?2 WHERE id=?1",
            params![id, q],
        )
        .map_err(|_| DB)?;
        tx.commit().map_err(|_| DB)?;
    }
    if let Some(key) = candidate.filter(|_| {
        reply["text"].as_str().is_some_and(|t| !t.trim().is_empty()) && reply.get("error").is_none()
    }) {
        let locked: bool = db
            .query_row("SELECT locked FROM profiles WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .map_err(|_| DB)?;
        let entry = vault(id)?;
        entry.set_password(&key).map_err(|_| VAULT)?;
        if !locked
            && db
                .execute("UPDATE profiles SET locked=1 WHERE id=?1", [id])
                .ok()
                != Some(1)
        {
            let _ = entry.delete_credential();
            return Err(DB);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn model_hardware() -> Reply<Value> {
    const ERROR: &str = "Donanım bilgisi okunamadı.";
    let path = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(ERROR)?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let output=timeout(Duration::from_secs(12), Command::new(path).creation_flags(0x08000000).kill_on_drop(true).args(["-NoProfile","-NonInteractive","-Command",r#"$ErrorActionPreference='Stop';$ram=(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory; $available=(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory*1KB; $vram=Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue | ForEach-Object {$_.'HardwareInformation.qwMemorySize'} | Measure-Object -Maximum; @{available=[math]::Round($available/1GB,1);ram=[math]::Round($ram/1GB,1);vram=[math]::Round($vram.Maximum/1GB,1)} | ConvertTo-Json -Compress"#]).output()).await.map_err(|_|ERROR)?.map_err(|_|ERROR)?;
    serde_json::from_slice(&output.stdout).map_err(|_| ERROR)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ceiling_is_atomic_and_quota_is_profile_specific() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE profiles(id TEXT PRIMARY KEY);INSERT INTO profiles VALUES('a'),('b');",
        )
        .unwrap();
        ensure(&db).unwrap();
        db.execute_batch("INSERT INTO model_requests(id,ceiling) VALUES('a',2); INSERT INTO model_costs(id,cap,fee,minute) VALUES('a',17,7,60);").unwrap();
        // 10 seconds of PCM plus a 44-byte header, with two padding characters.
        let request = json!({"audio":"A".repeat(426726) + "=="});
        authorize(&db, "a", &request).unwrap();
        assert!(authorize(&db, "a", &request).is_err());
        finish(
            &db,
            "a",
            &json!({"quota":"İstek · 0","error":"HTTP 429"}),
            None,
        )
        .unwrap();
        let record: (i64,i64,String,bool) = db.query_row("SELECT used,total,quota,checked IS NOT NULL FROM model_costs JOIN model_requests USING(id) WHERE id='a'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(record, (17, 1, "İstek · 0".into(), true));
        db.execute("UPDATE model_costs SET cap=0", []).unwrap();
        authorize(&db, "a", &request).unwrap();
        assert!(authorize(&db, "a", &request).is_err());
        authorize(&db, "b", &request).unwrap();
        let total: i64 = db
            .query_row("SELECT used FROM model_costs WHERE id='a'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(total, 34);
    }
    #[test]
    fn budget_caps_audio_and_rejects_unpriced_text() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE profiles(id TEXT PRIMARY KEY);INSERT INTO profiles VALUES('a');",
        )
        .unwrap();
        ensure(&db).unwrap();
        db.execute(
            "INSERT INTO model_costs(id,cap,minute) VALUES('a',1,60)",
            [],
        )
        .unwrap();
        let req = json!({"audio":"A".repeat(64)});
        assert!(authorize(&db, "a", &json!({})).is_err());
        assert!(authorize(&db, "a", &req).is_ok());
        assert!(authorize(&db, "a", &req).is_err());
        assert!(validate_candidate("secret", &json!({"mode":"chat"})).is_err());
    }
}

#[tauri::command]
pub async fn google_connect(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    config: Value,
    client: String,
    secret: String,
) -> Reply<String> {
    use std::process::Stdio;
    use tauri::Manager;
    use tokio::io::AsyncWriteExt;
    const ISSUE:&str="Google izni alınamadı. Masaüstü istemci kimliğini, sırrını ve Cloud yetkisini kontrol edin.";
    if client.len() > 256 || secret.len() > 1024 || config.to_string().len() > 2000 {
        return Err(ISSUE);
    }
    let dir = window
        .path()
        .resource_dir()
        .map_err(|_| ISSUE)?
        .join("engine");
    let mut cmd = Command::new(dir.join("node.exe"));
    cmd.env_clear();
    for name in [
        "SystemRoot",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "WINDIR",
        "LOCALAPPDATA",
        "APPDATA",
    ] {
        if let Some(v) = std::env::var_os(name) {
            cmd.env(name, v);
        }
    }
    let mut input = json!({"config":config,"client_id":client});
    if !secret.is_empty() {
        input["client_secret"] = json!(secret);
    }
    let offline =
        || -> Reply<bool> { Ok(crate::control::preferences_read(&store)?["offline"] == true) };
    if offline()? {
        return Err("Çevrimdışı kilit açık.");
    }
    {
        let db = store.0.lock().map_err(|_| DB)?;
        if crate::control::read(&db)?["days"] != 0 {
            db.execute("INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),'accounts.google.com','Google izni'),(unixepoch(),'oauth2.googleapis.com','Yetki değişimi')",[]).map_err(|_|DB)?;
        }
    }
    let mut child = cmd
        .arg("worker.cjs")
        .arg("--google-login")
        .current_dir(dir)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ISSUE)?;
    child
        .stdin
        .take()
        .ok_or(ISSUE)?
        .write_all(input.to_string().as_bytes())
        .await
        .map_err(|_| ISSUE)?;
    let wait = timeout(Duration::from_secs(135), child.wait_with_output());
    tokio::pin!(wait);
    let output = loop {
        tokio::select! {out=&mut wait=>break out.map_err(|_|ISSUE)?.map_err(|_|ISSUE)?,_=tokio::time::sleep(Duration::from_millis(500))=>if offline()?{return Err("Çevrimdışı kilit açık.")}}
    };
    if !output.status.success() {
        return Err(ISSUE);
    }
    let response: Value = serde_json::from_slice(&output.stdout).map_err(|_| ISSUE)?;
    let key = response["packed"]
        .as_str()
        .filter(|v| v.starts_with("talon-google:"))
        .ok_or(ISSUE)?;
    crate::save(window, store, config, key.to_owned()).await
}

#[tauri::command]
pub async fn model_backup(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    id: String,
    target: Option<String>,
    scopes: Option<Vec<String>>,
) -> Reply<Option<Value>> {
    if target.is_some() {
        crate::control::guard(&window, &store, false).await?;
    }
    let db = store.0.lock().map_err(|_| DB)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS backups(space TEXT,id TEXT,target TEXT,scopes TEXT,PRIMARY KEY(space,id));
 CREATE TRIGGER IF NOT EXISTS drop_backup AFTER DELETE ON profiles BEGIN DELETE FROM backups WHERE id=OLD.id OR target=OLD.id; END;").map_err(|_|DB)?;
    let options = crate::control::read(&db)?;
    let space = options["space"].as_str().unwrap_or("personal");
    if let Some(dest) = target {
        if dest.is_empty() {
            db.execute(
                "DELETE FROM backups WHERE space=?1 AND id=?2",
                params![space, id],
            )
            .map_err(|_| DB)?;
        } else {
            let fields = scopes.ok_or(DB)?;
            let protocol = |k: &str| {
                db.query_row(
                    "SELECT json_extract(config,'$.protocol') FROM profiles WHERE id=?1",
                    [k],
                    |r| r.get::<_, String>(0),
                )
                .map_err(|_| DB)
            };
            let a = protocol(&id)?;
            let b = protocol(&dest)?;
            let speech = a.starts_with("stt-");
            if id == dest
                || a.starts_with("tts-")
                || b.starts_with("tts-")
                || speech != b.starts_with("stt-")
                || fields.is_empty()
                || fields.len() > 4
                || fields.iter().any(|v| {
                    if speech {
                        v != "audio"
                    } else {
                        !matches!(v.as_str(), "text" | "screen" | "history" | "audio")
                    }
                })
            {
                return Err("Yedek izinleri geçersiz.");
            }
            db.execute(
                "INSERT OR REPLACE INTO backups VALUES(?1,?2,?3,?4)",
                params![space, id, dest, json!(fields).to_string()],
            )
            .map_err(|_| DB)?;
        }
    }
    use rusqlite::OptionalExtension;
    let row:Option<(String,String,String)>=db.query_row("SELECT target,scopes,config FROM backups JOIN profiles ON profiles.id=backups.target WHERE space=?1 AND backups.id=?2",params![space,id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(|_|DB)?;
    if let Some((dest, scopes, config)) = row {
        let data: Value = serde_json::from_str(&config).map_err(|_| DB)?;
        let fields: Value = serde_json::from_str(&scopes).map_err(|_| DB)?;
        Ok(Some(json!({"id":dest,"name":data["name"],"scopes":fields})))
    } else {
        Ok(None)
    }
}
