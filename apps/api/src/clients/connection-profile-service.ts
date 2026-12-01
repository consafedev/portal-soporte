import { randomUUID } from 'node:crypto';
import type {
  EndpointConexionAdmin,
  GatewaySshConexionAdmin,
  PerfilConexionAdminContrato,
  SolicitudActualizarPerfilConexionAdmin,
  SolicitudCrearPerfilConexionAdmin,
  SolicitudReemplazarCredencialesPerfilAdmin,
} from '../../../../packages/contracts/src/clients.js';
import type { ActorAdministracionClientes } from '../../../../packages/core/src/clients/ports.js';
import type {
  CambiosPerfilConexionPersistidos,
  EndpointConexionPersistido,
  GatewaySshPersistido,
  PerfilConexionCliente,
  PerfilConexionPersistido,
  RepositorioPerfilesConexion,
} from '../../../../packages/core/src/clients/connection-profile-ports.js';
import type {
  CodigoResultadoPruebaConexion,
  ClientConnectionBroker,
  ContextoSobreSecreto,
  PerfilConexionPrueba,
  ResultadoPruebaConexion,
  SesionInsercionRf1,
  SesionLecturaRf1,
  SesionOperacionesComplementos,
} from '../../../../packages/core/src/clients/secret-custody-ports.js';
import type { RelojAuth } from '../../../../packages/core/src/auth/ports.js';
import {
  ErrorPoliticaDestino,
  normalizarEndpointConexionAdmin,
  normalizarGatewaySshConexionAdmin,
  type PoliticaDestinosConexion,
  type ServicioCifradoSecretos,
} from '@portal-soporte/connectors';
import { calcularHuellaPerfilConexion } from './connection-profile-fingerprint.js';

/** Error de dominio con código y estado HTTP controlados, sin valores de conexión. */
export class ErrorPerfilesConexion extends Error {
  /** Construye un error público que no conserva entrada, stack de driver ni secretos. */
  public constructor(
    public readonly code:
      | 'PROFILE_NAME_INVALID'
      | 'PROFILE_CONFIGURATION_INVALID'
      | 'DESTINATION_INVALID'
      | 'DESTINATION_NOT_ALLOWED'
      | 'PROFILE_NOT_FOUND'
      | 'PROFILE_DUPLICATE'
      | 'CLIENT_NOT_FOUND'
      | 'SECRET_CUSTODY_DISABLED'
      | 'SECRET_CUSTODY_UNAVAILABLE'
      | 'SECRET_PACKAGE_TOO_LARGE'
      | 'SECRET_PACKAGE_INVALID'
      | 'CONNECTOR_BUSY'
      | 'CONNECTION_FAILED'
      | 'CONNECTION_TIMEOUT'
      | 'REQUEST_ABORTED'
      | 'PROFILE_CHANGED',
    public readonly statusCode: 400 | 404 | 409 | 413 | 422 | 502 | 503 | 504,
  ) {
    super(code);
    this.name = 'ErrorPerfilesConexion';
  }
}

/** Administra perfiles y custodia credenciales únicamente en servicios server-side. */
export class ServicioPerfilesConexion {
  /** Crea el servicio con custodia, broker y fallback operacional para perfiles legacy. */
  public constructor(
    private readonly repositorio: RepositorioPerfilesConexion,
    private readonly custodia: ServicioCifradoSecretos | null,
    private readonly broker: ClientConnectionBroker,
    private readonly politica: PoliticaDestinosConexion,
    private readonly reloj: RelojAuth,
    private readonly generarId: () => string = randomUUID,
  ) {}

  /** Lista perfiles administrativos redactados, sin seleccionar material cifrado. */
  public listar(clientId: string): Promise<readonly PerfilConexionCliente[]> {
    return this.repositorio.listar(clientId);
  }

  /** Normaliza y cifra la solicitud antes de persistir el destino ligado al perfil. */
  public async crear(
    clientId: string,
    entrada: SolicitudCrearPerfilConexionAdmin,
    actor: ActorAdministracionClientes,
  ): Promise<PerfilConexionCliente> {
    const nombre = normalizarNombrePerfil(entrada.nombre);
    const destino = normalizarDestinoAdmin(() =>
      normalizarEndpointConexionAdmin(entrada.destinoMySql),
    );
    const gateway =
      entrada.gatewaySsh === undefined
        ? null
        : normalizarDestinoAdmin(() => normalizarGatewaySshConexionAdmin(entrada.gatewaySsh!));
    if (
      (entrada.tipo === 'MYSQL_SSH' && gateway === null) ||
      (entrada.tipo === 'MYSQL_TCP' && gateway !== null)
    ) {
      throw new ErrorPerfilesConexion('PROFILE_CONFIGURATION_INVALID', 422);
    }
    validarConfiguracionPerfil(entrada.tipo, gateway !== null, entrada.credenciales);
    const custodia = this.exigirCustodia();
    const id = this.generarId();
    const contexto = crearContextoSobre(clientId, id);
    const sobre = await this.cifrarCredenciales(custodia, entrada.credenciales, contexto);

    const resultado = await this.repositorio.crear(
      {
        id,
        clientId,
        nombre,
        tipo: entrada.tipo,
        entorno: entrada.entorno,
        destinoMySqlId: crearIdDestinoPerfil(id),
        destinoMySql: destino,
        gatewaySshId: gateway === null ? null : crearIdGatewayPerfil(id),
        gatewaySsh: gateway,
        baseDatos: entrada.baseDatos,
        sobre,
        createdAt: this.reloj.ahora(),
      },
      actor,
    );
    if (resultado.kind === 'CLIENT_NOT_FOUND') {
      throw new ErrorPerfilesConexion('CLIENT_NOT_FOUND', 404);
    }
    if (resultado.kind === 'PROFILE_DUPLICATE') {
      throw new ErrorPerfilesConexion('PROFILE_DUPLICATE', 409);
    }
    return resultado.perfil;
  }

  /** Cambia metadatos y estado sin aceptar ni seleccionar credenciales. */
  public async actualizar(
    clientId: string,
    profileId: string,
    entrada: SolicitudActualizarPerfilConexionAdmin,
    actor: ActorAdministracionClientes,
  ): Promise<PerfilConexionCliente> {
    const actual = await this.buscarPerfilRedactado(clientId, profileId);
    const destinoModificado =
      entrada.destinoMySql !== undefined || entrada.gatewaySsh !== undefined;
    const cambiosDestino: Pick<
      CambiosPerfilConexionPersistidos,
      'destinoMySqlId' | 'destinoMySql' | 'gatewaySshId' | 'gatewaySsh'
    > = destinoModificado ? this.crearCambiosDestino(actual, entrada, profileId) : {};

    const cambios: CambiosPerfilConexionPersistidos = {
      ...(entrada.nombre === undefined ? {} : { nombre: normalizarNombrePerfil(entrada.nombre) }),
      ...(entrada.entorno === undefined ? {} : { entorno: entrada.entorno }),
      ...cambiosDestino,
      ...(entrada.baseDatos === undefined ? {} : { baseDatos: entrada.baseDatos }),
      ...(entrada.estado === undefined ? {} : { estado: entrada.estado }),
      updatedAt: this.reloj.ahora(),
    };

    try {
      const perfil = await this.repositorio.actualizar(clientId, profileId, cambios, actor);
      if (perfil === null) {
        throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
      }
      return perfil;
    } catch (error: unknown) {
      if (obtenerCodigoPostgres(error) === '23505') {
        throw new ErrorPerfilesConexion('PROFILE_DUPLICATE', 409);
      }
      throw error;
    }
  }

  /** Cifra y reemplaza credenciales con AAD unido al perfil sin devolverlas. */
  public async reemplazarCredenciales(
    clientId: string,
    profileId: string,
    entrada: SolicitudReemplazarCredencialesPerfilAdmin,
    actor: ActorAdministracionClientes,
  ): Promise<PerfilConexionCliente> {
    const perfil = await this.buscarPerfilRedactado(clientId, profileId);
    const solicitud = this.crearSolicitudBroker(perfil);
    if (solicitud === undefined) {
      throw new ErrorPerfilesConexion('DESTINATION_NOT_ALLOWED', 422);
    }
    validarConfiguracionPerfil(
      perfil.tipo,
      solicitud.gatewaySsh !== undefined || solicitud.gatewaySshId !== undefined,
      entrada.credenciales,
    );
    const custodia = this.exigirCustodia();
    const sobre = await this.cifrarCredenciales(
      custodia,
      entrada.credenciales,
      crearContextoSobre(clientId, profileId),
    );

    const actualizado = await this.repositorio.reemplazarSobre(
      clientId,
      profileId,
      sobre,
      this.reloj.ahora(),
      actor,
    );
    if (actualizado === null) {
      throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    }
    return actualizado;
  }

  /** Descifra un perfil activo, ejecuta la prueba limitada y registra su resultado. */
  public async probar(
    clientId: string,
    profileId: string,
    actor: ActorAdministracionClientes,
  ): Promise<ResultadoPruebaConexion> {
    const perfil = await this.repositorio.obtenerParaPrueba(clientId, profileId);
    if (perfil === null) {
      throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    }

    const solicitud = this.crearSolicitudBroker(perfil);
    if (solicitud === undefined) {
      return this.auditarPrueba(clientId, profileId, actor, 'DESTINATION_NOT_ALLOWED');
    }
    if (this.custodia === null) {
      return this.auditarPrueba(clientId, profileId, actor, 'SECRET_CUSTODY_DISABLED');
    }

    let secreto: Buffer | null = null;
    let resultado: ResultadoPruebaConexion;
    try {
      secreto = await this.custodia.descifrar(
        perfil.sobre,
        crearContextoSobre(clientId, profileId),
      );
      resultado = await this.broker.probar(solicitud, secreto);
    } catch (error: unknown) {
      const codigoErrorCustodia = obtenerCodigoErrorCustodia(error);
      if (codigoErrorCustodia === undefined) {
        resultado = { code: 'MYSQL_CONNECTION_FAILED', completedAt: this.reloj.ahora() };
      } else {
        const codigo: CodigoResultadoPruebaConexion =
          codigoErrorCustodia === 'KEY_VERSION_UNAVAILABLE' ||
          codigoErrorCustodia === 'MASTER_KEY_UNAVAILABLE'
            ? 'SECRET_CUSTODY_UNAVAILABLE'
            : 'SECRET_PACKAGE_INVALID';
        resultado = { code: codigo, completedAt: this.reloj.ahora() };
      }
    } finally {
      secreto?.fill(0);
    }

    await this.repositorio.registrarPrueba(clientId, profileId, resultado, actor);
    return resultado;
  }

  /**
   * Descifra temporalmente un perfil activo y abre lecturas RF-1 limitadas.
   * El llamador debe autorizar cliente, rol y capacidad vigente antes de invocar este método.
   * @param clientId Cliente al que pertenece el perfil.
   * @param profileId Perfil activo asociado al cliente.
   * @param senal Cancelación de la operación que debe propagarse al socket.
   * @returns Sesión de solo lectura que el llamador debe cerrar en `finally`.
   * @throws ErrorPerfilesConexion si el perfil, destino o custodia no están disponibles.
   */
  public async abrirLecturaRf1(
    clientId: string,
    profileId: string,
    senal: AbortSignal,
  ): Promise<SesionLecturaRf1> {
    const perfil = await this.repositorio.obtenerParaPrueba(clientId, profileId);
    if (perfil === null) {
      throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    }
    const solicitud = this.exigirSolicitudBroker(perfil);
    const custodia = this.exigirCustodia();
    let secreto: Buffer | null = null;
    try {
      secreto = await custodia.descifrar(perfil.sobre, crearContextoSobre(clientId, profileId));
      return await this.broker.abrirLecturaRf1(solicitud, secreto, senal);
    } catch (error: unknown) {
      throw convertirErrorLecturaRf1(error);
    } finally {
      secreto?.fill(0);
    }
  }

  /**
   * Descifra temporalmente un perfil activo y abre escritura RF-1 parametrizada.
   * El llamador debe exigir sesión, rol, asignación, capacidad y gate global antes de invocarlo.
   * @param clientId Cliente propietario del perfil solicitado.
   * @param profileId Perfil activo asociado al cliente.
   * @param senal Cancelación que se propaga a MySQL y al túnel SSH.
   * @param huellaEsperada Huella confirmada durante la previsualización; invalida cambios de destino o credenciales.
   * @returns Sesión transaccional RF-1 que debe cerrarse en finally.
   * @throws ErrorPerfilesConexion ante perfil, destino, custodia o conexión inválidos.
   */
  public async abrirInsercionRf1(
    clientId: string,
    profileId: string,
    senal: AbortSignal,
    huellaEsperada: string,
  ): Promise<SesionInsercionRf1> {
    const perfil = await this.repositorio.obtenerParaPrueba(clientId, profileId);
    if (perfil === null) {
      throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    }
    if (calcularHuellaPerfilConexion(perfil) !== huellaEsperada) {
      throw new ErrorPerfilesConexion('PROFILE_CHANGED', 409);
    }
    const solicitud = this.exigirSolicitudBroker(perfil);
    const custodia = this.exigirCustodia();
    let secreto: Buffer | null = null;
    try {
      secreto = await custodia.descifrar(perfil.sobre, crearContextoSobre(clientId, profileId));
      return await this.broker.abrirInsercionRf1(solicitud, secreto, senal);
    } catch (error: unknown) {
      throw convertirErrorLecturaRf1(error);
    } finally {
      secreto?.fill(0);
    }
  }

  /** Descifra por tiempo limitado un perfil y abre operaciones fijas de Complementos.
   * @param clientId Cliente propietario que el servicio de Complementos ya autorizó.
   * @param profileId Perfil activo que debe seguir ligado al cliente.
   * @param senal Cancelación de la petición que se propaga al broker.
   * @returns Sesión limitada a conciliación y cambios PAGADA de Complementos.
   * @effects Borra el buffer de credenciales al terminar de abrir el conector.
   */
  public async abrirOperacionesComplementos(
    clientId: string,
    profileId: string,
    senal: AbortSignal,
  ): Promise<SesionOperacionesComplementos> {
    const perfil = await this.repositorio.obtenerParaPrueba(clientId, profileId);
    if (perfil === null) throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    const abrirComplementos = this.broker.abrirOperacionesComplementos;
    if (abrirComplementos === undefined) throw new ErrorPerfilesConexion('CONNECTION_FAILED', 502);
    const solicitud = this.exigirSolicitudBroker(perfil);
    const custodia = this.exigirCustodia();
    let secreto: Buffer | null = null;
    try {
      secreto = await custodia.descifrar(perfil.sobre, crearContextoSobre(clientId, profileId));
      return await abrirComplementos.call(this.broker, solicitud, secreto, senal);
    } catch (error: unknown) {
      throw convertirErrorLecturaRf1(error);
    } finally {
      secreto?.fill(0);
    }
  }

  /** Obtiene un endpoint persistido o resuelve uno legacy exclusivamente por su ID interno. */
  private obtenerDestinoPerfil(
    perfil: PerfilConexionCliente,
  ): EndpointConexionPersistido | undefined {
    if (perfil.destinoMySql !== undefined && perfil.destinoMySql !== null) {
      return perfil.destinoMySql;
    }
    const legacy = this.politica.obtenerMySql(perfil.destinoMySqlId);
    return legacy === undefined ? undefined : endpointVisible(legacy);
  }

  /** Obtiene el gateway persistido o el gateway legacy asociado a su ID interno. */
  private obtenerGatewayPerfil(perfil: PerfilConexionCliente): GatewaySshPersistido | null {
    if (perfil.gatewaySsh !== undefined && perfil.gatewaySsh !== null) {
      return perfil.gatewaySsh;
    }
    if (perfil.gatewaySshId === null) {
      return null;
    }
    const legacy = this.politica.obtenerGatewaySsh(perfil.gatewaySshId);
    return legacy === undefined ? null : gatewayVisible(legacy);
  }

  /** Valida y prepara un cambio coherente de endpoints, promoviendo legacy solo si ADMIN edita destino. */
  private crearCambiosDestino(
    actual: PerfilConexionCliente,
    entrada: SolicitudActualizarPerfilConexionAdmin,
    profileId: string,
  ): Pick<
    CambiosPerfilConexionPersistidos,
    'destinoMySqlId' | 'destinoMySql' | 'gatewaySshId' | 'gatewaySsh'
  > {
    const destino =
      entrada.destinoMySql === undefined
        ? this.obtenerDestinoPerfil(actual)
        : normalizarDestinoAdmin(() => normalizarEndpointConexionAdmin(entrada.destinoMySql!));
    const gateway =
      entrada.gatewaySsh === undefined
        ? this.obtenerGatewayPerfil(actual)
        : entrada.gatewaySsh === null
          ? null
          : normalizarDestinoAdmin(() => normalizarGatewaySshConexionAdmin(entrada.gatewaySsh!));
    if (destino === undefined) {
      throw new ErrorPerfilesConexion('DESTINATION_NOT_ALLOWED', 422);
    }
    if (
      (actual.tipo === 'MYSQL_SSH' && gateway === null) ||
      (actual.tipo === 'MYSQL_TCP' && gateway !== null)
    ) {
      throw new ErrorPerfilesConexion('PROFILE_CONFIGURATION_INVALID', 422);
    }
    validarConfiguracionPerfil(actual.tipo, gateway !== null, undefined);
    return {
      destinoMySqlId: crearIdDestinoPerfil(profileId),
      destinoMySql: destino,
      gatewaySshId: gateway === null ? null : crearIdGatewayPerfil(profileId),
      gatewaySsh: gateway,
    };
  }

  /** Construye el destino de broker solo desde el perfil o referencias legacy internas. */
  private crearSolicitudBroker(perfil: PerfilConexionCliente): PerfilConexionPrueba | undefined {
    const tieneEndpointPerfil =
      (perfil.destinoMySql !== null && perfil.destinoMySql !== undefined) ||
      (perfil.gatewaySsh !== null && perfil.gatewaySsh !== undefined);
    if (tieneEndpointPerfil) {
      if (
        perfil.destinoMySql === null ||
        perfil.destinoMySql === undefined ||
        (perfil.tipo === 'MYSQL_SSH' &&
          (perfil.gatewaySsh === null || perfil.gatewaySsh === undefined)) ||
        (perfil.tipo === 'MYSQL_TCP' &&
          perfil.gatewaySsh !== null &&
          perfil.gatewaySsh !== undefined)
      ) {
        return undefined;
      }
      return {
        id: perfil.id,
        clientId: perfil.clientId,
        tipo: perfil.tipo,
        destinoMySql: perfil.destinoMySql,
        ...(perfil.gatewaySsh === null || perfil.gatewaySsh === undefined
          ? {}
          : { gatewaySsh: perfil.gatewaySsh }),
        baseDatos: perfil.baseDatos,
      };
    }

    if (
      this.politica.obtenerMySql(perfil.destinoMySqlId) === undefined ||
      (perfil.tipo === 'MYSQL_SSH' &&
        (perfil.gatewaySshId === null ||
          this.politica.obtenerGatewaySsh(perfil.gatewaySshId) === undefined)) ||
      (perfil.tipo === 'MYSQL_TCP' && perfil.gatewaySshId !== null)
    ) {
      return undefined;
    }
    return {
      id: perfil.id,
      clientId: perfil.clientId,
      tipo: perfil.tipo,
      destinoMySqlId: perfil.destinoMySqlId,
      ...(perfil.gatewaySshId === null ? {} : { gatewaySshId: perfil.gatewaySshId }),
      baseDatos: perfil.baseDatos,
    };
  }

  /** Exige una solicitud de broker íntegra antes de descifrar credenciales. */
  private exigirSolicitudBroker(perfil: PerfilConexionPersistido): PerfilConexionPrueba {
    const solicitud = this.crearSolicitudBroker(perfil);
    if (solicitud === undefined) {
      throw new ErrorPerfilesConexion('DESTINATION_NOT_ALLOWED', 422);
    }
    return solicitud;
  }

  /** Proyecta endpoints autorizados para ADMIN sin exponer referencias operacionales internas. */
  public presentarPerfilAdmin(perfil: PerfilConexionCliente): PerfilConexionAdminContrato {
    const destino = this.obtenerDestinoPerfil(perfil);
    const gateway = this.obtenerGatewayPerfil(perfil);
    return {
      id: perfil.id,
      clientId: perfil.clientId,
      nombre: perfil.nombre,
      tipo: perfil.tipo,
      entorno: perfil.entorno,
      destinoMySql: destino === undefined ? null : endpointVisible(destino),
      gatewaySsh: gateway === null ? null : gatewayVisible(gateway),
      baseDatos: perfil.baseDatos,
      estado: perfil.estado,
      createdAt: perfil.createdAt.toISOString(),
      updatedAt: perfil.updatedAt.toISOString(),
    };
  }

  /** Devuelve la custodia configurada o detiene la operación antes de cambiar la base. */
  private exigirCustodia(): ServicioCifradoSecretos {
    if (this.custodia === null) {
      throw new ErrorPerfilesConexion('SECRET_CUSTODY_DISABLED', 503);
    }
    return this.custodia;
  }

  /** Cifra el paquete en memoria, borra su buffer y traduce fallos criptográficos estables. */
  private async cifrarCredenciales(
    custodia: ServicioCifradoSecretos,
    credenciales: SolicitudCrearPerfilConexionAdmin['credenciales'],
    contexto: ContextoSobreSecreto,
  ): Promise<Awaited<ReturnType<ServicioCifradoSecretos['cifrar']>>> {
    const secreto = Buffer.from(JSON.stringify(credenciales), 'utf8');
    try {
      return await custodia.cifrar(secreto, contexto);
    } catch (error: unknown) {
      const codigo = obtenerCodigoErrorCustodia(error);
      if (codigo === 'SECRET_PACKAGE_TOO_LARGE') {
        throw new ErrorPerfilesConexion('SECRET_PACKAGE_TOO_LARGE', 413);
      }
      if (codigo !== undefined) {
        throw new ErrorPerfilesConexion('SECRET_CUSTODY_UNAVAILABLE', 503);
      }
      throw error;
    } finally {
      secreto.fill(0);
    }
  }

  /** Recupera un perfil redactado y exige que pertenezca al cliente indicado. */
  private async buscarPerfilRedactado(
    clientId: string,
    profileId: string,
  ): Promise<PerfilConexionCliente> {
    const perfil = (await this.repositorio.listar(clientId)).find((fila) => fila.id === profileId);
    if (perfil === undefined) {
      throw new ErrorPerfilesConexion('PROFILE_NOT_FOUND', 404);
    }
    return perfil;
  }

  /** Audita un resultado controlado sin descifrar ni abrir una conexión. */
  private async auditarPrueba(
    clientId: string,
    profileId: string,
    actor: ActorAdministracionClientes,
    code: CodigoResultadoPruebaConexion,
  ): Promise<ResultadoPruebaConexion> {
    const resultado: ResultadoPruebaConexion = { code, completedAt: this.reloj.ahora() };
    await this.repositorio.registrarPrueba(clientId, profileId, resultado, actor);
    return resultado;
  }
}

/** Normaliza y valida la etiqueta que distingue perfiles en la interfaz ADMIN. */
function normalizarNombrePerfil(valor: string): string {
  const nombre = valor.trim();
  if (nombre.length < 2 || nombre.length > 120) {
    throw new ErrorPerfilesConexion('PROFILE_NAME_INVALID', 400);
  }
  return nombre;
}

/** Copia hostname y puerto de un endpoint interno sin ID ni dirección fijada. */
function endpointVisible(valor: {
  readonly hostname: string;
  readonly port: number;
}): EndpointConexionAdmin {
  return { hostname: valor.hostname, port: valor.port };
}

/** Proyecta el gateway SSH sin IDs internos ni huellas legacy. */
function gatewayVisible(valor: GatewaySshPersistido): GatewaySshConexionAdmin {
  return endpointVisible(valor);
}

/** Traduce la validación sintáctica de destinos a un error HTTP estable y redactado. */
function normalizarDestinoAdmin<T>(normalizar: () => T): T {
  try {
    return normalizar();
  } catch (error: unknown) {
    if (error instanceof ErrorPoliticaDestino) {
      throw new ErrorPerfilesConexion('DESTINATION_INVALID', 422);
    }
    throw error;
  }
}

/** Crea una referencia interna estable ligada al UUID del perfil, no al destino externo. */
function crearIdDestinoPerfil(profileId: string): string {
  return `perfil-${profileId.toLowerCase()}`;
}

/** Crea una referencia interna de gateway ligada al perfil y oculta a las rutas públicas. */
function crearIdGatewayPerfil(profileId: string): string {
  return `gateway-${profileId.toLowerCase()}`;
}

/** Rechaza rutas SSH o pares TLS incoherentes antes de cifrar las credenciales. */
function validarConfiguracionPerfil(
  tipo: 'MYSQL_TCP' | 'MYSQL_SSH',
  gatewayConfigurado: boolean,
  credenciales: SolicitudCrearPerfilConexionAdmin['credenciales'] | undefined,
): void {
  const usaSsh = credenciales?.ssh !== undefined;
  const certificadoTls = credenciales?.tls?.cert !== undefined;
  const llaveTls = credenciales?.tls?.key !== undefined;
  const tlsIncompleto = certificadoTls !== llaveTls;
  const sshInvalido =
    tipo === 'MYSQL_SSH'
      ? !gatewayConfigurado || (credenciales !== undefined && !usaSsh)
      : gatewayConfigurado || (credenciales !== undefined && usaSsh);
  if (sshInvalido || tlsIncompleto) {
    throw new ErrorPerfilesConexion('PROFILE_CONFIGURATION_INVALID', 422);
  }
}

/** Forma el AAD canónico que evita mover el sobre a otro cliente o perfil. */
function crearContextoSobre(clientId: string, profileId: string): ContextoSobreSecreto {
  return { clientId, profileId, purpose: 'MYSQL_CREDENTIALS' };
}

/** Obtiene SQLSTATE sin depender de mensajes o parámetros del driver. */
function obtenerCodigoPostgres(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  return typeof error.code === 'string' ? error.code : undefined;
}

/** Reconoce códigos de custodia estables sin depender de una instancia duplicada del paquete. */
function obtenerCodigoErrorCustodia(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = error.code;
  return typeof code === 'string' &&
    [
      'INVALID_SECRET_CONTEXT',
      'INVALID_SECRET_ENVELOPE',
      'MASTER_KEY_INVALID',
      'MASTER_KEY_UNAVAILABLE',
      'KEY_VERSION_UNAVAILABLE',
      'ENVELOPE_DECRYPTION_FAILED',
      'SECRET_PACKAGE_TOO_LARGE',
    ].includes(code)
    ? code
    : undefined;
}

/** Traduce fallos de custodia y red a errores públicos sin copiar detalles internos. */
function convertirErrorLecturaRf1(error: unknown): ErrorPerfilesConexion {
  if (error instanceof ErrorPerfilesConexion) {
    return error;
  }
  const codigoCustodia = obtenerCodigoErrorCustodia(error);
  if (codigoCustodia !== undefined) {
    const noDisponible =
      codigoCustodia === 'KEY_VERSION_UNAVAILABLE' || codigoCustodia === 'MASTER_KEY_UNAVAILABLE';
    return new ErrorPerfilesConexion(
      noDisponible ? 'SECRET_CUSTODY_UNAVAILABLE' : 'SECRET_PACKAGE_INVALID',
      noDisponible ? 503 : 422,
    );
  }
  const codigo = error instanceof Error ? error.message : '';
  if (codigo === 'CONNECTOR_BUSY') {
    return new ErrorPerfilesConexion('CONNECTOR_BUSY', 503);
  }
  if (codigo === 'RF1_CONNECTION_TIMEOUT') {
    return new ErrorPerfilesConexion('CONNECTION_TIMEOUT', 504);
  }
  if (codigo === 'RF1_SESSION_ABORTED') {
    return new ErrorPerfilesConexion('REQUEST_ABORTED', 400);
  }
  if (codigo === 'PROFILE_INVALID') {
    return new ErrorPerfilesConexion('PROFILE_CONFIGURATION_INVALID', 422);
  }
  if (codigo === 'DESTINATION_NOT_ALLOWED') {
    return new ErrorPerfilesConexion('DESTINATION_NOT_ALLOWED', 422);
  }
  if (codigo === 'INVALID_CREDENTIALS' || codigo === 'SSH_KEY_FORMAT_UNSUPPORTED') {
    return new ErrorPerfilesConexion('SECRET_PACKAGE_INVALID', 422);
  }
  return new ErrorPerfilesConexion('CONNECTION_FAILED', 502);
}
