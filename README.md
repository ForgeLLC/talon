<p align="center">
  <img src="docs/media/talon.svg" width="100%" alt="Talon — A voice bar for your Windows desktop">
</p>

<p align="center">
  <a href="https://github.com/ForgeLLC/talon/releases/latest"><strong>Download for Windows x64</strong></a> &nbsp; · &nbsp;
  <a href="#first-run">First run</a> &nbsp; · &nbsp;
  <a href="#screenshots">Screenshots</a> &nbsp; · &nbsp;
  <a href="#build-from-source">Build from source</a>
</p>

<p align="center">
  <a href="https://github.com/ForgeLLC/talon/actions/workflows/windows.yml"><img src="https://github.com/ForgeLLC/talon/actions/workflows/windows.yml/badge.svg" alt="Windows build"></a>
  <a href="https://github.com/ForgeLLC/talon/releases"><img src="https://img.shields.io/github/v/release/ForgeLLC/talon?color=386fb5&amp;label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/interface-English%20%2F%20T%C3%BCrk%C3%A7e-243b59" alt="English and Turkish interface">
</p>

Talon sits above your Windows apps. Expand the bar to speak or type, read text from a window, or step through a task. Collapse it when you want your screen back.

<p align="center"><img src="docs/media/dock.png" width="622" alt="Expanded Talon bar with microphone, screen access and task controls"></p>

## First run

1. Download the **Windows x64 ZIP** from [Releases](https://github.com/ForgeLLC/talon/releases/latest). Extract the entire folder and keep `engine` next to `Talon.exe`.
2. Run `Talon.exe` on Windows with the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) installed. The executable is unsigned. A SHA-256 checksum accompanies the ZIP.
3. Click the Talon mark to expand the bar. Open the full window and try **Show system info** or **Open Calculator**. Neither requires a model account.
4. Select **EN** or **TR** in the header. **Settings → Appearance → Language** also follows the system language. Built-in voice commands are primarily Turkish. The interface language and speech model are separate settings.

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

The Windows build creates `src-tauri/target/release/talon.exe` and its runtime folder. The [Windows workflow](.github/workflows/windows.yml) builds pushes to `main` and version tags. A new application version creates a release with the portable archive and checksum. Existing releases are left intact.

## Reporting an issue

Include the Talon version, Windows build, interface language and reproduction steps. Remove credentials, personal paths, transcripts and private screen content before posting.
