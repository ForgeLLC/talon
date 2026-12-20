// Çalıştırılan işlev tarayıcının yalıtılmış dünyasına kopyalanır.
export async function jiraIssue(origin, approved) {
  const issue = location.pathname.match(
    /^\/browse\/([A-Z][A-Z0-9_]{0,99}-[1-9]\d{0,15})\/?$/,
  )?.[1];
  if (
    !issue ||
    location.origin !== origin ||
    !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(origin)
  )
    return { error: "Jira Cloud görevini kendi /browse/ adresinde aç." };
  const current = location.href;
  const url = origin + "/rest/api/3/issue/" + issue;
  const read = async (path) => {
    const response = await fetch(url + path, {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Jira okuma iznini ve oturumunu denetle.");
    return response.json();
  };
  try {
    const details = await read("?fields=status,updated");
    const status = String(details.fields.status.id),
      version = details.fields.updated;
    if (details.key !== issue || !version)
      return { error: "Görev kimliği değişti." };
    const allowed = await read("/transitions?expand=transitions.fields");
    const transitions = allowed.transitions
      .filter((t) => t.isAvailable !== false && String(t.to.id) !== status)
      .slice(0, 80)
      .map((t) => ({
        issue,
        status,
        version,
        id: String(t.id),
        name: String(t.name).slice(0, 100),
        to: String(t.to.id),
        target: String(t.to.name).slice(0, 100),
        required: Object.values(t.fields ?? {})
          .filter((f) => f.required)
          .map((f) => String(f.name).slice(0, 60)),
        screen: !!t.hasScreen,
      }));
    if (!approved) return { transitions };
    const match = transitions.find(
      (t) =>
        t.id === approved.id &&
        t.issue === approved.issue &&
        t.status === approved.status &&
        t.version === approved.version &&
        t.to === approved.to &&
        t.name === approved.name &&
        t.target === approved.target,
    );
    if (
      !match ||
      match.required.length ||
      match.screen ||
      current !== location.href ||
      document.hidden
    )
      return {
        error: "Görev değişti veya ek bilgi gerekiyor. Jira’da incele.",
      };
    const response = await fetch(url + "/transitions", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ transition: { id: match.id } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      return {
        error:
          "Geçiş doğrulanamadı. Yeniden göndermeden önce Jira’yı kontrol et.",
      };
    const after = await read("?fields=status");
    if (after.key !== issue || String(after.fields.status.id) !== match.to)
      return { error: "Sonuç belirsiz. Jira’daki kaydı kontrol et." };
    return { done: issue + " · " + match.target };
  } catch {
    return {
      error: approved
        ? "Sonuç belirsiz. Önce Jira’daki kaydı kontrol et."
        : "Jira oturumu veya proje izni gerekiyor.",
    };
  }
}
