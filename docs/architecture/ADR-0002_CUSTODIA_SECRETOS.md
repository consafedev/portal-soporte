# ADR-0002 — Custodia de secretos de conexiones de clientes

- **Estado:** aceptada para implementación; verificación operativa pendiente.
- **Fecha:** 2026-11-20.
- **Contexto:** PS-005 requiere administrar perfiles MySQL/SSH sin revelar contraseñas, llaves privadas o certificados. PostgreSQL almacena metadatos del Portal, por lo que no debe ser la única custodia de la clave maestra.
- **Decisión aprobada:** el propietario solicitó el 2026-11-20 implementar un proveedor recuperable versionado, cifrado autenticado, rotación y conectores limitados a pruebas de solo lectura.

## Decisión

1. Cifrar cada paquete de secretos con una clave de datos aleatoria (DEK) de 256 bits y AES-256-GCM. Cada cifrado usa un nonce nuevo de 96 bits y etiqueta de autenticación de 128 bits.
2. Envolver la DEK con una clave maestra versionada (KEK) también de 256 bits y AES-256-GCM. El sobre conserva `keyId` para recuperar la versión exacta durante rotación/restauración.
3. Vincular ambos cifrados a contexto canónico autenticado: UUID de cliente, UUID de perfil y propósito. Copiar el sobre a otro perfil o contexto debe fallar al descifrar.
4. Mantener la interfaz del proveedor de claves en el núcleo y el proveedor de archivo fuera de PostgreSQL. La ruta se configura como archivo absoluto fuera del repositorio; el archivo no se crea ni se completa automáticamente durante el arranque.
5. En Debian, el archivo debe ser regular, sin enlace simbólico, propiedad de `root`, grupo de servicio autorizado, modo `0640` como máximo y ubicado en un directorio administrado con permisos restrictivos. La implementación falla cerrada si no puede probar estas condiciones.
6. El archivo de llavero contiene solo identificadores de versión y claves aleatorias codificadas; nunca se imprime ni se incluye en Git, variables de entorno, errores o bitácoras. La recuperación exige una copia cifrada e independiente del host y una prueba de restauración; tener el archivo junto a la BD no es respaldo independiente.
7. La rotación agrega una nueva versión activa, reenvuelve DEK sin descifrar paquetes de credenciales y conserva las versiones anteriores hasta verificar que ningún sobre las referencia. La revocación de una versión antigua ocurre solo después de inventariar/re-envolver todos los sobres y probar backup/restauración.
8. No persistir o probar credenciales si el llavero falta, tiene permisos inesperados, la versión no está disponible o el contexto de descifrado no coincide.
9. Los destinos de conectores se aceptan únicamente desde una lista exacta configurada fuera de la petición y de PostgreSQL. Se resuelven y fijan direcciones antes de conectar; host, puerto, fingerprint SSH y TLS se validan sin fallback. SSH permite solo un forward TCP a MySQL aprobado; nunca shell, agent forwarding ni destinos arbitrarios.
10. La prueba MySQL ejecuta exclusivamente `SELECT 1`, con máximo una conexión, límite de tiempo y cierre garantizado. No ejecuta DDL, limpieza ni escrituras.
11. **Decisión inicial, supersedida por la aclaración del propietario del 2026-11-22:** la autenticación SSH admitía solo llave privada PEM/OpenSSH y PPK v2 RSA; rechazaba la contraseña. Se conserva esta línea como historial de la decisión previa.

## Alternativas consideradas

- **Credenciales en PostgreSQL sin sobre:** rechazada porque un volcado de base revelaría secretos y no soportaría custodia/rotación independientes.
- **Clave maestra en variables de entorno:** rechazada porque aumenta exposición en configuración de procesos y no proporciona custodia recuperable versionada.
- **Clave al lado del cifrado o con despliegue automático:** rechazada porque no separa dominios de fallo y puede hacer irrecuperables o extraíbles los secretos.
- **KMS externo:** opción válida futura, pero no existe proveedor/servicio aprobado ni configurado para este entorno; la interfaz permitirá adaptarlo sin cambiar el contrato del sobre.

## Límites y riesgos pendientes

- La selección del formato y del algoritmo criptográfico está implementable; **no** autoriza crear/instalar llavero, sobres reales o credenciales en Debian.
- Recuperabilidad depende de una copia independiente custodiada por el propietario. Hasta probarla, los perfiles secretos permanecen deshabilitados.
- La allowlist debe ser provisionada por infraestructura en archivo de configuración protegido. No se inferirá de un host recibido por API.
- La compatibilidad original de PPK se limitó a v2 RSA; el handshake SSH/MySQL se validó extremo a extremo con credenciales y servicios efímeros sintéticos en [Actions run `44885452443`](https://github.com/consafedev/portal-soporte/actions/runs/44885452443), head `543f3ba658f8b0d45e30190976e5206db329670b`. Esa evidencia no valida conexiones a destinos reales ni PPK v3.
- La implementación y los tests no habilitan RF-1 ni operaciones sobre bases de clientes; escrituras RF-1 tienen puertas separadas.

## Reversión

El código de proveedor/cifrado puede retirarse antes de persistir perfiles. Una vez que existan sobres en una base, retirar el código sin descifrado y copia de respaldo puede causar pérdida permanente de credenciales; la reversión requiere exportación cifrada, verificación y conservación de llaves/versiones, seguida de migración aditiva/revisada.

## Aclaración de compatibilidad autorizada — 2026-11-22

- El propietario solicitó compatibilidad práctica con los métodos de conexión de MySQL Workbench y aclaró que no se administrarán conexiones SAP. Esta aclaración sustituye únicamente la prohibición de contraseña SSH del punto 11; el resto de los controles permanece vigente.
- Los únicos perfiles implementados en esta entrega son `MYSQL_TCP` y `MYSQL_SSH`, siempre hacia un destino MySQL y un gateway exactos de la allowlist operacional. Sociedad y ambiente SAP son metadatos consultados dentro del MySQL elegido; no representan perfiles ni conexiones SAP. No se añaden URL arbitraria, shell, socket local, named pipe ni destinos libres.
- `MYSQL_SSH` admite exactamente una modalidad por credencial: llave privada PEM/OpenSSH, PPK v2 RSA o PPK v3 RSA con passphrase opcional; o contraseña SSH. La llave se carga desde archivo `.pem`, `.key` o `.ppk` y su contenido nunca se presenta como texto en la interfaz. El método alternativo no cambia el almacenamiento: el paquete se cifra con el proveedor versionado AES-256-GCM y no se devuelve en respuestas ni se registra. Véase el addendum PPK v3 al final.
- Ambas modalidades mantienen fingerprint SSH obligatoria, resolución y destino fijados, un único forward TCP a MySQL autorizado, sin agente, teclado interactivo ni shell; TLS MySQL continúa validándose sin degradación. El broker aplica timeouts/cierre y la API redacta errores.
- La aceptación de contraseña aumenta el riesgo de fuerza bruta y reutilización de credenciales frente a llave pública. El Portal limita destino y método de uso, cifra el secreto y exige un gateway SSH controlado por operaciones. La compatibilidad solo se considera validada después de un handshake sintético extremo a extremo; VT-11 permanece abierto hasta que ese fixture pase en CI.

## Addendum AP-015 — Endpoints autoservicio vinculados al perfil — 2026-11-23

> **Vigencia:** AP-023, aprobado posteriormente, sustituye para `MYSQL_SSH` las exigencias de fingerprint obligatoria y validación TLS MySQL de este addendum. Las validaciones SSRF, autorización, destino fijado, forward único, ausencia de shell/agente, timeouts, cifrado de credenciales y auditoría continúan aplicando.

La aprobación del propietario del 2026-11-23 supersede el punto 9 y las menciones de allowlist operacional por destino para **perfiles nuevos**. ADMIN puede registrar y modificar desde el Portal el endpoint MySQL y, para `MYSQL_SSH`, el gateway y su fingerprint. El perfil activo, ligado al cliente, es la autorización de negocio exacta; no se solicita un ID de allowlist ni una modificación manual del servidor por cada hostname/puerto. SUPPORT no configura destinos ni recibe hostnames, puertos, fingerprints o secretos.

La aprobación no elimina controles de seguridad del broker: cada operación vuelve a comprobar el perfil y permisos, normaliza la entrada persistida, resuelve y fija IP por intento, aplica timeout/límites, bloquea loopback/privadas/especiales para MySQL TCP y para el gateway SSH, conserva TLS y fingerprint y restringe SSH a un único forward al host/puerto MySQL de ese perfil, sin shell ni agente. El target privado/loopback se permite solo dentro de dicho forward; link-local y metadata siguen bloqueados. Los perfiles legacy con los campos nuevos en `NULL` pueden seguir resolviéndose mediante la allowlist externa anterior. Las rutas de ejecución no reciben endpoint alterno.

La política anterior de allowlist operacional queda como historial y fallback legacy, no como requisito para un nuevo perfil autoservicio. Sigue sin autorizar conexión a clientes reales, acceso a destinos no configurados por ADMIN, SQL libre, ni DML RF-1. La validación de conectividad continúa limitada a `SELECT 1`; los fixtures sintéticos no equivalen a una prueba de destino real.

## Addendum AP-023 — Compatibilidad SSH con eBillia DB Assistant — 2026-11-27

- Para `MYSQL_SSH`, el Portal acepta automáticamente la llave de host SSH y permite que la huella sea nula. MySQL no negocia TLS adicional dentro del túnel; el tráfico entre Portal y gateway permanece cifrado por SSH. La identidad del host SSH no queda autenticada y este riesgo fue aceptado por el propietario.
- `MYSQL_TCP` no cambia: conserva TLS con verificación de certificado e identidad. La excepción AP-023 no puede utilizarse para conexiones TCP.
- Se conservan la autorización por cliente/perfil, protección CSRF en escrituras administrativas, validación SSRF de destinos, gateway validado, un solo forward al destino MySQL guardado, ausencia de shell y agent forwarding, cifrado/custodia de credenciales, auditoría y consultas allowlist.
- El esquema del Portal permite `gateway_fingerprint` nula; esta compatibilidad no requiere ni autoriza cambios de esquema en bases MySQL de clientes.

## Addendum — Compatibilidad PuTTY PPK v3 RSA — 2026-12-07

- A solicitud expresa del propietario, `MYSQL_SSH` admite PPK v3 RSA además de PPK v2 RSA y PEM/OpenSSH; DSA y PPK v3 de otros algoritmos permanecen fuera de alcance.
- El backend convierte PPK v3 con el ejecutable oficial `/usr/bin/puttygen` del paquete Debian `putty-tools`. La llave original y passphrase llegan por pipes anónimos; el resultado OpenSSH vuelve por stdout y solo existe en memoria. Se usa `shell: false`, argumentos fijos, stderr descartado, tope de 16 KiB de entrada/salida y timeout de cinco segundos. No hay conversión manual ni archivos temporales de llave.
- Para PPK v3 cifrado, se rechaza antes de invocar el conversor si Argon2 supera 65,536 KiB, 20 pasadas o 4 hilos; después `ssh2` valida el OpenSSH resultante. La llave original permanece cifrada por la custodia existente. El proceso requiere instalar `putty-tools` en el host del API; el job de conectores del CI ya instala ese paquete.
- La llave PPK v3 productiva compartida no se usa como fixture ni se registra. La validación de esta implementación queda sujeta a fixture sintético PPK v3 y revisión humana de código/autenticación antes de desplegarla.
