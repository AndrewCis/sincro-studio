/**
 * ¿Se respetan de verdad los términos del glosario al traducir?
 *
 * Esta comprobación no vive en la suite porque carga modelos y usa la GPU. Vive aquí por la misma
 * razón que `verify:engine` y `verify:installed`: hay cosas que sólo se sabe si se ejecutan.
 *
 * Lo que mide es una diferencia, no un número suelto. Traduce las mismas frases dos veces —una con
 * el glosario y otra sin él— y enseña las dos. Un porcentaje de supervivencia sin su línea base no
 * dice nada: si el modelo ya respetaba los nombres, proteger no aporta, y hay que poder verlo.
 *
 * Se usan nombres propios que **parecen palabras comunes en español**, que es el caso difícil.
 * «Cohere» lo copia cualquier traductor; «Casa Grande» se convierte en «Maison Grande».
 *
 *     pnpm verify:glossary            # perfil de compatibilidad (M2M100), el más rápido
 *     pnpm verify:glossary -- fast    # Hy-MT3 1.8B
 *     pnpm verify:glossary -- quality # Hy-MT3 7B cuantizado
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findPythonExecutable,
  huggingFaceCacheDirectory,
  workerScriptPath
} from "../packages/platform-core/src/index.js";
import { LocalTranslationProvider } from "../packages/providers/src/index.js";
import { glossaryTranslationTerms, parseGlossary } from "../packages/subtitle-core/src/glossary.js";
import {
  LOCAL_TRANSLATION_PROFILES,
  type LocalTranslationProfile,
  type TranslationLanguage
} from "../packages/translation-core/src/index.js";

const GLOSARIO = ["Casa Grande → Casa Grande", "El Faro → El Faro", "Puente Nuevo → Puente Nuevo"].join("\n");

const CUES = [
  "Vamos a grabar en Casa Grande esta semana.",
  "La secuencia de El Faro se monta al final.",
  "Puente Nuevo aparece en el minuto tres.",
  "Los de Casa Grande nos prestaron el equipo.",
  "Nadie de El Faro ha visto el corte.",
  "De Casa Grande a Puente Nuevo hay veinte minutos."
];

const DESTINOS: TranslationLanguage[] = ["en", "fr"];

function cuentaTerminos(textos: readonly string[], terminos: readonly string[]): { vivos: number; total: number } {
  let vivos = 0;
  let total = 0;
  for (const [indice, cue] of CUES.entries()) {
    for (const termino of terminos) {
      if (!cue.toLowerCase().includes(termino.toLowerCase())) continue;
      total += 1;
      if ((textos[indice] ?? "").toLowerCase().includes(termino.toLowerCase())) vivos += 1;
    }
  }
  return { vivos, total };
}

function porcentaje({ vivos, total }: { vivos: number; total: number }): string {
  return total === 0 ? "  n/d" : `${((100 * vivos) / total).toFixed(0).padStart(3)} %`;
}

async function main(): Promise<number> {
  // `pnpm verify:glossary -- fast` le pasa también el `--` al script, y tomarlo por el perfil hacía
  // que se probara otro modelo sin decirlo: salía «perfil: --» y traducía el que eligiera el
  // automático. Por eso se salta y un perfil desconocido se rechaza en vez de adivinarse.
  const argumento = process.argv.slice(2).find((valor) => valor !== "--") ?? "compatibility";
  if (!(LOCAL_TRANSLATION_PROFILES as readonly string[]).includes(argumento)) {
    console.error(`Perfil desconocido: «${argumento}». Usa uno de: ${LOCAL_TRANSLATION_PROFILES.join(", ")}.`);
    return 2;
  }
  const perfil = argumento as LocalTranslationProfile;
  const pythonPath = await findPythonExecutable();
  if (!pythonPath) {
    console.error("No se encontró el motor local. Instálalo desde Configuración → Modelos.");
    return 2;
  }
  process.env.HF_HOME ??= huggingFaceCacheDirectory();

  const terminos = glossaryTranslationTerms(parseGlossary(GLOSARIO).entries);
  console.log(`perfil: ${perfil}`);
  console.log(`términos protegidos: ${terminos.join(", ")}\n`);

  const provider = new LocalTranslationProvider({ pythonPath, workerPath: workerScriptPath("translator") });
  const raiz = await mkdtemp(join(tmpdir(), "sincro-glosario-"));
  let fallos = 0;

  try {
    for (const destino of DESTINOS) {
      for (const conGlosario of [false, true]) {
        // Cada combinación en su carpeta: compartirla dejaría que el checkpoint de la primera
        // contestara por la segunda y la comprobación se mentiría a sí misma.
        const artifactDirectory = join(raiz, `${destino}-${conGlosario ? "con" : "sin"}`);
        const resultado = await provider.translate({
          texts: [...CUES],
          sourceLanguage: "es",
          targetLanguage: destino,
          profile: perfil,
          artifactDirectory,
          ...(conGlosario ? { protectedTerms: terminos } : {})
        });
        const cuenta = cuentaTerminos(resultado.translations, terminos);
        const etiqueta = conGlosario ? "con glosario" : "sin glosario ";
        console.log(
          `  es→${destino}  ${etiqueta}  ${porcentaje(cuenta)}`
            + `  (${cuenta.vivos}/${cuenta.total})`
            + `  reintentos: ${resultado.retriedCues ?? 0}`
            + `  ${(resultado.elapsedMs / 1000).toFixed(1)} s`
            + `  ${resultado.model}`
        );
        console.log(`      ${resultado.translations[0]}`);

        // La regla que hace segura la función: jamás una marca visible en un subtítulo.
        const conMarca = resultado.translations.filter((texto) => /Z\s*\d+\s*Z/iu.test(texto));
        if (conMarca.length > 0) {
          console.error(`      ✗ ${conMarca.length} cues salieron con la marca puesta: ${conMarca[0]}`);
          fallos += 1;
        }
        if (conGlosario && cuenta.vivos < cuenta.total) {
          console.error(`      ✗ ${cuenta.total - cuenta.vivos} términos no sobrevivieron con el glosario puesto`);
          fallos += 1;
        }
      }
      console.log();
    }
  } finally {
    await rm(raiz, { recursive: true, force: true }).catch(() => undefined);
  }

  console.log(fallos === 0 ? "OK: los términos protegidos sobrevivieron y ninguna marca llegó al subtítulo." : `FALLA: ${fallos} comprobaciones.`);
  return fallos === 0 ? 0 : 1;
}

main().then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  }
);
