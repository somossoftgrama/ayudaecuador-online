# CI/CD: revisar y publicar solo

## Qué hace

| Cuándo | Qué pasa |
|---|---|
| En cada pull request | Revisa tipos, pruebas y compilación. Ejecuta los [guiones de QA](qa/README.md) en un navegador. Construye Docker, lo arranca y comprueba que responde. |
| Al fusionar a `main` | Repite lo anterior. Si `DEPLOY_MODE` está definida, publica la imagen en GHCR y la despliega. |

**Sin `DEPLOY_MODE` no se publica ni se despliega nada.** Los pull requests nunca ven los secretos.

Si una prueba de navegador falla, no se publica ni se despliega. En la página de esa ejecución, abajo, queda durante 7 días el archivo `pruebas-navegador` con las capturas y trazas. Todos sus datos son inventados.

## Encenderlo (lo hace el dueño, una vez)

Entra al servidor, instala [gh](https://cli.github.com) y corre `gh auth login`. Luego sigue **una** opción.

### Opción A: servidor con Docker Compose

En la carpeta donde ya corre la app (la que tiene `.env`):

```bash
bash scripts/subir-secretos.sh ssh IP_DEL_SERVIDOR
gh variable set DEPLOY_MODE --repo vikingux/ayudaecuador-online --body ssh
gh workflow run ci.yml --repo vikingux/ayudaecuador-online
```

- El script sube el `.env` completo y crea una llave SSH solo para esto. No muestra ningún valor.
- `CURATOR_TOKENS` y `SESSION_SECRET` deben tener valor, o el script se detiene.
- Usa la **misma carpeta** de siempre: Docker nombra los volúmenes según ella.
- Si SSH no usa el puerto 22: `SSH_PORT=2222 bash scripts/subir-secretos.sh ssh IP_DEL_SERVIDOR`.
- El despliegue reemplaza `docker-compose.yml` (deja una copia `.anterior`). Pon tus ajustes propios en `docker-compose.override.yml`, que no se toca.
- Si la versión nueva no arranca, el servidor vuelve a la anterior.
- Con `LOPDP_HMAC_KEY`, los pedidos nuevos se guardan cifrados y los antiguos se cifran 10 minutos después de arrancar. Una versión anterior a este cambio no puede leerlos: si necesitas volver a una, saca antes un respaldo y no la uses con esa carpeta.

Desde entonces, el `.env` que manda es el de GitHub. Para cambiarlo, edita el del servidor y corre el script otra vez.

#### Primer despliegue con datos

Antes los datos vivían dentro del contenedor. Si el despliegue los encuentra, los copia a `datos-antes-del-primer-despliegue/`, **no reemplaza nada** y se detiene. Para seguir:

1. Detén la app un momento, para que nadie guarde algo nuevo: `docker stop ayudaecuador-backend`.
2. Corre de nuevo el despliegue. Volverá a detenerse, con una copia ya completa.
3. Pasa la copia más reciente a los volúmenes. Pega el bloque completo:

   ```bash
   cd datos-antes-del-primer-despliegue
   proyecto=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' ayudaecuador-backend)
   pasar() { # tipo volumen
     copia=$(ls -d "$1"-* 2>/dev/null | tail -n 1)
     [ -n "$copia" ] || return 0
     tar -c -C "$copia" . | docker run --rm -i -v "${proyecto}_$2:/a" alpine sh -c 'tar -x -C /a && chown -R 1000:1000 /a' && echo "Copiado: $copia"
   }
   [ -n "$proyecto" ] && pasar data ayudaecuador_data && pasar uploads private_uploads && touch .revisado && echo LISTO
   ```

   Si no dice `LISTO`, no sigas: algo no se copió. El aviso de que el volumen «was not created by Docker Compose» es normal.
4. Corre el despliegue otra vez y revisa que los datos estén. Después borra la carpeta: contiene datos personales. Si ese despliegue falla, la versión anterior vuelve con sus datos; empieza otra vez desde el paso 1.

### Opción B: Easypanel

Las variables se quedan en Easypanel; GitHub solo guarda la URL de despliegue.

1. En Easypanel, monta **dos volúmenes** antes de nada: `/var/lib/ayudaecuador/data` y `/app/data/uploads`. Sin ellos, cada despliegue borra los datos. Si ya hay datos en `/app/.data`, cópialos primero.
2. Enciende la publicación y genera la primera imagen:

   ```bash
   bash scripts/subir-secretos.sh easypanel
   gh variable set DEPLOY_MODE --repo vikingux/ayudaecuador-online --body easypanel
   gh workflow run ci.yml --repo vikingux/ayudaecuador-online
   ```

3. Apunta el servicio a `ghcr.io/vikingux/ayudaecuador-online:produccion`. Haz público el paquete en GitHub o dale a Easypanel una credencial de lectura.
4. Apaga el despliegue automático desde GitHub en Easypanel, si lo tenías, para no publicar dos veces.

Con Easypanel la vuelta atrás es manual, desde su panel.

#### Escritor único y despliegues solapados en Easypanel

La persistencia usa un lock de escritor único sobre `PERSISTENCE_DIR`. Easypanel puede arrancar la instancia nueva antes de detener la anterior. Si ambas comparten el mismo volumen, la nueva falla al arrancar porque el lock sigue tomado. Para que el despliegue funcione:

- Desactiva el despliegue sin corte y detén primero la instancia anterior; luego arranca la nueva, o
- Usa un almacén compartido que admita varios escritores, como una base de datos. Los snapshots JSON actuales no lo admiten.

No acortes `PERSISTENCE_LOCK_TTL_MS` ni `PERSISTENCE_LOCK_HEARTBEAT_MS` para acelerar la recuperación: el TTL debe seguir siendo al menos el doble del latido. Si un proceso muere sin liberar el lock, espera a que caduque (20 s con los valores por defecto) antes de arrancar otro.

## Proteger `main` (lo hace el dueño, una vez)

Sin esto, las revisiones avisan pero no impiden fusionar. Además, quien pueda subir a `main` puede publicar en el sitio y usar los secretos.

Las revisiones salen en la lista de GitHub después de ejecutarse una vez, así que primero abre un pull request con este archivo `ci.yml`.

1. Abre <https://github.com/vikingux/ayudaecuador-online/settings/branches> y pulsa **Add classic branch protection rule**. Si ya hay una regla para `main`, edítala.
2. En **Branch name pattern** escribe `main`.
3. Marca **Require a pull request before merging**.
4. Marca **Require status checks to pass before merging** y, dentro, **Require branches to be up to date before merging**.
5. En el buscador de revisiones agrega estas tres, con el nombre exacto:
   - `Tipos, pruebas y compilación`
   - `Pruebas en navegador`
   - `Docker compila y arranca`
6. Marca **Do not allow bypassing the above settings**, para que valga también para administradores.
7. No marques **Allow force pushes** ni **Allow deletions**. Pulsa **Create**.

Para comprobarlo, abre un pull request con una prueba rota: el botón de fusionar debe quedar bloqueado.

Si cambias el `name` de uno de esos trabajos en `ci.yml`, cámbialo también en la regla. Si no, GitHub espera una revisión que nunca llega.

## Apagarlo

```bash
gh variable delete DEPLOY_MODE --repo vikingux/ayudaecuador-online
```
