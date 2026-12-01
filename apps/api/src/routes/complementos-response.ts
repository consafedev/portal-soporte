import { Value } from '@sinclair/typebox/value';
import {
  estadoRelacionComplementoSchema,
  respuestaVistaPreviaComplementosSchema,
  type RespuestaVistaPreviaComplementos,
} from '../../../../packages/contracts/src/complementos.js';

const CAMPOS_CONTRATO = new Set([
  'resultado',
  'tokens',
  'archivos',
  'resumen',
  'indice',
  'uuidComplemento',
  'estadoComplemento',
  'fechaCargaComplemento',
  'codigoError',
  'relacionadas',
  'encontradas',
  'faltantes',
  'pagadas',
  'contabilizadas',
  'conComplemento',
  'parcialesConComplemento',
  'otrosEstados',
  'facturas',
  'uuid',
  'estado',
  'restauracion',
  'documentoPago',
  'requiereDocumentoPago',
  'relacionesPorEliminar',
  'propuestaAlta',
  'fecha',
  'serie',
  'folio',
  'moneda',
  'totalFAC',
  'subtotalFAC',
  'importeIvaFAC',
  'retencionIsr',
  'retencionIva',
  'retencionIeps',
  'metododepago',
  'formadepago',
  'nodocumentopago',
  'sociedad',
  'creadoPor',
  'procedencia',
  'campo',
  'origen',
  'accion',
  'alcance',
  'tipo',
  'token',
]);
const ESQUEMA_PROPUESTA_ALTA = estadoRelacionComplementoSchema.properties.propuestaAlta.anyOf[0];

/** Error de contrato cuya ruta expone únicamente nombres públicos de campo e índices. */
export class ErrorRespuestaVistaPrevia extends Error {
  /** Ruta de contrato saneada, sin valores ni nombres de propiedades arbitrarias. */
  readonly campo: string;

  /** @param ruta Ruta de validación TypeBox, que se normaliza antes de conservarla. */
  constructor(ruta: string) {
    super('INVALID_COMPLEMENTOS_PREVIEW_RESPONSE');
    this.name = 'ErrorRespuestaVistaPrevia';
    this.campo = sanearRutaContrato(ruta);
  }
}

/**
 * Valida el DTO y genera el cuerpo JSON sin usar el serializador generado por Fastify.
 * @param valor Respuesta calculada por el servicio, aún sin confiar en su forma en runtime.
 * @returns Cuerpo JSON UTF-8 listo para enviarse como texto application/json.
 * @throws Error si la forma incumple el contrato o JSON no produce una cadena.
 */
export function serializarRespuestaVistaPrevia(valor: unknown): string {
  if (!Value.Check(respuestaVistaPreviaComplementosSchema, valor)) {
    for (const falla of Value.Errors(respuestaVistaPreviaComplementosSchema, valor)) {
      const detalle = obtenerDetallePropuestaInvalida(valor, falla.path);
      throw new ErrorRespuestaVistaPrevia(detalle ?? falla.path);
    }
    throw new ErrorRespuestaVistaPrevia('');
  }

  const serializado = JSON.stringify(valor as RespuestaVistaPreviaComplementos);
  if (typeof serializado !== 'string') throw new Error('INVALID_COMPLEMENTOS_PREVIEW_RESPONSE');
  return serializado;
}

/** Busca una falla dentro del objeto de propuesta cuando TypeBox resume la unión en su raíz. */
function obtenerDetallePropuestaInvalida(valor: unknown, ruta: string): string | undefined {
  if (!ruta.endsWith('/propuestaAlta')) return undefined;
  let actual: unknown = valor;
  for (const parte of ruta.split('/').filter(Boolean)) {
    actual =
      Array.isArray(actual) && /^\d+$/u.test(parte)
        ? actual[Number(parte)]
        : typeof actual === 'object' && actual !== null && parte in actual
          ? Reflect.get(actual, parte)
          : undefined;
  }
  if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) return undefined;
  for (const falla of Value.Errors(ESQUEMA_PROPUESTA_ALTA, actual)) return `${ruta}${falla.path}`;
  return undefined;
}

/** Reduce una ruta de TypeBox a campos conocidos del contrato y marcadores de índice. */
function sanearRutaContrato(ruta: string): string {
  const partes = ruta
    .split('/')
    .filter(Boolean)
    .slice(0, 12)
    .map((parte) =>
      /^\d+$/u.test(parte) ? '*' : CAMPOS_CONTRATO.has(parte) ? parte : 'campo_no_reconocido',
    );
  return partes.join('.') || 'respuesta';
}
