# Seguridad y cumplimiento de release

Auditoría del **2 de agosto de 2026** sobre el estado del repositorio en esa fecha. Cubre P0-07.

Este documento distingue entre **verificado** —hay una prueba automática o una medición que lo
respalda—, **revisado** —se leyó el código y se razonó, sin prueba que lo fije— y **pendiente**.
Un elemento revisado puede romperse sin que la suite se entere; por eso la distinción importa.

## 1. Resumen

De la lista de P0-07, siete puntos quedan cerrados, dos parcialmente y dos bloqueados por falta de
certificado o de decisión comercial.

| Punto | Estado | Evidencia |
| --- | --- | --- |
| CSP | ✅ verificado | `apps/ui/index.html`; comprobado en navegador que un `<base>` inyectado no surte efecto |
| Aislamiento del renderer | ✅ verificado | `contextIsolation`, `sandbox`, sin `nodeIntegration`; navegación y ventanas nuevas cubiertas por `window-security.test.ts` |
| Dependencias | ✅ verificado | `pnpm audit --prod`: sin vulnerabilidades conocidas |
| SBOM | ✅ verificado | `pnpm legal` → `dist-legal/sbom.json`, 48 componentes |
| Licencias y avisos legales | ✅ verificado | `THIRD-PARTY-NOTICES.md`, generado y protegido por `legal-notices.test.ts` |
| Redistribución de binarios y modelos | ✅ verificado | `MODEL_AND_BINARY_LICENSES.md`, `ffmpeg-license.test.ts` |
| Secretos fuera de registros y diagnósticos | ✅ verificado | `diagnostics.test.ts`, `window-security.test.ts` |
| SSRF y redirecciones | 🧪 parcial | HTTPS obligatorio y bloqueo de redes privadas verificados; lo que yt-dlp resuelve después, no |
| Enlaces simbólicos y sobrescritura | 🧪 parcial | Ninguna salida sobrescribe (`wx`/`COPYFILE_EXCL`); no se resuelve `realpath` |
| Firma de código | ⛔ bloqueado | Necesita certificado |
| Política de privacidad y retención | 🧪 parcial | Redactada aquí (§6); la limpieza automática es P1-11 |

## 2. Aislamiento del renderer

La ventana se crea con `contextIsolation: true`, `sandbox: true` y `nodeIntegration: false`. El
renderer sólo alcanza el proceso principal por el puente del preload, y ese puente expone
funciones concretas, no `ipcRenderer`.

**Lo que faltaba y se corrigió el 2 de agosto de 2026:** no había ningún control de navegación.

El motivo por el que eso importa más de lo que parece: **el preload se vuelve a ejecutar en cada
navegación del mismo `webContents`.** Una navegación a un sitio ajeno no habría mostrado sólo
contenido ajeno — le habría entregado el puente IPC completo: la cola, el estado de Azure, las
rutas aprobadas y, a través de ellas, el sistema de archivos por interpósita persona.

Ahora `web-contents-created` instala cuatro controles sobre cualquier `webContents`:

- `will-navigate` y `will-frame-navigate` sólo admiten la interfaz propia;
- `setWindowOpenHandler` deniega siempre;
- `will-attach-webview` impide adjuntar un `webview`.

«La interfaz propia» es el `index.html` concreto de la aplicación, no cualquier `file:`. Admitir
todo `file:` habría dejado navegar a cualquier HTML del disco, que es justo el caso que se quiere
impedir. La decisión vive en `apps/desktop/src/window-security.ts`, separada de `main.ts` **para
que se pueda probar**: `main.ts` importa `electron` y no se puede cargar en la suite, y una regla
de seguridad que no se puede ejecutar en una prueba se rompe sin que nadie se entere.

Los enlaces legítimos hacia fuera tienen su propio camino, `external:open`, que sólo admite
dominios de Microsoft para el inicio de sesión de Azure.

## 3. Política de seguridad de contenido

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; media-src 'self' blob: sincro-media:;
connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*;
object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'
```

Tres cambios del 2 de agosto de 2026, y el porqué de cada uno:

- **`base-uri 'none'` y `form-action 'none'`.** Ninguna de las dos hereda de `default-src`. Sin
  declararlas, un `<base>` inyectado podía redirigir cada URL relativa de la página. Comprobado en
  el navegador: tras el cambio, insertar un `<base href>` no altera `document.baseURI`.
- **`media-src` ya no admite `file:`.** El único medio que la interfaz reproduce llega por
  `sincro-media:` con un token de sesión; permitir `file:` dejaba cargar cualquier archivo del
  disco como si fuera del proyecto.
- **`object-src 'none'` y `frame-src 'none'`** explícitos, aunque `default-src` ya los cubriera.

`'unsafe-inline'` se mantiene sólo en `style-src` porque la línea de tiempo del estudio posiciona
los bloques con estilos en línea. No hay `'unsafe-inline'` ni `'unsafe-eval'` en `script-src`.

## 4. Superficie de red

| Superficie | Control | Estado |
| --- | --- | --- |
| Enlaces de video | HTTPS obligatorio, sin credenciales en la URL, rechazo de `localhost`, `.local` y rangos privados, y resolución DNS previa para detectar un nombre público que apunte a una red interna | Verificado en `remote-media.test.ts` |
| Redirecciones que sigue yt-dlp | Ninguno | **Riesgo residual conocido**, ver abajo |
| Puente NLE | Escucha en `127.0.0.1` con puerto efímero y exige `Bearer` de 32 bytes aleatorios | Revisado |
| Azure | Sólo con credenciales del usuario; token de Entra únicamente en memoria | Revisado |
| Renderer | `connect-src` limitado a sí mismo y a loopback | Verificado |

**Riesgo residual, declarado y no disimulado:** la validación se aplica a la URL que el usuario
escribe. yt-dlp resuelve después la página y descarga los medios que encuentre, y esas peticiones
no pasan por el mismo filtro. Un sitio hostil podría redirigir hacia una dirección interna. La
mitigación disponible hoy es que yt-dlp corre con `--ignore-config`, sin lista de reproducción y
con tope de 2 GB, de modo que el alcance está acotado; cerrar el hueco de verdad exige un proxy
propio que valide cada salto, lo que es trabajo de P1 y no de esta auditoría.

## 5. Archivos, rutas y secretos

- **Nada se sobrescribe.** Las salidas se escriben con `flag: "wx"` o `COPYFILE_EXCL`, y ante un
  choque de nombre se busca el siguiente libre (`- editado (2)`). Seis puntos de escritura lo
  aplican. Esto también acota el abuso de un enlace simbólico: escribir sobre uno existente falla.
- **Límite conocido:** no se resuelve `realpath` antes de comparar contra las rutas aprobadas. Un
  directorio de salida que sea un enlace simbólico escribiría en su destino. Como la carpeta la
  elige el propio usuario, el escenario es de configuración y no de ataque, pero queda anotado.
- **El renderer nunca recibe una ruta del sistema de archivos para reproducir.** El medio se sirve
  por `sincro-media://preview/<token>`, con el mapa token→ruta sólo en memoria y sólo durante la
  sesión.
- **Los secretos de Azure** viven en el Administrador de credenciales de Windows bajo
  `SincroStudio.AzureSpeech`, no en disco propio.
- **Los registros y el informe de diagnóstico** redactan URLs, tokens y rutas con el nombre del
  usuario. El 2 de agosto de 2026 se acotó además la salida de error de los procesos: FFmpeg puede
  escribir megabytes en `stderr` con un archivo roto, y ese texto acababa entero en la interfaz y
  en el registro. Ahora se conservan los últimos 800 caracteres, que es donde está el motivo real.
- **Al bloquear una navegación no se registra la ruta**, sólo el protocolo y el host: la ruta de un
  `file:` lleva el nombre del usuario.

## 6. Privacidad y retención

**Qué sale del equipo.** Por la ruta local, nada: el audio, los modelos y los subtítulos no salen
de la máquina. Por la ruta de Azure, el audio se sube al contenedor del propio cliente con su
propia clave, y el trabajo y el blob se borran al terminar. Un enlace de video se descarga desde
el sitio de origen. No hay telemetría, ni analítica, ni actualizaciones que envíen datos de uso.

**Qué se guarda en el equipo**, todo bajo `%APPDATA%\Sincro Studio`, que en Windows es privado del
usuario:

| Ubicación | Contenido | Se borra |
| --- | --- | --- |
| `sincro-studio.sqlite` | Cola de trabajos | Al vaciarla desde la interfaz |
| `jobs/` | Checkpoints reanudables | Configuración → Disco, con confirmación |
| `artifacts/` | Transcripciones normalizadas por trabajo | Configuración → Disco, con confirmación |
| `recordings/` | Grabaciones de micrófono | Al cancelar; las finalizadas, desde Configuración → Disco |
| `link-cache/` | Descargas temporales de enlaces | Al cerrar la aplicación, y por política de caducidad |
| `studio-cache/` | Formas de onda y PCM temporal del reconformado | El PCM siempre; las formas de onda, por política de caducidad |
| `logs/` | Registro estructurado por trabajo, ya redactado | Anillo de 50 trabajos; 1 MiB como máximo cada uno |
| `azure-settings.bin` | Configuración de Azure no secreta | Manualmente |
| `retention.json` | Política de caducidad automática | Manualmente |
| `nle-bridge.json` | Punto de conexión y token del puente | Al cerrar |

**Desinstalar no borra nada de esto**, y es deliberado: `deleteAppDataOnUninstall: false`, para que
reinstalar no se lleve por delante subtítulos, cola ni modelos descargados.

**Hecho el 10 de agosto de 2026 (P1-11).** Configuración → Disco enseña el uso por categoría —incluida
la caché de modelos, que se sigue gestionando en su propia pestaña— y permite limpiar por categoría.
Nada se borra sin un plan previo que dice cuántos elementos y cuántos bytes, y sin confirmación
explícita. La regla que no se negocia: **un checkpoint o una transcripción de un trabajo que sigue en
la cola no se ofrece nunca como espacio recuperable**; se marca aparte y sólo entra si el usuario
activa a propósito la casilla que lo incluye. Cuando un trabajo sin terminar no se puede situar en
disco, ninguna carpeta de checkpoints se declara sobrante y la pantalla lo dice.

La cola no es la única fuente de verdad de lo que está en uso, y para un trabajo en marcha no sirve:
la interfaz y el puente NLE arrancan trabajos sin escribir fila, y una fila sin terminar tiene
prohibido guardar el resultado del que sale su carpeta de artefactos. El proceso principal apunta las
rutas de cada trabajo vivo mientras dura y **eso no se ofrece ni con la casilla**: borrarlo no pierde
trabajo pasado, mata el trabajo en curso. Entran también la grabación abierta y las descargas de la
sesión. El borrado vuelve a preguntar qué está en uso justo antes de tocar el disco, porque entre el
plan y la confirmación puede haber arrancado un trabajo. Ver D-033.

La caducidad automática existe y **viene apagada**. Encendida, caduca por edad y por categoría, con
valores de fábrica sólo para lo regenerable —descargas de enlaces y formas de onda—; los checkpoints,
las transcripciones y las grabaciones vienen en «nunca» y sólo caducan si el usuario les pone una
edad él mismo. La política automática no puede tocar nada que la cola use, con casilla o sin ella:
no hay nadie delante para confirmarlo.

La pantalla no enseña ninguna ruta absoluta, sólo categorías y tamaños: `%APPDATA%` lleva el nombre
del usuario (invariante 8) y el contrato de IPC no tiene campo donde meterla.

El registro por trabajo llegó con techo propio —1 MiB por trabajo y un anillo de 50 trabajos— porque
un log que crece sin límite es peor que no tenerlo. No depende de la política de caducidad: se poda
solo. Ver D-031.

**Consentimiento.** Azure exige que el usuario introduzca sus propias credenciales, así que subir
audio es un acto explícito suyo. Descargar de un enlace también. Ninguna de las dos ocurre por
omisión ni sin que se vea.

## 7. Cadena de suministro

- `pnpm audit --prod`: **sin vulnerabilidades conocidas** el 2 de agosto de 2026. La única
  advertencia del árbol completo es `shell-quote` (CVE-2026-13311, DoS cuadrático) a través de
  `concurrently`, que es dependencia de desarrollo y no entra en el paquete.
- `pnpm legal` genera el SBOM y los avisos a partir del árbol real de producción. Se ejecuta contra
  `pnpm list --prod`, no contra una lista escrita a mano que pueda quedarse atrás.
- El árbol distribuido son 48 componentes: 42 MIT, y uno de cada 0BSD, Apache-2.0, BSD-3-Clause e
  ISC, más Electron y los sidecars LGPL. **Ningún copyleft fuerte.** Una prueba falla si aparece
  GPL o AGPL en el resumen, o si algún componente queda sin licencia declarada.
- El empaquetado usa lista de inclusión y no de exclusión, de modo que una dependencia nueva no se
  cuela sin que nadie lo note. La comprobación del paquete (`pnpm verify:package`) confirma sobre
  el instalador real que no viajó ningún binario GPL.

## 8. Lo que queda

1. **Firma de código.** Bloqueada por el certificado. Sin firma, Windows SmartScreen avisará en
   cada instalación, lo que para un producto de pago es un problema de conversión además de uno de
   confianza.
2. **Notarización en macOS.** No aplica hasta MAC-2.
3. ~~**Retención automática** (P1-11).~~ Hecho el 10 de agosto de 2026; ver §6.
4. **Proxy propio para las descargas de enlaces**, si el riesgo residual de §4 llega a importar.
5. **Resolver `realpath`** antes de comparar contra rutas aprobadas.

Nada de lo anterior bloquea una beta cerrada. El punto 1 sí conviene cerrarlo antes de cobrar, por
confianza en la instalación. El 3 lo era por el mismo motivo —prometer «todo local» y acumular
material indefinidamente sin decirlo es una contradicción que el cliente descubre solo— y ya no
queda pendiente.
