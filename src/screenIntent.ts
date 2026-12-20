import { invoke } from "@tauri-apps/api/core";
export function screenQuestion(s: string) {
  return /^(?:(?:şu an|şu anda|şimdi|bana) )?(?:ekranı oku|ekranı göster|sayfayı oku|ekrandaki (?:metni|yazıları) oku|(?:bu )?(?:ekranda|ekranımda|sayfada) (?:şu an )?(?:ne(?:ler)? (?:var|yazıyor|görüyorsun|görünüyor|açık)|hangi (?:metin|yazı|uygulama) var))(?: (?:söyle|anlat|okur musun))?$/u.test(
    s,
  );
}
export function clearInk() {
  void invoke("annotate", {
    kind: "clear",
    points: [0, 0, 0, 0],
    ticket: 0,
  }).catch(() => {});
}
