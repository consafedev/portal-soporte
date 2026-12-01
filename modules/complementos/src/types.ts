/** Códigos estables para validar un CFDI P sin revelar detalles internos. */
export type CodigoErrorComplemento =
  | 'XML_TOO_LARGE'
  | 'XML_DEPTH_LIMIT'
  | 'XML_NODE_LIMIT'
  | 'XML_RELATION_LIMIT'
  | 'XML_DOCTYPE_FORBIDDEN'
  | 'XML_MALFORMED'
  | 'COMPLEMENTO_ROOT_INVALID'
  | 'COMPLEMENTO_VERSION_UNSUPPORTED'
  | 'COMPLEMENTO_TYPE_UNSUPPORTED'
  | 'COMPLEMENTO_PAYMENT_VERSION_UNSUPPORTED'
  | 'COMPLEMENTO_REQUIRED_FIELD_INVALID'
  | 'COMPLEMENTO_UUID_INVALID';

/** Error de dominio con código público fijo y sin datos aportados por el XML. */
export class ErrorComplemento extends Error {
  /** Construye un error sanitizado de validación de Complementos. */
  public constructor(public readonly code: CodigoErrorComplemento) {
    super(code);
    this.name = 'ErrorComplemento';
  }
}

/** Importe de impuesto trasladado conservado exactamente como texto decimal. */
export interface TrasladoComplemento {
  /** Código SAT del impuesto. */
  readonly impuesto: string;
  /** Importe trasladado, sin conversión binaria. */
  readonly importe: string;
  /** Base gravable cuando el XML la informa. */
  readonly base?: string;
}

/** Importe de retención conservado exactamente como texto decimal. */
export interface RetencionComplemento {
  /** Código SAT del impuesto retenido. */
  readonly impuesto: string;
  /** Importe retenido, sin conversión binaria. */
  readonly importe: string;
}

/** Documento relacionado y datos de pago usados por la conciliación. */
export interface RelacionFacturaComplemento {
  /** UUID de la factura CFDI relacionada, normalizado a mayúsculas. */
  readonly uuid: string;
  /** Serie del documento relacionado, o vacío cuando falta. */
  readonly serie: string;
  /** Folio del documento relacionado, o vacío cuando falta. */
  readonly folio: string;
  /** Moneda usada en el documento relacionado, o vacío cuando falta. */
  readonly moneda: string;
  /** Parcialidad declarada como texto entero, o vacío cuando falta. */
  readonly numeroParcialidad: string;
  /** Saldo anterior textual exacto, o null cuando no es recuperable. */
  readonly saldoAnterior: string | null;
  /** Importe pagado textual exacto, o null cuando no es recuperable. */
  readonly importePagado: string | null;
  /** Saldo insoluto textual exacto, o null cuando no es recuperable. */
  readonly saldoInsoluto: string | null;
  /** Operaciones de pago candidatas asociadas a esta relación. */
  readonly operacionesPago: readonly string[];
  /** Método PUE/PPD indicado para la factura relacionada, cuando es válido. */
  readonly metodoDePagoDR: string;
  /** Forma de pago SAT del Pago que cubre esta factura, cuando es válida. */
  readonly formaDePagoP: string;
  /** Impuestos trasladados declarados por este documento relacionado. */
  readonly traslados: readonly TrasladoComplemento[];
  /** Retenciones declaradas por este documento relacionado. */
  readonly retenciones: readonly RetencionComplemento[];
}

/** Datos fiscales limitados extraídos de un CFDI P con Pagos 2.0. */
export interface DatosComplementoPago {
  /** UUID del complemento P extraído del Timbre Fiscal Digital. */
  readonly uuid: string;
  /** Fecha literal del complemento; no se convierte de zona horaria. */
  readonly fecha: string;
  /** RFC del emisor del complemento. */
  readonly rfcEmisor: string;
  /** RFC del receptor del complemento. */
  readonly rfcReceptor: string;
  /** Facturas relacionadas, en el orden de aparición del XML. */
  readonly relaciones: readonly RelacionFacturaComplemento[];
}

/** Límites configurables del parser, acotados por los máximos del módulo. */
export interface OpcionesParserComplementos {
  /** Bytes máximos de un archivo. */
  readonly tamanoMaximoBytes?: number;
  /** Profundidad máxima del árbol XML. */
  readonly profundidadMaxima?: number;
  /** Nodos máximos procesados. */
  readonly nodosMaximos?: number;
  /** Relaciones máximas por documento. */
  readonly relacionesMaximas?: number;
}
