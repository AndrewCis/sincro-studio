# Plugins para NLE

## Arquitectura implementada

Los plugins son paneles pequeños. No cargan modelos, no duplican ajustes avanzados y no exponen las funciones de URL, TXT sin timestamps, traducción ni exportación del programa de escritorio.

```text
Resolve / Premiere
       │
       ├─ detecta la secuencia y sus pistas
       ├─ recomienda diálogo por nombre
       ├─ el usuario confirma las pistas
       ├─ aísla y renderiza sólo esas pistas
       └─ restaura la mezcla original
                    │
                    ▼
       puente local autenticado (contrato 4)
                    │
                    ▼
       Sincro Studio de escritorio
       VAD → Cohere → Qwen → SRT
                    │
                    ▼
       el plugin coloca los cues y, si caen
       al final, clona la timeline con ellos
       ya en su sitio; la original no se toca
```

El puente escucha únicamente en `127.0.0.1`, crea un token aleatorio por sesión y publica el endpoint en `%APPDATA%\Sincro Studio\nle-bridge.json`. El token no se incluye en el plugin ni se guarda en el proyecto del NLE.

## Qué se transcribe: el tramo In→Out

En Resolve manda el tramo marcado; sin marcas, del cabezal al final. El panel dice cuál de los dos va a usar y cuánto dura, y relee el contexto al recuperar el foco, porque las marcas se ponen en Resolve y no en el panel.

- **Las marcas son la referencia y no se tocan para colocar.** `ClearMarkInOut` no se usa nunca. Colocar los cues **las borra igualmente** —lo hace Resolve, no el plugin—, así que el plugin las devuelve al terminar: escribe exactamente las que había, sólo cuando ya no están, y lo verifica releyendo (D-044, D-046). Perderlas encadenaba el desastre entero: sin marcas, la pasada siguiente renderiza la timeline completa y transcribe un trozo que nadie pidió.
- Resolve captura la posición con `Timeline.GetCurrentTimecode()` y el frame rate real, incluyendo timecode drop-frame. Premiere usa `Sequence.getPlayerPosition()`.
- El motor transcribe el WAV desde ese offset; no vuelve a procesar el tramo anterior.
- El trabajo devuelve **dos** SRT: el absoluto (`*.aligned.srt`), que es el que sirve fuera del NLE, y el **relativo** con los cues desde cero, que es el que se coloca. Desplazar parte siempre del relativo: encadenar offsets sobre un archivo ya desplazado los sumaría dos veces.

## Colocación de los cues, y por qué existe el clon

En Resolve los cues **se colocan de verdad**: `AppendToTimeline` con el SRT relativo crea un TimelineItem por cue, medido sobre Resolve Studio 20.2.1 —la pista pasó de 481 a 497 elementos en una sola llamada—. Lo que la API no permite es **elegir dónde caen**, y eso está cerrado midiendo, no leyendo documentación (D-045):

| palanca | resultado medido |
| --- | --- |
| `recordFrame` | ignorado para un clip de subtítulo |
| `trackIndex` | ignorado; Resolve coloca en la pista 1 |
| desplazar el SRT | sólo empuja hacia delante, y la inserción ya va por delante |
| marcas In/Out | no gobiernan la inserción (y son del usuario: no se escriben) |
| cabezal, colocando desde la página Edit | inserción idéntica, 287316 en las dos pasadas (D-049) |

La inserción cae al **final de la timeline**, no al final de la pista —`finDeLaPista: 273714` frente a `finDeLaTimeline: 287315`—, así que ni siquiera una pista de subtítulos vacía ayudaría.

De ahí la única ruta que gana: **clonar la timeline con los cues ya en su sitio** (D-050/D-051). `Timeline.Export(ruta, 1)` produce un DRT, que es un ZIP con XML dentro; `nle-drt.cjs` mueve los `<Start>` de la zona de subtítulos —**todo o nada**: si un cue no se puede situar sin ambigüedad no se toca ninguno—, `ImportTimelineFromFile` trae el clon y el plugin **verifica cue por cue con la API** antes de limpiar el original, que queda intacto como respaldo. El clon se llama como la timeline más `· subtitulada`; el sufijo no se acumula al subtitular un clon, y el nombre sale del **nombre del archivo**, porque `importOptions.timelineName` se ignora (medido).

Lo que se mide y lo que se retira son **sólo los cues que aparecieron**, identificados por `GetUniqueId()` antes y después: la pista 1 suele llevar trabajo del usuario, y exigirla vacía equivalía a no colocar nunca en un proyecto real (D-041). Si no se puede saber dónde cayeron, no se retira nada y se dice: podrían estar bien, y borrarlos sería tocar el montaje del usuario.

Sincro Studio no simula arrastres con el mouse (invariante 12): dependerían del idioma, la resolución, el workspace y el foco de la ventana, y podrían soltar el archivo sobre una pista equivocada.

## La otra vía: rótulos Text+ en una pista de vídeo

El clon existe porque la pista de subtítulos no acepta fotograma de destino. **Un rótulo sí**, porque es un clip de vídeo normal, y para un clip de vídeo `recordFrame` manda. Ésa es toda la diferencia, y es lo que permite cumplir el objetivo literal del usuario: su timeline no se duplica y no se mueve nada suyo.

Se elige en el panel, en «Cómo colocar». El motor es `plugins/shared/nle-rotulos.cjs`, probable sin Resolve, con `tests/resolve-rotulos.test.ts` detrás.

**Cómo funciona una pasada:**

1. **La plantilla.** Un rótulo hay que sacarlo de un `MediaPoolItem`, y un Text+ arrastrado a una pista **no tiene** (medido, D-071). Se busca en el Media Pool por nombre —cualquiera que empiece por «sincro», sin tildes y sin importar mayúsculas— o por tipo, con las traducciones de «Fusion Title», «Generator» y «Fusion Composition». Si no hay ninguna, no se toca la timeline y el panel dice cómo crearla.
2. **La pista.** Siempre una **nueva**, creada por el plugin y renombrada `Sincro · Rótulos`. Nunca una del usuario: es lo que hace cierta la promesa de que nada suyo se mueve, y lo que permite retirar los rótulos sin adivinar cuáles son. La tanda anterior se retira **antes** de colocar la nueva.
3. **El primer rótulo es la sonda.** Se coloca uno, se relee dónde cayó y se comprueba que ninguna otra pista creció; si se desvía, se retira y se para. El segundo comprueba que el primero no se movió —la diferencia entre colocar y ripplear—. Sólo después van los demás, en lotes de 25, verificando cada lote **releyendo la timeline**.
4. **El texto.** Se intenta por la propiedad de Fusion (`herramienta.StyledText = …`), por `SetInput`, y por un guion ejecutado dentro de Fusion (`Execute`, `RunScript`, `ExecuteFile`). Cada intento se comprueba **releyendo sobre una herramienta pedida de nuevo**: releer sobre el mismo objeto al que se escribió coincide siempre y no prueba nada.

**Forma exacta del `clipInfo`:**

```js
{ mediaPoolItem: plantilla, mediaType: 1, startFrame: 0, endFrame: duración, recordFrame, trackIndex }
```

`endFrame` va en fotogramas **de la plantilla**, no de la timeline: son coordenadas de la fuente. Y los huecos de menos de un segundo entre cues se cierran estirando el rótulo, para que no parpadee entre uno y otro.

**Estado.** La colocación está **medida en máquina**: desvío cero respecto al fotograma pedido, sin ripple, sin tocar ninguna otra pista. La escritura del texto **todavía no entra** por ninguna de las vías; es lo único que falta para que la vía sea utilizable. Ver D-070 a D-073.

### Ideas descartadas, y por qué

- **Modificar el proyecto en disco y recargarlo** (D-074). Cerrar el proyecto, escribir los cues en su base de datos y volver a abrirlo daría subtítulos en la pista nativa conservando la identidad de la timeline. El ciclo de recarga existe y está soportado —`SaveProject`/`CloseProject`/`LoadProject`—, y el autosave, que no se puede pausar por API, deja de importar con el proyecto cerrado. Lo que lo tumba es el paso del medio: el formato del proyecto es propietario y binario, y el peor caso pasa de «quedan cues sueltos» a «proyecto corrupto». Se guarda el ciclo de recarga como palanca por si aparece una vía soportada de escritura.

## Selección de pistas

La recomendación automática favorece nombres como `Diálogo`, `VO`, `Narración`, `Boom`, `Lav` y `Mic`. Excluye nombres de música, `SFX`, efectos, foley y ambiente. Una pista silenciada no se recomienda automáticamente, pero sí se puede elegir manualmente.

Antes del render, el plugin guarda el estado de cada pista. Durante el render habilita únicamente las pistas marcadas y, en un bloque `finally`, restaura todos los estados previos aunque falle el render o la transcripción.

## DaVinci Resolve Studio

Código: `plugins/resolve`

Instalación:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-resolve-plugin.ps1
```

Destino:

```text
C:\ProgramData\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.sincrostudio.resolve
```

Después de instalar:

1. Cerrar y volver a abrir Resolve.
2. Abrir `Workspace > Workflow Integrations > Sincro Studio`.
3. Marcar In y Out en el tramo que se quiere transcribir; sin marcas se usa del cabezal al final.
4. Marcar las pistas de voz y pulsar el botón, que dice cuál de los dos tramos va a usar.

**No hace falta abrir la aplicación a mano.** Si el puente no responde, el panel arranca **sólo el motor** —`--nle-engine`: puente, cola e IPC sin ninguna ventana, con icono en la bandeja— con la ruta que el instalador escribió en `engine.json`. Ese motor se apaga al cerrarse Resolve, esperando antes a que termine el trabajo en curso.

El panel consulta pistas con la API de Resolve, renderiza WAV sin vídeo, envía el trabajo al motor compartido, coloca los cues y —cuando caen al final— clona la timeline con ellos en su sitio.

Lo que se decide sin salir de Resolve, sin dejar de ser un panel compacto (invariante 11): idioma, motor, **precisión** —preguntando **antes** si no hay memoria para la pedida, en vez de contarlo cuando el SRT ya está entregado— y, plegadas en un desplegable, las **opciones de subtítulos**: caracteres por línea, líneas por cue y separación mínima, que viajan por el contrato 4 del puente al mismo compositor que usa la aplicación. La ventana se ajusta al contenido en las dos direcciones y la lista de pistas es la única zona con desplazamiento propio.

**El panel tiene tres momentos** (D-103). Antes de pulsar: sobre qué timeline va a trabajar, tres garantías —cómo se coloca, qué pistas, qué tramo—, las pistas, la configuración y «Traducir también a». Mientras corre: etapa, porcentaje y **tiempo restante**, bloque, velocidad y memoria del motor —sólo cuando la aplicación los ha medido—, la configuración de sólo lectura y **Detener**. Terminado: cuántos subtítulos y dónde quedaron —la copia de la timeline y el nombre del respaldo—, las traducciones una a una, los puntos para revisar y el archivo. **Detener no es pausar**: una pasada nueva desde Resolve renderiza otro audio y empieza de cero, y el panel lo dice. La traducción va por el contrato 5 del puente: un SRT por idioma, alineado a la timeline, junto al principal.

La ventana del plugin se registra como ventana propiedad de Resolve: permanece por encima de la timeline mientras Resolve está activo, se minimiza con Resolve y no queda por encima de otras aplicaciones.

## Adobe Premiere Pro

Código: `plugins/premiere`

Compatibilidad: Premiere Pro 25.6 o posterior mediante UXP Manifest v5. En este equipo el objetivo compatible es Premiere Pro 2026 (`26.0`); Premiere 2024 y Premiere 2025 `25.3` quedan fuera.

El panel:

- consulta la secuencia activa;
- muestra todas las pistas de audio y su estado;
- recomienda las de voz;
- silencia temporalmente las no seleccionadas;
- exporta con el preset WAV mono de 16 kHz incluido en Premiere 2026;
- restaura la mezcla;
- envía el WAV a Sincro Studio;
- importa el SRT al bin activo del proyecto.

Preparación del bundle:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\prepare-premiere-plugin.ps1
```

Esto crea:

```text
artifacts\plugins\com.sincrostudio.premiere
```

Para cargarlo durante desarrollo se necesita UXP Developer Tool 2.2 o posterior:

1. Activar `Settings > Plugins > Enable developer mode` en Premiere y reiniciarlo.
2. En UXP Developer Tool, elegir **Add Plugin**.
3. Seleccionar `plugins\premiere\manifest.json`.
4. Elegir **Load**.
5. Abrir `Window > UXP Plugins > Sincro Studio`.

UXP Developer Tool no está instalado actualmente en este equipo, así que el panel se puede preparar y validar de forma estática, pero no cargar dentro de Premiere hasta instalar esa herramienta desde Creative Cloud.

## Límites actuales y próximos adaptadores

- Resolve: los cues **se colocan**, y si caen al final la timeline se clona con ellos en su sitio. Lo que no existe es una API para elegir el fotograma o para mover un elemento ya colocado; por eso el clon —y no una llamada más— es la forma de que queden donde el usuario los quería (D-045, D-050).
- Premiere: el SRT entra al bin activo; la API UXP 25.6 expone pistas de captions para lectura, pero no una operación documentada para crear cues desde un SRT.
- Final Cut Pro: requiere una aplicación macOS y FCPXML.
- Avid: conviene empezar por SRT/AAF antes de un plugin nativo.

El contrato del puente ya acepta `davinci-resolve` y `adobe-premiere-pro`; los futuros adaptadores deben reutilizarlo en vez de abrir otro servidor o volver a cargar modelos.
