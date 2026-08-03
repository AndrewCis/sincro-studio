import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  flattenDependencyTree,
  pnpmCandidates,
  readLicenseField
} from "../scripts/generate-legal-notices.js";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

test("el árbol de pnpm se aplana sin repetir ni ciclar", () => {
  // Una dependencia compartida aparece en varias ramas del árbol; contarla dos veces inflaría el
  // inventario, y un ciclo lo colgaría.
  const compartida = { version: "1.0.0", path: "/n/compartida" };
  const arbol = [{
    dependencies: {
      a: { version: "2.0.0", path: "/n/a", dependencies: { compartida } },
      b: { version: "3.0.0", path: "/n/b", dependencies: { compartida } }
    }
  }];
  const aplanado = flattenDependencyTree(arbol);
  assert.deepEqual([...aplanado.keys()].sort(), ["a@2.0.0", "b@3.0.0", "compartida@1.0.0"]);
});

test("una versión distinta del mismo paquete cuenta aparte", () => {
  const arbol = [{
    dependencies: {
      a: { version: "1.0.0", path: "/n/a1", dependencies: { dep: { version: "1.0.0", path: "/n/d1" } } },
      b: { version: "1.0.0", path: "/n/b1", dependencies: { dep: { version: "2.0.0", path: "/n/d2" } } }
    }
  }];
  const aplanado = flattenDependencyTree(arbol);
  assert.ok(aplanado.has("dep@1.0.0") && aplanado.has("dep@2.0.0"));
});

test("un nodo sin versión o sin ruta se ignora en vez de romper el inventario", () => {
  const arbol = [{ dependencies: { roto: { version: "1.0.0" }, otro: { path: "/n/otro" } } }];
  assert.equal(flattenDependencyTree(arbol).size, 0);
});

test("se leen las tres formas en que npm permite declarar la licencia", () => {
  assert.equal(readLicenseField({ license: "MIT" }), "MIT");
  assert.equal(readLicenseField({ license: { type: "Apache-2.0" } }), "Apache-2.0");
  assert.equal(readLicenseField({ licenses: [{ type: "MIT" }, { type: "GPL-2.0" }] }), "MIT OR GPL-2.0");
});

test("una licencia ausente se marca, nunca se supone", () => {
  // Suponer MIT ante la duda es exactamente el error que convierte un inventario en un riesgo.
  assert.equal(readLicenseField({}), "SIN DECLARAR");
  assert.equal(readLicenseField({ license: "   " }), "SIN DECLARAR");
  assert.equal(readLicenseField({ license: 42 }), "SIN DECLARAR");
});

test("en Windows no se intenta lanzar un .cmd, que spawn rechaza sin shell", () => {
  // Desde la mitigación de CVE-2024-27980, `spawn` devuelve EINVAL con .cmd/.bat sin shell.
  const candidatos = pnpmCandidates(undefined, "win32", "C:\\node\\node.exe");
  assert.ok(
    candidatos.every((item) => !item.executable.endsWith(".cmd") && !item.executable.endsWith(".bat")),
    `hay un .cmd entre los candidatos: ${candidatos.map((item) => item.executable).join(", ")}`
  );
  assert.ok(candidatos.length > 0, "tiene que quedar alguna forma de invocarlo");
  assert.ok(
    candidatos.some((item) => item.prefix.some((argument) => argument.includes("corepack"))),
    "corepack es la alternativa que sí funciona sin shell"
  );
});

test("la ruta que pnpm deja en npm_execpath se ejecuta con node", () => {
  const [primero] = pnpmCandidates("C:\\pnpm\\bin\\pnpm.cjs", "win32", "C:\\node\\node.exe");
  assert.equal(primero?.executable, "C:\\node\\node.exe");
  assert.deepEqual(primero?.prefix, ["C:\\pnpm\\bin\\pnpm.cjs"]);
});

test("los avisos de terceros versionados cubren lo que se distribuye", async () => {
  // El archivo se genera con `pnpm legal`, pero se versiona porque viaja dentro del instalador.
  // Esta prueba lo protege de quedarse atrás sin que nadie lo note.
  const notices = await readFile(join(repositoryRoot, "THIRD-PARTY-NOTICES.md"), "utf8");
  for (const obligatorio of ["react", "@azure/identity", "Electron", "FFmpeg"]) {
    assert.ok(notices.includes(obligatorio), `falta ${obligatorio} en los avisos`);
  }
  assert.ok(!notices.includes("SIN DECLARAR"), "hay un componente distribuido sin licencia declarada");
  // Nada del árbol distribuido puede ser copyleft fuerte: obligaría a publicar el producto entero.
  for (const prohibida of ["GPL-2.0", "GPL-3.0", "AGPL"]) {
    assert.ok(!notices.includes(`**${prohibida}`), `aparece ${prohibida} en el resumen por licencia`);
  }
});
