import test from "node:test";
import assert from "node:assert/strict";
import {
  shiftedCalendar,
  folders,
  calendar,
  slots,
  busyPairs,
  csv,
  summarize,
  attachments,
  parseMail,
  emlDraft,
  conversation,
  parseChannels,
  channelTitle,
  followUp,
} from "../src/connectData.ts";
test("Takip görevi ve ekip kapsamlı kanal bilgisi", () => {
  const output = followUp(
    { messageId: "<task@example.org>", subject: "Örnek" },
    Date.UTC(2027, 2, 22, 9),
  );
  assert.match(output, /BEGIN:VTODO/);
  assert.match(output, /URL:mid:task%40example.org/);
  assert.match(output, /DUE:20270322T090000Z/);
  const slack = parseChannels([
    { id: "C1", name: "muhasebe", is_private: true },
  ]);
  const link = "https://test.slack.com/archives/C1/p104";
  assert.match(channelTitle(link, slack, "test.slack.com"), /Özel/);
  assert.match(channelTitle(link, slack, "other.slack.com"), /bilinmiyor/);
  const teams = parseChannels({
    value: [{ id: "19:a", displayName: "Ürün", membershipType: "shared" }],
  });
  assert.match(
    channelTitle(
      "https://teams.microsoft.com/l/message/19%3Aa/33?groupId=team",
      teams,
      "team",
    ),
    /Paylaşılan/,
  );
});
test("EML zincirinde referanslar, karar, alıcılar ve yanıt taslağı", async () => {
  const mail = (id, body, ref = "") => ({
    messageId: "<" + id + "@example.net>",
    references: ref,
    attachments: [],
    subject: "Ödeme belgesi ve sözleşme",
    text: body,
    date: "2027-01-0" + id + "T09:00:00Z",
  });
  const first = mail(1, "Karar verildi. Kim geliyor?");
  const follow = mail(2, "Karar değişti.\nGün ne zaman?", first.messageId);
  const next = mail(3, "Kaçta?", follow.messageId);
  const thread = conversation(
    [next, first, follow, mail(4, "Farklı zincir?")],
    first,
  );
  assert.equal(thread.messages.length, 3);
  assert.equal(thread.decision.decision, "Karar değişti.");
  assert.deepEqual(
    thread.questions.map((q) => q.question),
    ["Kaçta?"],
  );
  const draft = await emlDraft(
    ["a@example.org", "b@example.org"],
    "Dokuzda.",
    undefined,
    next,
  );
  const parsed = await parseMail(new TextEncoder().encode(draft));
  assert.equal(parsed.inReplyTo, next.messageId);
  assert.equal(parsed.subject, "Re: " + next.subject);
  assert.equal(parsed.to.length, 2);
  await assert.rejects(
    emlDraft(["a@example.org", "b@example.org\r\nCc: c@example.org"], "x"),
  );
});
test("TZID yaz saati geçişi ve katılımcı saatleri", () => {
  const from = Date.UTC(2027, 2, 22);
  const src = event(
    "zone",
    1,
    "CONFIRMED",
    "RRULE:FREQ=WEEKLY;COUNT=2",
  ).replaceAll(
    /(DTSTART|DTEND):20270104T(\d{6})Z/g,
    "$1;TZID=Europe/London:20270322T$2",
  );
  const items = calendar([src], from);
  assert.deepEqual(
    items.map((item) => item.start),
    [Date.UTC(2027, 2, 22, 9), Date.UTC(2027, 2, 29, 8)],
  );
  const zones = ["Europe/London@10-12", "Europe/Istanbul@13-17"];
  assert.equal(slots(items, zones, 0, from, 120)[0], Date.UTC(2027, 2, 22, 10));
  assert.deepEqual(slots(items, zones, 0, from, 150), []);
  assert.throws(() => slots(items, ["Europe/London@17-9"], 0, from));
  assert.throws(() =>
    calendar([src.replace("20270322T090000", "20270328T013000")], from),
  );
});
import { combine } from "../extension/read.js";
import { unzipSync } from "fflate";
test("Satır kimliği birleştirme ve çakışma reddi", () => {
  const first = combine(
    null,
    [
      ["Kimlik", "Ad"],
      ["101", "A"],
    ],
    1,
    1,
  );
  const joined = combine(
    first,
    [
      ["Kimlik", "Ad"],
      ["101", "A"],
      ["102", "B"],
    ],
    1,
    1,
  );
  assert.equal(joined.rows.length, 2);
  assert.throws(() =>
    combine(
      joined,
      [
        ["Kimlik", "Ad"],
        ["101", "B"],
      ],
      1,
      1,
    ),
  );
  assert.ok(csv([["=1+2", ";"]]).includes("'=1+2"));
});
const event = (id, seq, status = "CONFIRMED", rule = "") =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:" + id,
    "SEQUENCE:" + seq,
    "DTSTART:20270104T090000Z",
    "DTEND:20270104T100000Z",
    "SUMMARY:Örnek",
    "URL:https://example.org/" + seq,
    "STATUS:" + status,
    ...(rule ? [rule] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
test("İptal edilmiş davet, tekrarlanan seri, sürüm ve çakışma", () => {
  const from = Date.UTC(2027, 0, 4, 8);
  const list = calendar(
    [
      event("one", 1),
      event("one", 3),
      event("one", 2),
      event("two", 1),
      event("two", 2, "CANCELLED"),
      event("three", 1, "CONFIRMED", "RRULE:FREQ=WEEKLY;COUNT=2"),
    ],
    from,
  );
  assert.equal(list.length, 3);
  assert.equal(list[0].url, "https://example.org/3");
  assert.equal(busyPairs(list, 0).length, 1);
  const common = slots(list, ["Europe/London", "Europe/Istanbul"], 15, from);
  assert.equal(common.length, 3);
  assert.equal(
    slots(list, ["Europe/London", "Europe/Istanbul"], 0, from)[0],
    Date.UTC(2027, 0, 4, 10),
  );
  assert.equal(common[0], Date.UTC(2027, 0, 4, 10, 30));
  assert.equal(
    busyPairs([...list, { start: common[0], end: common[0] + 1800000 }], 15)
      .length,
    1,
  );
});
test("Serinin tekil iptal ve saat değişikliği diğer günleri etkilemez", () => {
  const from = Date.UTC(2027, 0, 4, 8);
  const source = event("r", 1, "CONFIRMED", "RRULE:FREQ=DAILY;COUNT=3");
  const cancel = event("r", 2, "CANCELLED", "RECURRENCE-ID:20270105T090000Z");
  const moved = event("r", 2, "CONFIRMED", "RECURRENCE-ID:20270106T090000Z")
    .replace("20270104T090000Z", "20270106T130000Z")
    .replace("20270104T100000Z", "20270106T140000Z");
  const list = calendar([source, cancel, moved], from);
  assert.deepEqual(
    list.map((e) => e.start),
    [Date.UTC(2027, 0, 4, 9), Date.UTC(2027, 0, 6, 13)],
  );
  assert.equal(list[1].url, "https://example.org/2");
});
test("Yerel EML alıcılar, ek uyarısı ve benzersiz ZIP", async () => {
  const mail = await parseMail(
    new TextEncoder().encode(
      "From: Ada <ada@example.org>\r\nTo: a@example.net\r\nCc: a@example.net\r\nSubject: Fatura\r\n\r\nEkte bilgi var. Karar nedir?",
    ),
  );
  assert.equal(summarize(mail).people.length, 2);
  assert.equal(summarize(mail).missing, true);
  assert.equal(summarize(mail).className, "Faturalar");
  mail.attachments = [
    { content: new Uint8Array([1, 2, 3]), filename: "../foo.txt" },
  ];
  const keys = Object.keys(unzipSync(await attachments([mail, mail])));
  assert.equal(keys.length, 1);
  assert.ok(!keys[0].includes("../"));
});

test("Yeni ICS kopyası saatleri kaydırır, hazırlık için ayrı yer açar", () => {
  const from = Date.UTC(2027, 0, 4, 8);
  const copy = calendar(
    [shiftedCalendar(calendar([event("one", 1)], from), 30, 15)],
    from,
  );
  assert.equal(copy.length, 2);
  assert.equal(copy[0].start, Date.UTC(2027, 0, 4, 9, 15));
  assert.equal(copy[1].end, Date.UTC(2027, 0, 4, 10, 30));
  const mail = { subject: "Invoice 3", attachments: [] };
  assert.ok(
    unzipSync(folders([mail], new Map([[mail, new Uint8Array([1])]])))[
      "Faturalar/ileti-1.eml"
    ],
  );
});

test("EML eki tek alıcıya eklenir, değişmiş veri tanınır", async () => {
  const { emlDraft, compareAttachment } = await import("../src/connectData.ts");
  const file = new File(["önce"], "özet.txt");
  const out = await parseMail(
    new TextEncoder().encode(await emlDraft("a@example.org", "Ekte", file)),
  );
  assert.equal(out.attachments.length, 1);
  assert.match(await compareAttachment(out, file), /birebir/);
  assert.match(
    await compareAttachment(out, new File(["sonra"], file.name)),
    /farklı/,
  );
  await assert.rejects(emlDraft("a@example.org\r\nBcc: b@example.org", "x"));
});

test("Özel VTIMEZONE ve tekrarlı kopya UTC anlarını ve seri bağını korur", () => {
  const from = Date.UTC(2027, 0, 4, 1);
  const source = event("custom", 1, "CONFIRMED", "RRULE:FREQ=DAILY;COUNT=3")
    .replaceAll(/(DTSTART|DTEND):(\d+T\d+)Z/g, "$1;TZID=Talon/Ofis:$2")
    .replace(
      "BEGIN:VEVENT",
      [
        "BEGIN:VTIMEZONE",
        "TZID:Talon/Ofis",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "TZOFFSETFROM:+0330",
        "TZOFFSETTO:+0330",
        "END:STANDARD",
        "END:VTIMEZONE",
        "BEGIN:VEVENT",
      ].join("\r\n"),
    );
  const entries = calendar([source], from);
  assert.equal(entries[0].start, Date.UTC(2027, 0, 4, 5, 30));
  assert.equal(entries.length, 3);
  const output = shiftedCalendar(entries, 10, 0);
  assert.match(output, /RDATE:/);
  const copy = calendar([output], from);
  assert.equal(new Set(copy.map((i) => i.series)).size, 1);
  assert.deepEqual(
    copy.map((i) => i.start),
    entries.map((i) => i.start + 600000),
  );
  assert.throws(() =>
    calendar([source.replace("TZID:Talon/Ofis", "TZID:Talon/Hatalı")], from),
  );
});
test("Ayın son günü ve sıralı hafta günü", () => {
  const from = Date.UTC(2027, 0, 1);
  for (const [rule, d] of [
    ["BYMONTHDAY=-1", 31],
    ["BYDAY=2TU", 12],
  ]) {
    const items = calendar(
      [event("custom", 1, "CONFIRMED", "RRULE:FREQ=MONTHLY;COUNT=3;" + rule)],
      from,
    );
    assert.ok(items.some((x) => x.start === Date.UTC(2027, 0, d, 9)));
  }
});
