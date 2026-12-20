import { activity } from "./workload";
import { perform } from "./demo";
import { invoke } from "@tauri-apps/api/core";
import { next, create, snapshot, tools, type Routine } from "./flowState";
import type { Preferences } from "./preferences";

export async function runTriggered(prefs: Preferences, cause = "") {
  const raw = await invoke("workflow_load");
  let expected = raw;
  if (!raw) throw "Koşul sağlandı. Önce bir akış kaydet.";
  let state = snapshot.parse(raw);
  if (state.verify)
    throw "Önceki adımın sonucu belirsiz. Akış ekranında sonucu kontrol et.";
  if (state.index === state.plan.steps.length) state = create(state.plan);
  if (
    !confirm(
      "Koşul sağlandı · " +
        cause +
        "\n" +
        state.plan.name +
        "\n" +
        state.plan.steps
          .slice(state.index)
          .map(
            (s, i) =>
              state.index +
              i +
              1 +
              ". " +
              tools[s.tool] +
              { always: "", yes: " (evetse)", no: " (hayırsa)" }[s.when],
          )
          .join("\n") +
        "\nAkış başlatılsın mı? Her işlem ayrıca sorulacak.",
    )
  )
    return;
  let live = true;
  const cancel = () => {
    live = false;
  };
  window.addEventListener("talon-lock", cancel);
  const task = activity("İş akışı", "Onay bekleniyor", cancel);
  const save = async (data: Routine) => {
    if (!live) throw "Oturum durdu.";
    await invoke("workflow_save", { data, expected });
    expected = data;
    state = data;
  };
  try {
    while (live && state.index < state.plan.steps.length) {
      const step = state.plan.steps[state.index];
      task.update(
        state.index +
          1 +
          "/" +
          state.plan.steps.length +
          " · " +
          tools[step.tool],
      );
      if (step.tool === "question") {
        const answer = prompt(
          state.plan.name +
            " · " +
            tools.question +
            " Evet veya hayır yaz. İptal akışı bekletir.",
        )
          ?.trim()
          .toLocaleLowerCase("tr-TR");
        if (answer !== "evet" && answer !== "hayır") return;
        await save(next(state, answer === "evet"));
        continue;
      }
      if (prefs.disabledTools.includes(step.tool))
        throw "Araç izni kapalı · " + tools[step.tool];
      if (
        !confirm(
          tools[step.tool] +
            (step.tool === "site" ? " · " + prefs.allowedSite : "") +
            " işlemi onaylansın mı? İptal akışı bekletir.",
        )
      )
        return;
      await save({ ...state, verify: true });
      if (!live) return;
      let timeoutId: number | undefined;
      try {
        await Promise.race([
          perform(step.tool),
          new Promise<never>((_, reject) => {
            timeoutId = window.setTimeout(
              () =>
                reject(
                  "Adım zaman aşımına uğradı. Yeniden başlatmadan önce sonucu doğrula.",
                ),
              15000,
            );
          }),
        ]);
      } finally {
        window.clearTimeout(timeoutId);
      }
      if (
        !live ||
        !confirm(
          "Beklenen sonuç göründü mü? Oturum açma veya doğrulama gerekiyorsa tamamladıktan sonra onayla.",
        )
      )
        return;
      await save(next(state));
    }
  } finally {
    task.done();
    window.removeEventListener("talon-lock", cancel);
  }
}
