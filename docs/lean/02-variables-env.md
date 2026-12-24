# 02 — Variables de entorno (ENV)

Ningún secreto va en Git ni en el código. Copia `.env.example` a `.env` local o decláralas en Easypanel / plataforma de despliegue.

## Core

- `PORT` (opcional, servidor): puerto HTTP de Express (`3000`).
- `NODE_ENV` (recomendada, servidor): `production` sirve `dist/` estático.
- `APP_URL` (recomendada, servidor): dominio público usado en QR, A2A Card y feeds.
- `DISABLE_HMR` (opcional, servidor): `true` desactiva WebSocket de hot reload detrás de proxies.

## IA

- `GEMINI_API_KEY` (opcional, servidor): triaje asistido; nunca auto-aprueba reportes.

## Seguridad y recibos

- `LOPDP_HMAC_KEY` (recomendada, servidor): 64 hex chars (`openssl rand -hex 32`). Cifra pedidos de ayuda, fotos y solicitudes de derechos; sin ella se guardan en claro. Guarda una copia.
- `LOPDP_HMAC_KEY_ANTERIOR` (opcional, servidor): clave anterior, solo al cambiar `LOPDP_HMAC_KEY`.
- `RECEIPT_SIGNING_KEY` (recomendada, servidor): firma recibos encadenados de voluntarios.
- `LOPDP_DPO_EMAIL` (opcional, servidor): contacto institucional para solicitudes ARCO+.
- `CURATOR_TOKENS` (recomendada, servidor): hashes SHA-256 de tokens de curación (`rol:hash`). Roles: `super_admin`, `coordinator`, `official_media`, `field_reporter`, `center_admin`. Ninguna ruta autoriza con el `actor_role` del cliente; sin esta variable solo funcionan los envíos públicos.
- `SESSION_SECRET` (recomendada, servidor): firma la cookie HttpOnly de sesión. Sin ella, cada reinicio cierra todas las sesiones.
- `AUTHENTIK_ISSUER_URL`, `AUTHENTIK_CLIENT_ID`, `AUTHENTIK_CLIENT_SECRET`, `AUTHENTIK_REDIRECT_URI` (opcionales, servidor): entrada al panel con usuario y contraseña. Sin ellas solo se entra con `CURATOR_TOKENS`.

## Paquidermus, QR e Instatic

- `PAQUIDERMUS_BASE_URL`, `PAQUIDERMUS_NAMESPACE`, `PAQUIDERMUS_MCP_URL`, `PAQUIDERMUS_MCP_TOKEN`, `PAQUIDERMUS_READ_TOKEN`.
- `REDIR_API_URL`, `REDIR_API_KEY` (solo Fase 1, nunca Fase 2).
- `INSTATIC_PUBLIC_URL`, `INSTATIC_PORT` (`3001`), `INSTATIC_STORAGE_PATH` (`/app/storage`).

## Persistencia local

- `PERSISTENCE_DIR` (opcional, servidor): directorio de instantáneas JSON atómicas para donaciones, reportes ciudadanos, editorial, vías, enlaces cortos, fuentes, voluntarios, gobernanza, mensajería, operaciones federadas, ontología, fuentes RSS, apps y claves de Paquidermus y Fase 2. Por defecto `.data` en el directorio de trabajo. Usa una ruta privada, fuera de `public_html`, escribible por el proceso Node.
- `PERSISTENCE_DISABLED` (opcional, servidor): `1` desactiva la persistencia y deja los almacenes solo en memoria.
- `PERSISTENCE_LOCK_HEARTBEAT_MS` (opcional, servidor): intervalo del latido del lock en milisegundos (`5000`, mínimo `100`).
- `PERSISTENCE_LOCK_TTL_MS` (opcional, servidor): tiempo sin latido antes de considerar abandonado el lock (`20000`, mínimo `200`; siempre al menos `2x` el latido).
- `SEAL_DELAY_MS` (opcional, servidor): retardo en milisegundos antes de cifrar instantáneas en claro (`600000`, 10 minutos).

La persistencia toma un lock de escritor único en `.persistence.lock` con PID, host y token. El lock se renueva con un latido, se libera al terminar el proceso y caduca al superar el TTL. En el mismo host también se detecta un PID muerto o reciclado. Un segundo proceso sobre el mismo directorio falla al arrancar e indica quién retiene el lock. En despliegues con el mismo `PERSISTENCE_DIR`, desactiva el despliegue sin corte y detén la instancia anterior antes de arrancar la nueva, o usa un almacén compartido; no acortes el TTL ni el latido.

Los archivos se escriben con permisos `0600` y se reemplazan con rename atómico (temporal + rename). Si una instantánea está dañada se renombra a `.corrupt-<timestamp>` y el servidor arranca con los datos base. Si solo algunos registros de `paquidermus_apps` no se reconocen, se ignoran y se guarda una copia en `paquidermus_apps.descartados-<huella>.json`.

El directorio se crea y ajusta a `0700`; los archivos se escriben con `0600` en un temporal, se sincronizan con `fsync`, se renombran de forma atómica y se sincroniza el directorio. Si una escritura falla, el servidor sigue en memoria y registra el error.

Las instantáneas usan un sobre JSON con `version: 1` y `data`:

- Un JSON dañado se aparta como `<nombre>.json.corrupt-<timestamp>` y el servidor arranca con los datos base.
- Una versión desconocida se aparta como `<nombre>.json.unsupported-v<N>-<timestamp>` y se ignora.
- Si apartar el archivo falla o una lectura falla por otra causa, ese snapshot queda bloqueado y no se sobrescribe.
- Un archivo cifrado con una clave ausente se aparta como `<nombre>.json.otra-clave-<timestamp>` y no se pierde.
- Antes de sobrescribir un snapshot, los registros que la hidratación no pudo conservar se guardan en `<almacen>.descartados-<AAAA-MM-DD>.json` con `version: 1`, `store`, `saved_at` y `entries` (`reason` y `raw`). El archivo del día se anexa sin duplicados por hash, se cifra si `LOPDP_HMAC_KEY` está activo y se escribe de forma atómica. Si no se puede leer o escribir, el snapshot no se sobrescribe y la escritura falla con `DISCARD_BACKUP_FAILED`.
- La hidratación repara fechas secundarias inválidas cuando encuentra una fecha válida en el registro y cuenta las reparaciones en el resumen. Un registro sin fecha recuperable se descarta y se conserva en el archivo de descartados.

La salud pública no expone detalles de persistencia. `GET /api/health` devuelve `{ status, timezone }` y `GET /api/v1/health` devuelve `ok`, `status` y contadores operativos. `status` es `ok` o `degradado`; con persistencia activa pasa a `degradado` si hay snapshots bloqueados, falló la última escritura, hubo un error de lectura o el lock no está tomado.

El detalle completo está en `GET /api/v1/health/persistence`, solo para el equipo: responde 401 sin credencial, 403 con un rol no autorizado y 200 con `status`, `enabled`, `lock_held`, `encryption_enabled`, `blocked_snapshots`, `last_write_ok`, `last_write_at`, `last_write_error`, `last_write_error_at`, `last_read_error` y `last_read_error_at`. La respuesta privada usa `Cache-Control: no-store, private`.

Con `LOPDP_HMAC_KEY` las instantáneas también se cifran (AES-256-GCM). Empieza 10 minutos después del arranque (`SEAL_DELAY_MS`), porque una versión anterior de la app no sabe leerlas y así se puede volver atrás si un despliegue falla. **Pasado ese tiempo, volver a una versión anterior a este cambio deja los datos ilegibles para ella.** Si la clave no corresponde, el archivo se aparta como `.otra-clave-<timestamp>` y no se pierde: pon la clave correcta (o la anterior en `LOPDP_HMAC_KEY_ANTERIOR`, que admite varias separadas por coma), detén la app, devuélvele su nombre y arranca. Guarda una copia de la clave fuera del servidor: sin ella no hay forma de leer los datos.

Las pruebas solo activan la persistencia si pasan `PERSISTENCE_DIR`.

Consulta el catálogo vivo en `GET /api/v1/meta/env`.
