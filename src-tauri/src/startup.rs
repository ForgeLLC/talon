use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::{window::Color, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetWindowLongW, SetLayeredWindowAttributes, SetWindowLongW, GWL_EXSTYLE, LWA_ALPHA,
    WS_EX_LAYERED,
};

static TRANSITION: AtomicBool = AtomicBool::new(false);

pub fn begin(app: &AppHandle) {
    if TRANSITION.swap(true, Ordering::AcqRel) {
        return;
    }
    let result = WebviewWindowBuilder::new(app, "splash", WebviewUrl::App("splash.html".into()))
        .title("Talon Logo")
        .devtools(false)
        .inner_size(520., 520.)
        .center()
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .always_on_top(true)
        .focused(false)
        .focusable(false)
        .skip_taskbar(true)
        .build();
    let Ok(splash) = result else {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.show();
        }
        TRANSITION.store(false, Ordering::Release);
        return;
    };
    let _ = splash.set_ignore_cursor_events(true);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(6)).await;
        if splash.hwnd().is_ok() {
            reveal(splash, false).await;
        }
    });
}

#[tauri::command]
pub async fn replay(window: WebviewWindow) {
    if window.label() == "main" {
        begin(window.app_handle())
    }
}
#[tauri::command]
pub async fn reveal(window: WebviewWindow, animate: bool) {
    if window.label() != "splash" || window.hwnd().is_err() {
        return;
    }
    let main = window.get_webview_window("main");
    if window.destroy().is_err() {
        return;
    }
    if let Some(main) = main {
        let full = main.is_resizable().unwrap_or(false);
        let style = if animate && full {
            set_alpha(&main, 0)
        } else {
            None
        };
        let _ = main.show();
        if let Some(original) = style {
            let start = Instant::now();
            loop {
                tokio::time::sleep(Duration::from_millis(16)).await;
                let t = (start.elapsed().as_secs_f32() / 0.85).min(1.);
                let alpha = (255. * t * t * (3. - 2. * t)).round() as u8;
                if set_alpha(&main, alpha).is_none() || t >= 1. {
                    break;
                }
            }
            if let Ok(handle) = main.hwnd() {
                // Restore the window style after the transition so WebView2 keeps normal composition.
                unsafe {
                    SetWindowLongW(handle.0, GWL_EXSTYLE, original);
                }
            }
        }
        if full {
            let _ = main.set_focus();
        }
    }
    TRANSITION.store(false, Ordering::Release);
}

fn set_alpha(window: &WebviewWindow, alpha: u8) -> Option<i32> {
    let handle = window.hwnd().ok()?.0;
    // Only change the layered bit of Talon's own top-level window.
    unsafe {
        let style = GetWindowLongW(handle, GWL_EXSTYLE);
        if style & WS_EX_LAYERED as i32 == 0 {
            SetWindowLongW(handle, GWL_EXSTYLE, style | WS_EX_LAYERED as i32);
        }
        if SetLayeredWindowAttributes(handle, 0, alpha, LWA_ALPHA) == 0 {
            SetWindowLongW(handle, GWL_EXSTYLE, style);
            return None;
        }
        Some(style)
    }
}
