import { useMemo, useRef, useState } from "react";
import { researchSources } from "./browser";
interface Props {
  text: string;
  busy: boolean;
  offline: boolean;
  tr: boolean;
}
export function ResearchLinks({ text, busy, offline, tr }: Props) {
  const links = useMemo(() => researchSources(text), [text]);
  const locked = useRef(false);
  const [pending, setPending] = useState(false),
    [result, setResult] = useState<{ url: string; message: string }>();
  const t = (a: string, b: string) => (tr ? a : b);
  async function open(url: string) {
    if (locked.current || busy || offline || !links.includes(url)) return;
    locked.current = true;
    setPending(true);
    setResult(undefined);
    try {
      const reply = await window.talon.request({
        type: "browser",
        action: "research",
        text: url,
      });
      if (!reply.ok && reply.error === "cancelled") {
        setResult({ url, message: t("İptal edildi.", "Cancelled.") });
        return;
      }
      if (!reply.ok || reply.value !== url) throw Error();
      setResult({
        url,
        message: t(
          "Sayfa bu adreste açıldı. İçerikteki iddiaları ayrıca kontrol et.",
          "Page opened at this address. Check the claims separately.",
        ),
      });
    } catch {
      setResult({
        url,
        message: t(
          "Adres doğrulanamadı. Yönlendirmeler engellenir.",
          "Could not verify this address. Redirects are blocked.",
        ),
      });
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  if (!links.length) return null;
  return (
    <details>
      <summary>
        {t("Yanıttaki bağlantıları incele", "Review links in the response")} ·{" "}
        {links.length}
      </summary>
      <small>
        {offline
          ? t("Çevrimdışı kilit açık.", "Offline lock is active.")
          : t(
              "Bağlantılar doğrulanmadı. Onaydan sonra yalnız aynı kaynaktan okuma yapılır. Bazı sayfalar eksik görünebilir.",
              "Links are unverified. Only same-origin reads are allowed after approval. Some pages may appear incomplete.",
            )}
      </small>
      {links.map((url) => (
        <section key={url}>
          <p dir="ltr" style={{ overflowWrap: "anywhere" }}>
            {url}
          </p>
          <button
            disabled={busy || offline || pending}
            onClick={() => void open(url)}
            aria-label={t("Kaynağı incele ", "Review source ") + url}
          >
            {t("Adresi incele ve aç", "Review and open")}
          </button>
          {result?.url === url && <p role="status">{result.message}</p>}
        </section>
      ))}
      {pending && (
        <button onClick={() => void window.talon.request({ type: "stop" })}>
          {t("Durdur", "Stop")}
        </button>
      )}
    </details>
  );
}
