# Inventario de licencias de modelos y binarios

Consulta realizada el **1 de agosto de 2026**. Entregable de P0-08.

## 0. Alcance y advertencia

Esto es diligencia de ingeniería, no asesoría legal. Recoge lo que declaran las fuentes oficiales en la fecha de consulta, con enlaces para reverificar. Antes de vender, un abogado debe revisar al menos el apartado de FFmpeg y el de patentes de códecs.

Las licencias cambian. Cada afirmación lleva su fecha; volver a comprobarla antes de cada release.

Las tres preguntas que responde el inventario, para cada componente:

1. ¿Permite **uso comercial del usuario final**?
2. ¿Permite **uso comercial del producto** que lo orquesta?
3. ¿Permite **redistribución** dentro de un instalador?

## 1. Resultado en una línea

**Los cinco modelos están limpios.** El bloqueador real para vender no son los modelos: es el binario de FFmpeg que hoy trae el repositorio, compilado como **GPL-3.0**.

## 2. Modelos

| Componente | Licencia | Uso comercial del usuario | Uso comercial del producto | Redistribución | Notas |
| --- | --- | --- | --- | --- | --- |
| `CohereLabs/cohere-transcribe-03-2026` | Apache 2.0 | Sí | Sí | Sí | *Gated* en Hugging Face, pero sólo por compartir datos de contacto. Ver §3. |
| `Qwen/Qwen3-ForcedAligner-0.6B-hf` | Apache 2.0 | Sí | Sí | Sí | Sin restricciones adicionales localizadas. |
| Silero VAD | MIT | Sí | Sí | Sí | El proyecto declara explícitamente “zero strings attached”: sin telemetría, claves, registro ni caducidad. |
| `tencent/Hy-MT3-7B` y `Hy-MT3-1.8B` | Apache 2.0 | Sí | Sí | Sí | Desde D-106. Verificado en el *frontmatter* del README (`license: apache-2.0`) y en su `LICENSE.txt`, que dice no imponer restricciones adicionales. Sin restricción territorial ni tope de usuarios activos. |
| `tencent/Hy-MT2-7B` y `Hy-MT2-1.8B` | Apache 2.0 | Sí | Sí | Sí | Hasta D-106. Verificado en el *frontmatter* del README, no sólo en la insignia. Sin restricción territorial ni tope de usuarios activos. |
| `facebook/m2m100_418M` | MIT | Sí | Sí | Sí | Sin condiciones adicionales. |

Sobre Hy-MT2 conviene dejar constancia de por qué se verificó dos veces: los modelos de Tencent han usado históricamente una licencia comunitaria propia con exclusión territorial (UE, Reino Unido, Corea del Sur) y tope de 100 millones de usuarios activos mensuales. **No es el caso de Hy-MT2**, que declara `license: apache-2.0` en el propio README. Si se actualiza a otra versión de la familia, repetir la comprobación en vez de asumir continuidad.

**Repetida para Hy-MT3 el 30 de noviembre de 2026 (D-106):** el README declara `license: apache-2.0` y el `LICENSE.txt` del repositorio dice que Hy-MT3 se publica bajo Apache 2.0 «sin restricciones adicionales» más allá de esa licencia. No aparece la licencia comunitaria ni su exclusión territorial.

## 3. El *gate* de Cohere no es un problema legal, es un problema de canal

El repositorio oficial exige aceptar compartir datos de contacto para descargar. Intentar leer su README sin sesión devuelve `401`. Pero la licencia es Apache 2.0, que **sí permite redistribución**, y por eso existen espejos públicos y no *gated* del mismo modelo, entre ellos `OpenASR/cohere-transcribe-03-2026`, que declara expresamente que hereda la licencia Apache 2.0 del original.

Consecuencia de producto, y es buena:

- Obligar a cada comprador a crear cuenta en Hugging Face y aceptar un *gate* sería un paso de onboarding pésimo para un producto de pago (contradice el criterio de “menos de 5 minutos”).
- Como Apache 2.0 permite redistribuir, **Sincro Studio puede alojar o incluir los pesos por su cuenta**, con la atribución que la licencia exige, y eliminar ese paso por completo.
- Esto elimina un requisito hoy documentado en el runbook y simplifica P0-03.

Condición: Apache 2.0 obliga a conservar avisos de copyright y licencia y a señalar modificaciones. El instalador debe incluir un apartado de terceros con esos textos.

## 4. El bloqueador real: FFmpeg

El binario que el repositorio usa hoy proviene del paquete `ffmpeg-static`, que **se declara a sí mismo `GPL-3.0-or-later`** en su `package.json`. Su compilación lo confirma:

```text
ffmpeg version 6.1.1-essentials_build
configuration: --enable-gpl --enable-version3 ... --enable-libx264 --enable-libx265 --enable-libxvid ...
```

`--enable-gpl` y `--enable-version3` producen una compilación GPLv3. Distribuir eso dentro de una aplicación propietaria de pago abre una discusión que no conviene tener: la postura más exigente sostiene que la obra combinada quedaría sujeta a GPL, es decir, obligaría a publicar Sincro Studio bajo GPL.

Existe el argumento contrario —que invocar un binario como proceso separado por línea de comandos, que es exactamente lo que hace Sincro Studio, no crea obra derivada— y muchos productos comerciales se apoyan en él. Pero es terreno discutido y no es donde debe apoyarse un producto que se va a vender.

### Por qué el arreglo es barato

Aquí ayuda una decisión que ya está tomada. **D-002 dice que el video nunca se recodifica.** Por eso Sincro Studio no necesita ningún códec GPL:

| Lo que el producto hace | Lo que necesita | ¿Es GPL? |
| --- | --- | --- |
| Inspeccionar con ffprobe | demuxers | No |
| Extraer audio a PCM 16 kHz | decodificadores de audio + `pcm_s16le` | No |
| Integrar subtítulos con `-c copy` | muxers, copia de streams | No |
| Generar waveform | decodificación de audio | No |

Los componentes que fuerzan GPL en esta compilación —x264, x265, Xvid— son **codificadores de video que el producto nunca invoca**.

**Acción:** sustituir `ffmpeg-static` por una compilación LGPL propia, sin `--enable-gpl` ni `--enable-version3` y sin codificadores GPL, fijada como *sidecar* por plataforma. La carpeta `sidecars/ffmpeg` ya existe para esto. Bajo LGPL, distribuir el binario junto a una aplicación propietaria es admisible siempre que se pueda reemplazar la biblioteca y se incluyan los avisos; usarlo como ejecutable separado encaja con holgura.

**Resuelto el 2 de agosto de 2026.** FFmpeg y ffprobe `n7.1.1` se compilan desde fuente con `--disable-gpl --disable-version3 --disable-nonfree --disable-autodetect` y enlazado estático, y viven en `sidecars/ffmpeg/win32-x64/` junto al texto de la LGPL. `pnpm ffmpeg:verify` comprueba licencia y capacidades; la suite completa pasa contra ellos. Falta la variante `darwin-arm64`, que espera a MAC-1.

Nota aparte, ahora medida y no inferida: `ffprobe-static` declara MIT en su `package.json`, pero eso corresponde al envoltorio JavaScript. El binario que instala es **ffprobe 4.0.2 compilado con `--enable-gpl --enable-version3`**, es decir, igual de no distribuible. Entra en la misma sustitución.

## 5. Patentes de códecs

Cuestión distinta de la licencia del software y fuera de lo que puedo resolver. FFmpeg advierte que ciertos códecs están cubiertos por patentes con independencia de la licencia. La exposición de Sincro Studio es menor de lo habitual porque **nunca codifica video**, pero sí decodifica audio (AAC entre otros). Antes de vender en volumen, someterlo a asesoría junto con el apartado FFmpeg.

## 6. Lista corta de modelos candidatos

Ninguna sustitución es necesaria por motivos de licencia. Esta lista existe para el otro riesgo: que un modelo no rinda en Apple Silicon (D-024 y la puerta MAC-2).

**Hallazgo que cambia el panorama:** según la comparativa consultada, Cohere Transcribe ya declara soporte de runtime en `mlx-audio` para Apple Silicon, además de `transformers`, vLLM, un port en Rust y una compilación WebGPU. Si se confirma en MAC-1, el riesgo principal del posicionamiento comercial baja mucho: existiría un camino Apple sin depender exclusivamente de que PyTorch MPS cubra todas las operaciones. **Verificar en hardware real antes de darlo por bueno.**

Alternativas con licencia apta, por si MAC-2 obliga a cambiar:

| Modelo | Licencia | WER declarado | Por qué está en la lista |
| --- | --- | --- | --- |
| ARK-ASR-3B | Apache 2.0 | 5,04 % | Mejor WER de la comparativa. |
| Granite Speech 4.1 2B | Apache 2.0 | 5,33 % | Apache 2.0 y **marcas por palabra propias**, lo que podría eliminar el alineador separado. |
| Qwen3-ASR-1.7B | Apache 2.0 | 5,76 % | Trae su propio modelo de alineación forzada para 11 idiomas; coherente con el alineador ya integrado. |
| Whisper large-v3 | MIT | — | Referencia conocida, ecosistema Apple muy maduro. Menor precisión que el actual. |
| Canary-Qwen-2.5B, Parakeet TDT 0.6B v3, Kyutai STT | CC-BY-4.0 | 5,63 % / 6,32 % / 6,40 % | Aptas comercialmente, pero exigen atribución; menos cómodas que Apache/MIT. |

Los números de WER proceden de una comparativa de terceros y sirven para ordenar candidatos, **no** como validación propia. La elección definitiva se toma con las mediciones de P0-04 y antes de gastar en corpus humano.

Dato de producto anotado de paso: Cohere Transcribe cubre 14 idiomas y la aplicación expone 9. Griego, neerlandés, polaco, vietnamita y árabe están disponibles en el modelo pero requerirían soporte del alineador antes de ofrecerse.

## 7. Conclusión y decisión de empaquetado

1. **No hace falta cambiar de modelo por licencia.** Los cinco permiten uso comercial y redistribución.
2. **Los pesos pueden incluirse o alojarse**, respetando avisos y atribución. Se elimina la obligación de que cada usuario acepte el *gate* de Hugging Face.
3. **FFmpeg debe recompilarse como LGPL** antes de cualquier venta. Es P0-09.
4. **El precio ya no está bloqueado por los modelos**, sino por P0-09.
5. El instalador necesita un apartado de licencias de terceros con los textos de Apache 2.0, MIT y LGPL y las atribuciones correspondientes.

## 8. Fuentes

- <https://huggingface.co/CohereLabs/cohere-transcribe-03-2026>
- <https://huggingface.co/OpenASR/cohere-transcribe-03-2026>
- <https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B-hf>
- <https://huggingface.co/tencent/Hy-MT3-7B>
- <https://huggingface.co/tencent/Hy-MT2-7B>
- <https://huggingface.co/facebook/m2m100_418M>
- <https://github.com/snakers4/silero-vad>
- <https://www.ffmpeg.org/legal.html>
- <https://github.com/eugeneware/ffmpeg-static/issues/8>
- <https://www.marktechpost.com/2026/07/23/best-open-speech-recognition-asr-models-in-2026-wer-languages-latency-and-license-compared/>
- Compilación local verificada con `ffmpeg -version` sobre `node_modules/ffmpeg-static`.
