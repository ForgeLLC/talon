use crate::Reply;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
    sync::Mutex,
    time::timeout,
};
static MODEL: Mutex<Option<Child>> = Mutex::const_new(None);
const FAIL: &str = "Ses motoru yanıt vermedi.";
async fn start(dir: PathBuf) -> Reply<Child> {
    Command::new(dir.join("listener.exe"))
        .current_dir(dir)
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAIL)
}
#[tauri::command]
pub async fn voice_session(app: tauri::AppHandle, enabled: bool) {
    use tauri::Manager;
    let mut model = MODEL.lock().await;
    if !enabled {
        model.take();
        return;
    }
    if model.is_none() {
        if let Ok(dir) = app.path().resource_dir() {
            *model = start(dir.join("engine/gpu")).await.ok();
        }
    }
}
pub async fn decode(dir: PathBuf, data: &[u8], preview: bool, auto: bool) -> Reply<String> {
    let mut model = MODEL.lock().await;
    let transient = model.is_none();
    if transient {
        *model = Some(start(dir).await?);
    }
    let child = model.as_mut().ok_or(FAIL)?;
    let flags = (u32::from(preview) << 31) | (u32::from(auto) << 30);
    let work = async {
        let input = child.stdin.as_mut().ok_or(FAIL)?;
        input
            .write_u32_le((data.len() / 2) as u32 | flags)
            .await
            .map_err(|_| FAIL)?;
        input.write_all(data).await.map_err(|_| FAIL)?;
        let output = child.stdout.as_mut().ok_or(FAIL)?;
        let length = output.read_u32_le().await.map_err(|_| FAIL)?;
        if length > 6000 {
            return Err(FAIL);
        }
        let mut bytes = vec![0; length as usize];
        output.read_exact(&mut bytes).await.map_err(|_| FAIL)?;
        String::from_utf8(bytes)
            .map(|s| s.trim().to_owned())
            .map_err(|_| FAIL)
    };
    let result = timeout(Duration::from_secs(if preview { 8 } else { 20 }), work)
        .await
        .unwrap_or(Err(FAIL));
    if transient || result.is_err() {
        model.take();
    }
    result
}
