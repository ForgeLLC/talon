import { ui } from "./locale";
import { ProviderMark } from "./ProviderMark";
import { serviceMark, templateMark } from "./providerIdentity";
import type { Speaker } from "./preferences";
import { speechLanguage } from "./speech";
import { ModelLab } from "./ModelLab";
import { Tabs, ToggleGroup } from "radix-ui";
import { SpeechPanel } from "./SpeechPanel";
import type { Routes, SpeechEntry } from "./speech";
import { Dialog } from "radix-ui";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { X, Trash2, Check, Plug } from "lucide-react";
import { z } from "zod";
import { type Entry, profile, presets } from "./profile";
const schema = profile.extend({ key: z.string().max(1200) });
interface Props {
  speakers?: Speaker[];
  items: Entry[];
  selected: string;
  voices: SpeechEntry[];
  routes: Routes;
  assign: (role: keyof Routes, id: string) => Promise<void>;
  refresh: (id?: string) => Promise<void>;
  choose: (id: string) => Promise<void>;
  close: () => void;
}
export function Providers({
  speakers,
  items,
  selected,
  refresh,
  choose,
  close,
  assign,
  voices,
  routes,
}: Props) {
  const [status, setStatus] = useState(""),
    [pending, setPending] = useState(false);
  const {
    register,
    watch,
    handleSubmit,
    reset,
    formState: { isSubmitting, errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { ...presets[0], key: "" },
  });
  const endpoint = watch("url");
  const preset = presets.find((p) => p.url === endpoint);
  const destination =
    URL.canParse(endpoint) && /^https?:/i.test(endpoint)
      ? new URL(endpoint).origin
      : "";
  async function perform(action: () => Promise<void>) {
    setPending(true);
    setStatus("");
    try {
      await action();
    } catch (e) {
      setStatus(typeof e === "string" ? e : ui("Masaüstü uygulamasını açın."));
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v && !pending) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content className="modal">
          <div className="row">
            <Dialog.Title>{ui("Model bağlantıları")}</Dialog.Title>
            <Dialog.Close aria-label={ui("Kapat")}>
              <X />
            </Dialog.Close>
          </div>
          <Dialog.Description>
            {ui(
              "Anahtarlar bu bilgisayarın Windows kimlik kasasında saklanır.",
            )}{" "}
          </Dialog.Description>
          <Tabs.Root defaultValue="models" onValueChange={() => setStatus("")}>
            <Tabs.List aria-label={ui("Model ayarları")} className="roleTabs">
              {[
                ["models", "Modeller"],
                ["speech", "Sesi metne çevir"],
                ["roles", "Görev dağılımı"],
                ["lab", "Model testi"],
              ].map(([value, title]) => (
                <Tabs.Trigger key={value} value={value} disabled={pending}>
                  {ui(title)}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <Tabs.Content value="models">
              <button
                onClick={() => {
                  void perform(async () => {
                    await choose("");
                    close();
                  });
                }}
              >
                <Plug />
                {ui("Yerel komutlara geç")}{" "}
              </button>
              {items.map((i) => (
                <div key={i.id} className="row profile">
                  <button
                    onClick={() => {
                      void perform(async () => {
                        await choose(i.id);
                        close();
                      });
                    }}
                  >
                    {selected === i.id && <Check />}
                    <ProviderMark brand={serviceMark(i.url)} />
                    {i.name} · {i.model}
                  </button>
                  <button
                    disabled={pending}
                    onClick={() =>
                      perform(async () => {
                        const r = await invoke<{
                          text?: string;
                          error?: string;
                        }>("run", {
                          id: i.id,
                          request: { mode: "test", messages: [] },
                        });
                        setStatus(r.text || r.error || ui("Yanıt alınamadı."));
                      })
                    }
                  >
                    <Plug />
                    {ui("Test et")}{" "}
                  </button>
                  <button
                    aria-label={ui("Profili sil")}
                    disabled={pending}
                    onClick={() => {
                      if (confirm(ui("Profil ve anahtar silinsin mi?")))
                        void perform(async () => {
                          await invoke("remove", { id: i.id });
                          await refresh(selected === i.id ? "" : selected);
                        });
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              <form
                onSubmit={handleSubmit(({ key, ...config }) =>
                  perform(async () => {
                    const id = await invoke<string>("save", { config, key });
                    await refresh(id);
                    close();
                  }),
                )}
              >
                <div className="wide">
                  {ui("Sağlayıcı şablonu")}{" "}
                  <ToggleGroup.Root
                    className="providerChoices"
                    type="single"
                    aria-label={ui("Sağlayıcı şablonu")}
                    disabled={pending || isSubmitting}
                    value={preset?.name ?? "Özel API"}
                    onValueChange={(value) => {
                      const p = presets.find((entry) => entry.name === value);
                      if (p) reset({ ...p, key: "" });
                    }}
                  >
                    {presets.map((p) => (
                      <ToggleGroup.Item
                        type="button"
                        key={p.name}
                        value={p.name}
                      >
                        <ProviderMark brand={templateMark(p.name, p.url)} />
                        {p.name}
                      </ToggleGroup.Item>
                    ))}
                  </ToggleGroup.Root>
                </div>
                <label>
                  {ui("Profil adı")} <input {...register("name")} required />
                </label>
                <label>
                  {ui("Protokol")}{" "}
                  <select {...register("protocol")}>
                    <option value="compatible">
                      {ui("OpenAI uyumlu · Chat Completions")}{" "}
                    </option>
                    <option value="openai">{ui("OpenAI · Responses")}</option>
                    <option value="google">{ui("Google Gemini")}</option>
                    <option value="anthropic">
                      {ui("Anthropic Messages")}
                    </option>
                  </select>
                </label>
                <label className="wide">
                  {ui("API adresi")}{" "}
                  <input type="url" required {...register("url")} />
                </label>
                {destination && (
                  <div className="wide endpointHint">
                    <ProviderMark brand={serviceMark(endpoint)} />
                    {ui("İstek hedefi ·")} {destination}
                  </div>
                )}
                <label>
                  {ui("Model kimliği")}{" "}
                  <input
                    placeholder={ui("Sunucudaki model adı")}
                    required
                    {...register("model")}
                  />
                </label>
                <label>
                  {ui("API anahtarı")}{" "}
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={ui("Gerekiyorsa girin")}
                    {...register("key")}
                  />
                </label>
                {Object.keys(errors).length > 0 && (
                  <span className="wide" role="alert">
                    {ui(
                      "Adres, anahtar uzunluğu ve model kimliğini kontrol edin. Uzak sunucuda HTTPS gerekir.",
                    )}{" "}
                  </span>
                )}
                <button
                  className="primary wide"
                  disabled={isSubmitting || pending}
                >
                  {ui("Kaydet ve seç")}{" "}
                </button>
              </form>
            </Tabs.Content>
            <Tabs.Content value="speech">
              <SpeechPanel
                voices={voices}
                selected={routes.speech}
                pending={pending}
                perform={perform}
                activate={(id) => assign("speech", id)}
                refresh={refresh}
              />
            </Tabs.Content>
            <Tabs.Content value="roles" className="assignments">
              {(
                [
                  ["chat", "Sohbet", "Ana penceredeki konuşmalar"],
                  ["task", "Görevler", "Yüzen çubuktaki model komutları"],
                  [
                    "vision",
                    "Ekran analizi",
                    "Paylaşım açıkken ekran görüntüsü veya OCR metni",
                  ],
                  ["speech", "Ses tanıma", "Mikrofon kayıtları"],
                ] as const
              ).map(([role, title, hint]) => (
                <label key={role}>
                  {ui(title)}
                  <span>{ui(hint)}</span>
                  <select
                    aria-label={ui(title)}
                    disabled={pending}
                    value={role === "chat" ? selected : routes[role]}
                    onChange={(e) => {
                      const value = e.target.value;
                      void perform(() => assign(role, value));
                    }}
                  >
                    <option value="">
                      {role === "speech"
                        ? ui("Çubukta yerel · Sohbette doğrudan ses")
                        : role === "chat"
                          ? ui("Yerel komutlar")
                          : ui("Sohbet modelini kullan")}
                    </option>
                    {(role === "speech" ? voices : items).map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} · {i.model}
                        {role === "speech"
                          ? " · " + speechLanguage(i.protocol)
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <p>
                {ui(
                  "Seçimler otomatik kaydedilir. Görüntü paylaşımı için görsel destekli bir model seç. Tarayıcı kısayolları cihazda çalışır.",
                )}{" "}
              </p>
            </Tabs.Content>
            <Tabs.Content value="lab">
              <ModelLab {...{ items, voices, speakers, pending, perform }} />
            </Tabs.Content>
          </Tabs.Root>
          <div role="status">{pending ? ui("İşleniyor…") : status}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
