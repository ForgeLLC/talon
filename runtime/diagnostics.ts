export function diagnosis(e: unknown, status?: number) {
  if (status) {
    const reason =
      status === 401 || status === 403
        ? "Yetki reddedildi. Anahtarı ve izinleri kontrol edin"
        : status === 404
          ? "Adres veya model bulunamadı"
          : status === 429
            ? "Kota veya hız sınırı aşıldı"
            : status >= 500
              ? "Sağlayıcı geçici olarak yanıt veremiyor"
              : "Model veya istek biçimi reddedildi";
    return reason + " (HTTP " + status + ").";
  }
  for (let i = 0; i < 6 && e instanceof Error; i++) {
    const code = String((e as NodeJS.ErrnoException).code);
    if (/ENOTFOUND|EAI_AGAIN/.test(code)) return "DNS sunucu adını çözemedi.";
    if (/TLS|CERT|SELF_SIGNED|SSL|ISSUER/.test(code))
      return "TLS sertifikası doğrulanamadı.";
    if (/REFUSED|UNREACH|RESET/.test(code))
      return "Sunucu bağlantıyı kabul etmedi veya kesti.";
    if (/TIMEDOUT|TIMEOUT/.test(code) || e.name === "TimeoutError")
      return "Bağlantı zaman aşımına uğradı.";
    e = e.cause;
  }
  return undefined;
}
export function quota(headers: Headers) {
  return [
    ["x-ratelimit-remaining-requests", "İstek"],
    ["x-ratelimit-reset-requests", "İstek yenileme"],
    ["x-ratelimit-remaining-tokens", "Token"],
    ["x-ratelimit-reset-tokens", "Token yenileme"],
    ["x-ratelimit-remaining", "Kalan"],
    ["ratelimit-remaining", "Kalan"],
    ["x-ratelimit-reset", "Yenileme"],
    ["ratelimit-reset", "Yenileme"],
    ["anthropic-ratelimit-requests-remaining", "İstek"],
    ["anthropic-ratelimit-requests-reset", "İstek yenileme"],
    ["anthropic-ratelimit-tokens-remaining", "Token"],
    ["anthropic-ratelimit-tokens-reset", "Token yenileme"],
    ["anthropic-ratelimit-input-tokens-remaining", "Girdi"],
    ["anthropic-ratelimit-output-tokens-remaining", "Çıktı"],
    ["anthropic-ratelimit-input-tokens-reset", "Girdi yenileme"],
    ["anthropic-ratelimit-output-tokens-reset", "Çıktı yenileme"],
    ["retry-after-ms", "Tekrar deneme (ms)"],
    ["retry-after", "Tekrar deneme (sn)"],
  ]
    .flatMap(([key, label]) => {
      const value = headers.get(key);
      if (
        key === "retry-after" &&
        value &&
        /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
          value,
        ) &&
        Number.isFinite(Date.parse(value))
      ) {
        return ["Tekrar deneme · " + new Date(value).toLocaleString("tr-TR")];
      }
      if (
        value &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) &&
        Number.isFinite(Date.parse(value))
      )
        return [label + " · " + new Date(value).toLocaleString("tr-TR")];
      if (value && /^\d{10}$/.test(value) && key.endsWith("-reset"))
        return [
          label +
            " · " +
            new Date(Number(value) * 1000).toLocaleString("tr-TR"),
        ];
      return value &&
        value.length <= 24 &&
        /^(?:\d+(?:\.\d+)?|(?:\d+(?:\.\d+)?(?:ms|[smhd])){1,5})$/.test(value)
        ? [label + " · " + value]
        : [];
    })
    .join(" / ");
}
