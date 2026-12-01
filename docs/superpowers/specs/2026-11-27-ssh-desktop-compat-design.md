# Compatibilidad SSH con eBillia DB Assistant

## Intención

Hacer que perfiles MySQL sobre SSH del Portal se conecten como eBillia DB Assistant, sin pedir huella de host SSH ni CA/certificado TLS de MySQL. Las conexiones MySQL directas no cambian.

## Decisión y alternativas

- Mantener verificación estricta (fingerprint y TLS) sería la opción más segura, pero no coincide con el flujo de la aplicación que el propietario confirmó que debe replicarse.
- Reutilizar la política de escritorio (seleccionada): SSH acepta automáticamente la llave de host y MySQL viaja sin TLS propio dentro del túnel SSH cifrado. Reduce configuración necesaria y conserva cifrado del transporte, aunque no autentica la identidad del host SSH.
- Agregar TOFU con confirmación o CA/SAN sería más verificable, pero requiere interacción/datos que el propietario no tiene y no reproduce la aplicación indicada.

## Alcance

- Solo perfiles `MYSQL_SSH`: eliminar fingerprint del formulario/contrato visible; aceptar valores nulos en persistencia; aceptar la llave de host; omitir la opción `ssl` del driver MySQL.
- `MYSQL_TCP`: conservar exactamente TLS obligatorio, validación de CA e identidad, y comportamiento actual.
- Conservar resolución y fijación de destinos, bloqueo de SSRF, gateway público, target privado/loopback solo dentro del forward, credenciales cifradas, autorización y auditoría.
- Mantener cualquier fingerprint ya persistida como dato legacy sin devolverla al UI ni usarla en el conector.

## Restricciones y riesgo aceptado

El canal SSH permanece cifrado, pero al aceptar cualquier llave de host el Portal ya no autentica al servidor remoto. Un intermediario podría suplantar el gateway y recibir credenciales; además, MySQL no tendrá TLS independiente dentro del túnel. La decisión AP-023 es explícita del propietario y limitada a perfiles SSH. No se modifica esquema ni datos de clientes.

## Aceptación

- Crear y editar un perfil SSH no pide fingerprint.
- SSH se comporta como `Paramiko.AutoAddPolicy`; MySQL por túnel no negocia TLS adicional.
- Perfiles directos conservan `rejectUnauthorized`, verificación de identidad y TLS mínimo actual.
- La migración interna permite `gateway_fingerprint IS NULL` en `MYSQL_SSH` y se puede revertir.
- Los límites de red, el flujo de credenciales, autorización, consultas fijas y auditoría permanecen activos.
