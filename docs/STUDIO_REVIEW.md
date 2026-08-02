# Estudio de revisión

El estudio se abre con **Revisar** desde un resultado recién terminado o desde cualquier elemento completado de la cola persistente.

## Flujo

1. Sincro Studio valida que el medio, el JSON normalizado y la carpeta de salida pertenezcan al mismo trabajo aprobado.
2. FFmpeg genera y almacena en caché una forma de onda de baja resolución usando exactamente la pista, canal e intervalo transcritos.
3. El reproductor mantiene el cabezal, la forma de onda, el cue resaltado y la lista editable en el mismo tiempo relativo.
4. Las correcciones se mantienen en memoria con hasta cien estados de deshacer.
5. **Guardar** vuelve a validar tiempos y solapamientos, recompone los saltos de línea y permite crear SRT, TXT, WebVTT, JSON temporizado o todos ellos junto con `Nombre - editado.qa.json`.

Nunca se sobrescribe una exportación anterior. Si ya existe una copia editada se crea `Nombre - editado (2).*`, y así sucesivamente. El JSON conserva cues editados, palabras originales, timestamps, confianza disponible y configuración de composición.

## Herramientas disponibles

- Texto e IN/OUT editables por cue.
- Dividir en el cabezal o, si está fuera del cue, en su punto medio.
- Unir con el cue anterior.
- Repetir desde 250 ms antes del inicio.
- Buscar y reemplazar global.
- Desplazar todos los tiempos en milisegundos sin salir de los límites del medio.
- Deshacer/rehacer y atajos `Espacio`, `Ctrl+Z` y `Ctrl+Mayús+Z`.
- Cambiar caracteres por línea y líneas máximas, y recomponer desde las palabras normalizadas sin volver a transcribir ni generar coste.
- Zoom de timeline anclado al puntero, movimiento y ajuste de duración de bloques, e imán configurable sin permitir solapamientos.

Si existen cambios manuales, la recomposición pide confirmación y conserva el estado anterior en el historial de deshacer.

## Seguridad

React no recibe una ruta local utilizable directamente. Electron entrega una URL temporal `sincro-media://` asociada a un token en memoria y solo sirve archivos que fueron inspeccionados y aprobados. Las operaciones de recomposición y guardado se realizan mediante una sesión del proceso principal; el renderer no puede elegir una carpeta arbitraria.
