"""Local-only document transformations. User input is data, never shell arguments."""

import collections
import csv
import ctypes
import difflib
import hashlib
import json
import math
import os
import re
import shutil
import stat
import subprocess
import unicodedata
import uuid
from datetime import datetime
from pathlib import Path, PureWindowsPath
from zipfile import ZipFile


class Notice(Exception):
    pass


def require(ok, msg="Girdi veya seçenek geçersiz."):
    if not ok:
        raise Notice(msg)


def attrs(p):
    info = p.lstat()
    if os.name != "nt":
        return 1024 if stat.S_ISLNK(info.st_mode) or not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)) else 0
    return info.st_file_attributes


def offline(p):
    if os.name != "nt":
        return bool(getattr(p.lstat(), "st_flags", 0) & getattr(stat, "SF_DATALESS", 0x40000000))
    return bool(attrs(p) & (0x1000 | 0x40000 | 0x400000))


def local(p):
    if os.name != "nt":
        require(p.is_absolute() and ".." not in p.parts and p.anchor == "/")
        require(not any(attrs(q) for q in (*p.parents, p)), "Bağlantı veya özel dosya desteklenmiyor.")
        return p
    require(
        p.is_absolute()
        and re.fullmatch("[a-zA-Z]:", p.drive)
        and ".." not in p.parts
        and ":" not in str(p)[2:]
    )
    require(
        ctypes.windll.kernel32.GetDriveTypeW(p.anchor) in (2, 3), "Yerel sürücü seçin."
    )
    for q in (*reversed(p.parents), p):
        require(not attrs(q) & 1024 or offline(q), "Bağlantılı klasör desteklenmiyor.")
        if q != p:
            require(not offline(q))
    require(not os.path.isreserved(p) and (p.is_file() or p.is_dir()))
    return p


def digest(p):
    require(not offline(p) and not attrs(p) & 1024)
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def items(folder):
    require(folder.is_dir() and not offline(folder))
    result = []
    for root, dirs, names in os.walk(folder):
        dirs[:] = [
            d
            for d in dirs
            if not attrs(Path(root, d)) & 1024 and not offline(Path(root, d))
        ]
        for n in names:
            p = Path(root, n)
            if not attrs(p) & 1024 or offline(p):
                result.append(p)
            require(len(result) <= 4000, "En fazla 4000 dosya seçin.")
    return sorted(result)


def archive(p, office=False):
    with ZipFile(p) as z:
        arr = z.infolist()
        names = [PureWindowsPath(i.filename) for i in arr]
        size = sum(x.file_size for x in arr)
        bad = [
            str(q)
            for i, q in zip(arr, names)
            if q.anchor
            or ".." in q.parts
            or ":" in str(q)
            or reserved(q)
            or stat.S_ISLNK(i.external_attr >> 16)
        ]
        doubles = [str(q) for q, c in collections.Counter(names).items() if c > 1]
        if office:
            require(
                not bad and not doubles and len(arr) < 8000 and size < 120_000_000,
                "Şüpheli veya büyük Office arşivi.",
            )
            require(
                not any(
                    "vbaproject" in str(n).lower() or "activex" in str(n).lower()
                    for n in names
                ),
                "Etkin içerik kabul edilmez.",
            )
        return [
            f"{len(arr)} öğe · {size:,} bayt",
            *["Riskli yol · " + q for q in bad],
            *["Çakışma · " + q for q in doubles],
        ]


def reserved(p):
    if os.name == "nt":
        return os.path.isreserved(p)
    return any(part.endswith((" ", ".")) or part.split(".")[0].upper() in {"NUL","COM1","LPT1","CON","PRN","AUX"} for part in PureWindowsPath(p).parts)

def clean(name):
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")[:100]
    require(s and not reserved(s))
    return s


def image(path):
    from PIL import Image, ImageOps

    im = Image.open(path)
    require(im.width * im.height <= 32_000_000)
    return ImageOps.exif_transpose(im).convert("RGB")


def locked(p):
    if os.name != "nt":
        tool = next((v for v in ("/usr/sbin/lsof","/usr/bin/lsof","/usr/local/bin/lsof") if Path(v).is_file()), None)
        require(tool, "lsof gerekli.")
        result = subprocess.run([tool, "-nP", "-Fpc", "--", str(p)],capture_output=True,timeout=8)
        require(result.returncode in (0,1))
        return result.stdout.decode("utf8","replace").splitlines() or ["Görünür açık tanıtıcı bulunamadı."]
    import ctypes.wintypes as w

    dll = ctypes.WinDLL("rstrtmgr")

    class Process(ctypes.Structure):
        _fields_ = [("pid", w.DWORD), ("time", w.FILETIME)]

    class Info(ctypes.Structure):
        _fields_ = [
            ("process", Process),
            ("name", w.WCHAR * 256),
            ("service", w.WCHAR * 64),
            ("kind", w.DWORD),
            ("status", w.DWORD),
            ("session", w.DWORD),
            ("restart", w.BOOL),
        ]

    ref = ctypes.byref
    handle = w.DWORD()
    require(not dll.RmStartSession(ref(handle), 0, ctypes.create_unicode_buffer(33)))
    try:
        require(
            not dll.RmRegisterResources(
                handle, 1, (w.LPCWSTR * 1)(str(p)), 0, None, 0, None
            )
        )
        n, m, reason = w.UINT(), w.UINT(256), w.DWORD()
        rows = (Info * 256)()
        require(not dll.RmGetList(handle, ref(n), ref(m), rows, ref(reason)))
        return [f"{r.name} · PID {r.process.pid}" for r in rows[: m.value]] or [
            "Kilit sahibi bildirilmedi."
        ]
    finally:
        dll.RmEndSession(handle)


def files(op, p, q, arg, out, base):
    if op == 61:
        require(p.is_file() and p.stat().st_size <= 100_000_000)
        ext = p.suffix.lower()

        def pages():
            if ext == ".pdf":
                import pypdfium2 as pdfium

                with pdfium.PdfDocument(p) as pdf:
                    require(0 < len(pdf) <= 150, "En fazla 150 sayfalık bir PDF seç.")
                    for page in pdf:
                        try:
                            yield page.get_textpage().get_text_bounded()[:12000]
                        finally:
                            page.close()
                    for page in pdf:
                        try:
                            bmp = page.render(scale=min(2, 2400 / max(page.get_size())))
                            try:
                                yield recognize(bmp.to_pil().convert("RGB"), True)
                            finally:
                                bmp.close()
                        finally:
                            page.close()
            elif ext in (".png", ".jpg", ".jpeg"):
                yield recognize(image(p), True)
            elif ext == ".docx":
                from docx import Document

                archive(p, True)
                doc = Document(p)
                yield "\n".join(
                    " ".join(t.text or "" for t in node.xpath(".//w:t"))
                    for node in doc.element.xpath(".//w:p")
                )[:100000]
            else:
                require(ext == ".txt", "PDF, PNG, JPG, DOCX veya TXT seç.")
                with p.open(encoding="utf-8-sig") as stream:
                    yield stream.read(100000)

        month = [
            "ocak",
            "şubat",
            "mart",
            "nisan",
            "mayıs",
            "haziran",
            "temmuz",
            "ağustos",
            "eylül",
            "ekim",
            "kasım",
            "aralık",
        ]
        dates = {}
        companies = set()
        for text in pages():
            for line in text.splitlines():
                if m := re.search(
                    r"\b(?:firma|şirket|satıcı|tedarikçi|düzenleyen)(?:\s+(?:adı|ünvanı|unvanı))?[ :\t]+(.+)",
                    line,
                    re.IGNORECASE,
                ):
                    company = re.split(
                        r"\s*(?:\||;|\s{3,}|(?:fatura|tarih|vkn|vergi)\s*[: ])",
                        m[1],
                        1,
                        re.IGNORECASE,
                    )[0].strip()
                    if company:
                        companies.add(company)
                if re.search(r"\b(vade|son ödeme|teslim)\b", line, re.IGNORECASE):
                    continue
                for match in re.finditer(
                    r"\b(\d{1,4})[ ./-](\d{1,2}|"
                    + "|".join(month)
                    + r")[ ./-](\d{1,4})\b",
                    line,
                    re.IGNORECASE,
                ):
                    d, m, y = match.groups()
                    if len(d) == 4:
                        y, d = d, y
                    if len(y) != 4:
                        continue
                    try:
                        number = (
                            int(m)
                            if m.isdigit()
                            else month.index(
                                m.translate(str.maketrans("Iİ", "ıi")).lower()
                            )
                            + 1
                        )
                        dt = datetime(int(y), number, int(d)).date().isoformat()
                    except ValueError:
                        continue
                    dates[dt] = max(
                        dates.get(dt, 0),
                        2
                        if re.search(
                            r"fatura tarihi|düzenleme tarihi", line, re.IGNORECASE
                        )
                        else 1,
                    )
            if companies and dates:
                break
        require(dates, "Geçerli fatura tarihi bulunamadı.")
        require(
            companies, "Firma adı bulunamadı. Satıcı veya firma etiketini kontrol et."
        )
        best = max(dates.values())
        return [
            clean(day + " " + company) + ext
            for day in sorted(d for d in dates if dates[d] == best)[:120]
            for company in sorted(companies)[:10]
        ][:120]
    if op == 66:
        return locked(p)
    if op == 67:
        return archive(p)
    if op == 69:
        folder = base / "Aktarım"
        folder.mkdir(exist_ok=True)
        local(folder)
        temp = folder / (hashlib.sha256(str(p).encode()).hexdigest() + ".part")
        require(not temp.is_symlink())
        with p.open("rb") as src:
            if temp.exists():
                local(temp)
                require(temp.stat().st_nlink == 1)
                with temp.open("rb") as prev:
                    while data := prev.read(1048576):
                        require(
                            src.read(len(data)) == data,
                            "Kısmi dosya kaynakla uyuşmuyor.",
                        )
            with temp.open("ab") as dest:
                shutil.copyfileobj(src, dest, 1048576)
        require(digest(temp) == digest(p))
        temp.rename(out / ("Kopya-" + clean(p.name)))
        return ["Önceki bölüm ve tamamlanan kopya doğrulandı."]
    arr = items(p) if p.is_dir() else [p]
    if op == 65 and os.name != "nt":
        info = [f.stat() for f in arr]
        remote = [f for f in arr if offline(f)]
        status = f"{sum(f.stat().st_size for f in remote)} B · dataless" if hasattr(info[0] if info else p.stat(), "st_flags") else "Cloud status unknown"
        return [f"{sum(i.st_size for i in info)} B · logical", f"{sum(i.st_blocks * 512 for i in info)} B · allocated", status, *map(str,remote)]
    if op == 65:
        rows = [f for f in arr if offline(f)]
        return [
            f"{sum(f.stat().st_size for f in rows)} bayt indirilebilir",
            *map(str, rows),
        ]
    require(not any(offline(f) for f in arr), "Önce bulut dosyalarını yerelleştirin.")
    if op == 62:
        groups = collections.defaultdict(list)
        for f in arr:
            groups[digest(f)].append(str(f))
        duplicates = [g for g in groups.values() if len(g) > 1]
        if arg:
            chosen = {
                Path(value.strip().strip('"'))
                for value in arg.splitlines()
                if value.strip()
            }
            require(
                chosen
                and chosen <= {Path(name) for group in duplicates for name in group},
                "Her asıl dosyayı sonuçlardaki tam yoluyla ayrı bir satıra yazın.",
            )
            plan = []
            for group in duplicates:
                matches = [name for name in group if Path(name) in chosen]
                require(len(matches) <= 1, "Aynı grup için tek asıl dosya seçin.")
                if matches:
                    plan.append(
                        {
                            "asıl": matches[0],
                            "kopyalar": [name for name in group if name != matches[0]],
                        }
                    )
            (out / "kopyalar.json").write_text(
                json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf8"
            )
            return [
                f"{len(plan)} grup için seçim kaydedildi. Dosyalar korunuyor.",
                *[f"Asıl · {item['asıl']}" for item in plan],
            ]
        return [
            f"{i} · {name}" for i, group in enumerate(duplicates, 1) for name in group
        ]
    if op == 63:
        from PIL import Image

        seen = []
        rows = []
        for f in arr:
            if f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            require(len(seen) < 300)
            thumb = image(f)
            thumb.thumbnail((220, 150))
            signatures = []
            for cut in (0, 0.05, 0.1, 0.15, 0.2):
                x, y = int(cut * thumb.width), int(cut * thumb.height)
                crop = thumb.crop((x, y, thumb.width - x, thumb.height - y))
                raw = crop.convert("L").resize((9, 8)).tobytes()
                key = sum((raw[i] > raw[i + 1]) << i for i in range(71) if i % 9 != 8)
                signatures.append(
                    (key, crop.convert("RGB").resize((1, 1)).getpixel((0, 0)))
                )
            for previous, path, im in seen:
                pairs = [(signatures[0], item) for item in previous] + [
                    (item, previous[0]) for item in signatures[1:]
                ]
                if len(rows) < 40 and any(
                    (a ^ b).bit_count() <= 6
                    and max(abs(c - d) for c, d in zip(rgb, ref)) <= 30
                    for (a, rgb), (b, ref) in pairs
                ):
                    pair = Image.new("RGB", (440, 150), "white")
                    pair.paste(im)
                    pair.paste(thumb, (220, 0))
                    pair.save(out / f"cift-{len(rows)}.png")
                    rows.append(f"{len(rows)} · {path} ↔ {f}")
            seen.append((signatures, f, thumb))
        return rows
    if op == 64:
        a = {f.relative_to(p): f for f in arr}
        b = {f.relative_to(q): f for f in items(q)}
        return [
            (
                "Yalnız sağ"
                if k not in a
                else "Yalnız sol"
                if k not in b
                else "Farklı, daha yeni "
                + ("sol" if a[k].stat().st_mtime > b[k].stat().st_mtime else "sağ")
            )
            + " · "
            + str(k)
            for k in sorted(a.keys() | b.keys())
            if k not in a or k not in b or digest(a[k]) != digest(b[k])
        ]
    if op == 68:
        require(len(arr) <= 500 and sum(f.stat().st_size for f in arr) < 500_000_000)
        rows = []
        for i, f in enumerate(arr, 1):
            name = (
                clean(
                    arg.replace("{sıra}", str(i).zfill(3))
                    .replace("{ad}", f.stem)
                    .replace(
                        "{tarih}",
                        datetime.fromtimestamp(f.stat().st_mtime).date().isoformat(),
                    )
                )
                + f.suffix
            )
            require(not (out / name).exists(), "Şablon çakışıyor.")
            shutil.copyfile(f, out / name)
            rows.append(str(f) + " → " + name)
        return rows


def portable_font():
    return next((Path(path) for path in ["/System/Library/Fonts/Supplemental/Arial.ttf","/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf","/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"] if Path(path).is_file()),Path("DejaVuSans.ttf"))

def recognize(im, lines=False):
    if os.name != "nt":
        import io
        from types import SimpleNamespace
        tool = next((v for v in ("/usr/bin/tesseract","/opt/homebrew/bin/tesseract","/usr/local/bin/tesseract") if Path(v).is_file()),None)
        require(tool, "Tesseract OCR gerekli.")
        im.thumbnail((3400,3400))
        buf=io.BytesIO()
        im.save(buf,format="PNG")
        for lang in ["tur+eng","eng"]:
            res=subprocess.run([tool,"stdin","stdout","-l",lang,"tsv"],input=buf.getvalue(),capture_output=True,timeout=45)
            if res.returncode==0:
                break
        require(res.returncode==0,"Tesseract dil paketi gerekli.")
        words=[]
        for row in csv.DictReader(io.StringIO(res.stdout.decode("utf8")), delimiter="\t",quoting=csv.QUOTE_NONE):
            if row.get("text"):
                rect=SimpleNamespace(x=int(row["left"]),y=int(row["top"]),height=int(row["height"]))
                words.append(SimpleNamespace(text=row["text"],bounding_rect=rect))
        return " ".join(w.text for w in words) if lines else words
    import asyncio

    from winrt.windows.graphics.imaging import (
        BitmapAlphaMode,
        BitmapPixelFormat,
        SoftwareBitmap,
    )
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.storage.streams import DataWriter

    im.thumbnail((3400, 3400))
    engine = OcrEngine.try_create_from_user_profile_languages()
    require(engine, "Windows OCR dil paketi gerekli.")
    writer = DataWriter()
    writer.write_bytes(im.convert("RGBA").tobytes("raw", "BGRA"))
    bitmap = SoftwareBitmap(
        BitmapPixelFormat.BGRA8, im.width, im.height, BitmapAlphaMode.IGNORE
    )
    bitmap.copy_from_buffer(writer.detach_buffer())

    async def read():
        return await engine.recognize_async(bitmap)

    result = asyncio.run(read())
    if lines:
        return "\n".join(line.text for line in result.lines)
    return [word for line in result.lines for word in line.words]


def grid_tables(path):
    """Read regular ruled tables without pdfminer on Intel Mac."""
    import numpy as np
    import pypdfium2 as pdfium

    def axes(counts, threshold):
        hits = np.flatnonzero(counts >= threshold)
        return [float(part.mean()) for part in np.split(hits, np.where(np.diff(hits)>1)[0]+1) if part.size]

    with pdfium.PdfDocument(path) as doc:
        require(0 < len(doc) <= 150)
        for page in doc:
            w, h = page.get_size()
            scale = min(2, 3000 / max(w,h))
            pixels = np.asarray(page.render(scale=scale).to_pil().convert("L")) < 140
            ys = axes(pixels.sum(axis=1), max(60, pixels.shape[1]*0.25))
            if not 2 <= len(ys) <= 501:
                continue
            xs = axes(pixels[int(ys[0]):int(ys[-1])+1].sum(axis=0), max(12, (ys[-1]-ys[0])*0.92))
            if not 2 <= len(xs) <= 101:
                continue
            ys = [y for y in ys if pixels[round(y),int(xs[0]):int(xs[-1])].mean() > 0.9]
            if len(ys)<2:
                continue
            text = page.get_textpage()
            rows = [[text.get_text_bounded(a/scale, h-bottom/scale, b/scale, h-top/scale).strip()
                     for a,b in zip(xs,xs[1:])] for top,bottom in zip(ys,ys[1:])]
            if any(any(row) for row in rows):
                yield rows

def ruled_tables(path):
    try:
        import pdfplumber
    except ImportError:
        yield from grid_tables(path)
        return
    with pdfplumber.open(path) as doc:
        require(0 < len(doc.pages) <= 150)
        for page in doc.pages:
            yield from page.extract_tables()

def pdf(op, p, q, arg, out):
    from pypdf import PdfReader, PdfWriter

    if op == 75:
        w = PdfWriter()
        for ordinal, src in enumerate([p, q] if q else [p]):
            doc = PdfReader(src)
            idx = (
                [int(s) - 1 for s in arg.split(",")]
                if arg and ordinal == 0
                else range(len(doc.pages))
            )
            require(all(0 <= i < len(doc.pages) for i in idx))
            for i in idx:
                w.add_page(doc.pages[i])
        dest = out / "belge.pdf"
        w.write(dest)
        require(len(PdfReader(dest).pages) == len(w.pages))
        return [f"{len(w.pages)} sayfa doğrulandı."]
    if op == 77:
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active
        seen = set()
        for table in ruled_tables(p):
            for i, row in enumerate(table):
                if not i and tuple(row) in seen:
                    continue
                if not i:
                    seen.add(tuple(row))
                ws.append([safe(v) for v in row])
        require(seen, "Çizgili tablo bulunamadı.")
        wb.save(out / "tablo.xlsx")
        return [f"{ws.max_row} satır"]
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(p)
    require(0 < len(doc) <= 150)
    if op == 78:
        require(arg)
        rows = []

        def normalize(value):
            return "".join(
                unicodedata.normalize("NFKC", str(value))
                .casefold()
                .replace("\u0307", "")
                .split()
            )

        target = normalize(arg)
        require(target)
        reader = PdfReader(p)
        require(len(reader.pages) == len(doc))
        if target in normalize(reader.metadata or {}):
            rows.append("Belge özelliklerinde eşleşme var.")
        for source, values in (
            ("Form alanları", reader.get_fields() or {}),
            ("Yer imleri", reader.outline),
            ("Ek adları", list(reader.attachments)),
        ):
            if target in normalize(values):
                rows.append(f"{source} içinde eşleşme var.")
        xml = reader.trailer["/Root"].get("/Metadata")
        if xml:
            raw = xml.get_object().get_data()
            if target in normalize(raw.decode("utf-8", errors="ignore")):
                rows.append("XMP özelliklerinde eşleşme var.")
        if reader.attachments:
            rows.append("Ek dosyalar ayrıca incelenmeli.")
        for i, page in enumerate(reader.pages):
            view = doc[i]
            try:
                copied = view.get_textpage().get_text_bounded()
            finally:
                view.close()
            if any(
                target in normalize(value) for value in (page.extract_text(), copied)
            ):
                rows.append(f"{i + 1}. sayfada metin okunabiliyor.")
            image_page = doc[i]
            try:
                view_size = image_page.get_size()
                require(min(view_size) > 0)
                scale = min(2, 2400 / max(view_size))
                render = image_page.render(scale=scale)
                try:
                    im = render.to_pil().convert("RGB")
                    scanned = " ".join(word.text for word in recognize(im))
                    if target in normalize(scanned):
                        rows.append(f"{i + 1}. sayfada görsel OCR eşleşmesi.")
                finally:
                    render.close()
            finally:
                image_page.close()
            annotations = page.get("/Annots")
            if annotations is None:
                continue
            for annotation in annotations.get_object():
                obj = annotation.get_object()
                if any(
                    target in normalize(obj.get(field, ""))
                    for field in (
                        "/Contents",
                        "/V",
                        "/T",
                        "/TU",
                        "/DV",
                        "/RC",
                        "/Subj",
                        "/ActualText",
                        "/Alt",
                    )
                ):
                    rows.append(f"{i + 1}. sayfada açıklama veya form alanı eşleşti.")
        return rows or [
            "Metin ve OCR taramasında eşleşme yok. OCR hataları ve gizli nesneler nedeniyle kalıcı karartma garantisi vermez."
        ]
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen.canvas import Canvas

    pdfmetrics.registerFont(
        TTFont("TR", str(Path(os.environ["WINDIR"], "Fonts", "arial.ttf") if os.name=="nt" else portable_font()))
    )
    c = Canvas(str(out / "aranabilir.pdf"))
    count = 0
    for page in doc:
        w, h = page.get_size()
        c.setPageSize((w, h))
        im = page.render(scale=min(2, 3200 / max(w, h))).to_pil().convert("RGB")
        c.drawImage(ImageReader(im), 0, 0, w, h)
        for word in recognize(im):
            r = word.bounding_rect
            t = c.beginText(r.x * w / im.width, h - (r.y + r.height) * h / im.height)
            t.setTextRenderMode(3)
            t.setFont("TR", max(1, r.height * h / im.height))
            t.textOut(word.text + " ")
            c.drawText(t)
            count += 1
        c.showPage()
    c.save()
    return [f"{count} kelime tanındı."]


def fields(arg):
    pairs = {}
    for line in arg.splitlines():
        key, sep, value = line.partition("=")
        require(sep and key.strip())
        pairs[key.strip()] = value
    return pairs


def writer_contents(path, doc, headings, links):
    import tempfile
    import zipfile
    from lxml import etree
    from pypdf import PdfReader

    binary = next((p for p in ("/Applications/LibreOffice.app/Contents/MacOS/soffice",
                               "/usr/bin/libreoffice", "/usr/bin/soffice") if os.access(p, os.X_OK)), None)
    require(binary, "LibreOffice Writer gerekli / Install LibreOffice Writer.")
    require(0 < len(headings) == len(links) <= 500, "Heading 1–3 ve yeni bir içindekiler alanı gerekli.")
    with zipfile.ZipFile(path) as package:
        for name in package.namelist():
            require(not name.lower().endswith((".bin", ".vba")) and "embeddings/" not in name)
            if name.endswith((".rels", ".xml")):
                root = etree.fromstring(package.read(name), etree.XMLParser(resolve_entities=False, no_network=True))
                require(not root.xpath('//*[@TargetMode="External"] | //*[local-name()="fldSimple"]'))
                for field in root.xpath('//*[local-name()="instrText"]'):
                    require(re.match(r"^\s*(TOC|PAGE|NUMPAGES)\b", field.text or "", re.I))
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        folder = Path(tmp)
        profile = (folder / "writer").as_uri()
        current = []
        for _ in range(4):
            pdf = folder / "belge.pdf"
            pdf.unlink(missing_ok=True)
            subprocess.run([binary, "-env:UserInstallation=" + profile, "--headless", "--norestore",
                            "--convert-to", "pdf:writer_pdf_Export", "--outdir", tmp, str(path)],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           timeout=25, check=True)
            with pdf.open("rb") as stream:
                reader = PdfReader(stream)
                def flatten(outline):
                    for item in outline:
                        if isinstance(item, list):
                            yield from flatten(item)
                        else:
                            yield item
                pages = []
                for entry in flatten(reader.outline):
                    if len(pages) < len(headings) and entry.title.strip() == headings[len(pages)].text.strip():
                        number = reader.get_destination_page_number(entry)
                        require(number is not None and 0 <= number < len(reader.pages))
                        pages.append(number + 1)
                require(len(pages) == len(headings), "PDF başlıkları doğrulanamadı.")
            if pages == current:
                pdf.replace(path.with_suffix(".pdf"))
                return
            for link, heading, page in zip(links, headings, pages):
                link.text = f"{heading.text}   ·   {page}"
            doc.save(path)
            current = pages
        require(False, "Sayfa yerleşimi sabitlenmedi.")


def refresh_contents(path):
    import winreg

    import pythoncom
    import win32com.client

    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"Word.Application\CLSID"):
            pass
    except OSError:
        raise Notice(
            "Word kurulu değil. Otomatik sayfa hesabını kapatıp bağlantılı kopya oluşturun."
        ) from None
    with ZipFile(path) as doc:
        for name in doc.namelist():
            require(
                "embeddings/" not in name.lower(),
                "Gömülü nesneli belgeler otomatik açılmaz.",
            )
            if name.endswith(".rels"):
                require(
                    b"external" not in doc.read(name).lower(),
                    "Dış bağlantılı belgeler otomatik açılmaz.",
                )
            if name.endswith(".xml"):
                from lxml import etree

                xml = etree.fromstring(
                    doc.read(name),
                    etree.XMLParser(resolve_entities=False, no_network=True),
                )
                fields = xml.xpath(
                    "//*[local-name()='instrText' or local-name()='fldSimple']"
                )
                require(
                    all(
                        re.match(
                            r"^\s*(TOC|PAGE|PAGEREF|NUMPAGES|HYPERLINK|REF)\b",
                            node.text or "",
                            re.IGNORECASE,
                        )
                        for node in fields
                    ),
                    "Desteklenmeyen alan kodu. Otomatik açılış durduruldu.",
                )
    pythoncom.CoInitialize()
    app = doc = None
    try:
        app = win32com.client.DispatchEx("Word.Application")
        app.Visible = False
        app.DisplayAlerts = 0
        app.AutomationSecurity = 3
        doc = app.Documents.Open(
            str(path),
            ConfirmConversions=False,
            ReadOnly=False,
            AddToRecentFiles=False,
            Visible=False,
        )
        require(doc.TablesOfContents.Count > 0, "İçindekiler bulunamadı.")
        for table in doc.TablesOfContents:
            table.Update()
        doc.Repaginate()
        for table in doc.TablesOfContents:
            table.UpdatePageNumbers()
        doc.Save()
    finally:
        try:
            if doc is not None:
                doc.Close(0)
        finally:
            try:
                if app is not None:
                    app.Quit(0)
            finally:
                pythoncom.CoUninitialize()


def outline(par):
    from docx.oxml.ns import qn

    style = par.style
    seen = set()
    node = par._p
    while True:
        levels = node.xpath("./w:pPr/w:outlineLvl")
        if levels:
            value = levels[0].get(qn("w:val"), "")
            return int(value) + 1 if value in tuple("012345678") else None
        if not style or style.style_id in seen:
            return None
        seen.add(style.style_id)
        if m := re.fullmatch(
            r"(?:Heading|Başlık) ?([1-9])", style.name or "", re.IGNORECASE
        ):
            return int(m[1])
        node = style.element
        style = style.base_style


def accessibility(doc):
    from docx.opc.constants import RELATIONSHIP_TYPE as RT
    from docx.oxml.ns import qn
    from docx.text.paragraph import Paragraph

    notes = []
    parts = [("Belge", doc.element)]
    for rel in doc.part.rels.values():
        if not rel.is_external and rel.reltype in (RT.HEADER, RT.FOOTER):
            label = "Üstbilgi" if rel.reltype == RT.HEADER else "Altbilgi"
            parts.append((f"{label} {rel.rId}", rel.target_part.element))
    for label, root in parts:
        level = 0
        for i, node in enumerate(root.xpath(".//w:p"), 1):
            current = outline(Paragraph(node, doc))
            if current:
                if current > level + 1:
                    notes.append(
                        f"{label} · {i}. paragrafta başlık sırası atlandı ({level} → {current})."
                    )
                if not any((t.text or "").strip() for t in node.xpath(".//w:t")):
                    notes.append(f"{label} · {i}. paragrafta başlık boş.")
                level = current
        for i, table in enumerate(root.xpath(".//w:tbl"), 1):
            flag = table.xpath("./w:tr[1]/w:trPr/w:tblHeader")
            if not flag or flag[0].get(qn("w:val"), "1").lower() in (
                "0",
                "false",
                "off",
            ):
                notes.append(f"{label} · {i}. tabloda başlık satırı yok.")
            elif not any((t.text or "").strip() for t in table.xpath("./w:tr[1]//w:t")):
                notes.append(f"{label} · {i}. tabloda başlık satırı boş.")
            else:
                for col, cell in enumerate(table.xpath("./w:tr[1]/w:tc"), 1):
                    if not any((t.text or "").strip() for t in cell.xpath(".//w:t")):
                        notes.append(
                            f"{label} · {i}. tabloda {col}. sütunun başlığı boş."
                        )
        for i, shape in enumerate(root.xpath(".//wp:docPr"), 1):
            if any(
                d.get("val") in ("1", "true", "on")
                for d in shape.iter(
                    "{http://schemas.microsoft.com/office/drawing/2017/decorative}decorative"
                )
            ):
                continue
            if not shape.get("descr", "").strip():
                notes.append(f"{label} · {i}. görselde alternatif metin yok.")
        for i, shape in enumerate(root.iter("{urn:schemas-microsoft-com:vml}shape"), 1):
            if (
                shape.find("{urn:schemas-microsoft-com:vml}imagedata") is not None
                and not shape.get("alt", "").strip()
            ):
                notes.append(
                    f"{label} · {i}. eski biçimli görselde alternatif metin yok."
                )
    return notes or [
        "Başlık sırası, tablo başlığı ve alternatif metin denetiminde eksik bulunmadı."
    ]


def word(op, p, q, arg, out):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    doc = Document(p)

    def elm(tagname, **attrs):
        x = OxmlElement("w:" + tagname)
        for k, v in attrs.items():
            x.set(qn("w:" + k), str(v))
        return x

    if op == 73:

        def lines(d):
            return [x.text for x in d.paragraphs] + [
                " | ".join(c.text for c in r.cells) for t in d.tables for r in t.rows
            ]

        other = Document(q)
        before, after = lines(doc), lines(other)
        require(len(before) + len(after) <= 20000, "Karşılaştırma için belge çok uzun.")
        a = before[: len(doc.paragraphs)]
        b = after[: len(other.paragraphs)]
        stable = {
            i + j
            for i, _, size in difflib.SequenceMatcher(None, a, b).get_matching_blocks()
            for j in range(size)
        }
        old, new = collections.Counter(a), collections.Counter(b)
        positions = {text: i for i, text in enumerate(b, 1)}
        notes = [
            f"Taşınan paragraf · {i + 1} → {positions[text]} · {text}"
            for i, text in enumerate(a)
            if text.strip() and i not in stable and old[text] == new[text] == 1
        ]

        def tables(d):
            return [
                tuple(tuple(cell.text for cell in row.cells) for row in table.rows)
                for table in d.tables
            ]

        remaining = collections.Counter(tables(other))
        removed = []
        for i, table in enumerate(tables(doc), 1):
            if remaining[table]:
                remaining[table] -= 1
            else:
                removed.append((i, table))
        label = (
            "Silinen tablo"
            if not any(remaining.values())
            else "Silinen veya değişen tablo"
        )
        notes.extend(
            f"{label} · {i} · {len(table)} satır · {table[0] if table else ''}"
            for i, table in removed
        )
        return notes + list(
            difflib.unified_diff(
                before,
                after,
                fromfile=p.name,
                tofile=q.name,
                lineterm="",
            )
        )
    if op == 80:
        return accessibility(doc)
    count = 0
    if op == 71:
        for k, v in fields(arg).items():
            require(
                v
                in (
                    "Heading 1",
                    "Heading 2",
                    "Heading 3",
                    "Normal",
                    "Title",
                    "Subtitle",
                )
            )
            require(1 <= int(k) <= len(doc.paragraphs))
            doc.paragraphs[int(k) - 1].style = v
            count += 1
    elif op == 74:
        links = []
        first = doc.paragraphs[0] if doc.paragraphs else doc.add_paragraph()
        existing = [
            x for x in doc.element.xpath(".//w:instrText") if "TOC " in str(x.text)
        ]
        headings = [
            par
            for par in doc.paragraphs
            if outline(par) in (1, 2, 3) and par.text.strip()
        ]
        notices = []
        prev = 0
        for par in headings:
            level = outline(par)
            if level > prev + 1:
                notices.append(f"Başlık sırası atlandı · {par.text[:90]}")
            prev = level
        if len(existing) == 1:
            field = existing[0]
            owner = field.getparent().getparent()
            anchors = owner.xpath("./w:hyperlink")
            if (
                anchors
                and owner is first._p
                and all(
                    re.fullmatch("Talon[0-9a-f]{32}", link.get(qn("w:anchor"), ""))
                    for link in anchors
                )
                and len(owner.xpath(".//w:fldChar")) == 3
                and not any((t.text or "").strip() for t in owner.xpath("./w:r/w:t"))
                and not owner.xpath(".//w:drawing | .//w:object | .//w:pict")
            ):
                old = {a.get(qn("w:anchor")) for a in anchors}
                ids = set()
                for bookmark in doc.element.xpath(".//w:bookmarkStart"):
                    if bookmark.get(qn("w:name")) in old:
                        ids.add(bookmark.get(qn("w:id")))
                        bookmark.getparent().remove(bookmark)
                for end in doc.element.xpath(".//w:bookmarkEnd"):
                    if end.get(qn("w:id")) in ids:
                        end.getparent().remove(end)
                owner.getparent().remove(owner)
                first = doc.paragraphs[0] if doc.paragraphs else doc.add_paragraph()
                existing = []
        if existing:
            for field in existing:
                beginning = field.xpath("preceding::*[local-name()='fldChar'][1]")
                if beginning and beginning[0].get(qn("w:fldCharType")) == "begin":
                    beginning[0].set(qn("w:dirty"), "true")
        if not existing:
            a = first.insert_paragraph_before()
            a.add_run()._r.append(elm("fldChar", fldCharType="begin", dirty="true"))
            ins = elm("instrText")
            ins.text = ' TOC \\o "1-3" \\h \\z \\u '
            a.add_run()._r.append(ins)
            a.add_run()._r.append(elm("fldChar", fldCharType="separate"))
            next_id = 1 + max(
                [
                    int(x.get(qn("w:id")))
                    for x in doc.element.xpath(".//w:bookmarkStart")
                ]
                or [0]
            )
            for i, par in enumerate(headings):
                anchor = "Talon" + uuid.uuid4().hex
                start = elm("bookmarkStart", id=next_id + i, name=anchor)
                par._p.insert(1 if par._p.pPr is not None else 0, start)
                par._p.append(elm("bookmarkEnd", id=next_id + i))
                link = elm("hyperlink", anchor=anchor)
                run = elm("r")
                text = elm("t")
                text.text = par.text
                links.append(text)
                run.append(text)
                link.append(run)
                if i:
                    a.add_run().add_break()
                a.add_run("    " * (outline(par) - 1))
                a._p.append(link)
            if not headings:
                a.add_run("İçindekiler için başlık stillerini uygulayın.")
            a.add_run()._r.append(elm("fldChar", fldCharType="end"))
        doc.save(out / "belge.docx")
        if os.name != "nt":
            if arg.casefold() == "libreoffice":
                writer_contents(out / "belge.docx", doc, headings, links)
                return [f"{len(headings)} · LibreOffice Writer · DOCX + PDF", *notices]
            return [f"{len(headings)} · DOCX · LibreOffice Writer → Tools → Update → All Indexes", *notices]
        if arg.casefold() == "word":
            refresh_contents(out / "belge.docx")
            return [
                f"{len(headings)} başlık. Word sayfa numaralarını güncelledi.",
                *notices,
            ]
        return [
            f"{len(headings)} başlık. Sayfa numaraları ve mevcut alanın güncellenmesi için Word’de içindekileri seçip F9’a basın.",
            *notices,
        ]
    else:
        from copy import deepcopy

        pairs = {k if op == 72 else "{{" + k + "}}": v for k, v in fields(arg).items()}
        require(len(pairs) <= 100)
        expression = re.compile(
            "|".join(map(re.escape, sorted(pairs, key=len, reverse=True)))
        )
        if op == 72 and not doc.settings.element.xpath("./w:trackRevisions"):
            doc.settings.element.append(elm("trackRevisions"))
        revision = max(
            [
                int(x.get(qn("w:id")))
                for x in doc.element.xpath(".//w:ins | .//w:del")
                if str(x.get(qn("w:id"))).isdigit()
            ]
            or [0]
        )
        from docx.text.paragraph import Paragraph

        parts = [doc.element.body]
        if op == 79:
            from docx.opc.constants import RELATIONSHIP_TYPE as RT

            parts.extend(
                rel.target_part.element
                for rel in doc.part.rels.values()
                if not rel.is_external and rel.reltype in (RT.HEADER, RT.FOOTER)
            )
        for raw in (node for part in parts for node in part.xpath(".//w:p")):
            a = Paragraph(raw, doc)
            old = a.text
            matches = [m for m in expression.finditer(old) if pairs[m[0]] != m[0]]
            if not matches:
                continue
            require(len(matches) <= 2000, "Paragraftaki değişiklik sayısı çok fazla.")
            runs = a.runs
            require(
                "".join(r.text for r in runs) == old
                and not a._p.xpath("./w:hyperlink | ./w:ins | ./w:del | .//w:fldChar"),
                "Bağlantılı, alan içeren veya zaten izlenen paragrafı önce sadeleştirin.",
            )
            count += 1
            index = position = 0
            for run in runs:
                original = run.text
                stop = position + len(original)
                if (
                    not original
                    or index == len(matches)
                    or matches[index].start() >= stop
                ):
                    position = stop
                    continue
                require(
                    all(child.tag in (qn("w:rPr"), qn("w:t")) for child in run._r),
                    "Karmaşık alanın içindeki metin değiştirilemedi.",
                )

                def emit(value, tag=None, run=run):
                    nonlocal revision
                    if not value:
                        return
                    node = elm("r")
                    if run._r.rPr is not None:
                        node.append(deepcopy(run._r.rPr))
                    txt = elm("delText" if tag == "del" else "t")
                    txt.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
                    txt.text = value
                    node.append(txt)
                    if tag:
                        revision += 1
                        wrapper = elm(tag, id=revision, author="Talon")
                        wrapper.append(node)
                        node = wrapper
                    run._r.addprevious(node)

                cursor = position
                while index < len(matches) and matches[index].start() < stop:
                    m = matches[index]
                    if m.start() >= position:
                        emit(old[cursor : m.start()])
                    if op == 72:
                        emit(old[max(position, m.start()) : min(m.end(), stop)], "del")
                    cursor = min(stop, m.end())
                    if m.end() > stop:
                        break
                    emit(pairs[m[0]], "ins" if op == 72 else None)
                    index += 1
                emit(old[cursor:stop])
                raw.remove(run._r)
                position = stop
    require(count, "Eşleşme bulunamadı.")
    doc.save(out / "belge.docx")
    if op == 71:
        return [f"{count} paragrafa stil uygulandı."]
    return [
        f"{count} paragraf işlendi. Yeni metin eşleşmenin son karakterinin biçimini kullanır.",
        *(
            dict.fromkeys(
                item
                for part in parts
                for node in part.xpath(".//w:p")
                for item in re.findall(r"\{\{[^}]+\}\}", Paragraph(node, doc).text)
            )
            if op == 79
            else []
        ),
    ]


def safe(v):
    if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + v
    return v


def number(s):
    if isinstance(s, (float, int)):
        return s
    if isinstance(s, str) and re.fullmatch(
        r"-?(?:0|[1-9]\d{0,11}|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d+)?", s
    ):
        return float(s.replace(".", "").replace(",", "."))
    return s


def book(p):
    import openpyxl as xl

    if p.suffix.lower() == ".csv":
        wb = xl.Workbook()
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            dialect = csv.Sniffer().sniff(f.read(4096), delimiters=";,\t")
            f.seek(0)
            for i, row in enumerate(csv.reader(f, dialect)):
                require(i < 50000 and len(row) <= 200)
                wb.active.append([safe(s) for s in row])
        return wb
    require(p.suffix.lower() == ".xlsx")
    wb = xl.load_workbook(p, keep_links=False)
    require(wb.active.max_row * wb.active.max_column < 500000)
    return wb


def formula_plan(tokens):
    # Formül çalıştırılmaz. Yalnızca açıkça desteklenen ifadeler sıralanır.
    levels = {
        "=": 1,
        "<>": 1,
        ">": 1,
        "<": 1,
        ">=": 1,
        "<=": 1,
        "&": 2,
        "+": 3,
        "-": 3,
        "*": 4,
        "/": 4,
        "^": 5,
    }
    names = {
        "SUM": "Topla",
        "AVERAGE": "Ortalama al",
        "IF": "Koşula göre seç",
        "MAX": "En büyük değeri al",
        "MIN": "En küçük değeri al",
        "SUMIF": "Koşula uyanları topla",
        "SUMIFS": "Tüm ölçütlere uyanları topla",
        "COUNTIF": "Ölçütle say",
        "COUNTIFS": "Tüm ölçütlerle say",
        "IFERROR": "Hatada ikinci değeri al",
        "XLOOKUP": "Anahtarla ara ve sonucu döndür",
        "VLOOKUP": "İlk sütunda ara",
        "INDEX": "Satır ve sütundan değer al",
        "MATCH": "Eşleşmenin konumunu bul",
        "AND": "Bütün koşulları denetle",
        "OR": "En az bir koşulu denetle",
        "COUNT": "Sayıları say",
        "ROUND": "Yuvarla",
        "&": "Birleştir",
        "+": "Topla",
        "-": "Çıkar",
        "*": "Çarp",
        "/": "Böl",
        "^": "Üs al",
    }
    stream = [t for t in tokens if t.type != "WHITE-SPACE"]
    steps = []
    pos = 0

    def step(op, args):
        steps.append(
            f"{len(steps) + 1}. adım · {names.get(op, op)} ({', '.join(args)})"
        )
        return f"{len(steps)}. adım"

    def expression(depth, minimum=1):
        nonlocal pos
        require(depth < 48)
        t = stream[pos]
        pos += 1
        if t.type == "OPERAND":
            left = f'"{t.value}"' if t.subtype == "TEXT" else t.value
        elif t.type == "OPERATOR-PREFIX":
            left = t.value + expression(depth + 1, 6)
        elif t.type in ("PAREN", "FUNC") and t.subtype == "OPEN":
            args = []
            if stream[pos].subtype != "CLOSE":
                args.append(expression(depth + 1))
                while stream[pos].type == "SEP" and stream[pos].subtype == "ARG":
                    pos += 1
                    args.append(expression(depth + 1))
            require(stream[pos].type == t.type and stream[pos].subtype == "CLOSE")
            pos += 1
            if t.type == "PAREN":
                require(len(args) == 1)
                left = args[0]
            else:
                left = step(t.value[:-1].upper().removeprefix("_XLFN."), args)
        else:
            raise ValueError
        while pos < len(stream):
            op = stream[pos]
            if op.type == "OPERATOR-POSTFIX" and minimum <= 6:
                left += op.value
                pos += 1
                continue
            if op.type != "OPERATOR-INFIX" or levels.get(op.value, 0) < minimum:
                break
            pos += 1
            right = expression(depth + 1, levels[op.value] + 1)
            left = step(op.value, [left, right])
        return left

    try:
        result = expression(0)
        require(pos == len(stream))
        return [*steps, f"Sonuç kaynağı · {result}"]
    except (IndexError, ValueError, Notice):
        return ["Bu formülün işlem sırası desteklenmiyor. Yalnız girdiler listelendi."]


def excel(op, p, q, arg, out):
    from openpyxl.chart import BarChart, LineChart, Reference
    from openpyxl.formula import Tokenizer
    from openpyxl.formula.translate import Translator
    from openpyxl.utils import column_index_from_string, get_column_letter

    wb = book(p)
    ws = wb.active
    rows = list(ws.values)
    header = rows[0]

    def idx(k):
        n = column_index_from_string(k.strip())
        require(n <= len(header))
        return n

    if op in (81, 82):
        converted = 0
        require(op == 82 or not arg)
        for col in arg.split(",") if arg else []:
            j = idx(col)
            for i in range(2, len(rows) + 1):
                c = ws.cell(i, j)
                raw = c.value
                # CSV içe aktarırken metin olarak korunan negatif sayılar.
                if (
                    p.suffix.lower() == ".csv"
                    and isinstance(raw, str)
                    and raw.startswith("'-")
                ):
                    original = raw[1:]
                    parsed = number(original)
                    v = parsed if isinstance(parsed, float) else raw
                else:
                    v = number(raw)
                if v != c.value:
                    c.value = v
                    converted += 1
        notes = [f"{converted} sayı dönüştürüldü."]
        for j, name in enumerate(header):
            values = [r[j] for r in rows[1:] if r[j] is not None]
            kind = (
                "Kod"
                if any(re.match(r"^0\d", str(x)) for x in values)
                else "Sayı"
                if values and all(isinstance(number(s), (float, int)) for s in values)
                else "Metin"
            )
            notes.append(f"{name} · {kind}")
        wb.save(out / "veri.xlsx")
        return notes
    if op == 83:
        require(re.fullmatch("[A-Z]{1,3}[1-9][0-9]{0,5}", arg))
        v = ws[arg].value
        require(str(v).startswith("="), "Formül bulunamadı.")
        data = [v]
        tokens = Tokenizer(v).items
        require(len(tokens) <= 4096, "Formül çok uzun.")
        for t in tokens:
            if t.subtype == "RANGE":
                ref = t.value.rsplit("!", 1)
                title = (
                    ref[0].strip("'").replace("''", "'") if len(ref) > 1 else ws.title
                )
                addr = ref[-1].replace("$", "").upper()
                preview = ""
                if title in wb.sheetnames and re.fullmatch(
                    r"[A-Z]{1,3}[1-9]\d{0,5}(?::[A-Z]{1,3}[1-9]\d{0,5})?", addr
                ):
                    from openpyxl.utils.cell import range_boundaries

                    left, top, right, bottom = range_boundaries(addr)
                    require(1 <= left <= right <= 16384 and top <= bottom)
                    count = (right - left + 1) * (bottom - top + 1)
                    sheet = wb[title]
                    values = [
                        sheet.cell(
                            top + j // (right - left + 1), left + j % (right - left + 1)
                        ).value
                        for j in range(min(count, 8))
                    ]
                    preview = " = " + ", ".join(
                        "boş" if v is None else str(v)[:85] for v in values
                    )
                    if count > 8:
                        preview += f" (ilk 8 / {count} hücre)"
                data.append(f"Girdi · {t.value}" + preview)
            elif t.type == "OPERAND":
                data.append("Sabit · " + t.value)
        # Show nested inputs before the main operation, without executing the workbook.
        seen = {(ws.title, arg)}
        pending = collections.deque([(ws, tokens)])
        while pending and len(seen) < 64:
            sheet, stream = pending.popleft()
            for item in stream:
                if item.subtype != "RANGE":
                    continue
                parts = item.value.rsplit("!", 1)
                name = (
                    parts[0].strip("'").replace("''", "'")
                    if len(parts) > 1
                    else sheet.title
                )
                address = parts[-1].replace("$", "").upper()
                if name not in wb.sheetnames or not re.fullmatch(
                    "[A-Z]{1,3}[1-9][0-9]{0,5}", address
                ):
                    continue
                if (name, address) in seen:
                    continue
                seen.add((name, address))
                linked = wb[name][address]
                if linked.data_type == "f" and isinstance(linked.value, str):
                    nested = Tokenizer(linked.value).items
                    require(len(nested) <= 4096, "Alt formül çok uzun.")
                    data.append(f"Alt formül · {name}!{address} · {linked.value}")
                    data.extend(formula_plan(nested))
                    pending.append((wb[name], nested))
                if len(seen) >= 64:
                    data.append("İlk 64 başvuru incelendi.")
                    break
        return [*data, *formula_plan(tokens)]
    if op == 84:
        bad = []
        for col in ws.columns:
            for a, b, c in zip(col, col[1:], col[2:]):
                if a.data_type == c.data_type == "f":
                    x = Translator(a.value, origin=a.coordinate).translate_formula(
                        b.coordinate
                    )
                    if (
                        x
                        == Translator(c.value, origin=c.coordinate).translate_formula(
                            b.coordinate
                        )
                        and b.value != x
                    ):
                        bad.append(f"{b.coordinate} · {b.value} yerine {x} olabilir.")
        return bad
    if op == 85:
        from openpyxl.pivot import cache as pc
        from openpyxl.pivot import record as pr
        from openpyxl.pivot import table as pt

        k, v = map(idx, arg.split(","))
        require(k != v and 1 < len(rows) <= 50001)
        source = wb.create_sheet("TalonVeri")
        source.append(["Grup", "Tutar"])
        totals = collections.defaultdict(float)
        for r in rows[1:]:
            value = number(r[v - 1])
            require(
                isinstance(value, (int, float)), "Toplam sütununda sayı dışı değer var."
            )
            key = r[k - 1]
            label = safe(
                key.strftime("%Y-%m")
                if hasattr(key, "strftime")
                else str(key or "(Boş)")
                if key is None or key == ""
                else str(key)
            )
            totals[label] += value
            source.append([label, value])
        sheet = wb.create_sheet("Özet")
        sheet.append(["Grup", "Toplam"])
        for key, value in sorted(totals.items()):
            sheet.append([key, value])
        sheet.append(["Genel toplam", math.fsum(totals.values())])
        group_ids = {key: i for i, key in enumerate(sorted(totals))}
        cache = pc.CacheDefinition(
            saveData=True,
            enableRefresh=True,
            recordCount=len(rows) - 1,
            createdVersion=6,
            refreshedVersion=6,
            minRefreshableVersion=3,
            cacheSource=pc.CacheSource(
                type="worksheet",
                worksheetSource=pc.WorksheetSource(
                    ref=source.dimensions, sheet=source.title
                ),
            ),
            cacheFields=[
                pc.CacheField(
                    name="Grup",
                    sharedItems=pc.SharedItems(
                        _fields=[pc.Text(v=k) for k in group_ids]
                    ),
                ),
                pc.CacheField(
                    name="Tutar",
                    sharedItems=pc.SharedItems(
                        containsString=False,
                        containsNumber=True,
                        containsSemiMixedTypes=False,
                    ),
                ),
            ],
        )
        cache.records = pr.RecordList(
            r=[
                pr.Record(_fields=[pr.Index(v=group_ids[g]), pr.Number(v=float(n))])
                for g, n in source.iter_rows(min_row=2, values_only=True)
            ]
        )
        used = [x for s in wb for x in s._pivots]
        pivot = pt.TableDefinition(
            name="Talon_" + uuid.uuid4().hex[:10],
            cacheId=1 + max((x.cacheId for x in used), default=0),
            dataCaption="Değerler",
            createdVersion=6,
            updatedVersion=6,
            minRefreshableVersion=3,
            location=pt.Location(
                ref=sheet.dimensions, firstHeaderRow=1, firstDataRow=1, firstDataCol=1
            ),
            pivotFields=[
                pt.PivotField(
                    axis="axisRow",
                    showAll=False,
                    items=[pt.FieldItem(x=i) for i in group_ids.values()]
                    + [pt.FieldItem(t="default")],
                ),
                pt.PivotField(dataField=True, showAll=False),
            ],
            rowFields=[pt.RowColField(x=0)],
            rowItems=[pt.RowColItem(x=[pt.Index(v=i)]) for i in group_ids.values()]
            + [pt.RowColItem(t="grand", x=[pt.Index()])],
            colItems=[pt.RowColItem(x=[pt.Index()])],
            dataFields=[pt.DataField(name="Toplam", fld=1, subtotal="sum")],
        )
        pivot.cache = cache
        sheet.add_pivot(pivot)
    if op == 87 and q.is_dir():
        files_by_name = {
            item.stem.casefold(): item
            for item in q.iterdir()
            if item.suffix.lower() == ".csv"
        }
        require(len(files_by_name) <= 100 and len(wb.worksheets) <= 100)
        report = []
        total = 0
        refreshed = 0
        for sheet in wb.worksheets:
            source = files_by_name.get(sheet.title.casefold())
            if not source:
                report.append(f"{sheet.title} · Aynı isimli CSV yok, sayfa korunuyor.")
                continue
            local(source)
            require(
                source.is_file() and not offline(source) and not attrs(source) & 1024
            )
            total += source.stat().st_size
            require(total <= 30_000_000 and sheet.max_row * sheet.max_column <= 500000)
            try:
                csv_sheet = book(source).active
                keys = next(sheet.values)
                fields = next(csv_sheet.values)
                require(
                    len(set(keys)) == len(keys) == len(fields)
                    and set(keys) == set(fields)
                )
                require(
                    not sheet.merged_cells.ranges
                    and not sheet.tables
                    and not sheet.auto_filter.ref
                )
            except (ValueError, Notice, csv.Error, StopIteration):
                report.append(
                    f"{sheet.title} · Biçim, başlık veya düzen uyumsuz, sayfa korunuyor."
                )
                continue
            sheet.delete_rows(2, max(0, sheet.max_row - 1))
            indices = [fields.index(k) for k in keys]
            for row in csv_sheet.iter_rows(min_row=2, values_only=True):
                sheet.append([safe(row[j]) for j in indices])
            refreshed += 1
            report.append(f"{sheet.title} · {sheet.max_row - 1} satır yenilendi.")
        if refreshed:
            wb.save(out / "sonuç.xlsx")
        return report
    if op in (86, 87):
        incoming = book(q).active
        names = next(incoming.values)
        require(
            len(set(header)) == len(header) == len(names) and set(header) == set(names),
            "Başlıklar eşleşmiyor.",
        )
        if op == 87:
            require(q.suffix.lower() == ".csv", "Yerel yenileme kaynağı CSV olmalı.")
            ws.delete_rows(2, len(rows) - 1)
        for r in list(incoming.values)[1:]:
            ws.append([safe(r[names.index(k)]) for k in header])
    if op == 88:
        key, value = arg.split("=", 1)
        j = idx(key)
        from openpyxl.utils.cell import range_boundaries

        require(
            not any(
                col.hidden
                and (col.min or idx(col.index)) <= j <= (col.max or idx(col.index))
                for col in ws.column_dimensions.values()
            ),
            "Hedef sütun gizli.",
        )
        start, end = 2, len(rows)
        filters = []
        for table in ws.tables.values():
            left, top, right, bottom = range_boundaries(table.ref)
            if left <= j <= right:
                filters.append(
                    (
                        left,
                        top + int(table.headerRowCount or 0),
                        bottom
                        - int(table.totalsRowCount or bool(table.totalsRowShown)),
                        table.autoFilter,
                    )
                )
        require(len(filters) <= 1, "Hedef sütunda birden fazla tablo var.")
        if not filters and ws.auto_filter.ref:
            left, top, right, bottom = range_boundaries(ws.auto_filter.ref)
            require(left <= j <= right, "Hedef sütun filtre aralığının dışında.")
            filters.append((left, top + 1, bottom, ws.auto_filter))
        rules = []
        if filters:
            left, start, end, active = filters[0]
            end = min(end, len(rows))
            for rule in active.filterColumn if active else []:
                values = rule.filters
                require(
                    values is not None and not values.dateGroupItem,
                    "Bu filtre türünün görünür satırları doğrulanamadı.",
                )
                rules.append(
                    (
                        left + rule.colId,
                        {str(x).casefold() for x in values.filter},
                        values.blank,
                    )
                )
        changed = 0
        for n in range(start, end + 1):
            if ws.row_dimensions[n].hidden or ws.row_dimensions[n].height == 0:
                continue
            visible = True
            for col, allowed, blank in rules:
                cell = ws.cell(n, col)
                require(
                    cell.data_type != "f",
                    "Filtre sütununda formül var. Görünüm doğrulanamadı.",
                )
                if not (
                    blank
                    if cell.value in (None, "")
                    else str(cell.value).casefold() in allowed
                ):
                    visible = False
                    break
            if visible:
                ws.cell(n, j).value = safe(value)
                changed += 1
        require(changed, "Görünür veri satırı bulunamadı.")
        wb.save(out / "sonuç.xlsx")
        return [f"{changed} görünür satır güncellendi."]
    if op == 89:
        a, b = map(idx, arg.split(","))
        require(len(rows) > 1)
        from openpyxl.chart import ScatterChart, Series

        require(a != b)
        labels = Reference(ws, min_col=a, min_row=2, max_row=len(rows))
        values = Reference(ws, min_col=b, min_row=1, max_row=len(rows))
        axis = [row[a - 1] for row in rows[1:] if row[a - 1] is not None]
        require(axis, "Etiket sütunu boş.")
        if all(type(x) in (float, int) for x in axis):
            kind = "Dağılım"
            chart = ScatterChart()
            series = Series(values, labels, title_from_data=True)
            series.marker.symbol = "circle"
            series.graphicalProperties.line.noFill = True
            chart.series.append(series)
        else:
            dates = all(isinstance(x, datetime) for x in axis)
            kind = "Çizgi" if dates else "Sütun"
            chart = LineChart() if dates else BarChart()
            chart.add_data(values, titles_from_data=True)
            chart.set_categories(labels)
        chart.title = str(header[b - 1])
        ws.add_chart(chart, get_column_letter(len(header) + 2) + "2")
    if op == 90:

        def metric(sheet, path):
            from openpyxl import load_workbook

            cached = None
            if path.suffix.lower() == ".xlsx":
                cached = load_workbook(path, data_only=True, keep_links=False).active
            data = list(sheet.values)
            keys = [str(name) for name in data[0]]
            require(len(keys) == len(set(keys)), "Birden fazla sütunun adı aynı.")
            result = {}
            for i, name in enumerate(keys):
                values = []
                missing = 0
                for n, row in enumerate(data[1:], 2):
                    value = row[i]
                    if cached is not None and sheet.cell(n, i + 1).data_type == "f":
                        value = cached.cell(n, i + 1).value
                        if value is None or cached.cell(n, i + 1).data_type == "e":
                            missing += 1
                            continue
                    converted = number(value)
                    if type(converted) in (float, int):
                        values.append(converted)
                result[name] = (
                    f"Eksik formül sonucu ({missing})" if missing else math.fsum(values)
                )
            return result

        s = book(q).active
        a, b = metric(ws, p), metric(s, q)
        return [
            f"Satır · {len(rows) - 1} / {s.max_row - 1} · Fark {s.max_row - len(rows):+d}",
            *[
                f"{key} · {a.get(key, 'Yok')} / {b.get(key, 'Yok')}"
                + (
                    f" · Fark {b[key] - a[key]:+.12g}"
                    if isinstance(a.get(key), float) and isinstance(b.get(key), float)
                    else " · Doğrulanamadı"
                )
                for key in sorted(a.keys() | b.keys())
            ],
        ]
    wb.save(out / "sonuç.xlsx")
    if op == 89:
        return [f"{kind} · {labels} · {values}"]
    return [f"{ws.max_row - 1} satır · {ws.max_column} sütun"]


def slide_text_overflow(shape):
    from functools import lru_cache

    from PIL import ImageFont

    @lru_cache(maxsize=64)
    def font(size, bold, family):
        fonts = {
            "calibri": ("calibri.ttf", "calibrib.ttf"),
            "times new roman": ("times.ttf", "timesbd.ttf"),
            "segoe ui": ("segoeui.ttf", "segoeuib.ttf"),
            "verdana": ("verdana.ttf", "verdanab.ttf"),
            "courier new": ("cour.ttf", "courbd.ttf"),
        }
        path = portable_font() if os.name != "nt" else (
            Path(os.environ["SystemRoot"])
            / "Fonts"
            / fonts.get(family.casefold(), ("arial.ttf", "arialbd.ttf"))[int(bold)]
        )
        try:
            return ImageFont.truetype(str(path), size)
        except OSError:
            return ImageFont.load_default(size=size)

    frame = shape.text_frame
    width = (shape.width - frame.margin_left - frame.margin_right) / 9525
    height = (shape.height - frame.margin_top - frame.margin_bottom) / 9525
    if width <= 0 or height <= 0:
        return True
    require(len(frame.text) <= 100000, "Tek metin kutusu çok uzun.")
    used = 0.0
    for paragraph in frame.paragraphs:
        used += ((paragraph.space_before or 0) + (paragraph.space_after or 0)) / 9525
        x = line = 0.0
        spacing = paragraph.line_spacing

        def line_height(size, spacing=spacing):
            if isinstance(spacing, float):
                return size * spacing
            return spacing / 9525 if spacing else size

        children = iter(paragraph.runs)
        for element in paragraph._p:
            if element.tag.endswith("}br"):
                used += line_height(line or 24)
                line = x = 0.0
                continue
            if not element.tag.endswith("}r"):
                continue
            run = next(children)
            style = run.font
            size = style.size or paragraph.font.size or 18 * 12700
            face = font(
                max(1, min(round(size / 9525), 400)),
                bool(style.bold if style.bold is not None else paragraph.font.bold),
                style.name or paragraph.font.name or "Arial",
            )
            h = sum(face.getmetrics()) if hasattr(face, "getmetrics") else size / 9525
            for word in re.findall(r"\S+|\s+", run.text):
                length = face.getlength(word)
                if not word.isspace() and x + length > width:
                    if frame.word_wrap is False or length > width:
                        return True
                    used += line_height(line)
                    x = line = 0.0
                x += length
                line = max(line, h)
        used += line_height(line or 24)
        if used > height:
            return True
    return False


def slide_objects(shapes):
    # OOXML grup koordinatlarını üst şeklin yerel alanına dönüştür.
    result = []
    visited = 0

    def walk(items, transform, prefix, depth):
        nonlocal visited
        require(depth <= 16, "Şekil grupları çok derin.")
        for item in items:
            visited += 1
            require(visited <= 2000, "Slaytta çok fazla nesne var.")
            if None in (item.left, item.top, item.width, item.height):
                continue
            name = prefix + item.name
            angle = math.radians(item.rotation or 0)
            c, sn = math.cos(angle), math.sin(angle)
            x0 = item.left + item.width / 2
            y0 = item.top + item.height / 2

            def rotate(x, y):
                return transform(x0 + c*x - sn*y, y0 + sn*x + c*y)

            if hasattr(item, "shapes"):
                xf = item._element.grpSpPr.xfrm
                if xf is None or xf.chExt is None or xf.chOff is None:
                    raise ValueError("Grup koordinatları yok.")
                sx = item.width / max(1, xf.chExt.cx)
                sy = item.height / max(1, xf.chExt.cy)
                if xf.flipH:
                    sx = -sx
                if xf.flipV:
                    sy = -sy
                ox = xf.chOff.x + xf.chExt.cx / 2
                oy = xf.chOff.y + xf.chExt.cy / 2

                def project(x, y):
                    return rotate((x-ox)*sx, (y-oy)*sy)

                walk(item.shapes, project, name + " / ", depth + 1)
                continue
            poly = [rotate(a*item.width/2, b*item.height/2)
                    for a,b in ((-1,-1),(1,-1),(1,1),(-1,1))]
            result.append((item, name, poly))
            require(len(result) <= 750, "Slaytı daha küçük bölümlere ayırın.")

    walk(shapes, lambda x,y: (x,y), "", 0)
    return result


def slide_intersects(a, b):
    for corners in (a, b):
        for start, end in zip(corners[:2], corners[1:3]):
            dx, dy = end[0]-start[0], end[1]-start[1]
            scale = math.hypot(dx, dy)
            if scale < 1:
                return False
            first = [(x*dy-y*dx)/scale for x,y in a]
            second = [(x*dy-y*dx)/scale for x,y in b]
            if min(max(first), max(second))-max(min(first),min(second)) < 0.5:
                return False
    return True


def slides(op, p, arg, out):
    from pptx import Presentation

    prs = Presentation(p)
    if op == 111:
        require(len(arg.splitlines()) <= 150)
        for title in arg.splitlines():
            choice = re.fullmatch(r"\[(\d{1,3})\]\s*(.+)", title)
            index = int(choice[1]) - 1 if choice else 0
            require(0 <= index < len(prs.slide_layouts), "Sunumda bu düzen yok.")
            title = choice[2] if choice else title
            require(title.strip())
            slide = prs.slides.add_slide(prs.slide_layouts[index])
            require(slide.shapes.title is not None)
            slide.shapes.title.text = title
    if op == 112:
        notes = []
        for i, s in enumerate(prs.slides, 1):
            shapes = slide_objects(s.shapes)
            bounds = [(min(x for x,y in poly), min(y for x,y in poly),
                       max(x for x,y in poly),max(y for x,y in poly))
                      for _,_,poly in shapes]
            for j,(shape,name,poly) in enumerate(shapes):
                left,top,right,bottom = bounds[j]
                if left < -0.5 or top < -0.5 or right > prs.slide_width + 0.5 or bottom > prs.slide_height + 0.5:
                    notes.append(f"{i} · {name} slayt dışında")
                if shape.has_text_frame and shape.text.strip() and slide_text_overflow(shape):
                    notes.append(f"{i} · {name} metin sığmayabilir")
                for k in range(j+1,len(shapes)):
                    a,b,c,d = bounds[k]
                    if max(left,a)<min(right,c) and max(top,b)<min(bottom,d) and slide_intersects(poly,shapes[k][2]):
                        notes.append(f"{i} · {name} ve {shapes[k][1]} kesişiyor")
                require(
                    len(notes) <= 25000,
                    "Çok fazla kesişim var. Sunumu bölerek inceleyin.",
                )
        return notes
    if op == 113:
        seconds = int(arg)
        require(5 <= seconds <= 600)
        for s in prs.slides:
            frame = s.notes_slide.notes_text_frame
            notes = " ".join(x.text for x in s.shapes if x.has_text_frame)
            frame.text += f"\n{seconds} sn · " + " ".join(notes.split()[: seconds * 2])
    prs.save(out / "sunum.pptx")
    return [f"{len(prs.slides)} slayt"]


_media_job = None


def contain_media():
    if os.name != "nt":
        return
    global _media_job
    if _media_job is not None:
        return
    import win32api
    import win32job

    job = win32job.CreateJobObject(None, "Talon-" + uuid.uuid4().hex)
    level = win32job.JobObjectExtendedLimitInformation
    info = win32job.QueryInformationJobObject(job, level)
    info["BasicLimitInformation"]["LimitFlags"] |= (
        win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    )
    win32job.SetInformationJobObject(job, level, info)
    win32job.AssignProcessToJobObject(job, win32api.GetCurrentProcess())
    _media_job = job


def captions(cmd, arg, out, voice, run):
    import html
    import wave

    def stamp(value, sep):
        total, ms = divmod(value, 1000)
        return (
            f"{total // 3600:02d}:{total // 60 % 60:02d}:{total % 60:02d}{sep}{ms:03d}"
        )

    def parse(value):
        h, m, s, ms = map(int, re.split("[:,.]", value))
        return ((h * 60 + m) * 60 + s) * 1000 + ms

    require(re.fullmatch(r"\d{1,5}", arg or "0"), "Başlangıcı saniye olarak yazın.")
    offset = int(arg or "0")
    require(offset <= 86400)
    wav = out / "ses.wav"
    chunk = out / "kesit.srt"
    notes = []
    count = end = 0
    with (
        (out / "altyazı.srt").open("x", encoding="utf8", newline="\n") as srt,
        (out / "altyazı.vtt").open("x", encoding="utf8", newline="\n") as vtt,
    ):
        vtt.write("WEBVTT\n\n")
        for part in range(289):
            start = offset + part * 300
            try:
                run(
                    cmd[:-2]
                    + ["-ss", str(start)]
                    + cmd[-2:]
                    + ["-vn", "-t", "300", "-ac", "1", "-ar", "16000", str(wav)]
                )
                with wave.open(str(wav)) as audio:
                    size = round(audio.getnframes() * 1000 / audio.getframerate())
                if not size:
                    require(part, "Seçilen bölümde ses yok.")
                    break
                require(part < 288, "Ses 24 saat sınırını aşıyor.")
                run(
                    [
                        str(voice / ("whisper-cli.exe" if os.name=="nt" else "whisper-cli")),
                        "-m",
                        str(voice / "base.bin") if os.name=="nt" else os.environ["TALON_MODEL"],
                        "-l",
                        "tr",
                        "-np",
                        "-ng",
                        "-osrt",
                        "-of",
                        str(out / "kesit"),
                        "-f",
                        str(wav),
                    ]
                )
                require(chunk.stat().st_size < 4_000_000)
                for block in re.split(
                    r"\n\s*\n", chunk.read_text(encoding="utf-8-sig").strip()
                ):
                    if not block:
                        continue
                    lines = block.splitlines()
                    require(
                        len(lines) >= 2 and " --> " in lines[1],
                        "Altyazı zaman kodu okunamadı.",
                    )
                    left, right = map(parse, lines[1].split(" --> "))
                    left = start * 1000 + left
                    right = start * 1000 + min(size, right)
                    body = "\n".join(lines[2:]).strip()
                    if not body or right <= left:
                        continue
                    count += 1
                    require(count <= 150000)
                    timing = stamp(left, ",") + " --> " + stamp(right, ",")
                    srt.write(f"{count}\n{timing}\n{body}\n\n")
                    vtt.write(
                        timing.replace(",", ".") + "\n" + html.escape(body) + "\n\n"
                    )
                    if left < end:
                        notes.append(f"Çakışma · {timing}")
                    if right - left < 800 or len(body) * 1000 > 18 * (right - left):
                        notes.append(f"Okuma süresi kısa · {timing}")
                    end = max(end, right)
                if size < 300000:
                    break
            finally:
                wav.unlink(missing_ok=True)
                chunk.unlink(missing_ok=True)
    return [f"SRT ve VTT · {offset}. saniyeden itibaren {count} altyazı", *notes]


def media(op, p, arg, out, voice):
    if p.is_dir() and op in (116, 119):
        extensions = (
            (".png", ".jpg", ".jpeg", ".webp")
            if op == 116
            else (
                ".mp3",
                ".wav",
                ".flac",
                ".mp4",
                ".m4a",
                ".webm",
                ".ogg",
                ".mov",
                ".avi",
            )
        )
        sources = [f for f in items(p) if f.suffix.lower() in extensions]
        require(0 < len(sources) <= 30, "Klasörde 1–30 desteklenen dosya olmalı.")
        require(all(not offline(f) and not attrs(f) & 1024 for f in sources))
        require(sum(f.stat().st_size for f in sources) <= 500_000_000)
        require(op != 116 or len(sources) * len(arg.split(",")) <= 80)
        reports = []
        size = 0
        for i, source in enumerate(sources, 1):
            outputs = out / f"{i:02d}-{clean(source.stem)}"
            outputs.mkdir()
            notes = media(op, source, arg, outputs, voice)
            for generated in list(outputs.iterdir()):
                size += generated.stat().st_size
                generated.rename(out / (outputs.name + "-" + generated.name))
            outputs.rmdir()
            require(size <= 1_000_000_000, "Toplam çıktı 1 GB sınırını aştı.")
            reports.append(f"{source.relative_to(p)} → {outputs.name} · {notes[0]}")
        return reports
    if op == 114:
        doc = json.loads(p.read_text(encoding="utf-8-sig"))
        library = doc.get("meta", doc)
        sets = library.get("componentSets", library.get("component_sets", {}))
        entries = library.get("components", {})
        if isinstance(entries, list):
            entries = {v.get("node_id", v.get("key")): v for v in entries}
        if isinstance(sets, list):
            sets = {v.get("node_id", v.get("key")): v for v in sets}
        todo = [(doc.get("document", doc), None)]
        inspected = 0
        while todo:
            node, parent = todo.pop()
            inspected += 1
            require(inspected <= 100000, "Figma ağacı çok büyük.")
            if node.get("type") == "COMPONENT_SET":
                parent = node["id"]
                sets.setdefault(parent, {"name": node["name"]})
            if node.get("type") == "COMPONENT":
                key = node["id"]
                record = entries.setdefault(key, {"name": node["name"]})
                if parent:
                    record.setdefault("componentSetId", parent)
                if node.get("variantProperties"):
                    record["variantProperties"] = node["variantProperties"]
            todo.extend((child, parent) for child in node.get("children", []))
        query, *filters = [item.strip().casefold() for item in arg.split(",")]
        require(query and all("=" in part for part in filters))
        results = []
        for key, component in entries.items():
            group = sets.get(
                component.get("componentSetId", component.get("component_set_id")), {}
            ).get("name", "")
            name = component["name"]
            options = {
                part.strip().casefold().replace(" ", "") for part in name.split(",")
            }
            options.update(
                f"{k}={v}".casefold().replace(" ", "")
                for k, v in component.get("variantProperties", {}).items()
            )
            if query in (group + " " + name).casefold() and all(
                part.replace(" ", "") in options for part in filters
            ):
                results.append(
                    f"{key} · {group} · {name} · {component.get('description', '')}"
                )
        if results:
            results.insert(
                0,
                "Tek eşleşme seçildi."
                if len(results) == 1
                else f"{len(results)} seçenek · Varyantı daralt.",
            )
        return results
    if op == 115:
        from psd_tools import PSDImage

        doc = PSDImage.open(p)
        require(doc.width * doc.height < 25_000_000)
        paths = []
        selected = []

        def layers(group, prefix=""):
            for layer in group:
                name = prefix + layer.name
                paths.append(
                    ("Görünür" if layer.is_visible() else "Gizli") + " · " + name
                )
                if name == arg:
                    selected.append(layer)
                if layer.is_group():
                    layers(layer, name + "/")

        layers(doc)
        if arg:
            require(selected, "Katman bulunamadı.")
            require(
                len(selected) == 1,
                "Aynı yolda birden fazla katman var. Katman adını benzersiz yapın.",
            )
            require(selected[0].is_visible(), "Katman gizli.")
            selected[0].composite().save(out / "katman.png")
        return paths
    if op == 116:
        im = image(p)
        require(len(arg.split(",")) <= 12)
        pixels = 0
        for spec in arg.split(","):
            w, fmt = spec.strip().lower().split(".")
            require(
                re.fullmatch("[1-9][0-9]{0,3}", w)
                and fmt in ("png", "jpg", "webp")
                and int(w) <= 8000
            )
            height = max(1, round(int(w) * im.height / im.width))
            pixels += height * int(w)
            require(height * int(w) <= 32_000_000 and pixels <= 80_000_000)
            im.resize((int(w), height)).save(out / (w + "." + fmt))
        return ["Görseller oluşturuldu."]
    import imageio_ffmpeg

    contain_media()
    cmd = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        "-nostdin",
        "-hide_banner",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        "wav,mp3,mov,matroska,webm,flac,ogg,avi,aac",
        "-i",
        str(p),
    ]

    def run(cmd):
        result = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=0x08000000 if os.name=="nt" else 0,
            timeout=180 if op == 118 else 80,
            check=False,
        )
        require(result.returncode == 0, "Medya işlenemedi.")
        return result.stderr.decode("utf8", "replace")

    if op == 117:
        logs = run(
            cmd + ["-vn", "-af", "silencedetect=n=-40dB:d=0.6", "-f", "null", "-"]
        )
        return [
            "Son sessizlik · " + v + " sn"
            for v in re.findall(r"silence_start: ([\d.]+)", logs)[-1:]
        ]
    if op == 118:
        return captions(cmd, arg, out, voice, run)
    if op == 119:
        target = int(arg)
        require(-35 <= target <= -10)
        run(
            cmd
            + [
                "-vn",
                "-af",
                f"loudnorm=I={target}:TP=-1.5:LRA=11",
                "-ar",
                "48000",
                "-fs",
                "500000000",
                str(out / "ses.wav"),
            ]
        )
        require(
            (out / "ses.wav").stat().st_size < 500000000, "Çıktı 500 MB sınırını aştı."
        )
        return [f"Hedef {target} LUFS"]
    text = run(cmd + ["-t", "0.01", "-f", "null", "-"]).split("Output #")[0]
    rows = [
        line.strip()
        for line in text.splitlines()
        if any(s in line for s in ("Duration:", "Video:", "Audio:"))
    ]
    stream = "\n".join(line for line in rows if line.startswith("Stream #")).casefold()
    audio = next((line for line in stream.splitlines() if "audio:" in line), "")
    layout = re.search(r"hz,\s*(mono|stereo|\d+\.\d+|\d+ channels)", audio)
    channels = None
    if layout:
        value = layout[1]
        channels = {"mono": 1, "stereo": 2}.get(value)
        if channels is None:
            channels = sum(map(int, re.findall(r"\d+", value)))
    duration = re.search(r"Duration: (\d+):(\d+):([\d.]+)", text)
    seconds = (
        int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
        if duration
        else None
    )
    for option in arg.casefold().split(","):
        item = option.strip()
        if not item:
            continue
        if item.startswith("süre="):
            match = seconds is not None and abs(seconds - float(item[5:])) <= 0.05
        elif item.startswith("kanal="):
            match = channels == int(item[6:])
        elif re.fullmatch(r"\d+x\d+", item):
            match = any(
                "video:" in line and re.search(r"\b" + item + r"\b", line)
                for line in stream.splitlines()
            )
        else:
            match = item in stream
        rows.append(item + (" · eşleşti" if match else " · eşleşmedi"))
    return rows


def serve(req, root, voice, testing=False):
    try:
        base = local(Path(root))
        op = req["op"]
        arg = req.get("arg", "").strip()
        require(
            type(op) == int
            and (61 <= op <= 90 or 111 <= op <= 120)
            and len(arg) <= 4000
        )
        if op == 70:
            runs = base / "Geçici"
            if not runs.exists():
                return {"rows": ["Yarım kalmış geçici belge işi yok."]}
            local(runs)
            rows = []
            for folder in runs.iterdir():
                if (
                    not re.fullmatch("[0-9a-f]{32}", folder.name)
                    or attrs(folder) & 1024
                ):
                    continue
                marker = folder / ".talon"
                if (
                    not marker.exists()
                    or attrs(marker) & 1024
                    or marker.stat().st_size != 32
                    or marker.read_bytes() != folder.name.encode()
                ):
                    continue
                fileset = list(folder.iterdir())
                if any(
                    attrs(f) & 1024 or not f.is_file() or f.stat().st_nlink != 1
                    for f in fileset
                ):
                    continue
                record = folder / ".inventory"
                if not record.is_file() or record.stat().st_size > 100000:
                    continue
                inventory = json.loads(record.read_text(encoding="utf8"))
                if inventory != {
                    f.name: f.stat().st_size
                    for f in fileset
                    if f not in (record, marker)
                }:
                    continue
                rows.append(
                    f"{folder.name} · {sum(f.stat().st_size for f in fileset)} bayt"
                )
                if folder.name == arg:
                    for f in fileset:
                        f.unlink()
                    folder.rmdir()
                    return {"rows": ["Seçili yarım iş temizlendi."]}
            return {"rows": rows or ["Yarım iş bulunamadı."]}
        p = local(Path(req["path"].strip().strip('"')))
        q = (
            local(Path(req["other"].strip().strip('"')))
            if req.get("other", "").strip()
            else None
        )
        require(op not in (64, 73, 86, 87, 90) or q, "İkinci kaynak gerekli.")
        require(
            op not in (68, 71, 72, 78, 79, 82, 83, 85, 88, 89, 111, 113, 114, 116, 119)
            or arg,
            "İşlem parametresi gerekli.",
        )
        for f in (p, q):
            if not f:
                continue
            require(
                not f.is_relative_to(base), "Belgeyi önce çalışma klasörünüzde açın."
            )
            require(not offline(f) or op == 65, "Önce bulut dosyasını yerelleştirin.")
            if f.is_file() and op >= 71:
                require(
                    f.stat().st_size <= (2_000_000_000 if op >= 117 else 100_000_000),
                    "Dosya çok büyük.",
                )
                if op <= 74 or op in (79, 80):
                    require(f.suffix.lower() == ".docx")
                if 111 <= op <= 113:
                    require(f.suffix.lower() == ".pptx")
                if f.suffix.lower() in (".docx", ".xlsx", ".pptx"):
                    archive(f, True)
        tmp = base / "Geçici"
        dest = base / "Çıktı"
        for folder in [tmp, dest]:
            folder.mkdir(exist_ok=True)
            local(folder)
        out = tmp / uuid.uuid4().hex
        out.mkdir()
        marker = out / ".talon"
        marker.write_text(out.name, encoding="ascii")
        if op <= 69:
            rows = files(op, p, q, arg, out, base)
        elif op <= 74 or op in (79, 80):
            rows = word(op, p, q, arg, out)
        elif op <= 78:
            goal = req.get("pages")
            if goal is not None:
                require(op in (75, 76) and type(goal) is int and 1 <= goal <= 5000)
            rows = pdf(op, p, q, arg, out)
            if op in (75, 76):
                from pypdf import PdfReader

                filename = "belge.pdf" if op == 75 else "aranabilir.pdf"
                with (out / filename).open("rb") as stream:
                    count = len(PdfReader(stream, strict=True).pages)
                require(count > 0, "Çıktı boş.")
                if goal is not None:
                    require(
                        count == goal,
                        f"Beklenen {goal}, oluşan {count} sayfa. Çıktı yayımlanmadı.",
                    )
                    rows.insert(0, f"Hedef sağlandı · {count} sayfa")

        elif op <= 90:
            rows = excel(op, p, q, arg, out)
        elif op <= 113:
            rows = slides(op, p, arg, out)
        else:
            rows = media(op, p, arg, out, Path(voice))
        marker.unlink()
        result = {}
        if op == 117 and rows:
            result["timeline"] = {
                "filename": p.name,
                "size": p.stat().st_size,
                "seconds": float(rows[0].split(" · ")[1].split()[0]),
            }
        if any(out.iterdir()):
            target = dest / out.name
            out.rename(target)
            result["folder"] = str(target)
        else:
            out.rmdir()
        result["rows"] = [str(row)[:800] for row in rows[:120]] or [
            "Eşleşme bulunamadı."
        ]
        if len(rows) > 120:
            result["rows"].append(f"İlk 120 sonuç gösterildi. Toplam {len(rows)}.")
        return result
    except Notice as e:
        return {"error": str(e)}
    except Exception:
        if testing:
            raise
        return {
            "error": "Yerel dosya okunamadı. Biçim, yol, kilit ve işlem seçeneklerini denetleyin."
        }
    finally:
        if "out" in locals() and "marker" in locals() and marker.is_file():
            try:
                with (out / ".inventory").open("x", encoding="utf8") as stream:
                    json.dump(
                        {
                            f.name: f.stat().st_size
                            for f in out.iterdir()
                            if f.name not in {".inventory", ".talon"}
                        },
                        stream,
                    )
            except OSError:
                pass
