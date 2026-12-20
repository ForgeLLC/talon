import { join, basename, dirname, extname, normalize } from "node:path";
import {
  open,
  readFile,
  writeFile,
  rename,
  realpath,
  rm,
  lstat,
} from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { history } from "./assist";
export async function atomic(file, bytes) {
  const tmp = file + "." + randomUUID();
  try {
    await writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}
const stamp = (s) => [s.dev, s.ino, s.size, s.ctimeMs].join("/");
async function identity(path) {
  if (
    !path ||
    /[\p{Cc}\p{Cf}]/u.test(path) ||
    !/^\.(txt|csv|md|pdf|docx|xlsx|pptx|png|jpg|jpeg)$/i.test(extname(path)) ||
    normalize(await realpath(path)) !== normalize(path)
  )
    throw Error("file");
  const s = await lstat(path);
  if (!s.isFile() || s.size > 16777216) throw Error("file");
  return stamp(s);
}
export async function references(
  req,
  { home, safeStorage, pick, choose, signal, confirm },
) {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" &&
      !["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(
        safeStorage.getSelectedStorageBackend(),
      ))
  )
    throw Error("vault");
  const file = join(home, "references.enc");
  let rows = [];
  try {
    rows = history.parse(
      JSON.parse(safeStorage.decryptString(await readFile(file))),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (req.action === "remember") {
    const path = await pick(),
      key = await identity(path);
    await confirm(
      choose(
        "Belge konumunu şifreli kaydet?",
        "Encrypt and remember this document location?",
      ) +
        "\n" +
        path,
    );
    rows = [
      { id: randomUUID(), path, at: Date.now(), identity: key },
      ...rows.filter((r) => r.path !== path),
    ].slice(0, 30);
  } else if (req.action === "reset") {
    await confirm(
      choose("Tüm kayıtlı konumları unut?", "Forget all saved locations?"),
    );
    rows = [];
  } else if (req.action === "copyNear") {
    const reference = rows.find((r) => r.id === req.id);
    if (!reference || (await identity(reference.path)) !== reference.identity)
      throw Error("stale");
    const path = await pick(),
      key = await identity(path),
      dest = join(dirname(reference.path), basename(path));
    await confirm(
      choose("Belgenin yanına kopyala?", "Copy beside the selected document?") +
        "\n" +
        path +
        "\n→ " +
        dest,
    );
    signal.throwIfAborted();
    if (
      (await identity(reference.path)) !== reference.identity ||
      (await identity(path)) !== key
    )
      throw Error("stale");
    const input = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (stamp(await input.stat()) !== key) throw Error("stale");
      const size = (await input.stat()).size;
      if (size > 16777216) throw Error("file");
      const data = Buffer.alloc(size);
      if (
        (await input.read(data, 0, data.length, 0)).bytesRead !== data.length ||
        stamp(await input.stat()) !== key
      )
        throw Error("stale");
      signal.throwIfAborted();
      await writeFile(dest, data, { mode: 0o600, flag: "wx" });
    } finally {
      await input.close();
    }
  } else if (req.action !== "references") throw Error("invalid");
  signal.throwIfAborted();
  if (["remember", "reset"].includes(req.action))
    await atomic(
      file,
      safeStorage.encryptString(JSON.stringify(history.parse(rows))),
    );
  return JSON.stringify(rows);
}
