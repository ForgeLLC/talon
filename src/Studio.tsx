import { ui } from "./locale";
import { LocalLab, AppScope } from "./LocalLab";
import { Compass } from "lucide-react";
import { lazy, Suspense } from "react";
import { AppWindow, Files, CalendarDays, Database, Timer } from "lucide-react";
import { DeviceControls, ToolControls } from "./DeviceControls";
import { Downloads } from "./Downloads";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog, Tabs } from "radix-ui";
import { invoke } from "@tauri-apps/api/core";
import {
  X,
  SlidersHorizontal,
  Monitor,
  AudioLines,
  ShieldCheck,
  Headphones,
  ChartNoAxesColumn,
  Workflow,
  NotebookPen,
  Activity,
  Sun,
  Moon,
  SunMoon,
  Check,
} from "lucide-react";
import { VoiceSettings } from "./VoiceSettings";
import { ScreenSettings } from "./ScreenSettings";
import { Benchmark } from "./Benchmark";
import { Workflows } from "./Workflows";
import { themes } from "./Theme";
import type { SpeechEntry } from "./speech";
import type { Entry } from "./profile";
import { ttsProfile, type Preferences, type Speaker } from "./preferences";
interface Props {
  brainTab?: "plan" | "visual";
  switchSpace: (name: string) => Promise<void>;
  prefs: Preferences;
  profiles: (Entry | SpeechEntry | Speaker)[];
  voices: SpeechEntry[];
  speakers: Speaker[];
  close: () => void;
  save: (value: Preferences) => Promise<void>;
  refresh: () => Promise<void>;
  runPages: (text: string) => Promise<string | undefined>;
}
const Connect = lazy(() => import("./Connect"));
const extensions = {
  Bilgisayar: lazy(() => import("./Desktop")),
  Belgeler: lazy(() => import("./Office")),

  "İş verileri": lazy(() => import("./Business")),
  Otomasyon: lazy(() => import("./Automation")),
};
const sections = [
  ["Görünüm", SlidersHorizontal],
  ["Yerel araçlar", Compass],
  ["Bilgisayar", AppWindow],
  ["Belgeler", Files],
  ["Bağlantılar", CalendarDays],
  ["İş verileri", Database],
  ["Otomasyon", Timer],
  ["Mikrofon", AudioLines],
  ["Seslendirme", Headphones],
  ["Türkçe testi", ChartNoAxesColumn],
  ["Ekran", Monitor],
  ["İzinler", ShieldCheck],
  ["Hafıza", NotebookPen],
  ["İş akışları", Workflow],
  ["İndirmeler", Download],
  ["Tanılama", Activity],
] as const;
interface Receipt {
  time: number;
  kind: string;
  host: string;
  outcome: string;
}
export function Studio({
  brainTab,
  switchSpace,
  prefs,
  profiles,
  voices,
  speakers,
  close,
  save,
  refresh,
  runPages,
}: Props) {
  const [p, set] = useState(prefs),
    [tab, select] = useState(brainTab ? "Yerel araçlar" : "Görünüm"),
    [pending, busy] = useState(false),
    [message, tell] = useState(""),
    [installed, load] = useState<[string, string][]>([]),
    [receipts, show] = useState<Receipt[]>([]),
    [scope, bind] = useState<{ name: string; key: string }>(),
    [note, write] = useState("");
  const change = (diff: Partial<Preferences>) =>
    set((old) => ({ ...old, ...diff }));
  useEffect(() => {
    void invoke<[string, string][]>("voices")
      .then(load)
      .catch(() => tell("Windows sesleri okunamadı."));
  }, []);
  useEffect(() => {
    if (tab === "Tanılama")
      void invoke<Receipt[]>("receipts")
        .then(show)
        .catch(() => tell("İşlem kayıtları okunamadı."));
  }, [tab]);
  async function perform(fn: () => Promise<void>) {
    busy(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(typeof e === "string" ? e : "İşlem başarısız. Alanları kontrol et.");
    } finally {
      busy(false);
    }
  }
  function toggle(key: keyof Preferences, label: string) {
    return (
      <label className="setting">
        {ui(label)}
        <input
          type="checkbox"
          checked={!!p[key]}
          onChange={(e) => change({ [key]: e.target.checked })}
        />
      </label>
    );
  }
  function dismiss() {
    if (
      !pending &&
      (JSON.stringify(p) === JSON.stringify(prefs) ||
        confirm(ui("Kaydedilmemiş tercihleri bırakmak istiyor musun?")))
    )
      close();
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) dismiss();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          className="modal studio"
          onCloseAutoFocus={(event) => {
            const opener = document.querySelector<HTMLButtonElement>(
              'button[aria-label="Ayarlar"],button[aria-label="Settings"]',
            );
            if (opener && !opener.disabled) {
              event.preventDefault();
              opener.focus({ preventScroll: true });
            }
          }}
        >
          <Tabs.Root
            orientation="vertical"
            value={tab}
            onValueChange={(v) => {
              select(v);
              tell("");
            }}
          >
            <Tabs.List aria-label={ui("Ayar kategorileri")}>
              <Dialog.Title>{ui("Ayarlar")}</Dialog.Title>
              {sections.map(([name, Icon]) => (
                <Tabs.Trigger value={name} key={name} disabled={pending}>
                  <Icon />
                  {ui(name)}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            <div className="studioBody">
              <div className="row">
                <Dialog.Description>
                  {ui(tab)}
                  <span className="keyboardHelp">
                    {" "}
                    {ui("· F6 ile bölüm değiştir")}
                  </span>
                </Dialog.Description>
                <Dialog.Close
                  aria-keyshortcuts="Escape"
                  aria-label={ui("Ayarları kapat")}
                >
                  <X />
                </Dialog.Close>
              </div>
              <div className="studioScroll" key={tab}>
                {Object.entries(extensions).map(([name, Panel]) => (
                  <Tabs.Content key={name} value={name}>
                    <Suspense fallback={<p>{ui("Yükleniyor…")}</p>}>
                      <Panel />
                    </Suspense>
                  </Tabs.Content>
                ))}
                <Tabs.Content value="Bağlantılar">
                  <Suspense fallback={<p>{ui("Yükleniyor…")}</p>}>
                    <Connect prefs={p} onChange={set} />
                  </Suspense>
                </Tabs.Content>
                <Tabs.Content value="Yerel araçlar">
                  <LocalLab
                    brainTab={brainTab}
                    p={p}
                    change={change}
                    profiles={profiles.filter(
                      (i): i is Entry =>
                        !i.protocol.startsWith("stt-") &&
                        !i.protocol.startsWith("tts-"),
                    )}
                    refresh={refresh}
                  />
                </Tabs.Content>
                <Tabs.Content value="Görünüm">
                  <p>{ui("Ana pencere ve dock aynı temayı kullanır.")}</p>
                  <p>
                    {ui(
                      "Ctrl + virgül ayarları açar. F6 ve Shift + F6 bölümler arasında geçiş yapar. Ekran erişiminde oklarla gezin, Enter ile seç, Esc ile kapat.",
                    )}{" "}
                  </p>
                  <label className="setting">
                    Dil / Language
                    <select
                      value={p.language}
                      onChange={(e) =>
                        change({
                          language:
                            e.target.value === "en"
                              ? "en"
                              : e.target.value === "tr"
                                ? "tr"
                                : "system",
                        })
                      }
                    >
                      <option value="system">{ui("Sistem")}</option>
                      <option value="tr">Türkçe</option>
                      <option value="en">English</option>
                    </select>
                  </label>
                  <div className="themes">
                    {(["light", "dark", "system"] as const).map((key, i) => {
                      const Icon = [Sun, Moon, SunMoon][i];
                      return (
                        <button
                          key={key}
                          aria-pressed={p.theme === key}
                          onClick={() => change({ theme: key })}
                        >
                          <span className={"swatch " + key}>
                            <span />
                            <b />
                            <em />
                          </span>
                          <span>
                            <Icon />
                            {ui(themes[key])}
                            {p.theme === key && <Check />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {toggle("intro", "Açılış animasyonu")}
                  {toggle("motion", "Logo ve dock hareketleri")}
                  {toggle("eco", "Tasarruf modu · 3B sahneyi duraklat")}
                  {toggle("large", "Büyük Talon imleci")}
                  {toggle("contrast", "Yüksek kontrastlı imleç")}
                  <label>
                    {ui("Dock konumu")}{" "}
                    <select
                      value={p.edge}
                      onChange={(e) =>
                        change({ edge: e.target.value as Preferences["edge"] })
                      }
                    >
                      <option value="left">{ui("Sol alt")}</option>
                      <option value="center">
                        {ui("Ortada başla ve sürüklediğim yerde kal")}{" "}
                      </option>
                      <option value="right">{ui("Sağ alt")}</option>
                    </select>
                  </label>
                  <DeviceControls p={p} change={change} />
                </Tabs.Content>
                <Tabs.Content value="Mikrofon">
                  <VoiceSettings value={p} onChange={set} />
                </Tabs.Content>
                <Tabs.Content value="Seslendirme">
                  <label>
                    {ui("Yanıt sesi")}{" "}
                    <select
                      value={p.speaker}
                      onChange={(e) => change({ speaker: e.target.value })}
                    >
                      <option value="">
                        {ui("Windows · Otomatik Türkçe")}
                      </option>
                      {installed.map(([key, name]) => (
                        <option key={key} value={key}>
                          {ui(name)}
                        </option>
                      ))}
                      {speakers.map((v) => (
                        <option key={v.id} value={"api/" + v.id}>
                          {v.name} · {v.model}
                        </option>
                      ))}
                    </select>
                  </label>
                  {p.speaker.startsWith("api/") && (
                    <>
                      <label>
                        {ui("Ses kimliği")}{" "}
                        <input
                          value={p.voiceName}
                          maxLength={64}
                          onChange={(e) =>
                            change({ voiceName: e.target.value })
                          }
                        />
                      </label>
                      <p>
                        {ui(
                          "Sesli yanıt açıldığında yanıt metni seçtiğin seslendirme servisine gönderilir.",
                        )}{" "}
                      </p>
                      <button
                        onClick={() =>
                          perform(async () => {
                            if (
                              !confirm(
                                ui("Ses profili ve anahtarı silinsin mi?"),
                              )
                            )
                              return;
                            await invoke("remove", { id: p.speaker.slice(4) });
                            change({ speaker: "" });
                            await refresh();
                          })
                        }
                      >
                        {ui("Seslendirme profilini sil")}{" "}
                      </button>
                    </>
                  )}
                  {toggle(
                    "meeting",
                    "Teams, Zoom, Webex ve tarayıcı görüşmelerinde sessiz kal",
                  )}
                  <p>
                    {ui(
                      "Tarayıcı algılama görünür görüşme kontrollerini kullanır. Ekran ve Chrome izinleri gerekir.",
                    )}{" "}
                  </p>
                  <details>
                    <summary>{ui("OpenAI uyumlu seslendirme bağla")}</summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const form = e.currentTarget;
                        const data = new FormData(form);
                        void perform(async () => {
                          const config = ttsProfile.parse({
                            name: data.get("name"),
                            url: data.get("url"),
                            protocol: "tts-compatible",
                            model: data.get("model"),
                          });
                          const id = await invoke<string>("save", {
                            key: data.get("key"),
                            config,
                          });
                          form.reset();
                          await refresh();
                          change({ speaker: "api/" + id });
                          tell("Profil eklendi. Seçimi kaydet.");
                        });
                      }}
                    >
                      <label>
                        {ui("Profil adı")}{" "}
                        <input name="name" required maxLength={60} />
                      </label>
                      <label>
                        {ui("Model kimliği")}{" "}
                        <input name="model" required maxLength={150} />
                      </label>
                      <label className="wide">
                        {ui("Tam seslendirme adresi")}{" "}
                        <input
                          name="url"
                          type="url"
                          defaultValue="https://api.openai.com/v1/audio/speech"
                          required
                        />
                      </label>
                      <label>
                        {ui("API anahtarı")}{" "}
                        <input
                          type="password"
                          autoComplete="off"
                          name="key"
                          maxLength={1200}
                        />
                      </label>
                      <button disabled={pending}>{ui("Profil oluştur")}</button>
                    </form>
                  </details>
                </Tabs.Content>
                <Tabs.Content value="Türkçe testi">
                  <Benchmark
                    voices={voices}
                    device={p.voice[p.voice.profile].device}
                  />
                </Tabs.Content>
                <Tabs.Content value="Ekran">
                  <ScreenSettings
                    value={p}
                    onChange={set}
                    runPages={runPages}
                  />
                </Tabs.Content>
                <Tabs.Content value="İzinler">
                  <h3>
                    {ui("Çalışma alanı ·")}{" "}
                    {prefs.space === "work" ? ui("İş") : ui("Kişisel")}
                  </h3>
                  <p>
                    {ui(
                      "Model atamaları, mikrofon, hafıza ve paylaşım izinleri ayrıdır. Anahtar kasası ve profil listesi ortaktır.",
                    )}{" "}
                  </p>
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (
                        confirm(
                          ui(
                            "Açık sohbetler ve kaydedilmeyen değişiklikler temizlensin, çalışma alanı değişsin mi?",
                          ),
                        )
                      )
                        void perform(() =>
                          switchSpace(
                            prefs.space === "work" ? "personal" : "work",
                          ),
                        );
                    }}
                  >
                    {prefs.space === "work"
                      ? ui("Kişisel alana geç")
                      : ui("İş alanına geç")}
                  </button>
                  {toggle(
                    "offline",
                    "Çevrimdışı kilit · yalnızca yerel model adresleri",
                  )}
                  {toggle("captureEnabled", "Ekran yakalama")}
                  {toggle("browser", "Chrome komutları")}
                  {toggle(
                    "hello",
                    "Ayar ve profil değişikliklerinde Windows Hello",
                  )}
                  <p>
                    {ui(
                      "Windows Hello kullanılamazsa korumalı değişiklikler engellenir. Çevrimdışı kilit yerel sunucunun kendi bağlantılarını denetlemez.",
                    )}{" "}
                  </p>
                  <ToolControls p={p} change={change} />
                  <h3>{ui("İzin verilen profiller")}</h3>
                  {profiles.map((v) => (
                    <label className="setting" key={v.id}>
                      {v.name} · {new URL(v.url).hostname}
                      <input
                        type="checkbox"
                        checked={!p.blocked.includes(v.id)}
                        onChange={(e) =>
                          change({
                            blocked: e.target.checked
                              ? p.blocked.filter((id) => id !== v.id)
                              : [...p.blocked, v.id],
                          })
                        }
                      />
                    </label>
                  ))}
                  <label>
                    {ui("Sohbet ve makbuz saklama süresi · gün")}{" "}
                    <input
                      type="number"
                      max={90}
                      min={0}
                      value={p.days}
                      onChange={(e) => change({ days: Number(e.target.value) })}
                    />
                  </label>
                  <p>
                    {ui(
                      "Sıfırda yalnızca açık sohbet kalır. Makbuzlar ve önceki sohbetler temizlenir. Süre dolduğunda en geç bir dakika içinde silinir.",
                    )}{" "}
                  </p>
                </Tabs.Content>
                <Tabs.Content value="Hafıza">
                  {toggle(
                    "temporary",
                    "Geçici sohbet · geçmişi temizle ve notları kullanma",
                  )}
                  <p>
                    {ui(
                      "Sohbetler uygulama kapatılınca silinir. Notlar bu bilgisayarda saklanır ve her paylaşımda tekrar izin istenir.",
                    )}{" "}
                  </p>
                  <AppScope scope={scope} bind={bind} />
                  <label>
                    {ui("Kişisel tercih")}{" "}
                    <input
                      maxLength={500}
                      value={note}
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={!note.trim() || p.notes.length >= 40}
                    onClick={() => {
                      if (
                        confirm(ui("Bu tercih kalıcı notlara eklensin mi?"))
                      ) {
                        change({
                          notes: [
                            ...p.notes,
                            {
                              source: scope
                                ? scope.name.slice(0, 80)
                                : "Elle eklendi",
                              app: scope?.key,
                              date: Date.now(),
                              text: note.trim(),
                            },
                          ],
                        });
                        write("");
                      }
                    }}
                  >
                    {ui("Not ekle")}{" "}
                  </button>
                  {p.notes.map((n, i) => (
                    <label key={n.date}>
                      {n.source} · {new Date(n.date).toLocaleString("tr-TR")}
                      <input
                        maxLength={500}
                        value={n.text}
                        onChange={(e) =>
                          change({
                            notes: p.notes.map((v, j) =>
                              j === i ? { ...v, text: e.target.value } : v,
                            ),
                          })
                        }
                      />
                      <button
                        onClick={() =>
                          change({ notes: p.notes.filter((_, j) => j !== i) })
                        }
                      >
                        {ui("Sil")}{" "}
                      </button>
                    </label>
                  ))}
                </Tabs.Content>
                <Tabs.Content value="İş akışları">
                  <Workflows prefs={prefs} />
                </Tabs.Content>
                <Tabs.Content value="İndirmeler">
                  <Downloads />
                </Tabs.Content>
                <Tabs.Content value="Tanılama">
                  <p>
                    {ui(
                      "Son 500 model isteğinin hedefi ve veri türü. Kayıt, sağlayıcının isteği aldığını doğrulamaz.",
                    )}{" "}
                  </p>
                  <a
                    download="talon-tani.json"
                    href={
                      "data:application/json;charset=utf-8," +
                      encodeURIComponent(
                        JSON.stringify(
                          {
                            version: "0.5.0",
                            profiles: profiles.length,
                            types: receipts.map((r) => r.kind),
                            offline: prefs.offline,
                          },
                          null,
                          2,
                        ),
                      )
                    }
                  >
                    {ui("Anonim tanı paketini indir")}{" "}
                  </a>
                  {receipts.map((r, i) => (
                    <div key={i} className="row sample">
                      <span>
                        {new Date(r.time * 1000).toLocaleString("tr-TR")}
                      </span>
                      <span>
                        {r.kind} · {r.outcome}
                      </span>
                      <span>{r.host}</span>
                    </div>
                  ))}
                </Tabs.Content>
              </div>
              <div className="row studioActions">
                <span role="status">
                  {message || ui("Tercihler bu cihazda saklanır.")}
                </span>
                <button
                  className="primary"
                  disabled={pending}
                  onClick={() =>
                    perform(async () => {
                      await save(p);
                      close();
                    })
                  }
                >
                  {pending ? ui("Kaydediliyor…") : ui("Kaydet")}
                </button>
              </div>
            </div>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
