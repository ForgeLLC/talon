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

fn voice_ready(root: &std::path::Path, kind: &str) -> bool {
    let dir = root.join(kind);
    let (model, exe) = if kind == "gpu" {
        ("turbo.bin", "listener.exe")
    } else {
        ("base.bin", "whisper-cli.exe")
    };
    [
        model,
        exe,
        "whisper.dll",
        "ggml.dll",
        "ggml-base.dll",
        "ggml-cpu.dll",
    ]
    .iter()
    .all(|file| {
        dir.join(file)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0)
    })
}
#[tauri::command]
pub fn voice_status(window: tauri::WebviewWindow) -> Reply<Value> {
    let dir = window
        .path()
        .resource_dir()
        .map_err(|_| FAILED)?
        .join("engine");
    Ok(serde_json::json!({"voice":voice_ready(&dir,"voice"),"gpu":voice_ready(&dir,"gpu")}))
}
#[tauri::command]
pub async fn install_voice(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    kind: String,
    progress: tauri::ipc::Channel<u8>,
) -> Reply<()> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    if window.label() != "main" || !matches!(kind.as_str(), "voice" | "gpu") {
        return Err(FAILED);
    }
    if ACTIVE.swap(true, Ordering::AcqRel) {
        return Err("Devam eden bir indirme var.");
    }
    let _guard = Guard;
    PAUSE.store(false, Ordering::Release);
    control::guard(&window, &store, false).await?;
    let offline = || -> Reply<bool> { Ok(control::preferences_read(&store)?["offline"] == true) };
    if offline()? {
        return Err("Çevrimdışı kilit açık.");
    }
    let dir = window
        .path()
        .resource_dir()
        .map_err(|_| FAILED)?
        .join("engine");
    if voice_ready(&dir, &kind) {
        return Ok(());
    }
    if dir.join(&kind).exists() {
        return Err("Ses klasörü eksik veya kullanımda. Mevcut dosyalar korundu.");
    }
    {
        let db = store.0.lock().map_err(|_| DB)?;
        if control::read(&db)?["days"] != 0 {
            db.execute(
                "INSERT INTO receipts(at,host,kind) VALUES(unixepoch(),?,?)",
                ["github.com", "Whisper"],
            )
            .map_err(|_| DB)?;
        }
    }
    let mut cmd = Command::new(dir.join("node.exe"));
    cmd.env_clear();
    for k in ["SystemRoot", "TEMP", "TMP", "WINDIR"] {
        if let Some(v) = std::env::var_os(k) {
            cmd.env(k, v);
        }
    }
    let mut child = cmd
        .args(["-e", include_str!("../../runtime/install-voice.cjs"), &kind])
        .current_dir(&dir)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let mut lines = BufReader::new(child.stdout.take().ok_or(FAILED)?).lines();
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    let mut input = child.stdin.take().ok_or(FAILED)?;
    let mut cancelled = false;
    loop {
        tokio::select! {
        line=lines.next_line()=>match line.map_err(|_|FAILED)?{
        Some(text)=>{if let Ok(p)=text.parse::<u8>(){let _=progress.send(p);}}
        None=>break
        },
        _=tick.tick()=>if !cancelled && (PAUSE.load(Ordering::Acquire)||offline().unwrap_or(true)){
        cancelled=true;
        let _=input.write_all(b"x").await;
        }
        }
    }
    match child.wait().await.map_err(|_| FAILED)?.code() {
        Some(0) if voice_ready(&dir, &kind) => Ok(()),
        Some(2) => Err("Kurulum iptal edildi."),
        Some(3) => Err("Talon klasörüne yazılamıyor. Yazılabilir bir konum kullan."),
        Some(4) => Err("Yeterli disk alanı yok."),
        _ => Err("Whisper indirilemedi veya doğrulanamadı. Tekrar dene."),
    }
}
