"""Bounded file plans with descriptor-relative, no-replace moves."""
import ctypes
import json
import os
import stat
import sys
import unicodedata
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
GROUPS = ("Belgeler", "Görseller", "Medya", "Arşivler", "Diğer")
EN = ("Documents", "Pictures", "Media", "Archives", "Other")
EXT = ("pdf doc docx xlsx pptx txt md csv", "png jpg jpeg gif webp heic",
       "mp4 avi webm mp3 wav m4a", "zip 7z rar tar gz")


def group(name, tr):
    suffix = Path(name).suffix[1:].lower()
    i = next((i for i, values in enumerate(EXT) if suffix in values.split()), 4)
    return (GROUPS if tr else EN)[i]


def valid(name):
    return not name.startswith(".") and all(not unicodedata.category(c).startswith("C") for c in name)


def identity(info):
    return [str(n) for n in (info.st_dev, info.st_ino, info.st_ctime_ns, info.st_size)]


def plan(root, tr):
    if not root.is_absolute() or root.parent == root or root.resolve(strict=True) != root:
        raise ValueError()
    items, stack, seen, skipped = [], [root], 0, 0
    device = root.stat().st_dev
    while stack:
        current = stack.pop()
        if current.resolve(strict=True) != current:
            raise ValueError()
        with os.scandir(current) as children:
            for entry in children:
                seen += 1
                if seen > 20000:
                    raise ValueError()
                source = Path(entry.path)
                info = entry.stat(follow_symlinks=False)
                if not valid(entry.name) or info.st_dev != device:
                    skipped += 1
                    continue
                if stat.S_ISDIR(info.st_mode):
                    stack.append(source)
                    continue
                if not stat.S_ISREG(info.st_mode):
                    skipped += 1
                    continue
                target = root / group(entry.name, tr) / entry.name
                if source == target:
                    continue
                blocked = target.parent.is_symlink() or os.path.lexists(target) or (
                    target.parent.exists() and not target.parent.is_dir())
                items.append(dict(source=str(source.relative_to(root)), target=str(target.relative_to(root)),
                                  stamp=identity(info), blocked=blocked))
                if len(items) > 500:
                    raise ValueError()
    keys = Counter(unicodedata.normalize("NFC", row["target"]).casefold() for row in items)
    for row in items:
        row["blocked"] |= keys[unicodedata.normalize("NFC", row["target"]).casefold()] > 1
    return dict(items=items, skipped=skipped, root=identity(root.stat())[:2])


def move(root, tr, row, expected):
    snapshot = plan(root, tr)
    if row["blocked"] or row not in snapshot["items"] or snapshot["root"] != expected:
        raise ValueError()
    with ExitStack() as stack:
        def directory(path, parent=None):
            fd = os.open(path, FLAGS, dir_fd=parent)
            stack.callback(os.close, fd)
            return fd
        base = directory("/")
        for name in root.parts[1:]:
            base = directory(name, base)
        if identity(os.fstat(base))[:2] != expected:
            raise ValueError()
        src = Path(row["source"])
        parent = base
        for name in src.parts[:-1]:
            parent = directory(name, parent)
        folder = group(src.name, tr)
        try:
            os.mkdir(folder, 0o700, dir_fd=base)
        except FileExistsError:
            pass
        dest = directory(folder, base)
        if identity(os.stat(src.name, dir_fd=parent, follow_symlinks=False)) != row["stamp"]:
            raise ValueError()
        libc = ctypes.CDLL(None, use_errno=True)
        mac = sys.platform == "darwin"
        rename = libc.renameatx_np if mac else libc.renameat2
        name = os.fsencode(src.name)
        if rename(parent, name, dest, name, 4 if mac else 1):
            raise OSError(ctypes.get_errno())
        if identity(os.stat(name, dir_fd=dest, follow_symlinks=False))[:2] != row["stamp"][:2]:
            raise ValueError()
        return {"moved": True}


if __name__ == "__main__":
    request = json.load(sys.stdin)
    path = Path(request["folder"])
    lang = request["tr"]
    result = move(path, lang, request["row"], request["root"]) if "row" in request else plan(path, lang)
    print(json.dumps(result, ensure_ascii=False))
