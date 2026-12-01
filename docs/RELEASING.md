# Versionado

Esto no es un proceso de publicación. Hoy no hay canal, ni actualizador, ni instalador firmado, y
montar una ceremonia encima de eso sería inventarse trabajo. Lo que hace falta es que **el número
deje de mentir**, y para eso bastan tres reglas.

## 1. Qué número es y a dónde llega

Hay un solo número de producto: `version` en `package.json`. Desde ahí llega, sin que nadie lo
escriba a mano en ningún sitio (D-081):

| Dónde se ve | Cómo llega |
| --- | --- |
| Al pie de Configuración › General | `app.getVersion()` por el canal `app:version` |
| Cabecera del registro de trabajo exportado | Parámetro obligatorio de `formatJobLogForExport` |
| Informe de diagnóstico | Ya la llevaba; hay prueba que lo amarra |
| Nombre del instalador | electron-builder: `Sincro Studio Setup <version>.exe` |

Que la fuente sea única no es un detalle de estilo: `package.json` no viaja al paquete de la
interfaz, así que la alternativa era escribir el número a mano en la pantalla, y dos verdades que
divergen en la primera publicación divergen justo en la que se enseña. `tests/app-version.test.ts`
lo sujeta.

**Hay otros números en el repositorio y no son éste.** No los sincronices con la versión: cada uno
se mueve por su propia razón y atarlos obligaría a subir uno cuando cambia el otro sin motivo.

- `NLE_BRIDGE_CONTRACT` (hoy 5) — lo que el puente sabe hacer. Sube cuando el plugin necesita algo
  que una aplicación anterior no ofrece; el plugin lo comprueba y lo dice en una frase (D-042).
- `JOB_STORE_SCHEMA_VERSION` (hoy 2) — el esquema de la cola en SQLite. Sube cuando hay migración.
- `PROJECT_SCHEMA_VERSION` (hoy 2) — el archivo `<medio>.sincro-proyecto.json` del usuario.

## 2. Cuándo cambia, y a qué

Mientras el producto siga por debajo de 1.0 —y sigue: sin firma, sin instalación limpia pulsada a
mano y sin el corpus real de 60 y 90 minutos—, el formato es `0.MENOR.PARCHE`:

- **MENOR** cuando una tanda cambia lo que puedes hacer con el programa, o cambia un formato que se
  guarda en tu disco. Es el caso normal.
- **PARCHE** cuando la tanda sólo corrige y nada cambia de sitio.
- **1.0.0** no antes de que el instalador esté firmado y una instalación limpia se haya recorrido
  entera. Ponerlo antes sería la misma mentira con otro número.

No se sube por commit. Se sube **por tanda integrada**, que es la unidad que el usuario recibe.

**`0.1.0` se cortó el 29 de noviembre de 2026**, la primera vez que se aplicó esta sección. Hasta
entonces `0.0.1` no se había movido desde la línea base del 1 de agosto, así que el instalador del
23 de agosto y el commit inicial se llamaban igual. Lo que lo forzó fue práctico: tras D-099 había
que reconstruir el instalador, y sin subir el número el nuevo habría salido con el mismo nombre que
el roto.

**`0.2.0` se cortó el mismo día**, por la regla de MENOR: el rediseño cambia lo que se hace con el
programa —el Inicio, el editor, el panel de Resolve— y el plugin pasa a exigir el contrato 5 del
puente, así que un plugin nuevo con una aplicación `0.1.0` pide actualizarla.

## 3. Quién lo cambia, y su relación con el tag

Lo cambia **quien integra la tanda**, no el agente que escribió el código, y en un solo commit que
hace tres cosas a la vez:

1. sube `version` en `package.json`;
2. en `../CHANGELOG.md`, convierte el encabezado `## [Sin publicar]` en `## [X.Y.Z] — AAAA-MM-DD` y
   abre uno nuevo vacío encima;
3. etiqueta ese commit como `vX.Y.Z`.

Un tag por versión y ninguno sin su entrada en el CHANGELOG: un tag que no se puede leer no sirve
para nada, y una entrada sin tag no se puede recuperar.

`baseline-0.0.1` **se queda como está y no se renombra.** No es un tag de publicación sino el punto
de rescate del repositorio, y `git checkout baseline-0.0.1` aparece escrito en `../CLAUDE.md` y en
P0-01 del backlog.

## 4. Lo que este documento no dice, porque no existe

No hay publicación pública del instalador. El instalador **no está firmado** —hace falta un certificado, y hasta
entonces Windows SmartScreen avisa en cada instalación— y no hay `autoUpdater`. Desde `0.1.0` el
`.exe` de cada versión se adjunta a su release de GitHub (`vX.Y.Z`, marcada como prelanzamiento) con
su SHA-256 en las notas, y de ahí se entrega a mano. Ese es el único «canal». **Desde D-108 el
repositorio del código es público y esas releases no:** `v0.1.0` y `v0.2.0` viven en el repositorio
privado `AndrewCis/sincro-studio-archivo`, y hasta que el instalador esté firmado una release nueva
con su `.exe` se crea allí o como borrador, nunca publicada en el repositorio público. La versión sirve para lo que faltaba: que un informe de fallo se pueda atar a una
compilación concreta en vez de empezar por «la que bajé el otro día».

Un instalador **no se sube nunca al repositorio**: pesa más de los 100 MB que GitHub admite por
archivo, y un binario en el historial se queda ahí para siempre aunque se borre después.

Cuando llegue el certificado, lo que hace falta escribir aquí es la firma. El resto —notas, canales,
actualización— se decide entonces y con el usuario, no ahora. La lista de lo que queda por cerrar
antes de distribuir está en `SECURITY_AND_RELEASE.md` §8 y en el checklist de `DEVELOPMENT_RUNBOOK.md`
§13; este documento no la duplica.
