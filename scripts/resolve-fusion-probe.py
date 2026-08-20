"""Sonda de Fusion desde el contexto de SCRIPT de Resolve.

QUÉ DECIDE
----------
Si la vía de los rótulos Text+ es construible. Desde el plugin (Workflow Integration, JavaScript) ya
está medido que **no**: `GetFusionCompByIndex(1)` devuelve la composición, pero la herramienta que
sale de ella no expone `SetInput`, así que el texto de cada cue no se puede escribir y los rótulos
saldrían vacíos.

Un script de Resolve corre en OTRO contexto: recibe las variables `resolve`, `project` y —esto es lo
que importa— `fusion`, que es la aplicación Fusion entera. AutoSubs escribe `StyledText` desde ahí.
Esta sonda comprueba si aquí pasa lo mismo, sin construir nada antes de saberlo.

QUÉ HACE, EXACTAMENTE
---------------------
1. Busca en la timeline abierta el primer clip que tenga composición de Fusion (los Text+ que dejó la
   prueba de concepto del 19 de agosto sirven).
2. Enumera lo que ese objeto expone de verdad, en vez de adivinar nombres de método.
3. Si encuentra `SetInput`, **escribe un texto y lo relee**: el booleano de Resolve no prueba nada.
4. Escribe el resultado en un archivo de texto al lado de este script.

NO inserta, NO borra y NO mueve nada. Lo único que puede cambiar es el texto de un rótulo que ya
existía, y sólo en la timeline abierta.

CÓMO SE CORRE
-------------
Copiar este archivo a:
    %APPDATA%\\Blackmagic Design\\DaVinci Resolve\\Support\\Fusion\\Scripts\\Utility\\
y en Resolve: Workspace > Scripts > resolve-fusion-probe. Abrir antes el proyecto de pruebas con la
timeline que tenga algún Text+.
"""

import os
import sys
import traceback

TEXTO_DE_PRUEBA = "Sincro: prueba de escritura"
SALIDA = os.path.join(os.path.expanduser("~"), "sincro-fusion-probe.txt")

lineas = []


def anotar(mensaje):
    """Al archivo y a la consola: la consola de Resolve se cierra con la ventana."""
    lineas.append(mensaje)
    print(mensaje)


def metodos_de(objeto):
    """Qué expone de verdad este objeto. Es la pregunta entera: no se adivinan nombres."""
    try:
        nombres = [n for n in dir(objeto) if not n.startswith("_")]
        return sorted(nombres)
    except Exception as error:  # noqa: BLE001 - una sonda no puede tumbarse por esto
        return ["(no se pudo enumerar: %s)" % error]


def main():
    # `resolve` y `fusion` los inyecta Resolve al lanzar el script; fuera de Resolve no existen.
    resolve_local = globals().get("resolve") or (sys.modules.get("DaVinciResolveScript") and None)
    fusion_local = globals().get("fusion")
    anotar("resolve disponible: %s" % bool(resolve_local))
    anotar("fusion disponible: %s   <- esta es la variable que el plugin NO tiene" % bool(fusion_local))
    if not resolve_local:
        anotar("SIN RESOLVE: hay que correrlo desde Workspace > Scripts dentro de Resolve.")
        return

    proyecto = resolve_local.GetProjectManager().GetCurrentProject()
    timeline = proyecto.GetCurrentTimeline()
    anotar("proyecto: %s" % proyecto.GetName())
    anotar("timeline: %s" % timeline.GetName())

    # 1 · Un clip que ya tenga composición de Fusion. No se crea ninguno: insertar mueve el montaje.
    objetivo = None
    for indice in range(1, int(timeline.GetTrackCount("video")) + 1):
        for item in timeline.GetItemListInTrack("video", indice) or []:
            try:
                if int(item.GetFusionCompCount() or 0) > 0:
                    objetivo = item
                    anotar("clip con Fusion encontrado en la pista de vídeo %d: %s" % (indice, item.GetName()))
                    break
            except Exception:  # noqa: BLE001
                continue
        if objetivo:
            break
    if not objetivo:
        anotar("NO HAY ningún clip con composición de Fusion en esta timeline.")
        anotar("Abre el proyecto de pruebas, o mete un Text+ a mano en una pista de vídeo, y repite.")
        return

    comp = objetivo.GetFusionCompByIndex(1)
    anotar("composición obtenida: %s" % bool(comp))
    anotar("lo que expone la COMPOSICIÓN: %s" % ", ".join(metodos_de(comp)))

    herramienta = None
    for buscar in ("FindToolByID", "FindTool"):
        try:
            candidata = getattr(comp, buscar)("TextPlus" if buscar == "FindToolByID" else "Template")
            if candidata:
                herramienta = candidata
                anotar("herramienta encontrada con %s" % buscar)
                break
        except Exception as error:  # noqa: BLE001
            anotar("%s lanzó: %s" % (buscar, error))
    if not herramienta:
        anotar("NO se encontró la herramienta de texto dentro de la composición.")
        return

    anotar("lo que expone la HERRAMIENTA: %s" % ", ".join(metodos_de(herramienta)))

    # 2 · La pregunta que decide: ¿se puede escribir el texto, y se queda escrito?
    #
    # Los TRES caminos de Fusion, no sólo el primero. La versión anterior se rendía si `SetInput` no
    # aparecía, y el 20 de agosto de 2026 se midió que en el Workflow Integration la herramienta Text+
    # llega **sin** `SetInput` y con la composición entera —`Execute`, `AddTool`, `FindToolByID`—. Que
    # un camino esté cerrado no cierra los otros dos, y rendirse ahí enterraría la vía por nada.
    #
    # Esta sonda corre como script de Resolve, o sea en el contexto COMPLETO. Su papel es de control:
    # si aquí escribe y en el panel no, el muro es el puente del Workflow Integration y no Fusion, y
    # eso decide si los rótulos se hacen desde el panel o hacen falta por script.

    def leer():
        try:
            valor = herramienta.GetInput("StyledText")
            if valor is not None:
                return valor
        except Exception:  # noqa: BLE001
            pass
        try:
            return herramienta.StyledText
        except Exception:  # noqa: BLE001
            return None

    def por_set_input():
        herramienta.SetInput("StyledText", TEXTO_DE_PRUEBA)

    def por_propiedad():
        herramienta.StyledText = TEXTO_DE_PRUEBA

    def por_execute():
        guion = (
            "local t = comp:FindToolByID('TextPlus') "
            "if t then t.StyledText = '%s' end" % TEXTO_DE_PRUEBA
        )
        return comp.Execute(guion)

    caminos = (
        ("SetInput sobre la herramienta", por_set_input),
        ("la entrada como propiedad", por_propiedad),
        ("comp.Execute con un guion de Fusion", por_execute),
    )

    anotar("texto antes: %r" % leer())
    acertado = None
    for nombre, hacer in caminos:
        anotar("-- intento por %s" % nombre)
        try:
            devuelto = hacer()
            anotar("   devolvió: %r" % devuelto)
        except Exception as error:  # noqa: BLE001
            anotar("   lanzó: %s" % error)
        despues = leer()
        anotar("   texto después: %r" % despues)
        if despues == TEXTO_DE_PRUEBA:
            acertado = nombre
            break

    if acertado:
        anotar("VEREDICTO: SE PUEDE ESCRIBIR por «%s»." % acertado)
    else:
        anotar("VEREDICTO: ninguno de los tres caminos escribió, ni siquiera con el contexto completo.")


try:
    main()
except Exception:  # noqa: BLE001 - lo que falle tiene que quedar escrito, no perderse
    anotar("LA SONDA SE CORTÓ:")
    anotar(traceback.format_exc())
finally:
    try:
        with open(SALIDA, "w", encoding="utf-8") as archivo:
            archivo.write("\n".join(lineas) + "\n")
        print("resultado escrito en: %s" % SALIDA)
    except Exception as error:  # noqa: BLE001
        print("no se pudo escribir el resultado: %s" % error)
