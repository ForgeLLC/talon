use crate::{control, desktop, operation, Reply, Store};
use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tauri::{State, WebviewWindow};
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};

const UNKNOWN: &str = "Yazma sonucu belirsiz. Yeniden yazılmadı. Alanı denetle.";
const INVALID: &str = "Yazma hedefi doğrulanamadı.";
const SUCCESS: &str = "Metin yazıldı ve doğrulandı.";

fn proof_script() -> Reply<String> {
    let (common, rest) = include_str!("desktop.ps1")
        .split_once("# desktop-tools")
        .ok_or(INVALID)?;
    let (_, windows) = rest.split_once("# window-tools").ok_or(INVALID)?;
    let (definitions, _) = windows.split_once("function fullScreen").ok_or(INVALID)?;
    let script = format!("{common}\n{definitions}\n{}", include_str!("verify.ps1"));
    if script.encode_utf16().count() >= 31000 {
        return Err(INVALID);
    }
    Ok(script)
}

fn permitted(store: &Store, ticket: u64, mode: &Value) -> Reply<()> {
    control::validate_session(ticket)?;
    let policy = control::preferences_read(store)?;
    operation::desk_mode(&policy, "write")?;
    if policy["captureEnabled"] != true {
        return Err("Alanı doğrulamak için ekran erişimini açıp ayarları kaydet.");
    }
    if &policy["operation"] != mode {
        return Err(INVALID);
    }
    Ok(())
}

async fn evidence(
    store: &Store,
    ticket: u64,
    mode: &Value,
    arg: &str,
    row: &str,
    expected: &str,
) -> Reply<bool> {
    permitted(store, ticket, mode)?;
    let script = proof_script()?;
    let root = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or(INVALID)?);
    let ps = root.join(r"System32\WindowsPowerShell\v1.0");
    let data = serde_json::to_vec(
        &json!({"op":"proof","arg":arg,"param":row,"expected":expected,"owner":std::process::id()}),
    )
    .map_err(|_| INVALID)?;
    let mut child = Command::new(ps.join("powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-NoLogo",
            "-Command",
            &script,
        ])
        .current_dir(root.join("System32"))
        .env("PSModulePath", ps.join("Modules"))
        .env(
            "PATH",
            std::env::join_paths([root.join("System32"), root, ps]).map_err(|_| INVALID)?,
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| INVALID)?;
    let output=timeout(Duration::from_secs(10),async {
        child.stdin.take().ok_or(INVALID)?.write_all(&data).await.map_err(|_|INVALID)?;
        let done=child.wait_with_output();
        tokio::pin!(done);
        loop {
            tokio::select! {
                result=&mut done=>return result.map_err(|_|INVALID),
                _=tokio::time::sleep(Duration::from_millis(300))=>{ control::validate_session(ticket)?; }
            }
        }
    }).await.map_err(|_|INVALID)??;
    permitted(store, ticket, mode)?;
    if !output.status.success() {
        return Err(INVALID);
    }
    match output.stdout.as_slice() {
        b"1" => Ok(true),
        b"0" => Ok(false),
        _ => Err(INVALID),
    }
}

fn ambiguous(result: &Reply<Value>) -> bool {
    match result {
        Err(_) => true,
        Ok(value) => value["note"]
            .as_str()
            .is_none_or(|note| note.contains("belirsiz")),
    }
}

#[tauri::command]
pub async fn desk(
    window: WebviewWindow,
    store: State<'_, Store>,
    op: String,
    arg: String,
    param: String,
    pin: Option<bool>,
) -> Reply<Value> {
    let mark = if matches!(op.as_str(), "write" | "invoke") {
        Some(crate::clipboard::stamp()?)
    } else {
        None
    };
    if op != "write" {
        return desktop::perform(window, store, op, arg, param, pin, mark).await;
    }
    if window.label() != "main"
        || arg.len() > 4096
        || arg.chars().any(char::is_control)
        || param.len() > 4096
    {
        return Err(INVALID);
    }
    let ticket = control::session_ticket()?;
    let mode = control::preferences_read(&store)?["operation"].clone();
    let payload: Value = serde_json::from_str(&param).map_err(|_| INVALID)?;
    let row = payload["id"]
        .as_str()
        .filter(|id| id.contains("/Edit/"))
        .ok_or(INVALID)?;
    let expected = payload["text"]
        .as_str()
        .filter(|s| {
            !s.is_empty() && s.encode_utf16().count() <= 500 && !s.chars().any(char::is_control)
        })
        .ok_or(INVALID)?;
    if !evidence(&store, ticket, &mode, &arg, row, "").await? {
        return Ok(json!({"note":"Yalnız boş ve yazılabilir alan destekleniyor.","rows":[]}));
    }
    let result = desktop::perform(window, store.clone(), op, arg.clone(), param, pin, mark).await;
    if !ambiguous(&result) {
        return result;
    }
    // Yanıt yitse bile ikinci bir yazma yok. Yalnız aynı görünür alanda eşitlik sınanır.
    if evidence(&store, ticket, &mode, &arg, row, expected).await == Ok(true) {
        return Ok(json!({"note":SUCCESS,"rows":[],"recovered":true}));
    }
    Ok(json!({"note":UNKNOWN,"rows":[]}))
}

#[test]
fn write_evidence_contract() {
    assert!(proof_script().is_ok());
    assert!(ambiguous(&Err(INVALID)));
    assert!(ambiguous(&Ok(json!({"note":"Sonuç belirsiz."}))));
    assert!(!ambiguous(&Ok(json!({"note":SUCCESS}))));
    assert!(!ambiguous(&Ok(json!({"note":"Hedef değişti."}))));
}
