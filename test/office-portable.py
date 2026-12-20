"""Offline document and media checks for Python 3.12+ on Linux and macOS."""
import runpy
import tempfile
import wave
from pathlib import Path

from docx import Document
from openpyxl import load_workbook
from PIL import Image
from pptx import Presentation
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter

serve = runpy.run_path(str(Path(__file__).resolve().parents[1] / "runtime" / "office.py"))["serve"]

with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp).resolve()
    root = home / "Talon"
    root.mkdir()

    def call(op, path, **params):
        return serve({"op": op, "path": str(path), **params}, root, root, testing=True)

    def output(op, path, **params):
        result = call(op, path, **params)
        assert "error" not in result, result
        folder = Path(result["folder"])
        assert folder.parent == root / "Çıktı" and folder.is_dir()
        return folder

    csv = home / "Tutar.csv"
    csv.write_text("Şehir,Tutar\nİzmir,32\nAnkara,47\n", encoding="utf8")
    sheet = load_workbook(output(82, csv, arg="B") / "veri.xlsx")
    assert sheet.active["A2"].value == "İzmir"
    assert sheet.active["B3"].value == 47
    sheet.close()

    original, revised = home / "before.docx", home / "after.docx"
    for path, title in ((original, "İlk"), (revised, "Güncel")):
        word = Document()
        word.add_paragraph(title)
        word.save(path)
    diff = call(73, original, other=str(revised))
    assert "-İlk" in diff["rows"] and "+Güncel" in diff["rows"]

    import shutil
    if shutil.which("libreoffice"):
        index = Document()
        index.add_heading("One", 1)
        index.add_page_break()
        index.add_heading("Two", 2)
        index.save(original)
        folder = output(74, original, arg="LibreOffice")
        assert len(PdfReader(folder / "belge.pdf").pages) == 2
        assert "Two   ·   2" in Document(folder / "belge.docx").paragraphs[0].text
    slides = home / "slides.pptx"
    Presentation().save(slides)
    deck = Presentation(output(111, slides, arg="İlk\nSon") / "sunum.pptx")
    assert [s.shapes.title.text for s in deck.slides] == ["İlk", "Son"]

    pdf = home / "sample.pdf"
    writer = PdfWriter()
    for width in [100, 200]:
        writer.add_blank_page(width=width, height=300)
    writer.write(pdf)
    reader = PdfReader(output(75, pdf, arg="2,1", pages=2) / "belge.pdf")
    assert [p.mediabox.width for p in reader.pages] == [200, 100]
    before = set((root / "Çıktı").iterdir())
    assert "error" in call(75, pdf, pages=3)
    assert before == set((root / "Çıktı").iterdir())

    table = home / "table.pdf"
    drawing = canvas.Canvas(str(table), pagesize=(300, 300))
    drawing.grid([25, 125, 225], [25, 75, 125])
    drawing.drawString(40, 95, "City")
    drawing.drawString(140, 95, "Amount")
    drawing.drawString(40, 45, "Ankara")
    drawing.drawString(140, 45, "17")
    drawing.save()
    assert next(serve.__globals__["grid_tables"](table))[1][0] == "Ankara"
    converted = load_workbook(output(77, table) / "tablo.xlsx")
    assert converted.active["A2"].value == "Ankara"
    converted.close()

    image = home / "sample.png"
    Image.new("RGB", (20, 10), "blue").save(image)
    with Image.open(output(116, image, arg="8.png") / "8.png") as resized:
        assert resized.size == (8, 4)

    sound = home / "silence.wav"
    with wave.open(str(sound), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", ""))
        stream.writeframes(bytes(32000))
    result = call(117, sound)
    assert result["timeline"]["seconds"] == 0, result

    if not home.drive:
        link = home / "linked.csv"
        link.symlink_to(csv)
        assert "error" in call(82, link, arg="B")

    print("Portable CSV, Word, PowerPoint, PDF, PNG, FFmpeg and path checks passed.")
