@echo off
setlocal
cd /d "%~dp0.."
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
lib /nologo /machine:x64 /def:runtime\whisper.def /out:src-tauri\target\whisper.lib || exit /b 1
cl /nologo /EHsc /std:c++20 /utf-8 /W4 /WX /O2 /MD /external:anglebrackets /external:W0 /Isrc-tauri\target\whisper.cpp-1.8.2\include /Isrc-tauri\target\whisper.cpp-1.8.2\ggml\include runtime\listener.cpp src-tauri\target\whisper.lib /Fo:src-tauri\target\listener.obj /Fe:src-tauri\engine\gpu\listener.exe
