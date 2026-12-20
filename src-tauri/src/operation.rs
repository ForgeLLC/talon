use crate::{control, Reply, Store};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    },
    UI::WindowsAndMessaging::GetWindowThreadProcessId,
};
const BLOCK: &str = "Bu çalışma kipinde işlem yapılamaz. Ayarlarda çalışma kipini denetle.";
fn parse(p: &Value) -> Reply<&str> {
    match p.get("operation") {
        None => Ok("normal"),
        Some(v) => match v.as_str() {
            Some(name @ ("normal" | "preview" | "guide" | "drive" | "background")) => Ok(name),
            _ => Err(BLOCK),
        },
    }
}
pub fn mode(window: &WebviewWindow) -> Reply<String> {
    if window.label() != "main" {
        return Err(BLOCK);
    }
    control::session_ticket()?;
    Ok(parse(&control::preferences_read(&window.state::<Store>())?)?.to_owned())
}
pub fn require_normal(store: &Store) -> Reply<()> {
    control::session_ticket()?;
    match parse(&control::preferences_read(store)?)? {
        "normal" | "drive" => Ok(()),
        _ => Err(BLOCK),
    }
}
pub fn interactive(window: &WebviewWindow) -> Reply<()> {
    require_normal(&window.state::<Store>())
}
pub fn desk_mode(p: &Value, op: &str) -> Reply<bool> {
    let mode = parse(p)?;
    if matches!(mode, "normal" | "drive") {
        return Ok(false);
    }
    if matches!(
        op,
        "windows"
            | "controls"
            | "capabilities"
            | "icon"
            | "grid"
            | "locate"
            | "ready"
            | "store"
            | "printers"
            | "disk"
            | "startup"
            | "performance"
            | "restart"
            | "usb"
            | "sessions"
            | "locks"
            | "folder"
            | "dropcheck"
    ) || (mode == "background" && matches!(op, "invoke" | "write"))
    {
        return Ok(true);
    }
    Err(BLOCK)
}
#[tauri::command]
pub fn operation_mode(window: WebviewWindow) -> Reply<String> {
    mode(&window)
}
#[tauri::command]
pub fn app_identity(window: WebviewWindow) -> Reply<Value> {
    if window.label() != "main"
        || control::preferences_read(&window.state::<Store>())?["captureEnabled"] != true
    {
        return Err(BLOCK);
    }
    control::session_ticket()?;
    let own = window.hwnd().map_err(|_| BLOCK)?.0;
    let target = crate::screen::target(own);
    if target.is_null() || target == own {
        return Err(BLOCK);
    }
    let result = identity_for(target)?;
    if crate::screen::target(own) != target {
        return Err(BLOCK);
    }
    Ok(result)
}
pub fn identity_for(target: windows_sys::Win32::Foundation::HWND) -> Reply<Value> {
    use std::hash::{Hash, Hasher};
    let mut pid = 0;
    let mut buf = vec![0u16; 32768];
    let mut size = buf.len() as u32;
    unsafe {
        GetWindowThreadProcessId(target, &mut pid);
        if pid == std::process::id() {
            return Err(BLOCK);
        }
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return Err(BLOCK);
        }
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(h);
        if ok == 0 {
            return Err(BLOCK);
        }
    }
    let path = String::from_utf16(&buf[..size as usize]).map_err(|_| BLOCK)?;
    let name = std::path::Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| s.len() <= 120)
        .ok_or(BLOCK)?;
    let mut hash = std::hash::DefaultHasher::new();
    path.to_lowercase().hash(&mut hash);
    Ok(json!({"key":format!("{:016x}",hash.finish()),"name":name}))
}
#[tauri::command]
pub async fn local_services(window: WebviewWindow) -> Reply<Value> {
    use std::{process::Stdio, time::Duration};
    if window.label() != "main" {
        return Err(BLOCK);
    }
    let ticket = control::session_ticket()?;
    let dir = window
        .path()
        .resource_dir()
        .map_err(|_| BLOCK)?
        .join("engine");
    let error = "Yerel motorlar denetlenemedi.";
    let output = tokio::time::timeout(
        Duration::from_secs(6),
        tokio::process::Command::new(dir.join("node.exe"))
            .args([
                "-e",
                include_str!("../../runtime/discover.cjs"),
                "talon-discover",
            ])
            .current_dir(dir)
            .env_remove("NODE_OPTIONS")
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| error)?
    .map_err(|_| error)?;
    control::validate_session(ticket)?;
    if !output.status.success() || output.stdout.len() > 64000 {
        return Err(error);
    }
    serde_json::from_slice(&output.stdout).map_err(|_| error)
}
#[test]
fn operation_permissions() {
    for m in ["preview", "guide", "background"] {
        let p = json!({"operation":m});
        assert!(desk_mode(&p, "controls").unwrap());
        assert!(desk_mode(&p, "activate").is_err());
        assert_eq!(desk_mode(&p, "write").is_ok(), m == "background");
    }
    assert!(desk_mode(&json!({"operation":"unknown"}), "controls").is_err());
    assert!(!desk_mode(&json!({}), "invoke").unwrap());
}
