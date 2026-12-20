import { ui } from "./locale";
import { ProviderMark } from "./ProviderMark";
import { serviceMark, templateMark } from "./providerIdentity";
import { speechLanguage } from "./speech";
import { packGoogle } from "./ModelOAuth";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import { Trash2, Check, AudioLines } from "lucide-react";
import { catalog, speechProfile, type SpeechEntry } from "./speech";
const fields = z.object({
  key: z
    .string()
    .trim()
    .max(1200)
    .regex(/^[\x21-\x7e]*$/),
  resource: z.string().trim().max(63),
  region: z.string().trim().max(32),
  model: z.string().trim().max(150),
  url: z.string().trim().max(512),
  lang: z.enum(["tr", "en"]),
});
interface Props {
  voices: SpeechEntry[];
  selected: string;
  pending: boolean;
  perform: (fn: () => Promise<void>) => Promise<void>;
  activate: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}
export function SpeechPanel({
  voices,
  selected,
  pending,
  perform,
  activate,
  refresh,
}: Props) {
  const [index, setIndex] = useState(0);
  const [renew, setRenew] = useState(false);
  const [client, setClient] = useState("");
  const [secret, setSecret] = useState("");
  function clearOAuth() {
    setRenew(false);
    setClient("");
    setSecret("");
  }
  const [name, model, kind, url, tag] = catalog[index];
  const custom = kind === "gateway",
    google = kind === "chirp",
    alibaba = kind === "alibaba",
    auto = speechLanguage("stt-" + kind + "-tr") === "Otomatik";
  const {
    register,
    reset,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof fields>>({
    resolver: zodResolver(fields),
    defaultValues: {
      key: "",
      resource: "",
      region: "eu",
      model: "",
      url: "",
      lang: "tr",
    },
  });
  return (
    <>
      <p>
        {ui(
          "Çubukta varsayılan tanıma cihazda çalışır. Bir servis seçtiğinde her iki mikrofon da ses parçalarını o adrese gönderir. Ana pencerede metni göndermeden önce düzenleyebilirsin.",
        )}{" "}
      </p>
      <fieldset disabled={pending}>
        <button
          aria-pressed={!selected}
          onClick={() => perform(() => activate(""))}
        >
          {!selected && <Check />}
          {ui("Varsayılan mikrofon")}{" "}
        </button>
        {voices.map((v) => (
          <div className="row profile" key={v.id}>
            <button
              title={v.url}
              aria-pressed={v.id === selected}
              onClick={() => perform(() => activate(v.id))}
            >
              {v.id === selected && <Check />}
              <ProviderMark brand={serviceMark(v.url)} />
              {v.name} · {speechLanguage(v.protocol)}
            </button>
            <button
              aria-label={ui("Ses profilini sil")}
              onClick={() => {
                if (confirm(ui("Ses profili ve anahtarı silinsin mi?")))
                  void perform(async () => {
                    await invoke("remove", { id: v.id });
                    await refresh();
                  });
              }}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        <form
          onSubmit={handleSubmit((v) =>
            perform(async () => {
              const endpoint = alibaba
                ? "https://" +
                  v.resource +
                  ".ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions"
                : google
                  ? "https://" +
                    v.region +
                    "-speech.googleapis.com/v2/projects/" +
                    v.resource +
                    "/locations/" +
                    v.region +
                    "/recognizers/_:recognize"
                  : kind === "azure"
                    ? "https://" +
                      v.resource +
                      ".cognitiveservices.azure.com/speechtotext/transcriptions:transcribe"
                    : custom
                      ? v.url
                      : url;
              const parsed = speechProfile.safeParse({
                name: custom ? (name + " · " + v.model).slice(0, 60) : name,
                model: custom ? v.model : model,
                protocol: "stt-" + kind + "-" + v.lang,
                url: endpoint,
              });
              const login = google && renew && !v.key;
              if (!parsed.success || (!custom && !v.key && !login))
                throw "Kaynak, model kimliği, adres ve anahtar alanlarını kontrol edin.";
              if (
                login &&
                !confirm(
                  ui(
                    "Google Cloud yetkilendirmesi için tarayıcı açılacak. Cloud Platform kapsamı istenir. Talon yenileme belirtecini Windows kasasında saklar. Devam edilsin mi?",
                  ),
                )
              )
                return;
              const id = login
                ? await invoke<string>("google_connect", {
                    config: parsed.data,
                    client: client.trim(),
                    secret: secret.trim(),
                  })
                : await invoke<string>("save", {
                    config: parsed.data,
                    key:
                      google && renew
                        ? packGoogle(client, secret, v.key)
                        : v.key,
                  });
              clearOAuth();
              reset({ ...v, key: "" });
              await refresh();
              await activate(id);
            }),
          )}
        >
          <label className="wide">
            {ui("Ses tanıma modeli")}{" "}
            <span className="markedSelect">
              <ProviderMark brand={templateMark(name, url)} />{" "}
              <select
                value={index}
                onChange={(e) => {
                  const i = Number(e.target.value);
                  clearOAuth();
                  setIndex(i);
                  reset({
                    key: "",
                    resource: "",
                    region: "eu",
                    model: catalog[i][1],
                    url: catalog[i][3],
                    lang: "tr",
                  });
                }}
              >
                {catalog.map(([n, , k, , t], i) => (
                  <option key={n} value={i}>
                    {n} · {t}
                    {k === "gateway" ? " · Sunucu gerekir" : ""}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <div className="wide recommendation">
            <AudioLines />
            <strong>{tag}</strong>
            <span>{custom ? ui("OpenAI uyumlu sunucu gerekli") : model}</span>
          </div>
          {(google || alibaba || kind === "azure") && (
            <label className={google ? "" : "wide"}>
              {google
                ? ui("Google Cloud proje kimliği")
                : alibaba
                  ? ui("Singapur çalışma alanı kimliği")
                  : ui("Azure kaynak adı")}
              <input required {...register("resource")} />
            </label>
          )}
          {google && (
            <label>
              {ui("Bölge")} <input required {...register("region")} />
            </label>
          )}
          {custom && (
            <>
              <label className="wide">
                {ui("Tam transkripsiyon adresi")}{" "}
                <input type="url" required {...register("url")} />
              </label>
              <label className="wide">
                {ui("Sunucudaki model kimliği")}{" "}
                <input required {...register("model")} />
              </label>
            </>
          )}
          <label>
            {ui("Konuşma dili")}{" "}
            {auto ? (
              <input readOnly value="Otomatik" />
            ) : (
              <select {...register("lang")}>
                <option value="tr">{ui("Türkçe")}</option>
                <option value="en">{ui("İngilizce")}</option>
              </select>
            )}
          </label>
          <label>
            {google
              ? renew
                ? ui("OAuth yenileme belirteci (isteğe bağlı)")
                : ui("OAuth erişim belirteci")
              : ui("API anahtarı")}
            <input
              autoComplete="off"
              required={!custom && !(google && renew)}
              type="password"
              placeholder={
                custom ? ui("İsteğe bağlı") : ui("Windows kimlik kasası")
              }
              {...register("key")}
            />
          </label>
          {google && (
            <>
              <button
                type="button"
                className="wide"
                aria-pressed={renew}
                onClick={() => {
                  setRenew(!renew);
                  setClient("");
                  setSecret("");
                  reset((v) => ({ ...v, key: "" }));
                }}
              >
                {renew
                  ? ui("Otomatik yenilemeyi kapat")
                  : ui("Otomatik OAuth yenilemesini aç")}
              </button>
              {renew && (
                <>
                  <label>
                    {ui("OAuth istemci kimliği")}{" "}
                    <input
                      autoComplete="off"
                      value={client}
                      onChange={(e) => setClient(e.target.value)}
                      maxLength={256}
                      required
                    />
                  </label>
                  <label>
                    {ui("İstemci sırrı (varsa)")}{" "}
                    <input
                      autoComplete="off"
                      type="password"
                      maxLength={512}
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                  </label>
                </>
              )}
            </>
          )}
          <p className="wide">
            {google
              ? renew
                ? ui(
                    "Tarayıcıda Google izni vermek için yenileme belirtecini boş bırak. Yetkili masaüstü istemcinin bilgileri Windows kasasına kaydedilir. Her ses isteğinde oauth2.googleapis.com üzerinden yeni erişim belirteci alınır.",
                  )
                : ui(
                    "Süreli erişim belirtecini Model testi sekmesinden değiştirebilirsin.",
                  )
              : custom
                ? ui(
                    "Model indirilmez. Adresi ve kimliği çalışan sunucuna göre düzenle.",
                  )
                : alibaba
                  ? ui("Alibaba Cloud · Singapur")
                  : kind === "azure"
                    ? ui("Microsoft Azure Speech")
                    : "Hedef · " + new URL(url).host}{" "}
            {auto ? ui("Bu bağlantıda dil otomatik algılanır.") : ""}
          </p>
          {Object.keys(errors).length > 0 && (
            <span className="wide" role="alert">
              {ui("Girilen değerleri kontrol edin.")}{" "}
            </span>
          )}
          <button className="primary wide">{ui("Kaydet ve sesi bağla")}</button>
        </form>
      </fieldset>
      <p>
        {ui(
          "Aralık 2026 · Türkçe için Techsy’nin 12 temiz kaydı, İngilizce ve hız için Artificial Analysis’in dosya testleri esas alındı. Canlı komut gecikmesi ve doğruluk değişebilir.",
        )}{" "}
      </p>
    </>
  );
}
