import { ui } from "./locale";
import { useSyncExternalStore } from "react";
import { brainStats, subscribeBrain } from "./brainModel";
import type { Entry } from "./profile";

export function BrainMetrics({ profiles }: { profiles: Entry[] }) {
  const rows = useSyncExternalStore(subscribeBrain, brainStats);
  const groups = profiles.flatMap((p) =>
    ["Metin", "Görüntü"].flatMap((kind) => {
      const samples = rows.filter(
        (r) =>
          r.kind === kind &&
          r.id === p.id &&
          r.model === p.model &&
          r.origin === new URL(p.url).origin,
      );
      if (!samples.length) return [];
      const times = samples
        .filter((r) => r.ok)
        .map((r) => r.ms)
        .sort((a, b) => a - b);
      const quantile = (q: number) =>
        times.length ? times[Math.ceil(times.length * q) - 1] + " ms" : "—";
      return [
        <tr key={p.id + kind}>
          <th scope="row">
            {p.name} · {p.model}
          </th>
          <td>{kind}</td>
          <td>
            {times.length}/{samples.length}
          </td>
          <td>{quantile(0.5)}</td>
          <td>{times.length >= 20 ? quantile(0.95) : "—"}</td>
        </tr>,
      ];
    }),
  );
  return (
    <details>
      <summary>{ui("Karar süreleri")}</summary>
      <p>
        {ui(
          "Son 100 istekte tamamlanan model yanıtları ve bekleme süreleri. P95 için en az 20 yanıt gerekir. Görevin doğruluğu bu sayılara dahil değildir.",
        )}{" "}
      </p>
      {groups.length ? (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>{ui("Model")}</th>
                <th>{ui("Girdi")}</th>
                <th>{ui("Yanıt")}</th>
                <th>{ui("Ortanca")}</th>
                <th>{ui("P95")}</th>
              </tr>
            </thead>
            <tbody>{groups}</tbody>
          </table>
        </div>
      ) : (
        <p>{ui("Bu oturumda ölçüm yok.")}</p>
      )}
    </details>
  );
}
