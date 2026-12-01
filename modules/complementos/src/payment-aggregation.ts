import type {
  DatosComplementoPago,
  RelacionFacturaComplemento,
  RetencionComplemento,
} from './types.js';

/** Ancho máximo permitido por la columna `factura.nodocumentopago`. */
const MAX_LONGITUD_DOCUMENTO_PAGO = 10;

/** Relación de factura acompañada del origen CFDI que permitirá mapearla. */
export interface RelacionConOrigenComplemento extends RelacionFacturaComplemento {
  /** Identidad del archivo de origen, limitada a datos fiscales necesarios. */
  readonly complemento: Pick<DatosComplementoPago, 'uuid' | 'fecha' | 'rfcEmisor' | 'rfcReceptor'>;
  /** Retenciones fiscales extraídas de Pagos 2.0. */
  readonly retenciones: readonly RetencionComplemento[];
}

/** Relación ingresada al agrupador y el índice de su CFDI dentro del lote. */
export interface EntradaRelacionComplemento {
  /** Índice cero-based del archivo dentro de la solicitud. */
  readonly indiceComplemento: number;
  /** Relación validada producida por el parser. */
  readonly relacion: RelacionConOrigenComplemento;
}

/** Grupo deduplicado por UUID para contar y mutar una factura una sola vez. */
export interface GrupoRelacionesComplemento {
  /** UUID canónico de la factura destino. */
  readonly uuid: string;
  /** Relaciones distintas y ordenadas como llegaron en el lote. */
  readonly relaciones: readonly RelacionConOrigenComplemento[];
  /** Índices de complementos que referencian la factura. */
  readonly indicesComplemento: readonly number[];
}

/** Valores recuperados de catálogos locales para completar la factura del complemento. */
export interface EnriquecimientoFacturaComplemento {
  /** Sociedad encontrada para el RFC receptor y ambiente seleccionado. */
  readonly sociedad?: string;
  /** Proveedor encontrado para el RFC emisor y contexto de sociedad. */
  readonly creadoPor?: string;
  /** Documento de pago reutilizable de una factura hermana existente. */
  readonly documentoPagoHermana?: string;
  /** Método de pago reutilizable de una factura hermana del mismo complemento. */
  readonly metodoDePagoHermana?: string;
  /** Forma de pago reutilizable de una factura hermana del mismo complemento. */
  readonly formaDePagoHermana?: string;
}

/** Valores exactos destinados a las treinta y tres columnas de `factura`. */
export interface FilaFacturaComplemento {
  /** UUID fiscal del documento relacionado. */
  readonly uuid: string;
  /** Número de documento contable, vacío cuando no se recupera. */
  readonly nodocumentocontable: string;
  /** Año de la fecha calculada. */
  readonly ejercicio: string;
  /** RFC receptor del complemento relacionado. */
  readonly rfcReceptor: string;
  /** RFC emisor del complemento relacionado. */
  readonly rfcEmisor: string;
  /** Folio informado en el documento relacionado. */
  readonly folio: string;
  /** Serie informada en el documento relacionado. */
  readonly serie: string;
  /** Fecha del CFDI P menos un día calendario. */
  readonly fecha: string;
  /** Moneda del documento relacionado. */
  readonly monedaFAC: string;
  /** Importe total reconstruido o cero marcado por procedencia. */
  readonly totalFAC: string;
  /** Base neta derivada del total y los impuestos observados. */
  readonly subtotalFAC: string;
  /** Traslados IVA tipo 002. */
  readonly importeIvaFAC: string;
  /** Texto trazable que identifica el alta automática del módulo. */
  readonly rutaXml: 'Agregado automáticamente por Complementos';
  /** No se carga un PDF desde el complemento. */
  readonly rutaPdf: string;
  /** El módulo registra facturas relacionadas con pago como PAGADA. */
  readonly estatus: 'PAGADA';
  /** Versión de CFDI validada por el parser. */
  readonly version: '4.0';
  /** Fecha de carga del servidor en formato MySQL. */
  readonly fechaCarga: string;
  /** Entrada de mercancía, vacía cuando no se recupera. */
  readonly nea: string;
  /** Una factura asociada al complemento es CFDI de ingreso. */
  readonly tipoComprobante: 'I';
  /** Método de pago original no se deriva del CFDI P. */
  readonly metododepago: string;
  /** Forma de pago original no se deriva si no viene informada inequívocamente. */
  readonly formadepago: string;
  /** Cuenta de pago opcional, no inferida. */
  readonly numctapago: string;
  /** Serie y folio disponibles del documento relacionado. */
  readonly referencia: string;
  /** Operación de pago única, si la informa el complemento. */
  readonly nodocumentopago: string;
  /** Orden de compra, vacía cuando no se recupera. */
  readonly noa: string;
  /** Usuario creador del sistema externo, no inferido. */
  readonly creadoPor: string;
  /** Documento logístico, vacío cuando no se recupera. */
  readonly nodocumentologistico: string;
  /** Sociedad SAP no se consulta ni se infiere. */
  readonly sociedad: string;
  /** Retención federal ISR. */
  readonly retencionIsr: string;
  /** Retención federal IVA. */
  readonly retencionIva: string;
  /** Retención federal IEPS. */
  readonly retencionIeps: string;
  /** Identifica el origen como referencias/complementos. */
  readonly moduloOrigen: 'REF';
  /** Detracción no recuperable, con cero de procedencia marcada. */
  readonly detraccion_pe: string;
  /** Procedencia de valores inferidos o no recuperables. */
  readonly procedencia: Readonly<
    Record<
      string,
      | 'EXTRAIDO'
      | 'RECUPERADO'
      | 'CALCULADO'
      | 'BASE_NETA_DERIVADA'
      | 'NO_DISPONIBLE_CERO'
      | 'NO_DISPONIBLE_VACIO'
      | 'VALOR_PREDETERMINADO'
    >
  >;
}

/** Agrupa por UUID y evita duplicar relaciones idénticas del mismo complemento.
 * @param entradas - Relaciones obtenidas de todos los CFDI del lote.
 * @returns Grupos estables por UUID y sus índices de origen.
 */
export function agruparRelacionesPago(
  entradas: readonly EntradaRelacionComplemento[],
): readonly GrupoRelacionesComplemento[] {
  const grupos = new Map<
    string,
    { relaciones: RelacionConOrigenComplemento[]; indices: Set<number>; huellas: Set<string> }
  >();
  for (const entrada of entradas) {
    const uuid = entrada.relacion.uuid.toUpperCase();
    const grupo = grupos.get(uuid) ?? {
      relaciones: [],
      indices: new Set<number>(),
      huellas: new Set<string>(),
    };
    const huella = JSON.stringify(entrada.relacion);
    if (!grupo.huellas.has(huella)) {
      grupo.relaciones.push(entrada.relacion);
      grupo.huellas.add(huella);
    }
    grupo.indices.add(entrada.indiceComplemento);
    grupos.set(uuid, grupo);
  }
  return [...grupos.entries()].map(([uuid, grupo]) => ({
    uuid,
    relaciones: Object.freeze(grupo.relaciones),
    indicesComplemento: Object.freeze([...grupo.indices].sort((a, b) => a - b)),
  }));
}

/** Calcula y documenta el mapeo de una factura relacionada al DDL de `factura`.
 * @param relaciones - Pagos/relaciones que componen el alcance seleccionado.
 * @param fechaCarga - Instante del servidor usado para marcar la importación.
 * @param enriquecimiento - Valores opcionales resueltos por RFC, ambiente y facturas hermanas.
 * @returns Fila de 33 columnas con procedencia de datos sensibles a interpretación.
 * @throws Error con código estable si el grupo mezcla contextos fiscales incompatibles.
 */
export function mapearFacturaComplemento(
  relaciones: readonly RelacionConOrigenComplemento[],
  fechaCarga: Date,
  enriquecimiento: EnriquecimientoFacturaComplemento = {},
): FilaFacturaComplemento {
  const primera = relaciones[0];
  if (primera === undefined || relaciones.some((relacion) => relacion.uuid !== primera.uuid)) {
    throw new Error('COMPLEMENTO_RELATION_CONTEXT_INVALID');
  }
  if (
    relaciones.some(
      (relacion) =>
        relacion.complemento.rfcEmisor !== primera.complemento.rfcEmisor ||
        relacion.complemento.rfcReceptor !== primera.complemento.rfcReceptor,
    )
  ) {
    throw new Error('COMPLEMENTO_RELATION_CONTEXT_INVALID');
  }
  const fecha = restarUnDiaCalendario(primera.complemento.fecha);
  const total = reconstruirTotal(relaciones);
  const traslados = relaciones.flatMap((relacion) => relacion.traslados);
  const retenciones = relaciones.flatMap((relacion) => relacion.retenciones);
  const totalTraslados = sumarDecimales(traslados.map((impuesto) => impuesto.importe));
  const totalRetenciones = sumarDecimales(retenciones.map((impuesto) => impuesto.importe));
  const iva = sumarDecimales(
    traslados.filter((impuesto) => impuesto.impuesto === '002').map((impuesto) => impuesto.importe),
  );
  const isr = sumarDecimales(
    retenciones
      .filter((impuesto) => impuesto.impuesto === '001')
      .map((impuesto) => impuesto.importe),
  );
  const ivaRetenido = sumarDecimales(
    retenciones
      .filter((impuesto) => impuesto.impuesto === '002')
      .map((impuesto) => impuesto.importe),
  );
  const ieps = sumarDecimales(
    retenciones
      .filter((impuesto) => impuesto.impuesto === '003')
      .map((impuesto) => impuesto.importe),
  );
  const subtotal = total === null ? null : sumarCentavos(total, totalRetenciones, totalTraslados);
  const operaciones = new Set(
    relaciones
      .flatMap((relacion) => relacion.operacionesPago)
      .map((operacion) => operacion.trim())
      .filter(Boolean),
  );
  const operacionUnica = operaciones.size === 1 ? ([...operaciones][0] ?? '') : '';
  const documentoPagoXml =
    operacionUnica.length <= MAX_LONGITUD_DOCUMENTO_PAGO ? operacionUnica : '';
  const documentoPagoHermana = normalizarDocumentoPago(enriquecimiento.documentoPagoHermana);
  const documentoPago =
    documentoPagoXml ||
    (operaciones.size === 0 || operacionUnica.length > MAX_LONGITUD_DOCUMENTO_PAGO
      ? documentoPagoHermana
      : '');
  const metodoDePagoXml = resolverValorUnico(relaciones.map((relacion) => relacion.metodoDePagoDR));
  const formaDePagoXml = resolverValorUnico(relaciones.map((relacion) => relacion.formaDePagoP));
  const metodoDePagoHermana = normalizarMetodoDePago(enriquecimiento.metodoDePagoHermana);
  const formaDePagoHermana = normalizarFormaDePago(enriquecimiento.formaDePagoHermana);
  const metododepago = metodoDePagoXml ?? metodoDePagoHermana ?? 'PPD';
  const formadepago = formaDePagoXml ?? formaDePagoHermana ?? '99';
  const monetarios: Record<string, string | null> = {
    totalFAC: total === null ? null : desdeCentavos(aCentavos(total)),
    subtotalFAC: subtotal,
    importeIvaFAC: iva,
    retencionIsr: isr,
    retencionIva: ivaRetenido,
    retencionIeps: ieps,
  };
  const procedencia: Record<
    string,
    | 'EXTRAIDO'
    | 'RECUPERADO'
    | 'CALCULADO'
    | 'BASE_NETA_DERIVADA'
    | 'NO_DISPONIBLE_CERO'
    | 'NO_DISPONIBLE_VACIO'
    | 'VALOR_PREDETERMINADO'
    | 'VALOR_PREDETERMINADO'
  > = {
    uuid: 'EXTRAIDO',
    rfcEmisor: 'EXTRAIDO',
    rfcReceptor: 'EXTRAIDO',
    fecha: 'CALCULADO',
    ejercicio: 'CALCULADO',
    subtotalFAC: subtotal === null ? 'NO_DISPONIBLE_CERO' : 'BASE_NETA_DERIVADA',
    totalFAC: total === null ? 'NO_DISPONIBLE_CERO' : 'CALCULADO',
    importeIvaFAC: 'CALCULADO',
    retencionIsr: 'CALCULADO',
    retencionIva: 'CALCULADO',
    retencionIeps: 'CALCULADO',
    nodocumentopago:
      documentoPago.length === 0
        ? 'NO_DISPONIBLE_VACIO'
        : documentoPagoXml.length > 0
          ? 'EXTRAIDO'
          : 'RECUPERADO',
    sociedad: enriquecimiento.sociedad ? 'RECUPERADO' : 'NO_DISPONIBLE_VACIO',
    creadoPor: enriquecimiento.creadoPor ? 'RECUPERADO' : 'NO_DISPONIBLE_VACIO',
    metododepago: metodoDePagoXml
      ? 'EXTRAIDO'
      : metodoDePagoHermana
        ? 'RECUPERADO'
        : 'VALOR_PREDETERMINADO',
    formadepago: formaDePagoXml
      ? 'EXTRAIDO'
      : formaDePagoHermana
        ? 'RECUPERADO'
        : 'VALOR_PREDETERMINADO',
  };
  for (const [campo, valor] of Object.entries(monetarios)) {
    if (valor === null) monetarios[campo] = '0';
  }
  const serie = primera.serie;
  const folio = primera.folio;
  const resultado: FilaFacturaComplemento = {
    uuid: primera.uuid.toUpperCase(),
    nodocumentocontable: '',
    ejercicio: fecha.slice(0, 4),
    rfcReceptor: primera.complemento.rfcReceptor,
    rfcEmisor: primera.complemento.rfcEmisor,
    folio,
    serie,
    fecha,
    monedaFAC: primera.moneda,
    totalFAC: monetarios['totalFAC'] ?? '0',
    subtotalFAC: monetarios['subtotalFAC'] ?? '0',
    importeIvaFAC: monetarios['importeIvaFAC'] ?? '0',
    rutaXml: 'Agregado automáticamente por Complementos',
    rutaPdf: '',
    estatus: 'PAGADA',
    version: '4.0',
    fechaCarga: formatearFechaCarga(fechaCarga),
    nea: '',
    tipoComprobante: 'I',
    metododepago,
    formadepago,
    numctapago: '',
    referencia: `${serie}${folio}`,
    nodocumentopago: documentoPago,
    noa: '',
    creadoPor: enriquecimiento.creadoPor ?? '',
    nodocumentologistico: '',
    sociedad: enriquecimiento.sociedad ?? '',
    retencionIsr: monetarios['retencionIsr'] ?? '0',
    retencionIva: monetarios['retencionIva'] ?? '0',
    retencionIeps: monetarios['retencionIeps'] ?? '0',
    moduloOrigen: 'REF',
    detraccion_pe: '0',
    procedencia: Object.freeze({
      ...procedencia,
      detraccion_pe: 'NO_DISPONIBLE_CERO' as const,
      ...(serie.length === 0
        ? { serie: 'NO_DISPONIBLE_VACIO' as const }
        : { serie: 'EXTRAIDO' as const }),
      ...(folio.length === 0
        ? { folio: 'NO_DISPONIBLE_VACIO' as const }
        : { folio: 'EXTRAIDO' as const }),
    }),
  };
  return resultado;
}

/** Obtiene un valor XML solo cuando las relaciones aportan una única opción válida. */
function resolverValorUnico(valores: readonly string[]): string | null {
  const validos = new Set(valores.map((valor) => valor.trim()).filter(Boolean));
  return validos.size === 1 ? ([...validos][0] ?? null) : null;
}

/** Descarta documentos vacíos o mayores al ancho de la columna destino, sin truncarlos. */
function normalizarDocumentoPago(valor: string | undefined): string {
  const documento = valor?.trim() ?? '';
  return documento.length <= MAX_LONGITUD_DOCUMENTO_PAGO ? documento : '';
}

/** Valida el método almacenado en una factura hermana antes de reutilizarlo. */
function normalizarMetodoDePago(valor: string | undefined): string | null {
  const normalizado = valor?.trim().toUpperCase() ?? '';
  return normalizado === 'PPD' || normalizado === 'PUE' ? normalizado : null;
}

/** Valida la forma de pago almacenada en una factura hermana antes de reutilizarla. */
function normalizarFormaDePago(valor: string | undefined): string | null {
  const normalizado = valor?.trim() ?? '';
  return /^\d{2}$/u.test(normalizado) ? normalizado : null;
}

/** Resta un día de calendario a una fecha CFDI sin conversión por zona horaria. */
function restarUnDiaCalendario(fechaHora: string): string {
  const fecha = fechaHora.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(fecha)) throw new Error('COMPLEMENTO_DATE_INVALID');
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const instante = Date.UTC(anio ?? 0, (mes ?? 1) - 1, dia ?? 1) - 86_400_000;
  const resultado = new Date(instante).toISOString().slice(0, 10);
  if (
    new Date(Date.UTC(anio ?? 0, (mes ?? 1) - 1, dia ?? 1)).toISOString().slice(0, 10) !== fecha
  ) {
    throw new Error('COMPLEMENTO_DATE_INVALID');
  }
  return resultado;
}

/** Reconstruye total por una secuencia íntegra de parcialidades y saldos. */
function reconstruirTotal(relaciones: readonly RelacionConOrigenComplemento[]): string | null {
  const ordenadas = [...relaciones].sort(
    (a, b) => Number(a.numeroParcialidad) - Number(b.numeroParcialidad),
  );
  if (
    ordenadas.length === 0 ||
    ordenadas.some(
      (item) =>
        item.saldoAnterior === null || item.importePagado === null || item.saldoInsoluto === null,
    )
  )
    return null;
  let saldoInicial: string | null = null;
  let saldoEsperado: string | null = null;
  for (let indice = 0; indice < ordenadas.length; indice += 1) {
    const relacion = ordenadas[indice];
    if (relacion === undefined || Number(relacion.numeroParcialidad) !== indice + 1) return null;
    const anterior = relacion.saldoAnterior;
    const pagado = relacion.importePagado;
    const insoluto = relacion.saldoInsoluto;
    if (
      anterior === null ||
      pagado === null ||
      insoluto === null ||
      restarDecimales(anterior, pagado) !== normalizarDecimal(insoluto)
    )
      return null;
    if (saldoEsperado !== null && normalizarDecimal(anterior) !== saldoEsperado) return null;
    if (indice === 0) saldoInicial = normalizarDecimal(anterior);
    saldoEsperado = normalizarDecimal(insoluto);
  }
  return saldoEsperado === '0' ? saldoInicial : null;
}

/** Suma valores monetarios a centavos con aritmética entera exacta. */
function sumarCentavos(total: string, retenciones: string, menosTraslados: string): string {
  const valor = aCentavos(total) + aCentavos(retenciones) - aCentavos(menosTraslados);
  return desdeCentavos(valor);
}

/** Suma una lista decimal aplicando redondeo monetario definido al centavo. */
function sumarDecimales(importes: readonly string[]): string {
  return desdeCentavos(importes.reduce((suma, importe) => suma + aCentavos(importe), 0n));
}

/** Convierte decimal textual a centavos con redondeo aritmético al más próximo. */
function aCentavos(importe: string): bigint {
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/u.test(importe))
    throw new Error('COMPLEMENTO_AMOUNT_INVALID');
  const [entero = '0', fraccion = ''] = importe.split('.');
  const micro = BigInt(entero) * 1_000_000n + BigInt(fraccion.padEnd(6, '0'));
  const signo = micro < 0n ? -1n : 1n;
  const absoluto = micro < 0n ? -micro : micro;
  return signo * ((absoluto + 5_000n) / 10_000n);
}

/** Resta dos decimales normalizados a seis posiciones sin usar `number`. */
function restarDecimales(izquierdo: string, derecho: string): string {
  return normalizarDecimal(desdeMicro(aMicro(izquierdo) - aMicro(derecho)));
}

/** Alinea texto decimal a micro unidades para comparar ecuaciones de saldo. */
function aMicro(valor: string): bigint {
  const [entero = '0', fraccion = ''] = valor.split('.');
  return BigInt(entero) * 1_000_000n + BigInt(fraccion.padEnd(6, '0'));
}

/** Convierte micro unidades a texto decimal sin ceros finales. */
function desdeMicro(valor: bigint): string {
  const entero = valor / 1_000_000n;
  const fraccion = (valor % 1_000_000n).toString().padStart(6, '0').replace(/0+$/u, '');
  return fraccion.length === 0 ? entero.toString() : `${entero}.${fraccion}`;
}

/** Normaliza un decimal validado para comparar valores de saldo. */
function normalizarDecimal(valor: string): string {
  const [entero = '0', fraccion = ''] = valor.split('.');
  const normalizada = fraccion.replace(/0+$/u, '');
  return normalizada.length === 0 ? entero : `${entero}.${normalizada}`;
}

/** Convierte centavos enteros a decimal SQL con exactamente dos posiciones. */
function desdeCentavos(valor: bigint): string {
  const absoluto = valor < 0n ? -valor : valor;
  const prefijo = valor < 0n ? '-' : '';
  return `${prefijo}${absoluto / 100n}.${(absoluto % 100n).toString().padStart(2, '0')}`;
}

/** Formatea fecha de carga de servidor para el parámetro MySQL. */
function formatearFechaCarga(fecha: Date): string {
  if (Number.isNaN(fecha.getTime())) throw new Error('COMPLEMENTO_LOAD_DATE_INVALID');
  return fecha.toISOString().slice(0, 19).replace('T', ' ');
}
