#![windows_subsystem = "windows"]
use std::{env, io, os::windows::process::CommandExt, process::Command};

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(
        window: *mut std::ffi::c_void,
        text: *const u16,
        title: *const u16,
        flags: u32,
    ) -> i32;
}
fn main() {
    if !matches!(launch(), Ok(true)) {
        let text: Vec<_> =
            "Talon başlatılamadı. Kurulumu ve önceki sürümün imzalarını denetleyin.\0"
                .encode_utf16()
                .collect();
        let title: Vec<_> = "Talon\0".encode_utf16().collect();
        unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 16);
        }
        std::process::exit(1);
    }
}
fn launch() -> io::Result<bool> {
    let mut dir = env::current_exe()?;
    dir.pop();
    dir.push("startup");
    Ok(Command::new(dir.join("node.exe"))
        .arg(dir.join("boot.mjs"))
        .current_dir(&dir)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .creation_flags(0x08000000)
        .status()?
        .success())
}
