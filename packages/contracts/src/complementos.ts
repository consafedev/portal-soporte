import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';

const UUID =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';

/** Identifica cliente para rutas autenticadas del módulo Complementos. */
export const parametrosComplementosSchema = Type.Object(
  { clientId: Type.String({ pattern: UUID }) },
  { additionalProperties: false },
);

/** Perfil de conexión seleccionado por el usuario; el backend vuelve a comprobar pertenencia. */
export const consultaComplementosSchema = Type.Object(
  { profileId: Type.String({ pattern: UUID }) },
  { additionalProperties: false },
);

/** Estado de una factura relacionada conforme a la lectura fija de `factura`. */
export const estadoRelacionComplementoSchema = Type.Object(
  {
    uuid: Type.String({ pattern: UUID }),
    estado: Type.Union([
      Type.Literal('FALTANTE'),
      Type.Literal('PAGADA'),
      Type.Literal('CONTABILIZADO'),
      Type.Literal('CON_COMPLEMENTO'),
      Type.Literal('PARCIAL_CON_COMPLEMENTO'),
      Type.Literal('OTRO'),
    ]),
    restauracion: Type.Union([
      Type.Object(
        {
          documentoPago: Type.Union([Type.String({ maxLength: 10 }), Type.Null()]),
          requiereDocumentoPago: Type.Boolean(),
          relacionesPorEliminar: Type.Integer({ minimum: 0, maximum: 20000 }),
        },
        { additionalProperties: false },
      ),
      Type.Null(),
    ]),
    propuestaAlta: Type.Union([
      Type.Object(
        {
          fecha: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
          serie: Type.String({ maxLength: 25 }),
          folio: Type.String({ maxLength: 100 }),
          moneda: Type.String({ maxLength: 5 }),
          totalFAC: Type.String({ maxLength: 32 }),
          subtotalFAC: Type.String({ maxLength: 32 }),
          importeIvaFAC: Type.String({ maxLength: 32 }),
          retencionIsr: Type.String({ maxLength: 32 }),
          retencionIva: Type.String({ maxLength: 32 }),
          retencionIeps: Type.String({ maxLength: 32 }),
          metododepago: Type.String({ maxLength: 10 }),
          formadepago: Type.String({ maxLength: 10 }),
          nodocumentopago: Type.String({ maxLength: 10 }),
          sociedad: Type.String({ maxLength: 8 }),
          creadoPor: Type.String({ maxLength: 10 }),
          procedencia: Type.Array(
            Type.Object(
              {
                campo: Type.String({ maxLength: 32 }),
                origen: Type.Union([
                  Type.Literal('EXTRAIDO'),
                  Type.Literal('RECUPERADO'),
                  Type.Literal('CALCULADO'),
                  Type.Literal('BASE_NETA_DERIVADA'),
                  Type.Literal('NO_DISPONIBLE_CERO'),
                  Type.Literal('NO_DISPONIBLE_VACIO'),
                  Type.Literal('VALOR_PREDETERMINADO'),
                ]),
              },
              { additionalProperties: false },
            ),
            { maxItems: 33 },
          ),
        },
        { additionalProperties: false },
      ),
      Type.Null(),
    ]),
  },
  { additionalProperties: false },
);

/** Resumen de estados de un CFDI P individual en un lote. */
export const resultadoArchivoComplementoSchema = Type.Object(
  {
    indice: Type.Integer({ minimum: 0, maximum: 99 }),
    uuidComplemento: Type.Union([Type.String({ pattern: UUID }), Type.Null()]),
    estadoComplemento: Type.Union([
      Type.Literal('CARGADO'),
      Type.Literal('NO_CARGADO'),
      Type.Null(),
    ]),
    fechaCargaComplemento: Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
    codigoError: Type.Union([Type.String({ maxLength: 64 }), Type.Null()]),
    relacionadas: Type.Integer({ minimum: 0, maximum: 20000 }),
    encontradas: Type.Integer({ minimum: 0, maximum: 20000 }),
    faltantes: Type.Integer({ minimum: 0, maximum: 20000 }),
    pagadas: Type.Integer({ minimum: 0, maximum: 20000 }),
    contabilizadas: Type.Integer({ minimum: 0, maximum: 20000 }),
    conComplemento: Type.Integer({ minimum: 0, maximum: 20000 }),
    parcialesConComplemento: Type.Integer({ minimum: 0, maximum: 20000 }),
    otrosEstados: Type.Integer({ minimum: 0, maximum: 20000 }),
    facturas: Type.Array(estadoRelacionComplementoSchema, { maxItems: 20000 }),
  },
  { additionalProperties: false },
);

/** Respuesta de lectura con agregados globales de UUID únicos en el lote. */
export const respuestaComplementosSchema = Type.Object(
  {
    archivos: Type.Array(resultadoArchivoComplementoSchema, { minItems: 1, maxItems: 100 }),
    resumen: Type.Object(
      {
        relacionadas: Type.Integer({ minimum: 0, maximum: 20000 }),
        encontradas: Type.Integer({ minimum: 0, maximum: 20000 }),
        faltantes: Type.Integer({ minimum: 0, maximum: 20000 }),
        pagadas: Type.Integer({ minimum: 0, maximum: 20000 }),
        contabilizadas: Type.Integer({ minimum: 0, maximum: 20000 }),
        conComplemento: Type.Integer({ minimum: 0, maximum: 20000 }),
        parcialesConComplemento: Type.Integer({ minimum: 0, maximum: 20000 }),
        otrosEstados: Type.Integer({ minimum: 0, maximum: 20000 }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/** Alcance de una acción de un solo CFDI P o de todos los archivos del lote. */
export const alcanceComplementosSchema = Type.Union([
  Type.Object({ tipo: Type.Literal('LOTE') }, { additionalProperties: false }),
  Type.Object(
    { tipo: Type.Literal('COMPLEMENTO'), indice: Type.Integer({ minimum: 0, maximum: 99 }) },
    { additionalProperties: false },
  ),
]);

/** Operación mutante que requiere capacidad separada y confirmación de un solo uso. */
export const accionComplementosSchema = Type.Union([
  Type.Literal('INSERTAR_FALTANTES'),
  Type.Literal('MARCAR_PAGADAS'),
  Type.Literal('ELIMINAR_COMPLEMENTO_PREVIO'),
]);

/** Token de un solo uso unido por el servidor a XML, actor, perfil, acción y alcance. */
export const tokenOperacionComplementosSchema = Type.Object(
  {
    accion: accionComplementosSchema,
    alcance: alcanceComplementosSchema,
    token: Type.String({ minLength: 32, maxLength: 128 }),
  },
  { additionalProperties: false },
);

/** Respuesta de lectura y tokens de confirmación de acciones actualmente permitidas. */
export const respuestaVistaPreviaComplementosSchema = Type.Object(
  {
    resultado: respuestaComplementosSchema,
    tokens: Type.Array(tokenOperacionComplementosSchema, { maxItems: 202 }),
  },
  { additionalProperties: false },
);

/** Resultado individual por UUID sin revelar causa técnica ni mensajes del driver. */
export const resultadoOperacionComplementoSchema = Type.Object(
  {
    uuid: Type.String({ pattern: UUID }),
    resultado: Type.Union([
      Type.Literal('INSERTADA_VERIFICADA'),
      Type.Literal('ESTADO_ACTUALIZADO_VERIFICADO'),
      Type.Literal('SIN_CAMBIO'),
      Type.Literal('YA_EXISTE'),
      Type.Literal('RECHAZADA'),
      Type.Literal('ERROR_REVERTIDO'),
      Type.Literal('INDETERMINADO'),
    ]),
  },
  { additionalProperties: false },
);

/** Respuesta de mutación con filas aisladas y un estado actualizado del lote. */
export const respuestaOperacionComplementosSchema = Type.Object(
  {
    resultados: Type.Array(resultadoOperacionComplementoSchema, { maxItems: 20000 }),
    validacion: respuestaComplementosSchema,
    tokens: Type.Array(tokenOperacionComplementosSchema, { maxItems: 202 }),
  },
  { additionalProperties: false },
);

/** Tipos públicos de contratos Complementos para API y UI. */
export type ParametrosComplementos = Static<typeof parametrosComplementosSchema>;
export type ConsultaComplementos = Static<typeof consultaComplementosSchema>;
export type RespuestaComplementos = Static<typeof respuestaComplementosSchema>;
export type RespuestaVistaPreviaComplementos = Static<
  typeof respuestaVistaPreviaComplementosSchema
>;
export type AlcanceComplementos = Static<typeof alcanceComplementosSchema>;
export type AccionComplementos = Static<typeof accionComplementosSchema>;
export type RespuestaOperacionComplementos = Static<typeof respuestaOperacionComplementosSchema>;
