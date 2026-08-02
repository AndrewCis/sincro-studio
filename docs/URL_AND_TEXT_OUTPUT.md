# Enlaces de video y salida de texto

## Fuente por enlace

La aplicación acepta un enlace HTTPS público, descarga solamente la mejor pista de audio disponible mediante `yt-dlp` y luego reutiliza la misma inspección con ffprobe y el mismo selector de pistas del flujo local.

Límites deliberados:

- Un solo elemento por solicitud; nunca se descarga una playlist completa.
- Máximo de 2 GB por archivo.
- Se rechazan `localhost`, direcciones privadas, credenciales incrustadas y hosts que resuelven a redes privadas.
- La caché pertenece a Sincro Studio y se intenta eliminar al cerrar la aplicación.
- No se elude DRM, cifrado, autenticación ni restricciones de la plataforma.
- La persona usuaria es responsable de tener permiso para procesar el material.

`yt-dlp` se instala dentro de `.venv` desde `workers/local-asr/requirements.txt`. Para usar un ejecutable externo se puede definir `SINCRO_YTDLP`.

La descarga por enlace proporciona audio, no una copia del video remoto. Por eso la opción de integrar subtítulos en el video está deshabilitada para esa fuente.

## Formatos de salida

Cada trabajo permite seleccionar mediante casillas:

- SRT con códigos de tiempo.
- TXT UTF-8 con puntuación y sin códigos de tiempo.
- Ambos.
- Una copia de un video local con subtítulos blandos, cuando existe video y se selecciona esa opción.

Los modos conservan el JSON normalizado, QA y benchmark. Por eso una salida de texto puede recomponerse posteriormente como SRT sin pagar ni ejecutar otra transcripción.

Desde el estudio de revisión también se pueden guardar WebVTT y JSON temporizado. Esos dos formatos todavía no forman parte de las casillas generales de entregables.

