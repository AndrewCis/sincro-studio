import assert from "node:assert/strict";
import test from "node:test";
import {
  createDiagnosticReport,
  redactDiagnosticData,
  redactDiagnosticString,
  validateDiagnosticRequest
} from "../apps/desktop/src/diagnostics.js";

test("el diagnóstico elimina secretos, credenciales URL y nombres de usuario", () => {
  const redacted = redactDiagnosticData({
    speechKey: "super-secret",
    endpoint: "https://example.test/speech?sig=hidden&token=also-hidden",
    lastError: "Bearer abc.def.ghi apiKey=otro-secreto en C:\\Users\\juani\\Videos\\clip.mp4"
  });
  const serialized = JSON.stringify(redacted);
  assert.equal(serialized.includes("super-secret"), false);
  assert.equal(serialized.includes("hidden"), false);
  assert.equal(serialized.includes("abc.def.ghi"), false);
  assert.equal(serialized.includes("otro-secreto"), false);
  assert.equal(serialized.includes("juani"), false);
  assert.match(serialized, /REDACTADO/u);
  assert.match(serialized, /USUARIO/u);
});

test("el diagnóstico valida un contexto limitado y declara que no contiene secretos", () => {
  const request = validateDiagnosticRequest({
    interfaceLanguage: "es",
    theme: "dark",
    view: "ready",
    provider: "local",
    queue: { pending: 2, completed: 1 },
    lastError: "",
    azure: { configured: true, connected: false, authMode: "api-key" }
  });
  const report = createDiagnosticReport(request, "0.0.1", {
    node: "22.0.0",
    secretToken: "must-not-leak"
  });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("must-not-leak"), false);
  assert.equal((report.privacy as { secretsIncluded: boolean }).secretsIncluded, false);
  assert.equal((report.application as { version: string }).version, "0.0.1");
  assert.throws(() => validateDiagnosticRequest(null), /no es válido/u);
});

test("la redacción conserva URLs útiles pero elimina su query y fragmento", () => {
  const redacted = redactDiagnosticString("Falló https://speech.test/path?sig=secret#detail");
  assert.equal(redacted, "Falló https://speech.test/path");
});

test("el nombre del usuario se tapa en las cuatro formas de ruta, no sólo en la de Windows", () => {
  // Las cuatro llegan de verdad: Windows con barra invertida, la misma ruta con barras normales
  // —que es como la devuelven Node, FFmpeg y yt-dlp—, una unidad de red y, cuando llegue MAC-2,
  // macOS. El patrón anterior sólo reconocía la primera y las otras tres salían intactas.
  const casos: ReadonlyArray<readonly [string, string]> = [
    ["C:\\Users\\juani\\Videos\\clip.mp4", "C:\\Users\\[USUARIO]\\Videos\\clip.mp4"],
    ["C:/Users/rocio/Videos/clip.mp4", "C:/Users/[USUARIO]/Videos/clip.mp4"],
    ["\\\\NAS\\Users\\rocio\\clip.mp4", "\\\\NAS\\Users\\[USUARIO]\\clip.mp4"],
    ["/Users/rocio/Movies/clip.mov", "/Users/[USUARIO]/Movies/clip.mov"],
    // Un perfil con espacio es de lo más normal en Windows, y con el patrón anterior —que cortaba
    // en el primer espacio— el apellido salía intacto en mitad de la ruta redactada.
    ["C:\\Users\\Juan Cisneros\\Videos\\clip.mp4", "C:\\Users\\[USUARIO]\\Videos\\clip.mp4"],
    // Node entrecomilla la ruta en sus ENOENT, y la comilla cierra el nombre igual que un separador.
    [
      "ENOENT: no such file or directory, mkdir 'C:\\Users\\Juan Cisneros\\AppData'",
      "ENOENT: no such file or directory, mkdir 'C:\\Users\\[USUARIO]\\AppData'"
    ],
    // Red de seguridad: la misma ruta dentro de una cadena JSON ya serializada lleva las barras
    // dobladas. Se redacta sobre el valor, pero un texto que llegue ya escapado tampoco se escapa.
    ["C:\\\\Users\\\\juani\\\\clip.mp4", "C:\\\\Users\\\\[USUARIO]\\\\clip.mp4"]
  ];
  for (const [crudo, esperado] of casos) {
    assert.equal(redactDiagnosticString(crudo), esperado, `no se redactó «${crudo}»`);
  }
});

test("la redacción de rutas tapa el nombre y no se come el resto del mensaje", () => {
  // La otra mitad del problema: pasarse. Un patrón que se tragara «hasta el siguiente separador»
  // dejaría estos mensajes sin la parte que explica el fallo, que es justo para lo que se leen.
  const casos: ReadonlyArray<readonly [string, string]> = [
    [
      "No se pudo abrir C:\\Users\\juani porque el disco está lleno",
      "No se pudo abrir C:\\Users\\[USUARIO] porque el disco está lleno"
    ],
    [
      "No se pudo copiar C:\\Users\\juani a D:\\Backups\\clip.mp4",
      "No se pudo copiar C:\\Users\\[USUARIO] a D:\\Backups\\clip.mp4"
    ],
    ["cp /Users/rocio /Volumes/Disco/copia.mov", "cp /Users/[USUARIO] /Volumes/Disco/copia.mov"],
    // Dos rutas en la misma línea: las dos pierden el nombre y ninguna pierde nada más.
    [
      "\"C:\\Users\\Juan Cisneros\\Videos\\a.mp4\" y C:\\Users\\ana\\b.mp4",
      "\"C:\\Users\\[USUARIO]\\Videos\\a.mp4\" y C:\\Users\\[USUARIO]\\b.mp4"
    ],
    // Y «Users» suelto no es una ruta: sin separador delante no hay nada que tapar.
    ["el grupo Users no existe", "el grupo Users no existe"],
    ["C:\\Users\\", "C:\\Users\\"]
  ];
  for (const [crudo, esperado] of casos) {
    assert.equal(redactDiagnosticString(crudo), esperado, `se redactó de más «${crudo}»`);
  }
});
