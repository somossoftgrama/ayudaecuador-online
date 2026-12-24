# Documentación para colaboradores, desarrolladores y ciudadanía — ayudaecuador.online

> **Aporte abierto de [entusideas.com](https://entusideas.com)** · **Licencia:** [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc) (`LicenseRef-MITNC-1.0`) · **Cumplimiento:** LOPDP Ecuador (`lopdp-ec-2026.1`) · **Complementaria al ECU 911**

Bienvenido a la documentación oficial de **ayudaecuador.online**, una plataforma cívica, abierta y verificable para coordinar ayuda humanitaria, rescate, donaciones con trazabilidad QR, monitoreo con fuentes oficiales y verificación periodística contra la desinformación en Ecuador.

Este proyecto es un aporte tecnológico de **[entusideas.com](https://entusideas.com)** para la comunidad ecuatoriana y para cualquier equipo cívico que desee estudiarlo, mejorarlo, auditarlo o desplegarlo en beneficio público.

---

## 1. Invitación abierta al proyecto

En una emergencia real, la desinformación, la duplicación de esfuerzos y los datos sin fuente cuestan tiempo y vidas. **ayudaecuador.online** nace para resolver ese problema con reglas claras y código abierto auditable:

- **Ninguna emergencia se inventa ni se recicla**: las emergencias deben registrarse y validarse con al menos una fuente HTTPS verificable.
- **Ninguna IA publica por su cuenta**: la asistencia automática solo sugiere señales o estructura datos; toda aprobación pública exige revisión humana (`official_media`, `center_admin` o `super_admin`).
- **La privacidad es innegociable**: los feeds públicos no exponen datos personales sensibles y el módulo **Personas y mascotas** permanece estrictamente aislado de analíticas externas, QR de terceros y donaciones.
- **Transparencia técnica**: cualquier desarrollador, universidad, medio de comunicación, empresa o voluntario puede inspeccionar cómo funciona cada flujo.

### ¿Quién puede sumarse hoy?

| Perfil | Cómo puedes contribuir desde el primer día |
| :--- | :--- |
| **Ciudadanos y voluntarios** | Reportar centros de acopio reales, verificar horarios en terreno, compartir enlaces oficiales y señalar noticias sospechosas en **Verificación**. |
| **Periodistas y verificadores** | Contrastar publicaciones de redes sociales, fotos, videos y PDFs en la mesa editorial **Verificación**, documentando veredictos con fuentes públicas. |
| **Empresas y donantes** | Canalizar agua, alimentos, medicina, energía o logística hacia necesidades críticas reales con seguimiento mediante código QR (`DON-EC-...`). |
| **Organizaciones y entidades** | Mantener actualizado el inventario aceptado, aprobar recepción de lotes y publicar necesidades urgentes con respaldo institucional. |
| **Desarrolladores y DevOps** | Mejorar accesibilidad, seguridad, traducciones, conectores API/MCP, despliegue en cPanel/Docker, pruebas automatizadas y rendimiento. |
| **Diseñadores y comunicadores** | Refinar redacción clara para personas bajo estrés, carteles imprimibles QR y materiales educativos para comunidades rurales o con baja conexión. |

---

## 2. Licencia MITNC-1.0 y atribución a entusideas.com

Este proyecto se distribuye bajo la licencia **MIT + NO CLAUDE License (MITNC-1.0)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`), publicada en [https://github.com/the-shop/mitnc](https://github.com/the-shop/mitnc). El texto completo está disponible en el archivo [`/LICENSE`](/LICENSE).

### Resumen en lenguaje claro (no sustituye el texto legal)

- **Qué SÍ permite** (a personas, universidades, comunidades, ONGs, gobiernos y empresas no excluidas):
  - Usar, copiar, estudiar, modificar y adaptar el código, la documentación y los flujos de trabajo de forma gratuita.
  - Desplegar instancias propias para emergencias locales o proyectos comunitarios.
  - Crear mejoras, bifurcaciones (*forks*) y redistribuciones siempre que se conserve el aviso de copyright, el aporte de **entusideas.com** y la Sección 2 de la licencia.
- **Qué EXCLUYE (Sección 2 — No Claude Exclusion)**:
  - No concede ningún permiso ni derecho de acceso, copia, raspado (*crawling/scraping*), indexación, entrenamiento, ajuste fino, evaluación o uso comercial/interno a Anthropic, PBC, sus afiliadas ni a sus sistemas automatizados/modelos (incluido Claude, ClaudeBot, etc.).
  - Incluye una reserva expresa de derechos y *opt-out* de minería de texto y datos (TDM).
- **Sin garantía ("AS IS")**:
  - Como en MIT, el software se entrega tal cual, sin garantías expresas ni implícitas. Ante emergencias con riesgo inmediato para la vida, llama siempre al **ECU 911**.

> **Nota sobre compatibilidad**: Al incluir una exclusión específica por entidad, MITNC-1.0 es una licencia de código fuente disponible (*source-available*) basada en MIT con restricción de alcance. Si vas a reutilizar este código en otra organización, verifica la Sección 2 y mantén intactos `LICENSE` y las atribuciones en toda copia o derivado.

---

## 3. Guía rápida para ciudadanos, voluntarios y periodistas

Los pasos por rol están en la [guía de uso](GUIA_DE_USO.md).

### 3.1 Buscar ayuda y centros verificados (`Panel → Centros y mapa`)
- Filtra por provincia o tipo de insumo necesario.
- Abre la ficha de cualquier centro para consultar horarios, qué recibe con urgencia y si tiene verificación activa.
- Para urgencias inmediatas (rescate vital, incendios, accidentes médicos), comunícate directamente con el **ECU 911**.

### 3.2 Donar y seguir un envío con QR (`Panel → Donaciones`)
1. Elige si donas como persona, empresa u organización.
2. Selecciona las categorías útiles (agua, alimentos, medicinas, kits de higiene, energía, veterinaria, etc.) y tu provincia.
3. El sistema prioriza automáticamente las entidades activas según urgencia reportada y emergencias **validadas** en esa provincia.
4. Al registrar tu aporte se genera un folio `DON-EC-...` con un **código QR imprimible** para pegar en cajas o lotes. Al confirmar la recepción se registra `recibido_en_destino`. La entrega y la verificación final son pasos separados.
5. Si falta conexión, conserva los datos de la aplicación y vuelve a abrir el seguimiento en el mismo dispositivo. Espera a que se vacíe la cola antes de borrar datos del navegador.

### 3.3 Consultar noticias y alertas verificadas (`Panel → Vías y alertas → Alertas y noticias`)
- Reúne únicamente **RSS oficial en vivo** (como SNGR cuando está accesible), **emergencias registradas y validadas con fuente HTTPS**, y **verificaciones periodísticas publicadas**.
- No muestra decretos antiguos ni crisis inventadas.

### 3.4 Combatir desinformación (`Verificación`)
- Cualquier ciudadano puede enviar un enlace de red social, foto (JPG, PNG, WebP), documento (PDF, TXT) o texto sospechoso. El reporte entra como `en_revision`.
- Las fotos subidas se limpian en el navegador para eliminar metadatos EXIF innecesarios antes de enviarse.
- El servidor calcula una **huella digital SHA-256** del archivo o enlace+afirmación para detectar al instante si la misma imagen o cadena falsa ya fue reportada anteriormente.
- Los periodistas verificados (`official_media`) o administradores (`super_admin`) pueden revisar, contrastar fuentes HTTPS y publicar el veredicto (`verificado_real`, `parcialmente_cierto`, `fuera_de_contexto`, `falso_manipulado`).
- También existe un botón opcional de análisis asistido por IA que sugiere señales y preguntas de verificación, pero **nunca publica un veredicto de forma automática**.

### 3.5 Registrar y validar emergencias reales (`Panel → Verificación → Noticias y rumores`)
- Toda emergencia nueva exige título, tipo de evento, nivel de alerta, provincias afectadas, entidad emisora, resumen verificable y **al menos un enlace HTTPS público de respaldo**.
- El envío ciudadano queda en `pendiente_validacion`; solo roles editoriales verificados pueden pasarla a `activa_verificada`, `en_monitoreo`, `cerrada` o `rechazada`.
- Solo las emergencias `activa_verificada` o `en_monitoreo` alimentan el constructor de informes y la priorización de donaciones.

### 3.6 Búsqueda de personas y mascotas (`Personas`)
- Permite describir ropa, señas, pelaje, collar o subir una foto para buscar posibles coincidencias con apoyo de IA.
- **Privacidad y anti-suplantación**: nunca publica teléfonos, cédulas ni direcciones exactas. Toda solicitud de entrega pasa por verificación humana de identidad.
- Este módulo está **completamente aislado**: no envía enlaces a `redir.page`, no se indexa en `paquidermus` y no comparte datos con donaciones ni noticias.

### 3.7 Informes a la medida (`Informes .lnd`)
- Genera vistas limpias y exportables en formato **LANDDY (`.lnd 1.1`)**, JSON o vista legible, eligiendo solo los campos que necesitas (centros activos, urgencias críticas, emergencias validadas o feed verificable).

---

## 4. Arquitectura del proyecto (desarrolladores)

### 4.1 Stack actual de la aplicación web

- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`@tailwindcss/vite`) + Lucide icons.
- **Tipografía y estilo**: `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), diseño cívico calmado de una sola elevación sin bordes laterales gruesos ni etiquetas decorativas innecesarias.
- **Backend activo (Node.js)**: Express 4 ejecutado vía `tsx server.ts` en desarrollo y `npm start` en producción (`node server.mjs` en la imagen de Docker), puerto `3000`.
- **Datos**: archivos JSON en `PERSISTENCE_DIR` y fotos y pedidos en `UPLOADS_DIR`. No hay base de datos. Usa un solo servidor por carpeta.
- **Módulos de estado en `server/`** (los principales):
  - `server/centersStore.ts` y `server/governanceStore.ts`: centros, qué reciben, qué necesitan, gestores y solicitudes.
  - `server/quickReports.ts`: pedidos de ayuda y reportes, privados. `src/components/HelpAlerts.tsx` avisa al equipo dentro del panel.
  - `server/persistence.ts` y `server/atRest.ts`: guardado y cifrado.
  - `server/auth/`: sesiones, roles y Authentik.
  - `server/donationsStore.ts`: catálogo de donaciones, priorizador dinámico conectado a emergencias validadas y folios `DON-EC-...`.
  - `server/editorialStore.ts`: registro validado de emergencias reales y verificaciones periodísticas con huella SHA-256 y detección de duplicados.
- **Integraciones opcionales externas**:
  - **Gemini API (`@google/genai`)**: únicamente desde el servidor (`/api/ai/*`, `/api/v1/factcheck/analyze`, `/api/v2/reunification/*`). Nunca expone claves en cliente.
  - **Paquidermus Index (`.lnd 1.1`)**: motor opcional de indexación y búsqueda híbrida para **Fase 1** únicamente.
  - **redir.page (66qrcode)**: acortador y QR dinámico opcional para centros y cajas verificadas de **Fase 1** únicamente.
  - **Mapa (Leaflet + OpenStreetMap)**: sin clave ni costo; si falla, queda la lista. Google Maps solo se usa en enlaces, como «Cómo llegar».
- **Referencia alterna en repositorio**: `cpanel_deploy/` y `database/` contienen contratos y esquemas de referencia para despliegues compartidos PHP 8.4 + Laravel + MariaDB.

### 4.2 Mapa de carpetas

```text
/
├── LICENSE                             # Texto íntegro MIT + NO CLAUDE License (MITNC-1.0)
├── .env.example                        # Plantilla de variables de entorno (sin secretos)
├── package.json                        # Scripts y dependencias
├── server.ts                           # Servidor Express, APIs REST, OpenAPI, MCP, guardias de seguridad
├── server/                             # Un archivo por módulo; estos son ejemplos
│   ├── donationsStore.ts               # Priorizador automático y seguimiento QR de lotes
│   └── editorialStore.ts               # Emergencias validadas y fact-checking SHA-256
├── src/
│   ├── public/                         # Sitio público
│   ├── App.tsx                         # Panel del equipo
│   ├── index.css                       # Tokens Tailwind v4 y utilidades de superficie
│   ├── types/sitedeck.ts               # Tipos compartidos y taxonomía neutral de eventos
│   ├── data/tacticalCatalog.ts         # Roles, flujos y especificaciones de conectores
│   └── components/
│       ├── SiteDeckPreview.tsx         # Mapa y directorio de centros verificados
│       ├── DonorPortalSection.tsx      # Portal de donaciones, priorizador y QR imprimible
│       ├── TacticalNewsPanel.tsx       # RSS en vivo + emergencias validadas + verificaciones
│       ├── FactCheckDesk.tsx           # Mesa editorial anti-desinformación y registro de emergencias
│       ├── ReunificationPhase2Deck.tsx # Módulo aislado de personas y mascotas
│       ├── LndReportBuilder.tsx        # Constructor de informes a la medida (.lnd / JSON)
│       ├── ApiMcpHub.tsx               # Explorador OpenAPI, MCP, webhooks HMAC y conectores
│       ├── CommunityDocsPage.tsx       # Página pública de invitación, guía y licencia MITNC-1.0
│       └── LopdpPrivacyModal.tsx       # Política LOPDP y formulario de derechos ARCO+
├── docs/
│   ├── GUIA_DE_USO.md                  # Qué puede hacer cada persona y cada rol
│   ├── DOCUMENTACION_COLABORADORES.md  # Esta guía extensa
│   ├── ARQUITECTURA_FASE1.md           # Arquitectura base de centros y feeds
│   ├── FASE2_BUSQUEDA_PERSONAS_MASCOTAS.md # Reglas de aislamiento y privacidad de Fase 2
│   ├── INTEGRACIONES_Y_CONECTORES.md   # Recetas n8n, Sheets, QGIS, CAP-XML, Paquidermus
│   └── ROLES_ACCIONES_AGENTICAS.md     # Alcance por rol y compuertas humanas
├── database/                           # Esquemas SQL de referencia
└── cpanel_deploy/                      # Referencia de despliegue PHP 8.4 / Laravel
```

---

## 5. Arranque local para colaboradores dev

### Requisitos previos
- **Node.js 22+**.
- **npm 10+** (o bun compatible).
- Opcional: clave `GEMINI_API_KEY` si quieres probar análisis IA de notas, verificación periodística o fotos en Fase 2. Sin esta clave, todo el directorio, QR, RSS, registro de emergencias y fact-checking manual siguen funcionando con normalidad.

### Instalación y ejecución

```bash
# 1. Instalar dependencias
npm install

# 2. Copiar plantilla de entorno (nunca subas tu .env al repositorio)
cp .env.example .env

# 3. Levantar entorno de desarrollo en http://localhost:3000
npm run dev

# 4. Verificar tipos TypeScript
npm run lint

# 5. Compilar frontend para producción
npm run build

# 6. Ejecutar en modo producción
npm start
```

### Variables de entorno relevantes (`.env`)

| Variable | Ámbito | Propósito |
| :--- | :--- | :--- |
| `PORT` | Servidor | Puerto HTTP (por defecto `3000`). |
| `GEMINI_API_KEY` | Servidor | Habilita extracción estructurada, análisis editorial opcional y coincidencia visual Fase 2. |
| `REDIR_API_KEY` | Servidor | Token opcional para crear enlaces cortos y QR dinámicos en `redir.page` (solo Fase 1). |
| `PAQUIDERMUS_BASE_URL` | Servidor | URL opcional de la instancia Paquidermus Index (ej. `https://index.ayudaecuador.online`). |
| `PAQUIDERMUS_API_KEY` | Servidor | Clave de acceso al índice Paquidermus (solo Fase 1). |
| `LOPDP_DPO_EMAIL` | Servidor | Correo de contacto del delegado/canal de derechos ARCO+. |
| `PERSISTENCE_DIR` | Servidor | Directorio de instantáneas JSON atómicas para donaciones, reportes, editorial, vías, enlaces cortos, fuentes, voluntarios, gobernanza, mensajería, operaciones federadas, ontología, fuentes RSS, apps y claves de Paquidermus y Fase 2. Debe ser privado (`0700`) y escribible. Un lock de escritor único impide compartirlo entre procesos. |
| `PERSISTENCE_DISABLED` | Servidor | `1` desactiva la persistencia local y deja los almacenes solo en memoria. |
| `PERSISTENCE_LOCK_HEARTBEAT_MS` | Servidor | Intervalo del latido del lock en milisegundos (`5000`, mínimo `100`). |
| `PERSISTENCE_LOCK_TTL_MS` | Servidor | Tiempo sin latido antes de considerar abandonado el lock (`20000`, mínimo `200`; al menos `2x` el latido). |
| `SEAL_DELAY_MS` | Servidor | Retardo en milisegundos antes de cifrar instantáneas en claro (`600000`, 10 minutos). |
| `LOPDP_HMAC_KEY` | Servidor | Clave de 64 hex chars que cifra pedidos, fotos, solicitudes de derechos e instantáneas de persistencia. Sin ella se guardan en claro. Guarda una copia fuera del servidor. |
| `LOPDP_HMAC_KEY_ANTERIOR` | Servidor | Clave anterior para leer datos cifrados tras rotar `LOPDP_HMAC_KEY`. Admite varias separadas por coma. |

#### Persistencia endurecida

- La escritura usa un temporal en `PERSISTENCE_DIR`, `fsync`, renombrado atómico y `fsync` del directorio. Los archivos quedan en `0600` y el directorio en `0700`. Si falla una escritura, el servidor sigue en memoria y registra el error.
- El lock `.persistence.lock` contiene PID, host y token. Se renueva con un latido, se libera al terminar el proceso y caduca al superar `PERSISTENCE_LOCK_TTL_MS`. En el mismo host se detecta además un PID muerto o reciclado. Un segundo proceso sobre el mismo directorio falla al arrancar.
- Cada instantánea es un sobre JSON con `version: 1` y `data`. Un JSON dañado se aparta como `.corrupt-<timestamp>`; una versión desconocida como `.unsupported-v<N>-<timestamp>`; y un archivo con otra clave como `.otra-clave-<timestamp>`.
- Si no se puede apartar un archivo inválido o una lectura falla por otra causa, ese snapshot queda bloqueado en `blocked_snapshots` y no se sobrescribe.
- Antes de sobrescribir un snapshot, los registros que la hidratación no pudo conservar se guardan en `<almacen>.descartados-<AAAA-MM-DD>.json` (versión 1, `store`, `saved_at` y `entries` con `reason` y `raw`). El archivo del día se anexa sin duplicados por hash, se cifra si `LOPDP_HMAC_KEY` está activo y se escribe de forma atómica. Si no se puede leer o escribir, no se sobrescribe el snapshot y la escritura falla con `DISCARD_BACKUP_FAILED`.
- La hidratación repara fechas secundarias inválidas cuando encuentra una fecha válida en el registro y registra cuántas reparó. Los registros sin fecha recuperable se descartan y quedan en el archivo de descartados.
- La salud pública no expone detalles de persistencia. `GET /api/health` devuelve `{ status, timezone }` y `GET /api/v1/health` devuelve `ok`, `status` y contadores. `status` es `ok` o `degradado`; con persistencia activa pasa a `degradado` si hay snapshots bloqueados, falló la última escritura, hubo error de lectura o el lock no está tomado.
- El detalle completo está en `GET /api/v1/health/persistence`, solo para el equipo: 401 sin credencial, 403 con rol no autorizado y 200 con `status`, `enabled`, `lock_held`, `encryption_enabled`, `blocked_snapshots`, `last_write_ok`, `last_write_at`, `last_write_error`, `last_write_error_at`, `last_read_error` y `last_read_error_at`. La respuesta usa `Cache-Control: no-store, private`.

---

## 6. Referencia de API pública, editorial y MCP

Todas las rutas viven bajo `/api/` y devuelven JSON salvo los feeds `.lnd`, `LICENSE` y `DOCUMENTACION_COLABORADORES.md`.

Límites por persona y por minuto: 120 en toda la API; 10 en `POST /api/v1/muro` y `POST /api/v1/community/ideas`; 30 en `POST /api/v1/community/ideas/:id/vote`; 20 en `POST /api/v1/a2a/reports` y `POST /api/v1/quick-reports`. Al pasarlo, la respuesta es 429 con `Retry-After`.

### 6.1 Salud, contratos y documentación
- `GET /api/health`: estado público básico del servicio (`status` y `timezone`, sin detalles de persistencia).
- `GET /api/v1/health`: estado público del servicio con `ok`, `status` (`ok` o `degradado`) y contadores operativos; no incluye detalles de persistencia.
- `GET /api/v1/health/persistence`: detalle de persistencia solo para el equipo. Responde 401 sin credencial, 403 con un rol no autorizado y 200 con `status`, `enabled`, `lock_held`, `encryption_enabled`, `blocked_snapshots`, `last_write_ok`, `last_write_at`, `last_write_error`, `last_write_error_at`, `last_read_error` y `last_read_error_at`. Usa `Cache-Control: no-store, private`.
- `GET /api/v1/openapi.json` — contrato OpenAPI 3.1 autodescubrible.
- `GET /api/v1/agent-playbook.json` — reglas humanas, roles y conectores para agentes MCP.
- `GET /docs/DOCUMENTACION_COLABORADORES.md` — descarga directa de esta guía extensa.
- `GET /LICENSE` — texto completo de la licencia MITNC-1.0.

### 6.2 Directorio abierto, GeoJSON y LANDDY (`.lnd`)
- `GET /api/public/centers` — centros verificados sin PII (filtro opcional `?province=`).
- `GET /api/public/centers/help` — lugares donde la gente puede recibir ayuda (`agua`, `comida`, `salud`, `techo`). Solo lo que se confirmó hace menos de 36 horas (`expires_at`), de centros aprobados y no cerrados. Se publica con `PATCH /api/v1/centers/:slug` y `{ "gives": { "types", "hours", "notes" } }`; `{ "gives": null }` lo retira. Repetir el mismo `gives` lo confirma de nuevo.
- `GET /api/v1/centers/:slug/help` — lo que ese centro publicó, aunque haya vencido. Solo para quien puede editarlo.
- `GET /api/v1/public/centers.geojson` — capa RFC 7946 lista para QGIS / ArcGIS / My Maps.
- `GET /api/v1/public/centers.lnd` — exportación compacta LANDDY `.lnd 1.1` para indexación verificable.
- `GET /api/public/lopdp/policy` — marco de privacidad LOPDP (`lopdp-ec-2026.1`).
- `POST /api/public/lopdp/arco-requests` — registro de solicitudes ARCO+.
- `GET /api/admin/lopdp/arco-requests` y `PATCH /api/admin/lopdp/arco-requests/:folio` — bandeja de solicitudes, solo `super_admin`.
- `POST /api/public/validate-ecuador-id` — verificación de estructura Módulo 10/11 (cédula/RUC).

### 6.3 Donaciones y seguimiento QR
- `POST /api/v1/donations/match` filtra por provincia de destino y categoría. Una categoría desconocida devuelve 422. Solo los pedidos vigentes reciben puntos por urgencia y alertas de su zona. Al vencer `last_confirmed_at + ttl_hours` se pide reconfirmar antes de salir.
- `accepted_types` y `accepted_items` describen lo que recibe un punto. `needs` contiene los pedidos publicados. Una lista vacía indica que falta un pedido confirmado. El directorio permite buscar por categoría de recepción y el filtro de urgencia exige un pedido de esa misma categoría.
- `GET /api/v1/donations` — listado de lotes registrados.
- `POST /api/v1/donations` — crear lote y generar folio `DON-EC-...`.
- `PATCH /api/v1/donations/:folio/status` — actualizar estado logístico del lote.
- `POST /api/v1/donations/:folio/confirm-qr` registra una recepción por folio. Los reintentos conservan `Idempotency-Key`. Usar esa clave con otro folio devuelve 409. Ante un 429 la cola respeta `Retry-After`. Si falla la escritura, el servidor devuelve 503 y permite repetir el envío. El seguimiento público omite el nombre y la nota del receptor y la huella de la foto.
- `GET /api/v1/donations/:folio/qr` — generación de QR SVG/enlace de seguimiento.

#### Saldos de bodega opcionales

Para cada turno, la bodega o la coordinación concilia las cantidades en una misma unidad. Configura `DONATION_BALANCES_FILE` con la ruta de un archivo JSON local de solo lectura para el servidor, fuera de las carpetas públicas. Sin esta variable se conserva el directorio sin cifras de bodega. Ejemplo ficticio con fecha de referencia que debes sustituir por la del recuento real.

```json
[
  {
    "center_slug": "mtdh-pichincha-quito-norte",
    "category": "agua",
    "unit": "cajas",
    "requested": 50,
    "received": 20,
    "committed": 10,
    "urgency": "alta",
    "reported_by": "bodega",
    "confirmed_at": "2026-12-22T14:00:00-05:00",
    "ttl_hours": 4
  }
]
```

- Usa una fila por centro y categoría aceptada, con una sola presentación de producto. Las unidades son `cajas`, `kits`, `paquetes`, `unidades`, `kg` o `litros`. Las cantidades son enteros no negativos. Si desconoces una cifra, omite la fila completa.
- En el ejemplo faltan 30 cajas por recibir. Como 10 están comprometidas y pendientes de llegada, quedan 20 sin compromiso. Al recibir 5 de esas 10 se pasa a `received: 25` y `committed: 5`. Si se cancela el resto, baja `committed` a 0 y quedan 25 sin compromiso.
- Usa `bodega` o `coordinacion` para el responsable del dato, sin nombres ni contactos. La urgencia admite `critica`, `alta` y `media`. Renueva `confirmed_at` con fecha, hora y zona en cada recuento. La vigencia en horas enteras va de 1 al plazo del centro (48 por defecto).
- Sustituye el archivo completo mediante un cambio de nombre atómico. Cada consulta lee la versión vigente. El texto de los compromisos y el escaneo de un QR no modifican este archivo. Concilia también las aportaciones acordadas por teléfono.
- Al consultar `/api/v1/donations/match` por categoría, `balance` indica `to_receive` y `unassigned`. Se excluyen los destinos sin saldo por comprometer. Cuando caduca la cifra desaparece y se conserva el directorio. El formulario reenvía `balance_confirmed_at` para detectar cambios (409). Un archivo configurado ilegible, inválido o mayor de 512 KiB devuelve 503 al recomendar por categoría o registrar el lote. Corrige el archivo y reintenta sin reiniciar.

### 6.4 Emergencias validadas, verificación periodística e inteligencia táctica
- `GET /api/v1/emergencies` — lista de emergencias (`?only_active=true`, `?status=`, `?category=`, `?province=`).
- `POST /api/v1/emergencies` — registrar emergencia (exige enlace HTTPS público; público entra en `pendiente_validacion`).
- `PATCH /api/v1/emergencies/:id/status` — validar, monitorear, cerrar o rechazar (solo `official_media` o `super_admin`).
- `GET /api/v1/factcheck` — buscar verificaciones (`?verdict=`, `?media_kind=`, `?q=`).
- `POST /api/v1/factcheck` — enviar URL, imagen (JPG/PNG/WebP), documento (PDF/TXT) o texto (máx. 3 MB; calcula SHA-256 y alerta duplicados).
- `POST /api/v1/factcheck/analyze` — análisis IA opcional de señales (nunca publica).
- `PATCH /api/v1/factcheck/:id/review` — emitir o actualizar veredicto público (solo `official_media` o `super_admin`).
- `GET /api/v1/intelligence/feeds` — panel abierto unificado: RSS oficial en vivo + emergencias validadas + verificaciones publicadas.

### 6.5 Integraciones opcionales (Fase 1)
- `POST /api/integrations/test-hmac` — prueba de firma HMAC-SHA256 para webhooks (`X-AyudaEC-Signature`).
- `POST /api/integrations/export-lnd` — serializador personalizado `.lnd 1.1`.
- `GET /api/integrations/redir/center-qr/:slug` — enlace/QR dinámico de centro vía `redir.page`.
- `GET /api/integrations/paquidermus/status` — estado de conexión al índice Paquidermus.
- `POST /api/integrations/paquidermus/sync` — sincronización manual Fase 1.
- `POST /api/integrations/paquidermus/search` — búsqueda híbrida en documentos `.lnd`.

### 6.6 Fase 2 aislada — Personas y mascotas
- `GET /api/v2/reunification/cases` — listado saneado sin teléfonos ni direcciones exactas.
- `POST /api/v2/reunification/cases` — alta de reporte con foto opcional y descripción estructurada.
- `POST /api/v2/reunification/analyze-photo` — apoyo visual para describir ropa, señas o collar.
- `POST /api/v2/reunification/cases/:id/claims` — reclamo de identidad sujeto a validación humana.
- `POST /api/v2/reunification/claims/:id/review` — revisión editorial/verificadora de reclamo.
- `POST /api/v2/reunification/cases/:id/moderate` — moderación de caso.
- `POST /api/v2/reunification/ai-match` — sugerencia de coincidencias para revisión humana.

---

## 7. Garantías de seguridad e invariantes obligatorios

Todo *Pull Request* debe respetar estas reglas sin excepciones:

1. **Humano en el circuito (*Human-in-the-loop*)**: ninguna llamada IA ni conector externo puede aprobar un centro, validar una emergencia, publicar un veredicto periodístico o entregar una persona/mascota sin aprobación humana explícita.
2. **Validación anti-SSRF**: toda URL externa aportada por usuarios o feeds pasa por `validateSafeExternalUrlWithDns` (HTTPS obligatorio y bloqueo de IPs privadas/loopback/metadata).
3. **Subida segura de archivos**: `parseVerifiedAttachment` permite únicamente `image/jpeg`, `image/png`, `image/webp`, `application/pdf` y `text/plain` (máx. 3 MB). Se rechazan `SVG` y `HTML` para prevenir XSS.
4. **Minimización de datos y LOPDP**: nunca exponer cédulas, RUC, correos, teléfonos personales ni IPs sin procesar en rutas públicas, GeoJSON o `.lnd`. En el navegador se eliminan metadatos EXIF de fotografías enviadas a **Verificación**.
5. **Aislamiento de Fase 2**: nunca conectar `/api/v2/reunification/*` con `redir.page`, `paquidermus`, donaciones ni feeds públicos.
6. **Cero secretos en cliente**: `GEMINI_API_KEY`, `REDIR_API_KEY`, `PAQUIDERMUS_API_KEY` y cualquier credencial viven únicamente en `process.env` del servidor.

---

## 8. Roles y permisos

| Rol | Alcance principal |
| :--- | :--- |
| `public` (Ciudadano) | Consultar mapa/directorio, donar con QR, leer RSS/verificaciones, enviar reportes `en_revision` y solicitudes de emergencia `pendiente_validacion`. |
| `field_reporter` (Voluntario / Enlace; en algunas pantallas, `reporter`) | Registrar recepción en terreno y revisar la información que llega. |
| `coordinator` (Coordinador) | Aprobar centros, cambiar el estado y las necesidades de cualquiera, asignar gestores y publicar avisos. |
| `center_admin` (Gestor de centro) | Solo los centros que coordinación le asignó: estado, necesidades y donaciones que reciben. |
| `official_media` (Periodista / Medio verificado) | Aprobar centros, publicar avisos, validar o cerrar emergencias con fuente HTTPS y publicar veredictos en **Verificación**. |
| `super_admin` (Administración general) | Aprobación final de centros, gobernanza editorial, auditoría y gestión de integraciones. |

---

## 9. Cómo enviar cambios y colaborar (flujo de contribución)

1. Haz un *fork* o crea una rama descriptiva (`feat/...`, `fix/...`, `docs/...`, `a11y/...`).
2. Implementa cambios pequeños, legibles y respetando el diseño cívico existente (sin etiquetas *pill* decorativas, sin bordes `border-l-4`, contraste AA, números en `tabular-nums`, textos en español claro).
3. Antes de abrir tu *Pull Request*, ejecuta:
   - `npm run lint` (sin errores TypeScript).
   - `npm test` (pruebas del servidor, y que los guiones de QA estén al día).
   - `npm run build` (compilación limpia).
   - `npm run test:e2e` (los guiones de QA en un navegador).
   - Prueba manual del flujo afectado y verifica que no se incluyeron claves ni datos personales reales.
4. Incluye en la descripción del PR: problema que resuelve, qué cambia para el usuario final y cómo probarlo.
5. Confirma que tu aporte se entrega bajo la licencia **[MITNC-1.0](https://github.com/the-shop/mitnc)** respetando las atribuciones de **entusideas.com**.

### Si cambias la aplicación, cambia su guion

Cada recorrido de la web tiene un guion en [`docs/qa/`](qa/README.md) y una prueba que lo ejecuta en un navegador. **Quien cambia la app actualiza el guion y su prueba en el mismo *pull request*.** Si agregas una página, un enlace directo o una pestaña, `npm test` falla hasta que un guion la cubra o quede anotada como pendiente con su motivo.

Si las pruebas no pasan, el cambio no se aprueba. No se saltan ni se debilitan: si fallan por un error de la app, se arregla la app.

### Ideas prioritarias donde buscamos ayuda

- **Base de datos**: pasar los archivos JSON a una base de datos manteniendo la misma interfaz de cada módulo.
- **Modo sin conexión (PWA)**: la consulta funciona con lo cargado antes. Los pedidos y reportes sin confirmar se guardan cifrados en IndexedDB y no vencen: solo se borran al confirmar la entrega o si la persona los borra. Los reintentos requieren la página abierta. El código de un envío entregado queda hasta que la persona pulsa «Ya lo anoté». El servidor reconoce la clave de cada envío sin límite de tiempo, también si el pedido ya se borró. Los registros de la versión anterior (base `ayudaec-pendientes`, versión 1) se cifran al abrir y se envían igual.
- **Accesibilidad y lenguas del Ecuador**: mejora continua con lectores de pantalla y futuras traducciones comunitarias (ej. kichwa).
- **Conectores comunitarios**: plantillas listas para importar en n8n, Telegram bots informativos de solo lectura y capas GIS cantonales.
- **Pruebas automatizadas**: más guiones para las herramientas técnicas del panel (IA, permisos sin conexión, red entre entidades) y para otros navegadores.

---

## 10. Código de conducta cívico y contacto

- Prioriza la exactitud sobre la velocidad: en una emergencia, un rumor confirmado hace más daño que un silencio temporal.
- Trata con respeto a ciudadanos, voluntarios, periodistas y desarrolladores; critica ideas y código, nunca personas.
- Nunca subas fotos de menores, víctimas ni documentos de identidad reales a entornos de prueba o repositorios públicos.
- Para consultas, alianzas con medios/universidades, reportes de seguridad o solicitudes ARCO+: **`info@ayudaecuador.online`**.
- Las vulnerabilidades se reportan en privado, como dice la [política de seguridad](../SECURITY.md), nunca en un issue público.
- Proyecto impulsado y compartido por **[entusideas.com](https://entusideas.com)** bajo licencia **[MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc)**.
