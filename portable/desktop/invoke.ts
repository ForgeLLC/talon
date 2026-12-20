import type { Request } from "./shared";
export async function copyLink(text: string) {
  await invoke("copy_text", { text });
}
import { z } from "zod";
export async function invoke(
  command: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const tr = document.documentElement.lang === "tr";
  const send = async (req: Request) => {
    const r = await window.talon.request(req);
    if (!r.ok) {
      if (r.error === "setup")
        throw tr
          ? "Önce belge araçlarını kur."
          : "Install the document tools first.";
      if (r.error === "model")
        throw tr ? "Önce Whisper Base kur." : "Install Whisper Base first.";
      throw tr
        ? "İşlem durduruldu veya izin verilmedi."
        : "Action stopped or not permitted.";
    }
    return r.value;
  };
  switch (command) {
    case "pause_download":
      return send({ type: "pauseDownload" });
    case "download":
      return send({ type: "download", options: args.options } as Request);
    case "copy_text":
      return send({
        type: "copy",
        mark: z.uuid().parse(await send({ type: "copyMark" })),
        text: z.string().parse(args.text),
      });

    case "office_cancel":
      return send({ type: "stop" });
    case "office_run": {
      const result = await send({
        type: "office",
        request: args.request,
      } as Request);
      return JSON.parse(z.string().parse(result));
    }
    case "open_mail_draft":
      return send({
        type: "mail",
        recipient: z.string().parse(args.recipient),
        body: z.string().parse(args.body),
      });
    default:
      throw Error("unsupported");
  }
}
