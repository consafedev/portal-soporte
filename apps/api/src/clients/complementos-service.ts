import { createHash, randomBytes } from 'node:crypto';
import { extraerIdentidadErrorSegura } from '../logging/safe-database-error.js';
import type {
  AccionComplementos,
  AlcanceComplementos,
  RespuestaComplementos,
} from '../../../../packages/contracts/src/complementos.js';
import type { EscritorAuditoriaAuth, RelojAuth } from '../../../../packages/core/src/auth/ports.js';
import type {
  ActorAccesoCliente,
  CapacidadCliente,
} from '../../../../packages/core/src/clients/client-access-ports.js';
import type { ClienteAccesible } from '../../../../packages/core/src/clients/client-access-ports.js';
import type { PerfilConexionCliente } from '../../../../packages/core/src/clients/connection-profile-ports.js';
import type {
  EstadoFacturaComplemento,
  FacturaRestauracionComplemento,
  FilaFacturaComplementos,
  ProveedorComplemento,
  ResultadoOperacionComplemento,
  SociedadComplemento,
  SesionOperacionesComplementos,
} from '../../../../packages/core/src/clients/secret-custody-ports.js';
import type { AmbienteSapCliente } from '../../../../packages/core/src/clients/ports.js';
import {
  agruparRelacionesPago,
  analizarComplementoPago,
  mapearFacturaComplemento,
  type EnriquecimientoFacturaComplemento,
  type RelacionFacturaComplemento,
  type RelacionConOrigenComplemento,
} from '../../../../modules/complementos/src/index.js';
import { ErrorAccesoCliente } from './client-access-service.js';
import type { ServicioAccesoCliente } from './client-access-service.js';
import type { ServicioPerfilesConexion } from './connection-profile-service.js';
import type { ServicioClientesPortal } from './client-management-service.js';

const MAX_ARCHIVOS = 100;
const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;
const MAX_BYTES_LOTE = 25 * 1024 * 1024;
const MAX_RELACIONES = 20_000;
/** Limite físico de `factura.nodocumentopago` para evitar que MySQL trunque valores. */
const MAX_LONGITUD_DOCUMENTO_PAGO = 10;
const TAMANO_LOTE_INSERCION = 250;
const TAMANO_LOTE_ESTATUS = 1_000;
const EXPIRACION_CONFIRMACION_MS = 5 * 60_000;

/** Error público controlado del módulo, sin XML, SQL, driver o datos de destino. */
export class ErrorComplementos extends Error {
  /** Construye un error estable para validar autorización, archivo y conexión. */
  public constructor(
    public readonly code:
      | 'INPUT_INVALID'
      | 'CLIENT_ACCESS_DENIED'
      | 'PROFILE_NOT_FOUND'
      | 'BATCH_INVALID'
      | 'BATCH_TOO_LARGE'
      | 'RELATION_LIMIT'
      | 'DESTINATION_UNAVAILABLE'
      | 'PREVIEW_TIMEOUT'
      | 'CONFIRMATION_INVALID'
      | 'OPERATION_NOT_ALLOWED',
    public readonly statusCode: 400 | 403 | 404 | 409 | 413 | 422 | 502 | 503,
    public readonly diagnosticoInterno?: DiagnosticoInternoComplementos,
  ) {
    super(code);
    this.name = 'ErrorComplementos';
  }
}

/** Categoría interna redacted de la fase y tipo de fallo del destino autorizado. */
export interface DiagnosticoInternoComplementos {
  /** Etapa de fallo, sin valores recibidos del cliente ni contenido fiscal. */
  readonly etapa: 'ABRIR_CONEXION' | 'CONSULTAR_DESTINO';
  /** Tipo de excepción permitido y normalizado. */
  readonly tipoError: string;
  /** Código estable del error, cuando el conector lo expone. */
  readonly codigoError?: string;
  /** Archivo interno y línea allowlisted, sin rutas absolutas ni mensajes de error. */
  readonly origenInterno?: string;
}

/** Actor vigente extraído de sesión opaca y usado por guards de cliente. */
export interface ActorComplementos extends ActorAccesoCliente {
  /** Identificador de correlación de la solicitud HTTP autenticada. */
  readonly requestId: string;
}

/** Entrada multipart validada; XML permanece solo en memoria de esta solicitud. */
export interface SolicitudComplementos {
  /** Usuario que el guard de sesión autenticó. */
  readonly actor: ActorComplementos;
  /** Cliente autorizado en backend. */
  readonly clientId: string;
  /** Perfil activo que pertenece al cliente. */
  readonly profileId: string;
  /** Bytes originales de cada archivo, borrados por la ruta al terminar. */
  readonly archivos: readonly Uint8Array[];
  /** Documentos manuales explícitos por UUID para la restauración; forman parte del digest. */
  readonly documentosPagoManuales?: Readonly<Record<string, string>>;
  /** Señal de cancelación HTTP propagada al broker. */
  readonly senal: AbortSignal;
}

/** Token opaco emitido para una acción/alcance y un lote exacto de XML. */
export interface TokenOperacionComplementos {
  /** Acción fijada por servidor. */
  readonly accion: AccionComplementos;
  /** Alcance fijado por servidor. */
  readonly alcance: AlcanceComplementos;
  /** Token aleatorio de un solo uso, válido solo en memoria. */
  readonly token: string;
}

/** Resultado de una mutación individual unido a revalidación del lote. */
export interface RespuestaOperacionComplementos {
  /** Estados independientes para cada UUID considerado. */
  readonly resultados: readonly {
    /** UUID procesado. */
    readonly uuid: string;
    /** Código estable de operación individual. */
    readonly resultado: ResultadoOperacionComplemento | 'RECHAZADA';
  }[];
  /** Estado posterior leído desde MySQL. */
  readonly validacion: RespuestaComplementos;
  /** Confirmaciones nuevas para las acciones que aún proceden tras la validación. */
  readonly tokens: readonly TokenOperacionComplementos[];
}

interface TokenGuardado {
  readonly actorId: string;
  readonly clientId: string;
  readonly profileId: string;
  readonly accion: AccionComplementos;
  readonly alcanceClave: string;
  readonly digest: string;
  readonly expira: number;
}

/** Orquesta parseo, conciliación, permisos y acciones fijas con confirmación de un uso. */
export class ServicioComplementos {
  private readonly tokens = new Map<string, TokenGuardado>();

  /** Compone permisos backend, broker tipado, auditoría y reloj. */
  public constructor(
    private readonly acceso: Pick<ServicioAccesoCliente, 'exigir' | 'listarClientes'>,
    private readonly perfiles: Pick<
      ServicioPerfilesConexion,
      'abrirOperacionesComplementos' | 'listar'
    >,
    private readonly auditoria: EscritorAuditoriaAuth,
    private readonly reloj: RelojAuth,
    private readonly generarToken: () => string = () => randomBytes(32).toString('base64url'),
    private readonly clientesSap?: Pick<ServicioClientesPortal, 'listarAmbientesSap'>,
  ) {}

  /** Comprueba rol, asignación, capacidad y pertenencia del perfil antes de leer multipart.
   * @param solicitud Actor, cliente y perfil de la sesión actual.
   * @returns Promesa resuelta solo para un perfil activo del cliente autorizado.
   */
  public async preautorizar(
    solicitud: Pick<SolicitudComplementos, 'actor' | 'clientId' | 'profileId'>,
  ): Promise<void> {
    await this.acceso.exigir(solicitud.actor, solicitud.clientId, 'complementos:read');
    const perfiles = await this.perfiles.listar(solicitud.clientId);
    if (
      !perfiles.some(
        (perfil) =>
          perfil.id === solicitud.profileId &&
          perfil.clientId === solicitud.clientId &&
          perfil.estado === 'ACTIVE',
      )
    ) {
      throw new ErrorComplementos('CLIENT_ACCESS_DENIED', 403);
    }
  }

  /** Lista clientes con capacidad de lectura y devuelve solo perfiles activos redactados.
   * @param actor Identidad autenticada, verificada de nuevo por el servicio de acceso.
   * @returns Clientes activos con lectura y perfiles que no exponen endpoints ni secretos.
   * @effects Cada permiso se consulta en PostgreSQL en la solicitud actual.
   */
  public async listarClientes(actor: ActorComplementos): Promise<readonly ClienteAccesible[]> {
    const clientes = await this.acceso.listarClientes(actor);
    const autorizados: ClienteAccesible[] = [];
    for (const cliente of clientes) {
      try {
        await this.acceso.exigir(actor, cliente.id, 'complementos:read');
        autorizados.push(cliente);
      } catch (error: unknown) {
        if (!(error instanceof ErrorAccesoCliente) || error.statusCode !== 403) throw error;
      }
    }
    return autorizados;
  }

  /** Devuelve perfiles activos solo tras verificar la capacidad del cliente en backend.
   * @param actor Identidad de sesión vigente.
   * @param clientId Cliente cuya asignación/capacidad se debe comprobar.
   * @returns Perfiles activos con metadatos no sensibles para seleccionar la conexión.
   * @throws ErrorAccesoCliente si el actor no tiene lectura autorizada.
   */
  public async listarPerfiles(
    actor: ActorComplementos,
    clientId: string,
  ): Promise<
    readonly Pick<
      PerfilConexionCliente,
      'id' | 'clientId' | 'nombre' | 'tipo' | 'entorno' | 'estado'
    >[]
  > {
    await this.acceso.exigir(actor, clientId, 'complementos:read');
    return (await this.perfiles.listar(clientId))
      .filter((perfil) => perfil.estado === 'ACTIVE')
      .map(({ id, clientId: propietario, nombre, tipo, entorno, estado }) => ({
        id,
        clientId: propietario,
        nombre,
        tipo,
        entorno,
        estado,
      }));
  }

  /** Comprueba capacidad de escritura y pertenencia del perfil antes de consumir multipart.
   * @param solicitud Actor, cliente y perfil de la petición autenticada.
   * @param accion Operación cerrada que se pretende confirmar.
   * @returns Promesa resuelta cuando la autorización vigente permite continuar.
   * @throws ErrorAccesoCliente si falta la capacidad o asignación requerida.
   */
  public async preautorizarOperacion(
    solicitud: Pick<SolicitudComplementos, 'actor' | 'clientId' | 'profileId'>,
    accion: AccionComplementos,
  ): Promise<void> {
    const capacidad = capacidadDeAccion(accion);
    await this.acceso.exigir(solicitud.actor, solicitud.clientId, capacidad);
    await this.preautorizar(solicitud);
  }

  /** Analiza el lote en memoria y concilia UUID con consulta MySQL de solo lectura.
   * @param solicitud Archivos CFDI P y contexto de perfil autorizado.
   * @returns Resúmenes por archivo y lote con conteos de UUID únicos.
   * @effects Emite tokens de confirmación ligados a contenido, cliente y alcance.
   */
  public async previsualizar(solicitud: SolicitudComplementos): Promise<{
    readonly resultado: RespuestaComplementos;
    readonly tokens: readonly TokenOperacionComplementos[];
  }> {
    await this.preautorizar(solicitud);
    validarLote(solicitud.archivos);
    const analisis = analizarLote(solicitud.archivos);
    const grupos = agruparRelacionesPago(
      analisis.flatMap(
        (archivo, indice) =>
          archivo.complemento?.relaciones.map((relacion) => ({
            indiceComplemento: indice,
            relacion: {
              ...relacion,
              complemento: contextoComplemento(archivo.complemento!),
              retenciones: relacion.retenciones,
            },
          })) ?? [],
      ),
    );
    if (grupos.length > MAX_RELACIONES) throw new ErrorComplementos('RELATION_LIMIT', 413);

    const estados = new Map<string, EstadoFacturaComplemento>();
    const complementosCargados = new Map<string, string>();
    const relacionesDocumentoPago = new Map<string, number>();
    let enriquecimientos = new Map<string, EnriquecimientoFacturaComplemento>();
    if (grupos.length > 0) {
      let sesion: SesionOperacionesComplementos;
      try {
        sesion = await this.perfiles.abrirOperacionesComplementos(
          solicitud.clientId,
          solicitud.profileId,
          solicitud.senal,
        );
      } catch (error: unknown) {
        const identidad = extraerIdentidadErrorSegura(error);
        throw new ErrorComplementos('DESTINATION_UNAVAILABLE', 502, {
          etapa: 'ABRIR_CONEXION',
          tipoError: identidad.errorType,
          ...(identidad.errorCode === undefined ? {} : { codigoError: identidad.errorCode }),
        });
      }
      try {
        const uuidsComplemento = [
          ...new Set(
            analisis.flatMap((archivo) =>
              archivo.complemento === null ? [] : [archivo.complemento.uuid.toUpperCase()],
            ),
          ),
        ];
        for (const inicio of particionar(uuidsComplemento, 100)) {
          for (const fila of await sesion.buscarComplementosCargados(inicio)) {
            complementosCargados.set(fila.uuid.toUpperCase(), fila.fechaCarga);
          }
        }
        for (const inicio of particionar(
          grupos.map((grupo) => grupo.uuid),
          1_000,
        )) {
          for (const fila of await sesion.buscarEstados(inicio)) estados.set(fila.uuid, fila);
          for (const fila of await sesion.contarRelacionesDocumentoPago(inicio)) {
            relacionesDocumentoPago.set(fila.uuid.toUpperCase(), fila.cantidad);
          }
        }
        enriquecimientos = await resolverEnriquecimientos(
          sesion,
          analisis,
          estados,
          solicitud.clientId,
          this.clientesSap,
        );
      } catch (error: unknown) {
        const identidad = extraerIdentidadErrorSegura(error);
        throw new ErrorComplementos('DESTINATION_UNAVAILABLE', 502, {
          etapa: 'CONSULTAR_DESTINO',
          tipoError: identidad.errorType,
          ...(identidad.errorCode === undefined ? {} : { codigoError: identidad.errorCode }),
          ...obtenerOrigenInternoSeguro(error),
        });
      } finally {
        await sesion.cerrar().catch(() => undefined);
      }
    }

    validarDocumentosPagoManuales(solicitud.documentosPagoManuales ?? {}, analisis, estados);
    const resultado = construirRespuesta(
      analisis,
      estados,
      enriquecimientos,
      complementosCargados,
      relacionesDocumentoPago,
      solicitud.documentosPagoManuales ?? {},
      this.reloj.ahora(),
    );
    const tokens = await this.emitirTokens(solicitud, analisis, resultado);
    await this.auditar(solicitud, 'COMPLEMENTOS_PREVIEW', 'SUCCESS', {
      files: resultado.archivos.length,
      relations: resultado.resumen.relacionadas,
      missing: resultado.resumen.faltantes,
    });
    return { resultado, tokens };
  }

  /** Vuelve a validar autorización, token y estado y ejecuta por UUID con resultados aislados.
   * @param solicitud Lote original recibido en multipart nuevamente en el POST de confirmación.
   * @param token Token de un solo uso devuelto durante la previsualización.
   * @param accion Acción permitida por la capacidad backend correspondiente.
   * @param alcance Lote completo o índice de un único complemento.
   * @returns Resultado por factura y nueva conciliación posterior a las operaciones.
   * @effects Cada UUID usa una transacción independiente y nunca hay retry automático.
   */
  public async ejecutar(
    solicitud: SolicitudComplementos,
    token: string,
    accion: AccionComplementos,
    alcance: AlcanceComplementos,
  ): Promise<RespuestaOperacionComplementos> {
    const capacidad = capacidadDeAccion(accion);
    await this.preautorizarOperacion(solicitud, accion);
    validarLote(solicitud.archivos);
    validarAlcance(alcance, solicitud.archivos.length);
    const analisis = analizarLote(solicitud.archivos);
    const alcanceClave = serializarAlcance(alcance);
    const digest = calcularDigest(solicitud);
    if (!this.consumirToken(token, solicitud, accion, alcanceClave, digest)) {
      throw new ErrorComplementos('CONFIRMATION_INVALID', 409);
    }

    const seleccionados = seleccionarRelaciones(analisis, alcance);
    const uuids = [...new Set(seleccionados.map((entrada) => entrada.relacion.uuid))];
    const resultados: Array<{
      uuid: string;
      resultado: ResultadoOperacionComplemento | 'RECHAZADA';
    }> = [];
    let sesion: SesionOperacionesComplementos;
    try {
      sesion = await this.perfiles.abrirOperacionesComplementos(
        solicitud.clientId,
        solicitud.profileId,
        solicitud.senal,
      );
    } catch {
      throw new ErrorComplementos('DESTINATION_UNAVAILABLE', 502);
    }
    try {
      const estadosPrevios = new Map<string, EstadoFacturaComplemento>();
      for (const lote of particionar(uuids, 1_000)) {
        for (const fila of await sesion.buscarEstados(lote)) estadosPrevios.set(fila.uuid, fila);
      }
      const relacionesPorUuid = new Map<string, RelacionConOrigenComplemento[]>();
      for (const entrada of seleccionados) {
        const relacionadas = relacionesPorUuid.get(entrada.relacion.uuid) ?? [];
        relacionadas.push(entrada.relacion);
        relacionesPorUuid.set(entrada.relacion.uuid, relacionadas);
      }
      const elegibles = uuids.filter((uuid) => {
        const estado = clasificarEstado(estadosPrevios.get(uuid)?.estatus);
        if (accion === 'INSERTAR_FALTANTES') return estado === 'FALTANTE';
        if (accion === 'MARCAR_PAGADAS') return estado === 'CONTABILIZADO';
        return estado === 'CON_COMPLEMENTO' || estado === 'PARCIAL_CON_COMPLEMENTO';
      });
      const elegiblesSet = new Set(elegibles);
      const analisisElegible = analisis.map((archivo) => ({
        ...archivo,
        complemento:
          archivo.complemento === null
            ? null
            : {
                ...archivo.complemento,
                relaciones: archivo.complemento.relaciones.filter((relacion) =>
                  elegiblesSet.has(relacion.uuid),
                ),
              },
      }));
      const enriquecimientos =
        accion === 'INSERTAR_FALTANTES' && elegibles.length > 0
          ? await resolverEnriquecimientos(
              sesion,
              analisisElegible,
              estadosPrevios,
              solicitud.clientId,
              this.clientesSap,
            )
          : new Map<string, EnriquecimientoFacturaComplemento>();
      const tamanoLote =
        accion === 'INSERTAR_FALTANTES'
          ? TAMANO_LOTE_INSERCION
          : accion === 'MARCAR_PAGADAS'
            ? TAMANO_LOTE_ESTATUS
            : TAMANO_LOTE_INSERCION;
      for (const lote of particionar(elegibles, tamanoLote)) {
        try {
          await this.acceso.exigir(solicitud.actor, solicitud.clientId, capacidad);
          await this.preautorizar(solicitud);
        } catch {
          for (const uuid of lote) resultados.push({ uuid, resultado: 'ERROR_REVERTIDO' });
          continue;
        }
        if (solicitud.senal.aborted) {
          for (const uuid of lote) resultados.push({ uuid, resultado: 'INDETERMINADO' });
          continue;
        }
        if (accion === 'INSERTAR_FALTANTES') {
          const filas: FilaFacturaComplementos[] = [];
          for (const uuid of lote) {
            try {
              filas.push(
                mapearFacturaComplemento(
                  relacionesPorUuid.get(uuid) ?? [],
                  this.reloj.ahora(),
                  enriquecimientos.get(uuid),
                ),
              );
            } catch {
              resultados.push({ uuid, resultado: 'ERROR_REVERTIDO' });
            }
          }
          if (filas.length === 0) continue;
          try {
            resultados.push(...(await sesion.insertarFacturas(filas)));
          } catch {
            for (const fila of filas)
              resultados.push({ uuid: fila.uuid, resultado: 'ERROR_REVERTIDO' });
          }
        } else if (accion === 'MARCAR_PAGADAS') {
          try {
            resultados.push(...(await sesion.marcarPagadas(lote)));
          } catch {
            for (const uuid of lote) resultados.push({ uuid, resultado: 'ERROR_REVERTIDO' });
          }
        } else {
          const documentos = resolverDocumentosPagoRestauracion(
            seleccionados,
            estadosPrevios,
            solicitud.documentosPagoManuales ?? {},
          );
          const facturas: FacturaRestauracionComplemento[] = [];
          for (const uuid of lote) {
            const documentoPago = documentos.get(uuid);
            if (documentoPago === undefined) {
              resultados.push({ uuid, resultado: 'RECHAZADA' });
              continue;
            }
            facturas.push({ uuid, nodocumentopago: documentoPago });
          }
          if (facturas.length === 0) continue;
          try {
            resultados.push(...(await sesion.restaurarComplementosPrevios(facturas)));
          } catch {
            for (const factura of facturas)
              resultados.push({ uuid: factura.uuid, resultado: 'ERROR_REVERTIDO' });
          }
        }
      }
    } finally {
      await sesion.cerrar().catch(() => undefined);
    }
    await this.auditar(solicitud, accion, 'SUCCESS', {
      files: solicitud.archivos.length,
      considered: resultados.length,
      succeeded: resultados.filter((item) => item.resultado.endsWith('VERIFICADO')).length,
      indeterminate: resultados.filter((item) => item.resultado === 'INDETERMINADO').length,
    });
    const solicitudValidacion: SolicitudComplementos = {
      ...solicitud,
      documentosPagoManuales: undefined,
    };
    const validacion = await this.previsualizar(solicitudValidacion);
    return { resultados, validacion: validacion.resultado, tokens: validacion.tokens };
  }

  /** Emite tokens por archivo/lote solo cuando la capacidad correspondiente está habilitada. */
  private async emitirTokens(
    solicitud: SolicitudComplementos,
    analisis: readonly AnalisisArchivo[],
    resultado: RespuestaComplementos,
  ): Promise<readonly TokenOperacionComplementos[]> {
    const tokens: TokenOperacionComplementos[] = [];
    const digest = calcularDigest(solicitud);
    const alcances: AlcanceComplementos[] = [
      { tipo: 'LOTE' },
      ...analisis.map((_, indice) => ({ tipo: 'COMPLEMENTO' as const, indice })),
    ];
    for (const accion of [
      'INSERTAR_FALTANTES',
      'MARCAR_PAGADAS',
      'ELIMINAR_COMPLEMENTO_PREVIO',
    ] as const) {
      const permiso = capacidadDeAccion(accion);
      try {
        await this.acceso.exigir(solicitud.actor, solicitud.clientId, permiso);
      } catch {
        continue;
      }
      for (const alcance of alcances) {
        const archivo =
          alcance.tipo === 'COMPLEMENTO' ? resultado.archivos[alcance.indice] : undefined;
        const hayTrabajo =
          accion === 'INSERTAR_FALTANTES'
            ? (archivo?.faltantes ?? resultado.resumen.faltantes) > 0
            : accion === 'MARCAR_PAGADAS'
              ? (archivo?.contabilizadas ?? resultado.resumen.contabilizadas) > 0
              : (() => {
                  const elegibles = (
                    archivo?.facturas ?? resultado.archivos.flatMap((item) => item.facturas)
                  ).filter((factura) => factura.restauracion !== null);
                  return (
                    elegibles.length > 0 &&
                    elegibles.every(
                      (factura) =>
                        factura.restauracion !== null &&
                        !factura.restauracion.requiereDocumentoPago,
                    )
                  );
                })();
        if (
          !hayTrabajo ||
          (accion === 'ELIMINAR_COMPLEMENTO_PREVIO' &&
            alcance.tipo === 'LOTE' &&
            hayConflictoDocumentoPago(resultado.archivos)) ||
          (alcance.tipo === 'COMPLEMENTO' && analisis[alcance.indice]?.complemento === null)
        )
          continue;
        const alcanceClave = serializarAlcance(alcance);
        const token = this.generarToken();
        this.limpiarTokensExpirados();
        this.tokens.set(hashToken(token), {
          actorId: solicitud.actor.actorUserId,
          clientId: solicitud.clientId,
          profileId: solicitud.profileId,
          accion,
          alcanceClave,
          digest,
          expira: this.reloj.ahora().getTime() + EXPIRACION_CONFIRMACION_MS,
        });
        tokens.push({ accion, alcance, token });
      }
    }
    return tokens;
  }

  /** Consume una confirmación opaca ligada al mismo usuario, cliente, perfil, acción y XML. */
  private consumirToken(
    token: string,
    solicitud: SolicitudComplementos,
    accion: AccionComplementos,
    alcanceClave: string,
    digest: string,
  ): boolean {
    const hash = hashToken(token);
    const guardado = this.tokens.get(hash);
    this.tokens.delete(hash);
    return (
      guardado !== undefined &&
      guardado.expira > this.reloj.ahora().getTime() &&
      guardado.actorId === solicitud.actor.actorUserId &&
      guardado.clientId === solicitud.clientId &&
      guardado.profileId === solicitud.profileId &&
      guardado.accion === accion &&
      guardado.alcanceClave === alcanceClave &&
      guardado.digest === digest
    );
  }

  /** Retira entradas vencidas y mantiene acotado el registro en memoria. */
  private limpiarTokensExpirados(): void {
    const ahora = this.reloj.ahora().getTime();
    for (const [hash, token] of this.tokens)
      if (token.expira <= ahora || this.tokens.size > 500) this.tokens.delete(hash);
  }

  /** Registra conteos agregados, nunca XML, UUID, credenciales ni valores fiscales. */
  private async auditar(
    solicitud: SolicitudComplementos,
    accion: string,
    outcome: 'SUCCESS' | 'FAILURE' | 'DENIED',
    metadata: Readonly<Record<string, string | number | boolean | null>>,
  ): Promise<void> {
    await this.auditoria.registrar({
      actorUserId: solicitud.actor.actorUserId,
      action: accion,
      targetUserId: null,
      outcome,
      metadata: {
        clientId: solicitud.clientId,
        moduleId: 'complementos',
        requestId: solicitud.actor.requestId,
        ...metadata,
      },
      createdAt: this.reloj.ahora(),
    });
  }
}

/** Detecta documentos de pago distintos para el mismo UUID en un alcance global. */
function hayConflictoDocumentoPago(archivos: RespuestaComplementos['archivos']): boolean {
  const documentosPorUuid = new Map<string, Set<string>>();
  for (const archivo of archivos) {
    for (const factura of archivo.facturas) {
      const documento = factura.restauracion?.documentoPago?.trim();
      if (!documento) continue;
      const documentos = documentosPorUuid.get(factura.uuid) ?? new Set<string>();
      documentos.add(documento);
      documentosPorUuid.set(factura.uuid, documentos);
      if (documentos.size > 1) return true;
    }
  }
  return false;
}

/** Reduce una traza interna a módulo y posición allowlisted para ubicar fallos sin revelar datos. */
function obtenerOrigenInternoSeguro(
  error: unknown,
): Pick<DiagnosticoInternoComplementos, 'origenInterno'> {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return {};
  const coincidencia = error.stack.match(
    /(?:complementos-service|mysql-complementos-operations)\.(?:js|ts):(\d+):(\d+)/u,
  );
  if (coincidencia === null) return {};
  const modulo = error.stack.includes('mysql-complementos-operations.')
    ? 'mysql-complementos-operations'
    : 'complementos-service';
  return { origenInterno: `${modulo}:${coincidencia[1]}:${coincidencia[2]}` };
}

interface AnalisisArchivo {
  readonly complemento: ReturnType<typeof analizarComplementoPago> | null;
  readonly codigoError: string | null;
}

/** Resuelve los valores locales de sociedad/proveedor y la referencia de pago recuperable. */
async function resolverEnriquecimientos(
  sesion: SesionOperacionesComplementos,
  analisis: readonly AnalisisArchivo[],
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
  clientId: string,
  clientesSap?: Pick<ServicioClientesPortal, 'listarAmbientesSap'>,
  alcance?: AlcanceComplementos,
): Promise<Map<string, EnriquecimientoFacturaComplemento>> {
  const entradas =
    alcance === undefined ? analizarEntradas(analisis) : seleccionarRelaciones(analisis, alcance);
  if (entradas.length === 0) return new Map();
  const rfcs = [
    ...new Set(
      entradas.flatMap(({ relacion }) => [
        relacion.complemento.rfcEmisor.toUpperCase(),
        relacion.complemento.rfcReceptor.toUpperCase(),
      ]),
    ),
  ];
  const [catalogos, ambientes] = await Promise.all([
    (async () => {
      const sociedades = await sesion.buscarSociedadesPorRfc(rfcs).catch(() => []);
      const proveedores = await sesion.buscarProveedoresPorRfc(rfcs).catch(() => []);
      return { sociedades, proveedores };
    })(),
    clientesSap?.listarAmbientesSap(clientId).catch(() => []) ?? Promise.resolve([]),
  ]);
  const { sociedades, proveedores } = catalogos;
  const codigosAmbiente = [
    ...new Set(
      ambientes
        .filter((ambiente: AmbienteSapCliente) => ambiente.estado === 'ACTIVE')
        .map((ambiente: AmbienteSapCliente) => ambiente.codigo.trim().toUpperCase())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const grupos = agruparRelacionesPago(
    entradas.map((entrada) => ({
      indiceComplemento: entrada.indice,
      relacion: entrada.relacion,
    })),
  );
  const resultado = new Map<string, EnriquecimientoFacturaComplemento>();
  const hermanasPorComplemento = indexarFacturasHermanas(analisis, estados);
  for (const grupo of grupos) {
    const primera = grupo.relaciones[0];
    if (primera === undefined) continue;
    const sociedad = seleccionarSociedad(
      sociedades,
      primera.complemento.rfcReceptor,
      codigosAmbiente,
    );
    const proveedor = seleccionarProveedor(
      proveedores,
      primera.complemento.rfcEmisor,
      sociedad,
      codigosAmbiente,
    );
    const relacionesHermana = buscarDatosFacturaHermana(
      hermanasPorComplemento,
      grupo.uuid,
      grupo.relaciones.map((relacion) => relacion.complemento.uuid),
    );
    resultado.set(grupo.uuid, {
      ...(sociedad === null ? {} : { sociedad: sociedad.sociedad }),
      ...(proveedor === null ? {} : { creadoPor: proveedor.idProveedor }),
      ...relacionesHermana,
    });
  }
  return resultado;
}

interface DatosFacturaHermana {
  readonly uuid: string;
  readonly nodocumentopago: string;
  readonly metododepago: string;
  readonly formadepago: string;
}

/** Indexa una sola vez las facturas existentes por complemento para evitar recorridos cuadráticos. */
function indexarFacturasHermanas(
  analisis: readonly AnalisisArchivo[],
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
): ReadonlyMap<string, readonly DatosFacturaHermana[]> {
  const indice = new Map<string, Map<string, DatosFacturaHermana>>();
  for (const archivo of analisis) {
    const complemento = archivo.complemento;
    if (complemento === null) continue;
    let facturas = indice.get(complemento.uuid);
    if (facturas === undefined) {
      facturas = new Map();
      indice.set(complemento.uuid, facturas);
    }
    for (const relacion of complemento.relaciones) {
      const estado = estados.get(relacion.uuid);
      if (estado === undefined) continue;
      const datos: DatosFacturaHermana = {
        uuid: relacion.uuid,
        nodocumentopago: estado.nodocumentopago?.trim() ?? '',
        metododepago: estado.metododepago?.trim() ?? '',
        formadepago: estado.formadepago?.trim() ?? '',
      };
      if (datos.nodocumentopago || datos.metododepago || datos.formadepago)
        facturas.set(relacion.uuid, datos);
    }
  }
  return new Map([...indice].map(([uuid, facturas]) => [uuid, [...facturas.values()]]));
}

/** Recupera en tiempo acotado valores de otra factura relacionada del mismo complemento. */
function buscarDatosFacturaHermana(
  indice: ReadonlyMap<string, readonly DatosFacturaHermana[]>,
  uuidObjetivo: string,
  uuidsComplemento: readonly string[],
): Pick<
  EnriquecimientoFacturaComplemento,
  'documentoPagoHermana' | 'metodoDePagoHermana' | 'formaDePagoHermana'
> {
  let documentoPagoHermana = '';
  let metodoDePagoHermana = '';
  let formaDePagoHermana = '';
  const complementos = new Set(uuidsComplemento);
  for (const uuidComplemento of complementos) {
    for (const factura of indice.get(uuidComplemento) ?? []) {
      if (factura.uuid === uuidObjetivo) continue;
      if (!documentoPagoHermana && factura.nodocumentopago)
        documentoPagoHermana = factura.nodocumentopago;
      if (!metodoDePagoHermana && factura.metododepago)
        metodoDePagoHermana = normalizarMetodoDePagoHermana(factura.metododepago) ?? '';
      if (!formaDePagoHermana && factura.formadepago)
        formaDePagoHermana = normalizarFormaDePagoHermana(factura.formadepago) ?? '';
      if (documentoPagoHermana && metodoDePagoHermana && formaDePagoHermana) break;
    }
    if (documentoPagoHermana && metodoDePagoHermana && formaDePagoHermana) break;
  }
  return {
    ...(documentoPagoHermana ? { documentoPagoHermana } : {}),
    ...(metodoDePagoHermana ? { metodoDePagoHermana } : {}),
    ...(formaDePagoHermana ? { formaDePagoHermana } : {}),
  };
}

/** Aplana las relaciones validadas conservando el índice de archivo como contexto. */
function analizarEntradas(
  analisis: readonly AnalisisArchivo[],
): readonly { readonly indice: number; readonly relacion: RelacionConOrigenComplemento }[] {
  return analisis.flatMap(
    (archivo, indice) =>
      archivo.complemento?.relaciones.map((relacion) => ({
        indice,
        relacion: {
          ...relacion,
          complemento: contextoComplemento(archivo.complemento!),
          retenciones: relacion.retenciones,
        },
      })) ?? [],
  );
}

/** Elige la primera sociedad del primer ambiente activo configurado para el cliente. */
function seleccionarSociedad(
  candidatas: readonly SociedadComplemento[],
  rfc: string,
  ambientes: readonly string[],
): SociedadComplemento | null {
  const coincidencias = candidatas.filter((fila) => fila.rfc.toUpperCase() === rfc.toUpperCase());
  for (const ambiente of ambientes) {
    const primera = coincidencias
      .filter((fila) => fila.ambienteSap.toUpperCase() === ambiente)
      .sort((a, b) => a.sociedad.localeCompare(b.sociedad))[0];
    if (primera !== undefined) return primera;
  }
  return coincidencias.length === 1 ? (coincidencias[0] ?? null) : null;
}

/** Elige proveedor por RFC, sociedad y ambiente antes de aplicar fallbacks contextuales. */
function seleccionarProveedor(
  candidatas: readonly ProveedorComplemento[],
  rfc: string,
  sociedad: SociedadComplemento | null,
  ambientes: readonly string[],
): ProveedorComplemento | null {
  const coincidencias = candidatas.filter((fila) => fila.rfc.toUpperCase() === rfc.toUpperCase());
  if (sociedad !== null) {
    const mismaSociedadYAmbiente = coincidencias
      .filter(
        (fila) =>
          fila.sociedad === sociedad.sociedad &&
          fila.ambienteSap.toUpperCase() === sociedad.ambienteSap.toUpperCase(),
      )
      .sort((a, b) => a.idProveedor.localeCompare(b.idProveedor))[0];
    if (mismaSociedadYAmbiente !== undefined) return mismaSociedadYAmbiente;
  }
  const ambientesPreferidos = [
    ...new Set(
      [sociedad?.ambienteSap, ...ambientes]
        .map((ambiente) => ambiente?.trim().toUpperCase())
        .filter((ambiente): ambiente is string => Boolean(ambiente)),
    ),
  ];
  for (const ambiente of ambientesPreferidos) {
    const primera = coincidencias
      .filter((fila) => fila.ambienteSap.toUpperCase() === ambiente)
      .sort((a, b) => a.idProveedor.localeCompare(b.idProveedor))[0];
    if (primera !== undefined) return primera;
  }
  return coincidencias.length === 1 ? (coincidencias[0] ?? null) : null;
}

/** Normaliza un método existente solo para la recuperación contextual autorizada. */
function normalizarMetodoDePagoHermana(valor: string): string | null {
  const normalizado = valor.toUpperCase();
  return normalizado === 'PPD' || normalizado === 'PUE' ? normalizado : null;
}

/** Normaliza una forma existente solo si conserva el código SAT esperado. */
function normalizarFormaDePagoHermana(valor: string): string | null {
  return /^\d{2}$/u.test(valor) ? valor : null;
}

/** Valida límites sin leer datos adicionales ni modificar los bytes del XML. */
function validarLote(archivos: readonly Uint8Array[]): void {
  if (archivos.length < 1 || archivos.length > MAX_ARCHIVOS)
    throw new ErrorComplementos('BATCH_INVALID', 400);
  if (
    archivos.some(
      (archivo) => archivo.byteLength === 0 || archivo.byteLength > MAX_BYTES_ARCHIVO,
    ) ||
    archivos.reduce((suma, archivo) => suma + archivo.byteLength, 0) > MAX_BYTES_LOTE
  ) {
    throw new ErrorComplementos('BATCH_TOO_LARGE', 413);
  }
}

/** Procesa archivos individualmente para que un XML inválido no aborte el lote completo. */
function analizarLote(archivos: readonly Uint8Array[]): readonly AnalisisArchivo[] {
  return archivos.map((archivo) => {
    try {
      const complemento = analizarComplementoPago(archivo);
      return { complemento, codigoError: null };
    } catch (error: unknown) {
      return {
        complemento: null,
        codigoError:
          error instanceof Error && 'code' in error ? String(error.code) : 'XML_MALFORMED',
      };
    }
  });
}

/** Construye estados por archivo y agregados globales deduplicados por UUID. */
function construirRespuesta(
  analisis: readonly AnalisisArchivo[],
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
  enriquecimientos: ReadonlyMap<string, EnriquecimientoFacturaComplemento>,
  complementosCargados: ReadonlyMap<string, string>,
  relacionesDocumentoPago: ReadonlyMap<string, number>,
  documentosPagoManuales: Readonly<Record<string, string>>,
  ahora: Date,
): RespuestaComplementos {
  const archivos = analisis.map((archivo, indice) => {
    const relaciones = archivo.complemento?.relaciones ?? [];
    const agrupadas = new Map<string, RelacionConOrigenComplemento[]>();
    if (archivo.complemento !== null) {
      for (const relacion of relaciones) {
        const lista = agrupadas.get(relacion.uuid) ?? [];
        lista.push({
          ...relacion,
          complemento: contextoComplemento(archivo.complemento),
          retenciones: relacion.retenciones,
        });
        agrupadas.set(relacion.uuid, lista);
      }
    }
    const facturas = [
      ...new Map(
        relaciones.map((relacion) => {
          const estado = clasificarEstado(estados.get(relacion.uuid)?.estatus);
          const propuestaAlta =
            estado === 'FALTANTE'
              ? crearPropuestaAlta(
                  agrupadas.get(relacion.uuid) ?? [],
                  ahora,
                  enriquecimientos.get(relacion.uuid),
                )
              : null;
          const restauracion =
            estado === 'CON_COMPLEMENTO' || estado === 'PARCIAL_CON_COMPLEMENTO'
              ? {
                  documentoPago: resolverDocumentoPagoFactura(
                    archivo.complemento?.relaciones ?? [],
                    relacion.uuid,
                    estados,
                    documentosPagoManuales,
                  ),
                  requiereDocumentoPago: false,
                  relacionesPorEliminar: relacionesDocumentoPago.get(relacion.uuid) ?? 0,
                }
              : null;
          const restauracionConRequisito =
            restauracion === null
              ? null
              : {
                  ...restauracion,
                  requiereDocumentoPago: restauracion.documentoPago === null,
                };
          return [
            relacion.uuid,
            { uuid: relacion.uuid, estado, propuestaAlta, restauracion: restauracionConRequisito },
          ];
        }),
      ).values(),
    ];
    const contar = (estado: string): number =>
      facturas.filter((factura) => factura.estado === estado).length;
    const uuidComplemento = archivo.complemento?.uuid.toUpperCase();
    const estadoComplemento =
      archivo.complemento === null
        ? null
        : complementosCargados.has(uuidComplemento ?? '')
          ? ('CARGADO' as const)
          : ('NO_CARGADO' as const);
    return {
      indice,
      uuidComplemento: archivo.complemento?.uuid ?? null,
      estadoComplemento,
      fechaCargaComplemento:
        archivo.complemento === null
          ? null
          : (complementosCargados.get(uuidComplemento ?? '') ?? null),
      codigoError: archivo.codigoError,
      relacionadas: facturas.length,
      encontradas: facturas.filter((factura) => factura.estado !== 'FALTANTE').length,
      faltantes: contar('FALTANTE'),
      pagadas: contar('PAGADA'),
      contabilizadas: contar('CONTABILIZADO'),
      conComplemento: contar('CON_COMPLEMENTO'),
      parcialesConComplemento: contar('PARCIAL_CON_COMPLEMENTO'),
      otrosEstados: contar('OTRO'),
      facturas,
    };
  });
  const unicas = new Map<string, RespuestaComplementos['archivos'][number]['facturas'][number]>();
  for (const archivo of archivos)
    for (const factura of archivo.facturas) unicas.set(factura.uuid, factura);
  const valores = [...unicas.values()];
  const contar = (estado: string): number =>
    valores.filter((factura) => factura.estado === estado).length;
  return {
    archivos,
    resumen: {
      relacionadas: valores.length,
      encontradas: valores.filter((factura) => factura.estado !== 'FALTANTE').length,
      faltantes: contar('FALTANTE'),
      pagadas: contar('PAGADA'),
      contabilizadas: contar('CONTABILIZADO'),
      conComplemento: contar('CON_COMPLEMENTO'),
      parcialesConComplemento: contar('PARCIAL_CON_COMPLEMENTO'),
      otrosEstados: contar('OTRO'),
    },
  };
}

/** Proyecta el mapeo inicial y su procedencia para que el usuario revise valores y ceros. */
function crearPropuestaAlta(
  relaciones: readonly RelacionConOrigenComplemento[],
  ahora: Date,
  enriquecimiento: EnriquecimientoFacturaComplemento = {},
): RespuestaComplementos['archivos'][number]['facturas'][number]['propuestaAlta'] {
  try {
    const fila = mapearFacturaComplemento(relaciones, ahora, enriquecimiento);
    return {
      fecha: fila.fecha,
      serie: fila.serie,
      folio: fila.folio,
      moneda: fila.monedaFAC,
      totalFAC: fila.totalFAC,
      subtotalFAC: fila.subtotalFAC,
      importeIvaFAC: fila.importeIvaFAC,
      retencionIsr: fila.retencionIsr,
      retencionIva: fila.retencionIva,
      retencionIeps: fila.retencionIeps,
      nodocumentopago: fila.nodocumentopago,
      metododepago: fila.metododepago,
      formadepago: fila.formadepago,
      sociedad: fila.sociedad,
      creadoPor: fila.creadoPor,
      procedencia: Object.entries(fila.procedencia).map(([campo, origen]) => ({ campo, origen })),
    };
  } catch {
    return null;
  }
}

/** Convierte valores desconocidos del destino en categorías cerradas sin exponer su texto. */
function clasificarEstado(
  estado: string | undefined,
):
  'FALTANTE' | 'PAGADA' | 'CONTABILIZADO' | 'CON_COMPLEMENTO' | 'PARCIAL_CON_COMPLEMENTO' | 'OTRO' {
  if (estado === undefined) return 'FALTANTE';
  const normalizado = estado.trim().toUpperCase().replace(/\s+/g, ' ');
  if (normalizado === 'PAGADA') return 'PAGADA';
  if (normalizado === 'CONTABILIZADO') return 'CONTABILIZADO';
  if (normalizado === 'CON COMPLEMENTO') return 'CON_COMPLEMENTO';
  if (normalizado === 'PARCIAL CON COMPLEMENTO') return 'PARCIAL_CON_COMPLEMENTO';
  return 'OTRO';
}

/** Resuelve el documento de pago de restauración por XML, hermana y captura confirmada. */
function resolverDocumentoPagoFactura(
  relaciones: readonly RelacionFacturaComplemento[],
  uuid: string,
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
  documentosPagoManuales: Readonly<Record<string, string>>,
): string | null {
  const existente = estados.get(uuid)?.nodocumentopago?.trim();
  if (existente) return existente;
  const propias = relaciones.filter((relacion) => relacion.uuid === uuid);
  const operaciones = [
    ...new Set(
      propiasOperaciones(propias)
        .map((valor) => valor.trim())
        .filter(Boolean),
    ),
  ];
  const documentoXml = operaciones.length === 1 ? (operaciones[0] ?? '') : '';
  if (documentoXml.length > 0 && documentoXml.length <= 10) return documentoXml;
  const hermana = relaciones.find(
    (relacion) =>
      relacion.uuid !== uuid &&
      Boolean(estados.get(relacion.uuid)?.nodocumentopago?.trim()) &&
      (estados.get(relacion.uuid)?.nodocumentopago?.trim().length ?? 0) <=
        MAX_LONGITUD_DOCUMENTO_PAGO,
  );
  const documentoHermana =
    hermana === undefined ? '' : (estados.get(hermana.uuid)?.nodocumentopago?.trim() ?? '');
  if (documentoHermana && documentoHermana.length <= 10) return documentoHermana;
  const documentoManual = documentosPagoManuales[uuid]?.trim() ?? '';
  return documentoManual.length > 0 && documentoManual.length <= 10 ? documentoManual : null;
}

/** Acepta captura manual solo para UUID elegible sin documento XML, hermana o valor actual. */
function validarDocumentosPagoManuales(
  documentos: Readonly<Record<string, string>>,
  analisis: readonly AnalisisArchivo[],
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
): void {
  const entradas = Object.entries(documentos);
  if (entradas.length > MAX_RELACIONES) throw new ErrorComplementos('INPUT_INVALID', 400);
  for (const [uuidRaw, valorRaw] of entradas) {
    const uuid = uuidRaw.toUpperCase();
    if (
      !/^[0-9A-F]{8}-[0-9A-F]{4}-[1-8][0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/u.test(uuid) ||
      uuidRaw !== uuid ||
      valorRaw.trim().length === 0 ||
      valorRaw.trim().length > MAX_LONGITUD_DOCUMENTO_PAGO
    ) {
      throw new ErrorComplementos('INPUT_INVALID', 400);
    }
    const estado = clasificarEstado(estados.get(uuid)?.estatus);
    if (estado !== 'CON_COMPLEMENTO' && estado !== 'PARCIAL_CON_COMPLEMENTO')
      throw new ErrorComplementos('INPUT_INVALID', 400);
    if (estados.get(uuid)?.nodocumentopago?.trim())
      throw new ErrorComplementos('INPUT_INVALID', 400);
    let tieneFuente = false;
    for (const archivo of analisis) {
      const complemento = archivo.complemento;
      if (complemento === null) continue;
      const propias = complemento.relaciones.filter((relacion) => relacion.uuid === uuid);
      if (propias.length === 0) continue;
      const operaciones = new Set(
        propias.flatMap((relacion) =>
          relacion.operacionesPago.map((valor) => valor.trim()).filter(Boolean),
        ),
      );
      if (
        operaciones.size === 1 &&
        ([...operaciones][0]?.length ?? 0) <= MAX_LONGITUD_DOCUMENTO_PAGO
      )
        tieneFuente = true;
      if (
        complemento.relaciones.some(
          (relacion) =>
            relacion.uuid !== uuid &&
            Boolean(estados.get(relacion.uuid)?.nodocumentopago?.trim()) &&
            (estados.get(relacion.uuid)?.nodocumentopago?.trim().length ?? 0) <=
              MAX_LONGITUD_DOCUMENTO_PAGO,
        )
      )
        tieneFuente = true;
    }
    if (tieneFuente) throw new ErrorComplementos('INPUT_INVALID', 400);
  }
}

/** Resuelve un documento por UUID dentro del alcance confirmado de la acción. */
function resolverDocumentosPagoRestauracion(
  seleccionados: readonly {
    readonly indice: number;
    readonly relacion: RelacionConOrigenComplemento;
  }[],
  estados: ReadonlyMap<string, EstadoFacturaComplemento>,
  documentosPagoManuales: Readonly<Record<string, string>>,
): ReadonlyMap<string, string | null> {
  const porUuid = new Map<string, Array<(typeof seleccionados)[number]>>();
  for (const entrada of seleccionados) {
    const entradas = porUuid.get(entrada.relacion.uuid) ?? [];
    entradas.push(entrada);
    porUuid.set(entrada.relacion.uuid, entradas);
  }
  const documentos = new Map<string, string | null>();
  for (const [uuid, entradas] of porUuid) {
    const actual = estados.get(uuid)?.nodocumentopago?.trim();
    if (actual) {
      documentos.set(uuid, null);
      continue;
    }
    const operaciones = [
      ...new Set(
        entradas
          .flatMap(({ relacion }) => relacion.operacionesPago)
          .map((valor) => valor.trim())
          .filter(Boolean),
      ),
    ];
    const documentoXml = operaciones.length === 1 ? (operaciones[0] ?? '') : '';
    if (documentoXml.length > 0 && documentoXml.length <= MAX_LONGITUD_DOCUMENTO_PAGO) {
      documentos.set(uuid, documentoXml);
      continue;
    }
    let documentoHermana = '';
    for (const entrada of entradas) {
      const uuidComplemento = entrada.relacion.complemento.uuid;
      const hermana = seleccionados.find(
        (candidata) =>
          candidata.relacion.complemento.uuid === uuidComplemento &&
          candidata.relacion.uuid !== uuid &&
          Boolean(estados.get(candidata.relacion.uuid)?.nodocumentopago?.trim()) &&
          (estados.get(candidata.relacion.uuid)?.nodocumentopago?.trim().length ?? 0) <=
            MAX_LONGITUD_DOCUMENTO_PAGO,
      );
      documentoHermana =
        hermana === undefined
          ? ''
          : (estados.get(hermana.relacion.uuid)?.nodocumentopago?.trim() ?? '');
      if (documentoHermana) break;
    }
    const documentoManual = documentosPagoManuales[uuid]?.trim() ?? '';
    const resuelto =
      documentoHermana ||
      (documentoManual.length <= MAX_LONGITUD_DOCUMENTO_PAGO ? documentoManual : '');
    if (resuelto) documentos.set(uuid, resuelto);
  }
  return documentos;
}

/** Aplana solo los NumOperacion asociados a las relaciones objetivo. */
function propiasOperaciones(relaciones: readonly RelacionFacturaComplemento[]): readonly string[] {
  return relaciones.flatMap((relacion) => relacion.operacionesPago);
}

/** Proyecta solo las relaciones dentro del alcance de la acción confirmada. */
function seleccionarRelaciones(
  analisis: readonly AnalisisArchivo[],
  alcance: AlcanceComplementos,
): readonly { readonly indice: number; readonly relacion: RelacionConOrigenComplemento }[] {
  const indices = alcance.tipo === 'LOTE' ? analisis.map((_, indice) => indice) : [alcance.indice];
  return indices.flatMap((indice) => {
    const complemento = analisis[indice]?.complemento;
    return (
      complemento?.relaciones.map((relacion) => ({
        indice,
        relacion: {
          ...relacion,
          complemento: contextoComplemento(complemento),
          retenciones: relacion.retenciones,
        },
      })) ?? []
    );
  });
}

/** Rechaza índices que no señalan a un CFDI válido del lote. */
function validarAlcance(alcance: AlcanceComplementos, cantidadArchivos: number): void {
  if (
    alcance.tipo === 'COMPLEMENTO' &&
    (!Number.isInteger(alcance.indice) || alcance.indice < 0 || alcance.indice >= cantidadArchivos)
  ) {
    throw new ErrorComplementos('INPUT_INVALID', 400);
  }
}

/** Serializa un alcance cerrado para asociarlo al token opaco. */
function serializarAlcance(alcance: AlcanceComplementos): string {
  return alcance.tipo === 'LOTE' ? 'LOTE' : `COMPLEMENTO:${alcance.indice}`;
}

/** Calcula una huella SHA-256 de los bytes originales en orden, sin conservarlos. */
function calcularDigest(solicitud: SolicitudComplementos): string {
  const hash = createHash('sha256');
  for (const archivo of solicitud.archivos) hash.update(archivo);
  const documentosPago = Object.entries(solicitud.documentosPagoManuales ?? {})
    .map(([uuid, documento]) => [uuid.toUpperCase(), documento.trim()] as const)
    .sort(([uuidA], [uuidB]) => uuidA.localeCompare(uuidB));
  hash.update(JSON.stringify(documentosPago));
  return hash.digest('hex');
}

/** Devuelve la capacidad existente que autoriza cada acción de Complementos. */
function capacidadDeAccion(accion: AccionComplementos): CapacidadCliente {
  return accion === 'INSERTAR_FALTANTES' ? 'complementos:insert-missing' : 'complementos:mark-paid';
}

/** Guarda solo el digest del token opaco. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Divide la consulta de UUID en lotes pequeños para acotar placeholders y resultados. */
function particionar<T>(valores: readonly T[], tamano: number): readonly (readonly T[])[] {
  const lotes: T[][] = [];
  for (let indice = 0; indice < valores.length; indice += tamano)
    lotes.push(valores.slice(indice, indice + tamano));
  return lotes;
}

/** Conserva el contexto fiscal mínimo por relación y evita replicar el complemento entero. */
function contextoComplemento(
  complemento: NonNullable<AnalisisArchivo['complemento']>,
): Pick<
  NonNullable<AnalisisArchivo['complemento']>,
  'uuid' | 'fecha' | 'rfcEmisor' | 'rfcReceptor'
> {
  return {
    uuid: complemento.uuid,
    fecha: complemento.fecha,
    rfcEmisor: complemento.rfcEmisor,
    rfcReceptor: complemento.rfcReceptor,
  };
}
