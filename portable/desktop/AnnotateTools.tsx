import { useState } from "react";
import { PenLine, MoveUpRight, Type } from "lucide-react";
import type { Request } from "./shared";
interface Props {
  display?: number;
  tr: boolean;
  disabled: boolean;
  run: (request: Request) => Promise<void>;
}
export function AnnotateTools({ display, tr, disabled, run }: Props) {
  const [grid, setGrid] = useState("");
  const [label, setLabel] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  const start = (mode: "pen" | "arrow" | "label") =>
    void run({
      type: "annotate",
      mode,
      display,
      text: mode === "label" ? label : "",
    });
  return (
    <div>
      <small>
        {t(
          "Seçili ekranda geçici çizim · Çıkmak için Esc",
          "Temporary drawing on the selected display · Esc exits",
        )}
      </small>
      <nav>
        <button type="button" disabled={disabled} onClick={() => start("pen")}>
          <PenLine />
          {t("Kalem", "Pen")}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => start("arrow")}
        >
          <MoveUpRight />
          {t("Ok çiz", "Arrow")}
        </button>
        <input
          disabled={disabled}
          value={label}
          maxLength={100}
          placeholder={t("Etiket metni", "Label text")}
          aria-label={t("Etiket metni", "Label text")}
          onChange={(event) => setLabel(event.target.value)}
        />
        <button
          type="button"
          disabled={disabled || !label.trim()}
          onClick={() => start("label")}
        >
          <Type />
          {t("Yerleştir", "Place")}
        </button>
      </nav>
      <nav>
        <label>
          {t("Izgara · 1–9", "Grid · 1–9")}
          <input
            inputMode="numeric"
            maxLength={3}
            value={grid}
            onChange={(e) => setGrid(e.target.value.replace(/[^1-9]/g, ""))}
          />
        </label>
        <button
          disabled={disabled}
          onClick={() => void run({ type: "mark", display, text: "", grid })}
        >
          {t("Izgarayı göster", "Show grid")}
        </button>
      </nav>
      <small>
        {t(
          "Sesli örnek · ızgara 1 5. İlk hücrenin ortasına yaklaşır, tıklama yapmaz.",
          "Say grid 1 5 to narrow to the middle of the first cell. No click is sent.",
        )}
      </small>
    </div>
  );
}
