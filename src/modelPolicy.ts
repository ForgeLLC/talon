export interface Policy {
  id: string;
  name: string;
  scopes: string[];
}
export interface ModelRequest {
  mode: string;
  messages: { role: string; content: string }[];
  screen?: unknown;
  localOnly?: boolean;
  brain?: { ticket: string; url: string; model: string; protocol: string };
  speechTicket?: string;
  audio?: string;
}
export function backupRequest(r: ModelRequest, b: Policy) {
  const last = r.messages.at(-1);
  if (
    r.brain ||
    r.localOnly ||
    r.mode !== "chat" ||
    last?.role !== "user" ||
    !b.scopes.includes("text") ||
    (r.audio && !b.scopes.includes("audio")) ||
    (r.screen && !b.scopes.includes("screen"))
  )
    return;
  return {
    mode: "chat",
    messages: b.scopes.includes("history") ? r.messages : [last],
    screen: r.screen,
    audio: r.audio,
  };
}
export function quote(
  audio: string,
  limits: { fee: number; minute: number; cap: number; used: number },
) {
  const size = Math.max(
    0,
    (audio.length / 4) * 3 -
      (audio.endsWith("==") ? 2 : audio.endsWith("=") ? 1 : 0) -
      44,
  );
  const cost =
    limits.fee +
    Number((BigInt(limits.minute) * BigInt(size) + 1919999n) / 1920000n);
  return {
    seconds: size / 32000,
    cost,
    blocked: limits.cap > 0 && cost + limits.used > limits.cap,
  };
}
export interface BillingLimits {
  fee: number;
  minute: number;
  cap: number;
  used: number;
  total: number;
  ceiling: number;
}
export function batchQuote(clips: string[], limits: BillingLimits) {
  const estimates = clips.map((clip) => quote(clip, limits));
  const cost = estimates.reduce((sum, item) => sum + item.cost, 0);
  const seconds = estimates.reduce((sum, item) => sum + item.seconds, 0);
  const reason =
    limits.ceiling > 0 && clips.length + limits.total > limits.ceiling
      ? "Profilin görev sınırı aşılır."
      : limits.cap > 0 && limits.used + cost > limits.cap
        ? "Profilin harcama tavanı aşılır."
        : "";
  return { cost, seconds, reason };
}

export function suggestions(ram: number, vram: number, available: number) {
  const models: [string, number][] = [
    ["Qwen2.5 0.5B", 0.5],
    ["Llama 3.2 1B", 1],
    ["Qwen2.5 3B", 3],
    ["Qwen2.5 7B", 7],
    ["Llama 3.1 8B", 8],
    ["Qwen2.5 14B", 14],
    ["Qwen2.5 32B", 32],
  ];
  const budget = Math.max(0, Math.min(available - 1, ram * 0.75));
  return models.flatMap(([name, params]) => {
    const gb = Math.ceil((params * 0.65 + 1.5) * 10) / 10;
    return gb <= budget
      ? [
          name +
            " · " +
            gb +
            " GiB · " +
            (vram * 0.8 >= gb ? "GPU adayı" : "CPU"),
        ]
      : [];
  });
}
