import type { ReactElement, ReactNode } from "react";
import type { DesktopJobProgress } from "../../desktop/src/contracts.js";
import { fillHomeText, type HomeUiCopy } from "./home-i18n.js";
import type { UiLanguage } from "./i18n.js";
import { numberLocale } from "./i18n.js";
import { Icon } from "./icons.js";
import { counted } from "./plural.js";
import { formatDuration } from "./presentation.js";

/**
 * «Ahora mismo»: la tarjeta del trabajo en marcha en el Inicio del rediseño (D-101).
 *
 * Es la misma para un trabajo suelto y para el de la cola, y vive fuera de `App.tsx` por la razón de
 * siempre: `renderToStaticMarkup` no ejecuta efectos, y montada dentro de la ventana no habría forma
 * de pintarla con un avance concreto en las pruebas.
 *
 * ## Lo que enseña y de dónde sale cada cosa
 *
 * Todo sale de `DesktopJobProgress` y **nada se rellena cuando falta** (D-100, D-042):
 *
 * - el bloque, sólo si el aviso trae `block`, que la ruta local manda y Azure no;
 * - lo que queda, sólo si trae `estimate`, que no llega hasta tener veinte segundos y un 1 % medidos;
 * - «N bloques guardados · puedes cerrar el programa», sólo con algún bloque con su checkpoint
 *   escrito. Es la frase que convierte «puedes cerrar» en algo verificable: sin bloques guardados
 *   no se dice, porque cerrar en ese momento sí perdería lo hecho.
 */
export interface RunningCardProps {
  title: string;
  /** Duración, pista, entregables e idiomas: lo que se pidió. */
  meta: string;
  progress: DesktopJobProgress;
  /** La etapa en el idioma de la interfaz (`stageLabel`). */
  stageText: string;
  language: UiLanguage;
  copy: HomeUiCopy;
  /** «Pausar» en la cola, «Cancelar» en un trabajo suelto: no hacen lo mismo y no se llaman igual. */
  stopLabel: string;
  elapsedLabel: string;
  onStop(): void;
  onViewLog(): void;
  /** La lista de idiomas de la traducción, cuando corre. */
  children?: ReactNode;
}

export function RunningCard(props: RunningCardProps): ReactElement {
  const { progress, copy, language } = props;
  const percent = Math.round(progress.fraction * 100);
  const block = progress.block;
  const saved = block?.saved ?? 0;
  return <section className="running-card" aria-label={copy.nowRunning}>
    <div className="running-status">
      <span className="running-dot" aria-hidden="true"/>
      <span className="running-stage">
        {props.stageText}
        {block ? ` · ${fillHomeText(copy.blockOf, { index: String(block.index + 1), count: String(block.count) })}` : ""}
      </span>
      {progress.estimate && <span className="running-remaining" title={copy.estimateHint}>
        {fillHomeText(copy.remaining, { time: formatDuration(progress.estimate.remainingMs) })}
      </span>}
    </div>
    <div className="running-title">
      <h2>{props.title}</h2>
      <strong className="running-percent">{percent.toLocaleString(numberLocale(language))} %</strong>
    </div>
    <p className="running-meta">{props.meta}</p>
    <div className="running-track" aria-hidden="true"><i style={{ width: `${progress.fraction * 100}%` }}/></div>
    {/* El detalle técnico se anuncia; la cifra grande, no: repetida en cada aviso dejaría a un lector
        de pantalla diciendo porcentajes sin parar. */}
    <p className="running-detail" aria-live="polite">{progress.detail}</p>
    {props.children}
    <div className="running-foot">
      <button className="secondary-button" type="button" onClick={props.onStop}>{props.stopLabel}</button>
      <button className="secondary-button" type="button" onClick={props.onViewLog}>{copy.viewLog}</button>
      <span className="running-elapsed"><Icon name="clock"/> {formatDuration(progress.elapsedMs)} {props.elapsedLabel}</span>
      {saved > 0 && <span className="running-saved"><Icon name="lock"/> {saved} {counted(language, saved, copy.savedBlocks)} · {copy.canClose}</span>}
    </div>
  </section>;
}

/** Velocidad y memoria del trabajo en marcha, para la barra de arriba. Vacío cuando no se saben. */
export function runningMetrics(progress: DesktopJobProgress | null, language: UiLanguage, copy: HomeUiCopy): string[] {
  if (!progress) return [];
  const metrics: string[] = [];
  if (progress.estimate) {
    const speed = progress.estimate.speedFactor.toLocaleString(numberLocale(language), { maximumFractionDigits: 1 });
    metrics.push(fillHomeText(copy.speed, { speed }));
  }
  if (progress.memory) {
    // Con la capacidad medida se dice junto a lo ocupado: «4.874 MiB» solo no dice si sobra o falta.
    const numero = (mib: number): string => Math.round(mib).toLocaleString(numberLocale(language));
    const total = progress.memory.totalMiB;
    metrics.push(total !== null && Number.isFinite(total) && total > 0
      ? `${copy.cardMemory} ${numero(progress.memory.usedMiB)} / ${numero(total)} MiB`
      : `${copy.cardMemory} ${numero(progress.memory.usedMiB)} MiB`);
  }
  if (progress.estimate) {
    metrics.push(fillHomeText(copy.remaining, { time: formatDuration(progress.estimate.remainingMs) }));
  }
  return metrics;
}
