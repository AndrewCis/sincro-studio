import { huggingFaceCacheDirectory } from "../../platform-core/src/index.js";

/**
 * El entorno con el que nace un worker de Python: **sin red y sin credenciales** (D-099).
 *
 * ## Por qué sin red
 *
 * Los modelos los descarga y verifica la aplicación, con su gestor —progreso, reanudación, checksum
 * y espacio libre—. Un worker que además sale a Hugging Face al cargar sólo añade fallos, y los
 * tres se vieron de verdad:
 *
 * 1. **Un token caducado tumbaba los cinco modelos a la vez.** Medido el 26 de noviembre de 2026:
 *    el token de OAuth guardado venció y el Hub contestó 401 a todo, también a los modelos
 *    públicos. La persona veía «Repository Not Found» en inglés sobre un modelo que tenía entero
 *    en el disco. Con la red cortada, los cinco cargaron del disco sin tocar nada más.
 * 2. **Sin conexión no se transcribía**, en un producto que se vende como local.
 * 3. **La traducción bajaba a escondidas el modelo que faltara**: hasta 16 GB dentro de un
 *    trabajo, sin barra, sin reanudación y sin mirar el espacio. Ahora eso es un fallo con código
 *    que dice qué descargar y dónde, y la guarda previa lo dice antes de empezar.
 *
 * `TRANSFORMERS_OFFLINE` es el nombre antiguo del mismo interruptor. Va además del nuevo porque el
 * motor no fija una versión de `transformers` sino un rango (`>=5.6,<6`, en
 * `workers/local-asr/requirements.txt`): cada instalación lleva la que pip resolvió ese día, y una
 * que sólo entendiera el nombre antiguo volvería a salir a la red sin que nada lo dijera. Medido con
 * la 5.14.1, que respeta el nuevo; el antiguo no cuesta nada.
 *
 * ## Por qué sin credenciales
 *
 * Un proceso que no sale a la red no necesita un token, y no tenerlo es la mejor garantía de que no
 * lo filtra: ni a un registro, ni a un traceback, ni a una petición si algún día alguien desactivara
 * lo de arriba. El archivo `token` que deja `hf auth login` dentro de `HF_HOME` sigue ahí, pero sin
 * red nadie lo envía.
 */
export function workerEnvironment(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ...base,
    PYTHONUNBUFFERED: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    HF_HOME: base.HF_HOME ?? huggingFaceCacheDirectory(),
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1"
  };
  delete environment.HF_TOKEN;
  delete environment.HUGGING_FACE_HUB_TOKEN;
  return environment;
}
