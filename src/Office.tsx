import { ui } from "./locale";
import { useDocumentTask, runDocument, cancelDocument } from "./documentTask";
import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { z } from "zod";
import { FileStack, Play } from "lucide-react";

const tools: Record<number, [string, string, string?]> = {
  61: [
    "Dosya adı öner",
    "Fatura · PDF, PNG, JPG, DOCX veya TXT · Tarih ve firma",
  ],
  62: [
    "Birebir kopyalar",
    "Klasör · Önce boş bırak, ardından her grup için asıl dosyanın tam yolunu ayrı satıra yaz. Dosyalar silinmez.",
    "Asıl dosyaların tam yolları (isteğe bağlı)",
  ],
  63: ["Benzer fotoğraflar", "Klasör · Önizleme çiftlerini PNG olarak kaydet"],
  64: ["Klasör farkları", "İki yerel klasör"],
  65: ["Çevrimiçi boyut", "Dosya veya klasör · çevrimiçi öğe işaretleri"],
  66: ["Kilit sahibi", "Dosya · Windows Restart Manager"],
  67: ["Arşiv denetimi", "ZIP · Açmadan boyut ve yol denetimi"],
  68: [
    "Kopyalara ad ver",
    "Klasör · Özgün dosyalar korunur",
    "{sıra}-{tarih}-{ad}",
  ],
  69: [
    "Kopyalamayı sürdür",
    "Dosya · Talon’un yarım aktarımını doğrula ve sürdür",
  ],
  70: [
    "Yarım işleri temizle",
    "Önce boş bırakarak yarım işleri listele. Yalnızca bu aracın geçici alanı taranır.",
    "Temizlenecek iş kimliği (isteğe bağlı)",
  ],
  71: [
    "Paragraf stilleri",
    "DOCX · Her satırda paragraf numarası ve stil",
    "1=Heading 1\n2=Normal",
  ],
  72: [
    "Düzeltme öner",
    "DOCX · Değişiklik takibi, paragraf bazında",
    "önceki=yeni",
  ],
  73: [
    "Sürümleri karşılaştır",
    "İki DOCX · Taşınan paragraflar, silinen tablolar ve metin farkları",
  ],
  74: [
    "İçindekiler alanı",
    "DOCX · Boş bırakınca bağlantılı kopya oluşturur. Word yüklüyse güncelleme için Word yazın",
    "Word (isteğe bağlı)",
  ],
  75: [
    "PDF düzenle",
    "PDF · Sıralı sayfa numaraları, varsa ikinci belge sona eklenir",
    "3,1,2",
  ],
  76: [
    "Aranabilir PDF",
    "Taranmış PDF · Windows OCR, sayfalar görüntüye dönüşür",
  ],
  77: [
    "Çizgili tabloları aktar",
    "PDF → XLSX · Tekrarlanan başlıklar çıkarılır",
  ],
  78: [
    "Metin ve OCR ile ara",
    "PDF · Metin, OCR, form, yer imi ve üstveriyi denetle",
    "Aranacak ifade",
  ],
  79: ["Şablon doldur", "DOCX · {{firma}} biçiminde alanlar", "firma=Talon"],
  80: ["Erişilebilirlik denetimi", "DOCX · Başlıklar, tablo ve görseller"],
  81: ["Tür çıkarımı", "CSV veya XLSX · Kodları metin olarak koru"],
  82: [
    "Türkçe sayıları dönüştür",
    "CSV veya XLSX · Sayı sütunlarını seç",
    "B,C",
  ],
  83: [
    "Formül girdilerini açıkla",
    "XLSX · Hücre adresi ve başvurulan alt formüller",
    "D2",
  ],
  84: [
    "Aykırı formülleri bul",
    "XLSX · Komşu satırların örüntüsünü karşılaştır",
  ],
  85: [
    "Özet tablo oluştur",
    "XLSX · Grup ve değer sütunları. Excel’de yenilemek için TalonVeri sayfasını kullanın.",
    "A,B",
  ],
  86: ["Tabloları birleştir", "İki CSV veya XLSX · Başlık adları aynı olmalı"],
  87: [
    "Yerel CSV’den yenile",
    "XLSX · Tek CSV ile etkin sayfayı veya klasördeki aynı adlı CSV dosyalarıyla ilgili sayfaları yenile",
  ],
  88: [
    "Görünür satırlara yaz",
    "XLSX · Gizli satırlar atlanır. Liste filtresi ve tablo sınırları denetlenir",
    "C=İncelendi",
  ],
  89: [
    "Grafik oluştur",
    "XLSX · Tarih, kategori veya sayı ekseni ve değer sütunu",
    "A,B",
  ],
  90: [
    "Kontrol toplamları",
    "İki CSV veya XLSX · Satır ve toplam farkları. Formüller için kayıtlı hesap sonucu gerekir",
  ],
  111: [
    "Temadan slayt ekle",
    "PPTX · Her satıra bir başlık yaz. İsteğe bağlı düzen numarasını başa ekle",
    "Tanıtım\n[2] Sonuçlar",
  ],
  112: [
    "Slayt taşmalarını incele",
    "PPTX · Yaklaşık metin alanları ve nesne sınırları",
  ],
  113: [
    "Sunucu notları",
    "PPTX · Slayt metninden süreye göre kısa okuma notları",
    "30",
  ],
  114: [
    "Figma bileşeni ara",
    "Figma JSON · Bileşen adı, isteğe bağlı varyant ve durum",
    "Button, State=Hover, Size=Large",
  ],
  115: [
    "PSD katmanları",
    "PSD · Listele veya tam yoluyla görünür katmanı dışa aktar",
    "Grup/Katman",
  ],
  116: [
    "Görseli boyutlandır",
    "PNG, WebP, JPEG veya klasör · Çıkış genişliği ve biçimi",
    "800.png,1200.webp",
  ],
  117: ["Son sessizliği bul", "Ses veya video · En az 600 ms sessizlik"],
  118: [
    "Türkçe altyazı",
    "Ses veya video · 5 dakikalık parçaları tek SRT ve VTT dosyasında birleştirir",
    "Başlangıç saniyesi (varsayılan 0)",
  ],
  119: [
    "Ses yüksekliğini eşitle",
    "Ses, video veya klasör · WAV, hedef −35 ile −10 LUFS",
    "-16",
  ],
  120: [
    "Medya özelliklerini karşılaştır",
    "Ses veya video · Çözünürlük, saniye cinsinden süre ve kanal sayısı",
    "1920x1080,süre=60,kanal=2",
  ],
};
const form = z.object({
  path: z.string().max(1500),
  other: z.string().max(1500),
  arg: z.string().max(4000),
});
const groups = [
  "Dosya ve klasör",
  "Belgeler ve PDF",
  "Excel ve veri",
  "Sunum ve medya",
];
const timeline = z.object({
  filename: z.string(),
  size: z.number().int().nonnegative(),
  seconds: z.number().nonnegative(),
});
function Timeline({ info }: { info: z.infer<typeof timeline> }) {
  const [source, setSource] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );
  return (
    <div className="grid gap-2">
      <label>
        {ui("Zaman çizelgesinde açmak için")} {info.filename}{" "}
        {ui("dosyasını seçin")}{" "}
        <input
          type="file"
          accept="audio/*,video/*"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            setSource("");
            setNotice("");
            if (!file) return;
            if (file.name !== info.filename || file.size !== info.size) {
              setNotice(ui("Seçilen dosyanın adı veya boyutu eşleşmiyor."));
              return;
            }
            setSource(URL.createObjectURL(file));
          }}
        />
      </label>
      {source && (
        <video
          style={{ width: "100%", maxHeight: 300 }}
          aria-label={ui("Son sessizlik konumunda yerel medya")}
          controls
          preload="metadata"
          src={source}
          onLoadedMetadata={(e) => {
            const video = e.currentTarget;
            if (video.duration >= info.seconds)
              video.currentTime = info.seconds;
            else setNotice(ui("Kayıt süresi eşleşmiyor."));
          }}
          onError={() =>
            setNotice(ui("WebView bu medya biçimini oynatamıyor."))
          }
        />
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
const reply = z.object({
  timeline: timeline.optional(),
  error: z.string().optional(),
  rows: z.array(z.string()).optional(),
  folder: z.string().optional(),
});
export default function Office({
  pickSource,
}: { pickSource?: (folder: boolean) => Promise<string> } = {}) {
  const job = useDocumentTask();
  const [parallel, setParallel] = useState("");
  const [pages, expected] = useState("");
  const [op, choose] = useState(61),
    [result, set] = useState<z.infer<typeof reply>>({});
  const {
    register,
    handleSubmit,
    setValue,
    reset,
    formState: { isSubmitting },
  } = useForm<z.infer<typeof form>>({
    resolver: zodResolver(form),
    defaultValues: { path: "", other: "", arg: "" },
  });
  const [title, hint, arg] =
    pickSource && op === 65
      ? ["Disk · B", "Logical / allocated"]
      : pickSource && op === 74
        ? [tools[74][0], "DOCX · Heading 1–3 → DOCX + PDF", "LibreOffice"]
        : pickSource && op === 66
          ? [tools[66][0], "lsof"]
          : pickSource && op === 76
            ? [tools[76][0], "PDF · Tesseract"]
            : tools[op];
  const browse = (field: "path" | "other") =>
    pickSource && (
      <button
        type="button"
        onClick={async () => {
          try {
            const path = await pickSource([62, 63, 64, 68].includes(op));
            if (path) setValue(field, path);
          } catch {
            set({ error: ui("Dosya seçilemedi.") });
          }
        }}
      >
        {ui("Seç")}
      </button>
    );
  const canCompare = [
    61, 65, 66, 67, 78, 80, 81, 83, 84, 112, 114, 117, 120,
  ].includes(op);
  useEffect(() => setParallel(""), [op]);
  const other = [64, 73, 75, 86, 87, 90].includes(op);
  useEffect(() => {
    const clear = () => {
      set({});
      setParallel("");
      reset();
    };
    window.addEventListener("talon-lock", clear);
    return () => window.removeEventListener("talon-lock", clear);
  }, [reset]);
  return (
    <form
      className="grid gap-3 min-w-0"
      onSubmit={handleSubmit(async (data) => {
        const request = {
          op,
          pages: pages && [75, 76].includes(op) ? Number(pages) : undefined,
          ...(canCompare && parallel.trim()
            ? { parallel: parallel.trim() }
            : {}),
          path: op === 70 ? "" : data.path,
          other: other ? data.other : "",
          arg: arg ? data.arg.trim() : "",
        };
        if (op === 74 && request.arg && !pickSource) {
          if (request.arg.toLowerCase() !== "word") {
            set({ error: "Seçenek olarak Word yazın veya alanı boş bırakın." });
            return;
          }
          if (
            !confirm(
              ui(
                "Bu belgenin kopyası bilgisayarda Word ile açılıp sayfa numaraları güncellenecek. Belgenin kaynağına güveniyor musun?",
              ),
            )
          )
            return;
        }
        if (
          op === 70 &&
          request.arg &&
          !confirm(
            ui(
              "Yalnızca belirtilen yarım işin geçici çıktıları kalıcı olarak temizlensin mi?",
            ),
          )
        )
          return;
        set({});
        try {
          set(
            reply.parse(
              await runDocument(
                title,
                request,
                pickSource ? "portable" : "windows",
              ),
            ),
          );
        } catch (e) {
          set({
            error: typeof e === "string" ? e : "Yerel işlem tamamlanamadı.",
          });
        }
      })}
    >
      <div className="flex items-center gap-2">
        <FileStack size={18} />
        <strong>{ui("Yerel dosya araçları")}</strong>
      </div>
      {job && (
        <div role="status">
          {job.title} · {job.stopping ? ui("Durduruluyor") : job.reason}{" "}
          {job.cancelable && (
            <button
              type="button"
              disabled={job.stopping}
              onClick={() => void cancelDocument()}
            >
              {ui("İncelemeyi durdur")}{" "}
            </button>
          )}
        </div>
      )}
      <fieldset disabled={isSubmitting || !!job} className="grid gap-3 min-w-0">
        <label>
          {ui("İşlem")}{" "}
          <select
            value={op}
            onChange={(e) => {
              expected("");
              choose(Number(e.target.value));
              reset();
              set({});
            }}
          >
            {groups.map((g, i) => (
              <optgroup label={ui(g)} key={g}>
                {Object.entries(tools)
                  .slice(i * 10, i * 10 + 10)
                  .map(([id, [name]]) => (
                    <option value={id} key={id}>
                      {pickSource && id === "65"
                        ? "Disk · B"
                        : pickSource && id === "66"
                          ? "lsof"
                          : ui(name)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <p>{ui(hint)}</p>
        {op !== 70 && (
          <label>
            {ui("Yerel kaynak yolu")}{" "}
            <input required maxLength={1500} {...register("path")} />
            {browse("path")}
          </label>
        )}
        {canCompare && (
          <label>
            {ui("Paralel okunacak ikinci dosya (isteğe bağlı)")}{" "}
            <input
              maxLength={1500}
              value={parallel}
              onChange={(e) => setParallel(e.target.value)}
            />
          </label>
        )}
        {other && (
          <label>
            {ui("İkinci kaynak")} {op === 75 ? ui("(isteğe bağlı)") : ""}
            <input
              required={op !== 75}
              maxLength={1500}
              {...register("other")}
            />
            {browse("other")}
          </label>
        )}
        {[75, 76].includes(op) && (
          <label>
            {ui("Beklenen çıktı sayfası (isteğe bağlı)")}{" "}
            <input
              type="number"
              min={1}
              max={5000}
              step={1}
              value={pages}
              onChange={(e) => expected(e.target.value)}
            />
          </label>
        )}
        {arg && (
          <label>
            {ui("İşlem seçenekleri")}{" "}
            <textarea
              rows={2}
              placeholder={arg}
              maxLength={4000}
              {...register("arg")}
            />
          </label>
        )}
        <button type="submit">
          <Play size={16} />
          {isSubmitting
            ? ui("İşleniyor…")
            : op === 70
              ? ui("Listele veya temizle")
              : ui(title)}
        </button>
      </fieldset>
      <p>
        {ui(
          "Kaynaklar değişmez. Çıktılar ve ara dosyalar cihazdaki TalonOffice klasöründe saklanır.",
        )}{" "}
      </p>
      <div
        role="status"
        style={{
          overflowWrap: "anywhere",
          userSelect: "text",
          whiteSpace: "pre-wrap",
        }}
      >
        {result.error || result.rows?.join("\n")}
        {result.timeline && <Timeline info={result.timeline} />}
        {result.folder && (
          <label>
            {ui("Çıktı klasörü")}{" "}
            <input
              readOnly
              value={result.folder}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
      </div>
    </form>
  );
}
