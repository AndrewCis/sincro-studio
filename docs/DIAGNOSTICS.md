# Diagnóstico exportable

Desde **Configuración > General > Informe de diagnóstico**, Sincro Studio puede guardar un JSON destinado a soporte técnico sin ejecutar modelos ni inspeccionar archivos multimedia.

El informe incluye:

- versión de Sincro Studio y runtimes Node, Electron y Chromium;
- Windows, arquitectura, CPU lógica y memoria disponible;
- idioma, tema, vista actual y proveedor seleccionado;
- conteo de estados de la cola;
- estado público de Azure y el último error visible.

Antes de escribir el archivo se aplica una redacción recursiva:

- claves, tokens, credenciales, contraseñas, firmas y SAS se sustituyen por `[REDACTADO]`;
- las URLs pierden usuario, contraseña, query y fragmento;
- los tokens `Bearer` se eliminan;
- los nombres dentro de rutas `C:\Users\...` se sustituyen por `[USUARIO]`;
- la entrada del renderer está limitada en tamaño y longitud.

El diagnóstico no contiene audio, video, transcripciones, claves de Azure ni contenido de la cola.
