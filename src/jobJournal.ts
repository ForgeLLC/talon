import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";

const record = z
  .strictObject({
    id: z.uuid(),
    text: z.string().min(1).max(2000),
    at: z.number().int().nonnegative(),
    status: z.enum([
      "active",
      "queued",
      "draft",
      "paused",
      "done",
      "cancelled",
      "preview",
      "review",
    ]),
    stage: z.string().max(140),
    steps: z.array(z.string().min(1).max(2000)).max(8),
    completed: z.number().int().min(0).max(8),
    inFlight: z.boolean(),
  })
  .refine(
    (r) =>
      r.completed <= r.steps.length &&
      (!r.inFlight || r.completed < r.steps.length),
  );
export type DockJob = z.infer<typeof record>;
interface Settings {
  space: string;
  days: number;
  temporary: boolean;
}
interface Snapshot {
  rows: DockJob[];
  error: string;
}
type Persist = (
  op: "list" | "put" | "remove",
  id: string,
  payload: string,
) => Promise<string[]>;
let pending = Promise.resolve();
function serial(run: () => Promise<string[]>) {
  const next = pending.then(run);
  pending = next.then(
    () => {},
    () => {},
  );
  return next;
}
export function remainder(job: DockJob, skipUncertain = false) {
  if (!job.steps.length) return job.text;
  const rest = job.steps.slice(
    job.completed + Number(skipUncertain && job.inFlight),
  );
  return rest.length ? "bana göstererek yap " + rest.join(", sonra ") : "";
}
const stopped = "Kesinti oldu. Son işlemin sonucunu denetle.";
export function createJournal(save?: Persist) {
  let state: Snapshot = { rows: [], error: "" };
  const listeners = new Set<() => void>();
  const update = (rows: DockJob[], error = state.error) => {
    state = { rows, error };
    listeners.forEach((notify) => notify());
  };
  const fail = () =>
    update(
      state.rows,
      "Günlük diske kaydedilemedi. Yeniden başlatmadan önce son adımı kontrol et.",
    );
  const write = (row: DockJob) => {
    if (!save) return Promise.resolve(true);
    return serial(() => save("put", row.id, JSON.stringify(row))).then(
      () => true,
      () => {
        fail();
        return false;
      },
    );
  };
  let loaded = false,
    loading = false;
  async function load() {
    if (loaded || !save) return;
    loaded = true;
    loading = true;
    try {
      const rows = (await serial(() => save("list", "", ""))).map((raw) =>
        record.parse(JSON.parse(raw)),
      );
      const ids = new Set(state.rows.map((j) => j.id));
      const recovered = rows
        .filter((j) => !ids.has(j.id))
        .map((j) =>
          j.status === "active"
            ? { ...j, status: "paused" as const, stage: stopped }
            : j,
        );
      update([...state.rows, ...recovered].sort((a, b) => b.at - a.at));
    } catch {
      update(state.rows, "Önceki görevler okunamadı.");
    } finally {
      loading = false;
    }
  }
  function remove(id: string) {
    const found = state.rows.find((j) => j.id === id);
    if (!found || found.status === "active") return;
    update(state.rows.filter((j) => j.id !== id));
    if (save)
      void serial(() => save("remove", id, "")).catch(() => {
        update([...state.rows, found], "Kayıt silinemedi.");
      });
  }
  function active() {
    return state.rows.find((j) => j.status === "active");
  }
  function change(id: string, patch: Partial<DockJob>) {
    const row = active();
    if (!row || row.id !== id) return Promise.resolve(false);
    const changed = record.parse({ ...row, ...patch, at: Date.now() });
    update(state.rows.map((j) => (j.id === id ? changed : j)));
    return write(changed);
  }
  function insert(input: string, status: "active" | "queued") {
    if (loading) {
      update(
        state.rows,
        "Önceki görevler yükleniyor. Ardından komutu yeniden dene.",
      );
      return;
    }
    const text = input.trim();
    if (!text || text.length > 2000) {
      update(state.rows, "Komut 1 ile 2000 karakter arasında olmalı.");
      return;
    }
    if (
      status === "queued" &&
      state.rows.some(
        (j) =>
          (j.status === "queued" || j.status === "active") && j.text === text,
      )
    ) {
      update(state.rows, "Aynı görev zaten sırada veya çalışıyor.");
      return;
    }
    const prior = state.rows.find(
      (j) => (j.status === "queued" || j.status === "draft") && j.text === text,
    );
    if (!prior && state.rows.length >= 40) {
      const oldest = state.rows.findLast((j) =>
        ["done", "preview", "review"].includes(j.status),
      );
      if (!oldest) {
        update(state.rows, "Günlük dolu. Bir kaydı kaldır.");
        return;
      }
      remove(oldest.id);
    }
    const row: DockJob = {
      id: prior?.id ?? crypto.randomUUID(),
      at: Date.now(),
      text,
      status,
      stage: status === "active" ? "İşleniyor" : "Başlatma onayı bekliyor",
      steps: [],
      completed: 0,
      inFlight: false,
    };
    update(
      [row, ...state.rows.filter((j) => j.id !== row.id)],
      state.error.includes("kaydedilemedi") ? state.error : "",
    );
    void write(row);
    return row.id;
  }
  function start(text: string) {
    if (active()) {
      insert(text, "queued");
      return;
    }
    const key = (s: string) =>
      s
        .trim()
        .normalize("NFC")
        .toLocaleLowerCase("tr-TR")
        .replace(/\s+/gu, " ");
    if (
      state.rows.some(
        (row) =>
          ["paused", "cancelled"].includes(row.status) &&
          (row.inFlight || row.completed > 0) &&
          key(row.text) === key(text),
      )
    ) {
      update(
        state.rows,
        "Bu işlem kesildi. Önce kaydı incele ve yalnızca kalan adımları taslağa al.",
      );
      return;
    }
    const id = insert(text, "active");
    if (!id) return;
    return {
      step: (stage: string) => change(id, { stage: stage.slice(0, 140) }),
      checkpoint: async (
        steps: string[],
        completed: number,
        inFlight: boolean,
      ) => {
        if (
          !(await change(id, {
            steps,
            completed,
            inFlight,
            stage: inFlight ? "Sonuç bekleniyor" : "Adım uygulandı",
          }))
        )
          throw "Görev durduruldu veya ilerleme kaydedilemedi. Son adımı denetle.";
      },
      pause: (reason = stopped) =>
        change(id, { status: "paused", stage: reason.slice(0, 140) }),
      done: (result = "") => {
        const row = active();
        if (!row || row.id !== id) return;
        if (/^Önizleme/u.test(result))
          return change(id, { status: "preview", stage: "İşlem uygulanmadı." });
        if (
          row.completed < row.steps.length ||
          result.endsWith("Diğer sorular için model bağla.") ||
          /^(İptal|Durduruldu|Olumsuz|Tekrarlanan|Önceki işlem|Bağlantı seçimi|İndir ve incele|Ekranı okumak için)/u.test(
            result,
          )
        )
          return change(id, { status: "paused", stage: "İşlem tamamlanmadı." });
        return change(id, { status: "done", stage: "Komut yanıtlandı." });
      },
    };
  }
  return {
    hasActive: () => Boolean(active()),
    snapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    load,
    start,
    remove,
    queue: (text: string) => insert(text, "queued"),
    pause: () =>
      change(active()?.id ?? "", { status: "paused", stage: stopped }),
    cancel: () =>
      change(active()?.id ?? "", {
        status: "cancelled",
        stage: "Uygulanan adımlar geri alınmadı.",
      }),
    review: (row: DockJob) => {
      if (
        !["queued", "paused", "cancelled"].includes(row.status) ||
        !state.rows.includes(row)
      )
        return;
      const updated: DockJob = {
        ...row,
        status: row.status === "queued" ? "draft" : "review",
        stage: "Taslağa aktarıldı. Sonucu ayrıca doğrula.",
      };
      update(state.rows.map((j) => (j.id === row.id ? updated : j)));
      void write(updated);
    },
  };
}
export function useJobJournal({ space, days, temporary }: Settings) {
  const persistent = !temporary && days > 0;
  const journal = useMemo(
    () =>
      createJournal(
        persistent
          ? (op, id, payload) =>
              invoke<string[]>("job_journal", { op, id, payload, space })
          : undefined,
      ),
    [space, persistent, days],
  );
  const state = useSyncExternalStore(journal.subscribe, journal.snapshot);
  useEffect(() => {
    void journal.load();
    return () => {
      void journal.pause();
    };
  }, [journal]);
  return {
    ...journal,
    ...state,
    persistent,
    active: state.rows.find((j) => j.status === "active"),
    queued: state.rows.filter((j) => j.status === "queued").length,
  };
}
