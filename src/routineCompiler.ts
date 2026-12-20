import { z } from "zod";
import { plugin, tools, type Step } from "./flowState.ts";
import type { DeskRow } from "./desktopVoice";
const line = z
  .string()
  .trim()
  .max(160)
  .regex(/^[^\p{C}|]*$/u);
const action = z.enum(["göster", "bekle", "doğrula", "etkinleştir", "yaz"]);
export const named = z.strictObject({
  name: line.refine((s) => s.length > 0 && s.length <= 64),
  flow: plugin.optional(),
  title: line,
  app: line,
  script: z.string().max(4096),
});
export type Named = z.infer<typeof named>;
export interface Instruction {
  op: z.infer<typeof action>;
  name: string;
  role: string;
  group: string;
  value: string;
}
export const normalizeName = (value: string) =>
  value
    .trim()
    .replace(/\s+/gu, " ")
    .normalize("NFC")
    .toLocaleLowerCase("tr-TR");
const slot = /^\{\{([\p{L}][\p{L}_0-9]{0,31})\}\}$/u;
export function compile(raw: Named) {
  const plan = named.parse(raw);
  const fields = new Set<string>();
  function parseField(text: string) {
    const value = line.parse(text);
    const match = value.match(slot);
    if (match) fields.add(match[1]);
    else if (/[{}]/.test(value))
      throw "Değişkeni tek başına çift süslü parantez içinde yaz.";
    return value;
  }
  const instructions = plan.script
    .split(/\r?\n/)
    .filter((v) => v.trim())
    .map((source, i) => {
      const [verb, ...parts] = source.split("|").map((v) => v.trim());
      const result = action.safeParse(verb.toLocaleLowerCase("tr-TR"));
      if (!result.success || !parts[0] || parts.length > 4)
        throw "Geçersiz satır · " + (i + 1);
      const [name, role = "", group = "", value = ""] = parts.map(parseField);
      const op = result.data;
      if (op === "yaz" ? role !== "Edit" || !slot.test(value) : !!value)
        throw "Yazma için Edit ve metin değişkeni gerekli. Diğer adımlarda değer alanı boş olmalı.";
      return { op, name, role, group, value };
    });
  if (instructions.length && !plan.title) throw "Hedef pencereyi seç.";
  if (!instructions.length && !plan.flow) throw "En az bir adım ekle.";
  if (
    instructions.length + (plan.flow?.steps.length || 0) > 16 ||
    fields.size > 12
  )
    throw "En fazla 16 adım ve 12 değişken desteklenir.";
  const slots = /\{\{([\p{L}][\p{L}_0-9]{0,31})\}\}/gu;
  if (instructions.length) {
    if (/[{}]/u.test(plan.title.replace(slots, "")))
      throw "Pencere başlığındaki değişken geçersiz.";
    for (const match of plan.title.matchAll(slots)) fields.add(match[1]);
    if (fields.size > 12) throw "En fazla 12 değişken desteklenir.";
    parseField(plan.app);
  }
  for (const [i, item] of instructions.entries()) {
    if (
      item.op === "etkinleştir" &&
      !["bekle", "doğrula"].includes(instructions[i + 1]?.op)
    )
      throw "Etkinleştirmeden hemen sonra bekle veya doğrula adımı gerekli.";
  }
  const bind = (values: Map<string, string>) => {
    function read(input: string) {
      const key = input.match(slot)?.[1];
      if (!key) return input;
      const raw = values.get(key);
      if (!raw?.trim() || raw.length > 160 || /\p{C}/u.test(raw))
        throw "Değişken boş veya çok uzun · " + key;
      return raw;
    }
    return {
      title: instructions.length
        ? line.parse(plan.title.replace(slots, (token) => read(token)))
        : plan.title,
      app: read(plan.app),
      instructions: instructions.map(({ op, name, role, group, value }) => ({
        op,
        name: read(name),
        role: read(role),
        group: read(group),
        value: read(value),
      })),
    };
  };
  return { plan, instructions, fields: [...fields], bind };
}
export function findOne(rows: DeskRow[], step: Instruction) {
  const candidates = rows.filter(
    (r) =>
      normalizeName(r.name) === normalizeName(step.name) &&
      (!step.role || r.role === step.role) &&
      (!step.group ||
        normalizeName(r.details) ===
          normalizeName(r.role + " · " + step.group)),
  );
  if (candidates.length > 1)
    throw "Birden fazla hedef var. Rol veya grup adı ekle.";
  return candidates[0];
}
export function describe(plan: Named) {
  const { instructions } = compile(plan);
  const steps = (plan.flow?.steps ?? []).map(
    (s: Step) =>
      tools[s.tool] +
      { always: "", yes: " (evetse)", no: " (hayırsa)" }[s.when],
  );
  if (instructions.length) steps.push("Pencere · " + plan.title);
  return [
    ...steps,
    ...instructions.map((s) =>
      [s.op, s.name, s.role, s.group, s.value].filter(Boolean).join(" · "),
    ),
  ]
    .map((s, i) => i + 1 + ". " + s)
    .join("\n");
}
export function requiresHuman(label: string, rows: DeskRow[] = []) {
  const matches = (name: string) =>
    /(?:^|[^a-z0-9])(?:oturum aç(?:in|ma)?|giriş yap(?:in)?|şifre|parola|password|passcode|passkey|sign ?in|log ?in|kimlik doğrula(?:ma)?|doğrulama kodu|tek kullanimlik|iki adimli|verification code|security code|verify your identity|one time|authenticator|windows hello|captcha|2fa|mfa|otp|pin|kod girin|hesabinizi doğrulayin|verification required|enter code|anmelden|passwort|connexion|mot de passe|iniciar sesión|contraseña|accedi|verifica identità|войти|пароль)(?:$|[^a-z0-9])/u.test(
      normalizeName(name).replaceAll("ı", "i").replaceAll(/[-_]+/g, " "),
    );
  return matches(label) || rows.some((r) => matches(r.name));
}

export function loopGuard() {
  const seen: string[] = [];
  return (step: Instruction, rows: DeskRow[], index: number) => {
    const screen = rows
      .map((r) => [
        r.role,
        r.enabled,
        normalizeName(r.name).replace(/\d+/gu, "#"),
      ])
      .sort();
    const key = JSON.stringify([
      screen,
      step.op,
      step.name,
      step.group,
      step.role,
    ]);
    seen.push(key);
    for (let n = 1; n * 3 <= seen.length; n++) {
      const block = seen.slice(-n);
      if (
        block.every(
          (v, i) =>
            v === seen[seen.length - 2 * n + i] &&
            v === seen[seen.length - 3 * n + i],
        )
      )
        throw (
          "Aynı ekran ve işlem dizisi tekrarlandı. " +
          (index + 1) +
          ". adım durduruldu · " +
          step.op
        );
    }
  };
}
export function inferInstructions(first: string, second: string) {
  const parse = (script: string) =>
    compile({ name: "Örnek", app: "", title: "Örnek", script }).instructions;
  const a = parse(first),
    b = parse(second);
  if (a.length !== b.length)
    throw "İki örnekte aynı sayıda denetim adımı olmalı.";
  const fields = new Map<string, string>();
  function difference(x: string, y: string) {
    if (x === y) return x;
    if (!x || !y || /[{}]/u.test(x + y))
      throw "Boş alanı veya mevcut değişkeni otomatik eşleştiremiyorum.";
    const key = JSON.stringify([x, y]);
    if (!fields.has(key)) {
      let n = fields.size + 1;
      while (
        (first + second).includes("{{hedef" + n + "}}") ||
        Array.from(fields.values()).includes("{{hedef" + n + "}}")
      )
        n++;
      fields.set(key, "{{hedef" + n + "}}");
    }
    return fields.get(key)!;
  }
  const script = a
    .map((v, i) => {
      const w = b[i];
      if (v.op !== w.op || v.role !== w.role || v.value !== w.value)
        throw "Adımların eylemi, rolü ve yazma değişkeni aynı olmalı.";
      return [
        v.op,
        difference(v.name, w.name),
        v.role,
        difference(v.group, w.group),
        v.value,
      ]
        .join(" | ")
        .replace(/(?: \| )+$/u, "");
    })
    .join("\n");
  if (!fields.size) throw "Değişen hedef bulunamadı.";
  parse(script);
  return script;
}
export function observedInstruction(item: DeskRow, op: Instruction["op"]) {
  const group = item.details.split(" · ").slice(1).join(" · ");
  const role = item.role ?? "";
  if (
    !item.name ||
    !role ||
    /[{}|\p{C}]/u.test(item.name + role + group) ||
    requiresHuman(item.name, [item])
  )
    throw "Bu denetim kayda uygun değil.";
  if (op === "yaz" && role !== "Edit")
    throw "Yazma adımı için düzenlenebilir alan seç.";
  if (op === "etkinleştir" && role !== "Button")
    throw "Etkinleştirme için düğme seç.";
  return [
    op,
    line.parse(item.name),
    line.parse(role),
    line.parse(group),
    op === "yaz" ? "{{metin}}" : "",
  ]
    .join(" | ")
    .replace(/(?: \| )+$/u, "");
}
