import { describe, expect, it } from 'vitest';
import {
  ErrorComplementos,
  ServicioComplementos,
} from '../../apps/api/src/clients/complementos-service.js';
import type { ServicioAccesoCliente } from '../../apps/api/src/clients/client-access-service.js';
import type { ServicioPerfilesConexion } from '../../apps/api/src/clients/connection-profile-service.js';
import type { EscritorAuditoriaAuth, RelojAuth } from '../../packages/core/src/auth/ports.js';
import type {
  ResultadoOperacionComplemento,
  SesionOperacionesComplementos,
} from '../../packages/core/src/clients/secret-custody-ports.js';

const CLIENTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERFIL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FACTURA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FACTURA_HERMANA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const RFC_EMISOR = 'AAA010101AAA';
const RFC_RECEPTOR = 'BBB010101BBB';

/** Construye un complemento sintético sin RFC ni datos personales reales. */
function crearXml(
  opciones: {
    sinOperacion?: boolean;
    conHermana?: boolean;
    operacionPago?: string;
    operacionesPagoAdicionales?: readonly string[];
    metodoDePago?: string;
    formaDePago?: string;
    cantidadRelaciones?: number;
    desplazamientoUuid?: number;
    uuidComplemento?: string;
  } = {},
): Uint8Array {
  const operacion = opciones.sinOperacion
    ? ''
    : ` NumOperacion="${opciones.operacionPago ?? 'P-1'}"`;
  const metodoDePago = opciones.metodoDePago ? ` MetodoDePagoDR="${opciones.metodoDePago}"` : '';
  const formaDePago = opciones.formaDePago ? ` FormaDePagoP="${opciones.formaDePago}"` : '';
  const uuid = (indice: number): string =>
    `00000000-0000-4000-8000-${String(indice + (opciones.desplazamientoUuid ?? 0)).padStart(12, '0')}`;
  const referencias =
    opciones.cantidadRelaciones === undefined
      ? [FACTURA, ...(opciones.conHermana ? [FACTURA_HERMANA] : [])]
      : Array.from({ length: opciones.cantidadRelaciones }, (_, indice) => uuid(indice + 1));
  const relaciones = referencias
    .map(
      (idDocumento, indice) =>
        `<p:DoctoRelacionado IdDocumento="${idDocumento}" Serie="A" Folio="${String(indice + 1)}" MonedaDR="MXN"${indice === 0 ? metodoDePago : ''} NumParcialidad="1" ImpSaldoAnt="116.00" ImpPagado="116.00" ImpSaldoInsoluto="0.00"><p:ImpuestosDR><p:TrasladosDR><p:TrasladoDR ImpuestoDR="002" ImporteDR="16.00"/></p:TrasladosDR></p:ImpuestosDR></p:DoctoRelacionado>`,
    )
    .join('');
  const pagosAdicionales = (opciones.operacionesPagoAdicionales ?? [])
    .map(
      (operacion) =>
        `<p:Pago NumOperacion="${operacion}"><p:DoctoRelacionado IdDocumento="${FACTURA}"/></p:Pago>`,
    )
    .join('');
  const uuidComplemento = opciones.uuidComplemento ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  return new TextEncoder().encode(`<?xml version="1.0"?>
<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" xmlns:p="http://www.sat.gob.mx/Pagos20" Version="4.0" TipoDeComprobante="P" Fecha="2026-01-01T00:00:00">
  <c:Emisor Rfc="${RFC_EMISOR}"/><c:Receptor Rfc="${RFC_RECEPTOR}"/>
  <c:Complemento><t:TimbreFiscalDigital UUID="${uuidComplemento}"/><p:Pagos Version="2.0"><p:Pago${operacion}${formaDePago}>${relaciones}</p:Pago>${pagosAdicionales}</p:Pagos></c:Complemento>
</c:Comprobante>`);
}

/** Prepara servicio autorizado con destino sintético en memoria y auditoría capturada. */
function crearServicio() {
  const estados = new Map<
    string,
    {
      estatus: string;
      nodocumentopago?: string | null;
      metododepago?: string | null;
      formadepago?: string | null;
    }
  >();
  const complementosCargados = new Map<string, string>();
  const capacidades: string[] = [];
  const eventos: Array<{ action: string; outcome: string }> = [];
  const uuidsMarcados: string[] = [];
  const uuidsRestaurados: string[] = [];
  const tamanosLotesRestaurados: number[] = [];
  const relacionesDocumentoPago = new Map<string, number>();
  const sociedades = [
    { rfc: RFC_RECEPTOR, sociedad: '2000', ambienteSap: 'QAS' },
    { rfc: RFC_RECEPTOR, sociedad: '1000', ambienteSap: 'E1P' },
  ];
  const proveedores = [
    { rfc: RFC_EMISOR, sociedad: '2000', ambienteSap: 'QAS', idProveedor: 'PROV000002' },
    { rfc: RFC_EMISOR, sociedad: '1000', ambienteSap: 'E1P', idProveedor: 'PROV000001' },
  ];
  const ambientes = [
    {
      id: 'env-e1p',
      clientId: CLIENTE,
      codigo: 'E1P',
      nombre: 'Producción',
      estado: 'ACTIVE' as const,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    },
  ];
  let inserciones = 0;
  let ultimaFila: unknown;
  let siguienteToken = 0;
  const sesion: SesionOperacionesComplementos = {
    buscarEstados: async (uuids) =>
      uuids.flatMap((uuid) => {
        const estado = estados.get(uuid);
        return estado === undefined ? [] : [{ uuid, ...estado }];
      }),
    buscarComplementosCargados: async (uuids) =>
      uuids.flatMap((uuid) => {
        const fechaCarga = complementosCargados.get(uuid.toUpperCase());
        return fechaCarga === undefined ? [] : [{ uuid: uuid.toUpperCase(), fechaCarga }];
      }),
    contarRelacionesDocumentoPago: async (uuids) =>
      uuids.flatMap((uuid) => {
        const cantidad = relacionesDocumentoPago.get(uuid.toUpperCase());
        return cantidad === undefined ? [] : [{ uuid: uuid.toUpperCase(), cantidad }];
      }),
    insertarFactura: async (fila): Promise<ResultadoOperacionComplemento> => {
      inserciones += 1;
      ultimaFila = fila;
      estados.set(fila.uuid, { estatus: fila.estatus, nodocumentopago: fila.nodocumentopago });
      return 'INSERTADA_VERIFICADA';
    },
    insertarFacturas: async (filas) =>
      filas.map((fila) => {
        inserciones += 1;
        ultimaFila = fila;
        estados.set(fila.uuid, { estatus: fila.estatus, nodocumentopago: fila.nodocumentopago });
        return { uuid: fila.uuid, resultado: 'INSERTADA_VERIFICADA' as const };
      }),
    marcarPagada: async (uuid): Promise<ResultadoOperacionComplemento> => {
      uuidsMarcados.push(uuid);
      if (estados.get(uuid)?.estatus !== 'CONTABILIZADO') return 'ERROR_REVERTIDO';
      estados.set(uuid, { estatus: 'PAGADA' });
      return 'ESTADO_ACTUALIZADO_VERIFICADO';
    },
    marcarPagadas: async (uuids) =>
      uuids.map((uuid) => {
        uuidsMarcados.push(uuid);
        if (estados.get(uuid)?.estatus !== 'CONTABILIZADO') {
          return { uuid, resultado: 'ERROR_REVERTIDO' as const };
        }
        estados.set(uuid, { estatus: 'PAGADA' });
        return { uuid, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' as const };
      }),
    restaurarComplementosPrevios: async (facturas) => {
      tamanosLotesRestaurados.push(facturas.length);
      return facturas.map(({ uuid, nodocumentopago }) => {
        uuidsRestaurados.push(uuid);
        const estado = estados.get(uuid);
        if (
          estado === undefined ||
          !['CON COMPLEMENTO', 'PARCIAL CON COMPLEMENTO'].includes(estado.estatus)
        ) {
          return { uuid, resultado: 'ERROR_REVERTIDO' as const };
        }
        estados.set(uuid, {
          ...estado,
          estatus: 'PAGADA',
          nodocumentopago: estado.nodocumentopago?.trim() || nodocumentopago,
        });
        relacionesDocumentoPago.set(uuid, 0);
        return { uuid, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' as const };
      });
    },
    buscarSociedadesPorRfc: async () => sociedades,
    buscarProveedoresPorRfc: async () => proveedores,
    cerrar: async () => undefined,
  };
  const acceso = {
    exigir: async (_actor: unknown, _clientId: string, capacidad: string) => {
      capacidades.push(capacidad);
    },
    listarClientes: async () => [
      { id: CLIENTE, nombre: 'Cliente sintético', estado: 'ACTIVE' as const },
    ],
  } as unknown as Pick<ServicioAccesoCliente, 'exigir' | 'listarClientes'>;
  const perfiles = {
    listar: async () => [{ id: PERFIL, clientId: CLIENTE, estado: 'ACTIVE' as const }],
    abrirOperacionesComplementos: async () => sesion,
  } as unknown as Pick<ServicioPerfilesConexion, 'abrirOperacionesComplementos' | 'listar'>;
  const auditoria = {
    registrar: async (evento) => {
      eventos.push({ action: evento.action, outcome: evento.outcome });
    },
  } satisfies EscritorAuditoriaAuth;
  const reloj = { ahora: () => new Date('2026-11-24T20:00:00.000Z') } satisfies RelojAuth;
  const clientes = {
    listarAmbientesSap: async () => ambientes,
  };
  const servicio = new ServicioComplementos(
    acceso,
    perfiles,
    auditoria,
    reloj,
    () => `token-sintetico-${String(++siguienteToken).padStart(32, '0')}`,
    clientes,
  );
  return {
    servicio,
    sesion,
    estados,
    complementosCargados,
    capacidades,
    eventos,
    uuidsMarcados,
    uuidsRestaurados,
    tamanosLotesRestaurados,
    relacionesDocumentoPago,
    sociedades,
    proveedores,
    ambientes,
    get inserciones() {
      return inserciones;
    },
    get ultimaFila() {
      return ultimaFila;
    },
  };
}

const solicitud = {
  actor: { actorUserId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', requestId: 'req-sintetico' },
  clientId: CLIENTE,
  profileId: PERFIL,
  archivos: [crearXml()],
  senal: new AbortController().signal,
};

describe('ServicioComplementos', () => {
  it('analiza seis complementos con 2,100 facturas únicas cada uno', async () => {
    const contexto = crearServicio();
    const cantidadPorComplemento = 2_100;
    const archivos = Array.from({ length: 6 }, (_, indice) =>
      crearXml({
        cantidadRelaciones: cantidadPorComplemento,
        desplazamientoUuid: indice * cantidadPorComplemento,
        uuidComplemento: `00000000-0000-4000-8000-${String(indice + 100).padStart(12, '0')}`,
      }),
    );

    const previa = await contexto.servicio.previsualizar({ ...solicitud, archivos });

    expect(previa.resultado.archivos).toHaveLength(6);
    expect(previa.resultado.resumen).toMatchObject({ relacionadas: 12_600, faltantes: 12_600 });
    expect(previa.resultado.archivos.every((archivo) => archivo.facturas.length === 2_100)).toBe(
      true,
    );
    const token = previa.tokens.find(
      (item) => item.accion === 'INSERTAR_FALTANTES' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const operacion = await contexto.servicio.ejecutar(
      { ...solicitud, archivos },
      token.token,
      token.accion,
      token.alcance,
    );

    expect(operacion.resultados).toHaveLength(12_600);
    expect(contexto.inserciones).toBe(12_600);
    expect(operacion.validacion.resumen).toMatchObject({ relacionadas: 12_600, faltantes: 0 });
  }, 30_000);

  it('muestra si el UUID del complemento está cargado y su fecha de carga', async () => {
    const contexto = crearServicio();
    const uuidComplemento = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    contexto.complementosCargados.set(uuidComplemento.toUpperCase(), '2026-10-07 12:00:00');

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]).toMatchObject({
      uuidComplemento: uuidComplemento.toUpperCase(),
      estadoComplemento: 'CARGADO',
      fechaCargaComplemento: '2026-10-07 12:00:00',
    });
  });

  it('indica No cargado cuando el UUID aún no existe en la tabla complemento', async () => {
    const contexto = crearServicio();

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]).toMatchObject({
      estadoComplemento: 'NO_CARGADO',
      fechaCargaComplemento: null,
    });
  });

  it('reconcilia UUID faltante, exige capacidades y confirma una sola inserción PAGADA', async () => {
    const contexto = crearServicio();
    const previa = await contexto.servicio.previsualizar(solicitud);
    expect(previa.resultado.resumen).toMatchObject({
      relacionadas: 1,
      faltantes: 1,
      encontradas: 0,
    });
    expect(previa.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      fecha: '2025-12-31',
      totalFAC: '116.00',
      importeIvaFAC: '16.00',
      nodocumentopago: 'P-1',
      sociedad: '1000',
      creadoPor: 'PROV000001',
    });
    const token = previa.tokens.find(
      (item) => item.accion === 'INSERTAR_FALTANTES' && item.alcance.tipo === 'LOTE',
    );
    expect(token).toBeDefined();
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const ejecutada = await contexto.servicio.ejecutar(
      solicitud,
      token.token,
      token.accion,
      token.alcance,
    );
    expect(ejecutada.resultados).toEqual([
      { uuid: FACTURA.toUpperCase(), resultado: 'INSERTADA_VERIFICADA' },
    ]);
    expect(ejecutada.validacion.resumen).toMatchObject({
      encontradas: 1,
      faltantes: 0,
      pagadas: 1,
    });
    expect(contexto.inserciones).toBe(1);
    expect(contexto.ultimaFila).toMatchObject({
      nodocumentopago: 'P-1',
      sociedad: '1000',
      creadoPor: 'PROV000001',
      metododepago: 'PPD',
      formadepago: '99',
    });
    expect(contexto.capacidades).toContain('complementos:read');
    expect(contexto.capacidades).toContain('complementos:insert-missing');
    expect(
      contexto.eventos.some(
        (evento) => evento.action === 'INSERTAR_FALTANTES' && evento.outcome === 'SUCCESS',
      ),
    ).toBe(true);
  });

  it('rechaza token reutilizado sin repetir escrituras', async () => {
    const contexto = crearServicio();
    const previa = await contexto.servicio.previsualizar(solicitud);
    const token = previa.tokens.find(
      (item) => item.accion === 'INSERTAR_FALTANTES' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');
    await contexto.servicio.ejecutar(solicitud, token.token, token.accion, token.alcance);

    await expect(
      contexto.servicio.ejecutar(solicitud, token.token, token.accion, token.alcance),
    ).rejects.toMatchObject<Partial<ErrorComplementos>>({
      code: 'CONFIRMATION_INVALID',
      statusCode: 409,
    });
    expect(contexto.inserciones).toBe(1);
  });

  it('deja CON COMPLEMENTO intacta y solo modifica CONTABILIZADO en el lote', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    contexto.estados.set(FACTURA_HERMANA.toUpperCase(), { estatus: 'CONTABILIZADO' });
    const solicitudLote = { ...solicitud, archivos: [crearXml({ conHermana: true })] };
    const previa = await contexto.servicio.previsualizar(solicitudLote);
    expect(previa.resultado.resumen).toMatchObject({
      relacionadas: 2,
      conComplemento: 1,
      contabilizadas: 1,
    });
    expect(previa.resultado.archivos[0]?.facturas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ uuid: FACTURA.toUpperCase(), estado: 'CON_COMPLEMENTO' }),
        expect.objectContaining({ uuid: FACTURA_HERMANA.toUpperCase(), estado: 'CONTABILIZADO' }),
      ]),
    );
    const token = previa.tokens.find(
      (item) => item.accion === 'MARCAR_PAGADAS' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const ejecutada = await contexto.servicio.ejecutar(
      solicitudLote,
      token.token,
      token.accion,
      token.alcance,
    );

    expect(ejecutada.resultados).toEqual([
      { uuid: FACTURA_HERMANA.toUpperCase(), resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' },
    ]);
    expect(contexto.estados.get(FACTURA.toUpperCase())?.estatus).toBe('CON COMPLEMENTO');
    expect(ejecutada.validacion.resumen).toMatchObject({ conComplemento: 1, pagadas: 1 });
    expect(ejecutada.tokens.some((item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO')).toBe(
      true,
    );
  });

  it('clasifica PARCIAL CON COMPLEMENTO de forma explícita', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'PARCIAL CON COMPLEMENTO' });

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]?.facturas[0]?.estado).toBe('PARCIAL_CON_COMPLEMENTO');
    expect(previa.resultado.resumen.parcialesConComplemento).toBe(1);
    expect(previa.resultado.resumen.otrosEstados).toBe(0);
  });

  it('restaura facturas elegibles, completa documento desde XML y quita vínculos', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    contexto.relacionesDocumentoPago.set(FACTURA.toUpperCase(), 2);

    const previa = await contexto.servicio.previsualizar(solicitud);
    const token = previa.tokens.find((item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO');
    expect(previa.resultado.archivos[0]?.facturas[0]?.restauracion).toEqual({
      documentoPago: 'P-1',
      requiereDocumentoPago: false,
      relacionesPorEliminar: 2,
    });
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const resultado = await contexto.servicio.ejecutar(
      solicitud,
      token.token,
      token.accion,
      token.alcance,
    );

    expect(resultado.resultados).toEqual([
      { uuid: FACTURA.toUpperCase(), resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' },
    ]);
    expect(contexto.estados.get(FACTURA.toUpperCase())).toMatchObject({
      estatus: 'PAGADA',
      nodocumentopago: 'P-1',
    });
    expect(contexto.relacionesDocumentoPago.get(FACTURA.toUpperCase())).toBe(0);
    expect(contexto.uuidsRestaurados).toEqual([FACTURA.toUpperCase()]);
    expect(contexto.capacidades).toContain('complementos:mark-paid');
    expect(contexto.eventos).toContainEqual({
      action: 'ELIMINAR_COMPLEMENTO_PREVIO',
      outcome: 'SUCCESS',
    });
  });

  it('requiere documento manual solo si XML y facturas hermanas no lo resuelven', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'PARCIAL CON COMPLEMENTO' });
    const sinFuentes = { ...solicitud, archivos: [crearXml({ sinOperacion: true })] };

    const inicial = await contexto.servicio.previsualizar(sinFuentes);
    expect(inicial.resultado.archivos[0]?.facturas[0]?.restauracion).toMatchObject({
      documentoPago: null,
      requiereDocumentoPago: true,
    });
    expect(inicial.tokens.some((item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO')).toBe(
      false,
    );

    const conEntrada = {
      ...sinFuentes,
      documentosPagoManuales: { [FACTURA.toUpperCase()]: 'DOC-MANUAL' },
    };
    const previa = await contexto.servicio.previsualizar(conEntrada);
    const token = previa.tokens.find((item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO');
    expect(previa.resultado.archivos[0]?.facturas[0]?.restauracion?.documentoPago).toBe(
      'DOC-MANUAL',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    await expect(
      contexto.servicio.ejecutar(
        { ...conEntrada, documentosPagoManuales: { [FACTURA.toUpperCase()]: 'OTRO-DOC' } },
        token.token,
        token.accion,
        token.alcance,
      ),
    ).rejects.toMatchObject<Partial<ErrorComplementos>>({ code: 'CONFIRMATION_INVALID' });
  });

  it('trata NumOperacion contradictorios como ambiguos y permite el fallback manual', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    const xmlAmbiguo = crearXml({ operacionesPagoAdicionales: ['P-2'] });
    const solicitudAmbigua = { ...solicitud, archivos: [xmlAmbiguo] };

    const inicial = await contexto.servicio.previsualizar(solicitudAmbigua);
    expect(inicial.resultado.archivos[0]?.facturas[0]?.restauracion).toMatchObject({
      documentoPago: null,
      requiereDocumentoPago: true,
    });
    const captura = {
      ...solicitudAmbigua,
      documentosPagoManuales: { [FACTURA.toUpperCase()]: 'DOC-MANUAL' },
    };
    const previa = await contexto.servicio.previsualizar(captura);
    expect(previa.resultado.archivos[0]?.facturas[0]?.restauracion?.documentoPago).toBe(
      'DOC-MANUAL',
    );
    expect(previa.tokens.some((token) => token.accion === 'ELIMINAR_COMPLEMENTO_PREVIO')).toBe(
      true,
    );
  });

  it('usa la factura hermana cuando NumOperacion excede VARCHAR(10) y rechaza capturas largas', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    contexto.estados.set(FACTURA_HERMANA.toUpperCase(), {
      estatus: 'PAGADA',
      nodocumentopago: 'DOC-HERM',
    });
    const conOperacionLarga = {
      ...solicitud,
      archivos: [crearXml({ operacionPago: 'DOCUMENTO-LARGO', conHermana: true })],
    };

    const previa = await contexto.servicio.previsualizar(conOperacionLarga);
    expect(
      previa.resultado.archivos[0]?.facturas.find(
        (factura) => factura.uuid === FACTURA.toUpperCase(),
      )?.restauracion?.documentoPago,
    ).toBe('DOC-HERM');
    const token = previa.tokens.find((item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO');
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');
    await contexto.servicio.ejecutar(conOperacionLarga, token.token, token.accion, token.alcance);
    expect(contexto.estados.get(FACTURA.toUpperCase())?.nodocumentopago).toBe('DOC-HERM');

    const capturaManual = crearServicio();
    capturaManual.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    const conCapturaManual = await capturaManual.servicio.previsualizar({
      ...solicitud,
      archivos: [crearXml({ operacionPago: 'DOCUMENTO-LARGO' })],
      documentosPagoManuales: { [FACTURA.toUpperCase()]: 'DOC-MANUAL' },
    });
    expect(conCapturaManual.resultado.archivos[0]?.facturas[0]?.restauracion?.documentoPago).toBe(
      'DOC-MANUAL',
    );

    await expect(
      contexto.servicio.previsualizar({
        ...solicitud,
        archivos: [crearXml({ sinOperacion: true })],
        documentosPagoManuales: { [FACTURA.toUpperCase()]: 'DOCUMENTO-LARGO' },
      }),
    ).rejects.toMatchObject<Partial<ErrorComplementos>>({ code: 'INPUT_INVALID' });
  });

  it('recupera documento de factura hermana y conserva el documento ya presente en la factura objetivo', async () => {
    const hermana = crearServicio();
    hermana.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    hermana.estados.set(FACTURA_HERMANA.toUpperCase(), {
      estatus: 'PAGADA',
      nodocumentopago: 'DOC-HERM',
    });
    const conHermana = {
      ...solicitud,
      archivos: [crearXml({ sinOperacion: true, conHermana: true })],
    };

    const previaHermana = await hermana.servicio.previsualizar(conHermana);
    expect(
      previaHermana.resultado.archivos[0]?.facturas.find(
        (factura) => factura.uuid === FACTURA.toUpperCase(),
      )?.restauracion?.documentoPago,
    ).toBe('DOC-HERM');

    const actual = crearServicio();
    actual.estados.set(FACTURA.toUpperCase(), {
      estatus: 'CON COMPLEMENTO',
      nodocumentopago: 'DOC-EXIST',
    });
    const previaActual = await actual.servicio.previsualizar({
      ...solicitud,
      archivos: [crearXml({ sinOperacion: true })],
    });
    expect(previaActual.resultado.archivos[0]?.facturas[0]?.restauracion?.documentoPago).toBe(
      'DOC-EXIST',
    );
  });

  it('oculta acción global ante documentos contradictorios, pero conserva acciones por complemento', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA.toUpperCase(), { estatus: 'CON COMPLEMENTO' });
    const archivos = [
      crearXml({ uuidComplemento: '11111111-1111-4111-8111-111111111111', operacionPago: 'DOC-A' }),
      crearXml({ uuidComplemento: '22222222-2222-4222-8222-222222222222', operacionPago: 'DOC-B' }),
    ];

    const previa = await contexto.servicio.previsualizar({ ...solicitud, archivos });

    expect(
      previa.tokens.some(
        (token) => token.accion === 'ELIMINAR_COMPLEMENTO_PREVIO' && token.alcance.tipo === 'LOTE',
      ),
    ).toBe(false);
    expect(
      previa.tokens.filter(
        (token) =>
          token.accion === 'ELIMINAR_COMPLEMENTO_PREVIO' && token.alcance.tipo === 'COMPLEMENTO',
      ),
    ).toHaveLength(2);
  });

  it('procesa la restauración grande en transacciones de hasta 250 facturas', async () => {
    const contexto = crearServicio();
    const cantidad = 568;
    const uuid = (indice: number): string =>
      `00000000-0000-4000-8000-${String(indice).padStart(12, '0')}`;
    for (let indice = 1; indice <= cantidad; indice += 1)
      contexto.estados.set(uuid(indice), { estatus: 'CON COMPLEMENTO' });
    const solicitudGrande = {
      ...solicitud,
      archivos: [crearXml({ cantidadRelaciones: cantidad })],
    };
    const previa = await contexto.servicio.previsualizar(solicitudGrande);
    const token = previa.tokens.find(
      (item) => item.accion === 'ELIMINAR_COMPLEMENTO_PREVIO' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const ejecutada = await contexto.servicio.ejecutar(
      solicitudGrande,
      token.token,
      token.accion,
      token.alcance,
    );

    expect(ejecutada.resultados).toHaveLength(cantidad);
    expect(contexto.uuidsRestaurados).toHaveLength(cantidad);
    expect(contexto.tamanosLotesRestaurados).toEqual([250, 250, 68]);
    expect(
      ejecutada.resultados.every((item) => item.resultado === 'ESTADO_ACTUALIZADO_VERIFICADO'),
    ).toBe(true);
  });

  it('procesa un lote grande en pocas revalidaciones y omite estados que no aplican', async () => {
    const contexto = crearServicio();
    const cantidad = 568;
    const uuid = (indice: number): string =>
      `00000000-0000-4000-8000-${String(indice).padStart(12, '0')}`;
    for (let indice = 1; indice <= cantidad; indice += 1) {
      contexto.estados.set(uuid(indice), {
        estatus: indice <= 4 ? 'CONTABILIZADO' : 'CON COMPLEMENTO',
      });
    }
    const solicitudGrande = {
      ...solicitud,
      archivos: [crearXml({ cantidadRelaciones: cantidad })],
    };
    const previa = await contexto.servicio.previsualizar(solicitudGrande);
    expect(previa.resultado.resumen).toMatchObject({
      relacionadas: cantidad,
      conComplemento: cantidad - 4,
      contabilizadas: 4,
    });
    const token = previa.tokens.find(
      (item) => item.accion === 'MARCAR_PAGADAS' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');
    const permisosAntes = contexto.capacidades.length;

    const ejecutada = await contexto.servicio.ejecutar(
      solicitudGrande,
      token.token,
      token.accion,
      token.alcance,
    );

    expect(ejecutada.resultados).toHaveLength(4);
    expect(contexto.uuidsMarcados).toHaveLength(4);
    expect(contexto.uuidsMarcados).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)]);
    expect(contexto.capacidades.length - permisosAntes).toBeLessThanOrEqual(8);
  });

  it('devuelve botones nuevos si aún quedan facturas faltantes después de operar', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA_HERMANA.toUpperCase(), { estatus: 'CONTABILIZADO' });
    const solicitudLote = { ...solicitud, archivos: [crearXml({ conHermana: true })] };
    const previa = await contexto.servicio.previsualizar(solicitudLote);
    const token = previa.tokens.find(
      (item) => item.accion === 'MARCAR_PAGADAS' && item.alcance.tipo === 'LOTE',
    );
    if (token === undefined) throw new Error('TOKEN_SINTETICO_AUSENTE');

    const ejecutada = await contexto.servicio.ejecutar(
      solicitudLote,
      token.token,
      token.accion,
      token.alcance,
    );

    expect(ejecutada.validacion.resumen.faltantes).toBe(1);
    expect(ejecutada.tokens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accion: 'INSERTAR_FALTANTES', alcance: { tipo: 'LOTE' } }),
      ]),
    );
  });

  it('recupera el documento de pago desde una factura hermana existente si falta en el XML', async () => {
    const contexto = crearServicio();
    contexto.estados.set(FACTURA_HERMANA.toUpperCase(), {
      estatus: 'PAGADA',
      nodocumentopago: '40017625',
    });
    const sinOperacion = {
      ...solicitud,
      archivos: [crearXml({ sinOperacion: true, conHermana: true })],
    };

    const previa = await contexto.servicio.previsualizar(sinOperacion);
    expect(
      previa.resultado.archivos[0]?.facturas.find(
        (factura) => factura.uuid === FACTURA.toUpperCase(),
      )?.propuestaAlta,
    ).toMatchObject({ nodocumentopago: '40017625' });
  });

  it('mapea método y forma del XML, recupera datos hermanos y aplica fallback aprobado', async () => {
    const extraido = crearServicio();
    const respuestaXml = await extraido.servicio.previsualizar({
      ...solicitud,
      archivos: [crearXml({ metodoDePago: 'PPD', formaDePago: '03' })],
    });
    expect(respuestaXml.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      metododepago: 'PPD',
      formadepago: '03',
    });

    const hermana = crearServicio();
    hermana.estados.set(FACTURA_HERMANA.toUpperCase(), {
      estatus: 'PAGADA',
      metododepago: 'PUE',
      formadepago: '28',
    });
    const respuestaHermana = await hermana.servicio.previsualizar({
      ...solicitud,
      archivos: [crearXml({ sinOperacion: true, conHermana: true })],
    });
    expect(respuestaHermana.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      metododepago: 'PUE',
      formadepago: '28',
    });

    const predeterminados = crearServicio();
    const respuestaPredeterminada = await predeterminados.servicio.previsualizar({
      ...solicitud,
      archivos: [crearXml()],
    });
    expect(respuestaPredeterminada.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject(
      { metododepago: 'PPD', formadepago: '99' },
    );
  });

  it('usa la única sociedad y el único proveedor aunque no haya ambiente SAP configurado', async () => {
    const contexto = crearServicio();
    contexto.ambientes.splice(0);
    contexto.sociedades.splice(0, contexto.sociedades.length, {
      rfc: RFC_RECEPTOR,
      sociedad: '1000',
      ambienteSap: 'E1P',
    });
    contexto.proveedores.splice(0, contexto.proveedores.length, {
      rfc: RFC_EMISOR,
      sociedad: '1000',
      ambienteSap: 'E1P',
      idProveedor: 'PROV000001',
    });

    const previa = await contexto.servicio.previsualizar(solicitud);
    expect(previa.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      sociedad: '1000',
      creadoPor: 'PROV000001',
    });
  });

  it('resuelve creadoPor por RFC y ambiente SAP aunque el proveedor tenga otra sociedad', async () => {
    const contexto = crearServicio();
    contexto.sociedades.splice(0, contexto.sociedades.length, {
      rfc: RFC_RECEPTOR,
      sociedad: '1161',
      ambienteSap: 'E1P',
    });
    contexto.proveedores.splice(
      0,
      contexto.proveedores.length,
      {
        rfc: RFC_EMISOR,
        sociedad: 'OTRA',
        ambienteSap: 'E1P',
        idProveedor: 'PROV000116',
      },
      {
        rfc: RFC_EMISOR,
        sociedad: '1161',
        ambienteSap: 'QAS',
        idProveedor: 'PROV000200',
      },
    );
    contexto.ambientes.splice(0);

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      sociedad: '1161',
      creadoPor: 'PROV000116',
    });
  });

  it('no pierde proveedores cuando las dos lecturas de catálogo comparten una sesión MySQL', async () => {
    const contexto = crearServicio();
    let catalogoOcupado = false;
    const lecturaSerializada = async <T>(filas: readonly T[]): Promise<readonly T[]> => {
      if (catalogoOcupado) throw new Error('COMPLEMENTOS_SESSION_UNAVAILABLE');
      catalogoOcupado = true;
      await Promise.resolve();
      catalogoOcupado = false;
      return filas;
    };
    contexto.sesion.buscarSociedadesPorRfc = async () => lecturaSerializada(contexto.sociedades);
    contexto.sesion.buscarProveedoresPorRfc = async () => lecturaSerializada(contexto.proveedores);

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      sociedad: '1000',
      creadoPor: 'PROV000001',
    });
  });

  it('elige idProveedor por RFC, sociedad y ambiente cuando hay varias filas del RFC', async () => {
    const contexto = crearServicio();
    contexto.sociedades.splice(0, contexto.sociedades.length, {
      rfc: RFC_RECEPTOR,
      sociedad: '1161',
      ambienteSap: 'E1P',
    });
    contexto.proveedores.splice(
      0,
      contexto.proveedores.length,
      {
        rfc: RFC_EMISOR,
        sociedad: '1483',
        ambienteSap: 'E1P',
        idProveedor: 'TEST001483',
      },
      {
        rfc: RFC_EMISOR,
        sociedad: '1161',
        ambienteSap: 'E1P',
        idProveedor: 'TEST001161',
      },
      {
        rfc: RFC_EMISOR,
        sociedad: '5101',
        ambienteSap: 'OPE',
        idProveedor: 'TEST005101',
      },
    );

    const previa = await contexto.servicio.previsualizar(solicitud);

    expect(previa.resultado.archivos[0]?.facturas[0]?.propuestaAlta).toMatchObject({
      sociedad: '1161',
      creadoPor: 'TEST001161',
    });
  });
});
