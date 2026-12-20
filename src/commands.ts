export const commands: Record<string, string> = {
  "aşağı kaydır": "down",
  "sayfayı aşağı kaydır": "down",
  "biraz aşağı": "down",
  "aşağı in": "down",
  "yukarı kaydır": "up",
  "biraz yukarı": "up",
  "sayfayı yukarı kaydır": "up",
  "yukarı çık": "up",
  "başa dön": "home",
  "en üste git": "home",
  "en alta git": "end",
  "sona git": "end",
  "geri git": "back",
  "geri dön": "back",
  "ileri git": "forward",
  "sayfayı yenile": "refresh",
  yenile: "refresh",
  "yeni sekme": "new",
  "yeni sekme aç": "new",
  "yeni bir sekme aç": "new",
  "sonraki sekme": "next",
  "sonraki sekmeye geç": "next",
  "diğer sekmeye geç": "next",
  "önceki sekme": "previous",
  "önceki sekmeye geç": "previous",
  yakınlaştır: "zoomIn",
  uzaklaştır: "zoomOut",
  "yakınlaştırmayı sıfırla": "reset",
};
export function normalize(text: string) {
  return text
    .toLocaleLowerCase("tr-TR")
    .replace(/[.,!?;:’']/g, "")
    .trim()
    .replace(/^(talon |talın )/, "")
    .replace(/^(chromeda |chrome |kromda |krom )/, "")
    .replace(/\s+/g, " ");
}
export function local(text: string) {
  const s = normalize(text);
  if (/^hesap makin[ea]s[ıi](n[ıi])? aç$/.test(s)) return "Hesap makinesini aç";
  if (/^not defteri(ni)? aç$/.test(s)) return "Not Defteri’ni aç";
  if (/^sistem bilgileri(ni göster)?$/.test(s))
    return "Sistem bilgilerini göster";
  return "";
}

export function prepareCommand(text: string) {
  const phrase = normalize(text);
  const navigation = Object.hasOwn(commands, phrase) ? commands[phrase] : "";
  const command = local(text);
  if (!navigation && !command) return;
  return { phrase, command, navigation };
}
export function finishCommand(
  text: string,
  prepared?: ReturnType<typeof prepareCommand>,
) {
  const current = normalize(text);
  if (prepared && prepared.phrase === current) return prepared;
  return prepareCommand(text);
}

export function brainDestination(text:string){
 const command=normalize(text);
 if(/^(?:karar döngüsünü|karar panelini|beyin panelini) aç$/u.test(command)) return "plan" as const;
 if(/^(?:görsel görev rehberini|görsel rehberi) aç$/u.test(command))return "visual" as const;
}
