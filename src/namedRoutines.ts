import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import {
  named,
  compile,
  describe,
  normalizeName,
  findOne,
  loopGuard,
  requiresHuman,
  type Named,
  type Instruction,
} from "./routineCompiler";
import { desk, type DeskRow } from "./desktopVoice";
import { tools } from "./flowState";
import { activity } from "./workload";
import { guardAction } from "./outcomes";
import { operationMode } from "./operation";
const entry = z.object({
  id: z.number().int().positive(),
  version: z.number().int().positive(),
  data: named,
});
export type Entry = z.infer<typeof entry>;
export async function library(
  action: "list" | "save" | "delete" = "list",
  item?: Entry,
  data?: Named,
) {
  if (data) compile(data);
  return z.array(entry).parse(
    await invoke("routine_library", {
      action,
      id: item?.id ?? 0,
      version: item?.version ?? 0,
      data: data ?? null,
    }),
  );
}
let active: AbortController | undefined;
export function stopRoutine() {
  active?.abort();
}
window.addEventListener("talon-lock", stopRoutine);
export async function replay(raw: Named, preview = false) {
  const task = compile(raw);
  const summary = describe(raw);
  if (preview) return summary;
  if (active) throw "Önce etkin rutini durdur.";
  const controller = new AbortController();
  active = controller;
  const job = activity("Rutin", "Adımlar inceleniyor", () =>
    controller.abort(),
  );
  function check() {
    if (controller.signal.aborted)
      throw "Rutin durdu. Son adımın sonucunu kontrol et.";
  }
  try {
    const mode = await operationMode();
    check();
    if (mode === "preview" || mode === "guide") return summary;
    if (!confirm("Rutin · " + raw.name + "\n" + summary + "\nBaşlatılsın mı?"))
      return "İptal edildi.";
    const values = new Map<string, string>();
    for (const key of task.fields) {
      const input = prompt(
        key + " · Yalnız bu çalıştırmada kullanılır. Hassas bilgi girme.",
      );
      if (input === null) return "İptal edildi.";
      values.set(key, input);
    }
    const { title, app, instructions } = task.bind(values);
    const assertMode = async () => {
      check();
      if ((await operationMode()) !== mode) throw "Çalışma kipi değişti.";
      check();
    };
    let answer = false;
    let completed = 0;
    for (const { tool, when } of task.plan.flow?.steps ?? []) {
      await assertMode();
      if ((when === "yes" && !answer) || (when === "no" && answer)) continue;
      job.update(tools[tool]);
      if (tool === "question") {
        const reply = prompt("Devam edilsin mi? Evet veya hayır yaz.")
          ?.trim()
          .toLocaleLowerCase("tr-TR");
        if (reply !== "evet" && reply !== "hayır") return "Rutin durdu.";
        answer = reply === "evet";
      } else {
        if (mode === "background")
          throw "Arka planda başlatma ve gezinme kapalı.";
        const prefs = await invoke<{
          disabledTools: string[];
          allowedSite: string;
        }>("preferences");
        if (prefs.disabledTools.includes(tool)) throw "Araç kapalı.";
        if (
          !confirm(
            tools[tool] +
              (tool === "site" ? " · " + prefs.allowedSite : "") +
              " onaylansın mı?",
          )
        )
          return "Rutin durdu.";
        const { perform } = await import("./demo");
        await assertMode();
        await guardAction(
          "Rutin adımı",
          [raw.name, String(completed), tool],
          async () => {
            check();
            await perform(tool);
            check();
            if (!confirm("Beklenen sonuç göründü mü?"))
              throw "Sonuç belirsiz. Otomasyon bölümünü kontrol et.";
          },
          () => false,
        );
      }
      completed++;
    }
    if (!instructions.length) return "Tamamlandı · " + completed + " adım";
    const guard = loopGuard();
    let locked = "";
    let scans: DeskRow[] = [];
    let handoffs = 0;
    function handoff() {
      check();
      job.update("Kullanıcı doğrulaması bekleniyor");
      if (
        ++handoffs > 4 ||
        !confirm(
          "Oturum veya doğrulama gerekiyor. Gizli bilgileri yalnız hedef uygulamaya gir. İşlem tamamlanınca aynı pencerede devam etmek için onayla.",
        )
      )
        throw "Doğrulama tamamlanmadı. Rutin durdu.";
      check();
    }
    const windows = async (): Promise<DeskRow[]> => {
      check();
      const all = await desk("windows");
      check();
      if (
        locked &&
        all.rows.some(
          (r) =>
            r.id !== locked &&
            (r.owners?.includes(locked) ||
              r.id.split("|").slice(0, 2).join("|") ===
                locked.split("|").slice(0, 2).join("|")) &&
            requiresHuman(r.name),
        )
      ) {
        handoff();
        await assertMode();
        return windows();
      }
      return all.rows.filter(
        (r) =>
          normalizeName(r.name) === normalizeName(title) &&
          (!app || normalizeName(r.details) === normalizeName(app)),
      );
    };
    const initial = await windows();
    if (initial.length !== 1)
      throw "Pencere yok veya başlığı birden fazla pencerede kullanılıyor.";
    locked = initial[0].id;
    async function resolve(
      step: Instruction,
      wait = false,
      before?: Instruction,
    ): Promise<DeskRow> {
      let until = Date.now() + 12000;
      do {
        await assertMode();
        const current = await windows();
        if (current.length !== 1 || current[0].id !== locked)
          throw "Pencere değişti. İşlem durdu.";
        if (
          current[0].owners?.length &&
          requiresHuman(current[0].owners.join(" "))
        ) {
          handoff();
          continue;
        }
        const rows = await desk("controls", locked);
        check();
        if (requiresHuman(current[0].name, rows.rows)) {
          handoff();
          until = Date.now() + 12000;
          continue;
        }
        scans = rows.rows;
        if (before && findOne(rows.rows, before)?.enabled)
          throw "Sonuç denetimi zaten etkin. Çift işlem riskinden dolayı adım durdu.";
        const row = findOne(rows.rows, step);
        if (row && (step.op === "göster" || row.enabled)) return row;
        if (!wait) break;
        await new Promise((resolve) => setTimeout(resolve, 280));
      } while (Date.now() < until);
      throw "Etkin hedef bulunamadı · " + step.name;
    }
    for (const [index, step] of instructions.entries()) {
      job.update(index + 1 + "/" + instructions.length + " · " + step.op);
      const row = await resolve(step, step.op === "bekle");
      guard(step, scans, index);
      if (step.op === "göster") {
        const result = await desk("locate", locked, row.id);
        if (result.note !== "Hedef gösterildi.") throw result.note;
      }
      if (step.op === "yaz" || step.op === "etkinleştir") {
        const write = step.op === "yaz";
        if (mode === "background" && !write && row.role !== "Button")
          throw "Arka planda yalnız adlandırılmış düğmeler etkinleştirilebilir.";
        if (
          !confirm(
            [
              mode === "background" ? "Arka plan · " + title : title,
              step.op + " · " + row.name,
              row.details,
              write
                ? "Yazılacak metin · " + step.value
                : "Beklenen alan · " + instructions[index + 1].name,
              "Uygulansın mı?",
            ].join("\n"),
          )
        )
          return "Rutin durdu.";
        const approvedHandoffs = handoffs;
        const fresh = await resolve(
          step,
          false,
          write ? undefined : instructions[index + 1],
        );
        if (
          handoffs !== approvedHandoffs ||
          fresh.id !== row.id ||
          fresh.name !== row.name ||
          fresh.role !== row.role ||
          fresh.x !== row.x ||
          fresh.y !== row.y ||
          fresh.height !== row.height ||
          fresh.details !== row.details
        )
          throw "Onaylanan denetim değişti.";
        await guardAction(
          write ? "Boş alana yaz ve doğrula" : "Etkinleştir",
          [locked, row.id],
          async () => {
            await assertMode();
            const outcome = await desk(
              write ? "write" : "invoke",
              locked,
              write ? JSON.stringify({ id: row.id, text: step.value }) : row.id,
            ).catch(async (error: unknown) => {
              check();
              if (write) throw error;
              job.update("Yanıt kesildi. Sonuç yeniden denetleniyor.");
              const expected = instructions[index + 1];
              const found = await resolve(expected, expected.op === "bekle");
              check();
              if (
                !confirm(
                  "İşlem yanıtı alınamadı. Aynı pencerede beklenen denetim bulundu · " +
                    found.name +
                    "\nSonucu kontrol ettin mi? İşlemi tekrarlamadan devam et.",
                )
              )
                throw "Sonuç belirsiz. İşlem tekrarlanmadı.";
              return null;
            });
            await assertMode();
            if (!outcome) return;
            if (!write && /belirsiz/iu.test(outcome.note)) {
              job.update("Sonuç denetimi tekrar aranıyor.");
              const expected = instructions[index + 1];
              const found = await resolve(expected, expected.op === "bekle");
              await assertMode();
              if (
                !confirm(
                  "Uygulama kesin sonuç bildirmedi. Beklenen denetim bulundu · " +
                    found.name +
                    "\nTekrarlamadan devam edilsin mi?",
                )
              )
                throw "Sonuç belirsiz. İşlem tekrarlanmadı.";
              return;
            }
            if (write) {
              if (outcome.note !== "Metin yazıldı ve doğrulandı.")
                throw outcome.note;
            } else {
              if (
                !/^(Öğe seçimi istendi|Durum değişikliği istendi|Menünün açılması istendi|Tek etkinleştirme isteği gönderildi|Metin alanı seçildi|Odak isteği gönderildi)/.test(
                  outcome.note,
                )
              )
                throw outcome.note;
              await resolve(
                instructions[index + 1],
                instructions[index + 1].op === "bekle",
              );
            }
          },
          () => false,
        );
      }
      completed++;
    }
    check();
    return "Doğrulandı · " + completed + " adım";
  } finally {
    active = undefined;
    job.done();
  }
}
export async function byName(command: string) {
  if (command === "rutini durdur") {
    stopRoutine();
    return "Durdurma istendi.";
  }
  const list = await library();
  if (command === "rutinleri listele")
    return list.map((v) => v.data.name).join(" · ") || "Kayıtlı rutin yok.";
  const wanted = normalizeName(
    command.replace(/^rutin (çalıştır|önizle) /u, ""),
  );
  const matches = list.filter((r) => normalizeName(r.data.name) === wanted);
  if (matches.length !== 1) return "Rutin adı tek bir kayıtla eşleşmedi.";
  return replay(matches[0].data, command.startsWith("rutin önizle "));
}
