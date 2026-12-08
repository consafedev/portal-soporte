# Operación y despliegue — Debian + Cloudflare Tunnel

**Versión:** 0.7 · **Estado:** `soporte.consafedev.qzz.io` publicado por `consafedev-root`; servicios de origen solo en loopback; EN_REVISION, no certificado como producción plena · **Revisado:** 2026-11-20.
**Alcance:** preparar la instalación del núcleo PS-003 en el Debian inventariado sin afectar otras aplicaciones, bases, túneles ni hostnames.

## 1. Decisiones de publicación

- Cloudflare se limita a DNS, proxy HTTPS y Cloudflare Tunnel. **Cloudflare Access queda excluido**; el login del portal es el único mecanismo de autenticación de usuarios.
- Se reutilizará exclusivamente el túnel existente `consafedev-root`, administrado por archivo local. No se creará ni modificará otro túnel.
- El origen público `soporte.consafedev.qzz.io` quedó publicado el 2026-11-20 tras autorización expresa; la evidencia y rollback están en la sección 9.
- No se requiere Nginx como proxy nuevo: Cloudflare Tunnel apuntará al servidor privado de Next.js. Next.js reenviará `/api/v1/*` al listener privado de Fastify mediante el rewrite same-origin existente.
- El API no tendrá una regla de túnel ni un listener público. PostgreSQL del Portal se usa por `127.0.0.1` en el mismo host; ese salto queda dentro del límite local del servidor y no requiere TLS TCP. Todo destino PostgreSQL remoto conserva TLS con validación estricta de certificado.

```text
Navegador (HTTPS)
  -> DNS/proxy TLS de Cloudflare
  -> túnel existente consafedev-root
  -> soporte.consafedev.qzz.io -> 127.0.0.1:18840 (Next.js)
       -> /api/v1/* same-origin -> 127.0.0.1:18841 (Fastify privado)
            -> PostgreSQL local, BD portal_soporte, rol portal_app
```

La ruta de aplicación no expondrá el puerto del API, PostgreSQL, secretos ni trazas técnicas. No se conectará a bases MySQL de clientes en esta etapa.

## 2. Estado del inventario de solo lectura — corte inicial 2026-11-19

El inventario autenticado del 2026-11-19 identificó Debian 12 (`serverAlcazar`), PostgreSQL 15.20, clúster `15/main` y Node del sistema 20.20.0. El proyecto exige Node 24.22.3 según `.node-version`; cualquier runtime futuro del portal deberá instalarse de forma aislada y fijada, sin cambiar `/usr/bin/node` ni las aplicaciones existentes.

En la captura inicial de listeners, `18840` y `18841` estaban libres; después se reservaron para los dos servicios nuevos del Portal, cada uno enlazado exclusivamente a `127.0.0.1`. PostgreSQL escucha en las interfaces preexistentes: esa exposición se mantiene como riesgo separado y no se cambió. No se identificó una tarea programada de respaldo PostgreSQL; el 2026-11-20 se generó un respaldo cifrado manual y se verificó una restauración aislada. La frecuencia programada sigue sin definir.

La captura previa a la publicación de `consafedev-root` se tomó desde `/etc/cloudflared/config-consafedev.yml` y contenía, en este orden:

1. `consafedev.qzz.io` → `http://127.0.0.1:3002`
2. `renios.consafedev.qzz.io` → `http://127.0.0.1:18804`
3. catch-all → `http_status:404`

Durante ese corte inicial `soporte.consafedev.qzz.io` no resolvía por DNS y coincidía con el catch-all. Esa observación quedó superada el 2026-11-20 por la publicación documentada en la sección 9. El servidor contiene otros túneles y aplicaciones activas que quedan fuera de alcance.

## 3. Instalación interna vigente

> Esta sección conserva el corte histórico del 2026-11-20. El release vigente después de PS-005 está registrado en §10; los datos de release, migraciones y rollback de esta sección quedaron superados por ese registro.

El 2026-11-20 se activó el merge de `main` SHA `42f4fd50428ef15fc3334f09eef8dd2c0d05408e`, con `NODE_ENV=production` y el origen HTTPS canónico configurados. El hostname está publicado a través del túnel autorizado; web, API y PostgreSQL mantienen listeners/conexiones locales. El release anterior `c86af469bdb8f9d10a940ecce29d0e64110a1a57` se conserva para rollback. La publicación funcional no certifica preparación productiva plena.

| Recurso | Configuración efectiva | Límite de aislamiento |
|---|---|---|
| Usuario Linux `portal-soporte` | Cuenta de servicio sin privilegios administrativos ni shell interactivo; unidades ejecutadas con esta identidad | No reutiliza usuarios existentes |
| Runtime | Node `24.22.3` en `/opt/portal-soporte/runtime/24.22.3` | Runtime aislado; Node global existente no se cambió |
| Release | `/opt/portal-soporte/releases/42f4fd50428ef15fc3334f09eef8dd2c0d05408e`; `current` apunta a este release | Artefactos versionados; el código fuente empaquetado se conserva en `/var/lib/portal-soporte/build-source-42f4fd50428ef15fc3334f09eef8dd2c0d05408e` |
| Web | `127.0.0.1:18840`, Next.js optimizado, `NODE_ENV=production` | Solo loopback; sin ruta de túnel |
| API | `127.0.0.1:18841`, Fastify, `NODE_ENV=production`, `portal_app` → `portal_soporte` por loopback | Solo loopback; sin rol migrator en runtime; no se ejecutó DDL/migración |
| PostgreSQL | BD `portal_soporte`, rol `portal_app`, esquema `portal` | Runtime no usa roles de migración. No se ejecutó DDL ni migración en esta instalación |
| Secretos runtime | `/etc/portal-soporte/api.env` y `web.env`, propietario `root:portal-soporte`, modo `0640`; directorio `root:portal-soporte`, modo `0750` | Fuera del repositorio y de los releases; ningún valor se reproduce aquí |
| Unidades | `portal-soporte-api.service` y `portal-soporte-web.service`, habilitadas y activas | Unidades propias; sin dependencias de parada de otros servicios |

Las unidades usan un release versionado en `WorkingDirectory`/`ExecStart` para conservar la detección de ejecución directa de Fastify, `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `UMask=0077` y permisos de escritura restringidos. El proceso de actualización y rollback modifica únicamente las dos unidades del Portal.

Configuración efectiva actual, sin valores secretos:

- Origen canónico: `https://soporte.consafedev.qzz.io`; API interna: `http://127.0.0.1:18841`; login y API comparten origen a través del rewrite de Next.js.
- `TRUSTED_PROXY_CIDRS=127.0.0.1/32` y `TRUSTED_EDGE_PROXY_CIDRS=127.0.0.1/32`; la aplicación valida el `Host` canónico, sanea aliases reenviados y solo acepta datos de proxy del peer de loopback configurado.
- SMTP no configurado; recuperación/verificación de correo no está operativa.
- Las cookies de producción usan prefijo `__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` y omiten `Domain`. La verificación externa de HTTPS, `/login`, CSRF, login/logout ADMIN y soporte con 403 autenticado está registrada en WORKLOG y en la sección 9.
- Las credenciales persistentes de runtime se mantienen bajo `/etc/portal-soporte`; se retiraron las copias temporales local/remota del DSN usadas durante el instalador. La custodia local permanece en `.env.infra-001.local`, ignorado por Git y con ACL limitada a la cuenta propietaria y SYSTEM. No se imprimieron ni registraron secretos.

### Entorno HTTPS configurado para la ruta prevista

Los valores no secretos se aplicaron a los archivos de entorno existentes, preservando sus credenciales, y se verificaron en los procesos reiniciados:

| Servicio | Parámetros no secretos configurados |
|---|---|
| API Fastify | `NODE_ENV=production`, `PUBLIC_APP_ORIGIN=https://soporte.consafedev.qzz.io`, `API_INTERNAL_ORIGIN=http://127.0.0.1:18841`, `TRUSTED_PROXY_CIDRS=127.0.0.1/32` |
| Web Next.js | `NODE_ENV=production`, `PUBLIC_APP_ORIGIN=https://soporte.consafedev.qzz.io`, `API_INTERNAL_ORIGIN=http://127.0.0.1:18841`, `WEB_LISTEN_HOST=127.0.0.1`, `TRUSTED_EDGE_PROXY_CIDRS=127.0.0.1/32` |

La frontera externa prevista es `cloudflared` conectando al listener web por loopback. La aplicación compara `Host` con el origen HTTPS configurado, elimina `Forwarded`, `X-Forwarded-Proto`, `X-Forwarded-Host` y aliases de IP recibidos, y solo deriva una IP de `X-Forwarded-For` cuando el peer TCP pertenece al CIDR loopback explícito. El rewrite de Next.js conserva `/api/v1/*` same-origin. Fastify confía únicamente en loopback; CSRF y enlaces usan el origen canónico fijo, no valores reenviados. Se probaron localmente `Host` falsificado (400), escritura sin CSRF (403), `/login` (200), `/api/v1/auth/csrf` same-origin (200) y los atributos de su cookie sin registrar el valor del token.

Cloudflare documenta que [`X-Forwarded-Proto`](https://developers.cloudflare.com/fundamentals/reference/http-headers/) refleja el protocolo del visitante y se sobrescribe en su proxy; esta aplicación no lo necesita ni lo usa para decidir seguridad. Cloudflare envía `X-Forwarded-For` con la IP de visitante cuando no había una cadena previa y agrega saltos de proxy cuando sí la había. La sanitización local recorre la cadena desde el peer conocido, con máximo de 16 saltos y sin confiar en cabeceras de IP alternativas. La opción Tunnel [`httpHostHeader`](https://developers.cloudflare.com/tunnel/configuration/) solo se añadirá si la prueba real de origin demuestra que el Host público no se conserva.

El orden de arranque es API y luego web. Ambos servicios están `active`/`enabled`; las consultas de estado, puertos y HTTP no escribieron en PostgreSQL. No se habilitó un proxy confiable amplio ni se modificó configuración global.

## 4. Plan de Cloudflare — preparación histórica y ejecución registrada en §9

El procedimiento siguiente se conserva como evidencia del cambio autorizado. La edición y validación ya se ejecutaron el 2026-11-20; véase la sección 9 para el respaldo, diff, prueba externa y rollback actual.

La edición propuesta de `/etc/cloudflared/config-consafedev.yml` agrega una sola regla, antes del catch-all:

```yaml
  - hostname: soporte.consafedev.qzz.io
    service: http://127.0.0.1:18840
```

El bloque se insertará después de las reglas existentes de `consafedev.qzz.io` y `renios.consafedev.qzz.io`, sin cambiar, reordenar ni reformatear sus destinos; el catch-all permanece al final. La propuesta no altera `/etc/cloudflared/config.yml`, `config-xmlclean.yml`, otros servicios `cloudflared-*`, ni túneles `soporte`, `xml-cleaner-tunnel` o `zammad`.

Antes de pedir autorización de aplicación se presentará el diff real contra el archivo vigente y se comprobará que contiene exclusivamente la nueva regla. La ventana aprobada incluirá:

1. Confirmar nuevamente identidad del host, estado de la unidad `cloudflared-consafedev.service`, listeners y ausencia de conflicto DNS.
2. Respaldar el archivo a una ruta nueva con propietario/permisos conservados y registrar hashes previo y posterior; no copiar ni mostrar el contenido de credenciales del túnel.
3. Validar la configuración candidata con `cloudflared tunnel --config <ruta> ingress validate` y simular el match del hostname nuevo y de los dos actuales.
4. Solicitar aprobación antes de escribir el archivo, reiniciar `cloudflared-consafedev.service` o crear el registro DNS.
5. Después de una aprobación, aplicar solo el cambio revisado y verificar que las dos rutas existentes conservan orden, hostname y destino, que la tercera ruta coincide con el nuevo puerto y que los otros dos túneles/unidades siguen activos.

No se reiniciará `cloudflared.service`, `cloudflared-xmlclean.service`, ni ningún otro servicio. No se habilitará Cloudflare Access.

### Evidencia de preparación (2026-11-19, solo lectura; superada por §9)

- La ruta efectiva revisada fue `/etc/cloudflared/config-consafedev.yml`. Las reglas existentes conservan el orden `consafedev.qzz.io` → `127.0.0.1:3002`, `renios.consafedev.qzz.io` → `127.0.0.1:18804` y catch-all `http_status:404`.
- La configuración activa validó correctamente con `cloudflared tunnel ingress validate`. Una configuración candidata que agrega únicamente `soporte.consafedev.qzz.io` → `http://127.0.0.1:18840` antes del catch-all también validó y dejó las dos rutas preexistentes en el mismo orden.
- La consulta DNS del hostname nuevo devolvió `NXDOMAIN`; no existe un registro que lo publique. No se escribió ni respaldó configuración, no se recargó cloudflared y no se creó DNS.
- La regla actualmente coincidente para el hostname nuevo es el catch-all 404. La ruta permanece solo como propuesta y no se pide autorización para aplicarla hasta resolver las puertas de seguridad siguientes.

## 5. Validación de publicación y riesgos pendientes

El Portal usa el merge `42f4fd50428ef15fc3334f09eef8dd2c0d05408e`; Node 24.22.3 y PostgreSQL 15.20 permanecen aislados del Node global y de otras bases. Las dos unidades propias reportan `active`, `ExecMainStatus=0`, `User/Group=portal-soporte`, `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=yes` y `UMask=0077`. Los listeners observados son exclusivamente `127.0.0.1:18840` y `127.0.0.1:18841`. El proceso API apunta a `portal_soporte` con usuario `portal_app` por loopback. Una consulta de sesión con token sintético inválido devolvió 401 sin crear usuarios, sesiones ni cambios en la base. No se ejecutó DDL ni migración en la base permanente.

La validación más reciente antes del merge registró: unitarias 26 archivos/227 pruebas PASS con máximo dos workers concurrentes; integración remota aislada en `portal_soporte_test` 6 archivos/55 pruebas PASS; E2E remotas 9/9 PASS con un worker. Las pruebas incluyen ADMIN, SUPPORT con 403, cambio de contraseña y revocación, altas directas y correo deshabilitado. En esa revisión también pasaron lint, typecheck, build, `check:secrets`, `check:dependencies:ci`, auditoría de producción y `format:check`; `audit --prod` no reportó vulnerabilidades conocidas y el gate de dependencias conserva un hallazgo moderado de desarrollo. `@sinclair/typebox@0.34.52` está declarada directamente en `apps/api`. El build requiere `API_INTERNAL_ORIGIN`; se compiló con `http://127.0.0.1:18841` en el entorno temporal del proceso, sin guardar el valor en archivos. En la verificación posterior, `format:check` sobre el checkout Windows marcó 44 archivos; la configuración Git global `core.autocrlf=true` convierte los blobs LF a CRLF pese a `.prettierrc.json` fijar LF. La revisión de contenido Git con Prettier cubrió 139 blobs versionados y no encontró diferencias; no se reescribió código.

La conectividad productiva del Portal es TCP `127.0.0.1:5432/portal_soporte` bajo `portal_app`; el cliente omite TLS únicamente para loopback local y exige TLS validado en destinos remotos. PostgreSQL anuncia TLS mínimo 1.2 y escucha en las interfaces existentes. UFW sigue permitiendo `5432/tcp` desde cualquier origen IPv4 e IPv6. El propietario decidió mantener las reglas actuales para esta etapa y acepta el riesgo; no se modificaron. El riesgo está documentado, pero no bloquea la ruta web autorizada.

Por AP-013, no se implementará MFA para ADMIN ni SUPPORT; el propietario acepta el riesgo de un factor. No hay MFA funcional que se presente como activo. SMTP no está configurado; alta y restablecimiento directos quedan a cargo de ADMIN, y verificación/recuperación por correo permanecen explícitamente deshabilitadas. El propietario verificó login/logout ADMIN y una sesión SUPPORT controlada; esta última recibió 403 en `GET /api/v1/admin/users`. No se creó una cuenta de prueba productiva.

La ruta pública se activó el 2026-11-20. Siguen pendientes de verificación o mitigación, sin suspender la publicación autorizada:

1. Mantener explícito el riesgo aceptado de ADMIN y SUPPORT autenticados con un factor. MFA no es puerta de este release ni está autorizado para implementación.
2. Mantener bloqueadas las funciones que requieren correo mientras SMTP no exista; no registrar entregas simuladas.
3. Respaldo cifrado y restore aislado: ejecutados y verificados; la base de restauración fue eliminada tras verificar identidad exacta y cero sesiones. El artefacto y su custodia siguen según `docs/operations/POSTGRES_BACKUP_POLICY.md`; falta respaldar la clave de recuperación en un gestor independiente.
4. PostgreSQL escucha en `*`; UFW permite 5432 desde cualquier origen IPv4/IPv6. La regla HBA remota observada autoriza `10.18.170.0/24` con SCRAM y el runtime del Portal usa loopback. El propietario decidió el 2026-11-20 mantener las reglas actuales; no se añadirá una regla de subred ni se retirarán las reglas `Anywhere`. La exposición queda como riesgo aceptado para esta etapa.
5. El release está en modo producción con origen `https://soporte.consafedev.qzz.io`, cookies `__Host-` `Secure`, `HttpOnly` y `SameSite=Strict`, proxy explícito `127.0.0.1/32`, rechazo de Host falsificado y protección CSRF. El propietario completó login/logout ADMIN y login SUPPORT; la sesión SUPPORT recibió 403 al consultar usuarios administrativos.
6. Revisar rotación/custodia de credenciales de servicio fuera de Git; no registrar valores. Las variables actuales permanecen fuera del repositorio y sus rutas usan permisos restringidos.
7. Las pruebas unitarias, integración PostgreSQL aislada y E2E cubren ADMIN, SUPPORT 403, cambio de contraseña, logout/revocación, rate limits, correo inactivo y roles. No se ejecutaron pruebas destructivas, migraciones ni escrituras de usuarios sobre la base permanente.
8. Mantener SMTP y funciones dependientes del correo deshabilitadas; ADMIN gestiona altas y restablecimientos directos mientras no exista SMTP real.
9. Revisar el hallazgo moderado de `esbuild` y mantener el riesgo temporal de `picomatch` según `docs/operations/DEPENDENCY_SECURITY.md` (revisión 2026-12-10 UTC; vencimiento 2026-12-17 UTC).

La publicación HTTPS está activa, pero no equivale a certificar preparación productiva plena. No se configuró Cloudflare Access.

### Respaldo cifrado y restauración de verificación (2026-11-20)

El propietario autorizó exclusivamente `portal_soporte_restore_verify_20261119`. La identidad del host se verificó; ejecuta Debian 12, PostgreSQL 15.20, clúster `15/main`. Antes de crearla el nombre estaba ausente; luego se creó con `template0`, UTF8 y locale `es_MX.UTF-8`. No se creó ningún rol ni se modificó ACL global.

SQL aplicado únicamente a la base temporal:

```sql
CREATE DATABASE portal_soporte_restore_verify_20261119
  WITH OWNER = postgres TEMPLATE = template0 ENCODING = 'UTF8'
  LC_COLLATE = 'es_MX.UTF-8' LC_CTYPE = 'es_MX.UTF-8';
REVOKE ALL PRIVILEGES ON DATABASE portal_soporte_restore_verify_20261119 FROM PUBLIC;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE portal_soporte_restore_verify_20261119 TO portal_migrator;
```

Después de conectarse a esa base como `postgres`, crear solo el esquema de destino:

```sql
CREATE SCHEMA portal AUTHORIZATION portal_migrator;
```

Se comprobó que `PUBLIC` y `portal_app` no tienen `CONNECT`; solo `portal_migrator` recibió `CONNECT`, `CREATE` y `TEMPORARY` en la base temporal. Los roles del Portal mantienen desactivados `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION` y `BYPASSRLS`. El esquema `portal` se creó con propietario `portal_migrator`; `pg_restore --schema=portal --no-owner --no-acl` no restauró roles, ACL ni otros esquemas. El primer intento reveló que `--schema` omite el objeto de creación del esquema; se corrigió precreándolo vacío y el restore final terminó con código 0.

El respaldo consistente fue producido en flujo directo desde `pg_dump` a GnuPG AES-256, sin dump en claro persistente. Rutas exactas, custodia DPAPI, fecha, tamaño y SHA-256 constan en el manifiesto local, fuera del repositorio; las copias cifradas local y remota coincidieron (4,996 bytes). La apertura DPAPI con la cuenta propietaria y `pg_restore --list` se comprobaron sin mostrar ni registrar la clave.

La comparación posterior de origen y destino pasó sin imprimir filas ni hashes de contraseñas: 7/7 tablas, 20/20 filas totales, SHA-256 canónico de todas las filas por tabla, 20 definiciones de índices, 24 definiciones de restricciones, ledger de migraciones coincidente y todos los índices válidos. `portal_app` no podía conectar al destino; la aplicación web no se conectó ni se ejecutaron pruebas de autenticación sobre esa copia.

Antes del rollback se revalidaron el nombre/OID exactos, ACL, esquema, inventario y cero sesiones activas. Se eliminó únicamente `portal_soporte_restore_verify_20261119`, sin terminar sesiones. La verificación posterior confirmó la ausencia del destino y que `portal_soporte` y `portal_soporte_test` conservan sus identidades y siguen disponibles. El procedimiento/retención del artefacto está documentado en `docs/operations/POSTGRES_BACKUP_POLICY.md`; retención cifrada con revisión el `2026-12-19`, sin borrado automático.

No se observó una sesión remota activa al momento de la consulta; esto no prueba que otras aplicaciones nunca se conecten. `pg_hba.conf` contiene una regla remota SCRAM para `10.18.170.0/24`, además de loopback. UFW mantiene reglas actuales `5432/tcp ALLOW Anywhere` para IPv4 y IPv6 (números 6 y 11 en la consulta puntual). La propuesta histórica de limitar UFW a `10.18.170.0/24` quedó superada por la decisión del propietario del 2026-11-20 de conservar el perímetro actual; no se aplicó ningún cambio UFW.

## 6. Actualización y rollback aislados

La actualización futura usará un release inmutable y probará build/migraciones en `portal_soporte_test`. No se ejecutan pruebas destructivas ni migraciones sin revisión en `portal_soporte`.

Rollback interno de esta instalación (si se autoriza detener el Portal): detener y deshabilitar únicamente `portal-soporte-web.service` y `portal-soporte-api.service`; conservar `/opt/portal-soporte`, `/etc/portal-soporte`, `/var/lib/portal-soporte` y la BD. No borrar releases ni secretos y no ejecutar comandos sobre servicios ajenos. Para volver de una actualización a este release, ajustar `WorkingDirectory`, `ExecStart` y permisos de escritura de las dos unidades al path versionado `c86af469bdb8f9d10a940ecce29d0e64110a1a57`, ejecutar `systemctl daemon-reload`, iniciar primero API y luego web, y verificar los healthchecks. No hay rollback de esquema necesario para esta instalación: no se ejecutaron migraciones.

Rollback de publicación, únicamente con autorización: retirar solo el registro DNS nuevo y la regla `soporte.consafedev.qzz.io` agregada al túnel `consafedev-root`, restaurar el archivo respaldado si la comparación de rutas confirma que no hubo cambios concurrentes y reiniciar solo `cloudflared-consafedev.service`. Si el archivo difiere del respaldo por cambios ajenos, detenerse y solicitar revisión. No restaurar túneles completos ni revertir hostnames preexistentes.

## 7. Registro de cambios externos

| Elemento | Estado en esta revisión | Evidencia / siguiente control |
|---|---|---|
| Servicios del Portal en Debian | Release `a3980d47c2fac104b856e51eb13e1b99155f5c26` activo; ambas unidades `active` | Listener privado `127.0.0.1:18840/18841`; `/login` y CSRF locales 200, servicios sin reinicios automáticos observados |
| PostgreSQL `portal_soporte` | Migración aditiva 0007 aplicada por `portal_migrator` | Runtime `portal_app`; DML acotado a las dos tablas nuevas, sin `DELETE` y sin privilegios de `CREATE`; `PUBLIC` no recibió ACL |
| Rutas existentes `consafedev` y `renios` | Preservadas | `consafedev.qzz.io` → `127.0.0.1:3002` y `renios.consafedev.qzz.io` → `127.0.0.1:18804`; mantienen su orden y responden por HTTPS |
| Hostname `soporte.consafedev.qzz.io` | Publicado por el túnel autorizado | CNAME al UUID real de `consafedev-root`; HTTPS `/login` y CSRF 200, endpoint admin anónimo 401, escritura sin CSRF 403 |
| Otros túneles y hostnames | Sin cambios | Solo se reinició `cloudflared-consafedev.service`; los PID de `cloudflared.service` y `cloudflared-xmlclean.service` no cambiaron |
| Cloudflare Access | No configurado | Decisión aprobada: excluido |

## 9. Publicación autorizada (2026-11-20)

El propietario autorizó expresamente añadir solo `soporte.consafedev.qzz.io` al túnel `consafedev-root`. La configuración activa `/etc/cloudflared/config-consafedev.yml` conserva primero las reglas preexistentes de `consafedev.qzz.io` y `renios.consafedev.qzz.io`, inserta la regla Portal inmediatamente antes del catch-all 404 y no crea un túnel nuevo. Cloudflare confirmó el UUID `23ca1aed-197f-4a1a-a0c8-2d216c450069`; el CNAME apunta al túnel existente. Cloudflare Access no se configuró.

Antes del cambio se respaldó la configuración en `/etc/cloudflared/config-consafedev.yml.bak.deploy-002.20261120T183846Z` (SHA-256 `5b501292bde431d35398c456b58e9b903bb8f8caaf2264182dac4a7b3db3eace`, modo `0600`). El diff fue exclusivamente:

```diff
  - hostname: soporte.consafedev.qzz.io
    service: http://127.0.0.1:18840
```

`cloudflared tunnel ingress validate` pasó antes y después. La unidad no admite `reload` (`CanReload=no`), por lo que se reinició únicamente `cloudflared-consafedev.service`; las unidades del Portal y los otros túneles conservaron PID y estado activo. La configuración vigente tiene SHA-256 `1227f0a3cf2f54e8b226469c15e53be4f2739d1e23f772f7bd0c154e1980be5e`.

Verificación externa desde Windows: CNAME/A/AAAA resueltos; TLS verificado por `curl` (`ssl_verify_result=0`); `/login` 200, CSRF 200, `/api/v1/admin/users` anónimo 401 y POST logout sin token CSRF 403. La cookie CSRF es `__Host-portal_csrf` con `Secure`, `HttpOnly` y `SameSite=Strict`. `consafedev.qzz.io` respondió 200 y `renios.consafedev.qzz.io` respondió 303, ambos con TLS válido; el redirect de ReniOS termina en 200. El propietario inició y cerró sesión ADMIN desde el navegador; el dashboard mostró el rol Administración. La verificación pública de SUPPORT sigue pendiente de una cuenta controlada. No se cambiaron UFW, PostgreSQL, firewall, DNS de otros nombres, otros túneles o servicios web/API.

Rollback ya preparado: retirar solo el CNAME de `soporte.consafedev.qzz.io`, restaurar el respaldo únicamente si la configuración actual aún coincide con el hash conocido y no hay cambios concurrentes, y reiniciar solo `cloudflared-consafedev.service`. No revertir registros, orden ni servicios existentes.

## 12. PS-007/PS-008 — Release con asignaciones y preview (2026-11-22)

El merge de PR #5 es `a3980d47c2fac104b856e51eb13e1b99155f5c26`; se sincronizó `main` y se creó el release reproducible con SHA de archivo canónico `efe4012509303aab576f14069de68fad0709d760f365d1b422f3a947af68d11c`. El release está activo en `/opt/portal-soporte/releases/a3980d47c2fac104b856e51eb13e1b99155f5c26`; el rollback previo está en `/var/backups/portal-soporte/release-a3980d47c2fac104b856e51eb13e1b99155f5c26-pre-activation`.

La migración 0007 tiene SHA-256 `684e9c7601d3fcb4c002fbd3407bb2d6295b62b405047d668f8a8869b24b2016` y se aplicó solo a `portal_soporte`. Las migraciones 0004–0006 permanecen idénticas. `portal_app` carece de privilegios administrativos y de `CREATE`; las tablas nuevas permiten solo las operaciones DML aprobadas, sin `DELETE`. El respaldo cifrado vigente está en `C:\Users\GLOUU\AppData\Local\PortalSoporte\Backups\ps007_20261122T060847Z\portal_soporte_ps007_20261122T060847Z.dump.gpg`, SHA-256 `85bb9b7af935b9ad2a5ba11d5e25fa9d9a4054b032faf913651ec45c8347a9da`; integridad GPG y catálogo comprobados, restauración completa de esta copia específica NO EJECUTADA.

Después de desplegar y reiniciar únicamente las dos unidades propias, ambas quedaron activas, `/login`/CSRF respondieron 200 y los listeners siguieron en localhost. Las comprobaciones públicas anónimas confirmaron login/CSRF 200 y rutas privadas 401; los hostnames `consafedev.qzz.io` y `renios.consafedev.qzz.io` mantuvieron su respuesta. No hubo cambios de Cloudflare, DNS, UFW, servicios ajenos ni DML en bases de clientes.

La suite en datos sintéticos registró unitarias 340/340, integración PostgreSQL aislada `portal_soporte_test` 91/91 y E2E 19/19. `lint`, typecheck, build, Prettier de los archivos modificados, Secretlint y el control de dependencias sin hallazgos `high`/`critical` pasaron. MySQL/SSH transaccional de esta rama aún no se ejecutó localmente por falta de Docker Engine; se verificará por CI.

Limitación de uso: `portal_soporte` tiene 0 clientes, 0 perfiles, 0 asignaciones y 0 capacidades; la allowlist de destinos está vacía. No se puede completar preview pública mediante un destino conectado hasta disponer de recursos sintéticos autorizados. No se verificó una sesión pública autenticada ADMIN/SUPPORT en este release.

## 8. Fuentes técnicas

- Cloudflare Tunnel, configuración local de ingress: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/
- Next.js, autohospedaje y proxy: https://nextjs.org/docs/app/guides/self-hosting

## 10. Release PS-005 y respaldo/restauración (2026-11-21)

Tras la fusión del PR #4, el release `8f4d4ba6ef88cae3873fff9be7143a95f93f9b07` se construyó desde `main` y quedó activo en Debian 12 (`serverAlcazar`). `/opt/portal-soporte/current` apunta a `/opt/portal-soporte/releases/8f4d4ba6ef88cae3873fff9be7143a95f93f9b07`. La API Fastify y Next.js continúan en sus unidades propias; ambas están activas, con cero reinicios observados y listeners limitados a `127.0.0.1:18841` y `127.0.0.1:18840`. PostgreSQL permanece en `portal_soporte` mediante `portal_app`; el ledger del migrador contiene siete versiones. El proceso de aplicación no ejecuta como `portal_migrator`.

Se verificaron los SHA-256 canónicos antes de migrar: 0004 `4969b8243160b6467f3bc02430d4d57ff9d2f6ef1a31d22d7e8216f98622743f`, 0005 `c1a8b0fae7a8c0643279eaac3b62562e7fae48203684d97a29866c09dfffd025` y 0006 `d79958d51d09795aaaabcfca5166e1afc224ccf6fb9169a1d4fa431b97e9c759`. Solo las migraciones pendientes 0005/0006 se aplicaron, en orden, mediante el Drizzle runner autorizado con `portal_migrator`. El `CREATE` temporal en `portal_soporte` fue revocado al terminar. `portal_app` no tiene privilegio de crear bases. No se usó el rol migrador en runtime.

Antes de migrar se generó un backup consistente cifrado con GPG AES-256, sin dejar dump en claro, y se verificó recuperación completa en la base temporal ya autorizada. El artefacto local está en `C:\Users\GLOUU\AppData\Local\PortalSoporte\Backups\ps005_20261121T102500Z\portal_soporte_ps005_20261121T102500Z.dump.gpg`; la copia Debian está en `/var/backups/portal-soporte/portal_soporte_ps005_20261121T102500Z.dump.gpg`. El SHA-256 del ciphertext es `d547801dc342fa3e0cbc93def79fc6519edba3023ef9686f897c02325792e9ba`; las copias coinciden. GPG verificó el descifrado en flujo y `pg_restore --list`; la comparación restaurada validó siete tablas, 42 filas agregadas, índices, constraints y ledger, sin imprimir valores. No se conectó la aplicación a la restauración. Se volvió a comprobar nombre, OID y ausencia de sesiones antes de eliminar únicamente la base temporal. El origen `portal_soporte` permaneció disponible.

Después del cambio, `/login` y CSRF respondieron 200; una consulta anónima a la API ADMIN devolvió 401. La verificación HTTPS pública de `https://soporte.consafedev.qzz.io/login` y CSRF pasó, y `consafedev.qzz.io`/`renios.consafedev.qzz.io` siguieron respondiendo. No se efectuó un login ADMIN manual contra este nuevo release; la cobertura automatizada ADMIN/SUPPORT se ejecutó con datos sintéticos aislados. No se cambiaron Cloudflare, DNS, UFW, PostgreSQL global ni servicios ajenos.

El rollback del release consiste en restaurar los dos `override.conf` propios de las unidades a su contenido previo (o quitarlos únicamente si se confirma que fueron creados por este despliegue), ejecutar `systemctl daemon-reload`, volver `current` al release `c6baae1973acd3721d76f9fde448f05ef78225fb` y reiniciar solamente `portal-soporte-api.service` y `portal-soporte-web.service`. Las migraciones 0005/0006 son aditivas y no se revierten: el release anterior no utiliza esas tablas. Conservar ambas versiones y el respaldo cifrado. No borrar directorios de releases ni cambiar el túnel durante el rollback.

### Resultado y límites de PS-005

El release activo se construyó con Node 24.22.3 y pnpm 12.21.0; build y checks pertinentes pasaron. Los tests remotos aislados reportaron integración 61/61 y E2E 12/12. El smoke final read-only constató ambas unidades `active`, sin reinicios, listeners localhost, `/login` 200, CSRF 200, API ADMIN anónima 401 y ledger 7. La sesión administrativa real no se volvió a probar interactivamente en este release.

La función de perfiles que requieren cifrado permanece deshabilitada hasta que el propietario apruebe y configure una custodia independiente y recuperable del keyring. SMTP sigue apagado; MFA se excluye por AP-013. El riesgo UFW 5432 permanece aceptado sin cambios; `esbuild` moderado y seguimiento de `picomatch` continúan según `DEPENDENCY_SECURITY.md` (revisión 2026-12-10 UTC; vence aceptación 2026-12-17 UTC). `putty-tools` 0.83-3 quedó instalado en `zammad-glouu-prd` y `/usr/bin/puttygen --version` respondió también como `portal-soporte` el 2026-12-07; el código PPK v3 aún no está desplegado. DSA y otras variantes siguen sin soporte.

## 13. Dependencia opcional del conector SSH PPK v3

PS-023 quedó activo en `zammad-glouu-prd` el 2026-12-07 desde el commit `edec5e5b23d8a126e5b68ed8fc22a112ac74996f`, tras CI run #109 exitoso. El release inmutable es `/opt/portal-soporte/releases/edec5e5b23d8a126e5b68ed8fc22a112ac74996f`; su build Linux usó Node 24.22.3, pnpm 12.21.0 y `API_INTERNAL_ORIGIN=http://127.0.0.1:18841`, el puerto privado real de la API. `putty-tools` 0.83-3 está instalado y `/usr/bin/puttygen --version` responde como `admin` y como `portal-soporte`.

La conversión PPK v3 RSA no escribe llaves al disco: lee la entrada y passphrases por pipes anónimos, entrega OpenSSH por stdout, limita tamaño/parámetros/tiempo y valida la llave con `ssh2`. PPK v2 RSA, PEM/OpenSSH, contraseña SSH y `MYSQL_TCP` conservan sus rutas. DSA y otras variantes no se admiten. CI pasó 26/26 E2E y el fixture MySQL/SSH sintético; la llave real del propietario no se leyó ni usó.

Las unidades API y Web apuntan al release mediante drop-ins propios, conservando el `EnvironmentFile` y el aislamiento de cada servicio. El respaldo previo de configuración está en `/var/backups/portal-soporte/ps023-edec5e5-pre-activation-20261208T041603Z`; los releases anteriores permanecen intactos. Rollback: restaurar el drop-in API desde `api-previous.conf`, retirar solo los drop-ins `zzzzzzzzzzzzzz-ps023-release.conf` añadidos en ambas unidades, ejecutar `systemctl daemon-reload` y reiniciar únicamente `portal-soporte-api.service` y `portal-soporte-web.service`.

Smoke posterior: API CSRF, Web `/login` y proxy same-origin respondieron 200 en loopback usando el Host/Proto canónico; `https://portal.ebillia.dpdns.org/login` y `/api/v1/auth/csrf` también respondieron 200. API/Web siguen escuchando solo en loopback; Zammad permanece activo y los contadores `NRestarts` del Portal están en cero. Falta que el propietario confirme la prueba del perfil Arca con su PPK v3 y la vista previa de Complementos.

### Ajuste PS-023 — transporte de passphrases PuTTYgen

La primera prueba del perfil Arca devolvió `SSH_KEY_INVALID`. La reproducción aislada del mismo comando encontró que PuTTYgen no puede reabrir pipes como rutas `/dev/fd/*` y tampoco puede exportar una llave privada reabriendo `/dev/stdout` bajo el aislamiento del servicio. El conector ahora usa Python 3 para crear descriptores `memfd` anónimos para passphrases y llave convertida; el resultado vuelve por stdout. El wrapper fija `HOME=/tmp`, que queda dentro de `PrivateTmp`, descarta stderr y se ejecuta en un grupo terminado junto con PuTTYgen al cancelar o exceder el timeout. CI instala `python3-minimal` junto con `putty-tools`.

Se reprodujo la conversión en el sandbox del usuario `portal-soporte` con `PrivateDevices=yes`, `PrivateTmp=yes`, `ProtectHome=yes`, `ProtectSystem=strict` y `NoNewPrivileges=yes`. Dos llaves sintéticas PPK v3 RSA (sin passphrase y con passphrase) se convirtieron y `ssh2` las reconoció como llaves privadas; no se usó llave real ni se abrió conexión a la BD Arca. Build local y typecheck PASS; CI y despliegue del ajuste pendientes.

## 11. PS-005.3 — Verificación de custodia y rollback de runtime (2026-11-21)

Se provisionó el keyring `/etc/portal-soporte/client-keyring.json`, versión `psk-20261121-a867d43d8f266051`, `root:portal-soporte`, modo `0640`, un enlace duro, 160 bytes. No había perfiles ni referencias de llave; no se modificó PostgreSQL ni se accedió a destinos de clientes. La copia GPG AES-256 fue restaurada bajo un directorio temporal exclusivo y validada por el proveedor real de llaves y por un cifrado/descifrado sintético; el cambio de cliente/perfil en AAD fue rechazado. La custodia independiente de recuperación y sus rutas se documentan en `KEYRING_RECOVERY.md`.

Para validar el runtime se guardó byte por byte `/etc/portal-soporte/api.env` como `/etc/portal-soporte/api.env.ps0053-20261121T210434Z.bak`, con propietario/grupo `root:portal-soporte` y modo `0640`. Se agregaron temporalmente solo `PORTAL_MASTER_KEYRING_PATH` y `PORTAL_MASTER_KEYRING_GID`; se reiniciaron por nombre exacto `portal-soporte-api.service` y `portal-soporte-web.service`. La API cargó el keyring, el servicio de cifrado pasó AES-GCM sintético y fallo cerrado ante AAD distinto. Durante la ventana de comprobación, ambas unidades quedaron activas, `/login` y `/api/v1/auth/csrf` respondieron 200 en localhost usando el Host/Proto público, no hubo coincidencias en el escaneo de asignaciones sensibles ni errores críticos de arranque, y ambos puertos continuaron limitados a loopback.

Se ejerció el rollback exacto desde el respaldo; la comparación byte por byte confirmó la restauración y el proceso API volvió a carecer de las variables del keyring. Tras reiniciar exclusivamente las dos unidades del Portal, ambas siguieron `active`, `/login` y CSRF respondieron 200, los listeners fueron `127.0.0.1:18840` y `127.0.0.1:18841`, y el preflight confirmó cero perfiles y cero referencias de llave. `NRestarts=0` antes y después (contador systemd de reinicios automáticos); se ejecutaron dos reinicios manuales intencionales de cada unidad. El respaldo de configuración se conserva en `/etc/portal-soporte/api.env.ps0053-20261121T210434Z.bak`, protegido con `0640`; contiene configuración sensible y no debe copiarse fuera de la ruta restringida.

**Estado actual:** archivo de llave provisionado y respaldo recuperable probado; runtime de custodia deshabilitado intencionalmente por rollback. No se creó ni descifró ningún sobre de cliente. El artefacto cifrado del primer intento, sin credencial de recuperación asociada, se conserva separado y no es utilizable como respaldo válido. El directorio local de fixture sintético rechazado por limpieza automática se mantiene sin tocar. El keyring podrá volver a activarse cuando la función de conexiones del Portal lo requiera y el procedimiento de recuperación esté disponible para operaciones.

## 12. CA pública AWS RDS para conectores MySQL

`PORTAL_MYSQL_CA_BUNDLE_PATH` acepta la ruta absoluta a un bundle PEM compuesto solo por certificados CA regulares y limita su tamaño a 256 KiB. El backend aplica ese bundle únicamente a conexiones MySQL, junto con las raíces estándar de Node y la CA opcional del perfil; mantiene `rejectUnauthorized=true`, verificación de identidad del hostname y TLS mínimo 1.2. El valor ausente conserva el almacén de confianza estándar. Una CA privada o no incluida en el almacén requiere añadirse al perfil mediante el flujo de credenciales.

Para destinos Amazon RDS se puede descargar el bundle global desde `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`. Verificar su integridad y origen antes de instalarlo; el bundle es público y no contiene claves privadas. No instalarlo en el trust store global de Debian. En Debian se conserva fuera de los releases bajo `/etc/portal-soporte/trust/` y se configura únicamente en `portal-soporte-api.service` mediante `PORTAL_MYSQL_CA_BUNDLE_PATH`. El hash del bundle instalado y la evidencia de validación TLS se registran en el WORKLOG de la iteración.
