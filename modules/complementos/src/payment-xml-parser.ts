import { SaxesParser, type SaxesTagNS } from 'saxes';
import {
  ErrorComplemento,
  type DatosComplementoPago,
  type OpcionesParserComplementos,
  type RetencionComplemento,
  type TrasladoComplemento,
} from './types.js';

const NAMESPACE_CFDI = 'http://www.sat.gob.mx/cfd/4';
const NAMESPACE_PAGOS = 'http://www.sat.gob.mx/Pagos20';
const NAMESPACE_TIMBRE = 'http://www.sat.gob.mx/TimbreFiscalDigital';
const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DECIMAL_VALIDO = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/u;

interface RelacionParcial {
  uuid: string;
  serie: string;
  folio: string;
  moneda: string;
  numeroParcialidad: string;
  saldoAnterior: string | null;
  importePagado: string | null;
  saldoInsoluto: string | null;
  operacionesPago: string[];
  metodoDePagoDR: string;
  formaDePagoP: string;
  traslados: TrasladoComplemento[];
  retenciones: RetencionComplemento[];
}

/** Analiza CFDI 4.0 tipo P y Pagos 2.0 sin resolver DTD ni alterar el XML original.
 * @param contenido - Bytes originales recibidos en la solicitud.
 * @param opciones - Límites estructurales opcionales para pruebas controladas.
 * @returns Datos limitados del comprobante y sus documentos relacionados.
 * @throws `ErrorComplemento` con un código estable ante estructura no admitida.
 */
export function analizarComplementoPago(
  contenido: Uint8Array,
  opciones: OpcionesParserComplementos = {},
): DatosComplementoPago {
  const limiteBytes = opciones.tamanoMaximoBytes ?? 5 * 1024 * 1024;
  const limiteProfundidad = opciones.profundidadMaxima ?? 64;
  const limiteNodos = opciones.nodosMaximos ?? 100_000;
  const limiteRelaciones = opciones.relacionesMaximas ?? 20_000;
  if (contenido.byteLength === 0 || contenido.byteLength > limiteBytes) {
    throw new ErrorComplemento(contenido.byteLength === 0 ? 'XML_MALFORMED' : 'XML_TOO_LARGE');
  }

  let xml: string;
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(contenido);
  } catch {
    throw new ErrorComplemento('XML_MALFORMED');
  }

  let profundidad = 0;
  let nodos = 0;
  let raizValida = false;
  let pagos20Visto = false;
  let comprobanteVersion: string | undefined;
  let tipoComprobante: string | undefined;
  let fecha: string | undefined;
  let rfcEmisor: string | undefined;
  let rfcReceptor: string | undefined;
  let uuidComplemento: string | undefined;
  let pagoActual: { operacion: string; forma: string } | undefined;
  let relacionActual: RelacionParcial | undefined;
  const relaciones: RelacionParcial[] = [];
  const parser = new SaxesParser({ xmlns: true, position: false });

  parser.on('doctype', rechazarDoctype);
  parser.on('error', rechazarXmlMalformado);
  /** Valida la estructura fiscal y recoge exclusivamente atributos conocidos. */
  parser.on('opentag', (tag) => {
    profundidad += 1;
    nodos += 1;
    if (profundidad > limiteProfundidad) throw new ErrorComplemento('XML_DEPTH_LIMIT');
    if (nodos > limiteNodos) throw new ErrorComplemento('XML_NODE_LIMIT');
    if (profundidad === 1) {
      if (tag.local !== 'Comprobante' || tag.uri !== NAMESPACE_CFDI) {
        throw new ErrorComplemento('COMPLEMENTO_ROOT_INVALID');
      }
      raizValida = true;
      comprobanteVersion = leerAtributo(tag, 'Version');
      tipoComprobante = leerAtributo(tag, 'TipoDeComprobante');
      fecha = leerAtributo(tag, 'Fecha');
      return;
    }
    if (tag.uri === NAMESPACE_CFDI && profundidad === 2 && tag.local === 'Emisor') {
      rfcEmisor = leerAtributo(tag, 'Rfc');
    }
    if (tag.uri === NAMESPACE_CFDI && profundidad === 2 && tag.local === 'Receptor') {
      rfcReceptor = leerAtributo(tag, 'Rfc');
    }
    if (tag.uri === NAMESPACE_TIMBRE && tag.local === 'TimbreFiscalDigital') {
      if (uuidComplemento !== undefined) throw new ErrorComplemento('COMPLEMENTO_UUID_INVALID');
      uuidComplemento = leerAtributo(tag, 'UUID');
    }
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'Pagos') {
      pagos20Visto = leerAtributo(tag, 'Version') === '2.0';
    }
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'Pago') {
      pagoActual = {
        operacion: leerAtributo(tag, 'NumOperacion') ?? '',
        forma: leerFormaPago(leerAtributo(tag, 'FormaDePagoP')),
      };
    }
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'DoctoRelacionado') {
      if (relaciones.length >= limiteRelaciones) {
        throw new ErrorComplemento('XML_RELATION_LIMIT');
      }
      const uuid = leerAtributo(tag, 'IdDocumento');
      if (uuid === undefined || !UUID_VALIDO.test(uuid)) {
        throw new ErrorComplemento('COMPLEMENTO_UUID_INVALID');
      }
      relacionActual = {
        uuid: uuid.toUpperCase(),
        serie: leerAtributo(tag, 'Serie') ?? '',
        folio: leerAtributo(tag, 'Folio') ?? '',
        moneda: leerAtributo(tag, 'MonedaDR') ?? '',
        numeroParcialidad: leerAtributo(tag, 'NumParcialidad') ?? '',
        saldoAnterior: leerDecimalOpcional(tag, 'ImpSaldoAnt'),
        importePagado: leerDecimalOpcional(tag, 'ImpPagado'),
        saldoInsoluto: leerDecimalOpcional(tag, 'ImpSaldoInsoluto'),
        operacionesPago:
          pagoActual === undefined || pagoActual.operacion.length === 0
            ? []
            : [pagoActual.operacion],
        metodoDePagoDR: leerMetodoPago(leerAtributo(tag, 'MetodoDePagoDR')),
        formaDePagoP: pagoActual?.forma ?? '',
        traslados: [],
        retenciones: [],
      };
      relaciones.push(relacionActual);
    }
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'TrasladoDR' && relacionActual !== undefined) {
      const impuesto = leerAtributo(tag, 'ImpuestoDR');
      const importe = leerDecimalOpcional(tag, 'ImporteDR');
      if (impuesto !== undefined && importe !== null) {
        const base = leerDecimalOpcional(tag, 'BaseDR');
        relacionActual.traslados.push({ impuesto, importe, ...(base === null ? {} : { base }) });
      }
    }
    if (
      tag.uri === NAMESPACE_PAGOS &&
      tag.local === 'RetencionDR' &&
      relacionActual !== undefined
    ) {
      const impuesto = leerAtributo(tag, 'ImpuestoDR');
      const importe = leerDecimalOpcional(tag, 'ImporteDR');
      if (impuesto !== undefined && importe !== null)
        relacionActual.retenciones.push({ impuesto, importe });
    }
  });
  /** Cierra el contexto de relación y pago sin retener datos ajenos al CFDI P. */
  parser.on('closetag', (tag) => {
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'DoctoRelacionado') relacionActual = undefined;
    if (tag.uri === NAMESPACE_PAGOS && tag.local === 'Pago') pagoActual = undefined;
    profundidad -= 1;
  });

  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof ErrorComplemento) throw error;
    throw new ErrorComplemento('XML_MALFORMED');
  }
  if (!raizValida) throw new ErrorComplemento('COMPLEMENTO_ROOT_INVALID');
  if (comprobanteVersion !== '4.0') throw new ErrorComplemento('COMPLEMENTO_VERSION_UNSUPPORTED');
  if (tipoComprobante !== 'P') throw new ErrorComplemento('COMPLEMENTO_TYPE_UNSUPPORTED');
  if (!pagos20Visto) throw new ErrorComplemento('COMPLEMENTO_PAYMENT_VERSION_UNSUPPORTED');
  if (
    fecha === undefined ||
    !/^\d{4}-\d{2}-\d{2}T/u.test(fecha) ||
    rfcEmisor === undefined ||
    rfcReceptor === undefined ||
    uuidComplemento === undefined ||
    !UUID_VALIDO.test(uuidComplemento) ||
    relaciones.length === 0
  ) {
    throw new ErrorComplemento('COMPLEMENTO_REQUIRED_FIELD_INVALID');
  }
  return Object.freeze({
    uuid: uuidComplemento.toUpperCase(),
    fecha,
    rfcEmisor: rfcEmisor.toUpperCase(),
    rfcReceptor: rfcReceptor.toUpperCase(),
    relaciones: Object.freeze(
      relaciones.map((relacion) =>
        Object.freeze({
          ...relacion,
          operacionesPago: Object.freeze(relacion.operacionesPago),
          traslados: Object.freeze(relacion.traslados),
          retenciones: Object.freeze(relacion.retenciones),
        }),
      ),
    ),
  });
}

/** Obtiene un atributo sin aceptar valores cualificados con otro namespace. */
function leerAtributo(tag: SaxesTagNS, nombre: string): string | undefined {
  return Object.values(tag.attributes).find(
    (atributo) => atributo.local === nombre && atributo.uri === '',
  )?.value;
}

/** Conserva un decimal fiscal válido y representa ausencias como null. */
function leerDecimalOpcional(tag: SaxesTagNS, nombre: string): string | null {
  const valor = leerAtributo(tag, nombre);
  return valor !== undefined && DECIMAL_VALIDO.test(valor) ? valor : null;
}

/** Acepta únicamente los códigos de método de pago definidos por CFDI. */
function leerMetodoPago(valor: string | undefined): string {
  const normalizado = valor?.trim().toUpperCase() ?? '';
  return normalizado === 'PUE' || normalizado === 'PPD' ? normalizado : '';
}

/** Acepta únicamente claves SAT de dos dígitos para la forma de pago. */
function leerFormaPago(valor: string | undefined): string {
  const normalizado = valor?.trim() ?? '';
  return /^\d{2}$/u.test(normalizado) ? normalizado : '';
}

/** Impide el procesamiento de DTD y entidades externas antes de resolverlas. */
function rechazarDoctype(): never {
  throw new ErrorComplemento('XML_DOCTYPE_FORBIDDEN');
}

/** Traduce errores sintácticos del parser a un código estable sin reflejar XML. */
function rechazarXmlMalformado(): never {
  throw new ErrorComplemento('XML_MALFORMED');
}
