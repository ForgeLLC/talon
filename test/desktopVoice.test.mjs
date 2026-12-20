import test from "node:test";
import assert from "node:assert/strict";
import {
  matches,
  nextDeskRow,
  translate,
  searchNames,
} from "../src/desktopVoice.ts";
const rows = Array.from({ length: 8 }, (_, i) => ({
  name: "üç nokta",
  role: "Button",
  x: (i % 2) * 100,
  y: Math.floor(i / 2) * 40,
  id: i + "",
  details: "",
}));
test("Önceki hedefin sütununda göreli satır, çakışmada dur", () => {
  assert.equal(nextDeskRow(rows, "0", 3)?.id, "6");
  assert.equal(nextDeskRow(rows, "3", -1)?.id, "1");
  assert.equal(nextDeskRow(rows, "3", 5), undefined);
  assert.equal(
    nextDeskRow([...rows, { ...rows[0], id: "duplicate" }], "0", 2),
    undefined,
  );
  assert.equal(
    nextDeskRow([...rows, { ...rows[4], id: "x" }], "0", 2),
    undefined,
  );
});
test("Sağdaki düğmeyi ikinci satırda bul", () => {
  assert.equal(
    matches(rows, "ikinci satırın en sağındaki üç nokta")[0].id,
    "3",
  );
  assert.equal(translate("Save"), "kaydet");
  assert.equal(translate("&Save As…"), "farklı kaydet");
  assert.equal(translate("E&xport as PDF…\tCtrl+E"), "pdf olarak dışa aktar");
  assert.deepEqual(searchNames("Gezinti ağacı"), [
    "gezinti ağaci",
    "navigation tree",
    "tree view",
  ]);
  assert.deepEqual(searchNames("Kaydet"), ["kaydet", "save"]);
  assert.equal(
    matches(
      [...rows, { ...rows[3], id: "ambiguous" }],
      "ikinci satırın en sağındaki üç nokta",
    ).length,
    2,
  );
});

test("Grup, Türkçe alan ve çevrilmiş menü başlığı", () => {
  const fields = ["Shipping", "Billing"].map((name, i) => ({
    ...rows[i],
    role: "Edit",
    name: "City",
    details: "Edit · " + name,
  }));
  assert.deepEqual(matches(fields, "Teslimat şehri"), [fields[0]]);
  assert.deepEqual(matches(fields, "Fatura şehri"), [fields[1]]);
  assert.deepEqual(searchNames("Farklı Kaydet"), ["farkli kaydet", "save as"]);
  assert.equal(translate("&Select All\tCtrl+A"), "tümünü seç");
});

test("Pencere dönüşü doğru alanı ve aralığı kullanır, başarısız geçişi kaydetmez", async () => {
  const { desktopVoice, selectDeskWindow } =
    await import("../src/desktopVoice.ts");
  const calls = [];
  const prior = globalThis.window;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (command, data) => {
        assert.equal(command, "desk");
        calls.push(data);
        if (data.op === "bookmark" && data.arg === "A")
          return {
            note: "Alan konumu alındı.",
            rows: [
              { id: "fieldA", name: "Adres", details: "Edit", range: "22,3,8" },
            ],
          };
        if (data.op === "activate")
          return {
            note:
              data.arg === "C" ? "Odak elle verilmeli." : "Pencere seçildi.",
            rows: [],
          };
        return { note: "Tamam", rows: [] };
      },
    },
  };
  try {
    await selectDeskWindow("A");
    await selectDeskWindow("B", true);
    assert.equal(await selectDeskWindow("C", true), "Odak elle verilmeli.");
    await desktopVoice("Önceki pencereye dön");
    const request = calls.at(-1);
    assert.equal(request.op, "focus");
    assert.equal(request.arg, "A");
    assert.deepEqual(JSON.parse(request.param), {
      id: "fieldA",
      range: "22,3,8",
    });
  } finally {
    if (prior) globalThis.window = prior;
    else delete globalThis.window;
  }
});
test("Ölçek değişimi, sütun ve etiket eşleşmesi", async () => {
  const { iconDifference } = await import("../src/desktopVoice.ts");
  assert.equal(
    iconDifference("1".repeat(240) + "/" + "0".repeat(240), "0".repeat(240)),
    0,
  );
  assert.equal(iconDifference("", "1"), 999);
  assert.equal(
    matches(rows, "ikinci satırın soldan ikinci sütunundaki üç nokta")[0]?.id,
    "3",
  );
  assert.deepEqual(searchNames("Gezinti bölmesi"), [
    "gezinti bölmesi",
    "navigation pane",
  ]);
});
test("Dikte onayı iptal edilirse yazmaz ve aralık yalnız alan kimliğine gider", async () => {
  const { desktopVoice, rememberField, writeDictation } =
    await import("../src/desktopVoice.ts");
  const calls = [];
  const w = globalThis.window,
    c = globalThis.confirm;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args) => {
        calls.push(args);
        return {
          note: "Tamam",
          rows: [
            {
              id: "F",
              role: "Edit",
              enabled: true,
              name: "Yazı",
              details: "Edit",
            },
          ],
        };
      },
    },
  };
  try {
    rememberField("Belge", "F");
    globalThis.confirm = () => false;
    assert.match(await writeDictation("pencereyi kapat"), /iptal/);
    assert.ok(!calls.some((v) => v.op === "write"));
    globalThis.confirm = () => true;
    await desktopVoice("Alanda ikinci paragraftan başlığın sonuna kadar seç");
    assert.equal(JSON.parse(calls.at(-1).param).range, "P:2:heading");
  } finally {
    globalThis.window = w;
    globalThis.confirm = c;
  }
});
