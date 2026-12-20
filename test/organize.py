import runpy
import tempfile
from pathlib import Path

api = runpy.run_path(str(Path(__file__).resolve().parents[1] / "portable/desktop/organize.py"))
plan, move = api["plan"], api["move"]
with tempfile.TemporaryDirectory() as temp:
    folder = Path(temp).resolve()
    src = folder / "sub"
    src.mkdir()
    file = src / "özel.txt"
    file.write_text("1")
    (folder / "link").symlink_to(src)
    result = plan(folder, False)
    row, = result["items"]
    assert result["skipped"] == 1
    assert row["target"] == "Documents/özel.txt"
    def deny():
        try:
            move(folder, False, row, result["root"])
        except (ValueError, OSError):
            return
        raise AssertionError()
    file.write_text("changed")
    deny()
    row, = plan(folder, False)["items"]
    target = folder / row["target"]
    target.parent.mkdir()
    target.write_text("keep")
    deny()
    assert target.read_text() == "keep"
    target.unlink()
    assert move(folder, False, row, result["root"])["moved"]
    assert target.read_text() == "changed" and not file.exists()
    deny()
    assert plan(folder, False)["items"] == []
print("Nested move, symlink skip, stale source, conflict and replay passed")
