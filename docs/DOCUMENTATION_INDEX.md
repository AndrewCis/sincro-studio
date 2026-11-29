# Índice de documentación

Estado auditado: **18 de agosto de 2026** (repaso completo de los documentos contra el código tras la Ruta B, P1-22 y el modo motor).

## Documentos normativos

| Documento | Propósito | Cuándo actualizarlo |
| --- | --- | --- |
| `../PLAN_PIPELINE_PROGRAMA_SRT.md` | Especificación principal y criterios del producto. | Sólo cuando cambie el objetivo acordado con el usuario. |
| `../CLAUDE.md` | Entrada rápida y reglas para continuar con Claude. | Al cambiar flujos, comandos, invariantes o prioridades generales. |
| `PROJECT_HANDOFF.md` | Inventario completo de lo que el programa hace hoy y de su evidencia. | Después de toda función o validación material. |
| `STATUS_AND_BACKLOG.md` | Matriz implementado/parcial/pendiente y backlog priorizado con aceptación. | En cada tarea terminada, reordenada o bloqueada. |
| `ARCHITECTURE.md` | Componentes, contratos, procesos, persistencia, seguridad y extensiones. | Cuando cambien límites o flujos técnicos. |
| `DECISION_LOG.md` | Decisiones que no deben redescubrirse ni revertirse accidentalmente. | Cuando se tome o revoque una decisión estructural. |
| `DEVELOPMENT_RUNBOOK.md` | Instalación, ejecución, pruebas, diagnóstico, plugins y release. | Cuando cambien dependencias, scripts o procedimientos. |
| `TESTING_AND_VALIDATION.md` | Cobertura automatizada, evidencia real, vacíos y protocolo de validación. | Después de toda ejecución de benchmark, matriz de formatos o cambio de suite. |
| `MACOS_APPLE_SILICON_PLAN.md` | Estrategia, compatibilidad y fases MAC-0 a MAC-4 para un único producto multiplataforma. | Al completar un gate de portabilidad, MPS, empaquetado o NLE en Mac. |
| `PRODUCT_STRATEGY.md` | Posicionamiento, funciones que definen el producto vendible, precio, promoción y métricas de decisión. | Cuando cambie la dirección comercial, el vertical, el precio o una puerta que condicione el titular. |

## Guías específicas existentes

| Documento | Alcance |
| --- | --- |
| `AZURE_SETUP.md` | Configuración Azure por clave o Entra, SAS, seguridad y reanudación. |
| `MULTILINGUAL_SUPPORT.md` | Idiomas de ASR, límites de validación y motores de traducción. |
| `NLE_INTEGRATIONS.md` | Resolve, Premiere, puente local y límites de las APIs. |
| `STUDIO_REVIEW.md` | Operación y seguridad del editor sincronizado. |
| `DIAGNOSTICS.md` | Contenido y redacción del diagnóstico exportable. |
| `URL_AND_TEXT_OUTPUT.md` | Descarga segura por enlace y salida TXT/SRT. |
| `MODEL_AND_BINARY_LICENSES.md` | Inventario de licencias de modelos y binarios, decisión de empaquetado y lista corta de candidatos. |
| `SECURITY_AND_RELEASE.md` | Auditoría de seguridad y cumplimiento para distribuir: aislamiento del renderer, CSP, red, secretos, privacidad y retención, cadena de suministro y lo que sigue bloqueado. |
| `REUSE.md` | Lógica consultada en `G:\Claude\Downloaders`; esa carpeta sigue siendo sólo lectura. |
| `PHASE_0.md` | Protocolo y evidencia histórica de la primera validación técnica. |
| `GUIA_SIN_CLAUDE.html` y `.pdf` | Guía para trabajar sin asistente: arrancar, el puente, la cadena de verificación, lo pendiente ordenado por quién puede hacerlo y las decisiones de producto abiertas. Autónoma, abre con doble clic. Es una foto con fecha y commit en la portada: si contradice a `STATUS_AND_BACKLOG.md`, manda el backlog. |

## Qué documento creer

- El blueprint describe el destino, no garantiza implementación.
- `PROJECT_HANDOFF.md` es el inventario actual.
- `STATUS_AND_BACKLOG.md` decide qué falta.
- `PRODUCT_STRATEGY.md` describe hacia dónde se vende. Ninguna afirmación comercial suya implica que la función exista; ante una diferencia sobre qué está implementado, mandan el handoff y el backlog.
- `PHASE_0.md` es evidencia histórica. Sus conteos de tests representan el momento de esa prueba y no el total actual.
- Ante una contradicción, comprobar código y tests y corregir la documentación en la misma tarea.

## Política de actualización

Toda función nueva debe dejar:

1. Código y pruebas.
2. Estado actualizado en `STATUS_AND_BACKLOG.md`.
3. Descripción verificable en `PROJECT_HANDOFF.md`.
4. Cambios de contrato en `ARCHITECTURE.md`.
5. Una decisión en `DECISION_LOG.md` sólo si condicionará trabajos futuros.

No marcar algo como “completo” por existir una pantalla o una prueba con mocks. Usar estas categorías:

- **Implementado:** existe un recorrido de código coherente.
- **Automatizado:** cuenta con pruebas reproducibles.
- **Validado real:** se ejecutó con hardware/servicio/medio real y se guardó evidencia.
- **Producción:** funciona desde una instalación limpia y tiene manejo operativo de fallos.
