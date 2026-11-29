"use strict";

/**
 * El panel no inventa datos nunca.
 *
 * Aquí vivía un `mockContext` con un proyecto «Kakao», cuatro pistas y una transcripción simulada
 * que devolvía `C:\Sincro Studio\Timeline.srt` con una barra de progreso falsa. Servía para diseñar
 * la interfaz sin Resolve, y se quedó: cuando el puente del preload no cargaba —que es justo el
 * caso que hay que diagnosticar— el panel enseñaba pistas de un proyecto que no existe y **fingía
 * transcribir**. El usuario veía algo que funcionaba y no hacía nada.
 *
 * Sin puente, el panel lo dice y se desactiva. Un panel que admite que no está conectado es
 * infinitamente más útil que uno que aparenta estarlo.
 */
function bridgeMissingError() {
  return new Error(
    "El panel no pudo conectarse con Resolve. Cierra el panel, reinicia DaVinci Resolve y vuelve a "
    + "abrirlo desde Workspace › Workflow Integrations › Sincro Studio."
  );
}

let context = null;
let resultPath = "";
/** Si ya terminó una transcripción en esta sesión del panel. Cambia lo que promete el botón. */
let yaTranscribio = false;
const selectedTracks = new Set();
const $ = (selector) => document.querySelector(selector);

/**
 * Los tres momentos del panel (D-103): `listo` antes de pulsar, `corriendo` mientras trabaja y
 * `terminado`. Vive en `<main data-estado>` y el CSS decide qué tarjetas se ven en cada uno; el
 * renderer sólo cambia la palabra. Lo que depende de que llegue un dato —el tiempo restante, la
 * memoria, la copia de la timeline— se esconde aparte, con `hidden`, cuando el dato no está.
 */
function ponerEstado(estado) {
  const main = document.querySelector("main");
  if (main) main.dataset.estado = estado;
  $("#ficha-eyebrow").textContent = estado === "corriendo" ? "ESTÁ TRABAJANDO SOBRE" : "VA A TRABAJAR SOBRE";
  pintarPrivacidad(estado);
}

function estadoActual() {
  return document.querySelector("main")?.dataset?.estado || "listo";
}

/**
 * Lo que sale del equipo, dicho según el motor elegido. Con Azure el audio SÍ sale: el pie no puede
 * decir lo mismo para los dos.
 */
function pintarPrivacidad(estado = estadoActual()) {
  const azure = $("#provider").value === "azure";
  const terminado = estado === "terminado";
  $("#privacy-text").textContent = azure
    ? (terminado ? "El audio pasó por Azure Speech" : "El audio se envía a Azure Speech")
    : (terminado ? "Nada salió de este equipo" : "Nada sale de este equipo");
}

/** El texto de la opción elegida en un desplegable, o su valor si no se puede leer. */
function textoElegido(selector) {
  const select = $(selector);
  const opcion = select?.options?.[select.selectedIndex];
  return opcion?.textContent || select?.value || "";
}

const nombresDeIdioma = typeof Intl?.DisplayNames === "function"
  ? new Intl.DisplayNames(["es"], { type: "language" })
  : null;

/** El nombre de un idioma en español, con la inicial en mayúscula; el código si no se sabe. */
function nombreDeIdioma(codigo) {
  let nombre = codigo;
  try { nombre = nombresDeIdioma?.of(codigo) || codigo; } catch { nombre = codigo; }
  return nombre.charAt(0).toUpperCase() + nombre.slice(1);
}

/**
 * El texto de un error tal y como debe leerlo una persona.
 *
 * Electron envuelve lo que lanza un manejador IPC: lo que llega al panel es
 * `Error invoking remote method 'sincro:bridge-status': Error: Abre Sincro Studio…`. El mensaje útil
 * está dentro, pero delante lleva el nombre interno de un canal que al usuario no le dice nada y que
 * hace que un aviso claro parezca un fallo del programa.
 */
function readableError(error) {
  const raw = error?.message || String(error);
  return raw.replace(/^Error invoking remote method '[^']*':\s*/u, "").replace(/^(?:Error|TypeError):\s*/u, "");
}

function setMessage(message, state = "") {
  $("#message").textContent = message;
  $("#message").dataset.state = state;
}

function formatDuration(milliseconds) {
  const total = Math.round(milliseconds / 1_000);
  const minutes = Math.floor(total / 60);
  return minutes > 0 ? `${minutes} min ${String(total % 60).padStart(2, "0")} s` : `${total} s`;
}

/**
 * Qué se va a transcribir, dicho antes de pulsar.
 *
 * Un rango marcado y «del cabezal al final» son cosas muy distintas —una puede ser medio minuto y la
 * otra una hora de GPU—, y el panel no puede dejar que se confundan. Con marcas se enseña además la
 * duración: es el dato con el que alguien decide si le compensa esperar.
 */
function rangeLabel(context) {
  return context.rangeSource === "in-out"
    ? `Tramo marcado In→Out · ${formatDuration(context.rangeDurationMs)}`
    : `Desde el cabezal (${context.currentTimecode}) hasta el final`;
}

/**
 * Lo que el botón promete, en un solo sitio.
 *
 * Después de terminar decía otra vez «Transcribir el tramo In→Out», igual que antes de empezar, y
 * eso se lee como que quedó algo pendiente. Repetir es legítimo —el usuario puede cambiar el tramo
 * o las pistas— pero tiene que verse como una repetición y no como una tarea sin hacer.
 */
function etiquetaDelBoton(context) {
  const que = context.rangeSource === "in-out" ? "el tramo In→Out" : "desde el cabezal";
  return yaTranscribio ? `Transcribir otra vez ${que}` : `Transcribir ${que}`;
}

/**
 * La ventana se ajusta al contenido, para que el panel no tenga que deslizarse nunca.
 *
 * El panel cambia de alto por su cuenta —el mensaje final es largo, la tarjeta de progreso aparece y
 * desaparece, la pregunta de la precisión ocupa tres botones— y Windows respondía metiéndole barras
 * de desplazamiento. Desplazar un panel de 390 píxeles para leer una frase es exactamente lo que el
 * invariante 11 quiere evitar cuando pide plugins compactos: compacto es que quepa, no que se corte.
 *
 * **Se mide `<main>`, y no `documentElement.scrollHeight`.** Ésa fue la primera versión y crecía
 * pero no encogía nunca, que es justo lo que reportó el usuario: `scrollHeight` del documento vale
 * como mínimo lo que mide la ventana, así que en cuanto la ventana crecía el número dejaba de poder
 * bajar y el panel se quedaba grande para siempre. Medir la caja del contenido no depende del
 * tamaño de la ventana, así que sube y baja igual de bien.
 *
 * El umbral evita el bucle clásico: redimensionar dispara el observador, que vuelve a pedir, que
 * vuelve a disparar.
 */
const UMBRAL_DE_REDIMENSION = 4;
let altoPedido = 0;

function altoDelContenido() {
  const contenido = document.querySelector("main");
  if (contenido?.getBoundingClientRect) {
    const caja = contenido.getBoundingClientRect();
    if (Number.isFinite(caja?.height) && caja.height > 0) return Math.ceil(caja.height);
  }
  // Respaldo por si algún día el panel deja de tener un <main> único: peor que medir la caja, pero
  // mejor que no ajustar nada. Que crezca sin poder encoger es un defecto conocido, no una sorpresa.
  return Math.ceil(document.documentElement?.scrollHeight ?? 0);
}

function ajustarVentanaAlContenido() {
  const alto = altoDelContenido();
  if (!Number.isFinite(alto) || alto <= 0) return;
  if (Math.abs(alto - altoPedido) < UMBRAL_DE_REDIMENSION) return;
  altoPedido = alto;
  window.sincroResolve?.resizeToContent?.(alto);
}

function renderTracks() {
  const root = $("#tracks");
  root.innerHTML = "";
  for (const track of context.tracks) {
    const role = track.role || window.SincroNleCore?.classifyTrackName(track.name) || "unknown";
    const row = document.createElement("label");
    row.className = `track-row ${selectedTracks.has(track.index) ? "selected" : ""} ${track.enabled ? "" : "muted"}`;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedTracks.has(track.index);

    const index = document.createElement("span");
    index.className = "track-index";
    index.textContent = `A${track.index}`;

    const copy = document.createElement("span");
    copy.className = "track-copy";
    const name = document.createElement("strong");
    name.textContent = track.name;
    const detail = document.createElement("small");
    detail.textContent = `${track.subtype || "audio"} · ${track.itemCount} clips${track.enabled ? "" : " · silenciada"}`;
    copy.append(name, detail);

    const badge = document.createElement("span");
    badge.className = `role ${role}`;
    badge.textContent = role === "dialogue" ? "VOZ" : role === "music" ? "MÚSICA" : role === "effects" ? "SFX" : "AUDIO";
    row.append(checkbox, index, copy, badge);
    checkbox.addEventListener("change", (event) => {
      if (event.target.checked) selectedTracks.add(track.index);
      else selectedTracks.delete(track.index);
      renderTracks();
    });
    root.appendChild(row);
  }
  pintarGarantias();
}

/**
 * Las tres garantías del panel, sacadas de lo que se va a hacer de verdad.
 *
 * La maqueta tenía una tercera que, mientras corre, decía «N bloques guardados · puedes cerrar».
 * Desde Resolve eso no es cierto: una pasada nueva renderiza otro archivo de audio y no aprovecha
 * esos bloques, así que la promesa sería falsa. La tercera dice el tramo, antes y durante.
 */
function pintarGarantias() {
  const rotulos = modoDeColocacion() === "titles";
  $("#g-placement").textContent = rotulos ? "Pista de vídeo nueva" : "Copia con subtítulos";
  $("#g-placement-note").textContent = rotulos ? "tu timeline no se copia" : "la tuya queda de respaldo";

  const pistas = context?.tracks ?? [];
  const elegidas = pistas.filter((track) => selectedTracks.has(track.index)).map((track) => `A${track.index}`);
  $("#g-tracks").textContent = elegidas.length === 0
    ? "Ninguna pista"
    : elegidas.length <= 2 ? `Sólo ${elegidas.join(" + ")}` : `${elegidas.length} pistas`;
  const sinMusica = pistas.some((track) => track.role === "music" && !selectedTracks.has(track.index));
  $("#g-tracks-note").textContent = pistas.length === 0 ? "" : sinMusica ? "sin la música" : `de ${pistas.length} de audio`;

  if (!context) {
    $("#g-range").textContent = "—";
    $("#g-range-note").textContent = "";
  } else if (context.rangeSource === "in-out") {
    $("#g-range").textContent = "Tramo In→Out";
    $("#g-range-note").textContent = formatDuration(context.rangeDurationMs);
  } else {
    $("#g-range").textContent = "Desde el cabezal";
    $("#g-range-note").textContent = "hasta el final";
  }
}

/** La norma de composición, resumida en la cabecera plegada de sus opciones. */
function pintarNorma() {
  const cpl = $("#chars-per-line").value || "—";
  const lineas = $("#max-lines").value || "—";
  const separacion = $("#min-gap").value || "—";
  const texto = `${cpl} cpl · ${lineas} ${lineas === "1" ? "línea" : "líneas"} · ${separacion} ms`;
  $("#norma-summary").textContent = texto;
  return texto;
}

/**
 * Lo que se pidió, de sólo lectura, mientras el trabajo corre. Cambiar un desplegable a mitad del
 * trabajo no cambia nada de lo que ya está en marcha, así que no se ofrece.
 */
function pintarResumenDeConfiguracion() {
  const lista = $("#config-summary-list");
  lista.innerHTML = "";
  const filas = [
    ["Idioma", textoElegido("#locale")],
    ["Motor", textoElegido("#provider")],
    ["Colocación", textoElegido("#placement-mode")],
    ["Norma", pintarNorma()]
  ];
  if (traduccion.elegidos.length > 0) filas.push(["Traduciendo a", traduccion.elegidos.map((codigo) => codigo.toUpperCase()).join(", ")]);
  for (const [nombre, valor] of filas) {
    const fila = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = nombre;
    const dd = document.createElement("dd");
    dd.textContent = valor;
    fila.append(dt, dd);
    lista.appendChild(fila);
  }
}

/**
 * Traducir desde el panel (contrato 5). Los idiomas salen del puente —la lista de la aplicación—
 * y no de una copia aquí. Sin esa lista la tarjeta no aparece: no hay nada honesto que ofrecer.
 */
const traduccion = { disponibles: [], tope: 8, elegidos: [] };

function idiomaDelAudio() {
  return String($("#locale").value || "").split("-")[0];
}

function pintarTraduccion() {
  const tarjeta = $("#translate");
  tarjeta.hidden = traduccion.disponibles.length === 0;
  // El idioma del audio no se traduce a sí mismo: si se cambió el idioma, se cae de la lista.
  traduccion.elegidos = traduccion.elegidos.filter((codigo) => codigo !== idiomaDelAudio());
  $("#translate-chosen").textContent = traduccion.elegidos.length === 0
    ? "ninguno"
    : traduccion.elegidos.map((codigo) => codigo.toUpperCase()).join(", ");

  const fichas = $("#translate-chips");
  fichas.innerHTML = "";
  for (const codigo of traduccion.elegidos) {
    const ficha = document.createElement("button");
    ficha.type = "button";
    ficha.textContent = nombreDeIdioma(codigo);
    ficha.title = `Quitar ${nombreDeIdioma(codigo)}`;
    ficha.addEventListener("click", () => {
      traduccion.elegidos = traduccion.elegidos.filter((otro) => otro !== codigo);
      pintarTraduccion();
    });
    fichas.appendChild(ficha);
  }

  const anadir = $("#translate-add");
  anadir.innerHTML = "";
  const primera = document.createElement("option");
  primera.value = "";
  primera.textContent = traduccion.elegidos.length >= traduccion.tope
    ? `Ya son ${traduccion.tope}, el máximo por trabajo`
    : "Añadir un idioma…";
  anadir.appendChild(primera);
  anadir.disabled = traduccion.elegidos.length >= traduccion.tope;
  const ofrecibles = traduccion.disponibles
    .filter((codigo) => codigo !== idiomaDelAudio() && !traduccion.elegidos.includes(codigo))
    .map((codigo) => [codigo, nombreDeIdioma(codigo)])
    .sort((a, b) => a[1].localeCompare(b[1], "es"));
  for (const [codigo, nombre] of ofrecibles) {
    const opcion = document.createElement("option");
    opcion.value = codigo;
    opcion.textContent = nombre;
    anadir.appendChild(opcion);
  }
  anadir.value = "";
}

function anadirIdioma() {
  const codigo = $("#translate-add").value;
  if (!codigo || !traduccion.disponibles.includes(codigo) || traduccion.elegidos.includes(codigo)) return;
  if (traduccion.elegidos.length >= traduccion.tope) return;
  traduccion.elegidos.push(codigo);
  pintarTraduccion();
}

/**
 * Carga el panel a partir de **dos** conexiones que fallan por separado.
 *
 * Resolve y Sincro Studio son dos cosas distintas, y tratarlas como una sola era un defecto visible:
 * con la timeline leída correctamente pero el motor cerrado, el panel borraba el nombre del proyecto
 * y la lista de pistas y ponía «Sin conexión». El registro decía `get-context ok` justo antes, así
 * que la información estaba ahí y se tiraba. Al usuario le parecía que el plugin no veía Resolve,
 * cuando lo único que faltaba era abrir Sincro Studio.
 *
 * Ahora cada mitad se dibuja con lo que consiguió. Sólo transcribir necesita las dos.
 */
/**
 * **Hay un trabajo en marcha.** Mientras valga `true`, el panel no se recarga.
 *
 * El panel relee el contexto al recuperar el foco, que es lo correcto —las marcas se ponen en
 * Resolve, no aquí— pero durante una transcripción eso hacía tres cosas malas a la vez: reactivaba
 * el botón (parecía terminado con la barra aún corriendo), **borraba el mensaje** —incluido el error
 * que explicaba por qué había fallado, así que la pasada parecía no haber ocurrido— y podía cambiar
 * las pistas marcadas bajo los pies del trabajo que las estaba usando.
 */
let trabajando = false;

async function loadContext() {
  // Recargar a mitad de un trabajo pisa el botón, el mensaje y las pistas del propio trabajo.
  if (trabajando) return;
  let resolveOk = false;
  try {
    if (!window.sincroResolve) throw bridgeMissingError();
    context = await window.sincroResolve.getContext();
    selectedTracks.clear();
    for (const index of context.recommendedTrackIndexes) selectedTracks.add(index);
    $("#timeline-name").textContent = context.timelineName;
    // La ficha dice de qué proyecto y a qué cadencia; el tramo lo dice su garantía, al lado.
    const cadencia = Number(context.frameRate);
    $("#project-name").textContent = Number.isFinite(cadencia) && cadencia > 0
      ? `${context.projectName} · ${cadencia.toLocaleString("es-EC", { maximumFractionDigits: 3 })} fps`
      : context.projectName;
    // **El botón dice lo que va a hacer, no una frase fija.**
    //
    // Decía «Transcribir desde cabezal» escrito a mano en el HTML, siempre, hubiera marcas o no. Con
    // un rango In/Out puesto transcribía el tramo correctamente y el botón seguía prometiendo otra
    // cosa; el usuario lo leyó como un síntoma más del desastre, y con razón: un control que miente
    // sobre lo que hace impide distinguir qué está roto de verdad.
    $("#transcribe").textContent = etiquetaDelBoton(context);
    renderTracks();
    resolveOk = true;
  } catch (error) {
    context = null;
    $("#tracks").innerHTML = "";
    $("#timeline-name").textContent = "Sin conexión con Resolve";
    $("#project-name").textContent = "DaVinci Resolve";
    pintarGarantias();
  }

  try {
    if (!window.sincroResolve) throw bridgeMissingError();
    // El estado del motor se enciende **después** de que el puente conteste, no antes: encenderlo
    // por haber leído la timeline decía «listo» con Sincro Studio cerrado.
    const bridge = await window.sincroResolve.refreshBridge();
    $("#engine-status").classList.add("ready");
    $("#engine-status").textContent = "Motor listo";
    $("#provider").querySelector('option[value="azure"]').disabled = !bridge.azureReady;
    // Los idiomas a los que se puede traducir los dice el puente (contrato 5).
    if (Array.isArray(bridge.translationLanguages)) {
      traduccion.disponibles = bridge.translationLanguages.filter((codigo) => typeof codigo === "string");
      if (Number.isInteger(bridge.maxTranslationTargets) && bridge.maxTranslationTargets > 0) traduccion.tope = bridge.maxTranslationTargets;
    }
    pintarTraduccion();
    // Transcribir es lo único que necesita las dos mitades.
    $("#transcribe").disabled = !resolveOk;
    // Terminado, el mensaje es el resultado: volver al panel para mirarlo no puede borrarlo.
    if (estadoActual() !== "terminado") {
      setMessage(resolveOk
        ? `${rangeLabel(context)}, con las pistas marcadas.`
        : "El motor está listo, pero falta abrir un proyecto y una timeline en Resolve.", resolveOk ? "" : "error");
    }
  } catch (error) {
    $("#engine-status").classList.remove("ready");
    $("#engine-status").textContent = "Sin motor";
    // Un botón que se puede pulsar promete que algo va a pasar.
    $("#transcribe").disabled = true;
    setMessage(readableError(error), "error");
  }
}

/**
 * La casilla de bajar la precisión sólo tiene sentido si hay algo que bajar.
 *
 * Con «Que quepa» ya se empieza en la reducida, así que dejarla encendida prometería una reacción
 * que no puede ocurrir. Se apaga visiblemente en vez de ignorarla en silencio: un control que se ve
 * marcado y no hace nada es la misma clase de mentira pequeña que este panel viene quitando.
 */
function syncPrecisionFallback() {
  const bajable = $("#precision").value === "float16";
  $("#precision-fallback").disabled = !bajable;
  $("#precision-fallback").parentElement.classList.toggle("disabled", !bajable);
}

/**
 * Con qué precisión salió el SRT, dicho en el panel.
 *
 * Desde Resolve no hay pantalla de resultado donde mirarlo: el único rastro de una bajada era el
 * prefijo pasajero de la barra de progreso, que desaparece al terminar. Un montajista que pidió
 * calidad máxima podía entregar un SRT hecho en parte con cuatro bits y sólo enterarse abriendo un
 * JSON que está dentro de los datos de la aplicación.
 *
 * Los tres casos se dicen distintos a propósito. Que no coincida con lo pedido es un aviso; que
 * coincida es un dato; y que el motor no declare ninguna precisión se dice tal cual, porque **no
 * es** lo mismo que «no se bajó nada»: un dato ausente no puede leerse como un todo bien.
 *
 * Los campos son `transcriptionPrecision` y `transcriptionPrecisionsUsed`, los mismos nombres que en
 * el resultado del trabajo de escritorio; el puente los devuelve junto al resto del resultado. Lo
 * pedido se toma de lo que declara el trabajo y no de lo que marcó el panel, porque lo que importa
 * es contra qué se comparó de verdad; si el trabajo no lo dice, se usa lo que se pidió desde aquí.
 */
function precisionSummary(result, requested, provider) {
  if (provider !== "local") return "";
  const used = Array.isArray(result.transcriptionPrecisionsUsed) ? result.transcriptionPrecisionsUsed : [];
  if (used.length === 0) return " No consta con qué precisión se transcribió.";
  const pedida = result.transcriptionPrecision || requested;
  const salida = used.join(" + ");
  return used.some((item) => item !== pedida)
    ? ` Se pidió ${pedida} y parte salió con ${salida}: faltó memoria y el motor bajó la precisión. El SRT entregado no lo dice.`
    : ` Precisión ${salida}.`;
}

/**
 * Qué pasó con la colocación, dicho sin adornos.
 *
 * **Un «listo» que el usuario descubre falso al mirar la timeline es peor que un error.** El caso
 * medido: el panel anunció «subtítulos colocados en la pista de subtítulos» y estaban a tres horas
 * de distancia. Por eso hay cuatro desenlaces distintos y sólo el primero puede decir que están
 * puestos:
 *
 * 1. Colocados en el fotograma pedido —comprobado leyendo `GetStart()`, no creyendo a la API—.
 * 2. Se colocaron mal y se han quitado: se dice dónde cayeron, dónde debían caer y por qué no se
 *    pudo corregir.
 * 3. No se pudo colocar: queda el arrastre manual desde el Media Pool.
 * 4. Las marcas In/Out del usuario no volvieron a su sitio: eso se dice **siempre**, gane o pierda
 *    la colocación, porque es trabajo suyo.
 */
function placementSummary(result) {
  const pista = result.trackIndex
    ? ` en la pista de subtítulos ${result.trackIndex}${result.trackCreated ? ", recién creada porque las que había ya tenían cues" : ""}`
    : "";
  const marcas = result.marksNote ? ` ${result.marksNote}` : "";
  /**
   * Pidió rótulos Text+ y todavía no los hay: se dice en la misma frase del resultado.
   *
   * Callarlo dejaría al usuario creyendo que tiene rótulos en una pista de vídeo cuando lo que tiene
   * son cues en la pista de subtítulos. Va pegado a cada desenlace y no en un aviso aparte, porque el
   * mensaje del panel es lo único que se lee al terminar.
   */
  const rotulos = result.requestedMode === "titles" && !result.titlesPending
    ? " Pediste rótulos Text+: todavía no se les puede escribir el texto desde el panel, así que esta "
      + "pasada fue por la pista de subtítulos."
    : "";

  /**
   * Pidió rótulos y todavía no existen: **no se toca la timeline**.
   *
   * Colocar como subtítulos «mientras tanto» sería hacer justo lo contrario de lo que pidió —eligió
   * rótulos para que su timeline no se duplique—, así que se entrega el SRT y se dice qué falta.
   */
  if (result.titlesPending) {
    // Lo que la sonda vio, si lo vio: sin esto las dos situaciones opuestas dan la misma pantalla.
    const sonda = result.titlesProbeNote ? ` ${result.titlesProbeNote}` : "";
    return `${result.cueCount} subtítulos listos${result.imported ? " y en el Media Pool" : ""}, pero NADA se `
      + "colocó en la timeline: elegiste rótulos Text+ y todavía no se les puede escribir el texto desde el "
      + `panel. Tu montaje queda intacto, sin copias ni cambios de nombre.${sonda} Para subtítulos ahora `
      + `mismo, cambia «Cómo colocar» a «Subtítulos nativos».${marcas}`;
  }

  /**
   * **Rótulos Text+ colocados.** Es un desenlace distinto del de la pista de subtítulos y se cuenta
   * distinto: aquí no hay copia de la timeline ni cambio de nombres, hay una pista de vídeo nueva.
   *
   * Y NO se le promete Ctrl+Z. El deshacer de Fusion agrupa la escritura de UNA composición, no las
   * N colocaciones; prometer una tecla que no lo deshace todo es peor que no decir nada. Lo que sí
   * es cierto —y lo hace el propio plugin— es que repetir la pasada retira la tanda anterior.
   */
  if (result.requestedMode === "titles" && result.placed) {
    const sinTexto = Number(result.titlesPlaced || 0) - Number(result.titlesWritten || 0);
    const aviso = sinTexto > 0
      ? ` ${sinTexto} se quedaron sin texto y hay que escribirlos a mano.`
      : "";
    /**
     * **Sin marcas In/Out no hay fallo, pero sí una sorpresa que hay que anunciar.**
     *
     * El tramo arranca donde esté el cabezal, así que los rótulos aparecen más tarde de lo que el
     * usuario espera y lo de antes no llega a transcribirse. Él lo vivió como «aparece con un delay
     * al inicio» y «partes del inicio no se generan», y se pasó una pasada creyendo que fallaban los
     * rótulos. Cayeron exactos; lo que no dijo nadie es desde dónde se contaba.
     */
    const desdeDonde = result.sinMarcas
      ? " OJO: no tenías marcas In/Out, así que el tramo empezó donde estaba el cabezal y lo anterior "
        + "no se transcribió. Si querías desde el principio, pon el In ahí y repite."
      : "";
    return `${result.titlesPlaced} rótulos Text+ colocados en su fotograma exacto, en una pista de vídeo `
      + `nueva llamada «${result.titlesTrackName}».${aviso}${desdeDonde} Tu montaje no se tocó: no hay `
      + "copias de la timeline ni cambios de nombre. Si vuelves a transcribir, esta tanda se retira "
      + "sola antes de poner la nueva; y si no los quieres, borra esa pista.";
  }

  if (result.placed) {
    return `${result.cueCount} subtítulos colocados${pista}, en el fotograma ${result.targetFrame}.${marcas}${rotulos}`;
  }
  // **Cómo se llama el clip, siempre que haya que buscarlo.**
  //
  // El panel decía «arrástralo tú» sin decir qué: el clip se llamaba «local» —por `local.srt`, el
  // identificador interno del motor— y se perdía entre el material del usuario, en el bin que
  // estuviera seleccionado. Desde su lado eso es indistinguible de que el plugin no hubiera hecho
  // nada, y fue literalmente lo que reportó. Un entregable que no se puede encontrar no está
  // entregado.
  const comoSeLlama = result.mediaPoolClipName
    ? ` Búscalo en el Media Pool como «${result.mediaPoolClipName}».`
    : "";
  /**
   * Quedaron puestos, pero al final de la timeline.
   *
   * Aquí el mensaje NO puede acabar en «el SRT está en el Media Pool»: eso manda al usuario a
   * buscar un archivo cuando lo que tiene delante son sus dieciséis cues ya en la pista, a los que
   * sólo les falta la posición. Lo que necesita es saber dónde están y qué teclas pulsar, y el
   * motor ya se lo dice entero.
   */
  /**
   * La Ruta B ganó: hay una timeline nueva, clon exacto de la del usuario, con los subtítulos ya en
   * su fotograma. Es el desenlace que cumple su objetivo —nada suyo se movió, la original queda de
   * respaldo— y el panel lo cuenta como el éxito que es, diciendo A DÓNDE tiene que ir.
   */
  if (result.landedInClone) {
    // Con el intercambio hecho, para el usuario la timeline subtitulada ES la suya: la frase tiene que
    // decir eso y no «te hicimos otra», que es lo contrario de lo que pasó.
    if (result.backupName) {
      return `${result.cueCount} subtítulos colocados en su sitio, en «${result.cloneName}», que ya está `
        + "abierta. Es tu timeline con los subtítulos puestos y el montaje intacto; la de antes sigue ahí, "
        + `con todo lo tuyo, renombrada «${result.backupName}» y guardada en la carpeta «Respaldos de `
        + `timelines» del Media Pool${result.backupClean ? ", tal y como estaba" : ""}.${marcas}${rotulos}`;
    }
    return `${result.cueCount} subtítulos colocados en su sitio, en una timeline nueva: «${result.cloneName}». `
      + "Es una copia exacta de la tuya con los subtítulos ya puestos: ábrela desde el Media Pool y sigue el "
      + `montaje ahí. Tu timeline original queda intacta como respaldo, sin cues sueltos.${marcas}${rotulos}`;
  }
  if (result.landedAtEnd) {
    return `${result.placementIssue}${marcas}${rotulos}`;
  }
  if (result.placementIssue) {
    return `${result.placementIssue} El SRT alineado está listo${result.imported ? " y en el Media Pool" : ""}.`
      + `${result.imported ? comoSeLlama : ""}${marcas}${rotulos}`;
  }
  if (result.imported) {
    return `${result.cueCount} subtítulos listos en el Media Pool.${comoSeLlama} `
      + `Arrástralos a la pista de subtítulos${result.subtitleTrackReady ? " que ya está creada" : ""}.${marcas}${rotulos}`;
  }
  return `${result.cueCount} subtítulos alineados y listos.${marcas}${rotulos}`;
}

/** Cómo se llama cada etapa en la cinta. Una etapa nueva sale como «Trabajando», no en inglés. */
const ETAPAS = {
  "starting-engine": "Arrancando el motor",
  rendering: "Preparando el audio",
  analyzing: "Analizando",
  preparing: "Preparando",
  vad: "Buscando la voz",
  transcribing: "Transcribiendo",
  aligning: "Alineando",
  composing: "Componiendo",
  translating: "Traduciendo",
  verifying: "Comprobando",
  exporting: "Exportando",
  complete: "Terminando"
};

/** Las etapas que corren en Resolve y no en el motor: ahí todavía no hay trabajo que detener. */
const ETAPAS_DE_RESOLVE = new Set(["starting-engine", "rendering"]);

function formatoReloj(milisegundos) {
  const total = Math.max(0, Math.round(milisegundos / 1_000));
  const horas = Math.floor(total / 3_600);
  const minutos = Math.floor(total % 3_600 / 60);
  const segundos = String(total % 60).padStart(2, "0");
  return horas > 0 ? `${horas}:${String(minutos).padStart(2, "0")}:${segundos}` : `${minutos}:${segundos}`;
}

/**
 * La cinta y los instrumentos, **sólo con lo que llega**.
 *
 * Bloque, velocidad, memoria y tiempo restante los mide la aplicación (D-100) y viajan por el
 * puente únicamente cuando existen. Sin ellos su tarjeta no se pinta: un «0 GiB» o un «quedan 0:00»
 * inventados para rellenar serían el mismo defecto que el panel tuvo con su barra simulada (D-042).
 */
function updateProgress(progress) {
  const fraction = Math.max(0, Math.min(1, Number(progress.fraction || 0)));
  $("#progress-card").hidden = false;
  if (progress.stage) $("#progress-stage").textContent = ETAPAS[progress.stage] || "Trabajando";
  $("#progress-detail").textContent = progress.detail || "Procesando";
  $("#progress-value").textContent = `${Math.round(fraction * 100)}%`;
  $("#progress-bar").style.width = `${fraction * 100}%`;

  const estimacion = progress.estimate && Number.isFinite(progress.estimate.remainingMs) ? progress.estimate : null;
  $("#progress-remaining").hidden = !estimacion;
  if (estimacion) $("#progress-remaining-value").textContent = formatoReloj(estimacion.remainingMs);

  const bloque = progress.block && Number.isInteger(progress.block.count) && progress.block.count > 0 ? progress.block : null;
  $("#inst-block").hidden = !bloque;
  if (bloque) $("#inst-block-value").textContent = `${bloque.index + 1} / ${bloque.count}`;

  const velocidad = estimacion && Number.isFinite(estimacion.speedFactor) && estimacion.speedFactor > 0 ? estimacion.speedFactor : null;
  $("#inst-speed").hidden = velocidad === null;
  if (velocidad !== null) $("#inst-speed-value").textContent = `${velocidad.toLocaleString("es-EC", { maximumFractionDigits: 1 })}×`;

  const memoria = progress.memory && Number.isFinite(progress.memory.usedMiB) ? progress.memory : null;
  $("#inst-memory").hidden = !memoria;
  if (memoria) {
    $("#inst-memory-value").textContent = `${(memoria.usedMiB / 1_024).toLocaleString("es-EC", { maximumFractionDigits: 1 })} GiB`;
    const total = Number(memoria.totalMiB);
    // La barra sólo con el total medido: sin él no hay proporción que dibujar.
    $("#inst-memory-track").hidden = !(Number.isFinite(total) && total > 0);
    if (Number.isFinite(total) && total > 0) $("#inst-memory-bar").style.width = `${Math.min(100, memoria.usedMiB / total * 100)}%`;
  }
  $("#instruments").hidden = !bloque && velocidad === null && !memoria;

  // Detener sólo cuando el motor ya tiene el trabajo: el render de antes es de Resolve.
  $("#stop").disabled = !trabajando || !progress.stage || ETAPAS_DE_RESOLVE.has(progress.stage) || progress.stage === "complete";
}

/** Pide detener el trabajo en el motor (contrato 5). */
async function detener() {
  $("#stop").disabled = true;
  try {
    const respuesta = await window.sincroResolve?.cancel?.();
    if (respuesta?.cancelled) {
      setMessage("Deteniendo…");
    } else {
      setMessage("Resolve todavía está preparando el audio: se podrá detener en cuanto empiece a transcribir.");
      $("#stop").disabled = false;
    }
  } catch (error) {
    setMessage(readableError(error), "error");
    $("#stop").disabled = false;
  }
}

/**
 * El estado «terminado», troceado en tarjetas. Cada una sale de un campo del resultado y se esconde
 * cuando ese campo no está: la copia de la timeline sólo si hubo copia, las traducciones sólo si
 * se pidieron. El mensaje de debajo sigue diciendo el desenlace entero, palabra por palabra.
 */
function pintarResultado(result, problema) {
  const rotulos = result.requestedMode === "titles" && result.placed;
  const colocado = Boolean(result.placed || result.landedInClone);
  $("#result-title").textContent = result.titlesPending
    ? "Sin colocar"
    : problema ? "Terminado con avisos" : colocado ? "Colocado" : result.imported ? "En el Media Pool" : "Listo";
  const tardo = Number(result.elapsedMs);
  $("#result-elapsed").textContent = Number.isFinite(tardo) && tardo > 0 ? `en ${formatDuration(tardo)}` : "";
  const cuantos = rotulos ? Number(result.titlesPlaced || 0) : Number(result.cueCount || 0);
  $("#result-count").textContent = String(cuantos);
  $("#result-count-label").textContent = rotulos
    ? "rótulos en la timeline"
    : colocado ? "subtítulos en la pista" : "subtítulos listos";

  // Dónde quedaron: lo que el producto tiene que decir en voz alta.
  const copia = $("#copy-card");
  if (result.landedInClone && result.cloneName) {
    copia.hidden = false;
    $("#copy-title").textContent = result.backupName ? "Es tu timeline, con los subtítulos" : "Están en una copia";
    $("#copy-body").textContent = `«${result.cloneName}»`;
    $("#copy-note").textContent = result.backupName
      ? `La de antes sigue intacta como «${result.backupName}», en Respaldos de timelines.`
      : "Tu timeline original no se tocó.";
  } else if (rotulos && result.titlesTrackName) {
    copia.hidden = false;
    $("#copy-title").textContent = "En una pista de vídeo nueva";
    $("#copy-body").textContent = `«${result.titlesTrackName}»`;
    $("#copy-note").textContent = "Tu montaje no se copió ni se movió.";
  } else {
    copia.hidden = true;
  }

  const traducciones = Array.isArray(result.translations) ? result.translations : [];
  $("#translations-card").hidden = traducciones.length === 0;
  const lista = $("#translations-list");
  lista.innerHTML = "";
  for (const traducida of traducciones) {
    const bien = Boolean(traducida?.srtPath) && !traducida?.failure;
    const fila = document.createElement("li");
    fila.className = bien ? "bien" : "mal";
    const marca = document.createElement("span");
    marca.className = "marca";
    marca.textContent = bien ? "✓" : "✕";
    const nombre = document.createElement("span");
    nombre.textContent = nombreDeIdioma(String(traducida?.targetLanguage || "?"));
    const estado = document.createElement("small");
    estado.textContent = bien ? "SRT listo" : "no salió";
    fila.append(marca, nombre, estado);
    lista.appendChild(fila);
  }

  const avisos = Number(result.warningCount);
  $("#qc-card").hidden = !Number.isInteger(avisos);
  if (Number.isInteger(avisos)) {
    $("#qc-card").classList.toggle("con-avisos", avisos > 0);
    $("#qc-title").textContent = avisos === 0 ? "Sin puntos para revisar" : `${avisos} ${avisos === 1 ? "punto" : "puntos"} para revisar`;
    $("#qc-body").textContent = avisos === 0 ? "El control de calidad no encontró nada." : "Avisos de legibilidad del SRT.";
  }

  const ruta = typeof result.srtPath === "string" ? result.srtPath : "";
  $("#file-card").hidden = ruta.length === 0;
  if (ruta) {
    const partes = ruta.split(/[\\/]/u).filter(Boolean);
    $("#file-name").textContent = partes.at(-1) || ruta;
    // Sólo las dos últimas carpetas: la ruta entera lleva el nombre del usuario (invariante 8).
    $("#file-folder").textContent = partes.slice(-3, -1).join(" › ");
  }
}

/**
 * Qué autoriza la casilla por sí sola, sin preguntar.
 *
 * Sólo desde float16: con «Que quepa» ya se empieza en la reducida y no hay nada que bajar. Estaba
 * escrito en la llamada y se perdió al meter la pregunta; una prueba lo cazó. Vive aquí para que la
 * regla sea una sola y no dos copias que se separan.
 */
function casillaAutorizaBajar(precision) {
  return precision === "float16" && $("#precision-fallback").checked;
}

/**
 * Pregunta antes de bajar la precisión, en vez de contarlo cuando el SRT ya está entregado.
 *
 * Bajar de float16 a cuatro bits **cambia el resultado que el montajista va a entregar**, y hasta
 * ahora ocurría en silencio: la casilla autorizaba el cambio de una vez para siempre y el panel lo
 * mencionaba al final, cuando ya no hay decisión que tomar. Enterarse entonces no es información.
 *
 * Se pregunta sólo cuando de verdad va a pasar algo: el puente responde con el mismo cálculo que usa
 * la aplicación, y `offered` sólo trae una precisión más baja cuando la pedida no cabe y la otra sí.
 * Si cabe, no se molesta a nadie.
 *
 * Devuelve la precisión con la que arrancar, o `null` si el usuario cancela.
 */
async function decidirPrecision(precision, provider) {
  // Azure no usa el motor local: no hay memoria que consultar ni nada que preguntar.
  if (provider !== "local") return { precision, fallback: false };
  // Sin la ruta de preflight --una aplicación anterior-- no se puede preguntar, pero la casilla del
  // usuario sigue valiendo. Aquí estuvo a punto de colarse lo contrario: el retorno temprano fijaba
  // `fallback: false` y se comía la autorización que él acababa de dar. Lo cazó una prueba.
  if (!window.sincroResolve?.preflight) return { precision, fallback: casillaAutorizaBajar(precision) };
  let informe = null;
  try {
    informe = await window.sincroResolve.preflight(precision);
  } catch (error) {
    // No poder mirar la memoria no puede impedir transcribir: se sigue como antes y se dice.
    setMessage(`No se pudo comprobar la memoria antes de empezar (${readableError(error)}). Se intenta igual.`);
    return { precision, fallback: casillaAutorizaBajar(precision) };
  }
  if (!informe?.offered) return { precision, fallback: casillaAutorizaBajar(precision) };

  const faltan = Number(informe.requested?.missingMiB) || 0;
  const libres = informe.freeMiB === null ? "una cantidad que no se pudo leer" : `${informe.freeMiB} MiB`;
  const eleccion = await preguntar(
    `No hay memoria suficiente en ${informe.deviceName} para transcribir con ${informe.requested.precision}: `
    + `quedan ${libres} libres y faltan unos ${faltan} MiB. Se puede continuar con ${informe.offered.precision}, `
    + "que ocupa menos y transcribe igual de rápido o más, pero con algo menos de fidelidad. "
    + "¿Qué prefieres?",
    [
      { valor: "bajar", texto: `Continuar con ${informe.offered.precision}`, principal: true },
      { valor: "insistir", texto: `Intentarlo con ${informe.requested.precision}` },
      { valor: "cancelar", texto: "Cancelar" }
    ]
  );
  if (eleccion === "cancelar") return null;
  if (eleccion === "insistir") return { precision, fallback: false };
  return { precision: informe.offered.precision, fallback: true };
}

/**
 * Una pregunta con botones dentro del propio panel.
 *
 * No se usa `confirm()`: sólo admite dos respuestas y aquí hacen falta tres, y además un diálogo
 * nativo dentro de un plugin de Resolve se abre detrás de la ventana equivocada más veces de las que
 * conviene. Esto es HTML del panel, que ya está delante del usuario.
 */
function preguntar(texto, opciones) {
  return new Promise((resolver) => {
    const caja = $("#ask");
    $("#ask-text").textContent = texto;
    const botones = $("#ask-buttons");
    botones.innerHTML = "";
    for (const opcion of opciones) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.textContent = opcion.texto;
      if (opcion.principal) boton.className = "primary";
      boton.addEventListener("click", () => {
        caja.hidden = true;
        resolver(opcion.valor);
      });
      botones.appendChild(boton);
    }
    caja.hidden = false;
  });
}

/**
 * Lo que el usuario eligió componer, leído del panel y validado aquí mismo.
 *
 * Se valida en el panel **además** de en el puente, y no es duplicar por duplicar: el puente
 * rechazaría un número imposible con un error técnico al final del render, y aquí se puede decir
 * antes de gastar nada. El puente sigue validando porque un cliente puede mandar lo que quiera.
 *
 * Un campo vacío o fuera de rango **no se corrige en silencio**: se deja fuera de la petición, y
 * entonces el motor usa el valor de fábrica. Corregirlo por dentro daría subtítulos que el usuario
 * no pidió sin decírselo.
 */
/**
 * Qué le va a pasar a su timeline con cada modo, dicho **después de elegir** y antes de transcribir.
 *
 * El de subtítulos tiene una consecuencia que nadie espera —su timeline se sustituye por una copia—
 * y que hasta ahora sólo se contaba al terminar, cuando ya había pasado. Un aviso escrito de antemano
 * en la documentación no lo lee nadie; éste vive pegado al desplegable que lo decide.
 */
const AVISOS_DE_COLOCACION = {
  subtitles: "Los cues nativos no se pueden colocar en un fotograma elegido: la API de Resolve no lo "
    + "permite. Así que al terminar tu timeline se sustituye por una copia idéntica con los subtítulos "
    + "ya puestos, y la de antes se guarda intacta en la carpeta «Respaldos de timelines».",
  /**
   * **El aviso decía lo contrario de lo que el modo hace.** Corregido el 20 de agosto de 2026.
   *
   * Prometía «esta pasada colocará subtítulos», que era verdad antes de que el modo dejara de tocar
   * la timeline. Desde entonces transcribe y no coloca nada, así que el usuario leía la promesa, no
   * veía nada aparecer y lo describió como que **no transcribe** —cuando sí transcribe—. Un aviso que
   * promete de más convierte un modo en pruebas en un fallo aparente.
   */
  titles: "Cada subtítulo cae en su fotograma exacto, en una pista de vídeo NUEVA llamada «Sincro · "
    + "Rótulos». Tu timeline no se copia y no se mueve nada tuyo. EN PRUEBAS: el primer rótulo se "
    + "coloca y se comprueba dónde cayó; si no cae donde toca, se retira solo y no se coloca ninguno "
    + "más. Repetir la transcripción retira la tanda anterior antes de poner la nueva."
};

function modoDeColocacion() {
  return $("#placement-mode")?.value === "titles" ? "titles" : "subtitles";
}

/**
 * **Los deslizadores y la rueda del ratón sobre las opciones de subtítulos.**
 *
 * Pedido por el usuario el 20 de agosto de 2026: *«que se pueda con ruedita del mouse mover los
 * valores de los subtítulos y meter un slider en el espacio vacío»*. Y el hueco estaba ahí: la
 * fila era etiqueta a la izquierda, casilla a la derecha, y medio panel de aire en medio.
 *
 * Tres decisiones que no son obvias:
 *
 * 1. **La rueda actúa al pasar por encima, sin hacer clic antes.** Es lo que hace el propio
 *    Resolve en sus inspectores, así que es lo que la mano espera. A cambio hay que llamar a
 *    `preventDefault`, y por eso sólo escuchan los dos controles —que son pequeños— y no la fila
 *    entera: sobre la etiqueta y sobre el aire, la rueda sigue desplazando el panel.
 * 2. **`passive: false` es obligatorio.** Sin él el navegador ignora el `preventDefault`, y el
 *    panel se desplazaría A LA VEZ que cambia el número, que es lo peor de los dos mundos.
 * 3. **Con Mayúsculas salta de diez en diez.** Ir de 42 a 20 caracteres de uno en uno son
 *    veintidós vueltas de rueda.
 */
function conectarOpcionesDeSubtitulos() {
  for (const deslizador of document.querySelectorAll(".deslizador")) {
    const casilla = $(`#${deslizador.dataset.para}`);
    if (!casilla) continue;

    // El deslizador nace donde ya esté la casilla, no en el valor que traiga el HTML.
    deslizador.value = casilla.value;

    /** Deja el valor dentro de los topes de la casilla, que es la que manda de verdad. */
    const acotar = (numero) => Math.min(Math.max(numero, Number(casilla.min)), Number(casilla.max));

    const ponerValor = (numero, quienManda) => {
      const acotado = acotar(numero);
      if (quienManda !== "casilla") casilla.value = String(acotado);
      /**
       * El deslizador tiene sus propios topes y pueden ser más estrechos: el de la separación
       * llega a 500 y la casilla acepta 5000. Escribir 2000 a mano deja el deslizador al final
       * en vez de mentir con una posición intermedia.
       */
      deslizador.value = String(Math.min(Math.max(acotado, Number(deslizador.min)), Number(deslizador.max)));
    };

    deslizador.addEventListener("input", () => ponerValor(Number(deslizador.value), "deslizador"));
    casilla.addEventListener("input", () => {
      // Mientras teclea puede haber un valor a medias —o vacío—: eso no se acota ni se corrige.
      const escrito = Number(casilla.value);
      if (casilla.value !== "" && Number.isFinite(escrito)) ponerValor(escrito, "casilla");
    });
    casilla.addEventListener("change", () => {
      const escrito = Number(casilla.value);
      ponerValor(Number.isFinite(escrito) ? escrito : Number(deslizador.value), "deslizador");
    });

    const conLaRueda = (evento) => {
      evento.preventDefault();
      const paso = Number(casilla.step) || 1;
      const salto = evento.shiftKey ? paso * 10 : paso;
      // Rueda hacia arriba es `deltaY` negativo, y hacia arriba tiene que subir el número.
      ponerValor(Number(casilla.value) + (evento.deltaY < 0 ? salto : -salto), "deslizador");
    };
    deslizador.addEventListener("wheel", conLaRueda, { passive: false });
    casilla.addEventListener("wheel", conLaRueda, { passive: false });
  }
}

function sincronizarAvisoDeColocacion() {
  const aviso = $("#placement-mode-note");
  if (aviso) aviso.textContent = AVISOS_DE_COLOCACION[modoDeColocacion()];
}

function opcionesDeSubtitulos() {
  const leerEntero = (selector, minimo, maximo) => {
    const numero = Number.parseInt($(selector).value, 10);
    return Number.isInteger(numero) && numero >= minimo && numero <= maximo ? numero : null;
  };
  const opciones = {};
  const cpl = leerEntero("#chars-per-line", 1, 80);
  const lineas = leerEntero("#max-lines", 1, 4);
  const separacion = leerEntero("#min-gap", 0, 5_000);
  if (cpl !== null) opciones.charactersPerLine = cpl;
  if (lineas !== null) opciones.maxLines = lineas;
  if (separacion !== null) opciones.minGapMs = separacion;
  // El modo viaja siempre, aunque hoy sólo uno de los dos coloque distinto: así el registro dice qué
  // pidió el usuario, que es lo que hará falta el día que los rótulos funcionen.
  opciones.placementMode = modoDeColocacion();
  return opciones;
}

async function transcribe() {
  if (!context || selectedTracks.size === 0) {
    setMessage("Selecciona al menos una pista de voz.", "error");
    return;
  }
  trabajando = true;
  $("#transcribe").disabled = true;
  $("#open-output").hidden = true;
  $("#stop").disabled = true;
  setMessage("Resolve aislará las pistas y alineará el SRT con la posición actual del cabezal.");
  const provider = $("#provider").value;
  const precision = $("#precision").value;
  const decidida = await decidirPrecision(precision, provider);
  if (!decidida) {
    trabajando = false;
    setMessage("Transcripción cancelada. No se ha tocado nada del proyecto.");
    $("#transcribe").disabled = !context;
    return;
  }
  // La cinta arranca vacía: lo que enseñe a partir de aquí sale de avisos reales del motor.
  $("#progress-remaining").hidden = true;
  $("#instruments").hidden = true;
  pintarResumenDeConfiguracion();
  ponerEstado("corriendo");
  try {
    if (!window.sincroResolve) throw bridgeMissingError();
    const result = await window.sincroResolve.transcribe({
      timelineName: context.timelineName,
      trackIndexes: [...selectedTracks],
      locale: $("#locale").value,
      provider,
      // Bajar la precisión lo decide la casilla, no el desplegable. Antes se deducía de él —y al
      // revés: `value === "float16"` encendía la bajada justo cuando el usuario acababa de pedir
      // calidad máxima—, así que la opción que dice «no cambies nada» era la única que autorizaba
      // cambiarlo. Desde aquí no hay a quién preguntar a mitad del trabajo, y la alternativa a
      // bajar no es la calidad máxima sino que la transcripción no termine; por eso la casilla
      // viene marcada, como en la aplicación. Lo que salga se dice al terminar, en este panel.
      precision: decidida.precision,
      precisionFallback: decidida.fallback,
      ...opcionesDeSubtitulos(),
      // Traducir (contrato 5): sólo si se eligió algún idioma. Ausente es «no traducir».
      ...(traduccion.elegidos.length > 0 ? { translationTargets: [...traduccion.elegidos] } : {})
    });
    /**
     * Detenido desde el panel: no es un fallo ni un éxito, y no se colocó nada. Se vuelve al
     * estado de antes de pulsar, con la configuración intacta para repetir.
     */
    if (result?.cancelled) {
      $("#progress-card").hidden = true;
      ponerEstado("listo");
      setMessage("Detenido. No se colocó nada en la timeline; una pasada nueva empieza de cero.");
      return;
    }
    resultPath = result.srtPath;
    updateProgress({ fraction: 1, detail: result.imported ? "SRT en el Media Pool" : "SRT listo" });
    // Se dice el paso que queda, y se dice por qué queda: la API de Resolve no permite meter cues en
    // una pista de subtítulos, así que callarlo dejaría al usuario esperando algo que no va a pasar.
    // Y si Resolve no aceptó el formato Wave y hubo que usar otro contenedor, se dice aquí mismo. El
    // resultado es igual de bueno —dentro va la misma PCM— pero callarlo sería contar a medias lo
    // que el plugin acaba de hacer con el proyecto del usuario.
    const aviso = result.renderWarning ? ` ${result.renderWarning}` : "";
    // La precisión va en el mensaje final y no sólo en el progreso: el progreso se borra y el
    // mensaje se queda, que es lo que alguien mira antes de entregar el SRT.
    const precisionSalida = precisionSummary(result, precision, provider);
    // `placed` no es lo que devolvió Resolve: es que los cues estén en la pista **y** en el fotograma
    // que se pidió, leído con `GetStart()`. Un aviso de colocación se marca como aviso y no como
    // éxito: el usuario tiene que mirar la timeline antes de entregar nada.
    const problema = Boolean(result.placementIssue) || result.marksRestored === false;
    /**
     * **Se dice que terminó.** Es la mitad que faltaba.
     *
     * El panel dejaba el resumen de la colocación y volvía a habilitar el botón con el mismo rótulo,
     * así que la pantalla final era indistinguible de la inicial: parecía que faltaba algo por
     * hacer. Un trabajo que acaba tiene que decir que acabó, aunque lo que siga sea un aviso.
     */
    const titular = problema
      ? `Transcripción terminada con avisos · ${result.cueCount} subtítulos.`
      : `Transcripción completada · ${result.cueCount} subtítulos.`;
    setMessage(`${titular} ${placementSummary(result)}${aviso}${precisionSalida}`, problema ? "error" : "success");
    pintarResultado(result, problema);
    ponerEstado("terminado");
    $("#open-output").hidden = false;
    // Y el botón deja de pedir lo que ya se hizo: si se vuelve a pulsar, es una repetición.
    yaTranscribio = true;
  } catch (error) {
    /**
     * **La barra se va cuando el trabajo muere.**
     *
     * Se quedaba clavada en el porcentaje donde hubiera fallado —51 %, por ejemplo— y eso se lee
     * como «sigue trabajando», no como «se murió». El usuario lo describió literalmente así:
     * «se congela ahí». Un progreso parado es la peor de las tres opciones: peor que llegar al
     * 100 % y peor que desaparecer, porque invita a esperar algo que ya no va a pasar.
     */
    $("#progress-card").hidden = true;
    ponerEstado("listo");
    setMessage(readableError(error), "error");
  } finally {
    // El botón vuelve a la vida aquí y **sólo** aquí: es el único punto en el que el trabajo ha
    // terminado de verdad, colocación incluida.
    trabajando = false;
    $("#stop").disabled = true;
    // Se reactiva sólo si sigue habiendo con qué: reactivarlo siempre volvía a ofrecer transcribir
    // después de un fallo que dejó el panel sin timeline.
    $("#transcribe").disabled = !context;
    if (context) $("#transcribe").textContent = etiquetaDelBoton(context);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  // Arranca desactivado y lo enciende `loadContext` cuando el puente contesta de verdad. Al revés
  // —encendido y desactivar si falla— deja una ventana en la que el botón se puede pulsar antes de
  // que se sepa si hay con qué.
  $("#transcribe").disabled = true;
  $("#refresh").addEventListener("click", loadContext);
  $("#transcribe").addEventListener("click", transcribe);
  $("#precision").addEventListener("change", syncPrecisionFallback);
  syncPrecisionFallback();
  conectarOpcionesDeSubtitulos();
  $("#placement-mode").addEventListener("change", sincronizarAvisoDeColocacion);
  $("#placement-mode").addEventListener("change", pintarGarantias);
  sincronizarAvisoDeColocacion();
  $("#open-output").addEventListener("click", () => window.sincroResolve?.openOutput(resultPath));
  $("#stop").addEventListener("click", () => { void detener(); });
  // Otra pasada: de vuelta a la configuración, con todo lo que había elegido.
  $("#again").addEventListener("click", () => {
    ponerEstado("listo");
    if (context) setMessage(`${rangeLabel(context)}, con las pistas marcadas.`);
  });
  $("#translate-add").addEventListener("change", anadirIdioma);
  $("#locale").addEventListener("change", pintarTraduccion);
  $("#provider").addEventListener("change", () => pintarPrivacidad());
  for (const id of ["#chars-per-line", "#max-lines", "#min-gap"]) {
    $(id).addEventListener("input", pintarNorma);
    $(id).addEventListener("change", pintarNorma);
  }
  pintarNorma();
  ponerEstado("listo");
  pintarGarantias();
  window.sincroResolve?.onProgress(updateProgress);
  void loadContext();
  /**
   * Cualquier cosa que cambie el alto del panel pide el tamaño nuevo: un `ResizeObserver` sobre el
   * cuerpo lo cubre todo —mensajes, tarjetas que aparecen, la pregunta de la precisión— sin tener
   * que acordarse de llamarlo en cada sitio, que es como se olvida uno.
   */
  if (typeof ResizeObserver === "function") {
    // Se observa el contenido y no el `body`: el body lo estira la ventana, así que encogerlo no
    // dispararía nada y el panel se quedaría grande — el defecto que se acaba de arreglar.
    const observado = document.querySelector("main") ?? document.body;
    new ResizeObserver(() => { ajustarVentanaAlContenido(); }).observe(observado);
  }
  ajustarVentanaAlContenido();
  /**
   * El contexto se vuelve a leer cada vez que el panel recupera el foco.
   *
   * Se leía una sola vez, al abrir. Pero las marcas In/Out se ponen **en Resolve**, o sea después de
   * dejar este panel, así que la primera lectura envejece justo cuando el usuario hace lo que tiene
   * que hacer. Desde su lado, un panel que dice «desde el cabezal» cuando acaba de marcar un tramo
   * es indistinguible de un plugin que ignora sus marcas.
   */
  window.addEventListener("focus", () => { void loadContext(); });
});

// Cualquier fallo del panel acaba en el mensaje, en vez de en una consola que nadie mira. Sin esto,
// un error de carga del propio renderer dejaba el panel congelado en «Conectando…» para siempre.
window.addEventListener("error", (event) => {
  setMessage(`Fallo en el panel: ${event.message}`, "error");
});
window.addEventListener("unhandledrejection", (event) => {
  setMessage(`Fallo en el panel: ${readableError(event.reason)}`, "error");
});
