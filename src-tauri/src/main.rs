#![windows_subsystem = "windows"]
mod clipboard;
mod verify;
mod transfer;
mod anchors;
mod operation;
mod bar;
mod job_journal;
mod drafts;
mod connect;
mod control;
mod desktop;
mod downloads;
mod models;
mod office;
mod pointer;
mod routines;
mod screen;
mod session;
mod startup;
mod voicetime;
mod workflows;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{process::Stdio, sync::Mutex, time::Duration};
use tauri::{Manager, State};
use tokio::{io::AsyncWriteExt, process::Command, sync::oneshot, time::timeout};
type Reply<T> = Result<T, &'static str>;
struct Store(Mutex<Connection>);
#[derive(Default)]
struct Job([Mutex<Option<(String,oneshot::Sender<()>)>>; 2]);
#[tauri::command]
fn cancel_brain(window:tauri::WebviewWindow,job:State<Job>,ticket:String) -> Reply<()> {
    if window.label()!="main" || !valid_ticket(&ticket) {return Err(ENGINE)}
    let mut slot=job.0[0].lock().map_err(|_|ENGINE)?;
    if slot.as_ref().is_some_and(|(id,_)| *id==ticket) {
        if let Some((_,tx))=slot.take(){let _=tx.send(());}
    }
    Ok(())
}
fn valid_ticket(s:&str)->bool{
    s.len()==36 && s.bytes().enumerate().all(|(i,b)|if matches!(i,8|13|18|23){b==b'-'}else{b.is_ascii_hexdigit()})
}
fn check_brain(config:&Value,request:&Value,policy:&Value)->Reply<()>{
    if let Some(bound)=request.get("brain"){
        if !valid_ticket(bound["ticket"].as_str().unwrap_or("")) || request["mode"]!="chat" ||
           !request["screen"].is_object() || policy["captureEnabled"]!=true ||
           !["url","model","protocol"].iter().all(|key|bound[*key].is_string() && bound[*key]==config[*key]){
            return Err("Karar profili veya ekran izni değişti. Yeniden seç.");
        }
    }
    Ok(())
}
const DB: &str = "Yerel kayıt açılamadı.";
const VAULT: &str = "Windows kimlik kasası kullanılamadı.";
const ENGINE: &str = "Talon motoru başlatılamadı.";
fn vault(id: &str) -> Reply<keyring::Entry> {
    if id.len() != 32 || !id.bytes().all(|x| x.is_ascii_hexdigit()) {
        return Err(DB);
    }
    keyring::Entry::new("app.talon.provider", id).map_err(|_| VAULT)
}
#[tauri::command]
fn routes(store: State<Store>) -> Reply<Value> {
    let db = store.0.lock().map_err(|_| DB)?;
    let mut stmt = db
        .prepare("SELECT role,profile FROM routes")
        .map_err(|_| DB)?;
    let mut result = json!({});
    let mut rows = stmt.query([]).map_err(|_| DB)?;
    while let Some(row) = rows.next().map_err(|_| DB)? {
        let role: String = row.get(0).map_err(|_| DB)?;
        result[role] = Value::String(row.get(1).map_err(|_| DB)?);
    }
    Ok(result)
}

#[tauri::command]
async fn assign(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    role: String,
    id: String,
) -> Reply<()> {
    control::guard(&window, &store, false).await?;
    if !matches!(role.as_str(), "chat" | "vision" | "task" | "speech") {
        return Err(DB);
    }
    let db = store.0.lock().map_err(|_| DB)?;
    if !id.is_empty() {
        let protocol: String = db
            .query_row(
                "SELECT json_extract(config,'$.protocol') FROM profiles WHERE id=?1",
                [&id],
                |r| r.get(0),
            )
            .map_err(|_| DB)?;
        if protocol.starts_with("tts-") || protocol.starts_with("stt-") != (role == "speech") {
            return Err(DB);
        }
    }
    db.execute(
        "INSERT OR REPLACE INTO routes(role,profile) VALUES(?1,?2)",
        params![role, id],
    )
    .map_err(|_| DB)?;
    Ok(())
}

#[tauri::command]
fn profiles(store: State<Store>) -> Reply<Vec<Value>> {
    let db = store.0.lock().map_err(|_| DB)?;
    let mut stmt = db
        .prepare("SELECT id,config FROM profiles ORDER BY rowid DESC")
        .map_err(|_| DB)?;
    let mut rows = stmt.query([]).map_err(|_| DB)?;
    let mut list = vec![];
    while let Some(row) = rows.next().map_err(|_| DB)? {
        let config: String = row.get(1).map_err(|_| DB)?;
        let mut p: Value = serde_json::from_str(&config).map_err(|_| DB)?;
        p["id"] = Value::String(row.get(0).map_err(|_| DB)?);
        list.push(p);
    }
    Ok(list)
}
#[tauri::command]
async fn save(
    window: tauri::WebviewWindow,
    store: State<'_, Store>,
    config: Value,
    key: String,
) -> Reply<String> {
    control::guard(&window, &store, false).await?;
    let obj = config.as_object().ok_or(DB)?;
    if obj.len() != 4
        || ["name", "model", "url", "protocol"].iter().any(|k| {
            obj.get(*k)
                .and_then(Value::as_str)
                .is_none_or(|s| s.is_empty() || s.len() > 512)
        })
        || key.len() > 1200
    {
        return Err("Sağlayıcı bilgileri geçersiz.");
    }
    let db = store.0.lock().map_err(|_| DB)?;
    let id: String = db
        .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))
        .map_err(|_| DB)?;
    let entry = vault(&id)?;
    if !key.is_empty() {
        entry.set_password(&key).map_err(|_| VAULT)?;
    }
    if db
        .execute(
            "INSERT INTO profiles(id,config,locked) VALUES(?1,?2,?3)",
            params![id, config.to_string(), !key.is_empty()],
        )
        .is_err()
    {
        let _ = entry.delete_credential();
        return Err(DB);
    }
    Ok(id)
}
#[tauri::command]
async fn remove(window: tauri::WebviewWindow, store: State<'_, Store>, id: String) -> Reply<()> {
    control::guard(&window, &store, false).await?;
    let db = store.0.lock().map_err(|_| DB)?;
    let locked: bool = db
        .query_row("SELECT locked FROM profiles WHERE id=?1", [&id], |r| {
            r.get(0)
        })
        .map_err(|_| DB)?;
    if locked {
        match vault(&id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => (),
            _ => return Err(VAULT),
        }
    }
    db.execute("DELETE FROM profiles WHERE id=?1", [&id])
        .map_err(|_| DB)?;
    Ok(())
}
#[tauri::command]
fn stop(job: State<Job>) {
    screen::halt_navigation();
    for slot in &job.0 {
        if let Ok(mut guard) = slot.lock() {
            if let Some((_,tx)) = guard.take() {
                let _ = tx.send(());
            }
        }
    }
}
#[tauri::command]
async fn run(
    app: tauri::AppHandle,
    store: State<'_, Store>,
    job: State<'_, Job>,
    id: String,
    request: Value,
    candidate: Option<String>,
    window: tauri::WebviewWindow,
) -> Reply<Value> {
    let ticket = control::session_ticket()?; if request["mode"]=="computer"{operation::require_normal(&store)?;}
    let (config, locked): (String, bool) = store
        .0
        .lock()
        .map_err(|_| DB)?
        .query_row(
            "SELECT config,locked FROM profiles WHERE id=?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| DB)?;
    let key = if let Some(value) = candidate.as_ref() {
        models::validate_candidate(value, &request)?;
        control::guard(&window, &store, false).await?;
        value.clone()
    } else if locked {
        vault(&id)?.get_password().map_err(|_| VAULT)?
    } else {
        String::new()
    };
    let config: Value = serde_json::from_str(&config).map_err(|_| DB)?;
    if request["localOnly"] == true {
        let url = tauri::Url::parse(config["url"].as_str().ok_or(DB)?).map_err(|_| DB)?;
        if !matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
            || request["mode"] != "chat"
            || control::preferences_read(&store)?["captureEnabled"] != true {
            return Err("Bu işlem yalnız izinli yerel profille çalışır.");
        }
    }
    let refreshing = key.starts_with("talon-google:")
        && config["protocol"]
            .as_str()
            .is_some_and(|s| s.starts_with("stt-chirp-"));
    let input = serde_json::to_vec(&json!({"profile":config,"key":key,"request":request}))
        .map_err(|_| ENGINE)?;
    if input.len() > 4000000 {
        return Err("İstek çok büyük.");
    }
    let dir = app
        .path()
        .resource_dir()
        .map_err(|_| ENGINE)?
        .join("engine");
    let (tx, rx) = oneshot::channel();
    let slot = &job.0[usize::from(request["mode"] == "tts")];
    {
        let mut guard = slot.lock().map_err(|_| ENGINE)?;
        if guard.is_some() {
            return Err("Başka bir görev çalışıyor.");
        }
        *guard = Some((request["brain"]["ticket"].as_str().unwrap_or("").to_owned(),tx));
    }
    let mut receipt = None;
    let task = async {
        control::validate_session(ticket)?;
        {
            let db = store.0.lock().map_err(|_| DB)?;
            if request.get("brain").is_some() {
                if window.label()!="main" || candidate.is_some() {return Err(ENGINE)}
                check_brain(&config,&request,&control::read(&db)?)?;
            }
            receipt = control::authorize(&db, &id, &config, &request, refreshing)?;
            models::authorize(&db, &id, &request)?;
        }
        if !dir.join("worker.cjs").exists() {
            return Err("Motor dosyası bulunamadı.");
        }
        let mut cmd = Command::new(dir.join("node.exe"));
        cmd.env_clear();
        for k in [
            "SystemRoot",
            "WINDIR",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "LOCALAPPDATA",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramData",
            "APPDATA",
            "PATH",
        ] {
            if let Some(v) = std::env::var_os(k) {
                cmd.env(k, v);
            }
        }
        let mut child = cmd
            .arg("worker.cjs")
            .current_dir(dir)
            .creation_flags(0x08000000)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Süreç başlatılamadı.")?;
        control::validate_session(ticket)?;
        child
            .stdin
            .take()
            .ok_or(ENGINE)?
            .write_all(&input)
            .await
            .map_err(|_| ENGINE)?;
        if let Some(ticket) = request.get("speechTicket").and_then(Value::as_str) {
            use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
            let mut lines =
                BufReader::new(child.stdout.take().ok_or(ENGINE)?.take(128_000)).lines();
            let first = lines.next_line().await.map_err(|_| ENGINE)?.ok_or(ENGINE)?;
            let event: Value = serde_json::from_str(&first).map_err(|_| ENGINE)?;
            let result = if event["ticket"] == ticket
                && event["sentence"]
                    .as_str()
                    .is_some_and(|s| s.chars().count() <= 320)
            {
                let payload = serde_json::to_string(&event).map_err(|_| ENGINE)?;
                let _ = window.eval(format!(
                    "window.dispatchEvent(new CustomEvent('talon-sentence',{{detail:{payload}}}))"
                ));
                let line = lines.next_line().await.map_err(|_| ENGINE)?.ok_or(ENGINE)?;
                serde_json::from_str(&line).map_err(|_| ENGINE)?
            } else {
                event
            };
            if !child.wait().await.map_err(|_| ENGINE)?.success() {
                return Err(ENGINE);
            }
            return Ok(result);
        }
        let output = child.wait_with_output().await.map_err(|_| ENGINE)?;
        if !output.status.success() {
            return Err("Motor hata ile kapandı.");
        }
        serde_json::from_slice(&output.stdout).map_err(|_| "Motor yanıtı okunamadı.")
    };
    let result: Reply<Value> = tokio::select! {biased; _=rx=>Err("Görev durduruldu."),r=timeout(Duration::from_secs(100),task)=>r.unwrap_or(Err("Süre doldu."))};
    if let Some(key) = receipt {
        let outcome = match &result {
            Ok(v) if v.get("error").is_none() => "Yanıt alındı",
            Err("Görev durduruldu.") => "İptal",
            _ => "Başarısız",
        };
        if let Ok(db) = store.0.lock() {
            let _ = db.execute(
                "UPDATE receipts SET outcome=?1 WHERE id=?2",
                params![outcome, key],
            );
        }
    }
    if let Ok(mut g) = slot.lock() {
        if g.as_ref().is_some_and(|(_,sender)| sender.is_closed()) {
            g.take();
        }
    }
    if let Ok(reply) = &result {
        models::finish(&*store.0.lock().map_err(|_| DB)?, &id, reply, candidate)?;
    }
    result
}
#[tauri::command]
fn launch(tool: String, store: State<Store>) -> Reply<()> {
    return workflows::dispatch(&store, &tool, false);
}
fn main() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(pointer) = window.get_webview_window("pointer") {
                    let _ = pointer.destroy();
                }
            }
        })
        .setup(|app| {
            let path = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&path)?;
            let db = if cfg!(debug_assertions) && std::env::args().any(|v| v == "--test-memory") {
                Connection::open_in_memory()?
            } else {
                Connection::open(path.join("talon.sqlite3"))?
            };
            db.execute(
                "CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,config TEXT NOT NULL,locked INTEGER NOT NULL)",
                [],
            )?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS routes(role TEXT PRIMARY KEY, profile TEXT NOT NULL);
                CREATE TRIGGER IF NOT EXISTS clear_routes AFTER DELETE ON profiles BEGIN UPDATE routes SET profile='' WHERE profile=OLD.id; END;")?;
            control::setup(&db)?;
            routines::setup(&db)?;
            drafts::setup(&db)?;
            let options = control::read(&db).map_err(std::io::Error::other)?;
            app.manage(Store(Mutex::new(db)));
            app.manage(Job::default());
            if let Some(window) = app.get_webview_window("main") {
                let _ = bar::resize(&window, "start");
                control::watch(window.clone());
                bar::register(window.clone(),bar::preferred(&options));
                if options["intro"]==false || options["motion"]==false {window.show()?;return Ok(())}
            }
            startup::begin(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            downloads::download,
            downloads::pause_download,
            cancel_brain,clipboard::copy_mark,clipboard::copy_text,pointer::calibrate,pointer::pointer_ready,
            operation::local_services,operation::app_identity,operation::operation_mode,workflows::routine_library,pointer::annotate,voicetime::timed_voice,voicetime::move_dock,screen::speak,
            screen::read_tab,screen::focus_field,screen::sources,
            screen::input_mark,screen::inspect_frame,
            screen::reading_point,
            screen::open_research_source,connect::open_mail_draft,routines::outcomes,anchors::anchor,drafts::drafts,routines::resource_action,routines::routine_info,routines::routine_watch,routines::routine_tick,screen::forget_frame,verify::desk,transfer::queue_transfer,transfer::cancel_transfer,office::office_run,office::office_cancel,
workflows::workflow_load,
            workflows::workflow_save,
            workflows::move_planned,workflows::file_plan,workflows::try_alias,workflows::run_tool,
            screen::arrange,
            screen::voices,
            screen::meeting,
            models::google_connect,models::model_backup,models::model_limits,
            models::model_hardware,
            control::preferences,
            control::set_preferences,
            control::receipts,control::focus_settings,control::focus_system,
            control::switch_space,
            control::on_battery,
            control::startup_ready,
            screen::observe,
            screen::navigate,
            session::voice_session,
            bar::frame_action,
            bar::layout,
            job_journal::job_journal,
            bar::drag_bar,
            bar::transcribe,
            downloads::voice_status,
            downloads::install_voice,
            bar::shortcut_ready,
            bar::quit_bar,
            startup::replay,
            startup::reveal,
            launch,
            routes,
            assign,
            profiles,
            save,
            remove,
            run,
            stop
        ])
        .run(tauri::generate_context!())
        .expect("Talon başlatılamadı")
}
