import type { MultipartFile } from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Value } from '@sinclair/typebox/value';
import {
  alcanceComplementosSchema,
  consultaComplementosSchema,
  parametrosComplementosSchema,
  respuestaOperacionComplementosSchema,
  respuestaVistaPreviaComplementosSchema,
  type AccionComplementos,
  type AlcanceComplementos,
  type ConsultaComplementos,
  type ParametrosComplementos,
} from '../../../../packages/contracts/src/complementos.js';
import {
  errorClienteAdminSchema,
  listaClientesAccesiblesSchema,
  listaPerfilesConexionAccesiblesSchema,
} from '../../../../packages/contracts/src/clients.js';
import type { ConfiguracionAuth } from '../config.js';
import { requireAuthenticatedSession } from '../auth/authorization.js';
import type { ServicioSesion } from '../auth/session-service.js';
import { ErrorAccesoCliente } from '../clients/client-access-service.js';
import { ErrorPerfilesConexion } from '../clients/connection-profile-service.js';
import { ErrorComplementos, ServicioComplementos } from '../clients/complementos-service.js';
import {
  ErrorRespuestaVistaPrevia,
  serializarRespuestaVistaPrevia,
} from './complementos-response.js';

const MAX_ARCHIVOS = 100;
const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;
const MAX_BYTES_LOTE = 25 * 1024 * 1024;
const MAX_BYTES_DOCUMENTOS_MANUALES = 4 * 1024 * 1024;
/** Ancho de `factura.nodocumentopago` que deben respetar las capturas multipart. */
const MAX_LONGITUD_DOCUMENTO_PAGO = 10;
const LIMITE_PREVISUALIZACION_MS = 90_000;
const LIMITE_OPERACION_MS = 90_000;

/** Dependencias de rutas del módulo; solo entrega un servicio de aplicación autorizado. */
export interface DependenciasRutasComplementos {
  /** Configuración pública usada por el guard de sesión y CSRF global. */
  readonly configuracion: ConfiguracionAuth;
  /** Resuelve sesiones vigentes sin confiar en identidad del cuerpo. */
  readonly sesiones: ServicioSesion;
  /** Servicio que aplica permisos, broker fijo, tokens y auditoría. */
  readonly complementos: ServicioComplementos;
}

/** Registra preview y mutaciones fijas con autorización previa al consumo del cuerpo. */
export async function registrarRutasComplementos(
  aplicacion: FastifyInstance,
  dependencias: DependenciasRutasComplementos,
): Promise<void> {
  await aplicacion.register(async (rutas) => {
    rutas.setErrorHandler(manejarErrorComplementos);
    const autenticado = requireAuthenticatedSession(
      dependencias.sesiones,
      dependencias.configuracion,
    );

    /** Lista recursos del catálogo filtrados por la capacidad vigente de Complementos. */
    rutas.get(
      '/api/v1/modules/complementos/clients',
      { preHandler: autenticado, schema: { response: { 200: listaClientesAccesiblesSchema } } },
      async (solicitud) => dependencias.complementos.listarClientes(exigirActor(solicitud)),
    );

    /** Lista perfiles activos redactados tras verificar acceso vigente al cliente. */
    rutas.get<{ Params: ParametrosComplementos }>(
      '/api/v1/clients/:clientId/modules/complementos/profiles',
      {
        preHandler: autenticado,
        schema: {
          params: parametrosComplementosSchema,
          response: { 200: listaPerfilesConexionAccesiblesSchema, ...respuestasError() },
        },
      },
      async (solicitud) =>
        dependencias.complementos.listarPerfiles(exigirActor(solicitud), solicitud.params.clientId),
    );

    /** Analiza el lote autorizado y borra los buffers temporales al responder. */
    async function previsualizar(
      solicitud: FastifyRequest<{
        Params: ParametrosComplementos;
        Querystring: ConsultaComplementos;
      }>,
      respuesta: FastifyReply,
    ): Promise<FastifyReply> {
      const iniciadoEn = performance.now();
      let etapa = 'multipart';
      const actor = exigirActor(solicitud);
      const contexto = {
        actor,
        clientId: solicitud.params.clientId,
        profileId: solicitud.query.profileId,
      };
      await dependencias.complementos.preautorizar(contexto);
      const rechazo = exigirMultipart(solicitud, respuesta);
      if (rechazo !== undefined) return rechazo;
      const controlador = new AbortController();
      const archivos: Buffer[] = [];
      solicitud.log.info({ requestId: solicitud.id, etapa }, 'Inicio de análisis de Complementos.');
      try {
        const multipart = await leerMultipartConCampos(solicitud, controlador.signal);
        archivos.push(...multipart.archivos);
        const documentosPagoManuales = parsearDocumentosPagoManuales(
          multipart.campos['documentosPagoManuales'],
        );
        etapa = 'analisis';
        solicitud.log.info(
          {
            requestId: solicitud.id,
            archivos: archivos.length,
            bytes: archivos.reduce((total, archivo) => total + archivo.byteLength, 0),
            etapa,
          },
          'Archivos de Complementos recibidos; inicia el análisis.',
        );
        const temporizador = setTimeout(() => controlador.abort(), LIMITE_PREVISUALIZACION_MS);
        temporizador.unref();
        try {
          const resultado = await dependencias.complementos.previsualizar({
            ...contexto,
            archivos,
            ...(documentosPagoManuales === undefined ? {} : { documentosPagoManuales }),
            senal: controlador.signal,
          });
          if (controlador.signal.aborted) throw new ErrorComplementos('PREVIEW_TIMEOUT', 503);
          const cuerpo = serializarRespuestaVistaPrevia(resultado);
          respuesta.header('cache-control', 'private, no-store').header('pragma', 'no-cache');
          etapa = 'completado';
          solicitud.log.info(
            {
              requestId: solicitud.id,
              etapa,
              duracionMs: Math.round(performance.now() - iniciadoEn),
            },
            'Análisis de Complementos completado.',
          );
          return respuesta.type('application/json; charset=utf-8').code(200).send(cuerpo);
        } catch (error: unknown) {
          if (controlador.signal.aborted) throw new ErrorComplementos('PREVIEW_TIMEOUT', 503);
          throw error;
        } finally {
          clearTimeout(temporizador);
        }
      } catch (error: unknown) {
        solicitud.log.warn(
          {
            requestId: solicitud.id,
            etapa,
            codigo: error instanceof ErrorComplementos ? error.code : 'UNEXPECTED',
            diagnostico: error instanceof ErrorComplementos ? error.diagnosticoInterno : undefined,
            campoContrato: error instanceof ErrorRespuestaVistaPrevia ? error.campo : undefined,
            abortada: controlador.signal.aborted,
            duracionMs: Math.round(performance.now() - iniciadoEn),
          },
          'Análisis de Complementos interrumpido.',
        );
        throw error;
      } finally {
        for (const archivo of archivos) archivo.fill(0);
      }
    }

    /** Revalida capacidad antes de consumir los archivos y ejecuta solo la acción de la ruta. */
    function crearOperador(accion: AccionComplementos) {
      return async function operar(
        solicitud: FastifyRequest<{
          Params: ParametrosComplementos;
          Querystring: ConsultaComplementos;
        }>,
        respuesta: FastifyReply,
      ): Promise<FastifyReply> {
        const actor = exigirActor(solicitud);
        const contexto = {
          actor,
          clientId: solicitud.params.clientId,
          profileId: solicitud.query.profileId,
        };
        await dependencias.complementos.preautorizarOperacion(contexto, accion);
        const rechazo = exigirMultipart(solicitud, respuesta);
        if (rechazo !== undefined) return rechazo;
        const controlador = new AbortController();
        const temporizador = setTimeout(() => {
          controlador.abort();
          solicitud.raw.destroy();
        }, LIMITE_OPERACION_MS);
        temporizador.unref();
        const archivos: Buffer[] = [];
        try {
          const multipart = await leerMultipartConCampos(solicitud, controlador.signal);
          archivos.push(...multipart.archivos);
          const token = multipart.campos['confirmationToken'];
          if (token === undefined) throw new ErrorComplementos('INPUT_INVALID', 400);
          const alcance = parsearAlcance(multipart.campos['scope']);
          const documentosPagoManuales = parsearDocumentosPagoManuales(
            multipart.campos['documentosPagoManuales'],
          );
          const resultado = await dependencias.complementos.ejecutar(
            {
              ...contexto,
              archivos,
              ...(documentosPagoManuales === undefined ? {} : { documentosPagoManuales }),
              senal: controlador.signal,
            },
            token,
            accion,
            alcance,
          );
          respuesta.header('cache-control', 'private, no-store').header('pragma', 'no-cache');
          return respuesta.code(200).send(resultado);
        } finally {
          clearTimeout(temporizador);
          for (const archivo of archivos) archivo.fill(0);
        }
      };
    }

    rutas.post<{ Params: ParametrosComplementos; Querystring: ConsultaComplementos }>(
      '/api/v1/clients/:clientId/modules/complementos/preview',
      {
        preHandler: autenticado,
        schema: {
          params: parametrosComplementosSchema,
          querystring: consultaComplementosSchema,
          response: { 200: respuestaVistaPreviaComplementosSchema, ...respuestasError() },
        },
      },
      previsualizar,
    );

    for (const [ruta, accion] of [
      ['insert-missing', 'INSERTAR_FALTANTES'],
      ['mark-paid', 'MARCAR_PAGADAS'],
      ['remove-prior', 'ELIMINAR_COMPLEMENTO_PREVIO'],
    ] as const) {
      rutas.post<{
        Params: ParametrosComplementos;
        Querystring: ConsultaComplementos;
      }>(
        `/api/v1/clients/:clientId/modules/complementos/${ruta}`,
        {
          preHandler: autenticado,
          schema: {
            params: parametrosComplementosSchema,
            querystring: consultaComplementosSchema,
            response: { 200: respuestaOperacionComplementosSchema, ...respuestasError() },
          },
        },
        crearOperador(accion),
      );
    }
  });
}

/** Limita la respuesta de error a códigos de dominio estables y mensaje sin datos del driver. */
function manejarErrorComplementos(
  error: unknown,
  solicitud: FastifyRequest,
  respuesta: FastifyReply,
): FastifyReply {
  if (
    typeof error === 'object' &&
    error !== null &&
    'validation' in error &&
    error.validation !== undefined
  ) {
    return respuesta
      .code(400)
      .send({ code: 'INVALID_REQUEST', message: 'La solicitud no tiene un formato válido.' });
  }
  if (error instanceof ErrorAccesoCliente) {
    return respuesta.code(error.statusCode).send({
      code: 'CLIENT_ACCESS_DENIED',
      message: 'No tienes acceso a este cliente u operación.',
    });
  }
  if (error instanceof ErrorPerfilesConexion) {
    return respuesta
      .code(error.statusCode)
      .send({ code: error.code, message: 'No fue posible utilizar el perfil autorizado.' });
  }
  if (error instanceof ErrorComplementos) {
    return respuesta
      .code(error.statusCode)
      .send({ code: error.code, message: mensajeError(error.code) });
  }
  const identidad = extraerIdentidadRutaSegura(error);
  solicitud.log.error(
    {
      requestId: solicitud.id,
      code: 'COMPLEMENTOS_ROUTE_FAILURE',
      errorType: identidad.errorType,
      ...(identidad.errorCode === undefined ? {} : { errorCode: identidad.errorCode }),
      ...(identidad.errorOrigins === undefined ? {} : { errorOrigins: identidad.errorOrigins }),
    },
    'Fallo controlado del módulo Complementos.',
  );
  return respuesta
    .code(500)
    .send({ code: 'INTERNAL_ERROR', message: 'No fue posible procesar el complemento.' });
}

/** Extrae tipo y código de error allowlisted sin registrar mensaje, datos o secretos. */
function extraerIdentidadRutaSegura(error: unknown): {
  readonly errorType: string;
  readonly errorCode?: string;
  readonly errorOrigins?: readonly string[];
} {
  const nombresPermitidos = new Set([
    'Error',
    'TypeError',
    'RangeError',
    'SyntaxError',
    'ReferenceError',
    'URIError',
    'AggregateError',
    'FastifyError',
  ]);
  const vistos = new Set<object>();
  let actual: unknown = error;
  let errorType = 'UnknownError';
  let errorCode: string | undefined;
  let errorOrigins: readonly string[] | undefined;

  for (let nivel = 0; nivel < 5 && typeof actual === 'object' && actual !== null; nivel += 1) {
    if (vistos.has(actual)) break;
    vistos.add(actual);
    const registro = actual as Record<string, unknown>;
    const nombre = registro['name'];
    const codigo = registro['code'];
    if (errorType === 'UnknownError' && typeof nombre === 'string' && nombresPermitidos.has(nombre))
      errorType = nombre;
    if (
      errorCode === undefined &&
      typeof codigo === 'string' &&
      /^[A-Z][A-Z0-9_]{0,63}$/u.test(codigo)
    )
      errorCode = codigo;
    if (errorOrigins === undefined && typeof registro['stack'] === 'string')
      errorOrigins = extraerMarcosOrigenSeguros(registro['stack']);
    actual = registro['cause'];
  }

  return {
    errorType,
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(errorOrigins === undefined ? {} : { errorOrigins }),
  };
}

/** Reduce stack a marcos allowlisted sin rutas absolutas, mensajes ni contenido local. */
function extraerMarcosOrigenSeguros(stack: string): readonly string[] | undefined {
  const paquetesPermitidos = new Set([
    '@fastify/fast-json-stringify-compiler',
    'fastify',
    'fast-json-stringify',
  ]);
  const archivosApiPermitidos = new Set([
    'complementos-routes.js',
    'complementos-service.js',
    'mysql-complementos-operations.js',
  ]);
  const marcos: string[] = [];
  const expresion = /(?:node_modules\/((?:@[^/]+\/)?[^/]+)\/)?([^/\\():\s]+\.js):(\d+):(\d+)/gu;

  for (const coincidencia of stack.matchAll(expresion)) {
    const paquete = coincidencia[1];
    const archivo = coincidencia[2];
    const linea = coincidencia[3];
    const columna = coincidencia[4];
    if (
      archivo === undefined ||
      linea === undefined ||
      columna === undefined ||
      (!archivosApiPermitidos.has(archivo) &&
        (paquete === undefined || !paquetesPermitidos.has(paquete)))
    )
      continue;
    marcos.push(`${paquete ?? 'api'}/${archivo}:${linea}:${columna}`);
    if (marcos.length === 4) break;
  }

  return marcos.length === 0 ? undefined : marcos;
}

/** Construye una lista homogénea de errores para los contratos Fastify. */
function respuestasError(): Record<number, typeof errorClienteAdminSchema> {
  return Object.fromEntries(
    [400, 401, 403, 404, 409, 413, 415, 422, 502, 503, 500].map((estado) => [
      estado,
      errorClienteAdminSchema,
    ]),
  );
}

/** Obtiene identidad y correlación únicamente del contexto de sesión autenticada. */
function exigirActor(solicitud: FastifyRequest): {
  readonly actorUserId: string;
  readonly requestId: string;
} {
  if (solicitud.authContext === null) throw new Error('AUTH_CONTEXT_MISSING');
  return { actorUserId: solicitud.authContext.usuario.id, requestId: solicitud.id };
}

/** Devuelve rechazo de formato antes de intentar consumir una carga no multipart. */
function exigirMultipart(
  solicitud: FastifyRequest,
  respuesta: FastifyReply,
): FastifyReply | undefined {
  if (solicitud.isMultipart()) return undefined;
  return respuesta
    .code(415)
    .send({ code: 'MULTIPART_REQUIRED', message: 'Adjunta uno o más XML en formato multipart.' });
}

/** Lee hasta 100 archivos y campos explícitos de confirmación sin registrar nombres ni contenido. */
async function leerMultipartConCampos(
  solicitud: FastifyRequest,
  senal: AbortSignal,
): Promise<{ archivos: Buffer[]; campos: Record<string, string> }> {
  const archivos: Buffer[] = [];
  const campos: Record<string, string> = {};
  let bytesLote = 0;
  try {
    for await (const parte of solicitud.parts({
      limits: {
        files: MAX_ARCHIVOS,
        fields: 3,
        parts: MAX_ARCHIVOS + 3,
        fileSize: MAX_BYTES_ARCHIVO,
        fieldNameSize: 32,
        fieldSize: MAX_BYTES_DOCUMENTOS_MANUALES,
        headerPairs: 64,
      },
    })) {
      if (senal.aborted) throw new ErrorComplementos('BATCH_INVALID', 400);
      if (esArchivo(parte)) {
        let bytesArchivo = 0;
        const segmentos: Buffer[] = [];
        try {
          for await (const segmento of parte.file) {
            bytesArchivo += segmento.byteLength;
            bytesLote += segmento.byteLength;
            if (bytesArchivo > MAX_BYTES_ARCHIVO || bytesLote > MAX_BYTES_LOTE)
              throw new ErrorComplementos('BATCH_TOO_LARGE', 413);
            segmentos.push(Buffer.from(segmento));
          }
          if (parte.file.truncated) throw new ErrorComplementos('BATCH_TOO_LARGE', 413);
          archivos.push(Buffer.concat(segmentos, bytesArchivo));
        } finally {
          for (const segmento of segmentos) segmento.fill(0);
        }
      } else {
        if (
          parte.fieldname !== 'confirmationToken' &&
          parte.fieldname !== 'scope' &&
          parte.fieldname !== 'documentosPagoManuales'
        )
          throw new ErrorComplementos('INPUT_INVALID', 400);
        if (campos[parte.fieldname] !== undefined)
          throw new ErrorComplementos('INPUT_INVALID', 400);
        campos[parte.fieldname] = String(parte.value);
      }
    }
    return { archivos, campos };
  } catch (error: unknown) {
    for (const archivo of archivos) archivo.fill(0);
    if (error instanceof ErrorComplementos) throw error;
    throw new ErrorComplementos('BATCH_INVALID', 400);
  }
}

/** Decodifica un mapa UUID→documento de pago con límites estrictos y claves simples. */
function parsearDocumentosPagoManuales(
  valor: string | undefined,
): Readonly<Record<string, string>> | undefined {
  if (valor === undefined) return undefined;
  let candidato: unknown;
  try {
    candidato = JSON.parse(valor) as unknown;
  } catch {
    throw new ErrorComplementos('INPUT_INVALID', 400);
  }
  if (typeof candidato !== 'object' || candidato === null || Array.isArray(candidato))
    throw new ErrorComplementos('INPUT_INVALID', 400);
  const entradas = Object.entries(candidato);
  if (
    entradas.length > 20_000 ||
    entradas.some(
      ([uuid, documento]) =>
        !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/u.test(
          uuid,
        ) ||
        typeof documento !== 'string' ||
        documento.trim().length === 0 ||
        documento.trim().length > MAX_LONGITUD_DOCUMENTO_PAGO,
    )
  )
    throw new ErrorComplementos('INPUT_INVALID', 400);
  return Object.fromEntries(entradas as Array<[string, string]>);
}

/** Determina si una parte multipart corresponde a un archivo en Fastify. */
function esArchivo(
  parte: Awaited<ReturnType<FastifyRequest['file']>> | unknown,
): parte is MultipartFile {
  return typeof parte === 'object' && parte !== null && 'file' in parte && 'filename' in parte;
}

/** Verifica JSON del alcance contra un contrato cerrado antes de llamar el servicio. */
function parsearAlcance(valor: string | undefined): AlcanceComplementos {
  if (valor === undefined) throw new ErrorComplementos('INPUT_INVALID', 400);
  let candidato: unknown;
  try {
    candidato = JSON.parse(valor) as unknown;
  } catch {
    throw new ErrorComplementos('INPUT_INVALID', 400);
  }
  if (!Value.Check(alcanceComplementosSchema, candidato))
    throw new ErrorComplementos('INPUT_INVALID', 400);
  return candidato as AlcanceComplementos;
}

/** Traduce códigos funcionales a mensajes públicos sin UUID, SQL ni información del destino. */
function mensajeError(codigo: ErrorComplementos['code']): string {
  switch (codigo) {
    case 'INPUT_INVALID':
    case 'BATCH_INVALID':
      return 'Revisa los datos y archivos adjuntos.';
    case 'BATCH_TOO_LARGE':
    case 'RELATION_LIMIT':
      return 'El lote excede los límites permitidos.';
    case 'CLIENT_ACCESS_DENIED':
      return 'No tienes acceso a este cliente u operación.';
    case 'PROFILE_NOT_FOUND':
      return 'El perfil seleccionado no está disponible.';
    case 'DESTINATION_UNAVAILABLE':
      return 'No fue posible consultar el destino autorizado.';
    case 'PREVIEW_TIMEOUT':
      return 'El análisis excedió el tiempo permitido. Vuelve a intentar con un lote más pequeño.';
    case 'CONFIRMATION_INVALID':
      return 'La confirmación venció o cambió el lote; vuelve a analizar los XML.';
    case 'OPERATION_NOT_ALLOWED':
      return 'La operación solicitada no está permitida.';
  }
}
