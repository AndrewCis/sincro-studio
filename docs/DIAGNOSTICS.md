# Diagnóstico exportable

Desde **Configuración > General > Informe de diagnóstico**, Sincro Studio puede guardar un JSON destinado a soporte técnico sin ejecutar modelos ni inspeccionar archivos multimedia.

El informe incluye:

- versión de Sincro Studio y runtimes Node, Electron y Chromium;
- Windows, arquitectura, CPU lógica y memoria disponible;
- idioma, tema, vista actual y proveedor seleccionado;
- conteo de estados de la cola;
- estado público de Azure y el último error visible.

Antes de escribir el archivo se aplica una redacción recursiva:

- claves, tokens, credenciales, contraseñas, firmas y SAS se sustituyen por `[REDACTADO]`;
- las URLs pierden usuario, contraseña, query y fragmento;
- los tokens `Bearer` se eliminan;
- el nombre del usuario dentro de una ruta se sustituye por `[USUARIO]` y el resto de la ruta se conserva, porque una ruta sin nombre sigue sirviendo para entender el fallo: `C:\Users\juani\Videos\clip.mp4` queda `C:\Users\[USUARIO]\Videos\clip.mp4`. Se reconocen las cuatro formas que llegan de verdad —`C:\Users\…`, `C:/Users/…`, la UNC `\\NAS\Users\…` y la de macOS `/Users/…`— y los nombres con espacio, como `Juan Cisneros`;
- la entrada del renderer está limitada en tamaño y longitud.

El diagnóstico no contiene audio, video, transcripciones, claves de Azure ni contenido de la cola.

## Registro por trabajo

El informe de arriba retrata el estado del equipo **ahora**. Cuando lo que falla es un trabajo de una hora, lo que hace falta es su historia, y para eso está el registro por trabajo: **Configuración > General > Ver registros de trabajos**.

Cada trabajo escribe un archivo de líneas JSON en `%APPDATA%\Sincro Studio\logs\<id>\job.jsonl`. Una línea por hecho, con marca de tiempo, etapa y nombre de evento:

```text
job_started        el trabajo arrancó: motor, idioma, duración, pista y entregables
stage_changed      cambio de etapa (sólo transiciones, no el porcentaje)
blocks_planned     en cuántos bloques reanudables se partió
block_started      empezó un bloque
block_restored     un bloque se recuperó de su checkpoint y no se repitió
checkpoint_written un bloque quedó guardado; un reintento ya no lo repite
block_completed    tiempo del bloque y pico de memoria (o coste, en Azure)
memory_retry       la política de memoria redujo el fragmento o reintentó la alineación
memory_policy_failed  se agotó la política, con su código y sus métricas
block_failed       el bloque falló por otra causa
job_finished       cues, palabras, avisos, pico de memoria y coste
job_failed         el fallo final
job_canceled       lo paró el usuario, que no es lo mismo que fallar
log_rotated        el registro llegó a su tope y siguió en un segmento nuevo
```

Los nombres de evento **no se traducen**: son el vocabulario del archivo y aparecen igual en pantalla y en lo exportado.

**Qué lleva encima.** La cabecera del archivo exportado nombra la **versión de Sincro Studio** con la que se produjo, antes del identificador del trabajo. El `.jsonl` se adjunta a un correo y se lee en otra máquina, sin la pantalla delante: un registro que no dice de qué compilación viene obliga a preguntarlo. La misma versión se lee al pie de **Configuración > General**, junto a los dos botones de soporte, y está en `application.version` del informe de arriba. Ver D-081.

**Qué no contiene.** Se aplica exactamente la misma redacción que al diagnóstico —la misma función, no una copia— y se aplica **al escribir**, no al leer: el archivo del disco ya está limpio antes de que nadie lo abra. Ni claves, ni tokens, ni SAS, ni credenciales de enlaces, ni el nombre del usuario dentro de una ruta. Tampoco hay audio, transcripción ni texto de subtítulos. El botón **Exportar registro** guarda un `.jsonl` que vuelve a pasar por la redacción antes de escribirse, porque es lo que acaba en un correo.

**Tamaño.** Como mucho 1 MiB por trabajo, en dos segmentos de 512 KiB. Al llenarse, el registro **rota** en vez de dejar de escribir: lo que se busca en un log es siempre el final, así que se conserva y se pierde la historia más antigua, avisándolo con `log_rotated`. Se guardan los 50 trabajos más recientes.

**Si la aplicación se cierra a mitad**, lo escrito hasta ese momento sigue siendo legible: cada línea es independiente y el visor descarta la que quedara a medias, diciendo cuántas fueron. Un fallo del disco de registros nunca detiene ni hace fallar el trabajo.
