use crate::Reply;
use std::ffi::c_void;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_YESNO,
};

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: *mut c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show: i32,
    ) -> *mut c_void;
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn uri(recipient: &str, body: &str) -> Reply<String> {
    let invalid = "Alıcı veya metin geçersiz. Uzun yanıtları EML olarak kaydet.";
    let (local, domain) = recipient.split_once('@').ok_or(invalid)?;
    if local.is_empty()
        || local.len() > 64
        || recipient.len() > 254
        || local.starts_with('.')
        || local.ends_with('.')
        || recipient.contains("..")
        || !local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
        || !domain.contains('.')
        || domain.split('.').any(|s| {
            s.is_empty()
                || s.starts_with('-')
                || s.ends_with('-')
                || s.len() > 63
                || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        || body.trim().is_empty()
        || body.len() > 1800
        || body
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
    {
        return Err(invalid);
    }
    let mut url = format!("mailto:{recipient}?body=");
    for b in body.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            url.push(char::from(b))
        } else {
            url.push_str(&format!("%{b:02X}"))
        }
    }
    if url.len() > 1900 {
        return Err(invalid);
    }
    Ok(url)
}
#[tauri::command]
pub fn open_mail_draft(window: tauri::WebviewWindow, recipient: String, body: String) -> Reply<()> {
    let err = "Posta taslağı açılamadı.";
    crate::operation::interactive(&window)?;
    if window.label() != "main" || !window.is_focused().unwrap_or(false) {
        return Err(err);
    }
    let url = wide(&uri(&recipient, &body)?);
    let ticket = crate::control::session_ticket()?;
    let hwnd = window.hwnd().map_err(|_| err)?.0;
    let question=wide(&format!("Alıcı {recipient}\n\n{body}\n\nBu içerik varsayılan posta uygulamasına aktarılacak. Ek içermez. Gönderim yapılmaz. Devam edilsin mi?"));
    let title = wide("Talon · Taslak aktarımı");
    let open = wide("open");
    if unsafe {
        MessageBoxW(
            hwnd,
            question.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2,
        )
    } != IDYES
    {
        return Err("Aktarım iptal edildi.");
    }
    crate::control::validate_session(ticket)?;
    let status = unsafe {
        ShellExecuteW(
            hwnd,
            open.as_ptr(),
            url.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if status as isize <= 32 {
        return Err(err);
    }
    Ok(())
}
#[test]
fn mailto_single_recipient() {
    assert!(uri("user@example.org?bcc=x@example.org", "hello").is_err());
    assert!(uri("a@example.org\r\n", "hello").is_err());
    assert!(uri("a@example.org", "&bcc=x\nö")
        .unwrap()
        .ends_with("?body=%26bcc%3Dx%0A%C3%B6"));
    assert!(uri("x@example.org", &"x".repeat(2000)).is_err());
}

pub fn open_source(window: &tauri::WebviewWindow, url: &str) -> Reply<()> {
    let error = "Kaynak açılamadı.";
    let handle = window.hwnd().map_err(|_| error)?.0;
    let ticket = crate::control::session_ticket()?;
    if !window.is_focused().unwrap_or(false) {
        return Err(error);
    }
    let question = wide(&format!(
        "Varsayılan tarayıcıda bu kaynak açılsın mı?\n\n{url}"
    ));
    if unsafe {
        MessageBoxW(
            handle,
            question.as_ptr(),
            wide("Talon · Kaynak").as_ptr(),
            MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2,
        )
    } != IDYES
    {
        return Err("İptal edildi.");
    }
    crate::control::validate_session(ticket)?;
    if unsafe {
        ShellExecuteW(
            handle,
            wide("open").as_ptr(),
            wide(url).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    } as usize
        <= 32
    {
        return Err(error);
    }
    Ok(())
}
