import { ui } from "./locale";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
const schema = z.object({
  manifest: z.string().min(1).max(4096),
  signature: z.string().trim().max(100).base64(),
  key: z.string().trim().max(500).startsWith("-----BEGIN PUBLIC KEY-----"),
  channel: z.enum(["model", "stable", "preview"]),
});
export function Downloads() {
  const [note, setNote] = useState("");
  const {
    register,
    setValue,
    getValues,
    watch,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { channel: "model" },
  });
  const selectedChannel = watch("channel");
  useEffect(
    () => () => {
      void invoke("pause_download").catch(() => {});
    },
    [],
  );
  return (
    <details>
      <summary>{ui("İmzalı model ve sürüm indir")}</summary>
      <p>
        {ui(
          "Yayıncının Ed25519 açık anahtarını bağımsız bir kaynaktan doğrula. İmza, belgenin aynen girilen UTF-8 metnine ait olmalı. Model dosyaları GGUF, SafeTensors veya BIN, sürümler ZIP olarak saklanır. Kurulum yapılmaz.",
        )}{" "}
      </p>
      <form
        onSubmit={handleSubmit(async (options) => {
          try {
            const f = z
              .object({
                url: z.url().max(2048),
                name: z.string().max(100),
                size: z.number().int().positive(),
              })
              .parse(JSON.parse(options.manifest));
            const host = new URL(f.url).host;
            if (
              !confirm(
                host +
                  " üzerinden " +
                  f.name +
                  " (" +
                  Math.ceil(f.size / 1048576) +
                  " MB) indirilsin mi?",
              )
            )
              return;
            setNote("İmza ve dosya denetleniyor…");
            setNote(await invoke<string>("download", { options }));
          } catch (e) {
            setNote(
              typeof e === "string" ? e : "Belgeyi ve imzayı kontrol edin.",
            );
          }
        })}
      >
        <fieldset disabled={isSubmitting} className="wide grid gap-3">
          <label>
            {ui("Kanal")}{" "}
            <select
              {...register("channel", {
                onChange: () => {
                  setValue("manifest", "");
                  setValue("signature", "");
                  setNote("");
                },
              })}
            >
              <option value="model">{ui("Model")}</option>
              <option value="stable">{ui("Kararlı sürüm")}</option>
              <option value="preview">{ui("Önizleme sürümü")}</option>
            </select>
          </label>
          {selectedChannel !== "model" && (
            <>
              <label>
                {ui("İmzalı kanal dosyası yükle")}{" "}
                <input
                  type="file"
                  key={selectedChannel}
                  accept=".json,application/json"
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    if (!file) return;
                    setNote("");
                    setValue("manifest", "");
                    setValue("signature", "");
                    try {
                      if (file.size > 16000) throw Error();
                      const packet = z
                        .object({
                          manifest: z.string().min(1).max(4096),
                          signature: z.string().min(1).max(100).base64(),
                        })
                        .strict()
                        .parse(JSON.parse(await file.text()));
                      const details = z
                        .object({
                          channel: z.enum(["preview", "stable"]),
                          name: z.string().max(84),
                          sha256: z.string().regex(/^[a-f0-9]{64}$/),
                        })
                        .parse(JSON.parse(packet.manifest));
                      if (
                        details.channel !== getValues("channel") ||
                        selectedChannel !== details.channel
                      )
                        throw Error();
                      setValue("manifest", packet.manifest);
                      setValue("signature", packet.signature);
                      setNote(
                        details.name +
                          " · İmza dosya indirilmeden önce doğrulanacak.",
                      );
                    } catch {
                      setNote(
                        "Dosya geçersiz veya seçilen kanal ile eşleşmiyor.",
                      );
                    }
                  }}
                />
              </label>
              {selectedChannel === "preview" && (
                <label className="flex gap-2">
                  <input style={{ width: 18 }} type="checkbox" required />
                  {ui("Önizleme sürümünü denemeyi kabul ediyorum.")}{" "}
                </label>
              )}
            </>
          )}
          <label>
            {ui("İmzalı JSON belgesi · name, url, sha256, size, channel")}{" "}
            <textarea required rows={3} {...register("manifest")} />
          </label>
          <label>
            {ui("Güvenilen açık anahtar · PEM")}{" "}
            <textarea required rows={3} {...register("key")} />
          </label>
          <label>
            {ui("İmza · Base64")} <input required {...register("signature")} />
          </label>
          {Object.keys(errors).length > 0 && (
            <p>{ui("PEM anahtarını ve Base64 imzasını kontrol edin.")}</p>
          )}
          <button>{ui("İndir veya devam et")}</button>
        </fieldset>
        {isSubmitting && (
          <button type="button" onClick={() => void invoke("pause_download")}>
            {ui("Duraklat")}{" "}
          </button>
        )}
      </form>
      <p className="break-all" role="status">
        {note}
      </p>
      <p>
        {ui(
          "Buradan ayrılınca indirme durur. Sunucu aralık desteklemiyorsa sonraki deneme baştan başlar. Önceki paketler korunur.",
        )}{" "}
      </p>
    </details>
  );
}
