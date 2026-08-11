import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, open, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  qcReportPrintOptions,
  qcReportWindowOptions,
  renderQcReportPdfWith,
  type QcPdfHost,
  type QcPdfPrintOptions,
  type QcPdfWindow,
  type QcPdfWindowOptions
} from "../apps/desktop/src/qc-pdf-plan.js";
import {
  MAXIMUM_USER_QC_PROFILES,
  QcProfileStore,
  quarantineNotice,
  quarantineQcProfileStore,
  readQcProfileStore,
  writeQcProfileStoreAtomically
} from "../apps/desktop/src/qc-profile-store.js";
import {
  escapeHtml,
  qcPdfLanguage,
  qcReportHtml,
  QC_PDF_MAXIMUM_ISSUES
} from "../apps/desktop/src/qc-report-html.js";
import {
  validateQcCues,
  validateQcEvaluateRequest,
  validateQcExportRequest,
  validateQcFrameRate,
  validateQcReport
} from "../apps/desktop/src/validation.js";
import {
  createUserQcProfile,
  DEFAULT_QC_PROFILE,
  DEFAULT_QC_PROFILE_ID,
  DEFAULT_SUBTITLE_CONFIG,
  evaluateQc,
  FACTORY_QC_PROFILES,
  qcLimitsFromSubtitleConfig,
  type QcMeasurableCue,
  type QcProfile,
  type QcReport
} from "../packages/subtitle-core/src/index.js";
import { qcReportRows } from "../packages/subtitle-core/src/qc-report.js";

/**
 * La capa del proceso principal de P1-14: persistencia de perfiles, validación de lo que llega por
 * el puente y el documento HTML que se imprime a PDF.
 *
 * Lo que se prueba aquí no es «que funcione»: es que un archivo corrupto no impida arrancar, que un
 * perfil del usuario no pueda hacerse pasar por uno de fábrica, que una escritura interrumpida no
 * deje al usuario sin sus perfiles y que un subtítulo con `<script>` dentro acabe siendo texto en el
 * informe que el usuario **envía a su cliente**.
 */

async function temporaryStorePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sincro-qc-"));
  return join(directory, "qc-profiles.json");
}

const USER_LIMITS = qcLimitsFromSubtitleConfig(DEFAULT_SUBTITLE_CONFIG);

function userProfile(id: string, name = "Perfil del cliente"): QcProfile {
  return createUserQcProfile({ id, name, limits: { ...USER_LIMITS, maxCharactersPerLine: 37 } });
}

function storeFile(profiles: unknown[], selectedProfileId = DEFAULT_QC_PROFILE_ID, version = 1): string {
  return `${JSON.stringify({ schema: "sincro-qc-profiles", version, selectedProfileId, profiles })}\n`;
}

async function siblings(path: string): Promise<string[]> {
  return readdir(join(path, ".."));
}

function measurableCue(id: number, startMs: number, endMs: number, text: string): QcMeasurableCue {
  return { id, startMs, endMs, text, lines: [text] };
}

/** Los nueve idiomas del documento que el usuario le manda a su cliente. */
const PDF_LANGUAGES = ["es", "en", "de", "fr", "it", "pt", "ja", "ko", "zh"] as const;

/** Tres líneas bajo un perfil que admite dos: la única forma de disparar `too_many_lines`. */
function threeLineReport(): QcReport {
  return evaluateQc({
    cues: [{ id: 1, startMs: 0, endMs: 3_000, text: "una\ndos\ntres", lines: ["una", "dos", "tres"] }],
    profile: DEFAULT_QC_PROFILE,
    documentName: "entrega.srt"
  });
}

test("sin archivo, los perfiles son los de fábrica y la selección el predeterminado", async () => {
  const path = await temporaryStorePath();
  const snapshot = await new QcProfileStore(path).snapshot();
  assert.deepEqual(snapshot.profiles.map((profile) => profile.id), FACTORY_QC_PROFILES.map((profile) => profile.id));
  assert.equal(snapshot.selectedProfileId, DEFAULT_QC_PROFILE_ID);
  assert.equal(snapshot.discardedProfileCount, 0);
});

test("guardar un perfil lo persiste y lo añade después de los de fábrica", async () => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  const snapshot = await store.save(userProfile("cliente-a"));
  assert.equal(snapshot.profiles.length, FACTORY_QC_PROFILES.length + 1);
  assert.equal(snapshot.profiles.at(-1)?.id, "cliente-a");
  // La selección no se mueve al guardar: elegir es otra acción y tiene su propio canal.
  assert.equal(snapshot.selectedProfileId, DEFAULT_QC_PROFILE_ID);

  const written = JSON.parse(await readFile(path, "utf8")) as { profiles: QcProfile[]; version: number };
  assert.equal(written.version, 1);
  // En el archivo sólo van los del usuario: si se guardaran los de fábrica, editarlo a mano
  // cambiaría qué mide «Estricto» y el perfil dejaría de significar lo mismo en cada instalación.
  assert.deepEqual(written.profiles.map((profile) => profile.id), ["cliente-a"]);
  assert.deepEqual((await new QcProfileStore(path).snapshot()).profiles.at(-1), snapshot.profiles.at(-1));
});

test("la escritura no deja temporales detrás", async () => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  await store.save(userProfile("cliente-a"));
  await store.save(userProfile("cliente-b"));
  assert.deepEqual((await siblings(path)).filter((name) => name.endsWith(".tmp")), []);
});

test("un temporal olvidado por un corte de luz no ensucia la lectura", async () => {
  const path = await temporaryStorePath();
  await new QcProfileStore(path).save(userProfile("cliente-a"));
  // Justo lo que dejaría una escritura interrumpida entre el volcado y el `rename`.
  await writeFile(`${path}.abandonado.tmp`, "{ a medio escribir", "utf8");
  const content = await readQcProfileStore(path);
  assert.deepEqual(content.profiles.map((profile) => profile.id), ["cliente-a"]);
  assert.equal(content.status, "ok");
});

test("un archivo corrupto degrada a los perfiles de fábrica en vez de impedir el arranque", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, "{ esto no es JSON", "utf8");
  const content = await readQcProfileStore(path);
  assert.equal(content.status, "corrupt");
  assert.deepEqual(content.profiles, []);
  assert.equal(content.selectedProfileId, DEFAULT_QC_PROFILE_ID);
  const snapshot = await new QcProfileStore(path).snapshot();
  assert.deepEqual(snapshot.profiles.map((profile) => profile.id), FACTORY_QC_PROFILES.map((profile) => profile.id));
});

test("en qué estado se leyó el archivo cruza el puente", async () => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  assert.equal((await store.snapshot()).storeStatus, "ok");
  await writeFile(path, "{ corrupto", "utf8");
  // Sin este campo la interfaz recibía la misma lista corta con el archivo roto y con el archivo
  // bloqueado, y el único aviso era un `console.warn` que en una aplicación empaquetada no ve nadie.
  assert.equal((await new QcProfileStore(path).snapshot()).storeStatus, "corrupt");
  // Después de escribir, el estado describe el archivo que hay ahora y no el que había al leer.
  const saved = await new QcProfileStore(path).save(userProfile("cliente-a"));
  assert.equal(saved.storeStatus, "ok");
  assert.equal(saved.discardedProfileCount, 0);
});

test("un archivo de una versión futura no se interpreta a medias", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, storeFile([userProfile("cliente-a")], DEFAULT_QC_PROFILE_ID, 2), "utf8");
  assert.equal((await readQcProfileStore(path)).status, "corrupt");
});

test("un archivo desmesurado no se lee: no puede congelar el arranque", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, `{"schema":"sincro-qc-profiles","version":1,"profiles":[],"c":"${"x".repeat(1_100_000)}"}`, "utf8");
  assert.equal((await readQcProfileStore(path)).status, "corrupt");
});

test("guardar sobre un archivo ilegible lo conserva en vez de borrarlo", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, "{ corrupto", "utf8");
  await new QcProfileStore(path).save(userProfile("cliente-a"));
  const kept = (await siblings(path)).filter((name) => name.includes(".ilegible-"));
  assert.equal(kept.length, 1);
  assert.equal(await readFile(join(path, "..", kept[0]!), "utf8"), "{ corrupto");
  assert.deepEqual((await readQcProfileStore(path)).profiles.map((profile) => profile.id), ["cliente-a"]);
});

test("un perfil descartado se conserva antes de reescribir el archivo", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, storeFile([{ ...userProfile("roto"), limits: { ...USER_LIMITS, minDurationMs: "mil" } }]), "utf8");
  const content = await readQcProfileStore(path);
  assert.equal(content.discardedProfileCount, 1);
  assert.deepEqual(content.profiles, []);
  // Sin esta copia, guardar cualquier otro perfil borraría para siempre el que no se pudo leer.
  const snapshot = await new QcProfileStore(path).save(userProfile("cliente-a"));
  assert.equal(snapshot.discardedProfileCount, 1);
  assert.equal((await siblings(path)).filter((name) => name.includes(".ilegible-")).length, 1);
});

test("un perfil del archivo no puede suplantar a uno de fábrica", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, storeFile([
    { ...DEFAULT_QC_PROFILE, limits: { ...USER_LIMITS, maxCharactersPerLine: 12 }, origin: "user" },
    { ...userProfile("factory-strict"), id: "factory-strict" }
  ]), "utf8");
  const content = await readQcProfileStore(path);
  assert.deepEqual(content.profiles, []);
  assert.equal(content.discardedProfileCount, 2);
  const snapshot = await new QcProfileStore(path).snapshot();
  const factory = snapshot.profiles.find((profile) => profile.id === DEFAULT_QC_PROFILE_ID);
  assert.equal(factory?.limits.maxCharactersPerLine, DEFAULT_SUBTITLE_CONFIG.maxCharactersPerLine);
  assert.equal(factory?.origin, "factory");
});

test("guardar con el identificador de un perfil de fábrica se rechaza", async () => {
  const store = new QcProfileStore(await temporaryStorePath());
  await assert.rejects(() => store.save({ ...DEFAULT_QC_PROFILE, origin: "user" }), TypeError);
  await assert.rejects(() => store.save({ ...userProfile("cliente-a"), id: "factory-strict" }), TypeError);
  // Un perfil que se declara de fábrica tampoco: el origen lo decide el programa, no el archivo.
  const declared = await store.save({ ...userProfile("cliente-a"), origin: "factory" });
  assert.equal(declared.profiles.at(-1)?.origin, "user");
});

test("un perfil de fábrica no se puede borrar", async () => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  await assert.rejects(() => store.remove(DEFAULT_QC_PROFILE_ID), /fábrica/u);
  await assert.rejects(() => store.remove("factory-structural"), /fábrica/u);
  const snapshot = await store.snapshot();
  assert.equal(snapshot.profiles.filter((profile) => profile.origin === "factory").length, FACTORY_QC_PROFILES.length);
});

test("borrar el perfil elegido devuelve la selección al predeterminado", async () => {
  const store = new QcProfileStore(await temporaryStorePath());
  await store.save(userProfile("cliente-a"));
  assert.equal((await store.select("cliente-a")).selectedProfileId, "cliente-a");
  assert.equal((await store.remove("cliente-a")).selectedProfileId, DEFAULT_QC_PROFILE_ID);
  await assert.rejects(() => store.remove("cliente-a"), /ya no existe/u);
});

test("una selección que ya no existe vuelve al predeterminado al leer", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, storeFile([], "cliente-que-ya-no-esta"), "utf8");
  assert.equal((await readQcProfileStore(path)).selectedProfileId, DEFAULT_QC_PROFILE_ID);
  await assert.rejects(() => new QcProfileStore(path).select("cliente-que-ya-no-esta"), /ya no existe/u);
});

test("dos identificadores repetidos en el archivo no producen dos perfiles", async () => {
  const path = await temporaryStorePath();
  await writeFile(path, storeFile([userProfile("cliente-a"), userProfile("cliente-a", "Otro")]), "utf8");
  const content = await readQcProfileStore(path);
  assert.deepEqual(content.profiles.map((profile) => profile.name), ["Perfil del cliente"]);
  assert.equal(content.discardedProfileCount, 1);
});

test("el archivo no admite más perfiles que el tope", async () => {
  const path = await temporaryStorePath();
  const many = Array.from({ length: MAXIMUM_USER_QC_PROFILES + 5 }, (_value, index) => userProfile(`cliente-${index}`));
  await writeFile(path, storeFile(many), "utf8");
  const content = await readQcProfileStore(path);
  assert.equal(content.profiles.length, MAXIMUM_USER_QC_PROFILES);
  assert.equal(content.discardedProfileCount, 5);
});

test("dos guardados simultáneos no se pisan", async () => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  await Promise.all([store.save(userProfile("cliente-a")), store.save(userProfile("cliente-b"))]);
  const content = await readQcProfileStore(path);
  assert.deepEqual(content.profiles.map((profile) => profile.id).sort(), ["cliente-a", "cliente-b"]);
});

test("el perfil con el que se mide se resuelve por identificador", async () => {
  const store = new QcProfileStore(await temporaryStorePath());
  await store.save(userProfile("cliente-a"));
  assert.equal((await store.profile("cliente-a")).limits.maxCharactersPerLine, 37);
  assert.equal((await store.profile(DEFAULT_QC_PROFILE_ID)).origin, "factory");
  await assert.rejects(() => store.profile("no-existe"), /ya no existe/u);
  await assert.rejects(() => store.profile(42), TypeError);
});

test("una escritura que falla deja intacto el archivo anterior", { skip: process.platform !== "win32" }, async () => {
  // En Windows un descriptor abierto impide el `rename`, que es la forma más parecida a un corte a
  // media escritura que se puede provocar. En POSIX el `rename` sí se completaría, así que la prueba
  // sólo tiene sentido aquí; el resto de la escritura atómica se comprueba en las otras pruebas.
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  await store.save(userProfile("cliente-a"));
  const anterior = await readFile(path, "utf8");
  const handle = await open(path, "r+");
  try {
    await assert.rejects(() => store.save(userProfile("cliente-b")), (error: Error) => {
      // El mensaje de un fallo de disco trae la ruta entera y este mensaje llega a la interfaz: el
      // nombre del usuario no puede viajar dentro (invariante 8).
      assert.match(error.message, /No se pudieron guardar los perfiles/u);
      assert.equal(error.message.includes(userInfo().username), false);
      return true;
    });
  } finally {
    await handle.close();
  }
  assert.equal(await readFile(path, "utf8"), anterior);
  assert.deepEqual((await siblings(path)).filter((name) => name.endsWith(".tmp")), []);
});

test("apartar un archivo que no existe no revienta", async () => {
  assert.equal(await quarantineQcProfileStore(await temporaryStorePath()), null);
});

test("el aviso no puede prometer una copia que no se hizo", () => {
  assert.equal(
    quarantineNotice("El archivo de perfiles no se pudo interpretar", "qc-profiles.ilegible-2026-08-11.json"),
    "El archivo de perfiles no se pudo interpretar; el archivo anterior se conservó como qc-profiles.ilegible-2026-08-11.json."
  );
  // `quarantineQcProfileStore` devuelve null cuando el `rename` falla. Prometer ahí una copia con
  // fecha es una afirmación falsa justo en el registro que alguien lee cuando le faltan sus perfiles.
  const sinCopia = quarantineNotice("El archivo de perfiles no se pudo interpretar", null);
  assert.match(sinCopia, /NO se pudo conservar/u);
  assert.equal(sinCopia.includes("se conservó"), false);
});

/** Niega la lectura del archivo con las ACL de Windows: es la forma real de provocar un EPERM. */
function denyRead(path: string, restore = false): void {
  const flags = restore ? ["/remove:d", userInfo().username] : ["/deny", `${userInfo().username}:(R)`];
  execFileSync("icacls", [path, ...flags], { stdio: "pipe" });
}

test("«ahora no se puede leer» no se trata como «está corrupto»", { skip: process.platform !== "win32" }, async (t) => {
  const path = await temporaryStorePath();
  const store = new QcProfileStore(path);
  await store.save(userProfile("cliente-a"));
  const anterior = await readFile(path, "utf8");
  denyRead(path);
  try {
    const content = await readQcProfileStore(path);
    // Si la máquina ignora el deny —cuenta con privilegios de más—, la prueba no puede afirmar nada.
    if (content.status !== "unavailable") {
      t.skip("las ACL no impidieron la lectura en esta máquina");
      return;
    }
    assert.deepEqual(content.profiles, []);
    // Y el estado llega hasta la interfaz: enseñar la lista corta sin decir que ahora mismo no se
    // pudo leer le haría rehacer encima unos perfiles que siguen estando en el disco.
    assert.equal((await store.snapshot()).storeStatus, "unavailable");
    // Lo que un antivirus tiene abierto un instante no es un archivo corrupto: apartarlo con fecha y
    // reescribirlo dejaría al usuario con un solo perfil donde tenía todos los suyos.
    await assert.rejects(() => store.save(userProfile("cliente-b")), /no se escribió nada/u);
    assert.deepEqual((await siblings(path)).filter((name) => name.includes(".ilegible-")), []);
    // Y medir con ese perfil tampoco puede decir «ya no existe»: existe, no se pudo mirar.
    await assert.rejects(() => store.profile("cliente-a"), /no se pudieron leer/u);
  } finally {
    denyRead(path, true);
  }
  assert.equal(await readFile(path, "utf8"), anterior);
});

test("la escritura atómica sustituye el contenido entero", async () => {
  const path = await temporaryStorePath();
  await writeQcProfileStoreAtomically(path, "uno");
  await writeQcProfileStoreAtomically(path, "dos");
  assert.equal(await readFile(path, "utf8"), "dos");
});

test("el texto de un cue no puede abrir una etiqueta en el informe", () => {
  const report = evaluateQc({
    cues: [measurableCue(1, 0, 100, "</style><script>fetch('https://ejemplo.invalido')</script>")],
    profile: DEFAULT_QC_PROFILE,
    documentName: "<img src=x onerror=alert(1)>.srt"
  });
  const html = qcReportHtml(report, "es");
  // Lo que importa es que no se abra ninguna etiqueta. El texto «onerror=» sí sigue estando, y tiene
  // que estar: es el subtítulo del usuario y el informe lo enseña tal cual, como texto inerte.
  assert.equal(html.includes("<script"), false);
  assert.equal(html.includes("</style><script>"), false);
  assert.equal(html.includes("<img"), false);
  assert.ok(html.includes("&lt;/style&gt;&lt;script&gt;"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;.srt"));
  // Tercera barrera, además del escapado y de la ventana sin JavaScript.
  assert.ok(html.includes("Content-Security-Policy"));
  assert.ok(html.includes("default-src 'none'"));
});

test("el nombre del perfil también se escapa", () => {
  // Sin barras: `validateQcProfile` ya las rechaza porque una ruta dentro del nombre acabaría en el
  // informe (invariante 8). Lo que queda por comprobar es el resto del juego.
  const profile: QcProfile = { ...DEFAULT_QC_PROFILE, name: "Cliente \"A\" & <b>socios" };
  const html = qcReportHtml(evaluateQc({ cues: [], profile }), "es");
  assert.equal(html.includes("<b>socios"), false);
  assert.ok(html.includes("Cliente &quot;A&quot; &amp; &lt;b&gt;socios"));
});

test("escapeHtml cubre el juego completo", () => {
  assert.equal(escapeHtml("<&>\"'"), "&lt;&amp;&gt;&quot;&#39;");
  // El ampersand primero: al revés, `&lt;` volvería a escaparse y saldría `&amp;lt;`.
  assert.equal(escapeHtml("&lt;"), "&amp;lt;");
});

test("un carácter de control del cue no llega crudo al documento entregado", () => {
  const report = evaluateQc({
    cues: [measurableCue(1, 0, 100, "\u0000\u0007control\u001b[31m")],
    profile: DEFAULT_QC_PROFILE
  });
  const html = qcReportHtml(report, "es");
  // Un NUL crudo hace que varias herramientas traten el archivo como binario, y el informe se envía
  // a un cliente. El tabulador, el salto de línea y el retorno sí son legítimos y siguen pasando.
  assert.equal(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(html), false);
  assert.ok(html.includes("\uFFFD\uFFFDcontrol\uFFFD[31m"));
  assert.equal(escapeHtml("a\tb\nc\rd"), "a\tb\nc\rd");
  // Se sustituyen uno a uno en vez de borrarse: el informe publica la medida al lado del texto, y
  // quitar caracteres dejaría una línea de «43 caracteres» con 40 a la vista.
  assert.equal(escapeHtml("a\u0000b\u0007c").length, 5);
});

test("una clave heredada de Object.prototype no revienta la exportación", () => {
  const report = evaluateQc({ cues: [], profile: DEFAULT_QC_PROFILE });
  // `copy.caveats["toString"]` devuelve la función heredada, el `??` no salta y `escapeHtml` recibía
  // una función: `value.replace is not a function` y el PDF muerto. El validador es quien cierra el
  // origen; aquí lo que se fija es que el documento imprima la clave técnica antes que reventar.
  const heredado = { ...report, caveats: ["toString", "constructor"] as unknown as QcReport["caveats"] };
  const html = qcReportHtml(heredado, "es");
  assert.ok(html.includes("<li>toString</li>"));
  assert.ok(html.includes("<li>constructor</li>"));
});

test("el idioma llega como venga y siempre hay documento", () => {
  assert.equal(qcPdfLanguage("ja"), "ja");
  assert.equal(qcPdfLanguage("pt-BR"), "pt");
  assert.equal(qcPdfLanguage("ZH_cn"), "zh");
  assert.equal(qcPdfLanguage("klingon"), "es");
  assert.equal(qcPdfLanguage(""), "es");
  // `interfaceLanguage` no es un juego cerrado al llegar aquí: `validateQcExportRequest` sólo exige
  // una cadena. Con `in`, «constructor» pasaba por idioma, `QC_PDF_COPY.constructor` devolvía la
  // función `Object` y exportar el PDF moría con «Cannot convert undefined or null to object».
  assert.equal(qcPdfLanguage("constructor"), "es");
  assert.equal(qcPdfLanguage("CONSTRUCTOR-br"), "es");
  assert.equal(qcPdfLanguage("toString"), "es");
  const report = evaluateQc({ cues: [], profile: DEFAULT_QC_PROFILE });
  assert.ok(qcReportHtml(report, "constructor").includes("Informe de control de calidad"));
});

test("el informe se traduce y declara lo que no comprobó", () => {
  const structural = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-structural")!;
  const report = evaluateQc({
    cues: [measurableCue(1, 0, 100, "こんにちは、これはテストです")],
    profile: structural,
    documentName: "エピソード 1.srt"
  });
  const japanese = qcReportHtml(report, "ja");
  assert.ok(japanese.includes("字幕品質チェック報告書"));
  assert.ok(japanese.includes("エピソード 1.srt"));
  // Lo apagado y lo no verificable tienen que salir en el documento: sin eso, «0 incidencias» sería
  // un aval falso sobre lo que nadie midió.
  assert.ok(japanese.includes("未確認"));
  assert.ok(japanese.includes("確認できず"));
  assert.ok(japanese.includes("この報告書が保証しないこと"));
  const german = qcReportHtml(report, "de");
  assert.ok(german.includes("Nicht geprüft"));
  assert.ok(german.includes("Konnte nicht geprüft werden"));
});

test("ninguna clave técnica del CSV sale cruda en el PDF, en los nueve idiomas", () => {
  const report = threeLineReport();
  // Las claves de verdad, leídas del mismo sitio del que las saca el documento: si el núcleo publica
  // un límite nuevo, entra en esta lista solo y la prueba falla hasta que alguien lo traduzca. Es lo
  // que faltó cuando se empezó a medir `maxLines` y «max_lines» salió en los nueve PDF del cliente.
  const keys = qcReportRows(report).filter((row) => row[0] === "limit").map((row) => row[1]!);
  assert.ok(keys.includes("max_lines"));
  for (const language of PDF_LANGUAGES) {
    const html = qcReportHtml(report, language);
    for (const key of keys) {
      assert.equal(html.includes(key), false, `${key} sale crudo en el PDF en ${language}`);
    }
    // Y el límite de líneas sale con su unidad: «2» a secas al lado de «42 caracteres» obliga a
    // adivinar de qué son esos dos. El 2 es el único valor que no comparte ninguna otra fila.
    const row = html.match(/<tr><td>([^<]+)<\/td><td>2 ([^<]+)<\/td><\/tr>/u);
    assert.ok(row, `la fila del límite de líneas no salió con unidad en ${language}`);
  }
});

test("el límite de líneas y su unidad se leen traducidos en el documento", () => {
  const report = threeLineReport();
  assert.deepEqual(report.issues.map((issue) => [issue.code, issue.measured, issue.limit, issue.unit]),
    [["too_many_lines", 3, 2, "lines"]]);
  const spanish = qcReportHtml(report, "es");
  assert.ok(spanish.includes("<td>Líneas por subtítulo</td><td>2 líneas</td>"));
  // La incidencia también lleva la unidad: «3 · Límite 2» no dice de qué son ni el 3 ni el 2.
  assert.ok(spanish.includes("3 líneas · Límite 2"));
  assert.ok(qcReportHtml(report, "ja").includes("<td>1字幕の行数</td><td>2 行</td>"));
  assert.ok(qcReportHtml(report, "de").includes("<td>Zeilen pro Untertitel</td><td>2 Zeilen</td>"));
});

test("un incumplimiento y un consejo se distinguen sin depender del color", () => {
  const report = evaluateQc({
    cues: [
      measurableCue(1, 0, 100, "Un cue cortísimo que además va rapidísimo de leer"),
      measurableCue(2, 50, 6_000, "Se solapa con el anterior")
    ],
    profile: DEFAULT_QC_PROFILE
  });
  const html = qcReportHtml(report, "es");
  assert.ok(html.includes("badge badge-blocking"));
  assert.ok(html.includes("badge badge-advisory"));
  // Relleno contra contorno, símbolo, palabra y grosor de la regla: cuatro señales, ninguna es sólo
  // color, porque el documento se imprime en blanco y negro.
  assert.ok(html.includes("● Incumplimiento"));
  assert.ok(html.includes("○ Consejo"));
  assert.ok(html.includes("tr.blocking td:first-child { border-left: 2.2pt solid #000; }"));
  assert.ok(html.includes(".badge-blocking { background: #000; color: #fff; }"));
});

test("un informe enorme se recorta en el PDF y lo dice", () => {
  const cues = Array.from({ length: QC_PDF_MAXIMUM_ISSUES + 40 }, (_value, index) =>
    measurableCue(index + 1, index * 10, index * 10 + 5, "x".repeat(120)));
  const report = evaluateQc({ cues, profile: DEFAULT_QC_PROFILE });
  const html = qcReportHtml(report, "es");
  assert.equal((html.match(/class="severity"/gu) ?? []).length, QC_PDF_MAXIMUM_ISSUES);
  assert.ok(html.includes(`primeras ${QC_PDF_MAXIMUM_ISSUES} incidencias de ${report.issues.length}`));
});

/**
 * La ventana y el disco de mentira con los que se prueba la impresión del PDF.
 *
 * `qc-pdf.ts` importa `electron` y no se puede cargar aquí, así que todo lo que se puede equivocar
 * vive en `qc-pdf-plan.ts` y entra por esta costura. Sin ella, «el temporal se borra pase lo que
 * pase» era un comentario y nada más: cuatro mutaciones de seguridad —abrir con JavaScript, no
 * borrar el temporal, no destruir la ventana y no redactar la ruta— sobrevivieron con la suite en
 * verde antes de partir el módulo en dos.
 */
interface PdfRecord {
  prepared: string[];
  written: Map<string, string>;
  removed: string[];
  destroyed: number;
  windowOptions: QcPdfWindowOptions | null;
  printOptions: QcPdfPrintOptions | null;
}

interface PdfBehaviour {
  loadFile?: () => Promise<void>;
  printToPdf?: () => Promise<Buffer>;
  openWindow?: () => void;
}

const REPORT_DIRECTORY = join(tmpdir(), "sincro-qc-informes");

function fakePdfHost(behaviour: PdfBehaviour = {}): { host: QcPdfHost; record: PdfRecord } {
  const record: PdfRecord = {
    prepared: [], written: new Map(), removed: [], destroyed: 0, windowOptions: null, printOptions: null
  };
  const host: QcPdfHost = {
    prepareDirectory: async (path) => { record.prepared.push(path); },
    writeHtml: async (path, contents) => { record.written.set(path, contents); },
    removeFile: async (path) => { record.removed.push(path); },
    openWindow: (options): QcPdfWindow => {
      record.windowOptions = options;
      behaviour.openWindow?.();
      let destroyed = false;
      return {
        loadFile: async () => behaviour.loadFile?.(),
        printToPdf: async (printOptions) => {
          record.printOptions = printOptions;
          return behaviour.printToPdf?.() ?? Buffer.from("%PDF-1.7 de mentira");
        },
        isDestroyed: () => destroyed,
        destroy: () => { destroyed = true; record.destroyed += 1; }
      };
    }
  };
  return { host, record };
}

function printableReport(): QcReport {
  return evaluateQc({ cues: [measurableCue(1, 0, 100, "Un cue muy corto")], profile: DEFAULT_QC_PROFILE });
}

test("la ventana del informe nace sin JavaScript, sin Node y sin puente", () => {
  const options = qcReportWindowOptions();
  // El HTML lleva dentro el texto del usuario y de un SRT ajeno. Sin JavaScript, un fallo del
  // escapado es un `<script>` inerte; sin imágenes, un `<img>` no puede llamar a ninguna parte.
  assert.equal(options.webPreferences.javascript, false);
  assert.equal(options.webPreferences.images, false);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.contextIsolation, true);
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.nodeIntegrationInWorker, false);
  assert.equal(options.webPreferences.webviewTag, false);
  assert.equal(options.webPreferences.devTools, false);
  assert.equal(options.webPreferences.webSecurity, true);
  assert.equal(options.show, false);
  // Objeto nuevo cada vez: una constante compartida se puede cambiar desde fuera, y entonces la
  // ventana siguiente nacería con otros permisos sin que nadie lo escribiera.
  assert.notEqual(qcReportWindowOptions(), options);
});

test("las opciones de impresión dejan mandar al @page del documento", () => {
  const options = qcReportPrintOptions();
  // Sin esto Chromium impone sus márgenes y las tablas se recortan por la derecha.
  assert.equal(options.preferCSSPageSize, true);
  // Sin fondos, la insignia negra del incumplimiento sale en blanco.
  assert.equal(options.printBackground, true);
  assert.equal(options.displayHeaderFooter, true);
  assert.equal(options.headerTemplate, "<span></span>");
  assert.ok(options.footerTemplate.includes("pageNumber"));
  assert.ok(options.footerTemplate.includes("totalPages"));
  // Sólo dígitos en el pie: cualquier palabra ahí la dibuja Chromium fuera del documento, así que no
  // se podría traducir ni escapar con el resto.
  assert.equal(/[A-Za-zÀ-ÿ]/u.test(options.footerTemplate.replace(/<[^>]*>/gu, "")), false);
});

test("imprimir escribe el informe traducido, lo borra y destruye la ventana", async () => {
  const { host, record } = fakePdfHost();
  const report = printableReport();
  const pdf = await renderQcReportPdfWith(host, {
    report, language: "ja", temporaryDirectory: REPORT_DIRECTORY
  });
  assert.ok(pdf.length > 0);
  assert.deepEqual(record.prepared, [REPORT_DIRECTORY]);
  const htmlPath = [...record.written.keys()][0]!;
  assert.ok(htmlPath.startsWith(REPORT_DIRECTORY));
  assert.ok(htmlPath.endsWith(".html"));
  // Lo que se imprime es el documento del informe en el idioma pedido, no otra cosa.
  assert.equal(record.written.get(htmlPath), qcReportHtml(report, "ja"));
  // El temporal lleva dentro los subtítulos del usuario: no se queda en el disco después de imprimir.
  assert.deepEqual(record.removed, [htmlPath]);
  // Una ventana viva impide que la aplicación termine al cerrarla.
  assert.equal(record.destroyed, 1);
  // Y la ventana se abrió y se imprimió con lo auditado arriba, no con otra cosa parecida.
  assert.deepEqual(record.windowOptions, qcReportWindowOptions());
  assert.deepEqual(record.printOptions, qcReportPrintOptions());
});

test("si la impresión falla, el temporal se borra y la ventana se destruye igual", async () => {
  const { host, record } = fakePdfHost({ printToPdf: () => Promise.reject(new Error("la impresora dijo que no")) });
  await assert.rejects(() => renderQcReportPdfWith(host, {
    report: printableReport(), language: "es", temporaryDirectory: REPORT_DIRECTORY
  }), /la impresora dijo que no/u);
  assert.equal(record.removed.length, 1);
  assert.equal(record.destroyed, 1);
});

test("un fallo al componer no filtra el nombre del usuario", async () => {
  const { host, record } = fakePdfHost({
    loadFile: () => Promise.reject(new Error(
      "ERR_FILE_NOT_FOUND: C:\\Users\\juanito\\AppData\\Roaming\\Sincro Studio\\qc-reports\\informe.html"
    ))
  });
  await assert.rejects(() => renderQcReportPdfWith(host, {
    report: printableReport(), language: "es", temporaryDirectory: REPORT_DIRECTORY
  }), (error: Error) => {
    // Este error cruza el puente hasta la interfaz y la ruta del temporal lleva el nombre de la
    // cuenta dentro (invariante 8).
    assert.equal(error.message.includes("juanito"), false);
    assert.match(error.message, /\[USUARIO\]/u);
    return true;
  });
  assert.equal(record.removed.length, 1);
  assert.equal(record.destroyed, 1);
});

test("una ventana que no se puede abrir no deja el HTML del usuario en el disco", async () => {
  const { host, record } = fakePdfHost({ openWindow: () => { throw new Error("no hay ventana"); } });
  await assert.rejects(() => renderQcReportPdfWith(host, {
    report: printableReport(), language: "es", temporaryDirectory: REPORT_DIRECTORY
  }), /no hay ventana/u);
  // El `finally` del temporal envuelve al de la ventana justamente por esto.
  assert.equal(record.removed.length, 1);
  assert.equal(record.destroyed, 0);
});

test("los cues que llegan del renderer se miden como están, aunque no duren nada", () => {
  const cues = validateQcCues([
    { startMs: 1_000.4, endMs: 1_000.4, text: "sin duración", lines: ["sin duración"], id: 77 },
    // Con sus líneas: `validateQcCues` dejó de suplirlas con `[]` —medir por línea un cue del que
    // nadie mandó las líneas declaraba comprobado lo que no se miró—, y esta prueba se quedó con el
    // hueco de antes. Lo que comprueba sigue siendo lo suyo: unos tiempos imposibles sí se miden.
    { startMs: 2_000, endMs: 1_000, text: "al revés", lines: ["al revés"] }
  ]);
  // El reconformado exige un intervalo válido; medir no puede, porque un cue de duración cero es
  // justo lo que el código `duration` existe para reportar.
  assert.equal(cues.length, 2);
  assert.deepEqual(cues.map((cue) => cue.id), [1, 2]);
  assert.equal(cues[0]?.startMs, 1_000);
});

test("lo que llega para medir se comprueba antes de tocarlo", () => {
  assert.throws(() => validateQcEvaluateRequest(null), TypeError);
  assert.throws(() => validateQcEvaluateRequest({ cues: [] }), /perfil/u);
  assert.throws(() => validateQcEvaluateRequest({ profileId: "x", cues: {} }), TypeError);
  // Las líneas se exigen y no se suplen: con un `[]` de relleno, el informe seguiría declarando
  // comprobadas las medidas por línea sobre un cue del que nadie le pasó las líneas.
  assert.throws(() => validateQcEvaluateRequest({ profileId: "x", cues: [{ startMs: 0, endMs: 1 }] }), /líneas/u);
  assert.throws(() => validateQcEvaluateRequest({ profileId: "x", cues: [{ startMs: 0, endMs: 1, lines: ["a"] }] }), /texto/u);
  assert.throws(() => validateQcEvaluateRequest({
    profileId: "x",
    cues: [{ startMs: -1, endMs: 1, text: "a", lines: ["a"] }]
  }), /tiempos/u);
  assert.throws(() => validateQcEvaluateRequest({
    profileId: "x",
    cues: [{ startMs: 0, endMs: 1, text: "x".repeat(20_001), lines: ["x"] }]
  }), RangeError);
  assert.throws(() => validateQcEvaluateRequest({ profileId: "x", cues: [], mediaDurationMs: Number.NaN }), TypeError);

  const request = validateQcEvaluateRequest({
    profileId: "factory-default",
    cues: [],
    // Invariante 8: la ruta lleva el nombre del usuario y el informe sale de la máquina.
    documentName: "C:\\Users\\alguien\\Videos\\entrega.srt"
  });
  assert.equal(request.documentName, "entrega.srt");
});

test("la cadencia entra entera o no entra", () => {
  assert.equal(validateQcFrameRate(null), null);
  assert.deepEqual(validateQcFrameRate({ fps: 25 }), { fps: 25 });
  assert.deepEqual(validateQcFrameRate({ fps: 23.976, numerator: 24_000, denominator: 1_001 }), {
    fps: 23.976, numerator: 24_000, denominator: 1_001
  });
  assert.throws(() => validateQcFrameRate({ fps: 0 }), RangeError);
  assert.throws(() => validateQcFrameRate({ fps: 1_000 }), RangeError);
  // Media fracción no es una cadencia: declarar 24/1 sobre material a 23,976 sería mentir.
  assert.throws(() => validateQcFrameRate({ fps: 24, numerator: 24_000 }), TypeError);
});

function exportable(report: QcReport, extra: Record<string, unknown> = {}): unknown {
  return { report: { ...report, ...extra }, format: "csv", interfaceLanguage: "es" };
}

test("exportar devuelve el mismo informe que se midió", () => {
  const report = evaluateQc({
    cues: [measurableCue(1, 0, 100, "Un cue muy corto"), measurableCue(2, 90, 8_000, "Y otro larguísimo")],
    profile: DEFAULT_QC_PROFILE,
    frameRate: { fps: 25 },
    mediaDurationMs: 5_000,
    documentName: "entrega.srt",
    generatedAt: "2026-08-10T12:00:00.000Z"
  });
  // La validación no puede distorsionar un informe honesto: si lo hiciera, el archivo entregado
  // diría algo distinto de la pantalla desde la que se pidió.
  assert.deepEqual(validateQcExportRequest(exportable(report)).report, report);
});

test("un informe que se contradice se exporta coherente", () => {
  const report = evaluateQc({
    cues: [measurableCue(1, 0, 100, "Un cue muy corto")],
    profile: DEFAULT_QC_PROFILE
  });
  const tampered = validateQcExportRequest(exportable(report, {
    counts: { blocking: 99, advisory: 0 },
    issues: report.issues.map((issue) => ({ ...issue, severity: "blocking" })),
    caveats: []
  })).report;
  // La severidad la manda el perfil que el propio documento lleva dentro, y los recuentos se rehacen
  // sumando lo que queda: una cabecera que dijera 99 sobre una tabla de una fila es peor que nada.
  assert.equal(tampered.counts.blocking, report.counts.blocking);
  assert.equal(tampered.counts.advisory, report.counts.advisory);
  assert.deepEqual(tampered.issues.map((issue) => issue.severity), report.issues.map((issue) => issue.severity));
  // Las advertencias incondicionales vuelven aunque el informe llegue sin ellas: un documento que no
  // dice que sus límites no son una norma está afirmando más de lo que midió.
  assert.ok(tampered.caveats.includes("limits-not-contractual"));
});

test("un código apagado no puede colarse como incidencia", () => {
  const structural = FACTORY_QC_PROFILES.find((profile) => profile.id === "factory-structural")!;
  const report = evaluateQc({ cues: [measurableCue(1, 0, 100, "Corto y rápido de leer")], profile: structural });
  const exported = validateQcExportRequest(exportable(report, {
    issues: [{
      code: "reading_speed", severity: "blocking", cueId: 1, startMs: 0, endMs: 100,
      measured: 200, limit: 17, unit: "characters-per-second", text: "Corto y rápido de leer"
    }]
  })).report;
  assert.deepEqual(exported.issues, []);
  assert.ok(exported.uncheckedCodes.includes("reading_speed"));
  // Lo apagado se declara: sin esta advertencia, «0 incidencias» sería un aval sobre lo que nadie midió.
  assert.ok(exported.caveats.includes("checks-disabled"));
});

test("lo que llega para exportar se comprueba antes de escribir nada", () => {
  const report = evaluateQc({ cues: [], profile: DEFAULT_QC_PROFILE });
  assert.throws(() => validateQcExportRequest({ ...exportable(report) as object, format: "docx" }), /formato/u);
  assert.throws(() => validateQcExportRequest({ report, format: "csv" }), /idioma/u);
  assert.throws(() => validateQcReport({ ...report, profile: { ...report.profile, limits: {} } }), TypeError);
  // Una ruta dentro del nombre del perfil acabaría en el informe que se envía al cliente (invariante 8).
  assert.throws(() => validateQcReport({
    ...report,
    profile: { ...report.profile, name: "C:\\Users\\alguien\\norma" }
  }), RangeError);
  // Una barra suelta no es una ruta: es la unidad de velocidad de lectura en media Europa y en todo
  // el este de Asia, y con ella dentro se componen los nombres de los perfiles de fábrica. Si se
  // rechazara, exportar reventaría en cinco idiomas antes de llegar al diálogo de guardado.
  const conUnidad = validateQcReport({ ...report, profile: { ...report.profile, name: "Estricto · 15 文字/秒" } });
  assert.equal(conUnidad.profile.name, "Estricto · 15 文字/秒");
  assert.throws(() => validateQcReport({
    ...report,
    issues: [{ code: "inventado", severity: "blocking", cueId: 1, startMs: 0, endMs: 1, measured: null, limit: null, unit: "none", text: "" }]
  }), /código/u);
  assert.throws(() => validateQcReport({
    ...report,
    issues: [{ code: "empty", severity: "blocking", cueId: 1, startMs: 0, endMs: 1, measured: null, limit: null, unit: "leguas", text: "" }]
  }), /unidad/u);
  // El formato de los códigos de tiempo ya no se comprueba contra la cadencia: **se deriva de ella**,
  // igual que los recuentos y las declaraciones de más arriba. La regla anterior sólo cubría una de
  // las tres direcciones —«sin cadencia no puede declarar SMPTE»— y dejaba pasar que un informe de
  // más de 99 fotogramas por segundo declarase `smpte-nondrop` llevando al lado un campo de tres
  // dígitos, que se cotejaría mal. Ahora la incoherencia es imposible por construcción.
  assert.equal(validateQcReport({ ...report, timecodeFormat: "smpte-nondrop" }).timecodeFormat, "milliseconds");
  assert.equal(
    validateQcReport({ ...report, frameRate: { fps: 25 }, timecodeFormat: "milliseconds" }).timecodeFormat,
    "smpte-nondrop"
  );
  assert.equal(
    validateQcReport({ ...report, frameRate: { fps: 120 }, timecodeFormat: "smpte-nondrop" }).timecodeFormat,
    "smpte-nondrop-hfr"
  );
  // Un valor fuera del juego cerrado sigue diciendo qué le pasa en vez de corregirse en silencio.
  assert.throws(() => validateQcReport({ ...report, timecodeFormat: "inventado" }), /códigos de tiempo/u);
  assert.equal(validateQcReport({ ...report, generatedAt: "ayer" }).generatedAt, null);
});

test("el pdf declarado en el contrato ya no se rechaza", () => {
  const report = evaluateQc({ cues: [], profile: DEFAULT_QC_PROFILE });
  const request = validateQcExportRequest({
    report, format: "pdf", interfaceLanguage: "ko", suggestedName: "entrega final"
  });
  assert.equal(request.format, "pdf");
  assert.equal(request.suggestedName, "entrega final");
  assert.ok(qcReportHtml(request.report, request.interfaceLanguage).includes("자막 품질 검사 보고서"));
});

test("el nombre sugerido no puede elegir carpeta ni quedarse en nada", () => {
  const report = evaluateQc({ cues: [], profile: DEFAULT_QC_PROFILE });
  const suggested = (name: string): string | undefined =>
    validateQcExportRequest({ report, format: "csv", interfaceLanguage: "es", suggestedName: name }).suggestedName;
  assert.equal(suggested("..\\..\\Windows\\System32\\entrega"), "entrega");
  assert.equal(suggested("C:\\Users\\alguien\\entrega"), "entrega");
  assert.equal(suggested("informe: \"final\"?"), "informe- -final--");
  // El tallo conserva los puntos interiores: recortarlos como si fueran extensión dejaría
  // «mi.video.final-qc» en «mi.video», que no es el archivo que el usuario pidió.
  assert.equal(suggested("mi.video.final-qc"), "mi.video.final-qc");
  // Sin nada utilizable se omite, y quien exporta pone su propio nombre con fecha.
  assert.equal(suggested("   ...   "), undefined);
});
