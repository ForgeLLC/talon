import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
let selected = "";
let epoch = 0;
export function chooseSource(path: string) {
  epoch++;
  selected = path;
}
window.addEventListener("talon-lock", () => chooseSource(""));
export async function anchor(action: string, path = selected) {
  if (action === "clear") {
    if (
      !confirm("Bu çalışma alanındaki tüm dosya referansları temizlensin mi?")
    )
      return "Vazgeçildi.";
    chooseSource("");
    return invoke<string>("anchor", { action, path: "", expected: "" });
  }
  if (!path) throw "Önce Bilgisayar bölümünden kaynak dosyayı seç.";
  if (
    action === "save" &&
    !confirm(
      "Bu dosyanın yolu çalışma alanında şifreli saklansın mı? Son 12 referans tutulur.",
    )
  )
    return "Vazgeçildi.";
  const token = epoch;
  let expected = "";
  if (action !== "save") {
    const list = z
      .array(
        z.tuple([
          z.number().int().positive(),
          z.string().max(512),
          z.string().max(30),
        ]),
      )
      .max(12)
      .parse(
        JSON.parse(
          await invoke<string>("anchor", {
            action: action === "yesterday" ? "dates" : "list",
            path: "",
            expected: "",
          }),
        ),
      );
    if (token !== epoch) throw "Oturum veya kaynak değişti.";
    if (!list.length) throw "Bu seçim için kayıtlı referans yok.";
    const index =
      list.length === 1
        ? "1"
        : prompt(
            "Hedef referansın numarasını yaz.\n" +
              list
                .map(([, file, date], i) => i + 1 + ". " + date + " · " + file)
                .join("\n"),
          );
    if (index === null) return "Vazgeçildi.";
    if (!/^([1-9]|1[0-2])$/u.test(index) || !list[Number(index) - 1])
      throw "Geçerli bir numara seç.";
    expected = String(list[Number(index) - 1][0]);
  }
  const plan = await invoke<string>("anchor", { action, path, expected });
  if (token !== epoch) throw "Oturum veya kaynak değişti.";
  if (action === "save") return plan;
  if (
    !confirm(
      "Kaynak · " +
        path +
        "\nReferans ve hedef\n" +
        plan +
        "\nAslı korunarak kopyalansın mı?",
    )
  )
    return "Kopyalanmadı.";
  const target = await invoke<string>("anchor", {
    action: "copy",
    path,
    expected: plan,
  });
  return "Kopyalandı · " + target;
}
