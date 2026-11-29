import type {
  AzureConnectionResult,
  AzureSettingsInput,
  AzureSettingsPublic,
  DesktopCleanupPlan,
  DesktopComputeCapabilities,
  DesktopConformProgress,
  DesktopConformResult,
  DesktopEditorialHint,
  DesktopEditorialLane,
  DesktopHuggingFaceTokenStatus,
  DesktopJobLogDocument,
  DesktopJobLogSummary,
  DesktopJobProgress,
  DesktopJobResult,
  DesktopLocalEngineProgress,
  DesktopLocalEngineResult,
  DesktopLocalEngineStatus,
  DesktopMediaInspection,
  DesktopModelProgress,
  DesktopModelsSnapshot,
  DesktopNlePluginResult,
  DesktopProjectVersion,
  DesktopQcProfilesSnapshot,
  DesktopQueueItemRecord,
  DesktopRetentionPolicy,
  DesktopShotProgress,
  DesktopShotResult,
  DesktopStorageCategory,
  DesktopStorageCategoryUsage,
  DesktopStoragePlan,
  DesktopStorageUsage,
  DesktopStudioCue,
  DesktopStudioDocument,
  DesktopStudioPersistResult,
  DesktopStudioRecomposeResult,
  DesktopStudioSaveResult,
  LocalEngineMemoryReport,
  SincroDesktopApi,
  StartLocalJobRequest,
  TranslationOutcome
} from "../apps/desktop/src/contracts.js";
import type { AzureDeviceCodePrompt, RemoteMediaProgress } from "../apps/desktop/src/contracts.js";
import { evaluateQc, FACTORY_QC_PROFILES, type QcProfile, type QcReport } from "../packages/subtitle-core/src/index.js";

/**
 * El puente falso: `SincroDesktopApi` entero, con valores plausibles, para montar la interfaz fuera
 * de Electron.
 *
 * ## Por qué está completo y no «lo que hoy hace falta»
 *
 * Las pantallas de este programa han reventado por un campo que faltaba en el resultado —un
 * `toFixed` sobre `undefined` se lleva por delante el árbol entero de React, no sólo la línea que lo
 * pide—. Un puente a medias reproduce exactamente esa avería **dentro de la prueba**, así que se
 * construye desde `contracts.ts` campo por campo: los sesenta y siete métodos y todos los campos
 * opcionales rellenos. `ui-render-e2e.test.ts` comprueba esa completitud contra el fuente del
 * contrato, para que el día que alguien añada un método al puente de verdad esto se ponga rojo en
 * vez de envejecer en silencio.
 *
 * ## Qué NO es
 *
 * No es una reimplementación del proceso principal ni de la cola: no valida peticiones, no persiste
 * nada y no reproduce el protocolo de nadie. Devuelve datos con la forma del contrato, que es lo
 * único que la interfaz tiene derecho a suponer. Donde hace falta calcular algo de verdad —el
 * reporte de QC— llama al **núcleo real** (`evaluateQc`) en vez de escribir una copia: un doble que
 * copia al código que prueba fue lo que dejó pasar el tubo roto de P1-05.
 *
 * Vive en `tests/` a propósito. Nada de este archivo —ni el `window` de mentira de abajo— puede
 * acabar en `apps/` ni en `packages/`.
 */

/** Un medio plausible: cadencia 23,976 porque es la que rompe los 80 ms de separación (D-029). */
export function fakeMediaInspection(
  overrides: Partial<DesktopMediaInspection> = {}
): DesktopMediaInspection {
  return {
    path: "F:\\Studio\\Proyecto\\documental-cacao.mp4",
    filename: "La Revolución del Cacao.mp4",
    sizeBytes: 1_589_425_131,
    durationMs: 785_076,
    formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    audioTracks: [
      {
        audioOrdinal: 0,
        codec: "aac",
        channels: 2,
        channelLayout: "stereo",
        sampleRate: 48_000,
        language: "es",
        title: "Programa",
        isDefault: true
      },
      {
        audioOrdinal: 1,
        codec: "pcm_s24le",
        channels: 6,
        channelLayout: "5.1",
        sampleRate: 48_000,
        language: "und",
        title: "",
        isDefault: false
      }
    ],
    sourceType: "file",
    sourceUrl: null,
    frameRate: 24_000 / 1_001,
    ...overrides
  };
}

/**
 * Una petición completa, con los campos opcionales puestos.
 *
 * Van puestos a propósito aunque el contrato los permita ausentes: lo que se está probando es que la
 * interfaz sepa dibujar un trabajo **con** glosario, con precisión declarada y con varios idiomas.
 * Para el caso contrario —una fila encolada antes de P1-05— está `fakeLegacyJobRequest`.
 */
export function fakeJobRequest(overrides: Partial<StartLocalJobRequest> = {}): StartLocalJobRequest {
  return {
    provider: "local",
    sourcePath: "F:\\Studio\\Proyecto\\documental-cacao.mp4",
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: "es-EC",
    startSeconds: 0,
    durationSeconds: 786,
    charactersPerLine: 42,
    maxLines: 2,
    minGapMs: 83,
    minGapMode: "automatic",
    projectFrameRate: null,
    outputFormat: "both",
    translationTarget: "fr",
    translationTargets: ["fr", "de"],
    translationProfile: "auto",
    precision: "float16",
    precisionFallback: true,
    launchedFrom: "app",
    glossary: [{ from: "cacao nacional", to: "cacao Nacional", caseSensitive: false }],
    exportSettings: {
      destination: "sincro-folder",
      exportSrt: true,
      exportText: true,
      embedSubtitles: false,
      exportTtml: false,
      exportItt: false,
      exportStl: false,
      exportAss: false,
      exportAudio: false,
      deliveryFrameRate: 24_000 / 1_001
    },
    ...overrides
  };
}

/**
 * La misma petición como la escribiría un cliente anterior a P1-05 y a P1-18: sin lista de idiomas,
 * sin separación y sin precisión.
 *
 * Existe porque la compatibilidad hacia atrás del contrato está escrita campo por campo y la
 * interfaz tiene que dibujar esa fila igual que el día en que se encoló. Una prueba que sólo use la
 * petición nueva no comprueba ni una línea de esa promesa.
 */
export function fakeLegacyJobRequest(): StartLocalJobRequest {
  return {
    provider: "local",
    sourcePath: "F:\\Studio\\Archivo\\entrevista-2019.mov",
    sourceUrl: null,
    trackOrdinal: 0,
    channelIndex: null,
    locale: "es-EC",
    durationSeconds: 1_320,
    charactersPerLine: 42,
    maxLines: 2,
    outputFormat: "srt",
    translationTarget: "fr",
    exportSettings: { destination: "sincro-folder", embedSubtitles: false }
  };
}

/** Una traducción que salió bien. `failure` en `null` es lo que la distingue. */
export function fakeTranslationOutcome(
  overrides: Partial<TranslationOutcome> = {}
): TranslationOutcome {
  return {
    targetLanguage: "fr",
    srtPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.fr.srt",
    textPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.fr.txt",
    elapsedMs: 412_000,
    model: "traductor-local",
    profile: "quality",
    fallbackReason: null,
    failure: null,
    ...overrides
  };
}

/**
 * Un resultado completo, con **todos** los campos opcionales del contrato.
 *
 * Los singulares se rellenan con la primera traducción que salió bien, que es lo que el contrato
 * obliga a hacer a quien escribe el plural. Si el doble no lo respetara, la interfaz se probaría
 * contra un resultado que el proceso principal nunca produce.
 */
export function fakeJobResult(overrides: Partial<DesktopJobResult> = {}): DesktopJobResult {
  const translations = overrides.translations ?? [
    fakeTranslationOutcome(),
    fakeTranslationOutcome({
      targetLanguage: "de",
      srtPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.de.srt",
      textPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.de.txt",
      elapsedMs: 448_000
    })
  ];
  const first = translations.find((outcome) => outcome.failure === null) ?? null;
  return {
    jobId: "trabajo-cacao",
    provider: "local",
    artifactDirectory: "D:\\Sincro Studio\\artifacts\\trabajo-cacao",
    outputDirectory: "D:\\Sincro Studio\\Subtítulos",
    outputFormat: "both",
    srtPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.srt",
    textPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.txt",
    ttmlPath: null,
    ittPath: null,
    stlPath: null,
    assPath: null,
    audioPath: null,
    audioReencoded: false,
    normalizedPath: "D:\\Sincro Studio\\artifacts\\trabajo-cacao\\normalizado.wav",
    translatedSrtPath: first?.srtPath ?? null,
    translatedTextPath: first?.textPath ?? null,
    embeddedVideoPath: null,
    translationTarget: first?.targetLanguage ?? null,
    translationElapsedMs: first?.elapsedMs ?? 0,
    translationModel: first?.model ?? null,
    translationProfile: first?.profile ?? null,
    translationFallbackReason: first?.fallbackReason ?? null,
    durationSeconds: 786,
    elapsedMs: 1_284_000,
    peakVramMiB: 6_120,
    wordCount: 12_480,
    cueCount: 1_142,
    warningCount: 7,
    wordsOutsideSpeech: 31,
    estimatedCostUsd: 0,
    transcriptionPrecision: "float16",
    transcriptionPrecisionsUsed: ["float16"],
    transcriptionFragmentsWithoutPrecision: 0,
    ...overrides,
    translations
  };
}

/**
 * Los estados que una fila de la cola puede enseñar.
 *
 * `incomplete` no es un estado del contrato y no debe serlo —ver `hasFailedTranslations`—: es un
 * trabajo **completado** al que le faltan idiomas, y se deriva del resultado. Se nombra aquí porque
 * en pantalla es una fila distinta, con otro color y otro texto, y una prueba que no la distinga se
 * pierde justo la diferencia que costó explicar.
 */
export type FakeQueueState = "pending" | "running" | "paused" | "completed" | "failed" | "incomplete";

/** Una fila de la cola en el estado pedido, con su medio, su petición y su resultado coherentes. */
export function fakeQueueRecord(state: FakeQueueState): DesktopQueueItemRecord {
  const base = {
    id: `cola-${state}`,
    inspection: fakeMediaInspection({ filename: `Bloque ${state}.mp4` }),
    request: fakeJobRequest()
  };
  switch (state) {
    case "pending":
      return { ...base, status: "pending", result: null, error: "" };
    case "running":
      return { ...base, status: "running", result: null, error: "" };
    case "paused":
      // Pausado se distingue de pendiente en que tiene trabajo hecho detrás, y aun así no lleva
      // resultado: `job-store` sólo deja tenerlo a un trabajo completado.
      //
      // Es además la fila **vieja**, con la petición anterior a P1-05 y a P1-18. Va justo aquí
      // porque es el caso realista: lo que lleva meses en la cola es lo que se encoló con el
      // contrato de entonces, y al reanudarlo tiene que componerse como el día que se encoló.
      return {
        id: "cola-paused",
        inspection: fakeMediaInspection({
          path: "F:\\Studio\\Archivo\\entrevista-2019.mov",
          filename: "entrevista-2019.mov",
          durationMs: 1_320_000,
          frameRate: 25
        }),
        request: fakeLegacyJobRequest(),
        status: "paused",
        result: null,
        error: ""
      };
    case "completed":
      return { ...base, status: "completed", result: fakeJobResult({ jobId: "cola-completed" }), error: "" };
    case "failed":
      return {
        ...base,
        status: "failed",
        result: null,
        error: "local_engine_missing"
      };
    case "incomplete":
      // Completado y con un idioma caído: el SRT del original está escrito, así que el trabajo no
      // falló, pero enseñarlo con el mismo verde que uno limpio escondería la noticia.
      return {
        ...base,
        status: "completed",
        result: fakeJobResult({
          jobId: "cola-incomplete",
          translations: [
            fakeTranslationOutcome(),
            fakeTranslationOutcome({
              targetLanguage: "de",
              srtPath: null,
              textPath: null,
              elapsedMs: 0,
              model: null,
              profile: null,
              failure: "translation_worker_failed"
            })
          ]
        }),
        error: ""
      };
  }
}

/** Las seis filas a la vez, en el orden en que conviene mirarlas. */
export function fakeQueue(): DesktopQueueItemRecord[] {
  return (["pending", "running", "paused", "completed", "failed", "incomplete"] as const)
    .map((state) => fakeQueueRecord(state));
}

export function fakeStudioCue(overrides: Partial<DesktopStudioCue> = {}): DesktopStudioCue {
  return {
    id: 1,
    startMs: 1_200,
    endMs: 3_400,
    text: "El cacao Nacional nació aquí,\ny de aquí salió al mundo.",
    lines: ["El cacao Nacional nació aquí,", "y de aquí salió al mundo."],
    warningCodes: [],
    manuallyEdited: false,
    reviewed: false,
    ...overrides
  };
}

/**
 * Cuatro cues con material distinto: uno limpio, uno revisado, uno editado a mano y uno que
 * incumple —línea larga y velocidad de lectura— para que lo que mide el QC tenga qué medir.
 */
export function fakeStudioCues(): DesktopStudioCue[] {
  return [
    fakeStudioCue(),
    fakeStudioCue({
      id: 2,
      startMs: 3_500,
      endMs: 6_000,
      text: "Cada mazorca se abre a mano.",
      lines: ["Cada mazorca se abre a mano."],
      reviewed: true
    }),
    fakeStudioCue({
      id: 3,
      startMs: 6_100,
      endMs: 8_900,
      text: "La fermentación dura una semana.",
      lines: ["La fermentación dura una semana."],
      manuallyEdited: true
    }),
    fakeStudioCue({
      id: 4,
      startMs: 9_000,
      endMs: 9_400,
      text: "Y después viene el secado al sol, que es lo que fija el aroma del grano entero.",
      lines: ["Y después viene el secado al sol, que es lo que fija el aroma del grano entero."],
      warningCodes: ["line_too_long", "reading_speed"]
    })
  ];
}

export function fakeEditorialHints(): DesktopEditorialHint[][] {
  return [
    [],
    [],
    [],
    // `kind` es una cadena en el contrato porque el proceso principal puede ser más nuevo que la
    // ventana: aquí se usa uno conocido, y el genérico se prueba con `kind: "algo-que-no-existe"`.
    [{ kind: "outside-speech", words: 6, worst: 0.42, sample: ["secado", "aroma"] }]
  ];
}

export function fakeEditorialLanes(): DesktopEditorialLane[] {
  return [
    { kind: "outside-speech", state: "flagged", cues: 4, skipped: 1, unplaced: 2 },
    // La confianza no la mide el motor local: `not-measured` es la verdad y decirlo `clean` sería un
    // parte de buena salud sobre algo que nadie comprobó.
    { kind: "low-confidence", state: "not-measured", cues: 4, skipped: 1, unplaced: 0 }
  ];
}

export function fakeProjectVersions(): DesktopProjectVersion[] {
  return [
    { savedAt: "2026-08-25T14:02:11.000Z", cueCount: 4, editCount: 1, charactersPerLine: 42, maxLines: 2, minGapMs: 83 },
    { savedAt: "2026-08-24T09:41:03.000Z", cueCount: 4, editCount: 0, charactersPerLine: 42, maxLines: 2, minGapMs: 80 }
  ];
}

export function fakeStudioDocument(
  overrides: Partial<DesktopStudioDocument> = {}
): DesktopStudioDocument {
  return {
    sessionId: "sesion-cacao",
    mediaUrl: "sincro-media://sesion-cacao",
    waveformDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    durationMs: 785_076,
    sourceStartMs: 0,
    trackOrdinal: 0,
    charactersPerLine: 42,
    maxLines: 2,
    minGapMs: 83,
    cues: fakeStudioCues(),
    warningCount: 2,
    hints: fakeEditorialHints(),
    lanes: fakeEditorialLanes(),
    restoredEdits: 1,
    transcriptChanged: false,
    versions: fakeProjectVersions(),
    ...overrides
  };
}

export function fakeRecomposeResult(): DesktopStudioRecomposeResult {
  return {
    cues: fakeStudioCues(),
    warningCount: 2,
    hints: fakeEditorialHints(),
    lanes: fakeEditorialLanes(),
    charactersPerLine: 42,
    maxLines: 2,
    minGapMs: 83
  };
}

export function fakeConformResult(): DesktopConformResult {
  return {
    mediaUrl: "sincro-media://sesion-cacao-v2",
    waveformDataUrl: null,
    durationMs: 742_300,
    cues: fakeStudioCues(),
    hints: fakeEditorialHints(),
    // El VAD corrió sobre el corte viejo, así que sus intervalos ya no describen esta línea de
    // tiempo: los dos carriles salen sin medir y el contrato dice que hay que declararlo.
    lanes: [
      { kind: "outside-speech", state: "not-measured", cues: 4, skipped: 0, unplaced: 0 },
      { kind: "low-confidence", state: "not-measured", cues: 4, skipped: 0, unplaced: 0 }
    ],
    orphans: [
      { startMs: 120_400, endMs: 123_900, text: "Ese plano ya no está.", reason: "material-eliminado" },
      { startMs: 400_100, endMs: 402_700, text: "Y este cue lo parte un corte.", reason: "cue-partido-por-un-corte" }
    ],
    warningCount: 2,
    targetCoverage: 0.94,
    runs: 3
  };
}

export function fakeShotResult(overrides: Partial<DesktopShotResult> = {}): DesktopShotResult {
  return {
    shots: [0, 4_200, 9_800, 15_040],
    fps: 24_000 / 1_001,
    cached: true,
    failure: null,
    ...overrides
  };
}

export function fakeStudioSaveResult(): DesktopStudioSaveResult {
  return {
    srtPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.srt",
    textPath: "D:\\Sincro Studio\\Subtítulos\\La Revolución del Cacao.txt",
    vttPath: null,
    jsonPath: null,
    qaPath: "D:\\Sincro Studio\\artifacts\\trabajo-cacao\\revision.qa.json",
    cueCount: 4,
    warningCount: 2,
    projectPath: "D:\\Sincro Studio\\La Revolución del Cacao.sincro-proyecto.json",
    versions: fakeProjectVersions()
  };
}

export function fakeStudioPersistResult(): DesktopStudioPersistResult {
  return {
    projectPath: "D:\\Sincro Studio\\La Revolución del Cacao.sincro-proyecto.json",
    editCount: 1,
    reviewCount: 1
  };
}

/** Un perfil del usuario junto a los tres de fábrica **de verdad**, no una copia de sus números. */
export function fakeUserQcProfile(): QcProfile {
  const factory = FACTORY_QC_PROFILES[0];
  if (!factory) throw new Error("FACTORY_QC_PROFILES está vacío: el núcleo de QC cambió.");
  return {
    id: "user-canal-publico",
    name: "Canal público · 39 caracteres",
    origin: "user",
    limits: { ...factory.limits, maxCharactersPerLine: 39, minGapMs: 100 },
    severity: { ...factory.severity, reading_speed: "blocking" }
  };
}

export function fakeQcProfilesSnapshot(
  overrides: Partial<DesktopQcProfilesSnapshot> = {}
): DesktopQcProfilesSnapshot {
  return {
    profiles: [...FACTORY_QC_PROFILES, fakeUserQcProfile()],
    selectedProfileId: "user-canal-publico",
    discardedProfileCount: 0,
    storeStatus: "ok",
    ...overrides
  };
}

export function fakeComputeCapabilities(
  overrides: Partial<DesktopComputeCapabilities> = {}
): DesktopComputeCapabilities {
  return {
    backend: "cuda",
    deviceName: "NVIDIA GeForce RTX 3070",
    unifiedMemory: false,
    localEngineSupported: true,
    ...overrides
  };
}

export function fakeMemoryReport(
  overrides: Partial<LocalEngineMemoryReport> = {}
): LocalEngineMemoryReport {
  const float16 = { precision: "float16" as const, requiredMiB: 5_800, outcome: "sufficient" as const, missingMiB: 0 };
  const int8 = { precision: "int8" as const, requiredMiB: 3_400, outcome: "sufficient" as const, missingMiB: 0 };
  const nf4 = { precision: "nf4" as const, requiredMiB: 2_400, outcome: "sufficient" as const, missingMiB: 0 };
  return {
    deviceName: "NVIDIA GeForce RTX 3070",
    freeMiB: 7_100,
    verified: true,
    requested: float16,
    precisions: [float16, int8, nf4],
    offered: null,
    ...overrides
  };
}

export function fakeLocalEngineStatus(
  overrides: Partial<DesktopLocalEngineStatus> = {}
): DesktopLocalEngineStatus {
  return {
    status: "ready",
    detail: "El motor local está instalado y responde.",
    directory: "D:\\Sincro Studio\\engine",
    gpuVariant: "cu130",
    driverVersion: 581,
    ...overrides
  };
}

export function fakeModelsSnapshot(overrides: Partial<DesktopModelsSnapshot> = {}): DesktopModelsSnapshot {
  return {
    cacheRoot: "D:\\Sincro Studio\\models",
    freeBytes: 214_748_364_800,
    models: [
      {
        id: "transcripcion",
        repository: "ejemplo/transcripcion",
        purpose: "transcription",
        requirement: "required",
        status: "ready",
        approximateBytes: 6_012_954_624,
        presentBytes: 6_012_954_624,
        neededFor: "Transcribir en este equipo.",
        detail: "Completo.",
        license: "Consulta la licencia del repositorio."
      },
      {
        id: "alineacion",
        repository: "ejemplo/alineacion",
        purpose: "alignment",
        requirement: "required",
        status: "incomplete",
        approximateBytes: 2_147_483_648,
        presentBytes: 1_073_741_824,
        neededFor: "Ajustar los tiempos palabra a palabra.",
        detail: "Faltan archivos; se puede reparar.",
        license: "Consulta la licencia del repositorio."
      },
      {
        id: "traduccion",
        repository: "ejemplo/traduccion",
        purpose: "translation",
        requirement: "optional",
        status: "missing",
        approximateBytes: 4_294_967_296,
        presentBytes: 0,
        neededFor: "Traducir sin salir del equipo.",
        detail: "Sin descargar.",
        license: "Consulta la licencia del repositorio."
      }
    ],
    missingRequired: 1,
    pendingRequiredBytes: 1_073_741_824,
    ...overrides
  };
}

export function fakeCleanupPlan(overrides: Partial<DesktopCleanupPlan> = {}): DesktopCleanupPlan {
  return {
    modelId: "alineacion",
    items: 12,
    freedBytes: 1_073_741_824,
    removesRequiredModel: false,
    detail: "Se borran los archivos incompletos y se vuelven a descargar.",
    ...overrides
  };
}

/**
 * El uso de disco por categoría.
 *
 * Se construye desde un `Record` de todas las categorías a propósito: si mañana el contrato añade
 * una, este archivo deja de compilar en vez de devolver un desglose que no suma.
 */
export function fakeStorageUsage(overrides: Partial<DesktopStorageUsage> = {}): DesktopStorageUsage {
  const bytes: Record<DesktopStorageCategory, number> = {
    jobs: 8_589_934_592,
    artifacts: 4_294_967_296,
    recordings: 1_073_741_824,
    "link-cache": 536_870_912,
    "studio-cache": 268_435_456,
    queue: 4_194_304
  };
  const categories: DesktopStorageCategoryUsage[] = (Object.keys(bytes) as DesktopStorageCategory[])
    .map((category) => ({
      category,
      bytes: bytes[category],
      entries: 14,
      referencedEntries: category === "jobs" ? 3 : 0,
      referencedBytes: category === "jobs" ? 2_147_483_648 : 0,
      oldestModifiedMs: Date.UTC(2026, 6, 1),
      partial: false,
      cleanable: category !== "queue"
    }));
  return {
    categories,
    totalBytes: Object.values(bytes).reduce((total, value) => total + value, 0),
    unresolvedQueueJobs: 0,
    measuredAtMs: Date.UTC(2026, 7, 27),
    ...overrides
  };
}

export function fakeStoragePlan(category: DesktopStorageCategory): DesktopStoragePlan {
  return {
    category,
    items: 9,
    freedBytes: 3_221_225_472,
    keptReferencedItems: 3,
    keptReferencedBytes: 2_147_483_648,
    includesReferenced: false
  };
}

export function fakeRetentionPolicy(overrides: Partial<DesktopRetentionPolicy> = {}): DesktopRetentionPolicy {
  return {
    // Apagada de fábrica: encenderla destruye trabajo del usuario y eso se decide a mano.
    enabled: false,
    days: { jobs: 0, artifacts: 0, recordings: 0, "link-cache": 30, "studio-cache": 30 },
    ...overrides
  };
}

export function fakeAzureSettings(overrides: Partial<AzureSettingsPublic> = {}): AzureSettingsPublic {
  return {
    authMode: "api-key",
    region: "eastus",
    endpoint: "https://eastus.api.cognitive.microsoft.com",
    tenantId: "organizations",
    clientId: "",
    ratePerHourUsd: 1,
    // Nunca la clave: el contrato sólo deja cruzar si está guardada (invariante 8).
    keyStored: true,
    containerSasStored: true,
    configured: true,
    connected: true,
    accountUsername: "estudio@ejemplo.com",
    lastTestedAt: "2026-08-26T18:20:00.000Z",
    ...overrides
  };
}

export function fakeJobLogSummary(overrides: Partial<DesktopJobLogSummary> = {}): DesktopJobLogSummary {
  return {
    jobId: "trabajo-cacao",
    startedAt: "2026-08-26T15:00:00.000Z",
    updatedAt: "2026-08-26T15:21:24.000Z",
    sourceName: "La Revolución del Cacao.mp4",
    provider: "local",
    outcome: "completed",
    entryCount: 148,
    sizeBytes: 74_120,
    ...overrides
  };
}

export function fakeJobLogDocument(overrides: Partial<DesktopJobLogDocument> = {}): DesktopJobLogDocument {
  return {
    ...fakeJobLogSummary(),
    entries: [
      { seq: 1, ts: "2026-08-26T15:00:00.000Z", stage: "analyzing", event: "job_started", detail: "1 pista, 13 min" },
      { seq: 2, ts: "2026-08-26T15:00:12.000Z", stage: "vad", event: "vad_completed", data: { intervalos: 412 } },
      { seq: 3, ts: "2026-08-26T15:19:02.000Z", stage: "composing", event: "cues_composed", data: { cues: 1_142 } }
    ],
    unreadableLines: 0,
    rotated: false,
    ...overrides
  };
}

export function fakeNlePluginResult(overrides: Partial<DesktopNlePluginResult> = {}): DesktopNlePluginResult {
  return {
    ok: true,
    message: "El plugin quedó instalado. Reinicia DaVinci Resolve para verlo.",
    path: "C:\\ProgramData\\Blackmagic Design\\DaVinci Resolve\\Support\\Workflow Integration Plugins\\com.sincrostudio.resolve",
    ...overrides
  };
}

export function fakeLocalEngineResult(overrides: Partial<DesktopLocalEngineResult> = {}): DesktopLocalEngineResult {
  return {
    ok: true,
    message: "El motor local quedó instalado.",
    gpuVariant: "cu130",
    ...overrides
  };
}

function fakeAzureConnectionResult(settings: AzureSettingsPublic): AzureConnectionResult {
  return {
    ok: true,
    message: "Conexión correcta.",
    testedAt: settings.lastTestedAt,
    settings
  };
}

/**
 * El puente, más lo que hace falta para empujarle sucesos desde una prueba.
 *
 * Los `emit*` existen porque los canales `on*` del contrato son el único camino por el que el
 * proceso principal habla sin que nadie le pregunte, y una prueba que no pueda dispararlos deja sin
 * mirar la mitad de la interfaz que reacciona sola.
 */
export interface FakeBridge extends SincroDesktopApi {
  /** Los métodos que la interfaz llamó, en orden. Sirve para afirmar que **no** llamó a algo. */
  readonly calls: string[];
  emitJobProgress(progress: DesktopJobProgress): void;
  emitModelProgress(progress: DesktopModelProgress): void;
  emitShotProgress(progress: DesktopShotProgress): void;
  emitConformProgress(progress: DesktopConformProgress): void;
  emitLocalEngineProgress(progress: DesktopLocalEngineProgress): void;
  emitRemoteMediaProgress(progress: RemoteMediaProgress): void;
  emitAzureDeviceCode(prompt: AzureDeviceCodePrompt): void;
  emitWindowFullscreenChange(enabled: boolean): void;
}

export interface FakeBridgeOptions {
  /** Lo que devuelve `loadExportQueue`. Vacío por omisión: una instalación recién abierta. */
  queue?: DesktopQueueItemRecord[];
  /** Sustituye métodos concretos: un `loadExportQueue` que rechaza, un `getModels` que tarda… */
  overrides?: Partial<SincroDesktopApi>;
}

export function createFakeBridge(options: FakeBridgeOptions = {}): FakeBridge {
  const calls: string[] = [];
  const jobProgress: Array<(progress: DesktopJobProgress) => void> = [];
  const modelProgress: Array<(progress: DesktopModelProgress) => void> = [];
  const shotProgress: Array<(progress: DesktopShotProgress) => void> = [];
  const conformProgress: Array<(progress: DesktopConformProgress) => void> = [];
  const engineProgress: Array<(progress: DesktopLocalEngineProgress) => void> = [];
  const remoteProgress: Array<(progress: RemoteMediaProgress) => void> = [];
  const deviceCode: Array<(prompt: AzureDeviceCodePrompt) => void> = [];
  const fullscreen: Array<(enabled: boolean) => void> = [];
  const queue = options.queue ?? [];
  const azure = fakeAzureSettings();
  let profiles = fakeQcProfilesSnapshot();

  /** Anota la llamada y devuelve el valor: así `calls` no depende de acordarse en cada método. */
  function note<T>(name: string, value: T): T {
    calls.push(name);
    return value;
  }

  /** Deja de escuchar. Todos los `on*` del contrato devuelven esto. */
  function unsubscribe<T>(listeners: T[], listener: T): () => void {
    listeners.push(listener);
    return () => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  const api: SincroDesktopApi = {
    getComputeCapabilities: async () => note("getComputeCapabilities", fakeComputeCapabilities()),
    checkLocalEngineMemory: async (precision) => note("checkLocalEngineMemory", fakeMemoryReport({
      requested: { precision, requiredMiB: 5_800, outcome: "sufficient", missingMiB: 0 }
    })),
    getModels: async () => note("getModels", fakeModelsSnapshot()),
    downloadModel: async () => note("downloadModel", fakeModelsSnapshot()),
    cancelModelDownload: async () => note("cancelModelDownload", true),
    getHuggingFaceTokenStatus: async () => note<DesktopHuggingFaceTokenStatus>("getHuggingFaceTokenStatus", { present: true }),
    setHuggingFaceToken: async () => note<DesktopHuggingFaceTokenStatus>("setHuggingFaceToken", { present: true }),
    clearHuggingFaceToken: async () => note<DesktopHuggingFaceTokenStatus>("clearHuggingFaceToken", { present: false }),
    planModelCleanup: async (id) => note("planModelCleanup", fakeCleanupPlan({ modelId: id })),
    applyModelCleanup: async () => note("applyModelCleanup", fakeModelsSnapshot()),
    onModelProgress: (listener) => note("onModelProgress", unsubscribe(modelProgress, listener)),
    getStorageUsage: async () => note("getStorageUsage", fakeStorageUsage()),
    planStorageCleanup: async (category) => note("planStorageCleanup", fakeStoragePlan(category)),
    applyStorageCleanup: async () => note("applyStorageCleanup", fakeStorageUsage()),
    getRetentionPolicy: async () => note("getRetentionPolicy", fakeRetentionPolicy()),
    saveRetentionPolicy: async (policy) => note("saveRetentionPolicy", policy),
    pickMedia: async () => note("pickMedia", fakeMediaInspection().path),
    pickMediaFiles: async () => note("pickMediaFiles", [fakeMediaInspection().path]),
    getPathForFile: () => note("getPathForFile", fakeMediaInspection().path),
    inspectMedia: async (path) => note("inspectMedia", fakeMediaInspection({ path })),
    inspectRemoteMedia: async (url) => note("inspectRemoteMedia", fakeMediaInspection({
      filename: "video-del-enlace.webm",
      sourceType: "url",
      sourceUrl: url
    })),
    startAudioRecording: async (mimeType) => note("startAudioRecording", { id: "grabacion-1", mimeType }),
    appendAudioRecording: async () => note("appendAudioRecording", undefined),
    finishAudioRecording: async () => note("finishAudioRecording", fakeMediaInspection({
      filename: "Grabación 2026-08-27.webm",
      sourceType: "recording",
      durationMs: 96_000
    })),
    cancelAudioRecording: async () => note("cancelAudioRecording", undefined),
    loadExportQueue: async () => note("loadExportQueue", queue),
    saveExportQueue: async () => note("saveExportQueue", undefined),
    openStudio: async () => note("openStudio", fakeStudioDocument()),
    recomposeStudio: async () => note("recomposeStudio", fakeRecomposeResult()),
    persistStudioProject: async () => note("persistStudioProject", fakeStudioPersistResult()),
    restoreStudioVersion: async () => note("restoreStudioVersion", fakeRecomposeResult()),
    saveStudio: async () => note("saveStudio", fakeStudioSaveResult()),
    conformStudio: async () => note("conformStudio", fakeConformResult()),
    onConformProgress: (listener) => note("onConformProgress", unsubscribe(conformProgress, listener)),
    detectShots: async () => note("detectShots", fakeShotResult()),
    cancelShots: async () => note("cancelShots", false),
    onShotProgress: (listener) => note("onShotProgress", unsubscribe(shotProgress, listener)),
    listQcProfiles: async () => note("listQcProfiles", profiles),
    saveQcProfile: async (profile) => {
      // El proceso principal normaliza antes de guardar; aquí basta con no dejar dos veces el mismo
      // identificador, que es lo que la interfaz sí vería.
      profiles = {
        ...profiles,
        profiles: [...profiles.profiles.filter((entry) => entry.id !== profile.id), profile]
      };
      return note("saveQcProfile", profiles);
    },
    deleteQcProfile: async (id) => {
      profiles = { ...profiles, profiles: profiles.profiles.filter((entry) => entry.id !== id) };
      return note("deleteQcProfile", profiles);
    },
    selectQcProfile: async (id) => {
      profiles = { ...profiles, selectedProfileId: id };
      return note("selectQcProfile", profiles);
    },
    evaluateQcDocument: async (request): Promise<QcReport> => {
      const profile = profiles.profiles.find((entry) => entry.id === request.profileId)
        ?? profiles.profiles[0];
      if (!profile) throw new Error("No hay ni un perfil de QC en el doble.");
      // El núcleo de verdad, no una copia: un reporte inventado no comparte ni una regla con el que
      // la aplicación entrega, y la interfaz se estaría probando contra otra cosa.
      return note("evaluateQcDocument", evaluateQc({
        cues: request.cues,
        profile,
        ...(request.mediaDurationMs === undefined ? {} : { mediaDurationMs: request.mediaDurationMs }),
        ...(request.frameRate === undefined ? {} : { frameRate: request.frameRate }),
        ...(request.documentName === undefined ? {} : { documentName: request.documentName }),
        generatedAt: "2026-08-27T12:00:00.000Z"
      }));
    },
    exportQcReport: async (request) => note("exportQcReport", {
      path: `D:\\Sincro Studio\\Informes\\reporte.${request.format}`,
      format: request.format
    }),
    exportDiagnostics: async () => note("exportDiagnostics", { path: "D:\\Sincro Studio\\diagnostico.json" }),
    getAppVersion: async () => note("getAppVersion", "0.0.1"),
    recoverableBlocks: async () => note("recoverableBlocks", null),
    listJobLogs: async () => note("listJobLogs", [fakeJobLogSummary()]),
    readJobLog: async (jobId) => note("readJobLog", fakeJobLogDocument({ jobId })),
    exportJobLog: async () => note("exportJobLog", { path: "D:\\Sincro Studio\\registro.jsonl" }),
    setWindowFullscreen: async (enabled) => note("setWindowFullscreen", enabled),
    startLocalJob: async (request) => note("startLocalJob", fakeJobResult({ provider: request.provider })),
    getAzureSettings: async () => note("getAzureSettings", azure),
    saveAzureSettings: async (settings: AzureSettingsInput) => note("saveAzureSettings", fakeAzureSettings({
      authMode: settings.authMode,
      region: settings.region,
      endpoint: settings.endpoint,
      tenantId: settings.tenantId,
      clientId: settings.clientId,
      ratePerHourUsd: settings.ratePerHourUsd
    })),
    testAzureConnection: async () => note("testAzureConnection", fakeAzureConnectionResult(azure)),
    connectAzureAccount: async () => note("connectAzureAccount", fakeAzureConnectionResult(azure)),
    disconnectAzure: async () => note("disconnectAzure", fakeAzureSettings({
      keyStored: false,
      containerSasStored: false,
      configured: false,
      connected: false,
      accountUsername: ""
    })),
    installResolvePlugin: async () => note("installResolvePlugin", fakeNlePluginResult()),
    localEngineStatus: async () => note("localEngineStatus", fakeLocalEngineStatus()),
    installLocalEngine: async () => note("installLocalEngine", fakeLocalEngineResult()),
    cancelLocalEngineInstall: async () => note("cancelLocalEngineInstall", false),
    onLocalEngineProgress: (listener) => note("onLocalEngineProgress", unsubscribe(engineProgress, listener)),
    openExternal: async () => note("openExternal", undefined),
    cancelJob: async () => note("cancelJob", true),
    openOutput: async () => note("openOutput", undefined),
    onJobProgress: (listener) => note("onJobProgress", unsubscribe(jobProgress, listener)),
    onRemoteMediaProgress: (listener) => note("onRemoteMediaProgress", unsubscribe(remoteProgress, listener)),
    onAzureDeviceCode: (listener) => note("onAzureDeviceCode", unsubscribe(deviceCode, listener)),
    onWindowFullscreenChange: (listener) => note("onWindowFullscreenChange", unsubscribe(fullscreen, listener)),
    ...options.overrides
  };

  return {
    ...api,
    calls,
    emitJobProgress: (progress) => { for (const listener of [...jobProgress]) listener(progress); },
    emitModelProgress: (progress) => { for (const listener of [...modelProgress]) listener(progress); },
    emitShotProgress: (progress) => { for (const listener of [...shotProgress]) listener(progress); },
    emitConformProgress: (progress) => { for (const listener of [...conformProgress]) listener(progress); },
    emitLocalEngineProgress: (progress) => { for (const listener of [...engineProgress]) listener(progress); },
    emitRemoteMediaProgress: (progress) => { for (const listener of [...remoteProgress]) listener(progress); },
    emitAzureDeviceCode: (prompt) => { for (const listener of [...deviceCode]) listener(prompt); },
    emitWindowFullscreenChange: (enabled) => { for (const listener of [...fullscreen]) listener(enabled); }
  };
}

/**
 * El mínimo de navegador que la interfaz necesita para **construirse**, y ni una pieza más.
 *
 * `App` lee `localStorage` dentro de los inicializadores de `useState` y `navigator.language` cuando
 * no hay idioma guardado, así que sin esto el componente ni siquiera llega a renderizarse. Es un
 * mapa en memoria, no un navegador: no hay `document`, no hay eventos y no hay diseño. Todo lo que
 * dependa de un DOM vivo queda fuera de estas pruebas **por diseño**; ver la cabecera de
 * `ui-render-e2e.test.ts`.
 *
 * Va aquí y jamás en `apps/`: el producto corre dentro de Electron, donde todo esto es real.
 */
export interface RendererGlobals {
  /** Lo guardado entre sesiones. Escribe aquí antes de renderizar para elegir idioma, tema… */
  storage: Map<string, string>;
  /** Pone o quita el puente. `null` es la vista previa web, donde `window.sincro` no existe. */
  setBridge(bridge: SincroDesktopApi | null): void;
  /** El idioma del sistema, que sólo manda cuando no hay ninguno guardado. */
  setSystemLanguage(language: string): void;
  restore(): void;
}

export function installRendererGlobals(): RendererGlobals {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const storage = new Map<string, string>();
  const localStorage = {
    getItem: (key: string): string | null => storage.get(key) ?? null,
    setItem: (key: string, value: string): void => void storage.set(key, String(value)),
    removeItem: (key: string): void => void storage.delete(key),
    clear: (): void => storage.clear(),
    key: (index: number): string | null => [...storage.keys()][index] ?? null,
    get length(): number { return storage.size; }
  };
  const navigator = { language: "es-EC" };
  const windowLike: { sincro?: SincroDesktopApi; localStorage: typeof localStorage } = { localStorage };

  function define(name: string, value: unknown): void {
    if (!previous.has(name)) previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  define("localStorage", localStorage);
  define("navigator", navigator);
  define("window", windowLike);

  return {
    storage,
    setBridge: (bridge) => {
      if (bridge === null) delete windowLike.sincro;
      else windowLike.sincro = bridge;
    },
    setSystemLanguage: (language) => { navigator.language = language; },
    restore: () => {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      previous.clear();
    }
  };
}
