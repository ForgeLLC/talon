const services = new Map([
  ["api.openai.com", "openai"],
  ["api.anthropic.com", "anthropic"],
  ["generativelanguage.googleapis.com", "gemini"],
  ["api.mistral.ai", "mistral"],
  ["api.elevenlabs.io", "elevenlabs"],
  ["api.deepgram.com", "deepgram"],
  ["sync.assemblyai.com", "assemblyai"],
  ["api.together.xyz", "together"],
  ["api.telnyx.com", "telnyx"],
  ["api.groq.com", "groq"],
  ["ollama.com", "ollama"],
]);
export function serviceMark(endpoint: string): string {
  try {
    const u = new URL(endpoint);
    if (u.username || u.password || !["http:", "https:"].includes(u.protocol))
      return "";
    if (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) {
      if (u.port === "11434") return "ollama";
      if (u.port === "1234") return "lmstudio";
    }
    if (u.protocol !== "https:" || u.port) return "";
    if (/^[a-z0-9-]+-speech\.googleapis\.com$/.test(u.hostname))
      return "google";
    if (/^[a-z0-9-]+\.cognitiveservices\.azure\.com$/.test(u.hostname))
      return "microsoft";
    if (u.hostname.endsWith(".maas.aliyuncs.com")) return "alibabacloud";
    return services.get(u.hostname) ?? "";
  } catch {
    return "";
  }
}
export function templateMark(name: string, endpoint: string): string {
  const brand = name.split(" · ")[0];
  switch (brand) {
    case "Google":
      return "google";
    case "Microsoft":
      return "microsoft";
    case "Qwen":
      return "qwen";
    case "Salesforce":
      return "salesforce";
    case "NVIDIA":
      return "nvidia";
    case "Alibaba":
      return "alibaba";
    case "Alibaba Cloud":
      return "alibabacloud";
    case "Whisper":
      return "whisper";
    default:
      return serviceMark(endpoint);
  }
}
