use super::*;
use windows::Win32::{
    System::{
        Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        Variant::VARIANT,
    },
    UI::Accessibility::*,
};
type Element = IUIAutomationElement;
const NO_URL: &str = "Chrome sekmesinin adresi doğrulanamadı. Sayfayı açık ve görünür tut.";
const BLOCKED: &str = "Hassas veya izin verilmeyen alan adı. Paylaşım durdu.";
pub(super) fn rules(window: &tauri::WebviewWindow) -> Reply<String> {
    use tauri::Manager;
    let prefs = crate::control::preferences_read(&window.state::<crate::Store>())?;
    Ok(prefs["screen"]["blocked"]
        .as_str()
        .unwrap_or_default()
        .to_owned())
}
pub(super) fn intersects(h: HWND, m: HMONITOR) -> bool {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let mut r = RECT::default();
    unsafe {
        if GetMonitorInfoW(m, &mut info) == 0 || GetWindowRect(h, &mut r) == 0 {
            return true;
        }
    }
    let a = info.rcMonitor;
    r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top
}
pub(super) fn is_chrome(h: HWND) -> bool {
    executable(h) == "chrome.exe"
}
fn browser_name(name: &str) -> bool {
    matches!(
        name,
        "chrome.exe"
            | "msedge.exe"
            | "brave.exe"
            | "firefox.exe"
            | "opera.exe"
            | "vivaldi.exe"
            | "arc.exe"
            | "browser.exe"
            | "zen.exe"
    )
}
pub(super) fn is_browser(h: HWND) -> bool {
    browser_name(&executable(h))
}
fn executable(h: HWND) -> String {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if p.is_null() {
            return String::new();
        }
        let mut path = [0u16; 1024];
        let mut len = 1024;
        let ok = QueryFullProcessImageNameW(p, 0, path.as_mut_ptr(), &mut len);
        CloseHandle(p);
        if ok == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&path[..len as usize])
            .rsplit('\\')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase()
    }
}
pub(super) fn checked(raw: &str, rules: &str) -> Reply<String> {
    let mut u = tauri::Url::parse(raw).map_err(|_| NO_URL)?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some()
    {
        return Err(NO_URL);
    }
    let host = u.host_str().ok_or(NO_URL)?.trim_end_matches('.');
    let builtin="turkiye.gov.tr\nkuveytturk.com.tr\nfinansbank.com.tr\nqnb.com.tr\nteb.com.tr\ning.com.tr\nhayatfinans.com.tr\nalbaraka.com.tr\nacibadem.com.tr\nmemorial.com.tr\nbank\nsaglik.gov.tr\nenabiz.gov.tr\nmhrs.gov.tr\nisbank.com.tr\nakbank.com\nyapikredi.com.tr\nziraatbank.com.tr\ngarantibbva.com.tr\nhsbc.com";
    if host.split('.').any(|p| {
        [
            "bank",
            "banking",
            "bankasi",
            "hastane",
            "hospital",
            "patient",
            "healthcare",
            "saglik",
            "enabiz",
        ]
        .iter()
        .any(|word| p.contains(word))
    }) || builtin.lines().chain(rules.split(['\n', ','])).any(|part| {
        let item = part.trim().trim_start_matches("*.").trim_matches('.');
        if item.is_empty() {
            return false;
        }
        let full = if item.contains("://") {
            item.to_owned()
        } else {
            format!("https://{item}")
        };
        let Ok(rule) = tauri::Url::parse(&full) else {
            return true;
        };
        let Some(domain) = rule.host_str() else {
            return true;
        };
        let domain = domain.trim_end_matches('.');
        host == domain || host.ends_with(&format!(".{domain}"))
    }) {
        return Err(BLOCKED);
    }
    u.set_query(None);
    u.set_fragment(None);
    if u.as_str().len() > 420 {
        return Err(NO_URL);
    }
    Ok(u.to_string())
}
fn by_type(c: &IUIAutomation, t: UIA_CONTROLTYPE_ID) -> Reply<IUIAutomationCondition> {
    unsafe {
        c.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(t.0))
            .map_err(|_| NO_URL)
    }
}
fn active_doc(h: HWND) -> Reply<(IUIAutomation, Element)> {
    unsafe {
        let c: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|_| NO_URL)?;
        let root = c
            .ElementFromHandle(windows::Win32::Foundation::HWND(h))
            .map_err(|_| NO_URL)?;
        let condition = by_type(&c, UIA_DocumentControlTypeId)?;
        for _ in 0..4 {
            if let Ok(doc) = root.FindFirst(TreeScope_Descendants, &condition) {
                if !doc.CurrentIsOffscreen().map_err(|_| NO_URL)?.as_bool() {
                    return Ok((c, doc));
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        Err(NO_URL)
    }
}
fn address(doc: &Element, rules: &str) -> Reply<String> {
    unsafe {
        let value: IUIAutomationValuePattern = doc
            .GetCurrentPatternAs(UIA_ValuePatternId)
            .map_err(|_| NO_URL)?;
        checked(
            &value.CurrentValue().map_err(|_| NO_URL)?.to_string(),
            rules,
        )
    }
}
pub(super) fn url(h: HWND, rules: &str) -> Reply<String> {
    let _apt = Apartment::new().map_err(|_| NO_URL)?;
    let (_, doc) = active_doc(h)?;
    address(&doc, rules)
}
fn resolve(own: HWND, source: &str) -> Reply<HWND> {
    let h = windows(own)
        .into_iter()
        .find(|h| window_key(*h) == source)
        .ok_or(STALE)?;
    if !is_chrome(h) {
        return Err("Erişilebilir sayfa için Chrome penceresi seç.");
    }
    Ok(h)
}
fn fields(c: &IUIAutomation, doc: &Element) -> Reply<Vec<(String, Element)>> {
    let mut found = Vec::new();
    unsafe {
        for t in [
            UIA_EditControlTypeId,
            UIA_ComboBoxControlTypeId,
            UIA_CheckBoxControlTypeId,
            UIA_RadioButtonControlTypeId,
        ] {
            let items = doc
                .FindAll(TreeScope_Descendants, &by_type(c, t)?)
                .map_err(|_| STALE)?;
            for i in 0..items.Length().map_err(|_| STALE)?.min(80) {
                let item = items.GetElement(i).map_err(|_| STALE)?;
                if item.CurrentIsPassword().map_err(|_| STALE)?.as_bool()
                    || item.CurrentIsOffscreen().map_err(|_| STALE)?.as_bool()
                    || !item.CurrentIsEnabled().map_err(|_| STALE)?.as_bool()
                {
                    continue;
                }
                let name = item.CurrentName().map_err(|_| STALE)?.to_string();
                if !name.trim().is_empty() && name.len() < 200 {
                    found.push((name, item))
                }
            }
        }
    }
    Ok(found)
}
pub(super) fn snapshot(own: HWND, source: &str, rules: &str) -> Reply<serde_json::Value> {
    let h = resolve(own, source)?;
    let _apt = Apartment::new().map_err(|_| NO_URL)?;
    let (c, doc) = active_doc(h)?;
    let before = address(&doc, rules)?;
    let mut text = String::new();
    unsafe {
        let items = doc
            .FindAll(TreeScope_Descendants, &by_type(&c, UIA_TextControlTypeId)?)
            .map_err(|_| STALE)?;
        for i in 0..items.Length().map_err(|_| STALE)?.min(500) {
            let item = items.GetElement(i).map_err(|_| STALE)?;
            if item.CurrentIsPassword().map_err(|_| STALE)?.as_bool() {
                continue;
            }
            let s = item.CurrentName().map_err(|_| STALE)?.to_string();
            if !s.trim().is_empty() {
                text.extend(s.trim().chars().take(1200));
                text.push('\n')
            }
            if text.len() >= 12000 {
                break;
            }
        }
    }
    let controls: Vec<String> = fields(&c, &doc)?.into_iter().map(|(n, _)| n).collect();
    if window_key(h) != source
        || url(h, rules)? != before
        || !unsafe {
            c.CompareElements(&doc, &active_doc(h)?.1)
                .map_err(|_| STALE)?
                .as_bool()
        }
    {
        return Err(STALE);
    }
    Ok(
        serde_json::json!({"text":text.chars().take(4000).collect::<String>(),"url":before,"title":title(h),"fields":controls}),
    )
}
pub(super) fn focus(own: HWND, source: &str, expected: &str, name: &str, rules: &str) -> Reply<()> {
    let h = resolve(own, source)?;
    let mut cursor = POINT::default();
    unsafe {
        if GetCursorPos(&mut cursor) == 0 {
            return Err(CHROME);
        }
    }
    let _apt = Apartment::new().map_err(|_| NO_URL)?;
    let (c, doc) = active_doc(h)?;
    if address(&doc, rules)? != expected {
        return Err(STALE);
    }
    let mut matches = fields(&c, &doc)?.into_iter().filter(|(n, _)| n == name);
    let (_, item) = matches.next().ok_or(STALE)?;
    if matches.next().is_some() {
        return Err("Aynı isimde birden çok alan var.");
    }
    unsafe {
        mouse_still(cursor)?;
        if GetForegroundWindow() == own {
            SetForegroundWindow(h);
        }
        wait_for_idle(h, &mut cursor, &title(h))?;
        if !c
            .CompareElements(&doc, &active_doc(h)?.1)
            .map_err(|_| STALE)?
            .as_bool()
            || url(h, rules)? != expected
            || item.CurrentIsPassword().map_err(|_| STALE)?.as_bool()
            || item.CurrentName().map_err(|_| STALE)?.to_string() != name
            || GetForegroundWindow() != h
        {
            return Err(STALE);
        }
        mouse_still(cursor)?;
        item.SetFocus().map_err(|_| STALE)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn domain_forms() {
        for rule in [
            "*.örnek.test",
            "https://ÖRNEK.test./sayfa",
            "xn--rnek-4qa.test",
        ] {
            assert!(checked("https://alt.örnek.test", rule).is_err(), "{rule}");
        }
        assert!(checked("https://giris.turkiye.gov.tr", "").is_err());
        assert!(checked("https://qnb.com.tr", "").is_err());
        for name in ["chrome.exe", "firefox.exe", "msedge.exe", "brave.exe"] {
            assert!(browser_name(name))
        }
        assert!(!browser_name("notepad.exe"));
    }
    #[test]
    fn boundaries() {
        assert_eq!(
            checked("https://example.org/a?token=x#s", "").unwrap(),
            "https://example.org/a"
        );
        for s in [
            "https://a.isbank.com.tr./",
            "https://example.org",
            "https://test.example.org",
            "file:///c:/x",
            "https://abc:123@other.test/",
            "chrome://settings",
        ] {
            assert!(checked(s, "example.org").is_err())
        }
        assert!(checked("https://notexample.org", "example.org").is_ok());
    }
}
#[cfg(test)]
#[test]
#[ignore = "Ayrı Chrome test penceresi gerektirir"]
fn chrome_fixture() {
    let id =
        std::env::var("TALON_TAB_FIXTURE").expect("node test/screen-chrome.mjs ile çalıştırın");
    assert_eq!(id.len(), 36);
    let own = null_mut();
    let h = windows(own)
        .into_iter()
        .find(|h| title(*h).contains(&id))
        .expect("Chrome deneme penceresi");
    let source = window_key(h);
    let _guard = Apartment::new().unwrap();
    let (c, _) = active_doc(h).unwrap();
    assert!(meeting_page(&title(h)));
    assert!(has_call(&c, h, true).unwrap());
    assert!(is_browser(h));
    assert_eq!(url(h, "").unwrap(), "http://127.0.0.1:18991/price");
    assert!(url(h, "http://127.0.0.1:18991/path").is_err());
    if std::env::var("TALON_FIXTURE_EDGE").is_ok() {
        assert_eq!(executable(h), "msedge.exe");
        return;
    }
    let (uri, position) = scroll_level(h, "").expect("Kaydırma düzeyi");
    assert_eq!(position, 0.0);
    assert_eq!(uri, "http://127.0.0.1:18991/price");
    let result = snapshot(own, &source, "").expect("Chrome okuma");
    assert_eq!(result["url"], "http://127.0.0.1:18991/price");
    assert!(result["text"].as_str().unwrap().contains("Fiyat"));
    assert!(result["fields"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "Arama"));
    assert!(!result.to_string().contains("XYZ-PRIVATE"));
    assert!(snapshot(own, &source, "127.0.0.1").is_err());
    assert!(focus(
        own,
        &source,
        "http://127.0.0.1:18991/unrelated",
        "Arama",
        ""
    )
    .is_err());
}

fn fold(input: &str) -> String {
    input.replace('İ', "i").replace('ı', "i").to_lowercase()
}
fn meeting_page(title: &str) -> bool {
    let t = fold(title);
    [
        "meet - ",
        "google meet",
        "meet.google.com",
        "microsoft teams",
        "teams meeting",
        "teams toplantisi",
        "zoom meeting",
        "zoom workplace",
        "zoom toplantisi",
        "zoom.us",
        "webex",
        "jitsi meet",
        "whereby",
        "discord",
    ]
    .iter()
    .any(|key| t.contains(key))
}
fn active_title(title: &str) -> bool {
    let t = fold(title);
    if [
        "join",
        "katil",
        "önizleme",
        "preview",
        "toplantiya bağlan",
        "sign in",
        "oturum aç",
        "planla",
        "schedule",
    ]
    .iter()
    .any(|s| t.contains(s))
    {
        return false;
    }
    [
        "zoom meeting",
        "zoom toplantisi",
        "webex meeting",
        "webex toplantisi",
        "meeting with ",
        "call with ",
        "görüşme devam ediyor",
        "toplanti devam ediyor",
        "in a meeting",
        "in a call",
    ]
    .iter()
    .any(|s| t == *s || t.starts_with(&format!("{s} ")) || t.contains(&format!(" | {s}")))
}
fn leave_control(name: &str) -> bool {
    let t = fold(name);
    [
        "leave call",
        "leave meeting",
        "end call",
        "end meeting",
        "hang up",
        "end video call",
        "disconnect call",
        "aramayi sonlandir",
        "görüşmeyi sonlandir",
        "aramadan ayril",
        "görüşmeden ayril",
        "toplantidan ayril",
        "toplantiyi sonlandir",
        "aramayi bitir",
        "görüşmeyi bitir",
        "aramayi kapat",
        "görüşmeden çik",
        "toplantidan çik",
        "aramadan çik",
    ]
    .iter()
    .any(|s| t == *s || t.starts_with(&format!("{s} ")) || t.starts_with(&format!("{s}(")))
}
fn has_call(c: &IUIAutomation, h: HWND, browser: bool) -> Reply<bool> {
    unsafe {
        let root = c
            .ElementFromHandle(windows::Win32::Foundation::HWND(h))
            .map_err(|_| STALE)?;
        let parent = if browser {
            root.FindFirst(
                TreeScope_Descendants,
                &by_type(c, UIA_DocumentControlTypeId)?,
            )
            .map_err(|_| STALE)?
        } else {
            root
        };
        let items = parent
            .FindAll(TreeScope_Descendants, &by_type(c, UIA_ButtonControlTypeId)?)
            .map_err(|_| STALE)?;
        let mut leave = false;
        let mut mic = false;
        for i in 0..items.Length().map_err(|_| STALE)?.min(160) {
            let Ok(item) = items.GetElement(i) else {
                continue;
            };
            if item.CurrentIsOffscreen().map_or(true, |v| v.as_bool()) {
                continue;
            }
            let Ok(name) = item.CurrentName() else {
                continue;
            };
            let label = fold(&name.to_string());
            if leave_control(&label) {
                return Ok(true);
            }
            leave |= ["leave", "ayril", "disconnect", "bağlantiyi kes"]
                .iter()
                .any(|s| label == *s || label.starts_with(&format!("{s} (")));
            mic |= ["mute", "microphone", "mikrofon", "sesi kapat", "sesi aç"]
                .iter()
                .any(|s| label.contains(s));
            if mic && leave {
                return Ok(true);
            }
        }
        Ok(false)
    }
}
pub(super) fn meeting(browser: bool) -> bool {
    let Ok(_apt) = Apartment::new() else {
        return true;
    };
    let Ok(c) = (unsafe {
        CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
    }) else {
        return true;
    };
    let mut h = unsafe { GetTopWindow(null_mut()) };
    for _ in 0..512 {
        if h.is_null() {
            break;
        }
        let current = h;
        h = unsafe { GetWindow(current, GW_HWNDNEXT) };
        if unsafe { IsWindowVisible(current) == 0 || GetWindowTextLengthW(current) == 0 } {
            continue;
        }
        let name = executable(current);
        let web = browser_name(&name);
        let desktop = matches!(
            name.as_str(),
            "zoom.exe"
                | "ms-teams.exe"
                | "teams.exe"
                | "webex.exe"
                | "webexmta.exe"
                | "ciscocollabhost.exe"
        );
        if !(desktop || (browser && web)) {
            continue;
        }
        let t = title(current);
        if web && !meeting_page(&t) {
            continue;
        }
        if desktop && active_title(&t) {
            return true;
        }
        if has_call(&c, current, web).unwrap_or(false) {
            return true;
        }
    }
    false
}
#[cfg(test)]
#[test]
fn calls() {
    assert!(meeting_page("Meet - abc-abcd-efg - Google Chrome"));
    assert!(!active_title("Zoom Workplace"));
    assert!(!active_title("Microsoft Teams"));
    assert!(!active_title("Zoom Meeting - Join"));
    assert!(!active_title("Webex Meetings"));
    assert!(active_title("Zoom Meeting"));
    assert!(leave_control("Aramayı sonlandır (Ctrl+Alt+H)"));
    assert!(leave_control("Leave call"));
    assert!(!leave_control("Join meeting"));
}

pub(super) fn scroll_level(h: HWND, rules: &str) -> Reply<(String, f64)> {
    let _apt = Apartment::new().map_err(|_| NO_URL)?;
    let (_, doc) = active_doc(h)?;
    let source = address(&doc, rules)?;
    unsafe {
        let scroller: IUIAutomationScrollPattern = doc
            .GetCurrentPatternAs(UIA_ScrollPatternId)
            .map_err(|_| STALE)?;
        let level = scroller.CurrentVerticalScrollPercent().map_err(|_| STALE)?;
        if !(0.0..=100.0).contains(&level) {
            return Err(STALE);
        }
        Ok((source, level))
    }
}
