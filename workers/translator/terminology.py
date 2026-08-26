"""Términos protegidos: lo que el glosario del proyecto significa al traducir.

## Qué problema resuelve

El glosario de P1-04 decide cómo se escribe un término en la transcripción. Al traducir, ese mismo
término no se quiere «traducido»: «Sincro Studio» no es «Estudio Sincronizado», y «DaVinci Resolve»
no es «DaVinci Resuelve». Un traductor automático no distingue un nombre propio de una palabra
común, así que hay que decírselo.

## Por qué se marca en vez de pedirlo

La forma evidente sería pedirlo en el prompt —«no traduzcas estos términos»—, y sólo funcionaría con
el motor LLM: M2M100 no lee instrucciones, sólo traduce. Y con el LLM sería una petición, no una
garantía. Marcar funciona igual en los dos motores: el término se sustituye por una marca antes de
traducir y se devuelve a su sitio después. El modelo no puede traducir lo que no ve.

## La regla que hace que esto sea seguro

**Una marca visible en un subtítulo es peor que un término sin proteger.** Así que la restauración se
comprueba: si alguna marca no volvió, ese cue se traduce otra vez **sin marcas**, y el resultado es
el que habría salido sin esta función. El peor caso de proteger términos es no haberlos protegido,
nunca un `Z0Z` en pantalla.

El reintento vive aquí, dentro del worker, por una razón concreta: el modelo ya está en memoria.
Hacerlo desde TypeScript significaría un segundo proceso y una segunda carga del modelo —decenas de
segundos— para rehacer un puñado de cues.

## La marca lleva número de aparición, no de término

Si un cue nombra dos veces el mismo término, cada aparición lleva su propio número. Con una marca
compartida, perder una de las dos sería indetectable: al buscarla seguiría estando la otra.
"""

from __future__ import annotations

import re

#: Cómo se escribe una marca. El número es la aparición dentro del cue, no el término.
#:
#: **Elegida midiendo, no por gusto** (D-087). Se probaron ocho formas contra M2M100 traduciendo
#: español a inglés, francés y japonés. Los resultados no se parecen entre sí:
#:
#: - ``Z0Z`` sobrevive el 100 % en los tres idiomas.
#: - ``<x0>`` el 86 % en inglés y francés, pero el 57 % en japonés.
#: - ``#0#`` entre el 43 % y el 57 %.
#: - ``__0__`` el 57 %, el 71 % y **el 0 %** en japonés.
#: - ``[[0]]`` el 21 %: el modelo se come un corchete de cada lado.
#: - ``⟦0⟧`` el 0 %: el tokenizador no tiene esos caracteres y desaparecen.
#:
#: Gana la que no parece puntuación de ningún idioma. Los corchetes y las almohadillas se
#: reescriben o se pierden al cambiar de sistema de escritura; tres letras latinas pegadas a un
#: número, no.
#:
#: El riesgo que queda es que un cue diga literalmente «Z0Z». Se acepta: para que hiciera daño
#: tendría que coincidir con una marca inyectada en ese mismo cue, y el daño sería escribir un
#: término del glosario en su lugar.
MARK_PATTERN = "Z{}Z"

#: Tope de términos que se mandan a proteger. El glosario ya está topado en 500 entradas; esto evita
#: que una lista enorme convierta cada cue en un campo de marcas.
MAXIMUM_PROTECTED_TERMS = 500


def normalise_terms(terms: list[str]) -> list[str]:
    """Limpia la lista de términos: sin vacíos, sin repetidos y **los más largos primero**.

    El orden importa. Con «Studio» y «Sincro Studio» en la lista, si gana el corto la marca parte el
    nombre por la mitad y deja «Sincro Z0Z», que al restaurar vuelve a ser el nombre pero ya pasó
    por el traductor partido en dos. El largo primero es la misma regla que usa el glosario al
    aplicarse sobre las palabras.
    """
    limpios: list[str] = []
    vistos: set[str] = set()
    for term in terms:
        if not isinstance(term, str):
            continue
        valor = term.strip()
        if not valor:
            continue
        clave = valor.casefold()
        if clave in vistos:
            continue
        vistos.add(clave)
        limpios.append(valor)
        if len(limpios) >= MAXIMUM_PROTECTED_TERMS:
            break
    limpios.sort(key=len, reverse=True)
    return limpios


def _boundary_pattern(term: str) -> re.Pattern[str]:
    """El término, como palabra suelta.

    `\\b` no sirve: depende de qué considere Python un carácter de palabra y falla en los bordes de
    un término que empieza o acaba en signo. Se comprueba a mano que el carácter pegado no sea
    alfanumérico, con `lookaround`, que funciona igual con acentos y con kanji.
    """
    return re.compile(
        r"(?<![^\W_])" + re.escape(term) + r"(?![^\W_])",
        re.IGNORECASE | re.UNICODE,
    )


def mask_terms(text: str, terms: list[str]) -> tuple[str, dict[str, str]]:
    """Sustituye cada aparición por su marca.

    Devuelve el texto marcado y qué marca corresponde a qué término, **con la grafía del glosario**,
    no con la que traía el texto: si el usuario escribió «Cohere» y el cue decía «cohere», al volver
    se escribe como el usuario quiso.
    """
    if not terms:
        return text, {}
    marcas: dict[str, str] = {}
    resultado = text
    for term in terms:
        patron = _boundary_pattern(term)
        while True:
            encontrado = patron.search(resultado)
            if encontrado is None:
                break
            marca = MARK_PATTERN.format(len(marcas))
            marcas[marca] = term
            resultado = resultado[: encontrado.start()] + marca + resultado[encontrado.end() :]
    return resultado, marcas


def _tolerant_pattern(mark: str) -> re.Pattern[str]:
    """La marca admitiendo espacios metidos por el modelo entre sus caracteres.

    Un traductor puede escribir `Z 0 Z` o `Z0 Z`. Eso sigue siendo la marca: lo que no se
    perdona es que falte. Buscarla literal descartaría restauraciones perfectamente válidas y
    dispararía reintentos que no hacen falta.
    """
    # Insensible a la caja porque la medición lo era: ese 100 % de `Z0Z` incluye las veces que el
    # modelo devolvió `z0z`. Buscarla con la caja exacta convertiría esas en reintentos inútiles.
    return re.compile(
        r"\s*".join(re.escape(caracter) for caracter in mark),
        re.IGNORECASE,
    )


def restore_terms(text: str, marks: dict[str, str]) -> tuple[str, list[str]]:
    """Devuelve cada marca a su término. Segundo valor: las marcas que no volvieron.

    Una marca repetida por el modelo se restaura en todas sus apariciones. Duplicar un término es un
    defecto de la traducción, no de la restauración, y quitarlo aquí significaría decidir cuál de las
    dos apariciones era la buena.
    """
    resultado = text
    perdidas: list[str] = []
    for marca, term in marks.items():
        patron = _tolerant_pattern(marca)
        if patron.search(resultado) is None:
            perdidas.append(marca)
            continue
        resultado = patron.sub(lambda _match, valor=term: valor, resultado)
    return resultado, perdidas


def digest_identity(terms: list[str]) -> str:
    """La parte de la identidad del checkpoint que aportan los términos protegidos.

    Sin esto, cambiar el glosario y volver a lanzar reutilizaría el checkpoint anterior —traducido
    sin proteger— y el usuario vería que su cambio no hizo nada. El checkpoint se identifica por lo
    que produce, y los términos cambian lo que produce.
    """
    return "|".join(terms)
