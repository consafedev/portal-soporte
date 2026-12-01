# Diseño: eliminar complemento previo

**Tarea:** PS-018  
**Estado:** aprobado por el propietario · 2026-11-27  
**Módulo:** Complementos (`complementos`)  
**Fecha:** 2026-11-27

## Intención

Permitir que una factura que ya tiene un complemento anterior anulado en SAT vuelva al estado `PAGADA` y deje de estar vinculada en `doc_relacionado`, para que pueda procesarse un nuevo complemento. La acción se ofrece por complemento individual y para el lote completo, exclusivamente cuando existan facturas con estado `CON COMPLEMENTO` o `PARCIAL CON COMPLEMENTO`.

## Alcance y límites

- Añadir la acción visible **Eliminar complemento previo** por tarjeta y para todo el lote.
- Reconocer `PARCIAL CON COMPLEMENTO` como estado propio en respuestas, conteos y etiquetas del portal; no clasificarlo como `OTRO`.
- Solo modificar las facturas seleccionadas cuyo estatus vigente sea uno de esos dos valores.
- Poner `factura.estatus = 'PAGADA'`.
- Completar `factura.nodocumentopago` solo cuando actualmente esté vacío: prioridad de un `Pago.NumOperacion` inequívoco asociado a la factura en el XML; si falta o hay valores conflictivos, después usar el primer `nodocumentopago` no vacío de una factura hermana del mismo complemento ya existente en `factura` (regla AP-018); por último, requerir el dato manual antes de confirmar. Si ya hay valor en la factura objetivo, conservarlo. Esta cascada nueva aplica a la acción de restauración y no cambia AP-018 para altas.
- Eliminar todas las filas de `doc_relacionado` cuyo campo `doc_relacionado` coincida con el UUID de la factura elegible. Si no hay filas, la acción continúa y concluye con la factura en `PAGADA`.
- No cambiar la inserción de faltantes ni la operación actual “Marcar PAGADA”, que seguirá aceptando solamente `CONTABILIZADO`.
- Si el mismo UUID aparece en varios XML del alcance y todas las fuentes resuelven el mismo documento de pago, mutarlo una vez. Si las fuentes/manuales entran en conflicto, rechazar ese UUID en el alcance global; cada tarjeta individual puede procesarse por separado.
- No cambiar el flujo de conexión directa ni modificar el esquema de BD de clientes. No incluye despliegue ni DML productivo en esta tarea.

## Alternativas

1. **Acción independiente con permiso separado:** ofrece aislamiento de autorización y auditoría, pero exige una capacidad nueva, actualizar su interfaz de administración y una migración interna Portal.
2. **Acción separada con permiso existente `complementos:mark-paid` — elegida por el propietario:** conserva un endpoint/acción y resultado diferenciados, con confirmación y auditoría propias; evita introducir otra capacidad. La misma concesión permitirá tanto poner `CONTABILIZADO` en `PAGADA` como eliminar el complemento previo, y el texto de administración deberá describir ambas posibilidades.

## Flujo propuesto

1. La vista previa clasifica estados y obtiene el `nodocumentopago` actual de las facturas existentes. El parser relaciona `NumOperacion` con cada `DoctoRelacionado` desde el XML.
2. El backend emite opción de restauración únicamente si el alcance contiene UUID elegibles. Para cada uno resuelve el documento según la prioridad acordada; un `NumOperacion` ausente o ambiguo continúa por la cascada hacia factura hermana y luego captura manual. Si las fuentes XML y factura hermana no producen valor, la UI muestra un campo **Documento de Pago** para ese complemento.
3. Cuando hay valores manuales, el portal vuelve a previsualizar la acción con esos valores; el nuevo token de un solo uso queda ligado al XML, actor, cliente, perfil, acción, alcance y valores manuales. Los cambios del formulario invalidan la vista previa y requieren confirmación nueva.
4. La confirmación vuelve a validar sesión, capacidad `complementos:mark-paid`, asignación/cliente/perfil y token; consulta de nuevo los estados y valores antes de DML.
5. En bloques de hasta 250 UUID, una transacción revalida los estatus y documentos de pago, actualiza estatus y solo completa `nodocumentopago` vacío, elimina todas las filas que coincidan por `doc_relacionado`, y confirma ambas operaciones atómicamente. La acción cubre todas las relaciones de cada factura que existan al ejecutar, como pidió el propietario; el preview informa el conteo encontrado. Cada UUID conserva resultado; un bloque con error se revierte, los siguientes continúan y un commit ambiguo nunca se reintenta automáticamente.
6. Tras confirmar, se vuelve a leer estatus y `nodocumentopago`, y se comprueba que ya no haya referencias `doc_relacionado`; el portal presenta el resultado individual y la conciliación actualizada.
7. Auditoría registra operación `ELIMINAR_COMPLEMENTO_PREVIO`, actor, cliente, perfil, alcance, conteos y resultados; no registra XML, documento de pago, UUID, SQL ni errores del driver.

## UI y estados

- Mostrar el estado `PARCIAL CON COMPLEMENTO` individualmente y un contador separado, conservando el conteo actual de `CON COMPLEMENTO`.
- Mostrar el botón por tarjeta solo si contiene facturas elegibles. Mostrar el botón global solo si el lote tiene al menos una. Los demás estados no habilitan esta acción.
- Si hace falta entrada manual, asociar un campo por archivo/complemento afectado; lote con varios complementos solicita únicamente los valores que falten. No pedirlo si el XML o una factura hermana ya resuelven el dato.
- La confirmación informa cuántas facturas pasarán a `PAGADA` y cuántas filas de relación serán eliminadas, y advierte que esas facturas podrán ligarse a otro complemento.
- Aplicar focus visible, teclado, contraste y temas claro/oscuro según Apple Design. Mantener el botón deshabilitado durante una mutación y anunciar progreso/resultado de forma accesible.

## Seguridad, integridad y rollback

- La acción usa la capacidad existente `complementos:mark-paid` en backend (deny-by-default existente); ocultar el botón no sustituye la autorización del endpoint.
- `UPDATE` y `DELETE` usan SQL fijo y placeholders; el cliente nunca envía UUID como autoridad, SQL o nombre de tabla/columna.
- Cada transacción revalida estatus antes de actualizar, de modo que un cambio concurrente a otro estado no se fuerza a `PAGADA`.
- Un error de actualización o borrado revierte el bloque completo. Un resultado remoto ambiguo se marca `INDETERMINADO`; no se reintenta automáticamente.
- La reversa de datos no es automática: borrar enlaces de `doc_relacionado` es destructivo. La vista previa, confirmación, auditoría, backup y operación autorizada por cliente son obligatorios. El código anterior puede restablecerse sin cambiar esquema MySQL.

## Evidencia, riesgos y decisiones pendientes

- El propietario eligió reutilizar `complementos:mark-paid`; no crear capacidad adicional.
- Tres XML de muestra examinados de forma estructural y sin registrar valores: todos son tipo P, cada uno contiene un `Pago` y un `DoctoRelacionado`, y ninguno incluye `NumOperacion`; el campo manual será necesario cuando tampoco exista valor en factura hermana.
- El proyecto no tiene una definición comprobada de columnas completa de `doc_relacionado`; el cambio usa únicamente el campo especificado por el propietario para seleccionar/borrar las filas. No se inferirán columnas adicionales.
- El comportamiento en caso de UUID repetido con documentos de pago distintos se fija como rechazo solo para ese UUID en el lote; el botón individual queda disponible para resolverlo en el complemento correcto.
- Queda por confirmar este diseño antes de implementar. Despliegue y operaciones sobre clientes requieren autorización separada.
