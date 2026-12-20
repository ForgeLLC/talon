use crate::{control, operation, Reply, Store};
use std::{
    hash::{BuildHasher, RandomState},
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow};

const ADDRESS: &str = "127.0.0.1:48763";
const ORIGIN: &str = "chrome-extension://pfodpphkhfalmibdlndgldfcmjikijpn";
const DENIED: &str = "Sesli indirme için tarayıcı izni ve normal çalışma kipi gerekli.";
const BUSY: &str = "Yerel aktarım kanalı meşgul. Önce bekleyen komutu durdur.";
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn permitted(window: &WebviewWindow, epoch: u64) -> Reply<()> {
    control::validate_session(epoch)?;
    operation::interactive(window)?;
    let prefs = control::preferences_read(&window.state::<Store>())?;
    if prefs["browser"] != true || prefs["offline"] == true {
        return Err(DENIED);
    }
    Ok(())
}

fn request(bytes: &[u8]) -> Option<(&str, &str)> {
    let mut lines = std::str::from_utf8(bytes)
        .ok()?
        .strip_suffix("\r\n\r\n")?
        .split("\r\n");
    let path = lines
        .next()?
        .strip_prefix("POST /talon/v1/")?
        .strip_suffix(" HTTP/1.1")?;
    let (action, binding) = path.split_once('/')?;
    if !matches!(action, "offer" | "claim")
        || binding.len() != 32
        || !binding.bytes().all(|x| x.is_ascii_hexdigit())
    {
        return None;
    }
    let (mut host, mut origin, mut length) = (false, false, false);
    for item in lines {
        let (key, value) = item.split_once(':')?;
        match key.to_ascii_lowercase().as_str() {
            "host" if !host && value.trim() == ADDRESS => host = true,
            "origin" if !origin && value.trim() == ORIGIN => origin = true,
            "content-length" if !length && value.trim() == "0" => length = true,
            "host" | "origin" | "content-length" | "transfer-encoding" => return None,
            _ => {}
        }
    }
    (origin && host && length).then_some((action, binding))
}

fn receive(stream: &mut TcpStream, buffer: &mut [u8]) -> Option<usize> {
    let delay = Some(Duration::from_millis(300));
    stream.set_read_timeout(delay).ok()?;
    stream.set_write_timeout(delay).ok()?;
    let start = Instant::now();
    let mut n = 0;
    while n < buffer.len() && start.elapsed() < Duration::from_millis(350) {
        let count = stream.read(&mut buffer[n..]).ok()?;
        if count == 0 {
            return None;
        }
        n += count;
        if buffer[..n].ends_with(b"\r\n\r\n") {
            return Some(n);
        }
    }
    None
}

#[tauri::command]
pub fn cancel_transfer(window: WebviewWindow) -> Reply<()> {
    if window.label() != "main" {
        return Err(DENIED);
    }
    GENERATION.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn queue_transfer(window: WebviewWindow) -> Reply<String> {
    let epoch = control::session_ticket()?;
    permitted(&window, epoch)?;
    let listener = TcpListener::bind(ADDRESS).map_err(|_| BUSY)?;
    listener.set_nonblocking(true).map_err(|_| BUSY)?;
    let key = GENERATION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    let code = format!("{:06}", RandomState::new().hash_one(key) % 1_000_000);
    let shown = code.clone();
    std::thread::Builder::new().name("talon-transfer".into()).spawn(move||{
        let until=Instant::now()+Duration::from_secs(60);
        let mut accepted=None;
        let active=||Instant::now()<until && GENERATION.load(Ordering::SeqCst)==key;
        let mut connections=0;
        while active() && connections<100{
            let Ok((mut socket,_))=listener.accept() else{
                std::thread::sleep(Duration::from_millis(80));
                continue;
            };
            connections+=1;
            let mut buf=[0;4096];
            let Some(n)=receive(&mut socket,&mut buf) else{continue};
            let Some((action,binding))=request(&buf[..n]) else{continue};
            if !active() || permitted(&window,epoch).is_err(){break;}
            if accepted.is_none() && action=="offer"{accepted=Some(binding.to_owned());}
            if accepted.as_deref()!=Some(binding){continue;}
            let body=format!("{} {}",action,code);
            let reply=format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
            if active(){let _=socket.write_all(reply.as_bytes());}
            if action=="claim"{break;}
        }
    }).map_err(|_|BUSY)?;
    Ok(shown)
}

#[test]
fn bridge_is_extension_only() {
    let raw=format!("POST /talon/v1/offer/0123456789abcdef0123456789abcdef HTTP/1.1\r\nHost: {ADDRESS}\r\nOrigin: {ORIGIN}\r\nContent-Length: 0\r\n\r\n");
    assert!(request(raw.as_bytes()).is_some());
    for item in [
        raw.replace(ORIGIN, "https://site.invalid"),
        raw.replace(ADDRESS, "localhost"),
        raw.replace("offer", "run"),
        raw.replace("POST", "GET"),
        raw.replace("Host:", "Origin: null\r\nHost:"),
        raw.replace("Length: 0", "Length: 1"),
    ] {
        assert!(request(item.as_bytes()).is_none());
    }
}
