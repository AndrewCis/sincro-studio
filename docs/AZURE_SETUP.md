# Configuración de Azure Speech

Azure es opcional. La aplicación mantiene el motor local disponible sin credenciales y solo permite seleccionar Azure después de guardar y verificar una conexión propia del usuario.

## Flujo implementado

1. FFmpeg extrae únicamente la pista y el rango elegidos a WAV PCM mono/16 kHz.
2. La aplicación sube el WAV a un contenedor privado mediante una URL SAS.
3. Azure Speech Batch Transcription procesa el audio con timestamps por palabra y puntuación automática.
4. Sincro Studio guarda un checkpoint no secreto del trabajo remoto. Si se cierra la aplicación o falla la red, el siguiente intento retoma el mismo trabajo Batch sin volver a subir el WAV ni crear otro trabajo facturable.
5. Sincro Studio descarga y normaliza el resultado, compone el SRT con el mismo compositor de la ruta local y registra tiempo, calidad y coste estimado.
6. De forma predeterminada elimina el trabajo remoto y el WAV temporal después de recuperar el resultado o de confirmar un fallo terminal.

La integración usa la versión estable `2025-10-15` de Speech to text REST API. Microsoft recomienda Batch Transcription para audio almacenado y exige una URL pública o SAS accesible para el servicio. [Documentación de Batch Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/batch-transcription), [referencia de Speech to text REST](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/rest-speech-to-text)

## Opción A: clave de API

En `Configuración > Azure Speech` selecciona **Clave de API** e introduce:

- Región de la instancia Speech, por ejemplo `eastus`, o su endpoint completo.
- Una clave del recurso Azure Speech.
- La URL SAS del contenedor temporal.
- La tarifa estimada por hora que se usará para mostrar el coste antes de comenzar.

Pulsa **Guardar y probar**. La tarjeta Azure solo se habilita si Azure acepta una consulta autenticada.

## Opción B: cuenta Microsoft

Este modo usa Microsoft Entra ID y device-code flow. Requiere:

- Un recurso Speech con subdominio personalizado; Microsoft lo exige para autenticación Entra. [Subdominios personalizados](https://learn.microsoft.com/en-us/azure/ai-services/cognitive-services-custom-subdomains)
- El endpoint personalizado del recurso.
- Un registro de aplicación de escritorio en Microsoft Entra con flujo de cliente público/device code habilitado.
- Tenant ID y Client ID de ese registro.
- El rol **Cognitive Services Speech User** o **Cognitive Services Speech Contributor** asignado a la cuenta sobre el recurso Speech. [Configuración oficial de Entra para Speech](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-configure-azure-ad-auth)
- La URL SAS del contenedor temporal.

Al pulsar **Guardar e iniciar sesión**, la aplicación abre `microsoft.com/devicelogin` y presenta el código. El access token permanece únicamente en memoria; después de reiniciar Sincro Studio hay que volver a conectar la cuenta. La implementación usa `DeviceCodeCredential` de Azure Identity. [Referencia oficial de DeviceCodeCredential](https://learn.microsoft.com/en-us/javascript/api/@azure/identity/devicecodecredential)

## URL SAS del contenedor

El contenedor debe ser privado. La SAS necesita como mínimo permisos suficientes para crear/escribir el WAV, permitir que Speech lo lea y eliminarlo al final. La interfaz recomienda crear, escribir, leer, listar y borrar. Debe tener una caducidad corta acorde con el trabajo.

La URL completa contiene un secreto y recibe el mismo tratamiento que la clave Speech.

## Protección de credenciales

- En Windows, la clave Speech y la URL SAS se guardan como una credencial genérica en **Windows Credential Manager** bajo `SincroStudio.AzureSpeech`.
- En macOS/Linux, el backend alternativo cifra la configuración en el proceso principal de Electron mediante `safeStorage`.
- El renderer nunca recibe de vuelta los secretos. Solo conoce indicadores como `keyStored` y `containerSasStored`.
- Los campos quedan vacíos al reabrir la configuración; dejarlos vacíos conserva el secreto ya cifrado.
- Ningún secreto se escribe en los informes, SRT, JSON de resultados o logs.
- El checkpoint reanudable conserva únicamente la ruta del trabajo, el pathname del blob, idioma, duración y checksum del audio. No guarda la SAS, su query string ni la clave.
- **Desconectar Azure** elimina la configuración cifrada y cualquier sesión Entra en memoria.

## Recuperación de una interrupción

La cola devuelve a **Pendiente** cualquier elemento que estaba procesándose al cerrar el programa. Al reintentarlo, Sincro Studio valida que el checksum, idioma, duración y versión de API coincidan con el checkpoint antes de consultar el trabajo remoto. Si no coinciden, crea un trabajo nuevo.

Para que la recuperación funcione, la SAS debe seguir vigente y el trabajo no debe haber superado su TTL remoto de seis horas. Con autenticación Entra, primero hay que volver a conectar la cuenta después de reiniciar la aplicación.

## Alcance de la verificación

Las pruebas automatizadas cubren validación, no exposición de secretos, autenticación por clave/token, uso de la API estable, normalización, saneamiento de URLs SAS, recuperación tras un fallo de red sin una segunda carga ni un segundo trabajo, y limpieza remota. La prueba contra una cuenta Azure real requiere que el usuario aporte su propio recurso, porque puede generar consumo facturable.
