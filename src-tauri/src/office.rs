use crate::{control, Reply, Store};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{Manager, State, WebviewWindow};
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};
const ERROR: &str = "Yerel dosya aracı çalışmadı. Office motoru kurulumunu denetleyin.";
static RUNNING: AtomicBool = AtomicBool::new(false);
static CANCEL: std::sync::Mutex<Option<(String, tokio::sync::oneshot::Sender<()>)>> =
    std::sync::Mutex::new(None);
#[tauri::command]
pub fn office_cancel(window: WebviewWindow, key: String) -> Reply<()> {
    if window.label() != "main" || key.len() != 36 {
        return Err(ERROR);
    }
    let mut active = CANCEL.lock().map_err(|_| ERROR)?;
    if !active.as_ref().is_some_and(|(id, _)| id == &key) {
        return Err("Bu inceleme etkin değil.");
    }
    if let Some((_, sender)) = active.take() {
        sender.send(()).map_err(|_| ERROR)?;
    }
    Ok(())
}
struct Active;
impl Drop for Active {
    fn drop(&mut self) {
        if let Ok(mut active) = CANCEL.lock() {
            active.take();
        }
        RUNNING.store(false, Ordering::Release);
    }
}
#[tauri::command]
pub async fn office_run(
    window: WebviewWindow,
    store: State<'_, Store>,
    request: Value,
    key: Option<String>,
) -> Reply<Value> {
    if window.label() != "main" || request.to_string().len() > 32000 {
        return Err("Dosya isteği geçersiz.");
    }
    let ticket = control::session_ticket()?;
    if !matches!(
        request["op"].as_u64(),
        Some(61 | 64 | 65 | 66 | 67 | 73 | 78 | 80 | 81 | 83 | 84 | 90 | 112 | 114 | 117 | 120)
    ) {
        crate::operation::require_normal(&store)?;
    }
    if RUNNING.swap(true, Ordering::AcqRel) {
        return Err("Diğer dosya işleminin bitmesini bekleyin.");
    }
    let _active = Active;
    let (sender, mut cancel) = tokio::sync::oneshot::channel();
    let cancellable = key.as_ref().is_some_and(|k| k.len() == 36)
        && matches!(
            request["op"].as_u64(),
            Some(
                61 | 62
                    | 64
                    | 65
                    | 66
                    | 67
                    | 73
                    | 78
                    | 80
                    | 81
                    | 83
                    | 84
                    | 90
                    | 112
                    | 114
                    | 117
                    | 118
                    | 120
            )
        );
    if cancellable {
        *CANCEL.lock().map_err(|_| ERROR)? = Some((key.unwrap_or_default(), sender));
    }
    tokio::select! { biased;
    _=&mut cancel, if cancellable=>return Err("İnceleme durduruldu."),
    auth=control::guard(&window, &store, false)=>auth?,
    }
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or(ERROR)?).join("TalonOffice");
    let voice = window
        .path()
        .resource_dir()
        .map_err(|_| ERROR)?
        .join("engine/voice");
    let threshold = control::preferences_read(&store)?["documentHeat"]
        .as_u64()
        .filter(|n| (1..=110).contains(n))
        .unwrap_or(0) as f64;
    let max_seconds = if request["op"] == 118 { 3600 } else { 200 };
    let examine = |request: Value| {
        let window = &window;
        let root = &root;
        let voice = &voice;
        async move {
            let args = STANDARD
                .encode(serde_json::to_vec(&json!([request, root, voice])).map_err(|_| ERROR)?);
            let payload = format!("{}\nimport base64\nprint(json.dumps(serve(*json.loads(base64.b64decode('{args}'))),ensure_ascii=False))\n",include_str!("../../runtime/office.py"));
            control::validate_session(ticket)?;
            let mut child = Command::new(root.join("venv/Scripts/python.exe"))
                .args(["-I", "-B", "-X", "utf8", "-"])
                .current_dir(&root)
                .creation_flags(0x08000000)
                .kill_on_drop(true)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| ERROR)?;
            child
                .stdin
                .take()
                .ok_or(ERROR)?
                .write_all(payload.as_bytes())
                .await
                .map_err(|_| ERROR)?;
            let output = if threshold > 0.0 {
                use std::os::windows::io::BorrowedHandle;
                let raw = child.raw_handle().ok_or(ERROR)?;
                // Kopya tutamaç yalnız bu görev sürecine bağlı kalır.
                let handle = unsafe { BorrowedHandle::borrow_raw(raw) }
                    .try_clone_to_owned()
                    .map_err(|_| ERROR)?;
                tokio::select! {
                    result=child.wait_with_output()=>result.map_err(|_|ERROR)?,
                    _=watch_temperature(window,handle,threshold)=>return Err(ERROR)
                }
            } else {
                child.wait_with_output().await.map_err(|_| ERROR)?
            };
            control::validate_session(ticket)?;
            if !output.status.success() || output.stdout.len() > 500_000 {
                return Err(ERROR);
            }
            serde_json::from_slice::<Value>(&output.stdout).map_err(|_| ERROR)
        }
    };
    let run = async {
        if let Some(second) = request.get("parallel") {
            if !matches!(
                request["op"].as_u64(),
                Some(61 | 65 | 66 | 67 | 78 | 80 | 81 | 83 | 84 | 112 | 114 | 117 | 120)
            ) {
                return Err("Bu işlem paralel okumaya uygun değil.");
            }
            let path = second
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 6000)
                .ok_or(ERROR)?;
            let mut other = request.clone();
            other["path"] = json!(path);
            let (a, b) = tokio::join!(examine(request.clone()), examine(other));
            let mut rows = Vec::new();
            for (i, response) in [a, b].into_iter().enumerate() {
                rows.push(format!("Belge {}", i + 1));
                match response {
                    Ok(v) => {
                        if let Some(list) = v["rows"].as_array() {
                            rows.extend(list.iter().filter_map(|v| v.as_str().map(str::to_owned)))
                        } else {
                            rows.push(v["error"].as_str().unwrap_or(ERROR).to_string())
                        }
                    }
                    Err(e) => rows.push(e.to_string()),
                }
            }
            control::validate_session(ticket)?;
            Ok(json!({"rows":rows}))
        } else {
            examine(request).await
        }
    };
    tokio::select! {biased;
    _=cancel,if cancellable=>Err("İnceleme durduruldu."),
    result=timeout(Duration::from_secs(max_seconds),run)=>result.map_err(|_|"Dosya işlemi zaman aşımına uğradı.")?
    }
}

use std::os::windows::io::{AsRawHandle, OwnedHandle};
use windows_sys::Win32::System::Threading::{
    GetPriorityClass, GetProcessAffinityMask, SetPriorityClass, SetProcessAffinityMask,
    IDLE_PRIORITY_CLASS,
};

fn throttle(held: bool, threshold: f64, measured: Option<f64>) -> bool {
    match measured {
        Some(t) if t.is_finite() => t >= threshold - if held { 3.0 } else { 0.0 },
        _ => true,
    }
}

struct Budget {
    mask: usize,
    priority: u32,
}
impl Budget {
    fn read(handle: &OwnedHandle) -> Self {
        let mut mask = 0;
        let mut system = 0;
        unsafe {
            if GetProcessAffinityMask(handle.as_raw_handle(), &mut mask, &mut system) == 0 {
                mask = 0
            }
            Self {
                mask,
                priority: GetPriorityClass(handle.as_raw_handle()),
            }
        }
    }
    fn apply(&self, handle: &OwnedHandle, hot: bool) {
        let raw = handle.as_raw_handle();
        unsafe {
            if self.priority != 0 {
                SetPriorityClass(
                    raw,
                    if hot {
                        IDLE_PRIORITY_CLASS
                    } else {
                        self.priority
                    },
                );
            }
            if self.mask.count_ones() > 1 {
                let first = self.mask & self.mask.wrapping_neg();
                SetProcessAffinityMask(raw, if hot { first } else { self.mask });
            }
        }
    }
}
async fn watch_temperature(window: &WebviewWindow, handle: OwnedHandle, threshold: f64) {
    let budget = Budget::read(&handle);
    let mut held = false;
    let mut retry = false;
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let reading = timeout(
            Duration::from_secs(10),
            crate::routines::resource_action(window.clone(), "temperature".into(), String::new()),
        )
        .await
        .ok()
        .and_then(Result::ok)
        .and_then(|v| v.as_f64());
        let next = throttle(held, threshold, reading);
        if next != held || retry {
            budget.apply(&handle, next);
            let observed = Budget::read(&handle);
            let mask = if next {
                budget.mask & budget.mask.wrapping_neg()
            } else {
                budget.mask
            };
            let priority = if next {
                IDLE_PRIORITY_CLASS
            } else {
                budget.priority
            };
            retry = (budget.mask != 0 && observed.mask != mask)
                || (budget.priority != 0 && observed.priority != priority);
            held = next;
        }
    }
}

#[test]
fn thermal_hysteresis() {
    assert!(!throttle(false, 75.0, Some(74.0)));
    assert!(throttle(false, 75.0, Some(75.0)));
    assert!(throttle(true, 75.0, Some(74.0)));
    assert!(!throttle(true, 75.0, Some(71.0)));
    assert!(throttle(false, 75.0, None));
}
#[test]
fn budget_restores_own_fixture() {
    use std::os::windows::process::CommandExt;
    let mut child = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Sleep -Seconds 4",
        ])
        .creation_flags(0x08000000)
        .spawn()
        .unwrap();
    let handle = std::os::windows::io::AsHandle::as_handle(&child)
        .try_clone_to_owned()
        .unwrap();
    let original = Budget::read(&handle);
    original.apply(&handle, true);
    let slow = Budget::read(&handle);
    original.apply(&handle, false);
    let restored = Budget::read(&handle);
    let _ = child.kill();
    let _ = child.wait();
    assert_eq!(slow.priority, IDLE_PRIORITY_CLASS);
    if original.mask != 0 {
        assert_eq!(slow.mask.count_ones(), 1);
    }
    assert_eq!(restored.priority, original.priority);
    assert_eq!(restored.mask, original.mask);
}
