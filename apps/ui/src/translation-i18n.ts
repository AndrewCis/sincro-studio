import type { LocalTranslationProfile } from "../../../packages/translation-core/src/index.js";
import type { UiLanguage } from "./i18n.js";

interface TranslationProfileCopy {
  label: string;
  hint: string;
}

interface TranslationUiCopy {
  translateSubtitles: string;
  noTranslation: string;
  translationHint: string;
  translationEngine: string;
  profiles: Record<LocalTranslationProfile, TranslationProfileCopy>;
  translatedOutput: string;
  originalPreserved: string;
  translationTime: string;
  fallbackUsed: string;
}

export const TRANSLATION_UI_COPY: Record<UiLanguage, TranslationUiCopy> = {
  en: {
    translateSubtitles: "Translate subtitles to",
    noTranslation: "Do not translate",
    translationHint: "Optional and local. The original output is always preserved.",
    translationEngine: "Local translation engine",
    profiles: {
      auto: { label: "Automatic (Hy-MT3 7B / 1.8B)", hint: "Recommended. Selects the largest safe Hy-MT3 model for the available VRAM; first use may download up to 14 GB." },
      quality: { label: "High quality (Hy-MT3 7B)", hint: "Best local quality. Uses 4-bit loading, needs roughly 6–8 GB of free VRAM and downloads about 14 GB." },
      fast: { label: "Fast / low VRAM (Hy-MT3 1.8B)", hint: "Faster and lighter, with lower quality than the 7B model; downloads about 3.4 GB." },
      compatibility: { label: "Broad compatibility (M2M100 418M)", hint: "Older 1.94 GB model kept for languages Sincro Studio does not translate with Hy-MT3 yet." }
    },
    translatedOutput: "Translated output",
    originalPreserved: "The original and translated files are both in the output folder.",
    translationTime: "Translation",
    fallbackUsed: "Automatic fallback"
  },
  es: {
    translateSubtitles: "Traducir subtítulos a",
    noTranslation: "No traducir",
    translationHint: "Opcional y local. La salida original siempre se conserva.",
    translationEngine: "Motor local de traducción",
    profiles: {
      auto: { label: "Automático (Hy-MT3 7B / 1.8B)", hint: "Recomendado. Elige el Hy-MT3 más grande que permita la VRAM; el primer uso puede descargar hasta 14 GB." },
      quality: { label: "Calidad alta (Hy-MT3 7B)", hint: "La mejor calidad local. Usa 4 bits, necesita aproximadamente 6–8 GB de VRAM libre y descarga unos 14 GB." },
      fast: { label: "Rápido / poca VRAM (Hy-MT3 1.8B)", hint: "Más rápido y ligero, con menor calidad que el 7B; descarga unos 3,4 GB." },
      compatibility: { label: "Compatibilidad amplia (M2M100 418M)", hint: "Modelo anterior de 1,94 GB para los idiomas que Sincro Studio todavía no traduce con Hy-MT3." }
    },
    translatedOutput: "Salida traducida",
    originalPreserved: "La carpeta contiene tanto el archivo original como el traducido.",
    translationTime: "Traducción",
    fallbackUsed: "Respaldo automático"
  },
  de: {
    translateSubtitles: "Untertitel übersetzen in",
    noTranslation: "Nicht übersetzen",
    translationHint: "Optional und lokal. Die Originalausgabe bleibt immer erhalten.",
    translationEngine: "Lokales Übersetzungsmodell",
    profiles: {
      auto: { label: "Automatisch (Hy-MT3 7B / 1.8B)", hint: "Empfohlen. Wählt anhand des freien VRAM das größte sichere Hy-MT3-Modell." },
      quality: { label: "Hohe Qualität (Hy-MT3 7B)", hint: "Beste lokale Qualität. 4-Bit-Laden benötigt ungefähr 6–8 GB freien VRAM." },
      fast: { label: "Schnell / wenig VRAM (Hy-MT3 1.8B)", hint: "Schneller und leichter, mit geringerer Qualität als das 7B-Modell." },
      compatibility: { label: "Breite Kompatibilität (M2M100 418M)", hint: "Älteres Modell für Sprachen, die Sincro Studio noch nicht mit Hy-MT3 übersetzt." }
    },
    translatedOutput: "Übersetzte Ausgabe",
    originalPreserved: "Original und Übersetzung liegen beide im Ausgabeordner.",
    translationTime: "Übersetzung",
    fallbackUsed: "Automatischer Rückfall"
  },
  fr: {
    translateSubtitles: "Traduire les sous-titres en",
    noTranslation: "Ne pas traduire",
    translationHint: "Optionnel et local. La sortie originale est toujours conservée.",
    translationEngine: "Moteur de traduction local",
    profiles: {
      auto: { label: "Automatique (Hy-MT3 7B / 1.8B)", hint: "Recommandé. Choisit le plus grand modèle Hy-MT3 adapté à la VRAM disponible." },
      quality: { label: "Haute qualité (Hy-MT3 7B)", hint: "Meilleure qualité locale. Le chargement 4 bits demande environ 6–8 Go de VRAM libre." },
      fast: { label: "Rapide / peu de VRAM (Hy-MT3 1.8B)", hint: "Plus rapide et léger, mais moins précis que le modèle 7B." },
      compatibility: { label: "Compatibilité étendue (M2M100 418M)", hint: "Ancien modèle conservé pour les langues que Sincro Studio ne traduit pas encore avec Hy-MT3." }
    },
    translatedOutput: "Sortie traduite",
    originalPreserved: "Le dossier contient l’original et la traduction.",
    translationTime: "Traduction",
    fallbackUsed: "Repli automatique"
  },
  it: {
    translateSubtitles: "Traduci i sottotitoli in",
    noTranslation: "Non tradurre",
    translationHint: "Opzionale e locale. L’output originale viene sempre conservato.",
    translationEngine: "Motore di traduzione locale",
    profiles: {
      auto: { label: "Automatico (Hy-MT3 7B / 1.8B)", hint: "Consigliato. Seleziona il modello Hy-MT3 più grande adatto alla VRAM disponibile." },
      quality: { label: "Alta qualità (Hy-MT3 7B)", hint: "Migliore qualità locale. Il caricamento a 4 bit richiede circa 6–8 GB di VRAM libera." },
      fast: { label: "Rapido / poca VRAM (Hy-MT3 1.8B)", hint: "Più rapido e leggero, con qualità inferiore al modello 7B." },
      compatibility: { label: "Ampia compatibilità (M2M100 418M)", hint: "Modello precedente per le lingue che Sincro Studio non traduce ancora con Hy-MT3." }
    },
    translatedOutput: "Output tradotto",
    originalPreserved: "La cartella contiene sia l’originale sia la traduzione.",
    translationTime: "Traduzione",
    fallbackUsed: "Ripiego automatico"
  },
  pt: {
    translateSubtitles: "Traduzir legendas para",
    noTranslation: "Não traduzir",
    translationHint: "Opcional e local. A saída original é sempre preservada.",
    translationEngine: "Motor de tradução local",
    profiles: {
      auto: { label: "Automático (Hy-MT3 7B / 1.8B)", hint: "Recomendado. Escolhe o maior Hy-MT3 seguro para a VRAM disponível." },
      quality: { label: "Alta qualidade (Hy-MT3 7B)", hint: "Melhor qualidade local. O carregamento em 4 bits requer cerca de 6–8 GB de VRAM livre." },
      fast: { label: "Rápido / pouca VRAM (Hy-MT3 1.8B)", hint: "Mais rápido e leve, com qualidade inferior ao modelo 7B." },
      compatibility: { label: "Compatibilidade ampla (M2M100 418M)", hint: "Modelo anterior para os idiomas que o Sincro Studio ainda não traduz com o Hy-MT3." }
    },
    translatedOutput: "Saída traduzida",
    originalPreserved: "A pasta contém o original e a tradução.",
    translationTime: "Tradução",
    fallbackUsed: "Alternativa automática"
  },
  ja: {
    translateSubtitles: "字幕の翻訳先",
    noTranslation: "翻訳しない",
    translationHint: "任意のローカル処理です。元の出力は常に保持されます。",
    translationEngine: "ローカル翻訳エンジン",
    profiles: {
      auto: { label: "自動 (Hy-MT3 7B / 1.8B)", hint: "推奨。利用可能なVRAMに合わせて安全な最大モデルを選択します。" },
      quality: { label: "高品質 (Hy-MT3 7B)", hint: "最高のローカル品質。4ビット読み込みには約6～8 GBの空きVRAMが必要です。" },
      fast: { label: "高速 / 低VRAM (Hy-MT3 1.8B)", hint: "7Bモデルより軽く高速ですが、品質は低くなります。" },
      compatibility: { label: "広い互換性 (M2M100 418M)", hint: "Sincro Studio がまだ Hy-MT3 で翻訳していない言語のために残している旧モデルです。" }
    },
    translatedOutput: "翻訳出力",
    originalPreserved: "出力フォルダーには原文と翻訳の両方があります。",
    translationTime: "翻訳",
    fallbackUsed: "自動フォールバック"
  },
  ko: {
    translateSubtitles: "자막 번역 언어",
    noTranslation: "번역하지 않음",
    translationHint: "선택적 로컬 처리입니다. 원본 출력은 항상 보존됩니다.",
    translationEngine: "로컬 번역 엔진",
    profiles: {
      auto: { label: "자동 (Hy-MT3 7B / 1.8B)", hint: "권장. 사용 가능한 VRAM에 맞는 가장 큰 안전한 Hy-MT3 모델을 선택합니다." },
      quality: { label: "고품질 (Hy-MT3 7B)", hint: "최고의 로컬 품질. 4비트 로딩에는 약 6–8GB의 여유 VRAM이 필요합니다." },
      fast: { label: "빠름 / 낮은 VRAM (Hy-MT3 1.8B)", hint: "7B 모델보다 빠르고 가볍지만 품질은 낮습니다." },
      compatibility: { label: "광범위 호환 (M2M100 418M)", hint: "Sincro Studio가 아직 Hy-MT3로 번역하지 않는 언어용 이전 모델입니다." }
    },
    translatedOutput: "번역 출력",
    originalPreserved: "출력 폴더에 원본과 번역본이 모두 있습니다.",
    translationTime: "번역",
    fallbackUsed: "자동 대체"
  },
  zh: {
    translateSubtitles: "字幕翻译为",
    noTranslation: "不翻译",
    translationHint: "可选的本地处理。始终保留原始输出。",
    translationEngine: "本地翻译引擎",
    profiles: {
      auto: { label: "自动 (Hy-MT3 7B / 1.8B)", hint: "推荐。根据可用显存选择最大的安全 Hy-MT3 模型。" },
      quality: { label: "高质量 (Hy-MT3 7B)", hint: "最佳本地质量。4 位加载约需 6–8 GB 可用显存。" },
      fast: { label: "快速 / 低显存 (Hy-MT3 1.8B)", hint: "比 7B 模型更快、更轻，但质量较低。" },
      compatibility: { label: "广泛兼容 (M2M100 418M)", hint: "为 Sincro Studio 尚未使用 Hy-MT3 翻译的语言保留的旧模型。" }
    },
    translatedOutput: "翻译输出",
    originalPreserved: "输出文件夹同时包含原文和译文。",
    translationTime: "翻译",
    fallbackUsed: "自动回退"
  }
};
