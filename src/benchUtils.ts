import { z } from "zod";
export const phrases = [
  "Bugün İstanbul’da hava nasıl?",
  "Saat on dört otuz için hatırlatıcı kur.",
  "Chrome’da önceki sekmeye geç.",
  "Ankara yerine İzmir yaz.",
  "Geçen hafta hazırladığım dosyayı bul.",
  "Toplantı notlarını üç maddede özetle.",
  "TypeScript projesinde yeni bir branch aç.",
  "Yarın öğleden sonra görüşebilir miyiz?",
  "Özgür, Şişli’deki müşteriyi aradı.",
  "Ekrandaki ikinci paragrafı yüksek sesle oku.",
];
function tokens(s: string) {
  return (
    s
      .normalize("NFC")
      .toLocaleLowerCase("tr")
      .replace(/[’']/gu, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}
export function distance(reference: string, actual: string) {
  const a = tokens(reference),
    b = tokens(actual);
  let prev = b.map((_, i) => i);
  prev.push(b.length);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++)
      row.push(
        Math.min(prev[j] + Number(a[i] !== b[j]), prev[j + 1] + 1, row[j] + 1),
      );
    prev = row;
  }
  return { errors: prev[b.length], words: a.length };
}

export const sampleSchema = z
  .object({
    file: z.string().regex(/^[a-zA-Z0-9_-]{1,80}\.wav$/i),
    accent: z.string().trim().min(1).max(64),
    condition: z.string().trim().min(1).max(40),
    reference: z
      .string()
      .trim()
      .min(1)
      .max(400)
      .refine((v) => tokens(v).length > 0),
  })
  .strict();
export const samplesSchema = z
  .array(sampleSchema)
  .min(1)
  .max(100)
  .refine(
    (rows) =>
      new Set(rows.map((v) => v.file.toLowerCase())).size === rows.length,
  );
export interface Scored {
  accent: string;
  condition: string;
  words: number;
  errors: number;
  ms: number;
  failed: boolean;
}
export function summarize(samples: Scored[]) {
  const grouped = new Map<string, Scored[]>();
  for (const row of samples) {
    const key = JSON.stringify([row.accent, row.condition]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  }
  return [...grouped.values()].map((rows) => {
    const total = rows.reduce((n, r) => n + r.words, 0),
      errors = rows.reduce((n, r) => n + r.errors, 0);
    return {
      accent: rows[0].accent,
      condition: rows[0].condition,
      count: rows.length,
      failed: rows.filter((r) => r.failed).length,
      wer: Number(((100 * errors) / total).toFixed(2)),
      correct: rows.filter((r) => !r.failed && r.errors === 0).length,
      meanMs: Math.round(rows.reduce((n, r) => n + r.ms, 0) / rows.length),
    };
  });
}
export function validateAudio(bytes: Uint8Array) {
  if (
    bytes.byteLength < 3244 ||
    bytes.byteLength > 1440044 ||
    bytes.byteLength % 2 !== 0
  )
    throw Error("Kayıt 0,1 ile 45 saniye arasında olmalı.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(4, true) !== bytes.length - 8 ||
    view.getUint32(8) !== 0x57415645 ||
    view.getUint32(12) !== 0x666d7420 ||
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint32(24, true) !== 16000 ||
    view.getUint32(28, true) !== 32000 ||
    view.getUint16(32, true) !== 2 ||
    view.getUint16(34, true) !== 16 ||
    view.getUint32(36) !== 0x64617461 ||
    view.getUint32(40, true) !== bytes.length - 44
  )
    throw Error("44 bayt başlıklı 16 kHz, tek kanallı PCM16 WAV gerekli.");
}
