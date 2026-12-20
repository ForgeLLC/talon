const fs = require("node:fs");
async function probe(name, port) {
  const url = "http://127.0.0.1:" + port + "/v1";
  try {
    const response = await fetch(url + "/models", {
      signal: AbortSignal.timeout(2200),
      redirect: "error",
      credentials: "omit",
    });
    if (!response.ok)
      return { name, url, status: "HTTP " + response.status, models: [] };
    let bytes = 0,
      parts = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 262144) throw Error();
      parts.push(chunk);
    }
    const result = JSON.parse(Buffer.concat(parts).toString("utf8"));
    const models = [
      ...new Set(
        result.data
          .map((item) => item.id)
          .filter(
            (x) =>
              typeof x === "string" && /^[a-zA-Z0-9._:/@+-]{1,150}$/.test(x),
          ),
      ),
    ].slice(0, 80);
    return {
      name,
      url,
      status: models.length ? "Hazır" : "Kullanılabilir model yok",
      models,
    };
  } catch {
    return { name, url, status: "Yanıt alınamadı", models: [] };
  }
}
if (process.argv[1] === "talon-discover")
  Promise.all([probe("Ollama", 11434), probe("LM Studio", 1234)]).then(
    (services) =>
      process.stdout.write(
        JSON.stringify({
          services,
          voice: ["voice/base.bin", "voice/whisper-cli.exe"].every(
            (file) => fs.existsSync(file) && fs.statSync(file).size > 0,
          ),
        }),
      ),
  );
module.exports = { probe };
