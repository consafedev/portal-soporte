import type { SesionInsercionRf1 } from './rf1-insertion-ports.js';
export type { SesionInsercionRf1 } from './rf1-insertion-ports.js';

/** Factura encontrada en destino para conciliación de CFDI de pago. */
export interface EstadoFacturaComplemento {
  /** UUID consultado. */
  readonly uuid: string;
  /** Estado persistido, o vacío si el destino lo dejó nulo. */
  readonly estatus: string;
  /** Documento de pago disponible para reutilizar desde una factura hermana. */
  readonly nodocumentopago?: string | null;
  /** Método de pago disponible para reutilizar desde una factura hermana. */
  readonly metododepago?: string | null;
  /** Forma de pago disponible para reutilizar desde una factura hermana. */
  readonly formadepago?: string | null;
}

/** Registro mínimo de un CFDI P ya guardado en la tabla `complemento`. */
export interface RegistroComplementoCargado {
  /** UUID fiscal del complemento almacenado. */
  readonly uuid: string;
  /** Fecha de carga conservada por MySQL en su representación legible. */
  readonly fechaCarga: string;
}

/** Sociedad encontrada por RFC en el catálogo local del cliente. */
export interface SociedadComplemento {
  /** RFC de receptor almacenado en sap_sociedad. */
  readonly rfc: string;
  /** Código de sociedad que se insertará en factura. */
  readonly sociedad: string;
  /** Código del ambiente SAP asociado al registro. */
  readonly ambienteSap: string;
}

/** Proveedor encontrado por RFC en el catálogo local del cliente. */
export interface ProveedorComplemento {
  /** RFC de emisor almacenado en sap_proveedor. */
  readonly rfc: string;
  /** Código de sociedad de la fila del proveedor. */
  readonly sociedad: string;
  /** Código del ambiente SAP de la fila del proveedor. */
  readonly ambienteSap: string;
  /** Identificador externo que se insertará en creadoPor. */
  readonly idProveedor: string;
}

/** Fila fija aceptada para INSERT en la tabla `factura` por Complementos. */
export interface FilaFacturaComplementos {
  /** UUID de factura. */ readonly uuid: string;
  /** Documento contable. */ readonly nodocumentocontable: string;
  /** Ejercicio. */ readonly ejercicio: string;
  /** RFC receptor. */ readonly rfcReceptor: string;
  /** RFC emisor. */ readonly rfcEmisor: string;
  /** Folio. */ readonly folio: string;
  /** Serie. */ readonly serie: string;
  /** Fecha. */ readonly fecha: string;
  /** Moneda. */ readonly monedaFAC: string;
  /** Total. */ readonly totalFAC: string;
  /** Subtotal neto derivado. */ readonly subtotalFAC: string;
  /** IVA trasladado. */ readonly importeIvaFAC: string;
  /** Marca de origen en ruta XML. */ readonly rutaXml: string;
  /** Ruta PDF. */ readonly rutaPdf: string;
  /** Estado. */ readonly estatus: 'PAGADA';
  /** Versión. */ readonly version: string;
  /** Fecha de carga. */ readonly fechaCarga: string;
  /** Entrada de mercancía. */ readonly nea: string;
  /** Tipo de comprobante. */ readonly tipoComprobante: 'I';
  /** Método de pago. */ readonly metododepago: string;
  /** Forma de pago. */ readonly formadepago: string;
  /** Cuenta de pago. */ readonly numctapago: string;
  /** Referencia serie/folio. */ readonly referencia: string;
  /** Operación de pago. */ readonly nodocumentopago: string;
  /** Orden de compra. */ readonly noa: string;
  /** Creador externo. */ readonly creadoPor: string;
  /** Documento logístico. */ readonly nodocumentologistico: string;
  /** Sociedad externa no consultada. */ readonly sociedad: string;
  /** Retención ISR. */ readonly retencionIsr: string;
  /** Retención IVA. */ readonly retencionIva: string;
  /** Retención IEPS. */ readonly retencionIeps: string;
  /** Identificador de origen del módulo. */ readonly moduloOrigen: 'REF';
  /** Detracción. */ readonly detraccion_pe: string;
}

/** Resultado individual de una operación transaccional para una factura. */
export type ResultadoOperacionComplemento =
  | 'INSERTADA_VERIFICADA'
  | 'ESTADO_ACTUALIZADO_VERIFICADO'
  | 'SIN_CAMBIO'
  | 'YA_EXISTE'
  | 'ERROR_REVERTIDO'
  | 'INDETERMINADO';

/** Resultado reconciliado de una factura dentro de una transacción por lote. */
export interface ResultadoFacturaLoteComplemento {
  /** UUID de factura cuya operación quedó verificada o con resultado clasificado. */
  readonly uuid: string;
  /** Resultado estable individual sin detalle de driver. */
  readonly resultado: ResultadoOperacionComplemento;
}

/** Factura objetivo y documento solo para completar si el campo actual está vacío. */
export interface FacturaRestauracionComplemento {
  /** UUID CFDI validado por el parser del módulo. */
  readonly uuid: string;
  /** Documento de pago XML/hermana/manual; null conserva el valor actual. */
  readonly nodocumentopago: string | null;
}

/** Sesión MySQL limitada a conciliación y dos operaciones fijas de Complementos. */
export interface SesionOperacionesComplementos {
  /** Consulta estado y documento de pago para un lote acotado de UUID. */
  buscarEstados(uuids: readonly string[]): Promise<readonly EstadoFacturaComplemento[]>;
  /** Cuenta referencias de pago asociadas a UUID de factura en `doc_relacionado`. */
  contarRelacionesDocumentoPago(
    uuids: readonly string[],
  ): Promise<readonly { readonly uuid: string; readonly cantidad: number }[]>;
  /** Busca UUID y fecha de carga de CFDI P mediante una consulta de solo lectura. */
  buscarComplementosCargados(
    uuids: readonly string[],
  ): Promise<readonly RegistroComplementoCargado[]>;
  /** Busca sociedades por RFC con consulta parametrizada y resultado acotado. */
  buscarSociedadesPorRfc(rfcs: readonly string[]): Promise<readonly SociedadComplemento[]>;
  /** Busca proveedores por RFC con consulta parametrizada y resultado acotado. */
  buscarProveedoresPorRfc(rfcs: readonly string[]): Promise<readonly ProveedorComplemento[]>;
  /** Inserta como máximo 250 filas por transacción y devuelve un estado por UUID. */
  insertarFacturas(
    filas: readonly FilaFacturaComplementos[],
  ): Promise<readonly ResultadoFacturaLoteComplemento[]>;
  /** Cambia y verifica hasta 1,000 filas CONTABILIZADO a PAGADA por transacción. */
  marcarPagadas(uuids: readonly string[]): Promise<readonly ResultadoFacturaLoteComplemento[]>;
  /** Restaura estatus, completa el documento vacío y elimina referencias en bloques de hasta 250. */
  restaurarComplementosPrevios(
    facturas: readonly FacturaRestauracionComplemento[],
  ): Promise<readonly ResultadoFacturaLoteComplemento[]>;
  /** Inserta una fila fija en una transacción independiente y verifica su estado. */
  insertarFactura(fila: FilaFacturaComplementos): Promise<ResultadoOperacionComplemento>;
  /** Cambia solo CONTABILIZADO a PAGADA y verifica el resultado. */
  marcarPagada(uuid: string): Promise<ResultadoOperacionComplemento>;
  /** Cierra socket y túnel sin conservar credenciales. */
  cerrar(): Promise<void>;
}

/** Versión recuperable de una clave maestra entregada al servicio de custodia. */
export interface VersionClaveMaestra {
  /** Identificador público de rotación; no contiene material secreto. */
  readonly id: string;
  /** Copia mutable de exactamente 32 bytes que el consumidor debe borrar al terminar. */
  readonly material: Uint8Array;
}

/** Contexto no secreto autenticado dentro de cada paquete cifrado de credenciales. */
export interface ContextoSobreSecreto {
  /** UUID del cliente propietario del perfil. */
  readonly clientId: string;
  /** UUID del perfil al que pertenece el paquete cifrado. */
  readonly profileId: string;
  /** Categoría estable del material protegido. */
  readonly purpose: 'MYSQL_CREDENTIALS' | 'SSH_CREDENTIALS' | 'TLS_CREDENTIALS';
}

/** Forma versionada persistible del envelope; no contiene material en claro. */
export interface SobreSecretoCifrado {
  /** Versión estructural para evolución compatible del envelope. */
  readonly version: 1;
  /** Algoritmo autenticado del paquete y su llave de datos. */
  readonly algoritmo: 'AES-256-GCM';
  /** Identificador no secreto de la llave maestra que envuelve la DEK. */
  readonly idClave: string;
  /** Nonce de 96 bits del envoltorio de la llave de datos. */
  readonly nonceClave: string;
  /** Llave de datos cifrada bajo la KEK versionada. */
  readonly claveDatosEnvuelta: string;
  /** Etiqueta GCM de 128 bits del envoltorio. */
  readonly tagClave: string;
  /** Nonce de 96 bits del cifrado del paquete. */
  readonly nonceDato: string;
  /** Credenciales cifradas y codificadas en base64. */
  readonly datoCifrado: string;
  /** Etiqueta GCM de 128 bits del paquete. */
  readonly tagDato: string;
}

/** Tipo de perfil MySQL y ruta de red persistidos en el catálogo del Portal. */
export type TipoPerfilConexionMySql = 'MYSQL_TCP' | 'MYSQL_SSH';

/** Endpoint configurado por ADMIN dentro del perfil, antes de resolver DNS. */
export interface EndpointMySqlPerfil {
  /** Hostname DNS o literal IP validado y persistido en el Portal. */
  readonly hostname: string;
  /** Puerto MySQL validado y persistido en el Portal. */
  readonly port: number;
}

/** Gateway SSH configurado por ADMIN; la identidad no se verifica en modo de escritorio. */
export interface GatewaySshPerfil extends EndpointMySqlPerfil {
  /** Huella legacy opcional, ignorada en perfiles SSH bajo AP-023. */
  readonly fingerprint?: string | null;
}

/** Datos no secretos de un perfil autorizable por el broker de conexiones. */
export interface PerfilConexionPrueba {
  /** UUID estable del perfil guardado por el Portal. */
  readonly id: string;
  /** UUID del cliente propietario del perfil. */
  readonly clientId: string;
  /** Ruta de conexión persistida en el perfil. */
  readonly tipo: TipoPerfilConexionMySql;
  /** Identificador de allowlist conservado solo para perfiles legacy. */
  readonly destinoMySqlId?: string;
  /** Identificador de gateway conservado solo para perfiles legacy. */
  readonly gatewaySshId?: string;
  /** Endpoint por perfil; su IP se resuelve y valida en cada operación. */
  readonly destinoMySql?: EndpointMySqlPerfil;
  /** Gateway persistido; obligatorio junto con destinoMySql para MYSQL_SSH. */
  readonly gatewaySsh?: GatewaySshPerfil;
  /** Nombre de la base seleccionada por ADMIN, validado y limitado. */
  readonly baseDatos: string;
}

/** Host MySQL fijado por la lista confiable, no suministrado por el usuario de API. */
export interface DestinoMySqlAutorizado {
  /** Identificador estable de configuración. */
  readonly id: string;
  /** Hostname conservado para validación de identidad TLS. */
  readonly hostname: string;
  /** Dirección IP fijada para evitar resolución arbitraria al conectar. */
  readonly address: string;
  /** Puerto MySQL autorizado. */
  readonly port: number;
}

/** Gateway SSH fijado por DNS/red; AP-023 acepta automáticamente su host key. */
export interface DestinoGatewaySsh {
  /** Identificador estable de configuración. */
  readonly id: string;
  /** Hostname esperado del gateway. */
  readonly hostname: string;
  /** Dirección IP fijada para evitar redirección DNS al conectar. */
  readonly address: string;
  /** Puerto SSH autorizado. */
  readonly port: number;
}

/** Categoría estable de resultado de una prueba no mutante de conectividad. */
export type CodigoResultadoPruebaConexion =
  | 'CONNECTED'
  | 'CONNECTOR_BUSY'
  | 'PROFILE_INVALID'
  | 'DESTINATION_NOT_ALLOWED'
  | 'INVALID_CREDENTIALS'
  | 'SSH_KEY_FORMAT_UNSUPPORTED'
  | 'SSH_KEY_INVALID'
  | 'SSH_KEY_CONVERTER_UNAVAILABLE'
  | 'SSH_HOST_KEY_REJECTED'
  | 'SSH_CONNECTION_FAILED'
  | 'MYSQL_TLS_FAILED'
  | 'MYSQL_AUTHENTICATION_FAILED'
  | 'MYSQL_CONNECTION_FAILED'
  | 'SECRET_CUSTODY_DISABLED'
  | 'SECRET_CUSTODY_UNAVAILABLE'
  | 'SECRET_PACKAGE_INVALID'
  | 'CONNECTION_TIMEOUT';

/** Resultado sin hosts, usuarios, mensajes del driver ni valores secretos. */
export interface ResultadoPruebaConexion {
  /** Código estable que permite mostrar un estado comprensible sin filtrar datos. */
  readonly code: CodigoResultadoPruebaConexion;
  /** Fecha UTC de resultado fijada por la capa de aplicación. */
  readonly completedAt: Date;
}

/** Sociedad y ambiente SAP de un resultado de lectura limitado de RF-1. */
export interface SociedadLecturaRf1 {
  /** Código de sociedad obtenido desde el catálogo aprobado. */
  readonly sociedad: string;
  /** Ambiente SAP vinculado a la sociedad, no al perfil de conexión. */
  readonly ambienteSap: string;
}

/** Sesión MySQL de vida corta con operaciones semánticas fijas de solo lectura. */
export interface SesionLecturaRf1 {
  /**
   * Busca hasta cien sociedades por RFC receptor y falla ante resultados excesivos.
   * @param rfcReceptor RFC receptor que debe validarse y normalizarse.
   * @returns Sociedades acotadas.
   */
  buscarSociedadesPorRfc(rfcReceptor: string): Promise<readonly SociedadLecturaRf1[]>;
  /**
   * Busca como máximo dos proveedores por RFC, sociedad y ambiente SAP.
   * @param rfcEmisor RFC emisor.
   * @param sociedad Código SAP.
   * @param ambienteSap Ambiente SAP.
   * @returns Cero, uno o dos resultados para detectar ambigüedad.
   */
  buscarProveedoresPorContexto(
    rfcEmisor: string,
    sociedad: string,
    ambienteSap: string,
  ): Promise<readonly { readonly idProveedor: string }[]>;
  /**
   * Comprueba si ya existe un UUID en factura sin devolver el registro.
   * @param uuid UUID fiscal que debe validarse.
   * @returns Si existe al menos una coincidencia.
   */
  existeUuid(uuid: string): Promise<boolean>;
  /**
   * Cierra la conexión y libera el límite de concurrencia del broker.
   * @returns Promesa de cierre seguro, idempotente.
   */
  cerrar(): Promise<void>;
}

/** Broker server-side que prueba un perfil autorizado sin exponer secretos al navegador. */
export interface ClientConnectionBroker {
  /**
   * Ejecuta exclusivamente la prueba de solo lectura `SELECT 1` y borra el paquete recibido.
   * @param perfil Perfil persistido con endpoint propio o referencia legacy autorizada.
   * @param secretos Buffer mutable de credenciales que se borra.
   * @returns Resultado sanitizado de conectividad.
   */
  probar(perfil: PerfilConexionPrueba, secretos: Uint8Array): Promise<ResultadoPruebaConexion>;
  /**
   * Abre una sesión RF-1 con lecturas tipadas, cancelación y sin exponer SQL arbitrario.
   * @param perfil Perfil persistido con endpoint propio o referencia legacy autorizada.
   * @param secretos Buffer mutable de credenciales que se borra.
   * @param senal Cancelación de la solicitud autorizada.
   * @returns Sesión limitada que el llamador debe cerrar en `finally`.
   */
  abrirLecturaRf1(
    perfil: PerfilConexionPrueba,
    secretos: Uint8Array,
    senal: AbortSignal,
  ): Promise<SesionLecturaRf1>;
  /**
   * Abre una sesión MySQL transaccional RF-1 acotada al inserto aprobado.
   * @param perfil Perfil activo que ya fue autorizado por el servicio de aplicación.
   * @param secretos Buffer mutable de credenciales cifradas descifradas; el broker lo borra.
   * @param senal Cancelación de la solicitud autenticada.
   * @returns Sesión limitada que el llamador debe cerrar en `finally`.
   */
  abrirInsercionRf1(
    perfil: PerfilConexionPrueba,
    secretos: Uint8Array,
    senal: AbortSignal,
  ): Promise<SesionInsercionRf1>;
  /**
   * Abre una sesión para lecturas y mutaciones fijas del módulo Complementos.
   * @param perfil Perfil persistido y autorizado del cliente activo.
   * @param secretos Buffer mutable que se borra al resolver la conexión.
   * @param senal Señal de cancelación de la solicitud autenticada.
   * @returns Sesión tipada sin posibilidad de SQL arbitrario.
   */
  abrirOperacionesComplementos?(
    perfil: PerfilConexionPrueba,
    secretos: Uint8Array,
    senal: AbortSignal,
  ): Promise<SesionOperacionesComplementos>;
}

/** Provee copias de las llaves maestras activas e históricas sin persistirlas en PostgreSQL. */
export interface ProveedorClavesMaestras {
  /** Devuelve una copia de la llave activa para nuevos cifrados y reenvolturas. */
  obtenerActiva(): Promise<VersionClaveMaestra>;
  /** Recupera una copia de una versión histórica o rechaza con un error seguro. */
  obtener(id: string): Promise<VersionClaveMaestra>;
}
