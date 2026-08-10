"""Pure VAD interval grouping kept dependency-free for fast tests."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Interval:
    start_ms: int
    end_ms: int

    def __post_init__(self) -> None:
        if self.start_ms < 0 or self.end_ms <= self.start_ms:
            raise ValueError("Invalid interval")


VAD_PROFILES: dict[str, dict[str, int | float]] = {
    "conservative": {
        "threshold": 0.42,
        "min_speech_duration_ms": 220,
        "min_silence_duration_ms": 450,
        "speech_pad_ms": 300,
    },
    "balanced": {
        "threshold": 0.50,
        "min_speech_duration_ms": 250,
        "min_silence_duration_ms": 500,
        "speech_pad_ms": 220,
    },
    "strict": {
        "threshold": 0.62,
        "min_speech_duration_ms": 300,
        "min_silence_duration_ms": 650,
        "speech_pad_ms": 160,
    },
}


# Suelo de la escalera de reducción. Por debajo de veinte segundos el fragmento deja de tener
# contexto suficiente para que el modelo puntúe y separe frases con sentido, así que seguir
# achicando cambia un fallo por una transcripción peor. Es un parámetro del motor, no una verdad
# universal: quien llame puede moverlo.
DEFAULT_MINIMUM_CHUNK_TARGET_MS = 20_000

# Límite duro de reintentos ante OOM de GPU. Existe para que la política no pueda convertirse en
# un bucle: aunque la escalera pudiera seguir bajando, el número de intentos está acotado aquí.
DEFAULT_MAX_OOM_RETRIES = 2

# Mínimo preferido histórico del agrupador. El primer intento lo conserva a propósito: mover esta
# cifra desplazaría las fronteras de los fragmentos que los trabajos ya tienen en disco y sus
# checkpoints dejarían de coincidir, así que actualizar la aplicación retranscribiría de cero
# trabajos a medias (invariante 10).
DEFAULT_MINIMUM_PREFERRED_MS = 60_000

# Una reducción tiene que ser lo bastante grande para pagar lo que cuesta: recargar el modelo y
# repetir el bloque entero. Bajar de 22 s a 20 s —un 9 %— no cambia la memoria de forma apreciable
# y sí cuesta un intento completo, así que la escalera se detiene antes de ofrecer ese peldaño.
SIGNIFICANT_REDUCTION_RATIO = 0.75


def preferred_minimum_ms(target_ms: int) -> int:
    """
    Mínimo preferido que acompaña al objetivo en vez de ser una constante.

    Con el objetivo de fábrica —90 s— esto da los 60 s de siempre. Cuando el objetivo baja, el
    mínimo tiene que bajar con él: dejarlo fijo haría que el agrupador siguiera estirando los
    fragmentos hasta el máximo y la reducción no serviría de nada. Además, un mínimo mayor que el
    objetivo es una combinación inválida y reventaría el agrupador.
    """
    return max(1, target_ms * 2 // 3)


def reduced_chunk_plan(
    target_ms: int,
    maximum_ms: int,
    minimum_target_ms: int = DEFAULT_MINIMUM_CHUNK_TARGET_MS,
) -> tuple[int, int] | None:
    """
    Siguiente plan de fragmentación tras un OOM de GPU, o `None` si ya no queda margen.

    Se parte a la mitad porque la memoria de la transcripción crece con la longitud del fragmento:
    recortes pequeños obligarían a muchos reintentos, y cada reintento cuesta una recarga completa
    del modelo. Los tamaños se redondean a segundos enteros para que el mensaje de error diga
    exactamente lo que se probó.
    """
    if target_ms <= minimum_target_ms:
        return None
    next_target = max(minimum_target_ms, (target_ms // 2 // 1_000) * 1_000)
    next_maximum = max(next_target, (maximum_ms // 2 // 1_000) * 1_000)
    # No basta con que el objetivo baje: tiene que bajar lo suficiente para justificar otra
    # recarga del modelo y otra pasada del bloque. Un peldaño simbólico gasta un intento del
    # presupuesto sin cambiar la memoria que hizo falta.
    if next_target > int(target_ms * SIGNIFICANT_REDUCTION_RATIO):
        return None
    return next_target, next_maximum


def chunk_plan_ladder(
    target_ms: int,
    maximum_ms: int,
    retries: int = DEFAULT_MAX_OOM_RETRIES,
    minimum_target_ms: int = DEFAULT_MINIMUM_CHUNK_TARGET_MS,
) -> list[tuple[int, int]]:
    """
    Plan inicial más las reducciones permitidas, en orden.

    La lista es finita por construcción y esa es su razón de ser: el worker recorre esta secuencia
    y nada más, de modo que no existe un camino por el que la política reintente indefinidamente.
    """
    plans = [(target_ms, maximum_ms)]
    for _ in range(max(0, retries)):
        following = reduced_chunk_plan(plans[-1][0], plans[-1][1], minimum_target_ms)
        if following is None:
            break
        plans.append(following)
    return plans


def attempt_suffix(attempt: int) -> str:
    """
    Sufijo de los artefactos de cada intento.

    El intento inicial no lleva sufijo a propósito: renombrarlo dejaría huérfano el progreso
    reanudable de los trabajos que ya están en disco. Cada reducción escribe sus propios
    fragmentos y checkpoints, así que lo ya confirmado con el tamaño anterior sobrevive intacto.
    """
    return "" if attempt <= 0 else f"-r{attempt}"


def describe_chunk_sizes(sizes_seconds: list[int]) -> str:
    """
    Enumera en español los tamaños probados, para que el fallo diga qué se intentó.

    Recibe segundos ya medidos sobre los fragmentos reales, no objetivos de la escalera: el
    objetivo es sólo la petición al agrupador —que estira hasta el máximo cuando el habla es
    continua— y nombrarlo daría al usuario un número que la tarjeta nunca vio.
    """
    labels = [f"{value} s" for value in sizes_seconds]
    if not labels:
        return "ninguno"
    if len(labels) == 1:
        return labels[0]
    return f"{', '.join(labels[:-1])} y {labels[-1]}"


def split_long_interval(interval: Interval, maximum_ms: int) -> list[Interval]:
    pieces: list[Interval] = []
    start = interval.start_ms
    while interval.end_ms - start > maximum_ms:
        pieces.append(Interval(start, start + maximum_ms))
        start += maximum_ms
    if interval.end_ms > start:
        pieces.append(Interval(start, interval.end_ms))
    return pieces


def group_speech_intervals(
    intervals: list[Interval],
    target_ms: int = 90_000,
    maximum_ms: int = 120_000,
    minimum_preferred_ms: int = DEFAULT_MINIMUM_PREFERRED_MS,
) -> list[Interval]:
    """Group chronological speech while respecting a hard wall-clock maximum."""
    if not (0 < minimum_preferred_ms <= target_ms <= maximum_ms <= 300_000):
        raise ValueError("Chunk limits must satisfy 0 < minimum <= target <= maximum <= 5 minutes")
    ordered: list[Interval] = []
    for interval in sorted(intervals, key=lambda item: (item.start_ms, item.end_ms)):
        ordered.extend(split_long_interval(interval, maximum_ms))
    if not ordered:
        return []

    groups: list[Interval] = []
    current_start = ordered[0].start_ms
    current_end = ordered[0].end_ms
    for interval in ordered[1:]:
        candidate_end = max(current_end, interval.end_ms)
        candidate_duration = candidate_end - current_start
        current_duration = current_end - current_start
        should_extend = candidate_duration <= target_ms or (
            current_duration < minimum_preferred_ms and candidate_duration <= maximum_ms
        )
        if should_extend:
            current_end = candidate_end
        else:
            groups.append(Interval(current_start, current_end))
            current_start, current_end = interval.start_ms, interval.end_ms
    groups.append(Interval(current_start, current_end))
    return groups

