use crate::{control, Reply, Store, DB};
use serde_json::Value;
use std::{
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{Manager, State};
use tokio::{
    io::AsyncWriteExt,
    process::Command,
    time::{sleep, Duration},
};
static ACTIVE: AtomicBool = AtomicBool::new(false);
static PAUSE: AtomicBool = AtomicBool::new(false);
const FAILED: &str = "İndirme motoru kullanılamıyor.";
struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        ACTIVE.store(false, Ordering::Release)
    }
}

#[tauri::command]
pub fn pause_download() {
    PAUSE.store(true, Ordering::Release);
}

#[tauri::command]
pub async fn download(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    options: Value,
) -> Reply<String> {
    if ACTIVE.swap(true, Ordering::AcqRel) {
        return Err("Devam eden bir indirme var.");
    }
    let _guard = Guard;
    PAUSE.store(false, Ordering::Release);
    let payload = serde_json::to_vec(&options).map_err(|_| FAILED)?;
    if payload.len() > 12000 {
        return Err("Belge çok uzun.");
    }
    control::guard(&window, &store, false).await?;
    let offline = || -> Reply<bool> { Ok(control::preferences_read(&store)?["offline"] == true) };
    if offline()? {
        return Err("Çevrimdışı kilit açık.");
    }
    let manifest: Value = serde_json::from_str(options["manifest"].as_str().ok_or(FAILED)?)
        .map_err(|_| "Belge JSON biçiminde olmalı.")?;
    let url = tauri::Url::parse(manifest["url"].as_str().ok_or(FAILED)?).map_err(|_| FAILED)?;
    if url.scheme() != "https" {
        return Err("HTTPS gerekli.");
    }
    let host = url.host_str().ok_or(FAILED)?;
    {
        let db = store.0.lock().map_err(|_| DB)?;
        if control::read(&db)?["days"] != 0 {
            db.execute(
                "INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),?,?)",
                [host, "İndirme isteği"],
            )
            .map_err(|_| DB)?;
        }
    }
    let path = window
        .path()
        .app_local_data_dir()
        .map_err(|_| FAILED)?
        .join("artifacts");
    std::fs::create_dir_all(&path).map_err(|_| FAILED)?;
    let dir = window
        .path()
        .resource_dir()
        .map_err(|_| FAILED)?
        .join("engine");
    let mut process = Command::new(dir.join("node.exe"));
    process.env_clear();
    for k in ["SystemRoot", "TEMP", "TMP", "WINDIR"] {
        if let Some(v) = std::env::var_os(k) {
            process.env(k, v);
        }
    }
    let mut child = process
        .arg(dir.join("download.cjs"))
        .current_dir(&path)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    child
        .stdin
        .take()
        .ok_or(FAILED)?
        .write_all(&payload)
        .await
        .map_err(|_| FAILED)?;
    let output = child.wait_with_output();
    tokio::pin!(output);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(21600);
    loop {
        tokio::select! {
        result=&mut output=>{
        let reply:Value=serde_json::from_slice(&result.map_err(|_|FAILED)?.stdout).map_err(|_|FAILED)?;
        if let Some(name)=reply["name"].as_str(){return Ok(format!("Doğrulandı · {}",path.join(name).display()))}
        return Ok(reply["error"].as_str().unwrap_or(FAILED).to_owned())
        },
        _=sleep(Duration::from_millis(250))=>{
        if PAUSE.load(Ordering::Acquire)||offline()?||tokio::time::Instant::now()>=deadline{return Ok("Duraklatıldı. Aynı belgeyle devam et.".to_owned())}
        }
        }
    }
}
