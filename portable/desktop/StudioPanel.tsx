import { ReceiptsPanel } from "./receipts-panel";
import { SpacesPanel } from "./spaces-panel";
import type { Space } from "./spaces";
import { ProviderPanel } from "./provider-panel";
import { useState, useEffect, useRef } from "react";
import { Tabs } from "radix-ui";
import {
  Headphones,
  ReceiptText,
  Mic,
  ShieldCheck,
  Settings2,
  AudioLines,
  Route,
  Server,
  Check,
  Trash2,
  ScrollText,
} from "lucide-react";
import { profile, presets, type Profile } from "../../src/profile";
import type { Voice } from "../../src/voice";
import { studioSchema, type Studio } from "./studio";

interface Props {
  tr: boolean;
  initial: Studio;
  space: Space;
  target: Profile;
  apply: (value: Studio) => Promise<boolean>;
  close: () => void;
}
export function StudioPanel({
  tr,
  space,
  initial,
  target,
  apply,
  close,
}: Props) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [value, set] = useState(initial);
  const [busy, setBusy] = useState(false),
    [notice, notify] = useState("");
  const [name, setName] = useState(""),
    [draft, setDraft] = useState(target);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const alive = useRef(true),
    cleanup = useRef(() => {});
  useEffect(() => {
    alive.current = true;
    const list = () =>
      setVoices(speechSynthesis.getVoices().filter((s) => s.localService));
    list();
    speechSynthesis.addEventListener("voiceschanged", list);
    const refresh = () =>
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((d) => {
          if (alive.current)
            setDevices(d.filter((m) => m.kind === "audioinput" && m.deviceId));
        })
        .catch(() => {
          if (alive.current)
            notify(t("Aygıtlar okunamadı.", "Cannot list microphones."));
        });
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      alive.current = false;
      cleanup.current();
      speechSynthesis.removeEventListener("voiceschanged", list);
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, [tr]);
  const update = (patch: Partial<Studio>) =>
    set((prev) => ({ ...prev, ...patch }));
  const v = value.voice,
    mic = v[v.profile];
  const voice = (patch: Partial<Voice>) =>
    update({ voice: { ...v, ...patch } });
  const device = (patch: Partial<typeof mic>) =>
    voice({ [v.profile]: { ...mic, ...patch } });
  async function calibrate() {
    setBusy(true);
    notify(t("İki saniye sessiz kal.", "Stay quiet for two seconds."));
    let stream: MediaStream | undefined, ctx: AudioContext | undefined;
    const finish = () => {
      stream?.getTracks().forEach((track) => track.stop());
      if (ctx && ctx.state !== "closed") void ctx.close();
      ctx = undefined;
    };
    cleanup.current = finish;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: mic.device ? { exact: mic.device } : undefined,
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
        },
      });
      if (!alive.current) return;
      setDevices(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "audioinput" && d.deviceId,
        ),
      );
      if (!alive.current) return;
      ctx = new AudioContext();
      const meter = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(meter);
      await ctx.resume();
      const sample = new Float32Array(meter.fftSize),
        levels: number[] = [];
      for (let i = 0; i < 40; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (!alive.current) return;
        meter.getFloatTimeDomainData(sample);
        levels.push(
          Math.sqrt(sample.reduce((acc, n) => acc + n * n, 0) / sample.length),
        );
      }
      const threshold = Math.max(
        0.003,
        Math.min(0.15, levels.sort((a, b) => a - b)[32] * 3),
      );
      device({ threshold });
      notify(
        t(
          "Ölçüm tamamlandı. Uygulamak için kaydet.",
          "Calibration complete. Save to apply.",
        ),
      );
    } catch {
      notify(
        t(
          "Mikrofonu ve izni kontrol et.",
          "Check input and microphone access.",
        ),
      );
    } finally {
      finish();
      setBusy(false);
    }
  }
  const [editing, edit] = useState("");
  const labelRef = useRef<HTMLInputElement>(null);
  function resetDraft() {
    setName("");
    edit("");
    setDraft(target);
    notify("");
  }
  function renameRoutes(from: string, to: string) {
    const routes = { ...value.routes };
    for (const key of Object.keys(routes) as (keyof typeof routes)[])
      if (routes[key] === from) routes[key] = to;
    return routes;
  }
  function add() {
    const label = name.trim();
    const result = profile.safeParse(draft);
    if (!label || !result.success)
      return notify(
        t(
          "Ad, model ve API adresini kontrol et.",
          "Check name, model and API URL.",
        ),
      );
    if (
      (!editing && value.profiles.length >= 24) ||
      value.profiles.some(
        (p) =>
          p.label !== editing && p.label.toLowerCase() === label.toLowerCase(),
      )
    )
      return notify(
        t(
          "Farklı bir ad kullan. En çok 24 profil saklanır.",
          "Choose a unique name. Maximum 24 profiles.",
        ),
      );
    update({
      profiles: [
        ...value.profiles.filter((p) => p.label !== editing),
        {
          label,
          target: result.data,
          price: value.profiles.find((p) => p.label === editing)?.price,
        },
      ],
      routes: editing ? renameRoutes(editing, label) : value.routes,
      preferred: label,
    });
    resetDraft();
    notify(
      t(
        "Profil hazır. Uygulamak için kaydet.",
        "Profile ready. Save to apply.",
      ),
    );
  }
  async function save() {
    if (name.trim() || editing)
      return notify(
        t(
          "Modeller sekmesinde profil düzenlemesini bitir.",
          "Finish editing the profile under Models first.",
        ),
      );
    const result = studioSchema.safeParse(value);
    if (!result.success)
      return notify(t("Ayarları kontrol et.", "Check the settings."));
    setBusy(true);
    try {
      if (await apply(result.data)) close();
      else notify(t("Ayarlar kaydedilemedi.", "Could not save settings."));
    } catch {
      notify(t("Ayarlar kaydedilemedi.", "Could not save settings."));
    } finally {
      setBusy(false);
    }
  }
  const tabs = [
    ["model", Server, t("Modeller", "Models")],
    ["providers", Route, t("Yönlendirme", "Routing")],
    ["input", Mic, t("Mikrofon", "Microphone")],
    ["words", ScrollText, t("Dikte", "Dictation")],
    ["speech", AudioLines, t("Seslendirme", "Read aloud")],
    ["privacy", ShieldCheck, t("Gizlilik", "Privacy")],
    ["receipts", ReceiptText, t("Makbuzlar", "Receipts")],
    ["style", Settings2, t("Görünüm", "Appearance")],
  ] as const;
  function toggle(
    label: string,
    checked: boolean,
    change: (checked: boolean) => void,
  ) {
    return (
      <label className="switchLine">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => change(e.target.checked)}
        />
        {label}
      </label>
    );
  }
  return (
    <section className="studio" aria-label={t("Ayarlar", "Settings")}>
      <Tabs.Root
        defaultValue="model"
        orientation="vertical"
        onValueChange={() => notify("")}
      >
        <Tabs.List aria-label={t("Kategoriler", "Categories")}>
          {tabs.map(([key, Icon, label]) => (
            <Tabs.Trigger key={key} value={key} disabled={busy}>
              <Icon />
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <fieldset disabled={busy}>
          <Tabs.Content value="model">
            <h2>{t("Model profilleri", "Model profiles")}</h2>
            <small>
              {t(
                "Anahtarlar yalnızca Yönlendirme bölümünden açıkça kaydedilir. Adrese gizli bilgi ekleme.",
                "Keys are saved only on request under Routing. Keep secrets out of the URL.",
              )}
            </small>
            <div className="studioPair">
              <label>
                {t("Profil adı", "Profile name")}
                <input
                  ref={labelRef}
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                {t("Sağlayıcı", "Provider")}
                <select
                  value={draft.name}
                  onChange={(e) => setDraft(presets[e.target.selectedIndex])}
                >
                  {presets.map((item, i) => (
                    <option key={item.name} value={item.name}>
                      {i === 5 ? t("Özel API", "Custom API") : item.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              API URL
              <input
                value={draft.url}
                maxLength={512}
                onChange={(e) => setDraft({ ...draft, url: e.target.value })}
              />
            </label>
            <label>
              Model
              <input
                value={draft.model}
                maxLength={150}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              />
            </label>
            <nav>
              <button type="button" onClick={add}>
                {editing
                  ? t("Güncelle", "Update")
                  : t("Profili ekle", "Add profile")}
              </button>
              {(editing || name) && (
                <button onClick={resetDraft}>
                  {t("Düzenlemeyi bırak", "Discard edit")}
                </button>
              )}
            </nav>
            {value.profiles.map((p) => (
              <nav key={p.label}>
                <button
                  aria-pressed={value.preferred === p.label}
                  onClick={() => update({ preferred: p.label })}
                >
                  {p.label} · {p.target.model}
                  {value.preferred === p.label && <Check />}
                </button>
                <button
                  onClick={() => {
                    setName(p.label);
                    setDraft(p.target);
                    edit(p.label);
                    labelRef.current?.focus();
                  }}
                >
                  {t("Düzenle", "Edit")}
                </button>
                <button
                  disabled={editing === p.label}
                  aria-label={t("Kaldır ", "Remove ") + p.label}
                  onClick={() =>
                    update({
                      routes: renameRoutes(p.label, ""),
                      profiles: value.profiles.filter((item) => item !== p),
                      preferred:
                        value.preferred === p.label ? "" : value.preferred,
                    })
                  }
                >
                  <Trash2 />
                </button>
              </nav>
            ))}
          </Tabs.Content>
          <Tabs.Content value="providers">
            <ProviderPanel
              initial={initial}
              tr={tr}
              value={value}
              update={update}
            />
          </Tabs.Content>
          <Tabs.Content value="input">
            <h2>{t("Mikrofon profili", "Microphone profile")}</h2>
            <nav>
              <button
                aria-pressed={v.profile === "desk"}
                onClick={() => voice({ profile: "desk" })}
              >
                <Mic />
                {t("Masa", "Desk")}
              </button>
              <button
                aria-pressed={v.profile === "headset"}
                onClick={() => voice({ profile: "headset" })}
              >
                <Headphones />
                {t("Kulaklık", "Headset")}
              </button>
            </nav>
            <label>
              {t("Giriş cihazı", "Input device")}
              <select
                value={mic.device}
                onChange={(e) => device({ device: e.target.value })}
              >
                <option value="">
                  {t("Sistem varsayılanı", "System default")}
                </option>
                {mic.device &&
                  !devices.some((d) => d.deviceId === mic.device) && (
                    <option value={mic.device}>
                      {t(
                        "Kayıtlı aygıt kullanılamıyor",
                        "Saved input unavailable",
                      )}
                    </option>
                  )}
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Mic " + (i + 1)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Konuşma eşiği", "Voice threshold")} ·{" "}
              {mic.threshold.toFixed(3)}
              <input
                type="range"
                min={0.003}
                max={0.15}
                step={0.001}
                value={mic.threshold}
                onChange={(e) => device({ threshold: e.target.valueAsNumber })}
              />
            </label>
            <label>
              {t("Duraklama", "Pause")} · {v.pause} ms
              <input
                type="range"
                min={350}
                max={1600}
                step={50}
                value={v.pause}
                onChange={(e) => voice({ pause: e.target.valueAsNumber })}
              />
            </label>
            <button onClick={calibrate}>
              {t("Ortamı ölç · 2 sn", "Calibrate noise · 2s")}
            </button>
            <small>
              {t(
                "Eşik ve duraklama sürekli dikte sırasında uygulanır.",
                "Threshold and pause apply in continuous dictation.",
              )}
            </small>
          </Tabs.Content>
          <Tabs.Content value="words">
            <h2>{t("Dikte ve sözlük", "Dictation and dictionary")}</h2>
            <label>
              {t(
                "Sürekli dikte için uyandırma sözü · İsteğe bağlı",
                "Wake phrase for continuous dictation · Optional",
              )}
              <input
                maxLength={40}
                value={v.wake}
                onChange={(e) => voice({ wake: e.target.value })}
              />
            </label>
            {toggle(
              t("Döküm süresini göster", "Show transcript latency"),
              v.timing,
              (timing) => voice({ timing }),
            )}
            <div className="studioPair">
              <label>
                {t("Konuşma dili", "Spoken language")}
                <select
                  value={value.recognition}
                  onChange={(e) =>
                    update({
                      recognition: e.target.value as Studio["recognition"],
                    })
                  }
                >
                  <option value="auto">
                    {t("Arayüz dili", "UI language")}
                  </option>
                  <option value="tr">Türkçe</option>
                  <option value="en">English</option>
                </select>
              </label>
              <label>
                {t("Noktalama", "Punctuation")}
                <select
                  value={v.mode}
                  onChange={(e) =>
                    voice({ mode: e.target.value as Voice["mode"] })
                  }
                >
                  <option value="command">{t("Komut", "Command")}</option>
                  <option value="prose">{t("Düz yazı", "Prose")}</option>
                  <option value="code">{t("Kod", "Code")}</option>
                </select>
              </label>
            </div>
            {toggle(
              t("Sürekli dikte", "Continuous dictation"),
              value.continuous,
              (continuous) => update({ continuous }),
            )}
            {toggle(
              t("Ara dökümü göster", "Show partial transcripts"),
              v.partial,
              (partial) => voice({ partial }),
            )}
            {toggle(
              t(
                "İngilizce teknik terimleri koru",
                "Preserve English technical terms",
              ),
              v.bilingual,
              (bilingual) => voice({ bilingual }),
            )}
            <label>
              {t(
                "Sözlük · Her satırda duyulan=yazılan",
                "Dictionary · One heard=written pair per line",
              )}
              <textarea
                value={v.dictionary}
                maxLength={2400}
                onChange={(e) => voice({ dictionary: e.target.value })}
              />
            </label>
            <label>
              {t("Komutlar · Kısa ifade=komut", "Aliases · Phrase=command")}
              <textarea
                value={v.aliases}
                maxLength={2400}
                onChange={(e) => voice({ aliases: e.target.value })}
              />
            </label>
          </Tabs.Content>
          <Tabs.Content value="speech">
            <h2>{t("Yerel seslendirme", "Local speech")}</h2>
            <label>
              <input
                type="checkbox"
                checked={value.quietMeetings}
                onChange={(e) => update({ quietMeetings: e.target.checked })}
              />
              {t(
                "Seslendirmeden önce pencere başlıklarını cihazda kontrol et. Görüşme algılanırsa veya kontrol yapılamazsa sessiz kal.",
                "Check window titles locally before playback. Stay silent during detected meetings or if the check is unavailable.",
              )}
            </label>
            <label>
              {t("Yanıt sesi", "Voice")}
              <select
                value={value.speechVoice}
                onChange={(e) => update({ speechVoice: e.target.value })}
              >
                <option value="">
                  {t("Arayüz diline göre", "Match UI language")}
                </option>
                {voices.map((s) => (
                  <option key={s.voiceURI} value={s.voiceURI}>
                    {s.name} · {s.lang}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Okuma hızı", "Speed")} · {v.pace.toFixed(2)}×
              <input
                type="range"
                min={0.65}
                max={1.7}
                step={0.05}
                value={v.pace}
                onChange={(e) => voice({ pace: e.target.valueAsNumber })}
              />
            </label>
            {toggle(
              t(
                "Konuşmaya başladığımda seslendirmeyi kes",
                "Interrupt speech when I speak",
              ),
              v.interrupt,
              (interrupt) => voice({ interrupt }),
            )}
            <label>
              {t(
                "Telaffuz · Kısaltma=okunuş",
                "Pronunciation · Term=spoken form",
              )}
              <textarea
                maxLength={2400}
                value={v.pronounce}
                onChange={(e) => voice({ pronounce: e.target.value })}
              />
            </label>
          </Tabs.Content>
          <Tabs.Content value="privacy">
            <SpacesPanel tr={tr} space={space} />
            <h2>{t("Veri paylaşımı", "Data sharing")}</h2>
            {toggle(
              t("Çevrimdışı kilit", "Offline lock"),
              value.offline,
              (offline) => update({ offline }),
            )}
            <small>
              {t(
                "Uzak model, indirme ve web gezinmesini engeller. Yerel model ve OCR çalışır.",
                "Blocks remote models, downloads and browsing. Local models and OCR remain available.",
              )}
            </small>
            {toggle(
              t(
                "Yerel komut geçmişi ve veri makbuzları",
                "Record local commands and transfer receipts",
              ),
              value.history,
              (history) => update({ history }),
            )}
            <small>
              {t(
                "Geçmişi kapatmak mevcut kayıtları silmez. Geçmişi Araçlar’dan, makbuzları Makbuzlar’dan temizle. Sıraya eklenen işler ayrıca saklanır.",
                "Disabling history preserves existing records. Clear logs under Tools and receipts under Receipts. Queued tasks are saved separately.",
              )}
            </small>
          </Tabs.Content>
          <Tabs.Content value="receipts">
            <ReceiptsPanel tr={tr} history={initial.history} />
          </Tabs.Content>
          <Tabs.Content value="style">
            <h2>{t("Okunabilirlik", "Readability")}</h2>
            {toggle(
              t("Büyük yazı", "Larger text"),
              value.largeText,
              (largeText) => update({ largeText }),
            )}
            {toggle(
              t("Hareketi azalt", "Reduce motion"),
              value.reduced,
              (reduced) => update({ reduced }),
            )}
            <h2>{t("Klavye kısayolları", "Keyboard shortcuts")}</h2>
            <small>
              Ctrl / ⌘ + K · {t("Komut alanı", "Focus command")}
              <br />
              Ctrl / ⌘ + , · {t("Ayarlar", "Settings")}
              <br />
              Ctrl / ⌘ + . · {t("Durdur", "Stop")}
            </small>
          </Tabs.Content>
        </fieldset>
      </Tabs.Root>
      <footer>
        <small role="status">{notice}</small>
        <aside />
        <button disabled={busy} onClick={close}>
          {t("Vazgeç", "Cancel")}
        </button>
        <button disabled={busy} className="primary" onClick={save}>
          <Check />
          {t("Kaydet", "Save")}
        </button>
      </footer>
    </section>
  );
}
