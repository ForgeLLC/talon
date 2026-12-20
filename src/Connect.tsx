import { ui } from "./locale";
import { copyLink } from "./copyLink";
import { useEffect, useState, useRef, useMemo } from "react";
import { Tabs } from "radix-ui";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import type { Email } from "postal-mime";
import type { Preferences } from "./preferences";
import {
  report,
  proposeMoves,
  zoneChanges,
  recipientInfo,
  shiftedCalendar,
  mailFolder,
  folders,
  calendar,
  slots,
  busyPairs,
  parseMail,
  compareAttachment,
  emlDraft,
  summarize,
  conversation,
  followUp,
  channelTitle,
  parseChannels,
  repliedIds,
  attachments,
  csv,
  type Entry,
} from "./connectData";

interface Props {
  prefs?: Preferences;
  onChange?: (value: Preferences) => void;
}
function save(name: string, content: BlobPart) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([content], { type: "application/octet-stream" }),
  );
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const local = (n: number) => new Date(n).toLocaleString("tr-TR");
function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
export function Mail() {
  const [invoice, invoiceRule] = useState("fatura, invoice"),
    [shipping, deliveryRule] = useState("teslimat, shipment, kargo");
  const request = useRef(0);
  const originals = useRef(new Map<Email, Uint8Array>());
  const [messages, setMessages] = useState<Email[]>([]),
    [index, choose] = useState(0),
    [attachment, attach] = useState<File>(),
    [draft, write] = useState(""),
    [recipients, select] = useState<string[]>([]),
    [error, tell] = useState(""),
    [until, wait] = useState(0),
    [reminders, remind] = useState(new Map<Email, number>()),
    [all, setAll] = useState(false),
    [team, setTeam] = useState(""),
    [directory, setDirectory] = useState<ReturnType<typeof parseChannels>>([]),
    [channel, setChannel] = useState("");
  const now = useClock(),
    mail = messages[index],
    summary = useMemo(() => mail && summarize(mail), [mail]),
    thread = useMemo(
      () => mail && conversation(messages, mail),
      [messages, mail],
    ),
    due = reminders.get(mail) || 0;
  const options = summary && (all ? summary.people : summary.direct);
  const selected =
    recipients.length > 0 &&
    recipients.length <= 60 &&
    recipients.every((address) => options?.some((p) => p.address === address));
  const link = mail?.messageId
    ? "mid:" + encodeURIComponent(mail.messageId.replace(/[<>]/g, ""))
    : "";
  const answered = useMemo(() => repliedIds(messages), [messages]);
  const replies = thread?.hasReply(mail);
  const missing = /(ekte|ekli|ekinde|attachment|attached)/iu.test(draft);
  const channels = useMemo(
    () =>
      (thread?.messages ?? [])
        .flatMap(
          (m) =>
            (m.text || "").match(
              /https:\/\/(?:[\w-]+\.slack\.com\/archives\/|teams\.microsoft\.com\/l\/message\/)[^\s<>"]+/gi,
            ) || [],
        )
        .slice(0, 50),
    [thread],
  );
  function reset() {
    attach(undefined);
    wait(0);
    select([]);
    write("");
    setAll(false);
    tell("");
    setChannel("");
  }
  async function load(files: File[], append = false) {
    const version = ++request.current;
    reset();
    const prior = append ? messages : [];
    try {
      if (
        !files.length ||
        prior.length + files.length > 60 ||
        files.reduce(
          (n, f) => n + f.size,
          append
            ? [...originals.current.values()].reduce(
                (n, b) => n + b.byteLength,
                0,
              )
            : 0,
        ) > 24000000
      )
        throw Error();
      const mail: Email[] = [...prior];
      const source = new Map<Email, Uint8Array>(
        append ? originals.current : undefined,
      );
      for (const file of files) {
        const bytes = await file.arrayBuffer();
        const item = await parseMail(bytes);
        if (item.messageId && mail.some((m) => m.messageId === item.messageId))
          continue;
        source.set(item, new Uint8Array(bytes));
        if (!item.from) throw Error();
        mail.push(item);
      }
      if (request.current !== version) return;
      if (!append) remind(new Map());
      choose(0);
      originals.current = source;
      setMessages(
        mail.sort(
          (a, b) => Date.parse(b.date || "") - Date.parse(a.date || ""),
        ),
      );
    } catch {
      tell("Göndereni olan en fazla 60 EML seç. Toplam sınır 24 MB.");
    }
  }
  return (
    <div className="grid gap-3">
      <label>
        {ui("Yerel yazışmalar · EML")}{" "}
        <input
          type="file"
          accept=".eml"
          multiple
          onChange={(e) => void load(Array.from(e.target.files || []))}
        />
      </label>
      {mail && summary && (
        <>
          <label>
            {ui("Yanıtları ekle · takipleri koru")}{" "}
            <input
              type="file"
              multiple
              accept=".eml"
              disabled={!!until}
              onChange={(e) =>
                void load(Array.from(e.target.files || []), true)
              }
            />
          </label>
          <label>
            {ui("İleti seç")}{" "}
            <select
              value={index}
              onChange={(e) => {
                reset();
                choose(Number(e.target.value));
              }}
            >
              {messages.map((m, i) => (
                <option key={i} value={i}>
                  {mailFolder(m.subject || "", [invoice, shipping])} ·{" "}
                  {m.subject || m.from?.address}
                </option>
              ))}
            </select>
          </label>
          <p>
            {mail.from?.address} · {mail.date}
          </p>
          <p>
            {ui("Zincirde")} {thread.messages.length}{" "}
            {ui("ileti · Son karar adayı ·")}{" "}
            {thread.decision
              ? [
                  thread.decision.mail.from?.address,
                  thread.decision.mail.date,
                  thread.decision.decision,
                ].join(" · ")
              : ui("Belirlenemedi")}
          </p>
          <p>{ui("İçe aktarılanlarda yanıt bağlantısı bulunmayan sorular")}</p>
          {thread.questions.map(({ question, mail: source }, i) => (
            <p key={i}>
              {source.from?.address} · {question}
            </p>
          ))}
          {[...reminders].map(
            ([source, deadline], i) =>
              deadline <= now &&
              !answered.has(source.messageId || "") && (
                <p key={i} role="status">
                  {ui("Takip zamanı geldi ·")}{" "}
                  {source.subject || source.from?.address}
                </p>
              ),
          )}
          <p>
            {ui("Ekler ·")} {summary.names.join(", ") || ui("Yok")}{" "}
            {summary.missing && ui(" · Metinde ekten söz ediliyor.")}
          </p>
          <button
            type="button"
            onClick={() =>
              void attachments(thread.messages)
                .then((data) => save("talon-ekler.zip", new Uint8Array(data)))
                .catch(() => tell("Desteklenen belge veya görsel eki yok."))
            }
          >
            {ui("Seçili zincirin benzersiz eklerini ZIP olarak kaydet")}{" "}
          </button>
          <details>
            <summary>{ui("Konu kuralları")}</summary>
            <label>
              {ui("Faturalar · virgülle ayır")}{" "}
              <input
                maxLength={250}
                value={invoice}
                onChange={(e) => invoiceRule(e.target.value)}
              />
            </label>
            <label>
              {ui("Teslimatlar · virgülle ayır")}{" "}
              <input
                maxLength={250}
                value={shipping}
                onChange={(e) => deliveryRule(e.target.value)}
              />
            </label>
            <p>{ui("İki kurala da uyan iletiler İncele klasörüne alınır.")}</p>
          </details>
          <button
            type="button"
            onClick={() => {
              if (
                confirm(
                  ui(
                    "Fatura ve teslimat başlıklarını ayrı klasörlere, kalanları Yazışmalar klasörüne kopyala? Kaynak dosyalar değişmez.",
                  ),
                )
              )
                save(
                  "sinifli-posta.zip",
                  new Uint8Array(
                    folders(messages, originals.current, [invoice, shipping]),
                  ),
                );
            }}
          >
            {ui("Konuya göre klasörlenmiş EML arşivini kaydet")}{" "}
          </button>
          {link && (
            <button
              type="button"
              onClick={() =>
                void copyLink(link)
                  .then(() => tell("İleti bağlantısı kopyalandı."))
                  .catch(() => tell(link))
              }
            >
              {ui("İleti bağlantısını kopyala")}{" "}
            </button>
          )}
          {channels.length > 0 && (
            <>
              <label>
                {ui("Ekip · Slack alan adı veya Teams grup kimliği")}{" "}
                <input
                  maxLength={180}
                  value={team}
                  onChange={(e) => {
                    setTeam(e.target.value.trim());
                    setDirectory([]);
                    setChannel("");
                  }}
                />
              </label>
              <label>
                {ui("Bu ekibin kanal listesi · Slack veya Teams JSON")}{" "}
                <input
                  key={team}
                  disabled={!team}
                  type="file"
                  accept=".json"
                  onChange={async (e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    setDirectory([]);
                    setChannel("");
                    if (!file) return;
                    try {
                      if (file.size > 2000000) throw Error();
                      const entries = parseChannels(
                        JSON.parse(await file.text()),
                      );
                      if (input.isConnected && input.files?.[0] === file)
                        setDirectory(entries);
                    } catch {
                      tell("En fazla 2 MB geçerli kanal listesi seç.");
                    }
                  }}
                />
              </label>
              <label>
                {ui("Ekip bağlantısı · görünürlüğü kaynakta denetle")}{" "}
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                >
                  <option value="">{ui("Kanal seç")}</option>
                  {channels.map((s, i) => (
                    <option key={i} value={s}>
                      {channelTitle(s, directory, team)} · {s}
                    </option>
                  ))}
                </select>
              </label>
              {channel && (
                <button
                  type="button"
                  onClick={() =>
                    void copyLink(channel).catch(() => tell(channel))
                  }
                >
                  {ui("Kanal bağlantısını kopyala")}{" "}
                </button>
              )}
            </>
          )}
          <label>
            {ui("Yanıt gelmezse hatırlat · panel açıkken")}{" "}
            <input
              type="datetime-local"
              value={
                due
                  ? new Date(due - new Date(due).getTimezoneOffset() * 60000)
                      .toISOString()
                      .slice(0, 16)
                  : ""
              }
              onChange={(e) => {
                const next = new Map(reminders);
                if (e.target.value) next.set(mail, Date.parse(e.target.value));
                else next.delete(mail);
                remind(next);
              }}
              key={index}
            />
          </label>
          <p role="status">
            {replies
              ? ui("İçe aktarılan iletilerde doğrudan yanıt bulundu.")
              : due > 0
                ? now >= due
                  ? ui("Takip zamanı geldi.")
                  : "Takip · " + local(due)
                : ""}
          </p>
          {!!due && link && (
            <button
              type="button"
              onClick={() => {
                try {
                  save("talon-takip.ics", followUp(mail, due));
                } catch {
                  tell("Geçerli bir ileti kimliği ve tarih gerekli.");
                }
              }}
            >
              {ui("İleti bağlantılı takip görevini kaydet")}{" "}
            </button>
          )}
          <label>
            {ui("Yanıt kapsamı")}{" "}
            <select
              value={all ? "all" : "direct"}
              disabled={!!until}
              onChange={(e) => {
                setAll(e.target.value === "all");
                select([]);
              }}
            >
              <option value="direct">{ui("Gönderene")}</option>
              <option value="all">{ui("Tüm katılımcıları göster")}</option>
            </select>
          </label>
          <p>
            {ui("Herkese yanıtta eklenen adresler ·")}{" "}
            {summary.people
              .filter(
                (p) =>
                  !summary.direct.some(
                    (q) => q.address.toLowerCase() === p.address.toLowerCase(),
                  ),
              )
              .map((p) => p.address)
              .join(", ") || ui("Yok")}
          </p>
          <fieldset disabled={!!until}>
            <legend>
              {ui("Taslak alıcıları ·")} {recipients.length} {ui("seçili")}
            </legend>
            {options.map((p) => (
              <label key={p.address}>
                <input
                  type="checkbox"
                  checked={recipients.includes(p.address)}
                  disabled={
                    recipients.length >= 60 && !recipients.includes(p.address)
                  }
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...recipients, p.address]
                        : recipients.filter((a) => a !== p.address),
                    )
                  }
                />
                {p.name} · {p.address} · {recipientInfo(messages, p.address)}
              </label>
            ))}
          </fieldset>
          <label>
            {ui("Yanıt taslağı")}{" "}
            <textarea
              value={draft}
              disabled={!!until}
              maxLength={12000}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <label>
            {ui("Yanıt eki · en fazla 8 MB")}{" "}
            <input
              key={index}
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.gif,.txt,.pdf,.csv,.docx,.xlsx,.pptx"
              disabled={!!until}
              onChange={(e) => attach(e.target.files?.[0])}
            />
          </label>
          {attachment && (
            <>
              <p>
                {attachment.name} · {local(attachment.lastModified)}
              </p>
              <button
                type="button"
                onClick={() =>
                  void compareAttachment(mail, attachment)
                    .then(tell)
                    .catch(() => tell("Dosya karşılaştırılamadı."))
                }
              >
                {ui("Gelen eki seçilen son sürümle karşılaştır")}{" "}
              </button>
            </>
          )}
          {missing && !attachment && (
            <p>
              {ui(
                "Ekten bahsettin. Taslak ek içermez, göndermeden önce doğru sürümü ekle.",
              )}{" "}
            </p>
          )}
          {!until ? (
            <button
              type="button"
              disabled={!selected || !draft.trim() || (missing && !attachment)}
              onClick={() => wait(Date.now() + 10000)}
            >
              {ui("Taslağı 10 saniye beklet")}{" "}
            </button>
          ) : (
            <>
              <button type="button" onClick={() => wait(0)}>
                {ui("Beklemeyi iptal et")}{" "}
              </button>
              {now >= until && selected ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void emlDraft(recipients, draft, attachment, mail)
                        .then((data) => {
                          save("yanit.eml", data);
                          wait(0);
                        })
                        .catch(() =>
                          tell(
                            "Taslak hazırlanamadı. Ek boyutunu ve türünü kontrol et.",
                          ),
                        )
                    }
                  >
                    {ui("EML taslağını kaydet")}{" "}
                  </button>
                  {!attachment && recipients.length === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        wait(0);
                        void invoke("open_mail_draft", {
                          recipient: recipients[0],
                          body: draft,
                        })
                          .then(() =>
                            tell("Taslak posta uygulamasına aktarıldı."),
                          )
                          .catch((e) =>
                            tell(
                              typeof e === "string" ? e : "Aktarım başarısız.",
                            ),
                          );
                      }}
                    >
                      {ui("Varsayılan posta uygulamasında aç")}{" "}
                    </button>
                  )}
                </>
              ) : (
                <p>
                  {Math.max(0, Math.ceil((until - now) / 1000))} {ui("saniye")}
                </p>
              )}
            </>
          )}
        </>
      )}
      <p role="status">{error}</p>
      <p>
        {ui(
          "Posta sunucusuna bağlanılmaz. Gönderim ve otomatik güncelleme yoktur. Sekme değiştiğinde taslak ve hatırlatma silinir.",
        )}{" "}
      </p>
    </div>
  );
}
export function Schedule() {
  const [movable, allowMove] = useState(new Set<string>()),
    [proposal, showPlan] = useState<ReturnType<typeof proposeMoves>>([]);
  const [items, put] = useState<Entry[]>([]),
    [zones, change] = useState(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
    [offset, shift] = useState(0),
    [duration, setDuration] = useState(30),
    [buffer, pad] = useState(15),
    [note, tell] = useState(""),
    [index, choose] = useState(0),
    [scope, limit] = useState("one"),
    [agenda, edit] = useState(""),
    [started, start] = useState(0),
    [completed, finish] = useState<number[]>([]);
  const now = useClock(),
    event = items[index];
  const related = event
    ? items.filter(
        (item) =>
          item.series === event.series &&
          (scope === "series" ||
            (scope === "next" && item.start >= event.start) ||
            item.id === event.id),
      )
    : [];
  const agendaRows = agenda
    .trim()
    .split("\n")
    .map((line) => {
      const [duration, ...name] = line.trim().split(" ");
      return { minutes: Number(duration), name: name.join(" ") };
    });
  let cursor = started;
  const calendarVersion = useRef(0);
  async function read(files: File[]) {
    const version = ++calendarVersion.current;
    allowMove(new Set());
    showPlan([]);
    put([]);
    choose(0);
    tell("");
    try {
      if (
        !files.length ||
        files.length > 15 ||
        files.reduce((n, f) => n + f.size, 0) > 1600000
      )
        throw Error();
      const loaded = calendar(
        await Promise.all(files.map((file) => file.text())),
      );
      if (version !== calendarVersion.current) return;
      put(loaded);
      if (!loaded.length) tell("31 gün içinde geçerli etkinlik yok.");
    } catch {
      if (version !== calendarVersion.current) return;
      tell(
        "Takvim ayrıştırılamadı. Saat dilimini ve seri kurallarını kontrol et. Belirsiz yaz saati geçişlerinde UTC kullan.",
      );
    }
  }
  return (
    <div className="grid gap-3">
      <label>
        {ui("Takvimler · ICS")}{" "}
        <input
          type="file"
          accept=".ics"
          multiple
          onChange={(e) => void read(Array.from(e.target.files || []))}
        />
      </label>
      <label>
        {ui(
          "Saat dilimleri ve çalışma saatleri · Europe/Istanbul@9-17, Europe/London@8-16",
        )}{" "}
        <input
          maxLength={320}
          value={zones}
          onChange={(e) => {
            change(e.target.value);
            tell("");
            showPlan([]);
          }}
        />
      </label>
      <label>
        {ui("Toplantı süresi · dakika")}{" "}
        <input
          type="number"
          min={1}
          max={720}
          value={duration}
          onChange={(e) => {
            setDuration(Number(e.target.value));
            tell("");
          }}
        />
      </label>
      <label>
        {ui("Hazırlık ve yol · dakika")}{" "}
        <input
          type="number"
          min={0}
          max={180}
          value={buffer}
          onChange={(e) => {
            tell("");
            pad(Math.max(0, Math.min(180, Number(e.target.value))));
            showPlan([]);
          }}
        />
      </label>
      <button
        type="button"
        onClick={() => {
          try {
            const names = zones.split(",").map((z) => z.trim());
            tell(
              slots(items, names, buffer, Date.now() + buffer * 60000, duration)
                .map((t) =>
                  names
                    .map(
                      (zone) =>
                        zone +
                        " " +
                        new Date(t).toLocaleString("tr-TR", {
                          timeZone: zone.split("@")[0],
                          timeZoneName: "shortOffset",
                        }),
                    )
                    .join(" · "),
                )
                .join("\n") || "Ortak aralık bulunamadı.",
            );
          } catch {
            tell(
              "Saat dilimlerini, çalışma saatlerini ve toplantı süresini kontrol et.",
            );
          }
        }}
      >
        {ui("Hafta içi üç ortak zaman bul")}{" "}
      </button>
      <p role="status" className="whitespace-pre-wrap">
        {note}
      </p>
      <button
        type="button"
        onClick={() => {
          try {
            tell(
              zoneChanges(zones.split(",").map((v) => v.trim())).join("\n") ||
                "31 gün içinde saat değişikliği yok.",
            );
          } catch {
            tell("Saat dilimlerini kontrol et.");
          }
        }}
      >
        {ui("Yaz saati geçişlerini göster")}{" "}
      </button>
      {busyPairs(items, buffer).map(([a, b]) => (
        <p key={a.id + b.id}>
          {ui("Çakışma ·")} {a.title} / {b.title} · {local(b.start)}
        </p>
      ))}
      {event && (
        <>
          <label>
            {ui("Etkinlik")}{" "}
            <select
              value={index}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {items.map((i, n) => (
                <option key={i.id} value={n}>
                  {local(i.start)} · {i.title}
                </option>
              ))}
            </select>
          </label>
          <p>{event.location || ui("Konum belirtilmemiş")}</p>
          <label>
            <input
              type="checkbox"
              checked={movable.has(event.id)}
              onChange={(e) => {
                const next = new Set(movable);
                if (e.target.checked) next.add(event.id);
                else next.delete(event.id);
                allowMove(next);
                showPlan([]);
              }}
            />
            {ui("Bu oturum taşınabilir")}{" "}
          </label>
          <button
            type="button"
            disabled={!movable.size}
            onClick={() => {
              try {
                showPlan(
                  proposeMoves(
                    items,
                    movable,
                    zones.split(",").map((s) => s.trim()),
                    buffer,
                  ),
                );
                tell("");
              } catch {
                showPlan([]);
                tell(
                  "Uygun zaman bulunamadı. En çok 30 oturum seç ve çalışma saatlerini kontrol et.",
                );
              }
            }}
          >
            {ui("Sabit randevuları koru ·")} {movable.size}{" "}
            {ui("oturumu planla")}{" "}
          </button>
          {proposal.map(({ old, proposed }) => (
            <p key={old.id}>
              {old.title} · {local(old.start)} → {local(proposed.start)}
            </p>
          ))}
          {!!proposal.length && (
            <button
              type="button"
              onClick={() =>
                save(
                  "talon-oneri.ics",
                  shiftedCalendar(
                    proposal.map((p) => p.proposed),
                    0,
                    buffer,
                  ),
                )
              }
            >
              {ui("Önerilen oturumların kopyasını kaydet")}{" "}
            </button>
          )}
          <p>
            {ui("Hazırlık başlangıcı ·")} {local(event.start - buffer * 60000)}
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                const names = zones.split(",").map((s) => s.trim());
                const length = Math.ceil((event.end - event.start) / 60000);
                const options = slots(
                  items.filter((item) => item !== event),
                  names,
                  buffer,
                  Date.now() + buffer * 60000,
                  length,
                ).filter((t) => t !== event.start);
                tell(
                  options.length
                    ? "Diğer randevular sabit · " +
                        options.map(local).join(" / ")
                    : "Alternatif zaman bulunamadı.",
                );
              } catch {
                tell(
                  "En fazla 12 saatlik bir oturum ve geçerli çalışma saatleri seç.",
                );
              }
            }}
          >
            {ui("Yalnızca bu oturumu taşımak için alternatif bul")}{" "}
          </button>
          {event.url && (
            <button
              type="button"
              onClick={() =>
                void copyLink(event.url).catch(() => tell(event.url))
              }
            >
              {ui("Davet bağlantısını kopyala ·")} {new URL(event.url).host}
            </button>
          )}
          <label>
            {ui("Değişiklik kapsamı")}{" "}
            <select value={scope} onChange={(e) => limit(e.target.value)}>
              <option value="one">{ui("Tek oturum")}</option>
              <option value="next">{ui("Bu ve sonraki")}</option>
              <option value="series">{ui("Tüm seri")}</option>
            </select>
          </label>
          <p>
            {ui("31 gün içinde")} {related.length}{" "}
            {ui("oturum etkilenir. Kaynak takvime yazılmaz.")}{" "}
          </p>
          <button
            type="button"
            onClick={() =>
              save(
                "hazirlik.csv",
                csv([
                  ["Etkinlik", "Hazırlık", "Başlangıç"],
                  ...related.map((item) => [
                    item.title,
                    local(item.start - buffer * 60000),
                    local(item.start),
                  ]),
                ]),
              )
            }
          >
            {ui("Hazırlık planını kaydet")}{" "}
          </button>
          <label>
            {ui("Seçilen oturumları kaydır · dakika")}{" "}
            <input
              type="number"
              value={offset}
              min={-10080}
              max={10080}
              onChange={(e) => shift(Number(e.target.value))}
            />
          </label>
          <p>
            {ui("Yeni saat ·")} {local(event.start + offset * 60000)}
            {ui(
              ". Kopya, davet göndermez. Aynı ad, konum, süre ve bağlantıdaki seri oturumları tek kayıtta gruplanır.",
            )}{" "}
          </p>
          <button
            type="button"
            disabled={!Number.isInteger(offset) || Math.abs(offset) > 10080}
            onClick={() => {
              try {
                save("yeni-plan.ics", shiftedCalendar(related, offset, buffer));
              } catch {
                tell("Tam dakika gir.");
              }
            }}
          >
            {ui("Yeni oturum ve hazırlık kayıtlarını ICS olarak kaydet")}{" "}
          </button>
        </>
      )}
      <label>
        {ui("Gündem · satır başına dakika ve konu")}{" "}
        <textarea
          disabled={!!started}
          maxLength={800}
          value={agenda}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button
        type="button"
        disabled={agendaRows.some(
          (row) =>
            !row.name ||
            !Number.isInteger(row.minutes) ||
            row.minutes < 1 ||
            row.minutes > 600,
        )}
        onClick={() => {
          finish([]);
          start(started ? 0 : Date.now());
        }}
      >
        {started ? ui("Zamanlayıcıyı durdur") : ui("Gündemi başlat")}
      </button>
      {!!started &&
        agendaRows.map((row, i) => {
          const begin = cursor;
          const planned = begin + row.minutes * 60000;
          cursor =
            completed[i] ??
            (i === completed.length ? Math.max(now, planned) : planned);
          return (
            <p key={i}>
              {row.name} · {local(begin)} ·{" "}
              {completed[i]
                ? "Bitti · " + local(completed[i])
                : i > completed.length
                  ? ui("Sırada")
                  : now >= planned
                    ? "Aşım · " + Math.floor((now - planned) / 1000) + " sn"
                    : Math.ceil((cursor - now) / 1000) + " sn"}
              {i === completed.length && (
                <button
                  type="button"
                  onClick={() => finish([...completed, Date.now()])}
                >
                  {ui("Maddeyi bitir")}{" "}
                </button>
              )}
              {i === agendaRows.length - 1 &&
                " · Tahmini bitiş " + local(cursor)}
            </p>
          );
        })}
    </div>
  );
}
function BrowserTools({ prefs, onChange }: Props) {
  const [info, set] = useState<z.infer<typeof report>>(),
    [status, tell] = useState(""),
    [windows, list] = useState<{ title: string; key: string }[]>([]),
    [target, select] = useState(""),
    [preview, show] = useState(""),
    [previewTarget, mark] = useState("");
  const [microphone, readMic] = useState("Belirsiz");
  useEffect(() => {
    function update() {
      readMic(
        document.querySelector(
          '[aria-label="Sürekli dinleme"][aria-pressed=true]',
        )
          ? "Sürekli dinleme açık"
          : document.querySelector(
                '[aria-label="Kaydı bitir"],.capsule.recording',
              )
            ? "Kayıtta"
            : document.querySelector('[aria-label="Sesli komut"]')
              ? "Kapalı"
              : "Belirsiz",
      );
    }
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      attributes: true,
      subtree: true,
      childList: true,
      attributeFilter: ["aria-label", "aria-pressed", "class"],
    });
    update();
    return () => observer.disconnect();
  }, []);
  const active = useRef(true);
  const [testing, test] = useState(false);
  const chosen = useRef("");
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function devices() {
    if (testing) return;
    test(true);
    const messages: string[] = [];
    for (const kind of ["audio", "video"] as const) {
      if (!active.current) break;
      const name = kind === "audio" ? "Mikrofon" : "Kamera";
      let stream: MediaStream | undefined;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ [kind]: true });
        const track = stream.getTracks().find((t) => t.kind === kind);
        if (!track || track.readyState !== "live" || !track.enabled)
          throw Error();
        const settings = track.getSettings();
        messages.push(
          name +
            " · " +
            track.label +
            " · " +
            (track.muted
              ? "Veri bekleniyor"
              : kind === "audio"
                ? settings.sampleRate
                  ? settings.sampleRate + " Hz"
                  : "Bağlı"
                : settings.width
                  ? settings.width + " × " + settings.height
                  : "Bağlı"),
        );
      } catch {
        messages.push(name + " bulunamadı ya da izin verilmedi.");
      } finally {
        stream?.getTracks().forEach((t) => t.stop());
      }
      if (active.current) tell(messages.join(" / "));
    }
    if (active.current) test(false);
  }
  return (
    <div className="grid gap-3">
      <p>
        {ui(
          "Chrome veya Edge uzantılarında geliştirici modunu açıp projenin extension klasörünü paketlenmemiş olarak yükle. Talon simgesinden sekmeyi seç, incele ve raporu indir.",
        )}{" "}
      </p>
      <label>
        {ui("Sekme raporu · JSON")}{" "}
        <input
          type="file"
          accept=".json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            set(undefined);
            try {
              if (!file || file.size > 4000000) throw Error();
              set(report.parse(JSON.parse(await file.text())));
              tell("");
            } catch {
              tell("Talon sekme raporu okunamadı.");
            }
          }}
        />
      </label>
      {info && (
        <>
          <strong>{info.origin}</strong>
          {info.fields?.map((f, i) => (
            <p key={i}>
              {f.label} · {f.format} ·{" "}
              {f.required ? ui("Zorunlu") : ui("İsteğe bağlı")} {f.error}
            </p>
          ))}
          {info.meeting && (
            <p>
              {ui("Talon mikrofonu ·")} {microphone}{" "}
              {ui("/ Rapor anındaki görüşme mikrofonu ·")} {info.meeting.mic} ·{" "}
              {info.meeting.controls.join(", ")}
              {info.meeting.capturedAt &&
                " · " + local(info.meeting.capturedAt)}
              {info.meeting.selected?.length
                ? " · " + info.meeting.selected.join(" · ")
                : ""}
              {info.meeting.media && " · " + info.meeting.media.join(" · ")}
              {info.meeting.devices && " · " + info.meeting.devices.join(" · ")}
            </p>
          )}
          {info.table && (
            <button
              type="button"
              onClick={() => {
                if (info.table)
                  save(
                    "tablo.csv",
                    csv([...info.table.meta.titles, ...info.table.rows]),
                  );
              }}
            >
              {info.table.rows.length} {ui("satırı CSV olarak kaydet")}{" "}
            </button>
          )}
        </>
      )}
      <button type="button" disabled={testing} onClick={() => void devices()}>
        {ui("Kamera ve mikrofonu anlık yerel dene")}{" "}
      </button>
      <button
        type="button"
        onClick={async () => {
          try {
            const ctx = new AudioContext();
            await ctx.resume();
            const gain = ctx.createGain(),
              osc = ctx.createOscillator();
            gain.gain.value = 0.04;
            osc.connect(gain).connect(ctx.destination);
            osc.onended = () => void ctx.close();
            osc.start();
            osc.stop(ctx.currentTime + 0.3);
          } catch {
            tell("Ses çıkışı kullanılamıyor.");
          }
        }}
      >
        {ui("Hoparlörden kısa test sesi çal")}{" "}
      </button>
      {prefs?.captureEnabled && onChange && (
        <>
          <button
            type="button"
            onClick={async () => {
              show("");
              chosen.current = "";
              select("");
              try {
                list(
                  (
                    await invoke<{ title: string; key: string }[]>("sources")
                  ).filter((s) => s.key.startsWith("w:")),
                );
              } catch {
                tell("Pencereler alınamadı.");
              }
            }}
          >
            {ui("Sunum pencerelerini listele")}{" "}
          </button>
          <label>
            {ui("Pencere")}{" "}
            <select
              value={target}
              onChange={(e) => {
                chosen.current = e.target.value;
                select(e.target.value);
                show("");
              }}
            >
              <option value="">{ui("Pencere seç")}</option>
              {windows.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!target}
            onClick={async () => {
              try {
                show(
                  (
                    await invoke<[string, string]>("inspect_frame", {
                      source: target,
                    })
                  )[0],
                );
                mark(target);
              } catch {
                tell("Önizleme alınamadı.");
              }
            }}
          >
            {ui("Yerel önizle")}{" "}
          </button>
          {preview && previewTarget === target && (
            <>
              <img
                alt={ui("Sunum önizlemesi")}
                className="max-w-full"
                src={"data:image/jpeg;base64," + preview}
              />
              <button
                type="button"
                onClick={async () => {
                  const original = windows.find((w) => w.key === target);
                  const latest = await invoke<{ key: string; title: string }[]>(
                    "sources",
                  ).catch(() => []);
                  if (
                    !active.current ||
                    chosen.current !== target ||
                    !original ||
                    !latest.some(
                      (w) => w.key === target && w.title === original.title,
                    )
                  ) {
                    show("");
                    tell("Pencere değişti. Listeyi yenileyip tekrar önizle.");
                    return;
                  }
                  onChange({
                    ...prefs,
                    screen: { ...prefs.screen, source: target },
                  });
                  show("");
                  tell("Talon için tek pencere seçildi. Ayarları kaydet.");
                }}
              >
                {ui("Bu pencereye kilitle")}{" "}
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{status}</p>
    </div>
  );
}
export default function Connect(props: Props) {
  const [key, reset] = useState(0);
  useEffect(() => {
    const clear = () => reset((i) => i + 1);
    window.addEventListener("talon-lock", clear);
    return () => window.removeEventListener("talon-lock", clear);
  }, []);
  return (
    <Tabs.Root
      key={key}
      defaultValue="web"
      className="grid gap-3 min-w-0 break-words"
    >
      <Tabs.List className="roleTabs" aria-label={ui("Bağlantı araçları")}>
        <Tabs.Trigger value="web">{ui("Tarayıcı")}</Tabs.Trigger>
        <Tabs.Trigger value="mail">{ui("Posta")}</Tabs.Trigger>
        <Tabs.Trigger value="calendar">{ui("Takvim")}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="web">
        <BrowserTools {...props} />
      </Tabs.Content>
      <Tabs.Content value="mail">
        <Mail />
      </Tabs.Content>
      <Tabs.Content value="calendar">
        <Schedule />
      </Tabs.Content>
    </Tabs.Root>
  );
}
