# Estrategia de producto y lanzamiento

Incorporado: **1 de agosto de 2026**.

Este documento recoge la dirección comercial de Sincro Studio: posicionamiento, funciones que definen el producto vendible, empaquetado, precio, promoción y métricas de decisión.

## 0. Cómo leer este documento

Los documentos técnicos describen **lo que existe**. Este describe **hacia dónde se vende**. Ninguna afirmación comercial de aquí implica que la función esté implementada.

| Marca | Significado |
| --- | --- |
| **Ratificado** | Dirección decidida por el usuario. |
| **Propuesta** | Escrito para evaluar; no condiciona el código hasta confirmarse. |
| **Condicionado** | Depende de una puerta técnica que todavía no se ha ejecutado. |

El estado real de cada función sigue viviendo en `STATUS_AND_BACKLOG.md` y `PROJECT_HANDOFF.md`. Si este documento y aquellos difieren sobre qué existe, aquellos ganan.

## 1. Posicionamiento

**Ratificado como dirección. Condicionado en su titular.**

> **Subtitulado profesional nativo en Mac. Todo local, nada sube a la nube.**

Apoyo: *transcribe, traduce, sincroniza y entrega — sin conexión y sin recodificar.*

Razones que sostienen la elección:

- macOS es el hueco real del mercado. Las herramientas establecidas viven en Windows o exigen que el usuario resuelva Python y dependencias a mano.
- El post de cine y documental trabaja en Mac.
- "Local" es un argumento que una productora entiende sin explicación: material no estrenado que nunca sale del equipo.
- No posicionarse como "suite completa de subtitulado": no le habla a nadie y compite de frente contra opciones gratuitas.

### 1.1 Lo que el titular asume y todavía no está demostrado

Esta es la parte que el plan comercial no puede saltarse. Hoy:

- **Nada se ha ejecutado nunca en hardware Apple.** MAC-0 está completo desde el 1 de agosto de 2026 —contrato `ComputeCapabilities`, backend `cuda/mps/cpu` y resolución de runtimes por plataforma— pero eso quita el obstáculo, no demuestra que funcione.
- **Los modelos siguen sin validarse en Metal.** El worker ya resuelve el dispositivo en lugar de fijar `cuda:0`, así que la ruta existe; falta comprobar que las operaciones de ambos modelos estén cubiertas y a qué velocidad.
- **No hay un Mac Apple Silicon disponible** para ejecutar el spike MAC-1.
- La aceleración Apple no es un interruptor. Que PyTorch tenga backend `mps` no demuestra que las operaciones de estos dos modelos concretos funcionen ni a qué velocidad. **Señal favorable del 1 de agosto de 2026:** Cohere Transcribe declara soporte de runtime en `mlx-audio` para Apple Silicon, lo que abriría un camino que no depende de la cobertura de PyTorch MPS. Falta confirmarlo en hardware real.

Consecuencia práctica: el titular "nativo en Mac" **sólo puede publicarse después de la puerta MAC-2**, cuando existan 10 minutos completos en Apple Silicon sin fallback silencioso y con tiempos medidos. Antes de esa fecha, la comunicación honesta es Windows con Mac anunciado como próximo, no al revés.

Mientras MAC-2 no cierre, mantener un plan B redactado: si Cohere o Qwen resultan inviables en MPS a velocidad aceptable, el producto Mac de primera hornada entrega el recorrido completo (importar, revisar, editar, exportar, reconformar, QC) y el ASR queda en Azure BYOK, que ya funciona. Eso sigue siendo vendible, pero **no** con el titular "todo local".

### 1.2 Bifurcación técnica que hay que registrar

El roadmap comercial menciona "MLX o Core ML"; el plan técnico vigente dice MPS. No son intercambiables:

| Camino | Coste | Riesgo |
| --- | --- | --- |
| PyTorch MPS | Cambio de backend en los workers existentes | Cobertura de operaciones incierta; se mide en MAC-2 |
| MLX / Core ML | Conversión de cada modelo a otro formato | Alto; con un modelo gated puede no ser legalmente ni técnicamente posible |

**Decisión:** medir MPS primero, porque reutiliza el worker. Sólo evaluar MLX/Core ML si MPS falla o resulta demasiado lento, y contando la conversión como proyecto propio.

### 1.3 Vertical

**Pendiente.** Las opciones planteadas son documental independiente, e-learning corporativo y medios regionales.

Advertencia antes de elegir: si el vertical es **documental**, choca con una decisión técnica vigente. El producto está optimizado para un solo hablante y la diarización figura como fuera de alcance, pero un documental es material de entrevista con varios hablantes. Elegir documental obliga a mover diarización/SDH de "futuro" a "requisito". E-learning corporativo, en cambio, encaja con un solo hablante sin cambiar nada.

## 2. Evaluación del roadmap recibido

### 2.1 Funciones que ya existen y el roadmap subestima

Estas no son trabajo pendiente. Son activos que el plan comercial debería usar como argumento en lugar de presupuestar.

| Función del roadmap | Estado real |
| --- | --- |
| Traducción consciente del cue | **Ya implementada.** Bloques de hasta 8 cues con contexto adyacente, IDs estrictos y reparto de la traducción dentro del intervalo original respetando líneas y CPS. Ver D-009 y `translation-core`. El roadmap la clasifica como opcional de v2. |
| Integración con Premiere y DaVinci Resolve | **Ya implementada** como plugins delgados con puente loopback. El roadmap la clasifica como v3. Falta validación editorial real, no construcción. |
| CLI | **Ya existe** internamente (`apps/cli`). Falta la parte de watch folders. |
| Azure BYOK | **Ya es exactamente así** por D-012: opt-in, con clave y cuenta del usuario. Confirma la decisión, no la cambia. |
| Cola con reanudación | Ya implementada, como el propio roadmap reconoce. |
| Pistas de idioma paralelas | Equivale a P1-05, ya en backlog. |
| Onboarding en menos de 5 minutos | Ya es P1-07. El roadmap aporta el criterio de aceptación útil: arrastrar → transcribir → exportar sin configurar nada. |
| Procesamiento por lotes | La cola ya procesa varios archivos secuencialmente. El delta real es ejecución desatendida y agrupación por temporada. |

### 2.2 Funciones nuevas que sí conviene integrar

Entran al backlog priorizado de `STATUS_AND_BACKLOG.md`.

| Función | Por qué entra |
| --- | --- |
| **Reconformado a nueva versión del corte** | La mejor idea del roadmap y la única verdaderamente diferencial. Encaja con lo que ya existe: palabras temporizadas, `*.normalized.json` y FFmpeg. Es I+D real, no una función pequeña. |
| **Perfiles de QC y reporte exportable** | El compositor ya calcula CPS, largo, duración, gaps y solapamientos. Falta lo que convierte eso en herramienta de trabajo: perfiles con nombre, uno editable y exportación del reporte. |
| **Detección de cambios de plano y snap** | Norma dura en distribución. Viable con el FFmpeg que ya está en el pipeline. |
| **TTML/iTT y EBU-STL** | Sube de "evaluar según usuarios" a requisito: son los formatos que exigen las plataformas grandes. |
| **Licenciamiento y versión gratuita limitada** | Subsistema completo que hoy no existe en ninguna forma. |
| **Variante de español y glosario bloqueado** | Criterio real de rechazo de entregas en LatAm. Se integra dentro de P1-04, que ya prevé diccionario y glosario. |

### 2.3 Funciones que conviene integrar con matices

- **Quemado con estilo para redes.** Contradice D-002 salvo que se ofrezca como modo explícitamente separado. Aceptable así, nunca como comportamiento por defecto ni dentro del recorrido principal.
- **Diarización y SDH.** El roadmap acierta en que es requisito legal en varios mercados. Hoy figura como fuera de alcance. No hace falta revertirlo ya, pero la decisión queda atada a la elección de vertical (ver 1.3).
- **Modo revisión para cliente.** Buena idea, pero implica una entidad de proyecto persistente con comentarios, que hoy no existe (P1-04). Depende de esa base.
- **Gratis de 30 minutos por proyecto.** Verificar contra el vertical: un documental de 80 minutos nunca cabe, pero una pieza de e-learning entera sí. El límite debe elegirse después de fijar el vertical, no antes.

### 2.4 Lo que no conviene integrar

- **Reordenar el plan de 90 días tal como está escrito.** Su paso 1 es "notariza el instalador Mac", pero no existe instalador de *ninguna* plataforma (P0-02) ni gestor de modelos (P0-03). Notarizar es el último paso de un empaquetado que aún no empieza. El orden real aparece en la sección 5.
- **Nada más.** El resto del bloque comercial se integra completo.

### 2.5 Lo que el roadmap no contempla y bloquea la venta

**Licencia de los modelos para uso comercial.** Es el hueco más grave del plan.

Cohere Transcribe es un modelo *gated* en Hugging Face: cada instalación acepta sus condiciones para descargarlo. `PROJECT_HANDOFF.md` §8 ya advierte que permiso de descarga no equivale a permiso de redistribución dentro de un instalador. Vender añade una dimensión más: hace falta comprobar si sus términos permiten **uso comercial** por parte del usuario final y por parte del producto que lo orquesta.

**Resuelto el 1 de agosto de 2026.** Los cinco modelos permiten uso comercial y redistribución. El *gate* de Cohere es de canal, no legal, y como Apache 2.0 permite redistribuir, los pesos pueden alojarse e incluirse: desaparece la obligación de que cada comprador cree cuenta en Hugging Face.

**Pero apareció otro bloqueador en su lugar:** el FFmpeg que incluye el repositorio es una compilación GPL-3.0 y no puede distribuirse dentro de un producto propietario de pago. Se sustituye por una compilación LGPL en P0-09. Es barato porque D-002 garantiza que el producto no usa ningún codificador GPL. Ver `MODEL_AND_BINARY_LICENSES.md`.

Otros huecos menores:

- Vender licencia perpetua con "1 año de actualizaciones" implica updater y canal de release, ambos pendientes.
- Un producto de pago necesita los escenarios de recuperación de P0-05 cerrados antes que cualquier campaña: un fallo que pierde tres horas de trabajo cuesta más que diez artículos de blog.

## 3. Funciones por prioridad comercial

### 3.1 Obligatorias antes de cobrar

| # | Función | Estado hoy |
| --- | --- | --- |
| 1 | Instalador firmado y notarizado | ⬜ P0-02; requiere cuenta Apple Developer (~$99/año) |
| 2 | Aceleración Apple Silicon | ⬜ MAC-2; es el titular y la mayor incertidumbre |
| 3 | Reconformado a nueva versión del corte | ⬜ P1-13; función diferencial |
| 4 | QC con perfiles y reporte exportable | 🧪 P1-14; base construida, falta perfiles y reporte |
| 5 | Detección de cambios de plano y snap | ⬜ P1-15 |
| 6 | Export SRT, VTT, TTML/iTT, EBU-STL, ASS | 🧪 P1-16; SRT/VTT existen |
| 7 | Versión gratuita con límite claro | ⬜ P1-17 |
| 8 | Licencia con gracia offline de 30 días | ⬜ P1-17 |
| 9 | Onboarding de menos de 5 minutos | ⬜ P1-07 |
| 10 | Cola con reanudación | ✅ implementada |

Sin notarización, Gatekeeper bloquea la aplicación y el usuario asume que es malware. Sin aceleración Apple, no hay producto: hay una versión lenta de algo gratuito.

### 3.2 Opcionales para v2, sólo si los usuarios las piden dos veces

- Control de variante del español con glosario bloqueado.
- Modo revisión para cliente.
- Diarización y SDH.
- Lotes de temporada desatendidos.
- Quemado con estilo para redes, como modo separado.

### 3.3 Ideales para v3, sólo con ingresos entrando

- Colaboración multipuesto en red local, sin nube.
- Watch folders sobre la CLI existente.
- Certificación o acuerdo con una plataforma de distribución.

### 3.4 No-goals explícitos

Cada uno de estos es un producto distinto y diluye el mensaje:

- Edición de video.
- Doblaje con voz sintética.
- Limpieza o restauración de audio.
- Resúmenes con IA del transcript — además choca con D-007.
- Colaboración en la nube.

## 4. Empaquetado y precio

**Propuesta. Los rangos no están ratificados y dependen de resolver P0-09.**

| Plan | Precio | Contenido |
| --- | --- | --- |
| Gratis | $0 | 30 min por proyecto, todas las funciones base, sin marca de agua ni caducidad |
| Individual perpetua | $180 – $350 | Sin límite, local, un equipo, un año de actualizaciones |
| Estudio | $800 – $1.500 | 3–5 puestos, lotes, soporte prioritario |
| Azure | BYOK | El cliente pone su clave y paga a Microsoft directo |

Criterios:

- Cobrar **por puesto, no por minuto**, mientras el cómputo sea local: el coste marginal es cero.
- BYOK evita facturación variable y es argumento de venta: muchas empresas tienen crédito Azure sin usar.
- Renovación de actualizaciones opcional al 30–40 % anual, no forzada al inicio.
- La versión gratuita **es** el canal de adquisición, no una demo mutilada.

## 5. Orden de ejecución corregido

El plan comercial de 90 días sólo puede empezar cuando existe algo instalable. Secuencia real:

~~1. P0-08 licencia de los modelos.~~ Hecho: limpios.  
~~2. P0-01 línea base Git.~~ Hecho.  
~~3. P0-00 / MAC-0 portabilidad estructural.~~ Hecho.

1. **P0-09** — FFmpeg LGPL. Sustituye a P0-08 como bloqueador del precio.
4. **P0-02 + P0-03** — empaquetado y gestor de modelos, diseñados para las dos plataformas a la vez.
5. **MAC-1** — spike en Mac real en cuanto haya hardware. Puerta: una fixture procesada por Azure en Apple Silicon.
6. **MAC-2** — motor local MPS. **Aquí se decide si el titular es viable.**
7. **P0-05** — escenarios de recuperación, antes de vender.
8. **P1-13 a P1-17** — reconformado, QC con perfiles, cambios de plano, formatos de entrega y licenciamiento.
9. Notarización, versión gratuita y arranque del plan de promoción.

Los pasos 1 a 3 pueden empezar hoy. El paso 5 depende de conseguir un Mac.

## 6. Promoción — primeros 90 días desde el lanzamiento

Con 5–15 horas semanales, **un solo canal**: contenido en español, porque compone con el tiempo.

### Semanas 1–3, cimientos

- Landing en español con una sola frase de posicionamiento arriba.
- Versión gratuita descargable, instalador notarizado.
- Video de 60 segundos mostrando el reconformado a una nueva versión del corte.
- Lista de correo, sólo email.

### Semanas 4–9, contenido semanal

Un artículo por semana. Temas sin competencia en SEO en español:

1. Cómo cumplir normas de entrega de subtítulos para plataformas.
2. CPS y velocidad de lectura: qué es y por qué rechazan entregas.
3. Timing a cambios de plano, explicado.
4. Español neutro frente a regionalismos en subtitulado.
5. Formatos de entrega: SRT, TTML, iTT, EBU-STL.
6. Qué hacer cuando cambia el montaje y se desfasan los subtítulos.

Un video corto por semana con **casos difíciles**, no demos limpios: acento marcado, dos personas hablando encima, jerga técnica, audio de campo.

### Semanas 10–12, primeros casos reales

- Tres trabajos gratis a cambio de testimonio y permiso de publicación.
- Dónde encontrarlos: festivales de cine ecuatorianos y colombianos, donde hay documentalistas que necesitan subtítulos en inglés para postular a festivales internacionales sin presupuesto para ello.
- Publicar cada caso como estudio breve con antes y después.

## 7. Promoción — meses 4 a 12

**Vender a traductores freelance, no a estudios.** El freelance decide en una semana; el estudio en seis meses. Y el freelance es quien después le dice al estudio qué herramienta usar.

- **Comunidades:** ProZ, grupos de subtituladores hispanohablantes, Discord y Reddit. Participar aportando: diez respuestas útiles por cada mención del producto.
- **Universidades con traducción audiovisual:** licencias gratis a estudiantes. El estudiante de hoy elige herramienta mañana.
- **Programa de referidos:** 20 % al freelance que trae a su estudio.
- **Contacto en frío a proveedores de servicios lingüísticos regionales:** sólo con casos de estudio ya publicados.

## 8. Métricas y puntos de decisión

Revisar en el mes 6 y en el mes 12.

| Métrica | Señal buena a 6 meses |
| --- | --- |
| Descargas del gratuito | 300+ |
| Usuarios activos mensuales | 50+ |
| Conversión gratis → pago | 2–4 % |
| Ventas acumuladas | 10+ |
| Pedidos espontáneos de features | 5+ recurrentes |

Reglas de decisión:

- **Tracción pero pocas ventas a los 6 meses** → el problema es precio o empaquetado, no producto. Ajustar antes de programar más.
- **Sin descargas a los 6 meses** → el problema es posicionamiento o canal. Cambiar el mensaje, no el código.
- **Ventas planas a los 12 meses** → pivotar a servicio. Se cobra el subtitulado y la suite pasa a ser ventaja de costes invisible. Con tarifas de mercado alrededor de $5 por minuto de video y 15–20 minutos de trabajo humano por minuto, una herramienta que baje eso a 5 minutos triplica el margen por hora frente a cualquier competidor manual.

## 9. Decisiones pendientes

1. **Vertical:** documental independiente, e-learning corporativo o medios regionales. Condiciona diarización/SDH y el límite de la versión gratuita. Ver 1.3.
2. **Nombre y dominio del producto.** `Sincro Studio` sigue siendo nombre de trabajo según el blueprint.
3. **Cuenta Apple Developer.** Bloquea toda distribución en Mac.
4. ~~Licencia comercial de los modelos.~~ Resuelto: no bloquea. El bloqueador vigente es P0-09, FFmpeg LGPL.

La pregunta "¿Mac usa aceleración Apple Silicon o CPU genérico?" ya está respondida por `MACOS_APPLE_SILICON_PLAN.md`: debe ser acelerada, y MAC-2 determina si es posible. Ejecutar Cohere y Qwen en CPU como experiencia predeterminada está descartado.

## 10. Resumen ejecutable

1. Sustituir FFmpeg por una compilación LGPL (P0-09).
2. Línea base Git y portabilidad estructural MAC-0.
3. Empaquetado y gestor de modelos para las dos plataformas.
4. Spike MAC-1 y motor MPS MAC-2; ahí se confirma o cae el titular.
5. Reconformado y QC con perfiles.
6. Notarizar, publicar el gratuito con límite y arrancar contenido.
7. Evaluar a los 6 meses contra las métricas de la sección 8.

Todo lo demás espera.
