# Soporte multilingüe del pipeline local

## Estado actual

El pipeline Cohere + VAD + Qwen acepta nueve idiomas que ambos modelos comparten:

| Idioma | Códigos de interfaz | Cohere ASR | Qwen Forced Aligner | Validación propia |
| --- | --- | --- | --- | --- |
| Español | `es-EC`, `es-ES`, `es-MX` | Sí | Sí | Sí, 10 min en español ecuatoriano |
| Inglés | `en-US` | Sí | Sí | Parcial: 6,5 min reales el 5 de agosto de 2026, sin referencia humana |
| Francés | `fr-FR` | Sí | Sí | Pendiente |
| Alemán | `de-DE` | Sí | Sí | Pendiente |
| Italiano | `it-IT` | Sí | Sí | Pendiente |
| Portugués | `pt-BR` | Sí | Sí | Pendiente |
| Japonés | `ja-JP` | Sí | Sí | Pendiente |
| Coreano | `ko-KR` | Sí | Sí | Pendiente |
| Chino mandarín | `zh-CN` | Sí | Sí | Pendiente |

Los códigos regionales se reducen al idioma base que esperan los modelos. Por ejemplo, `es-EC`, `es-ES` y `es-MX` usan `es`. Esto significa que el pipeline es compatible con las variantes, pero no que haya un modelo acústico distinto para cada país.

## Qué podemos afirmar

- Cohere declara 14 idiomas: árabe, alemán, griego, inglés, español, francés, italiano, japonés, coreano, neerlandés, polaco, portugués, vietnamita y chino.
- Qwen Forced Aligner declara 11: chino, inglés, cantonés, francés, alemán, italiano, japonés, coreano, portugués, ruso y español.
- Sincro Studio ofrece la intersección segura de ambos conjuntos: nueve idiomas.
- Cohere requiere seleccionar un idioma de antemano, no detecta el idioma automáticamente y advierte que el cambio de idioma dentro de un mismo audio puede ser inconsistente.
- Cohere no genera marcas de tiempo; Qwen se usa precisamente para alinear las palabras.

Las fuentes técnicas instaladas junto a los modelos son:

- `workers/local-asr/.cache/huggingface/hub/models--CohereLabs--cohere-transcribe-03-2026/.../README.md`
- `workers/local-asr/.cache/huggingface/hub/models--Qwen--Qwen3-ForcedAligner-0.6B-hf/.../README.md`

## Qué falta medir

Solo el español ha pasado un benchmark real completo del proyecto. El inglés tiene una primera
medición corta sin referencia humana —6,5 minutos, 8,35× tiempo real, ~1 % de error de palabra en
revisión manual, con la puntuación como defecto dominante; ver `TESTING_AND_VALIDATION.md`—, que
no alcanza para llamarlo validado. Para eso se necesita un audio con transcripción humana y estas
métricas:

1. WER para idiomas segmentados por palabras; CER para chino, japonés y coreano.
2. Precisión de puntuación y mayúsculas.
3. Error medio y percentil 95 de inicio/fin de cada palabra.
4. Palabras fuera de los intervalos VAD y cues solapados.
5. Tiempo, pico de VRAM y factor de tiempo real.

La prueba mínima recomendada es primero 2 minutos y luego 10 minutos por idioma. Hasta completar esa matriz, la descripción correcta es “compatible por los modelos, validado en español, con una primera medición en inglés”.

## Traducción de subtítulos

El idioma de transcripción y el idioma de traducción son decisiones independientes. Después de crear y validar los cues originales, Sincro Studio ofrece cuatro perfiles locales:

| Perfil | Modelo | Uso |
| --- | --- | --- |
| Automático | Hy-MT3 7B o 1.8B | Recomendado; decide mediante VRAM total y libre. |
| Calidad alta | `tencent/Hy-MT3-7B` en 4 bits | Mejor calidad local para sus idiomas compatibles. |
| Rápido / poca VRAM | `tencent/Hy-MT3-1.8B` | Menor consumo y mayor velocidad. |
| Compatibilidad amplia | `facebook/m2m100_418M` | Idiomas que Sincro Studio todavía no traduce con Hy-MT3. |

Hy-MT3 sustituyó a Hy-MT2 el 30 de noviembre de 2026 (D-106). Admite 102 idiomas, pero sólo se le mandan los 33 que ya iban a Hy-MT2; los demás siguen en M2M100 hasta probarlos uno por uno.

Hy-MT3 traduce grupos de hasta ocho cues y recibe los cues inmediatamente adyacentes como contexto. La salida debe ser un arreglo JSON con exactamente los mismos IDs. Si el modelo rompe esa estructura, el worker divide el bloque y reintenta; nunca acepta silenciosamente cues faltantes, adicionales o reordenados. Cada bloque válido se guarda en un checkpoint compatible con el modelo y la estrategia empleados.

En la RTX 3070 objetivo, con los 139 cues de una charla real de diez minutos, español→inglés, el 30 de noviembre de 2026 (D-106; Resolve abierto, unos 2,4 GB ya ocupados):

- Hy-MT3 7B en 4 bits: 231 s, 7.379 MiB de pico de la tarjeta; la mejor traducción de las cuatro medidas, con un cue repetido.
- Hy-MT3 1.8B: 151 s, 6.144 MiB; mejor sentido que Hy-MT2 1.8B, pero dejó alguna palabra en español.
- Hy-MT2 7B en 4 bits: 291 s; cuatro cues con el texto de otro. Hy-MT2 1.8B: 527 s; literal, con errores de sentido.

Antes, con Hy-MT2, la prueba real español→inglés del 30 de julio de 2026 había medido:

- Hy-MT2 7B en 4 bits: 6.102 MiB de VRAM máxima; conservó contexto y tiempo verbal.
- Hy-MT2 1.8B en FP16: 3.452 MiB de VRAM máxima; conservó el referente, pero fue menos preciso con el tiempo verbal.

Estas son pruebas funcionales pequeñas, no una evaluación lingüística completa. La licencia publicada de Hy-MT3 es Apache 2.0, como la de Hy-MT2; M2M100 conserva su licencia MIT. Cohere y Qwen ya están descargados de VRAM antes de cargar cualquiera de los traductores, y el SRT/TXT original siempre se conserva.

Como una traducción puede ser más larga que el texto fuente, cada cue se vuelve a dividir dentro de su intervalo temporal original respetando caracteres por línea y líneas máximas. Los avisos de velocidad de lectura de la traducción se registran por separado.

La disponibilidad de un modelo no equivale a calidad validada en todos sus idiomas. La traducción español–inglés y los pares prioritarios deben evaluarse con referencias humanas antes de describirlos como validados.
