; Enganches del instalador NSIS de Sincro Studio.
;
; ## Qué hace, y por qué está aquí
;
; Instala el plugin de DaVinci Resolve al terminar de instalar la aplicación, para que abrir el
; panel dentro de Resolve arranque el motor sin que nadie haya tenido que abrir Sincro Studio antes.
; Sin esto, el plugin viajaba en el paquete pero sólo se instalaba desde Configuración: hasta que el
; usuario abría la aplicación una vez, el panel le pedía «abre Sincro Studio a mano».
;
; ## Por qué se puede hacer sin pedir administrador
;
; Medido el 28 de agosto de 2026 en un equipo con Resolve: la carpeta `Workflow Integration Plugins`
; la crea Resolve con `Everyone: FullControl`, y el script se ejecuta correctamente desde una sesión
; que NO es de administrador. Así que la instalación sigue siendo `perMachine: false` y **no aparece
; ningún aviso de UAC**, que era la razón declarada para no hacer esto antes.
;
; ## Las dos reglas que no se pueden romper
;
; 1. **Un equipo sin Resolve no debe ver nada.** El script exige el SDK de Resolve y fallaría sin él,
;    así que se comprueba antes y, si no está, no se ejecuta nada. La mayoría de quienes instalen
;    esto no tienen Resolve.
; 2. **Un fallo del plugin nunca puede tumbar la instalación de la aplicación.** El plugin es un
;    extra; Sincro Studio funciona sin él. `ExecWait` deja el código en $0 y aquí no se aborta con
;    él: se anota en el detalle y se sigue.
;
; ## Por qué esto usa sólo instrucciones base de NSIS
;
; Nada de `${If}` (necesita LogicLib, que sólo se incluye por caminos que no controlo desde aquí) ni
; de constantes que no pueda verificar. `ReadEnvStr` sobre `ProgramData` es la forma inequívoca de
; llegar a esa carpeta en tiempo de ejecución, y `${APP_EXECUTABLE_FILENAME}` es el nombre que el
; propio electron-builder define para el ejecutable (`templates/nsis/common.nsh`), en vez de
; recomponerlo a mano y que se desincronice si cambia `productName`.

!macro customInstall
  ReadEnvStr $R2 "ProgramData"
  StrCmp $R2 "" plugin_listo 0

  ; El SDK de Resolve es la prueba de que Resolve está instalado. Es además el archivo que el script
  ; de PowerShell necesita copiar, así que si falta, el script fallaría de todas formas.
  IfFileExists "$R2\Blackmagic Design\DaVinci Resolve\Support\Developer\Workflow Integrations\Examples\SamplePlugin\WorkflowIntegration.node" 0 resolve_ausente

    DetailPrint "Instalando el plugin de DaVinci Resolve..."
    ; Los mismos argumentos que arma `resolvePluginInstallArguments` cuando lo pide la aplicación:
    ; los recursos van en `<instalación>\resources` y el ejecutable un nivel más arriba. Que las dos
    ; rutas coincidan es lo que hace que el `engine.json` apunte a un ejecutable que existe.
    ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\install-resolve-plugin.ps1" -RepositoryRoot "$INSTDIR\resources" -Launcher "$INSTDIR\${APP_EXECUTABLE_FILENAME}"' $0
    StrCmp $0 "0" plugin_ok plugin_falla

    plugin_ok:
      DetailPrint "Plugin de DaVinci Resolve instalado."
      Goto plugin_listo

    plugin_falla:
      ; No se aborta. Quien quiera el plugin puede instalarlo desde Configuración, que es el camino
      ; que ya existía; y quien no use Resolve no se entera de nada.
      DetailPrint "No se pudo instalar el plugin de Resolve (código $0). Puedes instalarlo desde Configuración."
      Goto plugin_listo

  resolve_ausente:
    ; En un equipo sin Resolve esto no es un problema, es lo normal. Se anota en el detalle y ya.
    DetailPrint "DaVinci Resolve no está instalado; se omite su plugin."

  plugin_listo:
!macroend

!macro customUnInstall
  ReadEnvStr $R2 "ProgramData"
  StrCmp $R2 "" fin_desinstalacion 0

  ; Se borra sólo nuestra carpeta, por su identificador. El resto de `Workflow Integration Plugins`
  ; es de otros productos y de Resolve.
  IfFileExists "$R2\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.sincrostudio.resolve\*.*" 0 fin_desinstalacion
    DetailPrint "Quitando el plugin de DaVinci Resolve..."
    RMDir /r "$R2\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.sincrostudio.resolve"

  fin_desinstalacion:
!macroend
