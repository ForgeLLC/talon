import { downloadVerified } from "./verified-download";
async function main() {
  let payload = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    payload += chunk;
    if (payload.length > 12000) throw Error("size");
  }
  return downloadVerified(payload, ".");
}

main()
  .catch(() => ({
    error:
      "İndirme tamamlanamadı. İmzalı belgeyi, boş alanı ve ağı kontrol edin.",
  }))
  .then((result) => process.stdout.write(JSON.stringify(result)));
