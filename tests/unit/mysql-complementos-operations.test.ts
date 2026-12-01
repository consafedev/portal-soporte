import { describe, expect, it } from 'vitest';
import {
  esConsultaComplementosPermitida,
  SesionMysqlComplementos,
  type EjecutorComplementosMySql,
  type ResultadoConsultaComplementos,
} from '../../packages/connectors/src/mysql-complementos-operations.js';
import type {
  FacturaRestauracionComplemento,
  FilaFacturaComplementos,
} from '../../packages/core/src/clients/secret-custody-ports.js';

const UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Crea una fila sintética para verificar únicamente el contrato fijo del conector. */
function crearFila(): FilaFacturaComplementos {
  return {
    uuid: UUID,
    nodocumentocontable: '',
    ejercicio: '2025',
    rfcReceptor: 'BBB010101BBB',
    rfcEmisor: 'AAA010101AAA',
    folio: '7',
    serie: 'A',
    fecha: '2025-12-31',
    monedaFAC: 'MXN',
    totalFAC: '116.00',
    subtotalFAC: '100.00',
    importeIvaFAC: '16.00',
    rutaXml: 'Agregado automáticamente por Complementos',
    rutaPdf: '',
    estatus: 'PAGADA',
    version: '4.0',
    fechaCarga: '2026-11-24 12:00:00',
    nea: '',
    tipoComprobante: 'I',
    metododepago: '',
    formadepago: '',
    numctapago: '',
    referencia: 'A7',
    nodocumentopago: '',
    noa: '',
    creadoPor: '',
    nodocumentologistico: '',
    sociedad: '',
    retencionIsr: '0.00',
    retencionIva: '0.00',
    retencionIeps: '0.00',
    moduloOrigen: 'REF',
    detraccion_pe: '0',
  };
}

/** Simula lecturas y mutaciones con almacenamiento privado en memoria de prueba. */
class EjecutorSintetico implements EjecutorComplementosMySql {
  public readonly sentencias: string[] = [];
  public resultadoEstado: readonly unknown[] | null = null;
  public fallarConsultaQueIniciaCon: string | null = null;
  public documentoPagoConfirmadoOverride: string | null = null;
  private estado = new Map<string, string>();
  public readonly documentosPago = new Map<string, string | null>();
  public readonly relaciones = new Map<string, number>();
  private relacionesEliminadas: string[] = [];
  private staged: Array<{ uuid: string; estatus: string; nodocumentopago?: string }> = [];
  private transaction = false;

  /** Aplica los comandos preparados a un estado sintético sin conexión de cliente. */
  public async ejecutar(
    consulta: string,
    parametros: readonly (string | null)[],
  ): Promise<ResultadoConsultaComplementos> {
    this.sentencias.push(consulta);
    if (this.fallarConsultaQueIniciaCon && consulta.startsWith(this.fallarConsultaQueIniciaCon))
      throw new Error('ERROR_SINTETICO_DE_CONSULTA');
    if (
      consulta.startsWith(
        'SELECT uuid, estatus, nodocumentopago, metododepago, formadepago FROM factura WHERE uuid IN (',
      )
    ) {
      return {
        rows:
          this.resultadoEstado ??
          parametros.flatMap((uuid) => {
            const estatus = this.estado.get(uuid ?? '');
            return estatus === undefined
              ? []
              : [{ uuid, estatus, nodocumentopago: this.documentosPago.get(uuid ?? '') ?? null }];
          }),
        affectedRows: 0,
      };
    }
    if (
      consulta.startsWith(
        'SELECT doc_relacionado, COUNT(*) AS cantidad FROM doc_relacionado WHERE doc_relacionado IN (',
      )
    ) {
      return {
        rows: parametros.flatMap((uuid) => {
          const cantidad = this.relaciones.get(uuid ?? '');
          return cantidad === undefined || cantidad === 0
            ? []
            : [{ doc_relacionado: uuid, cantidad }];
        }),
        affectedRows: 0,
      };
    }
    if (consulta.startsWith('SELECT rfc, sociedad, ambienteSap FROM sap_sociedad WHERE rfc IN (')) {
      return { rows: [], affectedRows: 0 };
    }
    if (
      consulta.startsWith(
        'SELECT rfc, sociedad, ambienteSap, idProveedor FROM sap_proveedor WHERE rfc IN (',
      )
    ) {
      return { rows: [], affectedRows: 0 };
    }
    if (consulta.startsWith('INSERT INTO factura')) {
      const cantidad = parametros.length / 33;
      for (let indice = 0; indice < cantidad; indice += 1) {
        this.staged.push({ uuid: parametros[indice * 33] ?? '', estatus: 'PAGADA' });
      }
      return { rows: [], affectedRows: cantidad };
    }
    if (consulta.startsWith("UPDATE factura SET estatus = 'PAGADA', nodocumentopago = CASE")) {
      const cantidad = parametros.length / 3;
      const uuids = parametros.slice(cantidad * 2).map((uuid) => uuid ?? '');
      for (let indice = 0; indice < cantidad; indice += 1) {
        const uuid = parametros[indice * 2] ?? '';
        const documento = parametros[indice * 2 + 1];
        if (
          this.estado.get(uuid) === 'CON COMPLEMENTO' ||
          this.estado.get(uuid) === 'PARCIAL CON COMPLEMENTO'
        ) {
          this.staged.push({
            uuid,
            estatus: 'PAGADA',
            ...(!this.documentosPago.get(uuid)?.trim() && documento
              ? { nodocumentopago: documento }
              : {}),
          });
        }
      }
      return { rows: [], affectedRows: uuids.length };
    }
    if (consulta.startsWith('UPDATE factura SET estatus')) {
      let affectedRows = 0;
      for (const valor of parametros) {
        const uuid = valor ?? '';
        if (this.estado.get(uuid) === 'CONTABILIZADO') {
          this.estado.set(uuid, 'PAGADA');
          affectedRows += 1;
        }
      }
      return { rows: [], affectedRows };
    }
    if (consulta.startsWith('DELETE FROM doc_relacionado WHERE doc_relacionado IN (')) {
      this.relacionesEliminadas.push(...parametros.map((uuid) => uuid ?? ''));
      return {
        rows: [],
        affectedRows: parametros.reduce(
          (suma, uuid) => suma + (this.relaciones.get(uuid ?? '') ?? 0),
          0,
        ),
      };
    }
    throw new Error('SQL_NO_PERMITIDO');
  }

  /** Inicia la transacción sintética. */
  public async iniciarTransaccion(): Promise<void> {
    this.transaction = true;
  }
  /** Confirma cambios staged y los vuelve visibles a la lectura de postcondición. */
  public async confirmarTransaccion(): Promise<void> {
    for (const fila of this.staged) {
      this.estado.set(fila.uuid, fila.estatus);
      if (fila.nodocumentopago)
        this.documentosPago.set(
          fila.uuid,
          this.documentoPagoConfirmadoOverride ?? fila.nodocumentopago,
        );
    }
    for (const uuid of this.relacionesEliminadas) this.relaciones.set(uuid, 0);
    this.staged = [];
    this.relacionesEliminadas = [];
    this.transaction = false;
  }
  /** Descarta cambios aún no confirmados. */
  public async revertirTransaccion(): Promise<void> {
    this.staged = [];
    this.relacionesEliminadas = [];
    this.transaction = false;
  }
  /** Aborta no-op porque el ejecutor no mantiene sockets. */
  public abortar(): void {}
  /** Cierra no-op porque el ejecutor solo usa memoria efímera. */
  public async cerrar(): Promise<void> {}
  /** Inyecta estado para probar transición conditional de estado. */
  public establecer(uuid: string, estatus: string): void {
    this.estado.set(uuid, estatus);
  }
  /** Expone el estado sintético para aserciones posteriores a una reversión. */
  public estadoDe(uuid: string): string | undefined {
    return this.estado.get(uuid);
  }
}

describe('operaciones MySQL tipadas de Complementos', () => {
  it('solo admite SELECT de estados, INSERT de 33 parámetros y UPDATE condicional', () => {
    expect(
      esConsultaComplementosPermitida(
        'SELECT uuid, fecha_carga FROM complemento WHERE uuid IN (?, ?)',
        2,
      ),
    ).toBe(true);
    expect(
      esConsultaComplementosPermitida(
        `UPDATE factura SET estatus = 'PAGADA' WHERE uuid IN (?, ?) AND estatus = 'CONTABILIZADO'`,
        2,
      ),
    ).toBe(true);
    expect(esConsultaComplementosPermitida('SELECT * FROM complemento', 1)).toBe(false);
    expect(
      esConsultaComplementosPermitida(
        'SELECT uuid, estatus, nodocumentopago, metododepago, formadepago FROM factura WHERE uuid IN (?, ?)',
        2,
      ),
    ).toBe(true);
    expect(
      esConsultaComplementosPermitida(
        'SELECT rfc, sociedad, ambienteSap FROM sap_sociedad WHERE rfc IN (?) ORDER BY rfc, ambienteSap, sociedad LIMIT 2000',
        1,
      ),
    ).toBe(true);
    expect(
      esConsultaComplementosPermitida(
        'SELECT rfc, sociedad, ambienteSap, idProveedor FROM sap_proveedor WHERE rfc IN (?) ORDER BY rfc, ambienteSap, sociedad, idProveedor LIMIT 2000',
        1,
      ),
    ).toBe(true);
    expect(esConsultaComplementosPermitida('SELECT * FROM factura', 1)).toBe(false);
    expect(esConsultaComplementosPermitida('UPDATE factura SET estatus = ?', 1)).toBe(false);
  });

  it('permite exclusivamente las consultas fijas de conteo, restauración y eliminación relacionadas', () => {
    expect(
      esConsultaComplementosPermitida(
        'SELECT doc_relacionado, COUNT(*) AS cantidad FROM doc_relacionado WHERE doc_relacionado IN (?, ?) GROUP BY doc_relacionado',
        2,
      ),
    ).toBe(true);
    expect(
      esConsultaComplementosPermitida(
        "UPDATE factura SET estatus = 'PAGADA', nodocumentopago = CASE WHEN nodocumentopago IS NULL OR TRIM(nodocumentopago) = '' THEN CASE uuid WHEN ? THEN ? ELSE nodocumentopago END ELSE nodocumentopago END WHERE uuid IN (?) AND estatus IN ('CON COMPLEMENTO','PARCIAL CON COMPLEMENTO')",
        3,
      ),
    ).toBe(true);
    expect(
      esConsultaComplementosPermitida(
        'DELETE FROM doc_relacionado WHERE doc_relacionado IN (?)',
        1,
      ),
    ).toBe(true);
    expect(esConsultaComplementosPermitida('DELETE FROM factura', 0)).toBe(false);
  });

  it('consulta complemento.uuid con ambas cajas y devuelve fecha_carga', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.ejecutar = async (consulta, parametros) => {
      ejecutor.sentencias.push(consulta);
      expect(parametros).toEqual([UUID.toUpperCase(), UUID.toLowerCase()]);
      return {
        rows: [{ uuid: UUID.toLowerCase(), fecha_carga: '2026-10-07 12:00:00' }],
        affectedRows: 0,
      };
    };
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.buscarComplementosCargados([UUID])).resolves.toEqual([
      { uuid: UUID.toUpperCase(), fechaCarga: '2026-10-07 12:00:00' },
    ]);
    expect(ejecutor.sentencias).toEqual([
      'SELECT uuid, fecha_carga FROM complemento WHERE uuid IN (?, ?)',
    ]);
  });

  it('inserta varios registros en un bloque transaccional y verifica cada UUID', async () => {
    const ejecutor = new EjecutorSintetico();
    const segundaFila = { ...crearFila(), uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.insertarFacturas([crearFila(), segundaFila])).resolves.toEqual([
      { uuid: UUID, resultado: 'INSERTADA_VERIFICADA' },
      { uuid: segundaFila.uuid, resultado: 'INSERTADA_VERIFICADA' },
    ]);
    expect(
      ejecutor.sentencias.filter((consulta) => consulta.startsWith('INSERT INTO factura')),
    ).toHaveLength(1);
    expect(
      ejecutor.sentencias.filter((consulta) => consulta.startsWith('SELECT uuid, estatus')),
    ).toHaveLength(2);
  });

  it('inserta en una transacción individual y confirma PAGADA con lectura posterior', async () => {
    const ejecutor = new EjecutorSintetico();
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.insertarFactura(crearFila())).resolves.toBe('INSERTADA_VERIFICADA');
    expect(
      ejecutor.sentencias.some((sentencia) => sentencia.startsWith('INSERT INTO factura')),
    ).toBe(true);
    expect(
      ejecutor.sentencias.filter((sentencia) => sentencia.startsWith('SELECT uuid')),
    ).toHaveLength(2);
  });

  it('limita consultas de catálogos a RFC parametrizados y formas fijas', async () => {
    const ejecutor = new EjecutorSintetico();
    const sesion = new SesionMysqlComplementos(ejecutor);
    await sesion.buscarSociedadesPorRfc(['BBB010101BBB']);
    await sesion.buscarProveedoresPorRfc(['AAA010101AAA']);
    expect(ejecutor.sentencias).toEqual([
      'SELECT rfc, sociedad, ambienteSap FROM sap_sociedad WHERE rfc IN (?) ORDER BY rfc, ambienteSap, sociedad LIMIT 2000',
      'SELECT rfc, sociedad, ambienteSap, idProveedor FROM sap_proveedor WHERE rfc IN (?) ORDER BY rfc, ambienteSap, sociedad, idProveedor LIMIT 2000',
    ]);
  });

  it('lee método y forma desde estados existentes para permitir recuperación en Complementos', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.resultadoEstado = [
      { uuid: UUID, estatus: 'PAGADA', metododepago: 'PUE', formadepago: '28' },
    ];
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.buscarEstados([UUID])).resolves.toEqual([
      {
        uuid: UUID.toUpperCase(),
        estatus: 'PAGADA',
        nodocumentopago: null,
        metododepago: 'PUE',
        formadepago: '28',
      },
    ]);
  });

  it('cambia exclusivamente CONTABILIZADO a PAGADA y no altera PAGADA', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.establecer(UUID, 'CONTABILIZADO');
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.marcarPagada(UUID)).resolves.toBe('ESTADO_ACTUALIZADO_VERIFICADO');
    ejecutor.establecer(UUID, 'PAGADA');
    await expect(sesion.marcarPagada(UUID)).resolves.toBe('SIN_CAMBIO');
  });

  it('actualiza un lote de CONTABILIZADO y verifica estados sin tocar PAGADA', async () => {
    const ejecutor = new EjecutorSintetico();
    const segundoUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    ejecutor.establecer(UUID, 'CONTABILIZADO');
    ejecutor.establecer(segundoUuid, 'PAGADA');
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(sesion.marcarPagadas([UUID, segundoUuid])).resolves.toEqual([
      { uuid: UUID, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' },
      { uuid: segundoUuid, resultado: 'SIN_CAMBIO' },
    ]);
  });

  it('restaura solo estatus elegibles y elimina cero o más relaciones en una transacción', async () => {
    const ejecutor = new EjecutorSintetico();
    const parcial = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    ejecutor.establecer(UUID, 'CON COMPLEMENTO');
    ejecutor.establecer(parcial, 'PARCIAL CON COMPLEMENTO');
    ejecutor.relaciones.set(UUID, 2);
    ejecutor.relaciones.set(parcial, 0);
    const sesion = new SesionMysqlComplementos(ejecutor);
    const facturas: readonly FacturaRestauracionComplemento[] = [
      { uuid: UUID, nodocumentopago: 'P-100' },
      { uuid: parcial, nodocumentopago: 'P-200' },
    ];

    await expect(sesion.restaurarComplementosPrevios(facturas)).resolves.toEqual([
      { uuid: UUID, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' },
      { uuid: parcial, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' },
    ]);
    expect(ejecutor.sentencias.some((sql) => sql.startsWith('DELETE FROM doc_relacionado'))).toBe(
      true,
    );
    expect(ejecutor.relaciones.get(UUID)).toBe(0);
    expect(ejecutor.relaciones.get(parcial)).toBe(0);
  });

  it('preserva nodocumentopago cuando la factura ya tiene un valor no vacío', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.establecer(UUID, 'CON COMPLEMENTO');
    ejecutor.documentosPago.set(UUID, 'DOC-EXIST');
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(
      sesion.restaurarComplementosPrevios([{ uuid: UUID, nodocumentopago: 'DOC-NUEVO' }]),
    ).resolves.toEqual([{ uuid: UUID, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' }]);
    expect(ejecutor.documentosPago.get(UUID)).toBe('DOC-EXIST');
  });

  it('rechaza documentos mayores a VARCHAR(10) y no valida una lectura distinta a la esperada', async () => {
    const demasiadoLargo = new EjecutorSintetico();
    demasiadoLargo.establecer(UUID, 'CON COMPLEMENTO');
    const sesionLarga = new SesionMysqlComplementos(demasiadoLargo);
    await expect(
      sesionLarga.restaurarComplementosPrevios([
        { uuid: UUID, nodocumentopago: 'DOCUMENTO-LARGO' },
      ]),
    ).rejects.toThrow('COMPLEMENTOS_INPUT_INVALID');
    expect(demasiadoLargo.sentencias).toEqual([]);

    const truncado = new EjecutorSintetico();
    truncado.establecer(UUID, 'CON COMPLEMENTO');
    truncado.documentoPagoConfirmadoOverride = 'DOC-RECORT';
    const sesionTruncada = new SesionMysqlComplementos(truncado);
    await expect(
      sesionTruncada.restaurarComplementosPrevios([{ uuid: UUID, nodocumentopago: 'DOC-ESPER' }]),
    ).resolves.toEqual([{ uuid: UUID, resultado: 'INDETERMINADO' }]);
  });

  it('no modifica facturas fuera de CON o PARCIAL CON COMPLEMENTO', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.establecer(UUID, 'CONTABILIZADO');
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(
      sesion.restaurarComplementosPrevios([{ uuid: UUID, nodocumentopago: 'DOC-NUEVO' }]),
    ).resolves.toEqual([{ uuid: UUID, resultado: 'ERROR_REVERTIDO' }]);
    expect(ejecutor.estadoDe(UUID)).toBe('CONTABILIZADO');
    expect(ejecutor.sentencias.some((sql) => sql.startsWith('DELETE FROM doc_relacionado'))).toBe(
      false,
    );
  });

  it('revierte estado, documento y borrado si falla el borrado de relaciones', async () => {
    const ejecutor = new EjecutorSintetico();
    ejecutor.establecer(UUID, 'CON COMPLEMENTO');
    ejecutor.relaciones.set(UUID, 2);
    ejecutor.fallarConsultaQueIniciaCon = 'DELETE FROM doc_relacionado';
    const sesion = new SesionMysqlComplementos(ejecutor);

    await expect(
      sesion.restaurarComplementosPrevios([{ uuid: UUID, nodocumentopago: 'DOC-SINT' }]),
    ).resolves.toEqual([{ uuid: UUID, resultado: 'ERROR_REVERTIDO' }]);
    expect(ejecutor.relaciones.get(UUID)).toBe(2);
    expect(ejecutor.documentosPago.has(UUID)).toBe(false);
    expect(ejecutor.estadoDe(UUID)).toBe('CON COMPLEMENTO');
  });

  it('no permite restauraciones mayores a 250 UUID por transacción', async () => {
    const ejecutor = new EjecutorSintetico();
    const sesion = new SesionMysqlComplementos(ejecutor);
    const facturas = Array.from({ length: 251 }, (_, indice) => ({
      uuid: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, '0')}`,
      nodocumentopago: null,
    }));
    await expect(sesion.restaurarComplementosPrevios(facturas)).rejects.toThrow(
      'COMPLEMENTOS_INPUT_INVALID',
    );
    expect(ejecutor.sentencias).toEqual([]);
  });
});
