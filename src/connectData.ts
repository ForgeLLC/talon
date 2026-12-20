import ICAL from "ical.js";
import PostalMime, { type Email, type Address } from "postal-mime";
import { zipSync } from "fflate";
import { z } from "zod";

export const report = z.object({
  origin: z.url().max(2048),
  table: z
    .object({
      meta: z.object({
        titles: z.array(z.array(z.string().max(4000)).max(50)).max(10),
      }),
      rows: z.array(z.array(z.string().max(4000)).max(50)).max(3000),
    })
    .optional(),
  meeting: z
    .object({
      mic: z.enum(["Açık", "Sessiz", "Belirsiz"]),
      capturedAt: z.number().int().min(0).max(8640000000000000).optional(),
      selected: z.array(z.string().max(400)).max(3).optional(),
      media: z.array(z.string().max(120)).max(3).optional(),
      devices: z.array(z.string().max(80)).max(3).optional(),
      controls: z.array(z.string().max(400)).max(6),
    })
    .optional(),
  fields: z
    .array(
      z.object({
        label: z.string().max(120),
        required: z.boolean(),
        format: z.string().max(160),
        error: z.string().max(400),
      }),
    )
    .max(120)
    .optional(),
});
export function addresses(items: (Address | undefined)[]) {
  const all = items.flatMap((item) => item?.group ?? (item ? [item] : []));
  return [
    ...new Map(
      all
        .filter((item) => z.email().safeParse(item.address).success)
        .map((item) => [item.address.toLowerCase(), item]),
    ).values(),
  ];
}
export function summarize(mail: Email) {
  const people = addresses([
    mail.from,
    ...(mail.replyTo ?? []),
    ...(mail.to ?? []),
    ...(mail.cc ?? []),
  ]);
  const direct = addresses(mail.replyTo?.length ? mail.replyTo : [mail.from]);
  const body = mail.text?.slice(0, 60000) || "";
  const lines = body
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line) && line.trim())
    .slice(0, 500);
  const names = mail.attachments.map((a) => a.filename || "İsimsiz");
  const className = /fatura|invoice/iu.test(mail.subject || "")
    ? "Faturalar"
    : /teslimat|shipment|kargo/iu.test(mail.subject || "")
      ? "Teslimatlar"
      : "Yazışmalar";
  const missing =
    /(?:ekte|ekli|ekinde|attached|attachment)\b/iu.test(body) && !names.length;
  return {
    people,
    direct,
    names,
    className,
    missing,
    questions: lines.filter((l) => l.includes("?")).slice(-8),
    decision: lines
      .reverse()
      .find(
        (l) => !l.includes("?") && /karar|onaylandı|agreed|approved/iu.test(l),
      ),
  };
}
function messageIds(value?: string) {
  return value?.match(/<[\x21-\x3B\x3D\x3F-\x7E]{1,250}>/g)?.slice(-40) ?? [];
}
export function conversation(messages: Email[], selected: Email) {
  const records = messages.map((mail) => ({
    mail,
    ids: [
      ...messageIds(mail.messageId),
      ...messageIds(mail.references),
      ...messageIds(mail.inReplyTo),
    ],
    parents: [...messageIds(mail.references), ...messageIds(mail.inReplyTo)],
  }));
  const members = new Set([selected]),
    ids = new Set<string>();
  for (let n = 0; n <= records.length; n++) {
    const size = ids.size;
    for (const row of records) {
      if (members.has(row.mail) || row.ids.some((id) => ids.has(id))) {
        members.add(row.mail);
        row.ids.forEach((id) => ids.add(id));
      }
    }
    if (size === ids.size) break;
  }
  const ordered = records
    .filter((row) => members.has(row.mail))
    .sort(
      (a, b) =>
        (Date.parse(b.mail.date || "") || 0) -
        (Date.parse(a.mail.date || "") || 0),
    );
  const hasReply = (mail: Email) =>
    ordered.some(
      (row) => row.mail !== mail && row.parents.includes(mail.messageId || ""),
    );
  const summaries = ordered.map(({ mail }) => ({ mail, ...summarize(mail) }));
  return {
    messages: ordered.map((row) => row.mail),
    hasReply,
    decision: summaries.find((row) => row.decision),
    questions: summaries
      .flatMap((row) =>
        !hasReply(row.mail)
          ? row.questions.map((question) => ({ question, mail: row.mail }))
          : [],
      )
      .slice(0, 20),
  };
}
export function repliedIds(messages: Email[]) {
  return new Set(
    messages.flatMap((mail) => [
      ...messageIds(mail.references),
      ...messageIds(mail.inReplyTo),
    ]),
  );
}
export function followUp(mail: Email, due: number) {
  const id = messageIds(mail.messageId)[0];
  if (!id || !Number.isFinite(due) || due <= 0) throw Error();
  const root = new ICAL.Component("vcalendar");
  root.addPropertyWithValue("version", "2.0");
  root.addPropertyWithValue("prodid", "-//Talon//Takip//TR");
  const task = new ICAL.Component("vtodo");
  task.addPropertyWithValue("uid", crypto.randomUUID() + "@talon.local");
  task.addPropertyWithValue("dtstamp", ICAL.Time.fromJSDate(new Date(), true));
  task.addPropertyWithValue("due", ICAL.Time.fromJSDate(new Date(due), true));
  task.addPropertyWithValue(
    "summary",
    "Yanıtı kontrol et · " +
      (mail.subject || "İleti").replace(/[\r\n]/g, " ").slice(0, 240),
  );
  task.addPropertyWithValue(
    "url",
    "mid:" + encodeURIComponent(id.slice(1, -1)),
  );
  root.addSubcomponent(task);
  return root.toString();
}
const channelList = z
  .array(
    z.object({
      id: z.string().min(1).max(320),
      name: z.string().min(1).max(180).optional(),
      displayName: z.string().min(1).max(180).optional(),
      is_private: z.boolean().optional(),
      membershipType: z
        .enum(["standard", "private", "shared", "unknownFutureValue"])
        .optional(),
    }),
  )
  .max(4000);
export function parseChannels(data: unknown) {
  const list = z
    .union([channelList, z.object({ value: channelList })])
    .parse(data);
  return Array.isArray(list) ? list : list.value;
}
export function channelTitle(
  link: string,
  channels: ReturnType<typeof parseChannels>,
  team: string,
) {
  const url = new URL(link);
  const slack = url.hostname.endsWith(".slack.com");
  const raw = url.pathname.split("/")[slack ? 2 : 3];
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return "Geçersiz bağlantı";
  }
  const source = slack
    ? url.hostname
    : url.searchParams.get("groupId") || "Teams";
  const matches = channels.filter((channel) => channel.id === id);
  if (
    matches.length !== 1 ||
    !team ||
    source === "Teams" ||
    team.toLowerCase() !== source.toLowerCase()
  )
    return source + " · " + id + " · Görünürlük bilinmiyor";
  const c = matches[0];
  const visibility = slack
    ? c.is_private === true
      ? "Özel"
      : c.is_private === false
        ? "Açık"
        : "Bilinmiyor"
    : c.membershipType === "private"
      ? "Özel"
      : c.membershipType === "standard"
        ? "Standart"
        : c.membershipType === "shared"
          ? "Paylaşılan"
          : "Bilinmiyor";
  return [source, c.name || c.displayName || id, visibility].join(" · ");
}
export const parseMail = async (input: ArrayBuffer) =>
  new PostalMime({ maxNestingDepth: 12, maxHeadersSize: 128000 }).parse(input);
export async function attachments(messages: Email[]) {
  const seen = new Set<string>(),
    files: Record<string, Uint8Array> = Object.create(null);
  const safe = (value: string) =>
    value.replace(/[^a-zA-Z0-9_@.-]/g, "_").slice(0, 92);
  for (const mail of messages) {
    const owner = safe(mail.from?.address || "anonim");
    const day =
      mail.date && Number.isFinite(Date.parse(mail.date))
        ? new Date(mail.date).toISOString().slice(0, 10)
        : "tarihsiz";
    for (const item of mail.attachments) {
      if (typeof item.content === "string") throw Error();
      const data = new Uint8Array(item.content);
      const key = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
      ).join("-");
      if (seen.has(key)) continue;
      const name = safe(item.filename || "isimsiz").replace(/[.]+$/g, "");
      if (
        !/\.(?:jpg|jpeg|png|webp|gif|txt|pdf|csv|docx|xlsx|pptx)$/i.test(name)
      )
        continue;
      seen.add(key);
      files["posta-" + owner + "/" + day + "/" + seen.size + "-" + name] = data;
    }
  }
  if (!seen.size) throw Error();
  return zipSync(files, { level: 0 });
}

export interface Entry {
  id: string;
  title: string;
  start: number;
  end: number;
  url: string;
  series: string;
  location?: string;
}
const safeUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
};
function clockFor(property: ICAL.Property | null) {
  const zone = property?.getParameter("tzid");
  if (!zone) return (date: ICAL.Time) => date.toJSDate().getTime();
  if (typeof zone !== "string") throw Error();
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    const root = property?.parent.parent;
    const zones = root
      ?.getAllSubcomponents("vtimezone")
      .filter((z) => z.getFirstPropertyValue("tzid") === zone);
    if (zones?.length !== 1) throw Error("Saat dilimi tanımsız.");
    const transitions = zones[0].getAllSubcomponents();
    if (
      !transitions.length ||
      transitions.length > 16 ||
      transitions.some((t) => {
        const onset = t.getFirstPropertyValue("dtstart");
        return (
          !["standard", "daylight"].includes(t.name) ||
          !(onset instanceof ICAL.Time) ||
          onset.year < 1800 ||
          !t.hasProperty("tzoffsetfrom") ||
          !t.hasProperty("tzoffsetto") ||
          t.getAllProperties("rrule").length > 1 ||
          t
            .getAllProperties("rrule")
            .some(
              (r) =>
                !/^FREQ=YEARLY(?:;(?:BYMONTH=\d{1,2}|BYDAY=-?[1-5]?[A-Z]{2}|BYMONTHDAY=-?\d{1,2}|UNTIL=\d{8}T\d{6}Z))*$/.test(
                  String(r.getFirstValue()),
                ),
            )
        );
      })
    )
      throw Error("Yerel saat dilimi tanımı desteklenmiyor.");
    const custom = root?.getTimeZoneByID(zone);
    if (!custom) throw Error("Saat dilimi okunamadı.");
    return (date: ICAL.Time) => {
      if (date.year < 1800 || date.year > 2200)
        throw Error("Tarih kapsam dışında.");
      const wall = Date.UTC(
        date.year,
        date.month - 1,
        date.day,
        date.hour,
        date.minute,
        date.second,
      );
      const offsets = new Set(
        [-1, 0, 1].map((d) =>
          custom.utcOffset(
            ICAL.Time.fromJSDate(new Date(wall + 86400000 * d), true),
          ),
        ),
      );
      const candidates = Array.from(offsets)
        .map((off) => wall - off * 1000)
        .filter((t) => {
          const converted = ICAL.Time.fromJSDate(
            new Date(t),
            true,
          ).convertToZone(custom);
          return (
            Date.UTC(
              converted.year,
              converted.month - 1,
              converted.day,
              converted.hour,
              converted.minute,
              converted.second,
            ) === wall
          );
        });
      if (candidates.length !== 1) throw Error("Yerel saat geçişi belirsiz.");
      return candidates[0];
    };
  }
  const local = (instant: number) => {
    const fields = Object.fromEntries(
      clock.formatToParts(instant).map((p) => [p.type, Number(p.value)]),
    );
    return Date.UTC(
      fields.year,
      fields.month - 1,
      fields.day,
      fields.hour,
      fields.minute,
      fields.second,
    );
  };
  return (date: ICAL.Time) => {
    const wall = Date.UTC(
      date.year,
      date.month - 1,
      date.day,
      date.hour,
      date.minute,
      date.second,
    );
    const offsets = new Set(
      [wall - 86400000, wall, wall + 86400000].map((t) => local(t) - t),
    );
    const matches = [...offsets]
      .map((offset) => wall - offset)
      .filter((t) => local(t) === wall);
    if (matches.length !== 1) throw Error("Saat dilimi geçişi belirsiz.");
    return matches[0];
  };
}
export function calendar(texts: string[], from = Date.now()) {
  const latest = new Map<
    string,
    {
      event: ICAL.Component;
      seq: number;
      cancel: boolean;
      updated: number;
      id: string;
      occurrence: number | null;
    }
  >();
  for (const text of texts) {
    const root = new ICAL.Component(ICAL.parse(text));
    if (root.name !== "vcalendar") throw Error();
    for (const event of root.getAllSubcomponents("vevent")) {
      const id = String(event.getFirstPropertyValue("uid") || "");
      const recurrence = event.getFirstProperty("recurrence-id");
      if (!id || recurrence?.getParameter("range")) throw Error();
      const instance = recurrence?.getFirstValue();
      if (recurrence && !(instance instanceof ICAL.Time)) throw Error();
      const occurrence =
        instance instanceof ICAL.Time ? clockFor(recurrence)(instance) : null;
      const key = JSON.stringify([id, occurrence]);
      const seq = Number(event.getFirstPropertyValue("sequence") || 0);
      const updated =
        Date.parse(String(event.getFirstPropertyValue("dtstamp") || "")) || 0;
      const old = latest.get(key);
      const cancel =
        event.getFirstPropertyValue("status") === "CANCELLED" ||
        root.getFirstPropertyValue("method") === "CANCEL";
      if (
        !old ||
        old.seq < seq ||
        (old.seq === seq &&
          (updated > old.updated ||
            (updated === old.updated && (cancel || !old.cancel))))
      )
        latest.set(key, { event, seq, cancel, updated, id, occurrence });
    }
  }
  const items: Entry[] = [];
  for (const { event, cancel, id, occurrence } of latest.values()) {
    if (cancel) continue;
    if (occurrence !== null) {
      const series = latest.get(JSON.stringify([id, null]));
      if (!series || event.hasProperty("rrule")) throw Error();
      if (series.cancel) continue;
    }
    const ev = new ICAL.Event(event, { exceptions: [] });
    const begin = event.getFirstProperty("dtstart");
    const finish = event.getFirstProperty("dtend");
    if (!begin) throw Error();
    const startTime = clockFor(begin);
    const endTime = finish ? clockFor(finish) : startTime;
    const stop = from + 31 * 86400000;
    const url = safeUrl(
      String(
        event.getFirstPropertyValue("url") ||
          ev.description?.match(/https:\/\/[^\s<>]+/i)?.[0] ||
          "",
      ),
    );
    const add = (start: number, end: number) => {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
        throw Error();
      if (end > from && start < stop)
        items.push({
          id: id + "#" + (occurrence ?? start),
          title: ev.summary || "Etkinlik",
          start,
          end,
          url,
          series: id,
          location: String(event.getFirstPropertyValue("location") ?? "").slice(
            0,
            240,
          ),
        });
      if (items.length > 1000) throw Error();
    };
    if (!ev.isRecurring()) {
      add(startTime(ev.startDate), endTime(ev.endDate));
      continue;
    }
    if (
      event.getAllProperties("rrule").length > 1 ||
      (event.hasProperty("rrule") &&
        !/^(?:FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)|(?:INTERVAL|COUNT)=\d{1,4}|UNTIL=[0-9TZ]+|BYDAY=(?:-?[1-5]?[A-Z]{2},?){1,7}|BYMONTHDAY=-?(?:[1-9]|[12]\d|3[01])|BYMONTH=(?:[1-9]|1[012])|WKST=[A-Z]{2})(?:;(?:FREQ=(?:DAILY|WEEKLY|MONTHLY|YEARLY)|(?:INTERVAL|COUNT)=[1-9]\d{0,3}|UNTIL=[0-9TZ]+|BYDAY=(?:-?[1-5]?[A-Z]{2},?){1,7}|BYMONTHDAY=-?(?:[1-9]|[12]\d|3[01])|BYMONTH=(?:[1-9]|1[012])|WKST=[A-Z]{2}))*$/.test(
          String(event.getFirstPropertyValue("rrule")),
        ))
    )
      throw Error();
    if (!event.hasProperty("rrule") && event.hasProperty("rdate")) {
      const first = startTime(ev.startDate);
      const included = new Set([first]);
      const excluded = new Set<number>();
      for (const name of ["rdate", "exdate"]) {
        for (const property of event.getAllProperties(name)) {
          const stamp = clockFor(property);
          for (const value of property.getValues()) {
            if (!(value instanceof ICAL.Time))
              throw Error("Tekrar tarihi geçersiz.");
            (name === "rdate" ? included : excluded).add(stamp(value));
          }
          if (included.size + excluded.size > 2000)
            throw Error("Tekrar sınırı.");
        }
      }
      for (const date of included) {
        if (!excluded.has(date) && !latest.has(JSON.stringify([id, date])))
          add(date, date + endTime(ev.endDate) - first);
      }
      continue;
    }
    const iter = ev.iterator();
    for (let n = 0; ; n++) {
      if (n > 2000) throw Error();
      const date = iter.next();
      if (!date || startTime(date) >= stop) break;
      if (latest.has(JSON.stringify([id, startTime(date)]))) continue;
      const detail = ev.getOccurrenceDetails(date);
      add(startTime(detail.startDate), endTime(detail.endDate));
    }
  }
  return items.sort((a, b) => a.start - b.start);
}
export function slots(
  items: Entry[],
  zones: string[],
  buffer: number,
  from = Date.now(),
  duration = 30,
) {
  if (
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > 720 ||
    !zones.length ||
    zones.length > 10 ||
    !Number.isInteger(buffer) ||
    buffer < 0 ||
    buffer > 180
  )
    throw Error();
  const output: number[] = [];
  const clocks = zones.map((value) => {
    const match = /^([^@\s]+)(?:@(\d{1,2})-(\d{1,2}))?$/.exec(value);
    if (!match) throw Error();
    const [, timeZone, begin = "9", end = "17"] = match;
    if (+begin >= +end || +end > 24) throw Error();
    return {
      begin: +begin,
      end: +end,
      clock: new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hourCycle: "h23",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    };
  });
  for (
    let t = Math.ceil(from / 1800000) * 1800000;
    t < from + 21 * 86400000 && output.length < 3;
    t += 1800000
  ) {
    if (
      items.some(
        (e) =>
          t - buffer * 60000 < e.end &&
          t + duration * 60000 > e.start - buffer * 60000,
      )
    )
      continue;
    if (
      clocks.every(({ clock, begin, end }) =>
        [t, t + duration * 60000 - 1].every((v) => {
          const match = /^(Mon|Tue|Wed|Thu|Fri).*?(\d{2}):\d{2}$/.exec(
            clock.format(v),
          );
          return match && +match[2] >= begin && +match[2] < end;
        }),
      )
    )
      output.push(t);
  }
  return output;
}
export function busyPairs(items: Entry[], buffer: number) {
  const sorted = [...items].sort((a, b) => a.start - b.start);
  const result: Entry[][] = [];
  for (let i = 0; i < sorted.length && result.length < 24; i++) {
    for (let j = i + 1; j < sorted.length && result.length < 24; j++) {
      if (sorted[j].start - buffer * 60000 >= sorted[i].end) break;
      result.push([sorted[i], sorted[j]]);
    }
  }
  return result;
}
export function csv(rows: string[][]) {
  return (
    "\ufeff" +
    rows
      .map((row) =>
        row
          .map(
            (value) =>
              '"' +
              (/^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" : "") +
              value.replaceAll('"', '""') +
              '"',
          )
          .join(";"),
      )
      .join("\r\n")
  );
}

export function shiftedCalendar(
  items: Entry[],
  minutes: number,
  buffer: number,
) {
  if (
    !items.length ||
    !Number.isInteger(minutes) ||
    Math.abs(minutes) > 10080 ||
    !Number.isInteger(buffer) ||
    buffer < 0 ||
    buffer > 180
  )
    throw Error();
  const root = new ICAL.Component("vcalendar");
  root.addPropertyWithValue("version", "2.0");
  root.addPropertyWithValue("prodid", "-//Talon//Plan//TR");
  const groups = new Map<string, ICAL.Event>();
  function add(title: string, start: number, end: number, source?: Entry) {
    const key = source?.series
      ? JSON.stringify([
          source.series,
          title,
          source.url,
          source.location,
          end - start,
        ])
      : null;
    const existing = key && groups.get(key);
    if (existing) {
      existing.component.addPropertyWithValue(
        "rdate",
        ICAL.Time.fromJSDate(new Date(start), true),
      );
      return;
    }
    const e = new ICAL.Event();
    e.uid = crypto.randomUUID() + "@talon.local";
    e.summary = title.replace(/[\r\n]/g, " ").slice(0, 250);
    if (source?.location) e.location = source.location.replace(/[\r\n]/g, " ");
    if (source?.url && safeUrl(source.url))
      e.component.addPropertyWithValue("url", safeUrl(source.url));
    e.startDate = ICAL.Time.fromJSDate(new Date(start), true);
    e.endDate = ICAL.Time.fromJSDate(new Date(end), true);
    e.component.addPropertyWithValue(
      "dtstamp",
      ICAL.Time.now().convertToZone(ICAL.Timezone.utcTimezone),
    );
    if (key) groups.set(key, e);
    root.addSubcomponent(e.component);
  }
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    const start = item.start + minutes * 60000;
    if (buffer) add("Hazırlık · " + item.title, start - buffer * 60000, start);
    add(item.title, start, item.end + minutes * 60000, item);
  }
  return root.toString();
}
export function mailFolder(subject: string, rules: string[]) {
  const lower = (s: string) =>
    s.toLocaleLowerCase("tr-TR").replaceAll("ı", "i").trim();
  const haystack = lower(subject.slice(0, 1000));
  const matches = rules.map((value) =>
    value
      .slice(0, 250)
      .split(",")
      .map(lower)
      .some((word) => word && haystack.includes(word)),
  );
  return matches[0] && matches[1]
    ? "İncele"
    : matches[0]
      ? "Faturalar"
      : matches[1]
        ? "Teslimatlar"
        : "Yazışmalar";
}
export function folders(
  messages: Email[],
  source: Map<Email, Uint8Array>,
  rules?: string[],
) {
  const files: Record<string, Uint8Array> = Object.create(null);
  messages.forEach((mail, i) => {
    const bytes = source.get(mail);
    if (!bytes) throw Error();
    files[
      (rules
        ? mailFolder(mail.subject || "", rules)
        : summarize(mail).className) +
        "/ileti-" +
        (i + 1) +
        ".eml"
    ] = bytes;
  });
  return zipSync(files, { level: 0 });
}

export async function compareAttachment(mail: Email, file: File) {
  if (!file.size || file.size > 24000000) throw Error();
  const candidates = mail.attachments.filter(
    (a) =>
      a.filename?.toLocaleLowerCase("tr-TR") ===
      file.name.toLocaleLowerCase("tr-TR"),
  );
  if (!candidates.length) return "Bu adla ek yok.";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const equal = candidates.filter(
    (item) =>
      typeof item.content !== "string" &&
      new Uint8Array(item.content).length === bytes.length &&
      new Uint8Array(item.content).every((v, i) => v === bytes[i]),
  ).length;
  if (equal > 0 && equal < candidates.length)
    return "Aynı adla farklı ekler var. Yalnız bazıları seçtiğin sürümle aynı.";
  return equal > 0
    ? "Seçtiğin sürüm ekle birebir aynı."
    : "Aynı isimli ek farklı bir sürüm.";
}
export async function emlDraft(
  recipient: string | string[],
  text: string,
  file?: File,
  reply?: Email,
) {
  const recipients = z
    .array(z.email().max(254))
    .min(1)
    .max(60)
    .parse(Array.isArray(recipient) ? recipient : [recipient]);
  if (text.length > 12000 || !text.trim()) throw Error();
  let head =
    "X-Unsent: 1\r\nTo: " +
    recipients.join(",\r\n ") +
    "\r\nMIME-Version: 1.0\r\n";
  if (reply) {
    const parent = messageIds(reply.messageId)[0];
    if (parent) {
      const refs = [...new Set([...messageIds(reply.references), parent])];
      head +=
        "In-Reply-To: " +
        parent +
        "\r\nReferences: " +
        refs.join("\r\n ") +
        "\r\n";
    }
    const subject = (reply.subject ?? "")
      .replace(/[\x00-\x1F\x7F]/g, " ")
      .trim()
      .slice(0, 300);
    if (subject) {
      const words =
        (/^re:/i.test(subject) ? subject : "Re: " + subject).match(
          /.{1,11}/gu,
        ) ?? [];
      head +=
        "Subject: " +
        words
          .map(
            (word) => "=?UTF-8?B?" + b64(new TextEncoder().encode(word)) + "?=",
          )
          .join("\r\n ") +
        "\r\n";
    }
  }
  function b64(data: Uint8Array) {
    let raw = "";
    for (let i = 0; i < data.length; i += 8192)
      raw += String.fromCharCode(...data.subarray(i, i + 8192));
    return (
      btoa(raw)
        .match(/.{1,76}/g)
        ?.join("\r\n") || ""
    );
  }
  const body =
    "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
    b64(new TextEncoder().encode(text));
  if (!file) return head + body;
  if (
    !file.size ||
    file.size > 8000000 ||
    !/^[^\x00-\x1F\x7F]{1,160}\.(?:jpg|jpeg|png|webp|gif|txt|pdf|csv|docx|xlsx|pptx)$/i.test(
      file.name,
    )
  )
    throw Error();
  const boundary = crypto.randomUUID();
  return (
    head +
    'Content-Type: multipart/mixed; boundary="' +
    boundary +
    '"\r\n\r\n--' +
    boundary +
    "\r\n" +
    body +
    "\r\n--" +
    boundary +
    "\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename*=UTF-8''" +
    encodeURIComponent(file.name).replaceAll("'", "%27") +
    "\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
    b64(new Uint8Array(await file.arrayBuffer())) +
    "\r\n--" +
    boundary +
    "--\r\n"
  );
}

export function proposeMoves(
  items: Entry[],
  movable: Set<string>,
  zones: string[],
  buffer: number,
  now = Date.now(),
) {
  const selected = items.filter((e) => movable.has(e.id));
  if (!selected.length || selected.length > 30) throw Error();
  const fixed = items.filter((e) => !movable.has(e.id));
  const result: { old: Entry; proposed: Entry }[] = [];
  for (const old of selected) {
    const duration = Math.ceil((old.end - old.start) / 60000);
    const from = Math.max(now + buffer * 60000, old.start);
    const suggestion = slots(fixed, zones, buffer, from, duration).find(
      (t) => t !== old.start && t + duration * 60000 <= now + 31 * 86400000,
    );
    if (suggestion === undefined) throw Error();
    const proposed = {
      ...old,
      start: suggestion,
      end: suggestion + old.end - old.start,
    };
    fixed.push(proposed);
    result.push({ old, proposed });
  }
  return result;
}

export function zoneChanges(zones: string[], from = Date.now()) {
  if (zones.length > 10) throw Error();
  return zones.flatMap((value) => {
    const timeZone = value.split("@")[0];
    const clock = new Intl.DateTimeFormat("tr-TR", {
      timeZone,
      timeZoneName: "longOffset",
      dateStyle: undefined,
      hour: "2-digit",
      minute: "2-digit",
      month: "numeric",
      day: "numeric",
    });
    const offset = (t: number) =>
      clock.formatToParts(t).find((part) => part.type === "timeZoneName")
        ?.value;
    let previous = offset(from);
    const result: string[] = [];
    for (let i = 1; i <= 31; i++) {
      const end = from + i * 86400000;
      const current = offset(end);
      if (current !== previous) {
        let left = end - 86400000,
          right = end;
        while (right - left > 1000) {
          const middle = Math.floor((left + right) / 2);
          if (offset(middle) === previous) left = middle;
          else right = middle;
        }
        result.push(
          timeZone +
            " · " +
            clock.format(right - 60000) +
            " → " +
            clock.format(right),
        );
      }
      previous = current;
    }
    return result;
  });
}
export function recipientInfo(messages: Email[], address: string) {
  const sent = messages
    .filter((m) => m.from?.address?.toLowerCase() === address.toLowerCase())
    .sort(
      (a, b) =>
        (Date.parse(b.date ?? "") || 0) - (Date.parse(a.date ?? "") || 0),
    );
  const org = sent
    .map((m) => m.headers?.find((h) => h.key === "organization")?.value)
    .find(Boolean);
  return [
    org?.slice(0, 120) || address.split("@")[1],
    sent.length + " ileti",
    sent[0]?.subject?.slice(0, 90),
    sent[0]?.date,
  ]
    .filter(Boolean)
    .join(" · ");
}
