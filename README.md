<p align="center">
  <img src="docs/media/talon.svg" width="100%" alt="Talon — A voice bar for your desktop">
</p>

<p align="center">
  <a href="https://github.com/ForgeLLC/talon/releases/latest"><strong>Download for Windows, macOS or Linux</strong></a> &nbsp; · &nbsp;
  <a href="#first-run">First run</a> &nbsp; · &nbsp;
  <a href="#screenshots">Screenshots</a> &nbsp; · &nbsp;
  <a href="#build-from-source">Build from source</a>
</p>

<p align="center">
  <a href="https://github.com/ForgeLLC/talon/actions/workflows/windows.yml"><img src="https://github.com/ForgeLLC/talon/actions/workflows/windows.yml/badge.svg" alt="Desktop builds"></a>
  <a href="https://github.com/ForgeLLC/talon/releases"><img src="https://img.shields.io/github/v/release/ForgeLLC/talon?color=386fb5&amp;label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/interface-English%20%2F%20T%C3%BCrk%C3%A7e-243b59" alt="English and Turkish interface">
</p>

Talon sits above your apps. Expand the bar to speak or type, read text from a window, or step through a task. Collapse it when you want your screen back.

<p align="center"><img src="docs/media/dock.png" width="622" alt="Expanded Talon bar with microphone, screen access and task controls"></p>

## Downloads

Choose one application from [Releases](https://github.com/ForgeLLC/talon/releases/latest). The main downloads contain **no Whisper model or CUDA runtime**. Typed commands work without either.

| Platform | File ending | Launch |
| --- | --- | --- |
| Windows x64 | `windows-x64.zip` | Extract the entire folder and run `Talon.exe`. Requires [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). |
| macOS Apple silicon | `macos-arm64.zip` | Extract and move Talon.app to Applications. |
| macOS Intel | `macos-x64.zip` | Extract and move Talon.app to Applications. |
| Linux x64 | `linux-x64.tar.gz` | Extract with `tar -xzf` and run `./Talon` inside the extracted directory. |

Verify the matching SHA-256 file before opening. Windows builds have no publisher certificate. macOS builds use ad hoc signatures and are not notarized. System policies may prevent launch.

### Optional offline speech

**Windows** — Open **Settings → Microphone**, then press **Install** on CPU Base (135 MB) or NVIDIA Turbo (992 MB). Talon streams the pinned [voice distribution](https://github.com/ForgeLLC/talon/releases/tag/v0.13.0) from GitHub, verifies SHA-256 and installs it into the writable application folder. Both packs can coexist for CPU fallback. Offline lock blocks downloads. Cloud speech needs neither pack.

**Linux and macOS** — Expand the bar and press **Whisper Base**. Confirm the download from this repository. Talon verifies the model hash and stores it in the app's user data folder. For manual installation, put **ggml-base.bin** under `~/Library/Application Support/Talon/` on macOS or `$XDG_CONFIG_HOME/Talon/` (normally `~/.config/Talon/`) on Linux. The Windows voice ZIPs are not used here.

### Portable bar on Linux and macOS

**Version 0.17** adds a Controls tab. Try these steps after expanding the bar.

1. Choose **Controls → Check status** for the downloaded and partial sizes of Whisper Base and Large v3 Turbo Q5. Base is hosted on GitHub. The optional larger multilingual model comes from the ggerganov/whisper.cpp repository on Hugging Face. Both run locally on CPU. Stop a transfer and select the same model again to resume. The downloader restarts if the server ignores byte ranges and verifies SHA-256 before activation. The speech process exits after 90 idle seconds.
2. In **Assistant**, preview your display and crop or black out a rectangle before sending it. The reviewed frame expires after one minute. With a vision model, ask it to point to a target and rate the location. The overlay never clicks. This works with display captures only. Use **Desktop** for local OCR with line highlighting and a local system voice.
3. Under **Controls**, save a document location using your OS keyring. Choose a second file to copy beside it without overwriting existing files. Check interrupted actions in the journal before repeating them. A failed startup opens the next session in preview mode with networking disabled for cloud models. Select Normal to exit recovery.
4. Reload the unpacked **Chrome extension 0.7.0** from the updated package. Pair a tab report from Browser. The report bridge does not grant general control over Chrome. External page actions and browser permissions depend on the selected integration.
5. Use **System** for window groups and **Bar** for per-display placement and shortcut choices. GNOME can temporarily suppress notification banners with consent. On macOS the focus settings panel opens for manual selection.

Use the OS keyring to unlock queued commands. Talon migrates saved task checkpoints to encrypted storage after verifying the ciphertext. In Speech services, store separate primary and backup transcription profiles for reviewed WAV submissions. Continuous dictation stays local. Fallback requests for text, speech output, vision or transcription each need approval. Select a research link in Assistant to review and open its exact HTTPS address in an isolated window.

The **Downloads** tab accepts signed model and archive manifests using the same Ed25519 verification engine as Windows. Obtain the public key separately from a trusted source. Pause and resubmit the same signed manifest to resume. Archives are saved without execution.

Platform limits include Wayland window access, per-application audio routing on macOS, and controls that applications omit from their accessibility trees. Native tests use hosted runners, local fixtures and synthetic desktops. They do not certify physical peripherals or external accounts.

Click the logo to expand the bar. Try **System** or preview **System, wait 500 ms, Calculator**. Application launches require confirmation. Document inspection reads metadata and a checksum from a selected TXT, CSV or Markdown file. Dictation goes to a draft first. **Ask a model** supports temporary keys and optional encrypted credentials for saved profiles. Optionally save a default endpoint and model without credentials. Text requests send the reviewed message. A separate screen question can include one reviewed image.

On macOS, allow Microphone and Screen Recording when using those features. OCR uses Apple Vision. On Linux, use a graphical desktop with GTK and Chromium dependencies, a supported editor or calculator and a working screen capture backend. For OCR on Ubuntu run `sudo apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-tur`. Desktop and sandbox policies may limit screen capture, positioning and always-on-top behavior. Keep the Chromium sandbox enabled.

Open **Tools** to choose a monitor or microphone, enable continuous dictation with partial transcripts, highlight the center of the selected screen, save text, or review and clear the last 50 local commands. Queue up to 20 local commands in Tools. Start a task explicitly, pause before its next step or resume from the saved checkpoint. An interrupted application launch blocks repeat execution until you check the result and remove the uncertain task. Only recognized local commands are recorded. The isolated browser opens HTTPS pages, searches the page and reads text after approval. It does not access your existing browser profile.

Enable the meeting check under speech settings to inspect window titles locally before reply playback or screen reading. A detected call, unavailable check or Wayland session keeps Talon quiet. Ambiguous titles may be missed and a call starting during playback is not monitored.

For click, scroll or single-line typing, select the action in Tools, confirm, switch to the target and press **Ctrl+Alt+Y** within 20 seconds. Release the keys and hold the pointer still. On macOS, enable Accessibility. On Linux X11, install xdotool, Python 3 and libXss (libxss1). Held keys, mouse buttons or input in the last 300 ms cancel the action. On Wayland, approve desktop control and global shortcuts through a compatible RemoteDesktop and GlobalShortcuts portal. Missing portal support blocks input. Check the target before pressing the shortcut. Typed text is limited to 128 UTF-16 units.

**Settings** (Ctrl/Cmd + comma) manages up to 24 profiles, appearance, microphone calibration, dictation rules, speech output and privacy. The offline lock disables external model requests, web tools and downloads. The shortcut Ctrl/Cmd + period stops an active request. On session lock, Talon ends active operations and discards the renderer session.

**Workspace** brings together the following tools.

- **Bar** moves Talon to the selected display and remembers its position. Opt in to Ctrl/Cmd + Shift + Space to recall it for the current session. A focus timer silences routine reminders in Talon. Open OS settings separately to manage other notifications. Say `grid 1 5` to show a click-through grid within a region.
- **System** lists applications, windows, audio devices, printers and startup items. Select an app to give it an alias, then try `open sketch`. On Linux install Python 3, wmctrl, x11-utils, xdotool, pulseaudio-utils and cups-client. Window placement needs X11 or an exposed XWayland window. A PulseAudio-compatible server can route individual streams. For removable media Linux needs lsblk and udisksctl. Only eligible single-volume USB devices can be ejected after confirmation. macOS uses Accessibility and CoreAudio with device-level output selection.
- **Browser** operates on Talon’s own tabs. Review links, form errors, tables and selected fields. The local camera check needs explicit permission. Preview and lock one window before OCR or image review. Re-select if its title or ID changes.
- **Files** previews up to 500 files in one folder tree. A move requires a fresh plan, Python 3 and a filesystem supporting exclusive rename. Conflicting names stay put. For page numbers in a new DOCX index, enter `LibreOffice` in Documents tool 74 with LibreOffice Writer installed. A PDF accompanies the indexed copy.
- **Flows** supports conditional steps and optional time or folder reminders while Talon runs. Reminders never execute a task automatically. Try `list windows then open bluetooth settings` or `ekranı oku` as local commands.
- **Settings** supports personal, work and study data directories. Switching restarts Talon. Profiles can route chat, planning, vision and speech separately. Saving keys and queued drafts needs an encrypted system keyring. Review drafts before sending. A failed chat can switch to a preselected fallback only after approval. Optional flat cost estimates count attempts. Transfer receipts cover the last 100 tracked model, voice and Whisper download requests per workspace while history is enabled. They exclude browser navigation and external tools.
- **Memory & diagnostics** can check battery and thermal data, list models in local Ollama memory, keep an installed model warm for ten minutes or unload it. Thermal readings depend on OS support.


- **Assistant** previews one display locally. Confirm the selected model and destination before sending the frame. Screenshots expire after one minute. A proposed local plan is parsed against the supported command list and requires approval.
- **Desktop** inspects the focused window via macOS Accessibility or Linux AT-SPI (python3-pyatspi). Search controls by role and label, check readiness or locate a target. Only unique, enabled zoom and sidebar buttons can be activated here. The app rechecks the window and control before activation.
- **Chrome** opens the bundled extension folder. Load it from chrome://extensions in developer mode, select a link in the extension and compare the short-lived download code. Opening a file requires a separate decision.
- **Documents** processes local files, spreadsheets, slides, PDFs and media. Click **Install document tools** to install packages from PyPI in a separate environment. Use Python 3.12 with venv. Document OCR needs Tesseract with language data. File handle inspection needs lsof. Intel Mac uses a regular grid reader for ruled PDF tables. Cloud placeholder flags and Word COM refresh are platform specific.
- **Business**, **Mail** and **Calendar** use local files. EML drafts and ICS schedules do not imply server delivery or sync.

- **Flows** stores up to 20 routines with 16 conditional steps each. Review one step at a time and verify uncertain launches before continuing.
- **Speech services** records or imports a WAV file. Play it back and confirm the destination before transcription. The standalone WAV tool uses session-only keys. Offline lock blocks this transfer.
- **Memory & diagnostics** stores only notes you approve using the OS keyring. Notes can be edited, deleted and copied to the draft. Local diagnostics list files and inspect Ollama and LM Studio endpoints on demand.
- **Annotations** provides temporary pen, arrow and label overlays on a chosen screen. Native overlays require compositor support.

Platform support is partial. The portable edition does not reproduce every Windows workflow, system control, automation action or speech provider. Native permissions, capture and shortcut behavior depend on the desktop session. The walkthrough below covers Windows.

## A task you can try

Open a document, select **Screen access → Local OCR** and use the bar to read the text. Switch to image sharing only if you want a connected vision model to interpret the layout. Review the selected area and redact sensitive details before sharing.

| Control | What it does |
| --- | --- |
| Voice | Transcribes locally with Whisper. Choose a microphone, calibrate for room noise, or connect another speech service. |
| Review | Edit a misheard command before it runs, cancel it, or approve the proposed action. |
| Screen | Select a window or display. Keep OCR local, share extracted text, or send an image. |
| Task history | Inspect queued work and return interrupted instructions to a draft. Check the last action before resuming. |
| Models | Assign separate profiles to chat, vision, transcription and spoken replies. Connect local endpoints such as Ollama or LM Studio, or configure a hosted provider. |

## Screenshots

<img src="docs/media/home.png" alt="English desktop window in dark mode with the local command shortcuts" width="100%">

<p align="center">
  <img src="docs/media/settings.png" width="49%" alt="Appearance, language and motion preferences">
  <img src="docs/media/turkish.png" width="49%" alt="Turkish desktop window in light mode">
</p>

## Data and permissions

Local OCR and local transcription run on the device. Choosing a remote speech service sends audio to that service. A connected chat model receives submitted text and relevant conversation context. Screen sharing can include sensitive information from other applications. Check the destination before approving it.

Use **Settings → Permissions** to restrict tools or enable the offline lock. Credentials are stored through Windows Credential Manager. Browser and editor integrations are optional. Mail tools work with local EML drafts and calendar tools use ICS files.

## Build from source

Use Windows x64, PowerShell 7, Node.js 24, stable Rust with the MSVC toolchain, Visual Studio C++ Build Tools, the Windows SDK and WebView2.

```powershell
git clone https://github.com/ForgeLLC/talon.git
cd talon
npm ci
./runtime/voice.ps1 -Gpu
npm run dev
```

Omit `-Gpu` for the CPU-only speech runtime. The provisioning script downloads and verifies Whisper dependencies. Optional document features use Python and `runtime/office-requirements.txt`.

```powershell
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run windows
```

The Windows build creates `src-tauri/target/release/talon.exe` and its runtime folder. The [desktop workflow](.github/workflows/windows.yml) builds pushes to `main` and version tags. A new version publishes all platforms and checksums together after the builds pass. Existing releases are left intact.

## Reporting an issue

Include the Talon version, Windows build, interface language and reproduction steps. Remove credentials, personal paths, transcripts and private screen content before posting.

### Building the portable bar

On Linux or macOS install Node.js 24, CMake and a C++ compiler. macOS also needs Xcode command line tools. Run `npm ci`, `bash portable/desktop/native.sh` and `npm run portable` on the target platform. Packages appear in `dist/packages`. The portable client uses Electron with a sandboxed renderer and the same local task bridge as the CLI.
