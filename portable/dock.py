"""Talon portable desktop controller. Run with Python 3.10+ and Tk 8.6."""
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

ROOT = Path(__file__).resolve().parents[1]
TOOLS = {"Sistem": "observe", "Belge": "document", "Hesap makinesi": "calculator",
         "Metin editörü": "editor", "1 sn bekle": "wait=1000"}


def command():
    for directory in [ROOT / "engine", ROOT / "Talon-Windows/engine", ROOT / "src-tauri/engine"]:
        engine = directory / "bridge.cjs"
        node = directory / "node.exe"
        if engine.is_file() and (node.is_file() or shutil.which("node")):
            return [str(node) if os.name == "nt" and node.is_file() else "node", str(engine)]
    node = shutil.which("node")
    if not node:
        raise ValueError("Node.js bulunamadı.")
    return [node, str(ROOT / "runtime/bridge/cli.mjs")]


def parse(text):
    labels = {name.lower(): code for name, code in TOOLS.items()}
    steps = []
    for part in text.split(","):
        item = part.strip().lower()
        if item in labels:
            steps.append(labels[item])
        elif re.fullmatch(r"[0-9]{1,5} ms bekle", item) and 1 <= int(item.split()[0]) <= 30000:
            steps.append("wait=" + item.split()[0])
        else:
            raise ValueError("Listeden adım seç veya örneğin 500 ms bekle yaz.")
    if len(steps) > 12 or sum(x in ("calculator", "editor") for x in steps) > 2:
        raise ValueError("En fazla 12 adım ve iki uygulama açılışı.")
    return steps


def summary(data):
    if "steps" in data:
        return f"Önizleme · {len(data['steps'])} adım. İşlem yapılmadı."
    if data["status"] != "completed":
        return f"Görev durdu · {data['at']} / {data['total']} adım tamamlandı."
    parts = []
    for item in data["results"]:
        if "freeMiB" in item:
            parts.append(f"{item['platform']} · {item['processors']} işlemci · {item['freeMiB']} MiB boş RAM")
        elif "bytes" in item:
            parts.append(f"{item['lines']} satır · {item['bytes']} bayt · SHA-256 {item['sha256']}")
        elif "waited" in item:
            parts.append(f"{item['waited']} ms beklendi")
        else:
            parts.append("Uygulama başlatma isteği iletildi")
    return "Tamamlandı · " + "\n".join(parts)


class Dock:
    def __init__(self, root):
        self.root = root
        root.title("Talon")
        root.attributes("-topmost", True)
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.minsize(440, 180)
        self.process = None
        self.events = queue.Queue()
        self.theme = False
        self.status = tk.StringVar(value="Adımları virgülle ayır. Enter ile çalıştır, Esc ile durdur.")
        self.style = ttk.Style(root)
        self.style.theme_use("clam")
        panel = ttk.Frame(root, padding=14)
        panel.pack(fill="both", expand=True)
        panel.columnconfigure(0, weight=1)
        header = ttk.Frame(panel)
        header.grid(row=0, sticky="ew")
        icon = ROOT / "assets/favicon-32x32.png"
        if icon.is_file():
            self.icon = tk.PhotoImage(file=str(icon))
            root.iconphoto(True, self.icon)
            ttk.Label(header, image=self.icon).pack(side="left")
        ttk.Label(header, text="  Talon    /    Yerel görev", font=("Arial", 12, "bold")).pack(side="left")
        ttk.Button(header, text="Tema", command=self.palette).pack(side="right")
        self.entry = ttk.Entry(panel, font=("Arial", 12))
        self.entry.grid(row=1, sticky="ew", pady=10, ipady=5)
        self.entry.insert(0, "Sistem")
        self.entry.bind("<Return>", lambda _: self.start("run"))
        root.bind("<Escape>", lambda _: self.stop())
        actions = ttk.Frame(panel)
        actions.grid(row=2, sticky="ew")
        menu = ttk.Menubutton(actions, text="+ Adım")
        choices = tk.Menu(menu, tearoff=False)
        for item in TOOLS:
            choices.add_command(label=item, command=lambda name=item: self.append(name))
        menu.configure(menu=choices)
        menu.pack(side="left")
        for text, action in [("Önizle", lambda: self.start("preview")),
                             ("Durdur", self.stop), ("Çalıştır", lambda: self.start("run"))]:
            ttk.Button(actions, text=text, command=action, style="Accent.TButton" if text=="Çalıştır" else "TButton").pack(side="left", padx=(6,0))
        self.output = tk.Text(panel, height=3, wrap="char", relief="flat", font=("Arial", 11))
        self.output.grid(row=3, sticky="nsew", pady=(10,0))
        panel.rowconfigure(3, weight=1)
        self.status.trace_add("write", self.refresh)
        self.refresh()
        self.palette()
        self.entry.focus_set()
        self.poll()

    def refresh(self, *_):
        self.output.configure(state="normal")
        self.output.delete("1.0", "end")
        self.output.insert("1.0", self.status.get())
        self.output.configure(state="disabled")

    def palette(self):
        self.theme = not self.theme
        bg, fg = ("#15202e", "#f1f5fa") if self.theme else ("#f1f5fa", "#15202e")
        self.style.configure(".", background=bg, foreground=fg, fieldbackground=bg, insertcolor=fg, font=("Arial", 11))
        self.style.configure("TButton", padding=6)
        self.style.configure("Accent.TButton", background="#80bbff", foreground="#15202e")
        self.style.map("TButton", background=[("active","#80bbff")],foreground=[("active","#15202e")])
        self.style.map("TEntry", fieldbackground=[("disabled",bg)], foreground=[("disabled",fg)])
        self.style.map("TMenubutton", background=[("active","#80bbff")],foreground=[("active","#15202e")])
        self.output.configure(bg=bg,fg=fg)

    def append(self, name):
        if not self.process:
            self.entry.insert("end", (", " if self.entry.get().strip() else "") + name)
            self.entry.xview_moveto(1)

    def start(self, mode):
        if self.process:
            return
        try:
            steps = parse(self.entry.get())
            args = command() + [mode]
            apps = sorted(set(steps).intersection({"editor","calculator"}))
            if mode == "run":
                if "document" in steps:
                    filename = filedialog.askopenfilename(parent=self.root, filetypes=[("Metin", "*.txt *.md *.csv")])
                    if not filename:
                        return
                    args.append("--document=" + filename)
                if apps:
                    if not messagebox.askyesno("Talon", "Bu uygulama adımları çalıştırılsın mı?\n"+self.entry.get(),default="no",parent=self.root):
                        return
                    args.append("--allow="+",".join(apps))
            self.process = subprocess.Popen(args+steps, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, cwd=ROOT, shell=False, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        except ValueError as error:
            self.status.set(str(error))
            return
        except OSError:
            self.status.set("Yerel köprü açılamadı.")
            return
        self.entry.state(["disabled"])
        self.started = time.monotonic()
        threading.Thread(target=self.read,args=(self.process,),daemon=True).start()

    def read(self, process):
        try:
            output, _ = process.communicate(timeout=95)
            result = summary(json.loads(output))
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            result = "Süre sınırı aşıldı."
        except (ValueError,KeyError,OSError,TypeError):
            result = "Görev tamamlanmadı. Köprüyü, dosya türünü ve izinleri denetle."
        self.events.put((process,result))

    def poll(self):
        if self.process:
            self.status.set(f"İşleniyor · {int(time.monotonic()-self.started)} sn")
        while not self.events.empty():
            process,result = self.events.get_nowait()
            if process is self.process:
                self.status.set(result)
                self.process = None
                self.entry.state(["!disabled"])
        self.root.after(150,self.poll)

    def stop(self):
        if self.process:
            self.process.terminate()
            self.process = None
            self.entry.state(["!disabled"])
            self.status.set("Bekleyen adımlar durdu. Açılmış uygulamalar korunur.")

    def close(self):
        self.stop()
        self.root.destroy()


if __name__ == "__main__":
    window = tk.Tk()
    Dock(window)
    window.mainloop()
