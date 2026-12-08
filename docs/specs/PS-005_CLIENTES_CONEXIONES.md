# PS-005 — Administración de clientes y conexiones

**Estado:** EN_CURSO · **Base:** `PORTAL_CORE.md`, AP-009..AP-012 y requerimiento del propietario del 2026-11-20.

## Resultado esperado

ADMIN puede registrar y mantener clientes, ambientes SAP y perfiles de conexión autorizados. SUPPORT solo podrá usar las operaciones explícitamente autorizadas por módulo y asignación; nunca administra ni recibe credenciales. Las autorizaciones se vuelven a comprobar en backend en cada solicitud.

## Alcance

- Clientes: alta, consulta, edición y desactivación lógica. Se conserva el identificador y la auditoría.
- Ambientes SAP ligados a un cliente. El código/alias SAP es distinto del entorno de despliegue del perfil (`PRODUCTION`, `TEST` u otro tipo que se apruebe); no se infiere ni se mezcla con el RFC/sociedad de RF-1.
- Perfiles implementados en este alcance: `MYSQL_TCP` y `MYSQL_SSH`, sujetos a pruebas sintéticas de compatibilidad. No se gestionan conexiones SAP; sociedad y ambiente SAP son metadatos consultados desde MySQL. `MYSQL_URL` y `SSH_SERVER` permanecen fuera de alcance.
- Prueba de conexión exclusiva de ADMIN, de solo lectura/no mutante, con límites de tiempo, conexiones y endpoints ligados al perfil. El broker aplica la política de red vigente; no se ofrece SQL ni shell libre.
- Auditoría de alta, edición, desactivación, prueba, rotación y fallos sin valores de secretos.

## Contratos y seguridad

- API versionada bajo `/api/v1/admin/clients`; toda escritura usa la protección CSRF ya instalada, sesión vigente y autorización ADMIN en servidor.
- DTOs de respuesta usan allowlist explícita; no incluyen contraseña, URL con credenciales, llave privada, passphrase, certificado cliente ni material descifrado.
- Los errores externos tienen código estable y mensaje español redactado, sin host/puerto/usuario SQL, cadena de conexión, SQL, stack ni credenciales.
- Las entidades tienen estado y borrado lógico; no se permite eliminar físicamente clientes con perfiles o auditoría asociada.
- Las credenciales se guardarán con cifrado autenticado de sobre, con clave fuera de PostgreSQL y Git, versión de clave y procedimiento probado de rotación/revocación. Antes de persistir secretos o habilitar conectores deben aprobarse el proveedor de claves, su operación/rotación y la matriz de datos permitidos/amenazas. El primer incremento no almacena secretos y no abre conexiones de clientes.
- `MYSQL_SSH` sigue AP-023: acepta automáticamente la llave de host SSH y no solicita/valida fingerprint; dentro del forward no negocia TLS MySQL adicional porque el túnel SSH cifra el transporte. `MYSQL_TCP` mantiene TLS con verificación de CA e identidad. No extender esta excepción entre modalidades.
- SSH admite llave privada PEM/OpenSSH, PPK v2 RSA o PPK v3 RSA con passphrase opcional, o contraseña SSH. Para PPK v3 RSA, el backend usa `puttygen` del paquete Debian `putty-tools` y Python 3 para exponer passphrases y salida mediante `memfd` anónimos, porque PuTTYgen exige rutas de archivo para esos argumentos; la llave de entrada y el resultado viajan por pipes. No se crean archivos de llave ni passphrase en disco. El conversor limita tamaño, Argon2, tiempo y concurrencia, usa `/tmp` aislado del servicio y valida la llave resultante con `ssh2`. DSA y otros algoritmos no se admiten. Véase el addendum de [ADR-0002](../architecture/ADR-0002_CUSTODIA_SECRETOS.md).
- No declarar soporte universal para PEM, OpenSSH o PPK. Cada formato/algoritmo soportado debe pasar fixtures sintéticos y prueba aislada; incompatibilidad falla explícitamente.

## Incremento PS-005.1

Registrar clientes y ambientes SAP en PostgreSQL del Portal, exponer listados y mutaciones ADMIN con auditoría transaccional, e incorporar la pantalla administrativa accesible. El API debe responder 403 a SUPPORT aunque se invoque directamente. No incluye perfiles, credenciales ni conectividad externa.

## Incremento PS-005.2 (posterior a puerta de claves)

Perfiles de conexión, cifrado, reemplazo/rotación de secretos y prueba no mutante mediante `ClientConnectionBroker`. Antes de conectar, completar la matriz VT-11 con destinos de prueba autorizados y demostrar timeouts, cierre de recursos, TLS, fingerprint, límites de pools y redacción.

## Pruebas y límites

- Unitarias para políticas/dominio/cifrado/normalización.
- Integración real en `portal_soporte_test`; PGlite únicamente para simulaciones cuando no sustituya la semántica necesaria de PostgreSQL.
- E2E sintético para rutas administrativas, roles y estados de interfaz; accesibilidad por teclado, foco, responsive, tema claro/oscuro y movimiento reducido.
- Ninguna base MySQL de cliente, servidor cliente, `portal_soporte` persistente o servicio compartido se usa como fixture de prueba.
- Migraciones reversibles/documentadas y probadas contra el destino aislado antes de cualquier solicitud de aprobación para una base permanente.

## Actualización PS-005.2 — Custodia y conectores

> **Histórico:** las condiciones de allowlist operacional de esta sección describen la decisión anterior y quedaron supersedidas para perfiles nuevos por AP-015 y PS-005.4. La resolución legacy se conserva exclusivamente para perfiles antiguos cuyos endpoints nuevos siguen en `NULL`.

- **Estado de diseño:** decisión técnica registrada en [ADR-0002](../architecture/ADR-0002_CUSTODIA_SECRETOS.md); cifrado/envoltura versionados, proveedor recuperable fuera de PostgreSQL/Git, rotación y controles de acceso a archivo son requisitos del incremento.
- El llavero se configura mediante ruta absoluta protegida, no con la clave en variables de entorno. El arranque y las operaciones fallan cerrados si el llavero está ausente, el propietario/permisos no coinciden, la versión de clave no está disponible o la autenticación del sobre falla. El formato operativo y recuperación se describen en [KEYRING_RECOVERY.md](../operations/KEYRING_RECOVERY.md).
- Los secretos por perfil se cifran como un paquete JSON limitado; la API solo recibe valores en operaciones de escritura y nunca devuelve el paquete en claro. Las lecturas usan allowlists sin columnas cifradas. Registro de auditoría contiene acción, actor, perfil, resultado y correlación, nunca valores secretos.
- Para MySQL, el único sondeo de conectividad es `SELECT 1`, una conexión a la vez, timeout acotado y cierre garantizado. `MYSQL_TCP` valida certificado TLS; en `MYSQL_SSH` se aplica AP-023 (aceptación automática de llave de host y sin TLS MySQL adicional) y se permite únicamente un forward al destino MySQL exacto autorizado, sin shell ni agente.
- La modalidad SSH se selecciona explícitamente entre contraseña y llave privada. Ambos secretos solo se reciben al guardar o reemplazar credenciales, se cifran antes de persistirse y nunca se recuperan para la interfaz; el selector de llave acepta `.pem`, `.key` y `.ppk` y muestra únicamente el nombre del archivo.
- En el diseño previo a AP-015, host/puerto/fingerprint debían pertenecer a una allowlist operacional explícita fuera del request/DB. Esa condición permanece solo como fallback de perfiles legacy con endpoints nuevos nulos; no autoriza perfiles nuevos.
- No se crea un llavero de producción ni se guardan secretos de clientes en este incremento sin una copia de recuperación independiente probada. Conectividad efectiva requiere fixture MySQL aislado; la ausencia de ese fixture se registra como `NO EJECUTADO`, no como PASS. RF-1 puede iniciar parser/preview con fixtures sintéticos cuando el contrato del broker exista; inserción permanece separada y bloqueada por VT-01..VT-09.

## Ajuste histórico de interfaz de conexión — 2026-11-23

> **Supersedido para perfiles nuevos por AP-015.** Se conserva este registro para trazabilidad; su rechazo por falta de allowlist ya no describe el contrato vigente.

- ADMIN configura el perfil con campos `MySQL Hostname` y `MySQL Port`; para `MYSQL_SSH` también `SSH Hostname` y `SSH Port`, además de las credenciales propias de cada capa. La interfaz y el contrato HTTP no solicitan IDs opacos de destinos.
- El backend compara exactamente hostname y puerto con la política operacional cargada fuera de PostgreSQL y del request. Solo después de una coincidencia única convierte el endpoint a su referencia interna ya persistida. Los DTOs ADMIN exponen hostname/puerto, nunca las referencias internas, la dirección IP fijada ni fingerprints.
- Un endpoint no configurado o ambiguo se rechaza antes de cifrar o persistir credenciales. La conexión sigue fijada a la IP validada por operaciones, con verificación TLS/fingerprint y sin resolución DNS controlada por el navegador. No se habilitan destinos arbitrarios ni se requieren cambios de esquema.
- Esta presentación se basa en los campos habituales de Workbench y no implica que el Portal deba tener la misma libertad de red: el broker del Portal mantiene su política de destinos, timeouts, operaciones permitidas y auditoría.

## PS-005.4 — Endpoints autoservicio por perfil (AP-015)

> **Vigencia:** AP-023, aprobado posteriormente, sustituye en perfiles `MYSQL_SSH` los requisitos de fingerprint obligatoria y TLS MySQL indicados en esta sección. El resto de las guardas de destino y forwarding permanece vigente.

- ADMIN puede registrar y modificar desde el Portal el hostname/IP y puerto MySQL de cada perfil y, para `MYSQL_SSH`, el hostname/IP y puerto del gateway. El perfil liga exactamente esos endpoints con un cliente y perfil; no se piden IDs técnicos ni cambios manuales de allowlist operacional para destinos nuevos. AP-023 hace opcional la fingerprint SSH.
- La autorización de negocio del endpoint nace de crear o editar el perfil mediante una sesión ADMIN con CSRF y auditoría. Cada prueba o lectura posterior vuelve a validar cliente, perfil, rol, asignación y capacidad; las solicitudes de ejecución solo reciben identificadores de perfil y nunca pueden sustituir el destino persistido.
- El autoservicio no desactiva las guardas de red. En cada intento el broker normaliza y resuelve A/AAAA con límites, valida el conjunto de direcciones y conecta a una IP numérica fijada. MySQL directo y el gateway SSH deben resolver exclusivamente a direcciones públicas globalmente enrutables; se rechazan loopback, redes privadas, link-local, metadata y otros rangos especiales, además de DNS mixto o no verificable.
- En `MYSQL_SSH`, el destino MySQL privado o loopback solo se admite dentro del único forward al host y puerto guardados en el mismo perfil. Se rechazan metadata/link-local y forwarding alterno; conforme a AP-023 se acepta automáticamente la llave de host, no se requiere fingerprint y MySQL no negocia TLS adicional dentro del túnel. El gateway no ofrece shell ni agente.
- Los perfiles legacy cuyos campos nuevos siguen en `NULL` conservan el fallback por identificadores internos y política operacional anterior. Los perfiles nuevos no dependen de `PORTAL_CONNECTOR_POLICY_JSON`.
- ADMIN puede ver y editar sus endpoints; SUPPORT no recibe hostname, puerto, fingerprint legacy, credenciales ni sobre cifrado. Contraseñas, llaves y certificados nunca regresan en DTO, mensajes o logs. La prueba de conexión continúa limitada a `SELECT 1`, una conexión a la vez, timeout y cierre.
- Esta entrega no incluye una conexión a cliente real ni INSERT/UPDATE/DELETE externo. El fixture MySQL/SSH completo queda `NO EJECUTADO` cuando Docker no está disponible; la validación de red se apoya en resolvers y fábricas sintéticos.
