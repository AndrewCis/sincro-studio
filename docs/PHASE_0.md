# Fase 0: protocolo y decisiones

## Alcance implementado

1. Inspección con ffprobe y selección por ordinal de pista de audio.
2. Extracción de un corte de hasta diez minutos a WAV PCM s16le, mono y 16 kHz. Se usa `-vn`; no existe ruta de salida de vídeo.
3. Azure Batch con timestamps de forma léxica y de presentación, polling progresivo, checkpoint de URI remota, descarga, normalización y limpieza.
4. Worker local JSONL: Silero VAD conservador, grupos de voz de 60–120 s (90 s objetivo), Cohere Transcribe y, tras liberar GPU, Qwen3 Forced Aligner mediante su integración nativa en Transformers.
5. Modelo común de palabras/segmentos, compositor común y QA común.
6. Informe comparable de tiempo, pico VRAM, coste estimado y calidad. WER requiere `--reference`; sin referencia se informa como no medido, no se inventa una puntuación.
7. Entrada por archivo local o enlace HTTPS público, limitada a un elemento y sin eludir DRM.
8. Salida seleccionable como SRT, texto UTF-8 sin códigos de tiempo o ambos, conservando los artefactos normalizados y de QA.

## Protocolo de benchmark

Usar material autorizado con referencia humana y conservar cuatro cortes: 2, 10, 60 y 90 minutos. Para cada muestra:

1. Reiniciar cualquier proceso que ocupe la GPU y registrar driver/hardware con `preflight`.
2. Ejecutar `inspect`, anotar el ordinal, idioma y códec de la pista.
3. Ejecutar los proveedores con la misma pista, inicio, duración y reglas SRT.
4. Repetir el modo local con los perfiles VAD `conservative`, `balanced` y `strict` cuando haya silencios, música y ruido.
5. Revisar `benchmark.json`: WER, palabras en silencio, avisos, desviación entre motores, tiempo y picos VRAM por etapa.
6. Repetir tres veces el corte de diez minutos para detectar calentamiento o inestabilidad.
7. Sólo después avanzar a 60/90 minutos. La salida segura exige pico menor que 7.5 GiB, cero OOM y todos los fragmentos alineados.

## Validación real: Kakao, primeros diez minutos

- Fuente autorizada indicada por el usuario; pista de audio ordinal `0`, AAC estéreo a 48 kHz.
- Preparación verificada: WAV PCM s16le, mono, 16 kHz, exactamente 600 segundos y sin vídeo.
- Silero VAD: 48 intervalos de voz agrupados en 8 fragmentos.
- Cohere + Qwen: 1.422 palabras, 139 cues puntuados, 59,0 s de extremo a extremo y pico de 4.614 MiB de VRAM.
- SRT común a 42 caracteres por línea: 0 solapamientos, CRLF, UTF-8 válido y final exacto en `00:10:00,000`.
- QA: 0 palabras fuera de voz y 52 avisos revisables de velocidad de lectura; WER pendiente por no existir referencia humana.
- En el momento de esta validación histórica se ejecutaron 24 pruebas TypeScript y 5 Python, además de typecheck, build y smoke CUDA/Qwen en RTX 3070. La suite actual es mayor; consultar `PROJECT_HANDOFF.md` y la salida de los comandos de prueba para el conteo vigente.

## Alcance diferido

- Azure Speech se mantiene opcional y no bloquea el recorrido local. La interfaz lo habilita únicamente después de configurar y verificar una clave propia o una cuenta Microsoft Entra.
- La configuración cifra la clave y la SAS en el proceso principal, muestra el coste estimado y permite desconectar/eliminar las credenciales.

## Decisiones deliberadas

- La API Azure es `2025-10-15` Batch, no reconocimiento en tiempo real.
- El blob temporal se borra por defecto y el trabajo remoto se elimina después de recuperar los resultados. `--keep-remote` sólo sirve para diagnóstico explícito.
- Cohere y Qwen se cargan en etapas distintas; el worker registra memoria y ejecuta `empty_cache()` entre ellas.
- El compositor nunca depende del proveedor. Cambiar caracteres por línea sólo recompone datos normalizados.
- La detección de “texto en silencio” usa los intervalos VAD del mismo audio; es una señal de revisión, no una afirmación semántica.
