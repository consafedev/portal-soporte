import {
  listaClientesAccesiblesSchema,
  listaPerfilesConexionAccesiblesSchema,
} from '@portal-soporte/contracts/clients';
import {
  accionComplementosSchema,
  alcanceComplementosSchema,
  respuestaOperacionComplementosSchema,
  respuestaVistaPreviaComplementosSchema,
  type AccionComplementos,
  type AlcanceComplementos,
  type RespuestaOperacionComplementos,
  type RespuestaVistaPreviaComplementos,
} from '@portal-soporte/contracts/complementos';
import type { Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  ErrorApiClientes,
  leerRespuesta,
  obtenerTokenCsrf,
  solicitarApi,
} from './client-admin-api.ts';

/** Perfil de conexión redactado que puede seleccionar una persona autorizada. */
export type PerfilComplementos = Static<
  typeof import('@portal-soporte/contracts/clients').perfilConexionAccesibleSchema
>;

/** Cliente y perfil ya comprobados por el backend para Complementos. */
export interface ContextoComplementos {
  /** Cliente con lectura vigente del módulo. */
  readonly clientId: string;
  /** Perfil activo perteneciente al cliente. */
  readonly profileId: string;
}

/** Documentos capturados solo cuando XML y facturas hermanas no aportan NumOperacion. */
export type DocumentosPagoManuales = Readonly<Record<string, string>>;

/** Recupera clientes cuyo permiso `complementos:read` sigue activo. */
export function listarClientesComplementos(): Promise<
  readonly Static<typeof listaClientesAccesiblesSchema>[number][]
> {
  return solicitarApi('/api/v1/modules/complementos/clients', listaClientesAccesiblesSchema);
}

/** Recupera perfiles activos sin host, usuario, base ni credenciales. */
export function listarPerfilesComplementos(
  clientId: string,
): Promise<readonly PerfilComplementos[]> {
  return solicitarApi(
    `/api/v1/clients/${encodeURIComponent(clientId)}/modules/complementos/profiles`,
    listaPerfilesConexionAccesiblesSchema,
  );
}

/** Envía CFDI P al análisis same-origin y valida toda la respuesta con TypeBox. */
export async function previsualizarComplementos(
  contexto: ContextoComplementos,
  archivos: readonly File[],
  documentosPagoManuales: DocumentosPagoManuales = {},
): Promise<RespuestaVistaPreviaComplementos> {
  const formulario = new FormData();
  for (const archivo of archivos) formulario.append('files', archivo);
  if (Object.keys(documentosPagoManuales).length > 0)
    formulario.append('documentosPagoManuales', JSON.stringify(documentosPagoManuales));
  const parametros = new URLSearchParams({ profileId: contexto.profileId });
  const respuesta = await enviarMultipart(
    `/api/v1/clients/${encodeURIComponent(contexto.clientId)}/modules/complementos/preview?${parametros}`,
    formulario,
  );
  return leerRespuesta(respuesta, respuestaVistaPreviaComplementosSchema);
}

/** Reenvía los mismos XML y confirma una acción fija por complemento o lote. */
export async function ejecutarComplementos(
  contexto: ContextoComplementos,
  archivos: readonly File[],
  accion: AccionComplementos,
  alcance: AlcanceComplementos,
  token: string,
  documentosPagoManuales: DocumentosPagoManuales = {},
): Promise<RespuestaOperacionComplementos> {
  if (
    !Value.Check(accionComplementosSchema, accion) ||
    !Value.Check(alcanceComplementosSchema, alcance)
  ) {
    throw new ErrorApiClientes('COMPLEMENTOS_OPERATION_INVALID', 400);
  }
  const formulario = new FormData();
  for (const archivo of archivos) formulario.append('files', archivo);
  formulario.append('scope', JSON.stringify(alcance));
  formulario.append('confirmationToken', token);
  if (Object.keys(documentosPagoManuales).length > 0)
    formulario.append('documentosPagoManuales', JSON.stringify(documentosPagoManuales));
  const parametros = new URLSearchParams({ profileId: contexto.profileId });
  const ruta =
    accion === 'INSERTAR_FALTANTES'
      ? 'insert-missing'
      : accion === 'MARCAR_PAGADAS'
        ? 'mark-paid'
        : 'remove-prior';
  const respuesta = await enviarMultipart(
    `/api/v1/clients/${encodeURIComponent(contexto.clientId)}/modules/complementos/${ruta}?${parametros}`,
    formulario,
  );
  return leerRespuesta(respuesta, respuestaOperacionComplementosSchema);
}

/** Envía una mutación multipart same-origin con token CSRF y sin caché compartida. */
async function enviarMultipart(ruta: string, formulario: FormData): Promise<Response> {
  const tokenCsrf = await obtenerTokenCsrf();
  return fetch(ruta, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'x-csrf-token': tokenCsrf },
    body: formulario,
  }).catch(() => {
    throw new ErrorApiClientes('NETWORK_ERROR', 0);
  });
}
