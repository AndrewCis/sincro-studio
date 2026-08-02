# Job core

El núcleo divide cualquier trabajo largo en bloques máximos de diez minutos, guarda cada resultado normalizado de forma atómica y consolida palabras, segmentos, VAD, métricas y coste con offsets absolutos.

La ruta local añade checkpoints de Cohere y Qwen por fragmento de 60–120 segundos. Repetir el mismo archivo, pista, canal, idioma y motor recupera los bloques terminados desde la caché persistente de Electron.

La aplicación de escritorio guarda la cola en SQLite mediante una transacción única. Conserva el orden, la configuración independiente de cada archivo y los resultados terminados. Al iniciar, cualquier fila que quedó en ejecución se devuelve a pendiente para aprovechar los checkpoints existentes, mientras que las rutas recuperadas vuelven a validarse antes de exponerlas a la interfaz.
