import type {
  EstadoFacturaComplemento,
  FacturaRestauracionComplemento,
  FilaFacturaComplementos,
  ProveedorComplemento,
  SociedadComplemento,
  ResultadoOperacionComplemento,
  RegistroComplementoCargado,
  ResultadoFacturaLoteComplemento,
  SesionOperacionesComplementos,
} from '../../core/src/clients/secret-custody-ports.js';

const SQL_CONSULTAR_PREFIJO =
  'SELECT uuid, estatus, nodocumentopago, metododepago, formadepago FROM factura WHERE uuid IN (';
const SQL_COMPLEMENTOS_CARGADOS_PREFIJO =
  'SELECT uuid, fecha_carga FROM complemento WHERE uuid IN (';
const SQL_SOCIEDADES_PREFIJO = 'SELECT rfc, sociedad, ambienteSap FROM sap_sociedad WHERE rfc IN (';
const SQL_PROVEEDORES_PREFIJO =
  'SELECT rfc, sociedad, ambienteSap, idProveedor FROM sap_proveedor WHERE rfc IN (';
const SQL_CONTAR_RELACIONES_PREFIJO =
  'SELECT doc_relacionado, COUNT(*) AS cantidad FROM doc_relacionado WHERE doc_relacionado IN (';
const SQL_INSERTAR =
  'INSERT INTO factura (uuid, nodocumentocontable, ejercicio, rfcReceptor, rfcEmisor, folio, serie, fecha, monedaFAC, totalFAC, subtotalFAC, importeIvaFAC, rutaXml, rutaPdf, estatus, version, fechaCarga, nea, tipoComprobante, metododepago, formadepago, numctapago, referencia, nodocumentopago, noa, creadoPor, nodocumentologistico, sociedad, retencionIsr, retencionIva, retencionIeps, moduloOrigen, detraccion_pe) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)' as const;
const SQL_MARCAR_PAGADA =
  "UPDATE factura SET estatus = 'PAGADA' WHERE uuid = ? AND estatus = 'CONTABILIZADO'" as const;
const SQL_MARCAR_PAGADAS_PREFIJO = "UPDATE factura SET estatus = 'PAGADA' WHERE uuid IN (";
const SQL_RESTAURAR_PREFIJO =
  "UPDATE factura SET estatus = 'PAGADA', nodocumentopago = CASE WHEN nodocumentopago IS NULL OR TRIM(nodocumentopago) = '' THEN CASE uuid ";
const SQL_RESTAURAR_MITAD = ' ELSE nodocumentopago END ELSE nodocumentopago END WHERE uuid IN (';
const SQL_RESTAURAR_ESTATUS = " AND estatus IN ('CON COMPLEMENTO','PARCIAL CON COMPLEMENTO')";
const SQL_ELIMINAR_RELACIONES_PREFIJO = 'DELETE FROM doc_relacionado WHERE doc_relacionado IN (';
const INSERTAR_PARAMETROS_POR_FILA = 33;
const MAX_FILAS_INSERCION_LOTE = 250;
const MAX_UUIDS_CAMBIO_LOTE = 1_000;
const MAX_FACTURAS_RESTAURACION = 250;
/** Ancho de `factura.nodocumentopago`; no se permite truncamiento implícito de MySQL. */
const MAX_LONGITUD_DOCUMENTO_PAGO = 10;

/** Valida estructura y aridad de la única consulta dinámica por cantidad de UUID. */
export function esConsultaComplementosPermitida(consulta: string, aridad: number): boolean {
  const lecturas = [
    { prefijo: SQL_CONSULTAR_PREFIJO, sufijo: ')' },
    { prefijo: SQL_COMPLEMENTOS_CARGADOS_PREFIJO, sufijo: ')' },
    { prefijo: SQL_SOCIEDADES_PREFIJO, sufijo: ') ORDER BY rfc, ambienteSap, sociedad LIMIT 2000' },
    {
      prefijo: SQL_PROVEEDORES_PREFIJO,
      sufijo: ') ORDER BY rfc, ambienteSap, sociedad, idProveedor LIMIT 2000',
    },
    { prefijo: SQL_CONTAR_RELACIONES_PREFIJO, sufijo: ') GROUP BY doc_relacionado' },
  ];
  const cantidadPlaceholders = lecturas
    .map(
      ({ prefijo, sufijo }) =>
        new RegExp(`^${escaparRegex(prefijo)}(\\?, )*\\?${escaparRegex(sufijo)}$`, 'u')
          .exec(consulta)?.[0]
          ?.match(/\?/gu)?.length,
    )
    .find((cantidad) => cantidad !== undefined);
  const valoresInsertar = consulta.startsWith(
    `${SQL_INSERTAR.slice(0, SQL_INSERTAR.indexOf('VALUES '))}VALUES `,
  )
    ? consulta.slice(consulta.indexOf('VALUES ') + 'VALUES '.length)
    : '';
  const cantidadFilasInsertar =
    valoresInsertar.length > 0 &&
    /^\((?:\?, ){32}\?\)(?:, \((?:\?, ){32}\?\))*$/u.test(valoresInsertar)
      ? (valoresInsertar.match(/\), \(/gu)?.length ?? 0) + 1
      : 0;
  const insertarLoteValido =
    cantidadFilasInsertar >= 1 &&
    cantidadFilasInsertar <= MAX_FILAS_INSERCION_LOTE &&
    aridad === cantidadFilasInsertar * INSERTAR_PARAMETROS_POR_FILA;
  const actualizarLote = `${SQL_MARCAR_PAGADAS_PREFIJO}${Array.from(
    { length: Math.min(aridad, MAX_UUIDS_CAMBIO_LOTE) },
    () => '?',
  ).join(', ')}) AND estatus = 'CONTABILIZADO'`;
  const eliminarRelaciones =
    aridad >= 1 && aridad <= MAX_FACTURAS_RESTAURACION
      ? `${SQL_ELIMINAR_RELACIONES_PREFIJO}${Array.from({ length: aridad }, () => '?').join(', ')})`
      : '';
  const restaurarCantidad = aridad >= 3 && aridad % 3 === 0 ? aridad / 3 : 0;
  return (
    (cantidadPlaceholders !== undefined &&
      cantidadPlaceholders === aridad &&
      aridad >= 1 &&
      aridad <= 2_000) ||
    (consulta === SQL_INSERTAR && aridad === INSERTAR_PARAMETROS_POR_FILA) ||
    insertarLoteValido ||
    (aridad >= 1 && aridad <= MAX_UUIDS_CAMBIO_LOTE && consulta === actualizarLote) ||
    (consulta === eliminarRelaciones && eliminarRelaciones !== '') ||
    (restaurarCantidad >= 1 &&
      restaurarCantidad <= MAX_FACTURAS_RESTAURACION &&
      consulta === crearConsultaRestauracion(restaurarCantidad)) ||
    (consulta === SQL_MARCAR_PAGADA && aridad === 1)
  );
}

/** Ejecutor privado de consultas preparadas y transacciones del módulo. */
export interface EjecutorComplementosMySql {
  /** Ejecuta una lectura permitida o escritura fija y devuelve filas limitadas. */
  ejecutar(
    consulta: string,
    parametros: readonly (string | null)[],
  ): Promise<ResultadoConsultaComplementos>;
  /** Inicia una transacción para el UUID actual. */
  iniciarTransaccion(): Promise<void>;
  /** Confirma la transacción actual. */
  confirmarTransaccion(): Promise<void>;
  /** Revierte la transacción actual. */
  revertirTransaccion(): Promise<void>;
  /** Aborta el socket actual. */
  abortar(): void;
  /** Cierra la conexión y el canal SSH asociados. */
  cerrar(): Promise<void>;
}

/** Resultado mínimo de una sentencia preparada para el adaptador de Complementos. */
export interface ResultadoConsultaComplementos {
  /** Filas resultantes del SELECT. */
  readonly rows: readonly unknown[];
  /** Filas afectadas por INSERT o UPDATE. */
  readonly affectedRows: number;
}

/** Ejecuta únicamente consultas parametrizadas del esquema fijo de Complementos.
 * @param ejecutor Adaptador de MySQL que no expone al caller el objeto de conexión.
 * @param tiempoMaximoMs Límite temporal por lectura/escritura.
 * @returns Sesión de operaciones que debe cerrarse después de la solicitud.
 */
export class SesionMysqlComplementos implements SesionOperacionesComplementos {
  private ocupada = false;
  private cerrada = false;

  /** Crea una sesión para un solo perfil y valida su tiempo de vida por consulta. */
  public constructor(
    private readonly ejecutor: EjecutorComplementosMySql,
    private readonly tiempoMaximoMs: number = 5_000,
  ) {
    if (!Number.isSafeInteger(tiempoMaximoMs) || tiempoMaximoMs < 1 || tiempoMaximoMs > 15_000) {
      throw new Error('COMPLEMENTOS_SESSION_POLICY_INVALID');
    }
  }

  /** Lee estado y documento de pago con un máximo de 2,000 parámetros ligados.
   * @param uuids UUID extraídos del XML por el parser confiable del servidor.
   * @returns Estados encontrados, sin columnas fiscales ni datos de conexión.
   */
  public async buscarEstados(
    uuids: readonly string[],
  ): Promise<readonly EstadoFacturaComplemento[]> {
    if (
      uuids.length === 0 ||
      uuids.length > 2_000 ||
      uuids.some((uuid) => !UUID_VALIDO.test(uuid))
    ) {
      throw new Error('COMPLEMENTOS_INPUT_INVALID');
    }
    const placeholders = uuids.map(() => '?').join(', ');
    const filas = await this.consultar(`${SQL_CONSULTAR_PREFIJO}${placeholders})`, uuids);
    return filas.map(leerEstadoFactura);
  }

  /** Cuenta referencias por UUID con una consulta agrupada y hasta 2,000 parámetros. */
  public async contarRelacionesDocumentoPago(
    uuids: readonly string[],
  ): Promise<readonly { readonly uuid: string; readonly cantidad: number }[]> {
    validarUuids(uuids, 2_000);
    const filas = await this.consultar(
      `${SQL_CONTAR_RELACIONES_PREFIJO}${uuids.map(() => '?').join(', ')}) GROUP BY doc_relacionado`,
      uuids,
    );
    return filas.map(leerConteoRelacion);
  }

  /** Consulta UUID y fecha de carga de hasta cien complementos, sin leer facturas. */
  public async buscarComplementosCargados(
    uuids: readonly string[],
  ): Promise<readonly RegistroComplementoCargado[]> {
    if (uuids.length === 0 || uuids.length > 200 || uuids.some((uuid) => !UUID_VALIDO.test(uuid))) {
      throw new Error('COMPLEMENTOS_INPUT_INVALID');
    }
    // Buscar ambas formas de caja mantiene la igualdad indexable aun con collation binaria.
    const parametros = uuids.flatMap((uuid) => [uuid.toUpperCase(), uuid.toLowerCase()]);
    const placeholders = parametros.map(() => '?').join(', ');
    const filas = await this.consultar(
      `${SQL_COMPLEMENTOS_CARGADOS_PREFIJO}${placeholders})`,
      parametros,
    );
    return filas.map(leerComplementoCargado);
  }

  /** Busca sociedades por RFC con placeholders y un resultado máximo de 2,000 filas.
   * @param rfcs RFC receptor extraídos del XML por el parser.
   * @returns Campos mínimos para resolver sociedad sin acceder a SAP externo.
   */
  public async buscarSociedadesPorRfc(
    rfcs: readonly string[],
  ): Promise<readonly SociedadComplemento[]> {
    validarRfcs(rfcs);
    const filas = await this.consultar(
      `${SQL_SOCIEDADES_PREFIJO}${rfcs.map(() => '?').join(', ')}) ORDER BY rfc, ambienteSap, sociedad LIMIT 2000`,
      rfcs,
    );
    return filas.map(leerSociedad);
  }

  /** Busca proveedores por RFC con placeholders y un resultado máximo de 2,000 filas.
   * @param rfcs RFC emisor extraídos del XML por el parser.
   * @returns Campos mínimos para resolver creadoPor sin acceder a SAP externo.
   */
  public async buscarProveedoresPorRfc(
    rfcs: readonly string[],
  ): Promise<readonly ProveedorComplemento[]> {
    validarRfcs(rfcs);
    const filas = await this.consultar(
      `${SQL_PROVEEDORES_PREFIJO}${rfcs.map(() => '?').join(', ')}) ORDER BY rfc, ambienteSap, sociedad, idProveedor LIMIT 2000`,
      rfcs,
    );
    return filas.map(leerProveedor);
  }

  /** Inserta una factura por el contrato de lote para conservar una sola vía transaccional. */
  public async insertarFactura(
    fila: FilaFacturaComplementos,
  ): Promise<ResultadoOperacionComplemento> {
    return (await this.insertarFacturas([fila]))[0]?.resultado ?? 'ERROR_REVERTIDO';
  }

  /** Inserta y verifica hasta 250 facturas por transacción para admitir lotes fiscales grandes.
   * @param filas Filas completas derivadas y validadas por el dominio.
   * @returns Un resultado independiente por UUID; una falla revierte solo este bloque.
   * @effects No reintenta un bloque cuyo commit tenga resultado ambiguo.
   */
  public async insertarFacturas(
    filas: readonly FilaFacturaComplementos[],
  ): Promise<readonly ResultadoFacturaLoteComplemento[]> {
    if (
      filas.length === 0 ||
      filas.length > MAX_FILAS_INSERCION_LOTE ||
      filas.some(
        (fila) =>
          !UUID_VALIDO.test(fila.uuid) || fila.estatus !== 'PAGADA' || fila.tipoComprobante !== 'I',
      )
    ) {
      throw new Error('COMPLEMENTOS_INPUT_INVALID');
    }
    const resultados = new Map<string, ResultadoOperacionComplemento>();
    let existentes = new Map<string, EstadoFacturaComplemento>();
    let candidatos: readonly FilaFacturaComplementos[] = [];
    let transaccion = false;
    let commitIniciado = false;
    try {
      await this.ejecutor.iniciarTransaccion();
      transaccion = true;
      existentes = new Map(
        (await this.buscarEstados(filas.map((fila) => fila.uuid))).map((fila) => [fila.uuid, fila]),
      );
      for (const fila of filas)
        if (existentes.has(fila.uuid.toUpperCase())) resultados.set(fila.uuid, 'YA_EXISTE');
      candidatos = filas.filter((fila) => !existentes.has(fila.uuid.toUpperCase()));
      if (candidatos.length === 0) {
        await this.ejecutor.revertirTransaccion();
        return filas.map((fila) => ({
          uuid: fila.uuid,
          resultado: resultados.get(fila.uuid) ?? 'YA_EXISTE',
        }));
      }
      const consulta = crearConsultaInsercionLote(candidatos.length);
      const parametros = candidatos.flatMap(valoresFila);
      const resultado = await this.ejecutarEnTransaccion(consulta, parametros);
      if (resultado.affectedRows !== candidatos.length)
        throw new Error('COMPLEMENTOS_INSERT_AFFECTED_ROWS_INVALID');
      commitIniciado = true;
      await this.ejecutor.confirmarTransaccion();
      transaccion = false;
    } catch {
      if (transaccion) {
        try {
          await this.ejecutor.revertirTransaccion();
        } catch {
          for (const fila of candidatos) resultados.set(fila.uuid, 'INDETERMINADO');
          return filas.map((fila) => ({
            uuid: fila.uuid,
            resultado: resultados.get(fila.uuid) ?? 'INDETERMINADO',
          }));
        }
      }
      const resultadoFallo = commitIniciado ? 'INDETERMINADO' : 'ERROR_REVERTIDO';
      for (const fila of candidatos) resultados.set(fila.uuid, resultadoFallo);
      return filas.map((fila) => ({
        uuid: fila.uuid,
        resultado: resultados.get(fila.uuid) ?? resultadoFallo,
      }));
    }
    try {
      const estados = new Map(
        (await this.buscarEstados(candidatos.map((fila) => fila.uuid))).map((fila) => [
          fila.uuid,
          fila,
        ]),
      );
      for (const fila of candidatos) {
        resultados.set(
          fila.uuid,
          estados.get(fila.uuid.toUpperCase())?.estatus === 'PAGADA'
            ? 'INSERTADA_VERIFICADA'
            : 'INDETERMINADO',
        );
      }
    } catch {
      for (const fila of candidatos) resultados.set(fila.uuid, 'INDETERMINADO');
    }
    return filas.map((fila) => ({
      uuid: fila.uuid,
      resultado: resultados.get(fila.uuid) ?? 'INDETERMINADO',
    }));
  }

  /** Cambia una única fila CONTABILIZADO a PAGADA dentro de su transacción.
   * @param uuid UUID extraído del XML validado por el parser de Complementos.
   * @returns Estado verificado o código sin detalle del driver.
   */
  public async marcarPagada(uuid: string): Promise<ResultadoOperacionComplemento> {
    return (await this.marcarPagadas([uuid]))[0]?.resultado ?? 'ERROR_REVERTIDO';
  }

  /** Cambia y verifica hasta mil estatus en una transacción para hacer viable el batch.
   * @param uuids UUID únicos de filas que la vista previa marcó `CONTABILIZADO`.
   * @returns Estado verificado por factura; un fallo no afecta otros bloques del lote.
   */
  public async marcarPagadas(
    uuids: readonly string[],
  ): Promise<readonly ResultadoFacturaLoteComplemento[]> {
    if (
      uuids.length === 0 ||
      uuids.length > MAX_UUIDS_CAMBIO_LOTE ||
      uuids.some((uuid) => !UUID_VALIDO.test(uuid))
    ) {
      throw new Error('COMPLEMENTOS_INPUT_INVALID');
    }
    const resultados = new Map<string, ResultadoOperacionComplemento>();
    let candidatos: string[] = [];
    let transaccion = false;
    let commitIniciado = false;
    try {
      await this.ejecutor.iniciarTransaccion();
      transaccion = true;
      const estados = new Map((await this.buscarEstados(uuids)).map((fila) => [fila.uuid, fila]));
      candidatos = uuids.filter(
        (uuid) => estados.get(uuid.toUpperCase())?.estatus === 'CONTABILIZADO',
      );
      for (const uuid of uuids) {
        if (candidatos.includes(uuid)) continue;
        resultados.set(
          uuid,
          estados.get(uuid.toUpperCase())?.estatus === 'PAGADA' ? 'SIN_CAMBIO' : 'ERROR_REVERTIDO',
        );
      }
      if (candidatos.length === 0) {
        await this.ejecutor.revertirTransaccion();
        return uuids.map((uuid) => ({
          uuid,
          resultado: resultados.get(uuid) ?? 'ERROR_REVERTIDO',
        }));
      }
      const consulta = `${SQL_MARCAR_PAGADAS_PREFIJO}${candidatos.map(() => '?').join(', ')}) AND estatus = 'CONTABILIZADO'`;
      const resultado = await this.ejecutarEnTransaccion(consulta, candidatos);
      if (resultado.affectedRows > candidatos.length)
        throw new Error('COMPLEMENTOS_UPDATE_AFFECTED_ROWS_INVALID');
      commitIniciado = true;
      await this.ejecutor.confirmarTransaccion();
      transaccion = false;
    } catch {
      if (transaccion) {
        try {
          await this.ejecutor.revertirTransaccion();
        } catch {
          for (const uuid of candidatos) resultados.set(uuid, 'INDETERMINADO');
          return uuids.map((uuid) => ({
            uuid,
            resultado: resultados.get(uuid) ?? 'INDETERMINADO',
          }));
        }
      }
      const resultadoFallo = commitIniciado ? 'INDETERMINADO' : 'ERROR_REVERTIDO';
      for (const uuid of candidatos) resultados.set(uuid, resultadoFallo);
      return uuids.map((uuid) => ({ uuid, resultado: resultados.get(uuid) ?? resultadoFallo }));
    }
    try {
      const estados = new Map(
        (await this.buscarEstados(candidatos)).map((fila) => [fila.uuid, fila]),
      );
      for (const uuid of candidatos) {
        resultados.set(
          uuid,
          estados.get(uuid.toUpperCase())?.estatus === 'PAGADA'
            ? 'ESTADO_ACTUALIZADO_VERIFICADO'
            : 'ERROR_REVERTIDO',
        );
      }
    } catch {
      for (const uuid of candidatos) resultados.set(uuid, 'INDETERMINADO');
    }
    return uuids.map((uuid) => ({ uuid, resultado: resultados.get(uuid) ?? 'INDETERMINADO' }));
  }

  /** Restaura hasta 250 facturas elegibles y elimina sus referencias en la misma transacción. */
  public async restaurarComplementosPrevios(
    facturas: readonly FacturaRestauracionComplemento[],
  ): Promise<readonly ResultadoFacturaLoteComplemento[]> {
    if (
      facturas.length === 0 ||
      facturas.length > MAX_FACTURAS_RESTAURACION ||
      facturas.some(
        ({ uuid, nodocumentopago }) =>
          !UUID_VALIDO.test(uuid) ||
          (nodocumentopago !== null &&
            (nodocumentopago.trim().length === 0 ||
              nodocumentopago.trim().length > MAX_LONGITUD_DOCUMENTO_PAGO)),
      ) ||
      new Set(facturas.map(({ uuid }) => uuid.toUpperCase())).size !== facturas.length
    )
      throw new Error('COMPLEMENTOS_INPUT_INVALID');

    const resultados = new Map<string, ResultadoOperacionComplemento>();
    const candidatos: FacturaRestauracionComplemento[] = [];
    const estadosPrevios = new Map<string, EstadoFacturaComplemento>();
    let transaccion = false;
    let commitIniciado = false;
    try {
      await this.ejecutor.iniciarTransaccion();
      transaccion = true;
      const estados = new Map(
        (await this.buscarEstados(facturas.map(({ uuid }) => uuid))).map((fila) => [
          fila.uuid,
          fila,
        ]),
      );
      for (const [uuid, estado] of estados) estadosPrevios.set(uuid, estado);
      for (const factura of facturas) {
        const estado = estados.get(factura.uuid.toUpperCase());
        const elegible =
          estado?.estatus === 'CON COMPLEMENTO' || estado?.estatus === 'PARCIAL CON COMPLEMENTO';
        if (!elegible) {
          resultados.set(
            factura.uuid,
            estado?.estatus === 'PAGADA' ? 'SIN_CAMBIO' : 'ERROR_REVERTIDO',
          );
          continue;
        }
        if (!estado?.nodocumentopago?.trim() && !factura.nodocumentopago?.trim()) {
          resultados.set(factura.uuid, 'ERROR_REVERTIDO');
          continue;
        }
        candidatos.push(factura);
      }
      if (candidatos.length === 0) {
        await this.ejecutor.revertirTransaccion();
        transaccion = false;
        return facturas.map(({ uuid }) => ({
          uuid,
          resultado: resultados.get(uuid) ?? 'ERROR_REVERTIDO',
        }));
      }
      const consultaActualizar = crearConsultaRestauracion(candidatos.length);
      const parametrosActualizar = [
        ...candidatos.flatMap(({ uuid, nodocumentopago }) => [uuid, nodocumentopago]),
        ...candidatos.map(({ uuid }) => uuid),
      ];
      const actualizados = await this.ejecutarEnTransaccion(
        consultaActualizar,
        parametrosActualizar,
      );
      if (actualizados.affectedRows !== candidatos.length)
        throw new Error('COMPLEMENTOS_RESTORE_AFFECTED_ROWS_INVALID');
      const consultaEliminar = `${SQL_ELIMINAR_RELACIONES_PREFIJO}${candidatos.map(() => '?').join(', ')})`;
      await this.ejecutarEnTransaccion(
        consultaEliminar,
        candidatos.map(({ uuid }) => uuid),
      );
      commitIniciado = true;
      await this.ejecutor.confirmarTransaccion();
      transaccion = false;
    } catch {
      if (transaccion) {
        try {
          await this.ejecutor.revertirTransaccion();
        } catch {
          for (const factura of candidatos) resultados.set(factura.uuid, 'INDETERMINADO');
          return facturas.map(({ uuid }) => ({
            uuid,
            resultado: resultados.get(uuid) ?? 'ERROR_REVERTIDO',
          }));
        }
      }
      const fallo = commitIniciado ? 'INDETERMINADO' : 'ERROR_REVERTIDO';
      for (const factura of candidatos) resultados.set(factura.uuid, fallo);
      return facturas.map(({ uuid }) => ({
        uuid,
        resultado: resultados.get(uuid) ?? 'ERROR_REVERTIDO',
      }));
    }

    try {
      const uuidCandidatos = candidatos.map(({ uuid }) => uuid);
      const estados = new Map(
        (await this.buscarEstados(uuidCandidatos)).map((fila) => [fila.uuid, fila]),
      );
      const relaciones = new Map(
        (await this.contarRelacionesDocumentoPago(uuidCandidatos)).map((fila) => [
          fila.uuid,
          fila.cantidad,
        ]),
      );
      for (const factura of candidatos) {
        const estado = estados.get(factura.uuid.toUpperCase());
        const estadoPrevio = estadosPrevios.get(factura.uuid.toUpperCase());
        const documentoEsperado = estadoPrevio?.nodocumentopago?.trim()
          ? estadoPrevio.nodocumentopago
          : factura.nodocumentopago;
        resultados.set(
          factura.uuid,
          estado?.estatus === 'PAGADA' &&
            documentoEsperado === estado.nodocumentopago &&
            (relaciones.get(factura.uuid.toUpperCase()) ?? 0) === 0
            ? 'ESTADO_ACTUALIZADO_VERIFICADO'
            : 'INDETERMINADO',
        );
      }
    } catch {
      for (const factura of candidatos) resultados.set(factura.uuid, 'INDETERMINADO');
    }
    return facturas.map(({ uuid }) => ({
      uuid,
      resultado: resultados.get(uuid) ?? 'ERROR_REVERTIDO',
    }));
  }

  /** Cierra la sesión y aborta su conexión de manera idempotente. */
  public async cerrar(): Promise<void> {
    if (this.cerrada) return;
    this.cerrada = true;
    this.ejecutor.abortar();
    await this.ejecutor.cerrar().catch(() => undefined);
  }

  /** Ejecuta una consulta fija con timeout por llamada y protege contra uso concurrente. */
  private async consultar(
    consulta: string,
    parametros: readonly (string | null)[],
  ): Promise<readonly unknown[]> {
    if (this.cerrada || this.ocupada) throw new Error('COMPLEMENTOS_SESSION_UNAVAILABLE');
    if (
      !esConsultaComplementosPermitida(consulta, parametros.length) &&
      consulta !== SQL_INSERTAR &&
      consulta !== SQL_MARCAR_PAGADA
    ) {
      throw new Error('COMPLEMENTOS_QUERY_NOT_ALLOWED');
    }
    this.ocupada = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const plazo = new Promise<never>((_, rechazar) => {
        timer = setTimeout(() => {
          this.ejecutor.abortar();
          rechazar(new Error('COMPLEMENTOS_QUERY_TIMEOUT'));
        }, this.tiempoMaximoMs);
      });
      const resultado = await Promise.race([this.ejecutor.ejecutar(consulta, parametros), plazo]);
      return resultado.rows;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.ocupada = false;
    }
  }

  /** Ejecuta una sentencia de escritura solo después de iniciar transacción. */
  private async ejecutarEnTransaccion(
    consulta: string,
    parametros: readonly (string | null)[],
  ): Promise<ResultadoConsultaComplementos> {
    const actualizarRestauracion = consulta.startsWith(SQL_RESTAURAR_PREFIJO);
    const eliminarRelaciones = consulta.startsWith(SQL_ELIMINAR_RELACIONES_PREFIJO);
    if (
      this.cerrada ||
      this.ocupada ||
      !esConsultaComplementosPermitida(consulta, parametros.length) ||
      (consulta !== SQL_INSERTAR &&
        !consulta.startsWith('INSERT INTO factura (') &&
        consulta !== SQL_MARCAR_PAGADA &&
        !consulta.startsWith(SQL_MARCAR_PAGADAS_PREFIJO) &&
        !actualizarRestauracion &&
        !eliminarRelaciones)
    ) {
      throw new Error('COMPLEMENTOS_QUERY_NOT_ALLOWED');
    }
    this.ocupada = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const plazo = new Promise<never>((_, rechazar) => {
        timer = setTimeout(() => {
          this.ejecutor.abortar();
          rechazar(new Error('COMPLEMENTOS_QUERY_TIMEOUT'));
        }, this.tiempoMaximoMs);
      });
      return await Promise.race([this.ejecutor.ejecutar(consulta, parametros), plazo]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.ocupada = false;
    }
  }
}

/** Construye la sentencia condicional fija para restaurar un bloque acotado de facturas. */
function crearConsultaRestauracion(cantidad: number): string {
  const casos = Array.from({ length: cantidad }, () => 'WHEN ? THEN ?').join(' ');
  const uuids = Array.from({ length: cantidad }, () => '?').join(', ');
  return `${SQL_RESTAURAR_PREFIJO}${casos}${SQL_RESTAURAR_MITAD}${uuids})${SQL_RESTAURAR_ESTATUS}`;
}

/** Forma una sentencia multi-fila únicamente a partir de un conteo acotado por servidor. */
function crearConsultaInsercionLote(cantidad: number): string {
  const prefijo = SQL_INSERTAR.slice(0, SQL_INSERTAR.indexOf('VALUES ') + 'VALUES '.length);
  const tupla = `(${Array.from({ length: INSERTAR_PARAMETROS_POR_FILA }, () => '?').join(', ')})`;
  return `${prefijo}${Array.from({ length: cantidad }, () => tupla).join(', ')}`;
}

const UUID_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Valida UUID distintos y limita el tamaño antes de construir placeholders. */
function validarUuids(uuids: readonly string[], limite: number): void {
  if (
    uuids.length === 0 ||
    uuids.length > limite ||
    uuids.some((uuid) => !UUID_VALIDO.test(uuid)) ||
    new Set(uuids.map((uuid) => uuid.toUpperCase())).size !== uuids.length
  )
    throw new Error('COMPLEMENTOS_INPUT_INVALID');
}

/** Lee un conteo agrupado sin admitir valores numéricos fuera del rango seguro. */
function leerConteoRelacion(fila: unknown): { readonly uuid: string; readonly cantidad: number } {
  if (typeof fila !== 'object' || fila === null) throw new Error('COMPLEMENTOS_RESULT_INVALID');
  const uuid = Reflect.get(fila, 'doc_relacionado');
  const cantidadRaw = Reflect.get(fila, 'cantidad');
  const cantidad = typeof cantidadRaw === 'number' ? cantidadRaw : Number(cantidadRaw);
  if (
    typeof uuid !== 'string' ||
    !UUID_VALIDO.test(uuid) ||
    !Number.isSafeInteger(cantidad) ||
    cantidad < 0
  )
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  return { uuid: uuid.toUpperCase(), cantidad };
}

/** Valida estructura mínima de una fila MySQL sin reflejar datos de entrada. */
function leerEstadoFactura(fila: unknown): EstadoFacturaComplemento {
  if (typeof fila !== 'object' || fila === null || !('uuid' in fila) || !('estatus' in fila)) {
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  }
  const uuid = Reflect.get(fila, 'uuid');
  const estatus = Reflect.get(fila, 'estatus');
  if (typeof uuid !== 'string' || !UUID_VALIDO.test(uuid))
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  const nodocumentopago = Reflect.get(fila, 'nodocumentopago');
  const metododepago = Reflect.get(fila, 'metododepago');
  const formadepago = Reflect.get(fila, 'formadepago');
  return {
    uuid: uuid.toUpperCase(),
    estatus: typeof estatus === 'string' ? estatus : '',
    nodocumentopago: typeof nodocumentopago === 'string' ? nodocumentopago : null,
    metododepago: typeof metododepago === 'string' ? metododepago : null,
    formadepago: typeof formadepago === 'string' ? formadepago : null,
  };
}

/** Valida los dos campos mínimos del registro de complemento para UI. */
function leerComplementoCargado(fila: unknown): RegistroComplementoCargado {
  if (typeof fila !== 'object' || fila === null) throw new Error('COMPLEMENTOS_RESULT_INVALID');
  const uuid = Reflect.get(fila, 'uuid');
  const fechaCarga = Reflect.get(fila, 'fecha_carga');
  if (typeof uuid !== 'string' || !UUID_VALIDO.test(uuid)) {
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  }
  const fecha =
    fechaCarga instanceof Date
      ? fechaCarga.toISOString()
      : typeof fechaCarga === 'string'
        ? fechaCarga.trim()
        : '';
  if (fecha.length === 0 || fecha.length > 64) throw new Error('COMPLEMENTOS_RESULT_INVALID');
  return { uuid: uuid.toUpperCase(), fechaCarga: fecha };
}

/** Valida la lista acotada de RFC antes de unir valores solo mediante parámetros. */
function validarRfcs(rfcs: readonly string[]): void {
  if (
    rfcs.length === 0 ||
    rfcs.length > 2_000 ||
    rfcs.some((rfc) => !/^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/u.test(rfc))
  ) {
    throw new Error('COMPLEMENTOS_INPUT_INVALID');
  }
}

/** Convierte una fila de sap_sociedad en su contrato mínimo. */
function leerSociedad(fila: unknown): SociedadComplemento {
  if (typeof fila !== 'object' || fila === null) throw new Error('COMPLEMENTOS_RESULT_INVALID');
  const rfc = Reflect.get(fila, 'rfc');
  const sociedad = Reflect.get(fila, 'sociedad');
  const ambienteSap = Reflect.get(fila, 'ambienteSap');
  if ([rfc, sociedad, ambienteSap].some((valor) => typeof valor !== 'string')) {
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  }
  return {
    rfc: (rfc as string).toUpperCase(),
    sociedad: sociedad as string,
    ambienteSap: ambienteSap as string,
  };
}

/** Convierte una fila de sap_proveedor en su contrato mínimo. */
function leerProveedor(fila: unknown): ProveedorComplemento {
  if (typeof fila !== 'object' || fila === null) throw new Error('COMPLEMENTOS_RESULT_INVALID');
  const rfc = Reflect.get(fila, 'rfc');
  const sociedad = Reflect.get(fila, 'sociedad');
  const ambienteSap = Reflect.get(fila, 'ambienteSap');
  const idProveedor = Reflect.get(fila, 'idProveedor');
  if ([rfc, sociedad, ambienteSap, idProveedor].some((valor) => typeof valor !== 'string')) {
    throw new Error('COMPLEMENTOS_RESULT_INVALID');
  }
  return {
    rfc: (rfc as string).toUpperCase(),
    sociedad: sociedad as string,
    ambienteSap: ambienteSap as string,
    idProveedor: idProveedor as string,
  };
}

/** Escapa un prefijo SQL constante para formar una validación de placeholders. */
function escaparRegex(valor: string): string {
  return valor.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Convierte una fila fija en parámetros posicionales sin interpolar valores al SQL. */
function valoresFila(fila: FilaFacturaComplementos): readonly string[] {
  return [
    fila.uuid,
    fila.nodocumentocontable,
    fila.ejercicio,
    fila.rfcReceptor,
    fila.rfcEmisor,
    fila.folio,
    fila.serie,
    fila.fecha,
    fila.monedaFAC,
    fila.totalFAC,
    fila.subtotalFAC,
    fila.importeIvaFAC,
    fila.rutaXml,
    fila.rutaPdf,
    fila.estatus,
    fila.version,
    fila.fechaCarga,
    fila.nea,
    fila.tipoComprobante,
    fila.metododepago,
    fila.formadepago,
    fila.numctapago,
    fila.referencia,
    fila.nodocumentopago,
    fila.noa,
    fila.creadoPor,
    fila.nodocumentologistico,
    fila.sociedad,
    fila.retencionIsr,
    fila.retencionIva,
    fila.retencionIeps,
    fila.moduloOrigen,
    fila.detraccion_pe,
  ];
}
