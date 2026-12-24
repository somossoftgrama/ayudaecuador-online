# 09 — Producción agnóstica con Docker (baremetal o VPS)

Si no usas Easypanel, puedes desplegar la misma pila con los archivos de la raíz:

- `Dockerfile`: imagen multi-etapa Node 22 Alpine, usuario no root `node`, empaqueta `server.ts` a `dist/server.mjs` y verifica `/api/v1/health`. Crea `/var/lib/ayudaecuador/data` para la persistencia local.
- `docker-compose.yml`: levanta `backend` (3000) con volumen `ayudaecuador_data` en `/var/lib/ayudaecuador/data`, `instatic` (3001) con volumen `/app/storage` y perfil opcional `proxy` con Caddy HTTPS automático.
- `Caddyfile.example` — configuración base de proxy inverso.
- El servidor ya comprime la web y las listas públicas (`server/fastDelivery.ts`), así que llegan ligeras aunque el proxy no comprima.

## Comprobar la imagen local

- La imagen usa `bun.lock` al instalar dependencias y ejecuta Node en producción. Copia el servidor a `/app/server.mjs`, junto al directorio público `/app/dist`.
- Ejecuta `sh tests/docker-smoke.sh` desde la raíz para construir y probar un contenedor sin publicar puertos. Comprueba la portada, el JavaScript, el manifiesto, la API y los documentos. El contenedor se elimina al terminar.
- Docker y Compose comprueban tanto la portada como la API.
- Para conservar las instantáneas al reemplazar el contenedor, monta un volumen en `PERSISTENCE_DIR` o, si la variable está vacía, en `/app/.data`. El usuario `node` debe tener permiso de escritura. La construcción excluye las instantáneas locales.

## Arranque mínimo

```bash
cp .env.example .env
docker compose up -d --build
```

Con proxy TLS automático:

```bash
docker compose --profile proxy up -d --build
```

## Salud y datos abiertos

- `GET /api/v1/health` (usado por `HEALTHCHECK` de Docker): devuelve `ok`, `status` (`ok` o `degradado`) y contadores operativos, sin detalles de persistencia.
- `GET /api/health`: devuelve solo `{ status, timezone }`, también sin detalles de persistencia.
- `GET /api/v1/health/persistence`: detalle completo solo para el equipo. Responde 401 sin credencial, 403 con un rol no autorizado y 200 con `lock_held`, `encryption_enabled`, `blocked_snapshots`, último resultado o error de escritura y último error de lectura.
- `GET /api/v1/public/centers.lnd` y `/api/v1/public/offline-pack.lnd` (perfil `lnd-1.1`, hashes SHA-256 completos de 64 hex, IDs sin `/`).
- Sin telemetría de terceros ni datos de ejemplo.

## Persistencia y respaldos

La app guarda donaciones, reportes ciudadanos, emergencias, vías, verificaciones, enlaces cortos, fuentes, voluntarios, gobernanza, mensajería, operaciones federadas, ontología, fuentes RSS, apps y claves de Paquidermus y Fase 2 en snapshots JSON dentro de `PERSISTENCE_DIR`. En Docker Compose la ruta es `/var/lib/ayudaecuador/data` y está montada en el volumen `ayudaecuador_data`.

- No uses `docker compose down -v` en producción: borra el volumen y con él los datos.
- Las fotos y los pedidos de ayuda van aparte, en `UPLOADS_DIR` (volumen `private_uploads`). Respalda las dos carpetas con regularidad:

  ```bash
  umask 077
  docker exec ayudaecuador-backend tar czf - -C / var/lib/ayudaecuador/data app/data/uploads > "ayudaecuador-$(date +%F).tgz"
  tar tzf "ayudaecuador-$(date +%F).tgz" | head   # comprueba que no esté vacía
  ```

- La copia tiene datos personales: guárdala en otro equipo y en privado. Guarda aparte `LOPDP_HMAC_KEY` y `PHASE2_CONTACT_KEY`; sin ellas, lo cifrado no se puede leer.
- Define `LOPDP_HMAC_KEY`, `RECEIPT_SIGNING_KEY` y `PHASE2_CONTACT_KEY` estables antes de activar la persistencia en producción. Si faltan, los contactos cifrados y las firmas de recibos no sobreviven a un reinicio.
- El backend está pensado para una sola instancia o réplica mientras use snapshots completos. No compartas `PERSISTENCE_DIR` entre procesos: el lock de escritor único hace fallar a la segunda instancia al arrancar. En un despliegue con este volumen, desactiva el despliegue sin corte y detén la instancia anterior antes de arrancar la nueva, o migra a un almacén compartido que admita varios escritores; no acortes `PERSISTENCE_LOCK_TTL_MS` ni `PERSISTENCE_LOCK_HEARTBEAT_MS`.
- El directorio se crea y ajusta a `0700`; los archivos quedan en `0600`. Cada escritura usa un temporal, `fsync`, renombrado atómico y sincronización del directorio. Si una escritura falla, el servidor sigue en memoria y registra el error.
- El lock `.persistence.lock` guarda PID, host y token, se renueva con un latido y se libera al detener el proceso. Si el contenedor muere sin liberarlo, caduca al superar `PERSISTENCE_LOCK_TTL_MS` (20 s por defecto; configurable junto con `PERSISTENCE_LOCK_HEARTBEAT_MS`). En el mismo host también se detecta un PID muerto o reciclado.
- Al leer, una instantánea con JSON dañado se aparta como `.corrupt-<timestamp>`; una versión desconocida como `.unsupported-v<N>-<timestamp>`; y una cifrada con otra clave como `.otra-clave-<timestamp>`. Si el archivo no se puede apartar o la lectura falla por otra causa, ese snapshot queda bloqueado y no se sobrescribe.
- Antes de sobrescribir un snapshot, los registros que la hidratación no pudo conservar se guardan en `<almacen>.descartados-<AAAA-MM-DD>.json` (versión 1, `store`, `saved_at`, `entries` con `reason` y `raw`). Se anexa sin duplicados por hash, se cifra si hay clave activa y se escribe de forma atómica. Si el archivo de descartados no se puede leer o escribir, no se sobrescribe el snapshot y la escritura falla con `DISCARD_BACKUP_FAILED`.
- La hidratación repara fechas secundarias inválidas cuando hay una fecha válida en el registro y registra cuántas reparó. Los registros sin fecha recuperable se descartan y quedan en el archivo de descartados.
- Revisa el detalle privado `GET /api/v1/health/persistence` (credencial del equipo) antes de reiniciar si hubo un fallo de disco: incluye `status`, `lock_held`, `encryption_enabled`, `blocked_snapshots` y los últimos errores de escritura y lectura. Las rutas públicas `/api/health` y `/api/v1/health` solo muestran `status` (`ok` o `degradado`) y contadores.
