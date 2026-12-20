import test from "node:test";
import assert from "node:assert/strict";
import { report } from "../src/records.ts";
import {
  mailFolder,
  zoneChanges,
  proposeMoves,
  shiftedCalendar,
  calendar,
  recipientInfo,
  busyPairs,
} from "../src/connectData.ts";
test("Aynı kurumda tek karakter, Türkçe harf ve yer değiştirme adayları", () => {
  const rows = ["Çağrı", "Cagri", "Çağır", "Çağrım", "Ece"].map((ad) => ({
    ad,
    kurum: "Örnek",
  }));
  const result = report(1, rows, []);
  for (const ad of ["Cagri", "Çağır", "Çağrım"])
    assert.ok(result.some((r) => r.ad === ad && r.aday === "Çağrı"));
  assert.ok(!result.some((r) => r.ad === "Ece"));
});
test("Kapalı kayıtlar, aynı sürümde alan farkı ve kaynak güncellemesi", () => {
  const ticket = { id: 1, açılış: "2026-01-01", hedefDakika: 60 };
  assert.equal(
    report(
      3,
      [ticket, { ...ticket, id: 2, durum: "Kapalı" }],
      [],
      "",
      Date.parse("2026-01-02"),
    ).length,
    1,
  );
  const row = { id: 123, sürüm: 1, ad: "A" };
  assert.equal(report(9, [row], [{ ...row, ad: "B" }])[0].alanlar, "ad");
  const order = {
    sipariş: "000",
    tarih: "2026-02-01",
    güncelleme: "2026-02-02",
  };
  assert.equal(
    report(7, [order], [], "000")[0].kaynakGüncellemesi,
    order.güncelleme,
  );
  assert.throws(() => report(6, [], [{ kod: "Y" }, { kod: "Y" }]));
});
test("Aynı adlı kişileri adres, kurum ve önceki iletilerle ayırt et", () => {
  const mails = ["X", "Y"].map((c) => ({
    from: { name: "Ada", address: "ada@" + c + ".org" },
    headers: [{ key: "organization", value: c + " Kurum" }],
    subject: "Konu " + c,
  }));
  const value = recipientInfo(mails, "ada@y.org");
  assert.match(value, /Y Kurum/);
  assert.doesNotMatch(value, /Konu X/);
});
test("Yaz saati değişimi, taşınabilir etkinlik ve hazırlık çakışması", () => {
  const now = Date.UTC(2026, 2, 2, 9);
  assert.equal(
    zoneChanges(["Europe/London@9-17", "Europe/Istanbul"], now).length,
    1,
  );
  const [fixed, ...moving] = ["X", "Y", "Z"].map((id) => ({
    id,
    series: id,
    title: id,
    start: now,
    end: now + 3600000,
    location: "Kat 3",
    url: "https://example.org/",
  }));
  const plan = proposeMoves(
    [fixed, ...moving],
    new Set(["Y", "Z"]),
    ["UTC"],
    15,
    now,
  );
  assert.equal(plan.length, 2);
  assert.equal(
    busyPairs([fixed, ...plan.map((p) => p.proposed)], 15).length,
    0,
  );
  const result = calendar(
    [
      shiftedCalendar(
        plan.map((p) => p.proposed),
        0,
        0,
      ),
    ],
    now,
  );
  assert.equal(result[0].location, "Kat 3");
  assert.equal(result[0].url, fixed.url);
});

test("Kişisel konu kurallarında çakışma ayrı tutulur", () => {
  assert.equal(
    mailFolder("İRSALİYE ve INVOICE", ["invoice", "irsaliye"]),
    "İncele",
  );
  assert.equal(
    mailFolder("Kargo hareketi", ["invoice", "irsaliye, kargo"]),
    "Teslimatlar",
  );
});
import { slots } from "../src/connectData.ts";
test("İki randevu arasında hazırlık ve yol payı korunur", () => {
  const from = Date.UTC(2027, 0, 4, 9);
  const fixed = [{ start: from, end: from + 3600000 }];
  assert.equal(slots(fixed, ["UTC"], 15, from)[0], from + 5400000);
  assert.equal(slots(fixed, ["UTC"], 0, from)[0], from + 3600000);
});
test("Aynı sürümde silinen ve eklenen alanlar ile yeni kayıtlar", () => {
  const fixed = { id: 1, sürüm: 2 };
  const list = report(
    9,
    [{ ...fixed, eski: null }],
    [
      { ...fixed, yeni: false },
      { id: 2, sürüm: 1 },
    ],
  );
  assert.equal(list[0].alanlar, "eski, yeni");
  assert.equal(list[1].sonuç, "Yalnız ikinci dosyada");
});
test("Tek iş için birden çok geçiş ayrı incelenir", () => {
  const rule = { id: 1, kaynak: "açık", hedef: "bitti" };
  const list = report(
    4,
    [{ id: 1, durum: "açık" }],
    [
      rule,
      { ...rule, hedef: "bekliyor", zorunlu: "neden" },
      { ...rule, kaynak: "yeni" },
    ],
  );
  assert.deepEqual(
    list.map((r) => r.sonuç),
    ["Plan hazır", "Eksik · neden", "Geçiş kapalı"],
  );
});
test("Fişlerde para birimi, geçersiz tarihler ve stok miktarı", () => {
  const row = { tarih: "2028-02-29", para: "TRY", tutar: 3 };
  assert.equal(report(8, [row], [{ ...row, para: "₺" }])[0].sonuç, "Eşleşti");
  assert.throws(() => report(8, [{ ...row, tarih: "2027-02-29" }], [row]));
  assert.throws(() => report(6, [{ kod: "A" }], [{ kod: "B", miktar: 4 }]));
  assert.equal(
    report(7, [{ sipariş: "1", tarih: row.tarih, güncelleme: "" }], [], "1")[0]
      .kaynakGüncellemesi,
    "Bildirilmedi",
  );
});
import { compareAttachment, report as parseTab } from "../src/connectData.ts";
test("Aynı adlı farklı ekler ve uzun tablo hücresi", async () => {
  const name = "belge.txt";
  const mail = {
    attachments: ["a", "b"].map((s) => ({
      filename: name,
      content: new TextEncoder().encode(s).buffer,
    })),
  };
  assert.match(
    await compareAttachment(mail, new File(["a"], name)),
    /Yalnız bazıları/,
  );
  const value = "ş".repeat(350);
  assert.equal(
    parseTab.parse({
      origin: "https://fixture.invalid",
      table: { meta: { titles: [] }, rows: [[value]] },
    }).table.rows[0][0],
    value,
  );
});
