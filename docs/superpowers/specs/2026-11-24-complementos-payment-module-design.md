# Diseño técnico — Complementos de pago (PS-012)

**Estado:** autorizado para implementación por el propietario el 2026-11-24. **Ejecución:** nativa y secuencial. **Límite:** código y pruebas aisladas; no migración permanente, despliegue ni DML de clientes.

## Decisiones

1. Mantener dominio autónomo en `modules/complementos`; no modificar parser, contratos ni escritor de `modules/rf-1` o archivos `mysql-rf1-*`.
2. Reutilizar solo puertos públicos de `ServicioAccesoCliente`, `ServicioPerfilesConexion`, auditoría y `ClientConnectionBroker`; añadir nuevos métodos tipados que únicamente acepten operaciones fijas de Complementos.
3. Añadir capacidades por cliente `complementos:read`, `complementos:insert-missing` y `complementos:mark-paid`, todas apagadas por ausencia. Ampliar el check de capacidades vía migración 0011 aditiva; no insertar permisos automáticamente.
4. Parser con `saxes`, namespaces SAT CFDI 4.0/Pagos 2.0, DTD prohibido, límite por archivo/lote/relaciones y buffers efímeros. Agrupar por UUID de documento relacionado y conservar parentesco con cada XML/UUID de complemento.
5. Un request de preview puede llevar varios archivos. Un token de confirmación queda ligado a digest SHA-256 de los XML, alcance (`complemento` o `lote`), operación, cliente/perfil, usuario y expiración de 5 minutos; token de un uso. La ejecución reanaliza XML, permisos, perfil y estado destino.
6. Hacer un INSERT o UPDATE condicional por factura dentro de transacción remota individual. El SELECT de postcondición define resultado; excepción ambigua -> `INDETERMINADO`. Los lotes continúan factura por factura con límites bajos y un resultado independiente.
7. Resumen por complemento cuenta UUID únicos de su archivo; resumen global deduplica UUID entre archivos. Si una factura está en varios complementos seleccionados, el mapeo financiero agregado usa todas las relaciones del alcance, pero la mutación se hace una vez.
8. Para `totalFAC`, validar saldos exactos y reconstruir con el saldo anterior de la primera parcialidad cuando la secuencia documentada del alcance sea consistente. Impuestos se suman por código/tipo con decimal exacto. `subtotalFAC` es total + retenciones - traslados y se marca como base neta derivada; descuentos originales no están disponibles en Pagos 2.0. Dato numérico irrecuperable -> 0 (AP-017); texto irrecuperable -> vacío. La UI comunica el origen de cada monto y las limitaciones antes de confirmar.
9. `fecha` = fecha calendario `Comprobante.Fecha` menos un día, calculada sin mover la fecha por timezone; `ejercicio` es su año. `nodocumentopago` usa `Pago.NumOperacion` únicamente si hay un único valor asociado sin ambigüedad.
10. No consultar SAP. `creadoPor`/`sociedad` no se resuelven en catálogos SAP y quedan vacíos cuando el complemento no los contenga.
11. Integrar el módulo en navegación con visibilidad solo al detectar cliente autorizado; cada ruta valida permisos backend independientemente. ADMIN requiere cliente/capacidad activa; SUPPORT también asignación vigente.

## Hallazgos agregados de los cinco XML locales

- Cinco raíces CFDI 4.0 tipo P, 228 relaciones y 228 UUID distintos.
- Las 228 relaciones incluyen saldos anterior/pagado/insoluto, son primera parcialidad, y saldo insoluto cero.
- Los traslados Pagos DR exponen base, importe, impuesto, factor y tasa; no se observó `NumOperacion`.
- Los XML son datos fiscales privados: no ingresan a fixtures Git, capturas ni logs.

## Riesgos conocidos

- El complemento no contiene fecha, subtotal y descuento originales del CFDI I; la fecha -1 día y el subtotal neto calculado son decisiones funcionales del propietario, no una reconstrucción probada contra los CFDI I.
- `0` puede confundirse con cero fiscal real; todo campo generado así llevará procedencia `NO_DISPONIBLE_CERO` en la vista previa y en auditoría agregada.
- DDL, triggers y restricciones del cliente pueden variar; pruebas solo con schema sintético. La ejecución real requiere su propio piloto/revisión.
- Migración 0011 y código quedan pendientes de aprobación/deploy; test aislado únicamente.
