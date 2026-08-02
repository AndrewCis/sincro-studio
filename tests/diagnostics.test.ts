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
