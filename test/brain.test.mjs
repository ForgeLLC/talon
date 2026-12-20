import test from "node:test";
import assert from "node:assert/strict";
import { pursue } from "../src/brain.ts";
import { decisionPrompt, decisions } from "../src/decision.ts";
import { guardedStream } from "../runtime/streamGuard.ts";
const row = (name) => ({
  name,
  role: "TabItem",
  id: name,
  enabled: true,
  details: name,
});
const fixture = () => {
  const state = { rows: [row("Genel")], count: 0, turns: 0, cancel: false };
  const port = {
    read: async () => state.rows,
    plan: async () =>
      JSON.stringify({
        action: "select",
        index: 0,
        reason: "Ayarları göster",
        expected: state.turns++ ? "Ses" : "Görünüm",
      }),
    show: async () => {},
    approve: () => true,
    apply: async (_, verify) => {
      state.count++;
      state.rows = [row(state.count === 1 ? "Görünüm" : "Ses")];
      await verify();
    },
    check: () => {
      if (state.cancel) throw "İptal";
    },
    note: () => {},
    delay: async () => {},
  };
  return {
    state,
    port,
    run: (preview = false) => pursue("Sesi bul", "Ses", preview, port),
  };
};
test("İki turdan sonra bağımsız başarı kanıtı yürütmeyi keser", async () => {
  const f = fixture();
  assert.match(await f.run(), /doğrulandı/);
  assert.equal(f.state.count, 2);
  assert.match(await f.run(), /doğrulandı/);
  assert.equal(f.state.turns, 2);
});
test("Rehber adım göndermez", async () => {
  const f = fixture();
  assert.match(await f.run(true), /Önizleme/);
  assert.equal(f.state.count, 0);
});
test("Onay sırasında değişen hedef reddedilir", async () => {
  const f = fixture();
  f.port.approve = () => {
    f.state.rows[0] = { ...row("Genel"), details: "Yeni belge" };
    return true;
  };
  await assert.rejects(f.run());
  assert.equal(f.state.count, 0);
});
test("Planlama sırasında amaç gerçekleşirse ikinci eylem yok", async () => {
  const f = fixture();
  const plan = f.port.plan;
  f.port.plan = () => {
    f.state.rows.push(row("Ses"));
    return plan();
  };
  assert.match(await f.run(), /doğrulandı/);
  assert.equal(f.state.count, 0);
});
test("Geç yanıt, kimlik ekranı ve belirsiz seçim yürütülmez", async () => {
  for (const kind of ["cancel", "auth", "duplicate", "protocol"]) {
    const f = fixture();
    if (kind === "cancel")
      f.port.show = async () => {
        f.state.cancel = true;
      };
    if (kind === "auth") f.state.rows.push(row("Password"));
    if (kind === "duplicate") f.state.rows.push(row("Genel"));
    if (kind === "protocol") f.port.plan = async () => '{"action":"exec"}';
    await assert.rejects(f.run());
    assert.equal(f.state.count, 0);
  }
});
test("Doğrulanmayan sonuçta tek gönderim", async () => {
  const f = fixture();
  f.port.apply = async (_, verify) => {
    f.state.count++;
    await verify();
  };
  await assert.rejects(f.run());
  assert.equal(f.state.count, 1);
});
test("Aynı karede ters sıradaki kararlar ve eksik kimlik", () => {
  const q = ["Bir", "İki", "Üç"].map((question) => ({
    question,
    kind: "score",
    choices: [],
  }));
  assert.match(decisionPrompt(q), /q2/);
  const rows = [2, 1, 0].map((value) => ({
    value,
    id: "q" + value,
    evidence: "test",
    confidence: 0.8,
  }));
  assert.deepEqual(
    decisions(q, JSON.stringify(rows)).map((r) => r.value),
    [0, 1, 2],
  );
  rows[0].id = "q0";
  assert.throws(() => decisions(q, JSON.stringify(rows)));
});
test("Akış kimliğinde aynı kayıt birleştirilir, çelişen içerik durur", async () => {
  const part = "id: 9\ndata: bir\n\n";
  const stream = (s) =>
    guardedStream(
      new Response(s, { headers: { "content-type": "text/event-stream" } }),
    ).text();
  assert.equal(await stream(part + part), part);
  await assert.rejects(stream(part + part.replace("bir", "iki")));
  assert.equal(
    await stream("data: A\n\ndata: A\n\n"),
    "data: A\n\ndata: A\n\n",
  );
});
import { prepareCommand, finishCommand } from "../src/commands.ts";
test("Geçici sesli komut değişince eski plan kullanılmaz", () => {
  const draft = prepareCommand("aşağı kaydır");
  assert.equal(finishCommand("aşağı kaydır.", draft), draft);
  assert.equal(finishCommand("aşağı kaydırma", draft), undefined);
  assert.equal(finishCommand("yukarı kaydır", draft).navigation, "up");
  assert.equal(
    finishCommand("gönderme", prepareCommand("not defteri aç")),
    undefined,
  );
});
test("Hedef erken gelirse askıdaki plan iptal edilir", async () => {
  const f = fixture();
  let stopped = 0;
  f.port.plan = () => {
    f.state.rows.push(row("Ses"));
    return new Promise(() => {});
  };
  f.port.stopPlan = () => stopped++;
  assert.match(await f.run(), /doğrulandı/);
  assert.equal(stopped, 1);
  assert.equal(f.state.count, 0);
});
import {brainDestination} from "../src/commands.ts";
import {parseDecision} from "../src/brain.ts";
import {parseVisual} from "../src/visualBrainFlow.ts";
test("Yalnız açık Türkçe istek karar panelini açar",()=>{
 assert.equal(brainDestination("Talon, karar döngüsünü aç."),"plan");
 assert.equal(brainDestination("Görsel rehberi aç"),"visual");
 assert.equal(brainDestination("Görsel rehberi açma"),undefined)
});
test("Araç gerektirmeyen metin planı sınırları",()=>{
 assert.equal(parseDecision("SELECT|0|Ses|Ayarlar").index,0);
 assert.equal(parseDecision("HANDOFF|Kullanıcı seçsin").action,"handoff");
 assert.throws(()=>parseDecision("SELECT|80|Ses|Ayarlar"));
 assert.throws(()=>parseDecision("SELECT|0|Ses|Ayarlar\nSELECT|1|Dosya|Aç"));
 assert.equal(parseVisual("LINE|Ses|Ayarlar",{image:false,steps:[]}).name,"Ses");
 assert.throws(()=>parseVisual("POINT|1|0.2|Ses|Ayarlar",{image:true,steps:[]}))
});
