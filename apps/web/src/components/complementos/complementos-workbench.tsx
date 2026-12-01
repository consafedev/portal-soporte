'use client';

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type JSX } from 'react';
import type {
  AccionComplementos,
  AlcanceComplementos,
  RespuestaVistaPreviaComplementos,
  RespuestaOperacionComplementos,
} from '@portal-soporte/contracts/complementos';
import type { PerfilComplementos } from '../../lib/complementos-api';
import {
  ejecutarComplementos,
  listarClientesComplementos,
  listarPerfilesComplementos,
  previsualizarComplementos,
  type ContextoComplementos,
  type DocumentosPagoManuales,
} from '../../lib/complementos-api';
import './complementos-workbench.css';

interface ClienteOpcion {
  readonly id: string;
  readonly nombre: string;
}

interface TokenOpcion {
  readonly accion: AccionComplementos;
  readonly alcance: AlcanceComplementos;
  readonly token: string;
}

/** Interfaz de análisis y operación controlada de complementos CFDI tipo P.
 * @returns Espacio de trabajo por cliente, archivo y lote con resultados no persistentes.
 * @effects Mantiene XML únicamente en memoria del navegador durante la sesión de trabajo.
 */
export function ComplementosWorkbench(): JSX.Element {
  const selector = useRef<HTMLInputElement>(null);
  const [clientes, setClientes] = useState<readonly ClienteOpcion[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [perfiles, setPerfiles] = useState<readonly PerfilComplementos[]>([]);
  const [perfilesClienteId, setPerfilesClienteId] = useState('');
  const [profileId, setProfileId] = useState('');
  const [archivos, setArchivos] = useState<readonly File[]>([]);
  const [documentosPagoManuales, setDocumentosPagoManuales] = useState<DocumentosPagoManuales>({});
  const [vistaPrevia, setVistaPrevia] = useState<RespuestaVistaPreviaComplementos | null>(null);
  const [operacion, setOperacion] = useState<RespuestaOperacionComplementos | null>(null);
  const [cargando, setCargando] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const perfilesVisibles = perfilesClienteId === clienteId ? perfiles : [];

  /** Carga únicamente clientes cuya lectura autorizó el backend. */
  useEffect(() => {
    let vigente = true;
    void listarClientesComplementos()
      .then((respuesta) => {
        if (!vigente) return;
        const opciones = respuesta
          .filter((cliente) => cliente.estado === 'ACTIVE')
          .map(({ id, nombre }) => ({ id, nombre }));
        setClientes(opciones);
        setClienteId((actual) => actual || opciones[0]?.id || '');
      })
      .catch(() => {
        if (vigente) setError('No fue posible cargar tus clientes autorizados.');
      });
    return () => {
      vigente = false;
    };
  }, []);

  /** Refresca perfiles autorizados y etiqueta la respuesta con su cliente de origen. */
  useEffect(() => {
    let vigente = true;
    if (!clienteId)
      return () => {
        vigente = false;
      };
    void listarPerfilesComplementos(clienteId)
      .then((respuesta) => {
        if (!vigente) return;
        const activos = respuesta.filter((perfil) => perfil.estado === 'ACTIVE');
        setPerfiles(activos);
        setPerfilesClienteId(clienteId);
        setProfileId(activos[0]?.id ?? '');
      })
      .catch(() => {
        if (vigente) setError('No fue posible cargar los perfiles autorizados.');
      });
    return () => {
      vigente = false;
    };
  }, [clienteId]);

  /** Sustituye el conjunto local y descarta resultados ligados a archivos anteriores. */
  function aceptarArchivos(candidatos: readonly File[]): void {
    const validos = candidatos.filter((archivo) => archivo.name.toLowerCase().endsWith('.xml'));
    const bytes = validos.reduce((suma, archivo) => suma + archivo.size, 0);
    if (
      validos.length < 1 ||
      validos.length > 100 ||
      bytes > 25 * 1024 * 1024 ||
      validos.some((archivo) => archivo.size > 5 * 1024 * 1024)
    ) {
      setError(
        'Adjunta de 1 a 100 XML; cada archivo puede medir hasta 5 MiB y el lote hasta 25 MiB.',
      );
      return;
    }
    setArchivos(validos);
    setDocumentosPagoManuales({});
    setVistaPrevia(null);
    setOperacion(null);
    setError(null);
    setMensaje(null);
  }

  /** Abre el selector nativo desde la zona completa de carga. */
  function abrirSelector(): void {
    selector.current?.click();
  }

  /** Recibe archivos elegidos mediante el diálogo del navegador. */
  function manejarSeleccion(evento: ChangeEvent<HTMLInputElement>): void {
    aceptarArchivos(Array.from(evento.currentTarget.files ?? []));
    evento.currentTarget.value = '';
  }

  /** Acepta arrastre de CFDI P sin navegar fuera de la página. */
  function manejarSoltar(evento: DragEvent<HTMLDivElement>): void {
    evento.preventDefault();
    setArrastrando(false);
    aceptarArchivos(Array.from(evento.dataTransfer.files));
  }

  /** Analiza todos los XML seleccionados y muestra resumen y tokens disponibles. */
  async function analizar(): Promise<void> {
    if (
      !clienteId ||
      !perfilesVisibles.some((perfil) => perfil.id === profileId) ||
      archivos.length === 0
    )
      return;
    setCargando(true);
    setError(null);
    setMensaje(null);
    setOperacion(null);
    try {
      const respuesta = await previsualizarComplementos(
        { clientId: clienteId, profileId },
        archivos,
        documentosPagoManuales,
      );
      setVistaPrevia(respuesta);
    } catch {
      setError('No fue posible analizar el lote. Revisa el cliente, el perfil y los XML.');
    } finally {
      setCargando(false);
    }
  }

  /** Ejecuta un token de alcance y acción fijados por el backend tras confirmación expresa. */
  async function confirmar(token: TokenOpcion): Promise<void> {
    if (
      !clienteId ||
      !perfilesVisibles.some((perfil) => perfil.id === profileId) ||
      !window.confirm(textoConfirmacion(token, vistaPrevia?.resultado))
    )
      return;
    setCargando(true);
    setError(null);
    setMensaje(null);
    try {
      const resultado = await ejecutarComplementos(
        { clientId: clienteId, profileId },
        archivos,
        token.accion,
        token.alcance,
        token.token,
        documentosPagoManuales,
      );
      setOperacion(resultado);
      setVistaPrevia({ resultado: resultado.validacion, tokens: resultado.tokens });
      setMensaje(
        'La operación terminó. Revisa el resultado individual y la conciliación actualizada.',
      );
    } catch {
      setError(
        'No fue posible completar la operación. Vuelve a analizar el lote antes de reintentar.',
      );
    } finally {
      setCargando(false);
    }
  }

  const contexto: ContextoComplementos | null =
    clienteId && perfilesVisibles.some((perfil) => perfil.id === profileId)
      ? { clientId: clienteId, profileId }
      : null;
  return (
    <section className="complementos-workbench" aria-labelledby="complementos-titulo">
      <header className="complementos-cabecera">
        <p className="complementos-ceja">Módulo operativo</p>
        <h1 id="complementos-titulo">Complementos</h1>
        <p>
          Concilia facturas relacionadas en CFDI de pago tipo P y revisa el resultado antes de
          operar.
        </p>
      </header>

      {error ? (
        <p className="complementos-aviso complementos-error" role="alert">
          {error}
        </p>
      ) : null}
      {mensaje ? (
        <p className="complementos-aviso complementos-exito" role="status">
          {mensaje}
        </p>
      ) : null}

      <div className="complementos-seleccion">
        <label>
          Cliente
          <select
            value={clienteId}
            onChange={(evento) => setClienteId(evento.currentTarget.value)}
            disabled={cargando || clientes.length === 0}
          >
            {clientes.length === 0 ? <option value="">Sin clientes autorizados</option> : null}
            {clientes.map((cliente) => (
              <option key={cliente.id} value={cliente.id}>
                {cliente.nombre}
              </option>
            ))}
          </select>
        </label>
        <label>
          Perfil MySQL
          <select
            value={profileId}
            onChange={(evento) => setProfileId(evento.currentTarget.value)}
            disabled={cargando || perfilesVisibles.length === 0}
          >
            {perfilesVisibles.length === 0 ? <option value="">Sin perfiles activos</option> : null}
            {perfilesVisibles.map((perfil) => (
              <option key={perfil.id} value={perfil.id}>
                {perfil.nombre} · {perfil.tipo}
              </option>
            ))}
          </select>
        </label>
      </div>

      <input
        ref={selector}
        className="complementos-entrada-oculta"
        type="file"
        accept=".xml,application/xml,text/xml"
        multiple
        onChange={manejarSeleccion}
        aria-label="Seleccionar XML de complementos"
      />
      <div
        className={`complementos-dropzone${arrastrando ? ' esta-arrastrando' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Adjuntar XML de complementos. También puedes arrastrarlos aquí."
        onClick={abrirSelector}
        onKeyDown={(evento) => {
          if (evento.key === 'Enter' || evento.key === ' ') {
            evento.preventDefault();
            abrirSelector();
          }
        }}
        onDragOver={(evento) => {
          evento.preventDefault();
          setArrastrando(true);
        }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={manejarSoltar}
      >
        <strong>
          {archivos.length
            ? `${archivos.length} XML listo${archivos.length === 1 ? '' : 's'}`
            : 'Arrastra tus XML aquí'}
        </strong>
        <span>o haz clic en el recuadro para adjuntarlos</span>
      </div>
      {archivos.length ? (
        <ul className="complementos-archivos">
          {archivos.map((archivo, indice) => (
            <li key={`${archivo.name}-${indice}`}>
              {archivo.name} · {(archivo.size / 1024).toFixed(0)} KiB
            </li>
          ))}
        </ul>
      ) : null}
      <p className="complementos-ayuda">
        Hasta 100 archivos XML, 5 MiB por archivo y 25 MiB en total. Los archivos permanecen solo
        durante esta solicitud.
      </p>
      <button
        className="boton-primario"
        type="button"
        onClick={() => void analizar()}
        disabled={cargando || contexto === null || archivos.length === 0}
      >
        {cargando ? 'Procesando…' : 'Analizar complemento'}
      </button>

      {vistaPrevia ? (
        <ResultadosComplementos
          respuesta={vistaPrevia}
          archivos={archivos}
          cargando={cargando}
          documentosPagoManuales={documentosPagoManuales}
          alCambiarDocumentoPago={(uuid, valor) => {
            setDocumentosPagoManuales((actuales) => ({ ...actuales, [uuid]: valor }));
            setVistaPrevia((actual) => (actual === null ? null : { ...actual, tokens: [] }));
            setOperacion(null);
          }}
          alConfirmar={(token) => void confirmar(token)}
        />
      ) : null}
      {operacion ? (
        <section aria-labelledby="complementos-operacion-titulo">
          <h2 id="complementos-operacion-titulo">Resultado de la operación</h2>
          <ResultadosOperacion resultados={operacion.resultados} />
        </section>
      ) : null}
    </section>
  );
}

/** Pagina resultados individuales para mantener acotada la cantidad de nodos en pantalla. */
function ResultadosOperacion({
  resultados,
}: {
  readonly resultados: RespuestaOperacionComplementos['resultados'];
}): JSX.Element {
  const [pagina, setPagina] = useState(0);
  const tamanoPagina = 100;
  const ultimaPagina = Math.max(0, Math.ceil(resultados.length / tamanoPagina) - 1);
  return (
    <>
      <p>
        Mostrando {Math.min(resultados.length, pagina * tamanoPagina + 1)}–
        {Math.min(resultados.length, (pagina + 1) * tamanoPagina)} de {resultados.length} resultados
      </p>
      <ul className="complementos-resultados-operacion">
        {resultados.slice(pagina * tamanoPagina, (pagina + 1) * tamanoPagina).map((item) => (
          <li key={item.uuid}>
            <strong>{item.uuid}</strong>
            <span>{etiquetaResultado(item.resultado)}</span>
          </li>
        ))}
      </ul>
      {resultados.length > tamanoPagina ? (
        <nav aria-label="Páginas de resultados de operación">
          <button type="button" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>
            Anterior
          </button>
          <span>
            Página {pagina + 1} de {ultimaPagina + 1}
          </span>
          <button
            type="button"
            disabled={pagina >= ultimaPagina}
            onClick={() => setPagina((actual) => Math.min(ultimaPagina, actual + 1))}
          >
            Siguiente
          </button>
        </nav>
      ) : null}
    </>
  );
}

/** Presenta conciliación por archivo y alcance, junto con las acciones habilitadas. */
function ResultadosComplementos({
  respuesta,
  archivos,
  cargando,
  documentosPagoManuales,
  alCambiarDocumentoPago,
  alConfirmar,
}: {
  readonly respuesta: RespuestaVistaPreviaComplementos;
  readonly archivos: readonly File[];
  readonly cargando: boolean;
  readonly documentosPagoManuales: DocumentosPagoManuales;
  /** Invalida los tokens mostrados al cambiar un valor que debe confirmarse de nuevo. */
  readonly alCambiarDocumentoPago: (uuid: string, valor: string) => void;
  readonly alConfirmar: (token: TokenOpcion) => void;
}): JSX.Element {
  const [paginas, setPaginas] = useState<Record<number, number>>({});
  const tamanoPagina = 100;
  return (
    <section
      className="complementos-resultados"
      aria-labelledby="complementos-resultados-titulo"
      aria-live="polite"
    >
      <h2 id="complementos-resultados-titulo">Resultados</h2>
      <dl className="complementos-resumen">
        <div>
          <dt>Relacionadas</dt>
          <dd>{respuesta.resultado.resumen.relacionadas}</dd>
        </div>
        <div>
          <dt>En BD</dt>
          <dd>{respuesta.resultado.resumen.encontradas}</dd>
        </div>
        <div>
          <dt>Faltantes</dt>
          <dd>{respuesta.resultado.resumen.faltantes}</dd>
        </div>
        <div>
          <dt>CONTABILIZADO</dt>
          <dd>{respuesta.resultado.resumen.contabilizadas}</dd>
        </div>
        <div>
          <dt>CON COMPLEMENTO</dt>
          <dd>{respuesta.resultado.resumen.conComplemento}</dd>
        </div>
        <div>
          <dt>PARCIAL CON COMPLEMENTO</dt>
          <dd>{respuesta.resultado.resumen.parcialesConComplemento}</dd>
        </div>
        <div>
          <dt>PAGADA</dt>
          <dd>{respuesta.resultado.resumen.pagadas}</dd>
        </div>
      </dl>
      <div className="complementos-acciones-lote">
        {respuesta.tokens
          .filter((token) => token.alcance.tipo === 'LOTE')
          .map((token) => (
            <button
              key={`${token.accion}-LOTE`}
              type="button"
              disabled={cargando}
              onClick={() => alConfirmar(token)}
            >
              {etiquetaAccion(token.accion)} · todo el lote
            </button>
          ))}
      </div>
      {respuesta.resultado.archivos.map((archivo, indice) => {
        const tokens = respuesta.tokens.filter(
          (token) => token.alcance.tipo === 'COMPLEMENTO' && token.alcance.indice === indice,
        );
        return (
          <article
            className="complementos-tarjeta"
            key={`${archivo.uuidComplemento ?? 'invalido'}-${indice}`}
          >
            <h3>{archivos[indice]?.name ?? `Complemento ${indice + 1}`}</h3>
            <p>UUID del complemento: {archivo.uuidComplemento ?? 'No válido'}</p>
            {archivo.estadoComplemento !== null ? (
              <p>
                Estado del complemento:{' '}
                {archivo.estadoComplemento === 'CARGADO' ? 'Complemento ya cargado' : 'No cargado'}
              </p>
            ) : null}
            {archivo.fechaCargaComplemento !== null ? (
              <p>Fecha de carga: {archivo.fechaCargaComplemento}</p>
            ) : null}
            {archivo.codigoError ? (
              <p className="complementos-error">
                No se pudo analizar este XML ({archivo.codigoError}).
              </p>
            ) : null}
            <p>
              {archivo.relacionadas} relacionadas · {archivo.encontradas} en BD ·{' '}
              {archivo.faltantes} faltantes
            </p>
            <p>
              Mostrando{' '}
              {Math.min(archivo.facturas.length, (paginas[indice] ?? 0) * tamanoPagina + 1)}–
              {Math.min(archivo.facturas.length, ((paginas[indice] ?? 0) + 1) * tamanoPagina)} de{' '}
              {archivo.facturas.length} facturas
            </p>
            <ul className="complementos-facturas">
              {archivo.facturas
                .slice(
                  (paginas[indice] ?? 0) * tamanoPagina,
                  ((paginas[indice] ?? 0) + 1) * tamanoPagina,
                )
                .map((factura) => (
                  <li key={factura.uuid}>
                    <div>
                      <strong>{factura.uuid}</strong>
                      <span>{etiquetaEstado(factura.estado)}</span>
                    </div>
                    {factura.restauracion?.requiereDocumentoPago ? (
                      <label
                        className="complementos-documento-manual"
                        htmlFor={`documento-pago-${indice}-${factura.uuid}`}
                      >
                        Documento de Pago
                        <input
                          id={`documento-pago-${indice}-${factura.uuid}`}
                          value={documentosPagoManuales[factura.uuid] ?? ''}
                          maxLength={10}
                          autoComplete="off"
                          aria-describedby={`documento-pago-ayuda-${indice}-${factura.uuid}`}
                          onChange={(evento) =>
                            alCambiarDocumentoPago(factura.uuid, evento.currentTarget.value)
                          }
                        />
                        <span id={`documento-pago-ayuda-${indice}-${factura.uuid}`}>
                          No aparece en el XML ni en una factura hermana. Captúralo en un máximo de
                          10 caracteres y vuelve a analizar.
                        </span>
                      </label>
                    ) : null}
                    {factura.restauracion !== null ? (
                      <p>
                        {factura.restauracion.documentoPago
                          ? `Documento de pago: ${factura.restauracion.documentoPago}`
                          : 'Falta el documento de pago'}
                        {' · '}
                        {factura.restauracion.relacionesPorEliminar} referencias relacionadas
                      </p>
                    ) : null}
                    {factura.propuestaAlta ? (
                      <dl className="complementos-mapeo">
                        <div>
                          <dt>Fecha</dt>
                          <dd>{factura.propuestaAlta.fecha}</dd>
                        </div>
                        <div>
                          <dt>Serie / folio</dt>
                          <dd>
                            {factura.propuestaAlta.serie}
                            {factura.propuestaAlta.folio}
                          </dd>
                        </div>
                        <div>
                          <dt>Moneda</dt>
                          <dd>{factura.propuestaAlta.moneda || '—'}</dd>
                        </div>
                        <div>
                          <dt>Total</dt>
                          <dd>{factura.propuestaAlta.totalFAC}</dd>
                        </div>
                        <div>
                          <dt>Subtotal neto derivado</dt>
                          <dd>{factura.propuestaAlta.subtotalFAC}</dd>
                        </div>
                        <div>
                          <dt>IVA</dt>
                          <dd>{factura.propuestaAlta.importeIvaFAC}</dd>
                        </div>
                        <div>
                          <dt>Método de pago</dt>
                          <dd>
                            {factura.propuestaAlta.metododepago} ·{' '}
                            {etiquetaProcedencia(
                              factura.propuestaAlta.procedencia.find(
                                (campo) => campo.campo === 'metododepago',
                              )?.origen,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>Forma de pago</dt>
                          <dd>
                            {factura.propuestaAlta.formadepago} ·{' '}
                            {etiquetaProcedencia(
                              factura.propuestaAlta.procedencia.find(
                                (campo) => campo.campo === 'formadepago',
                              )?.origen,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>Sociedad</dt>
                          <dd>{factura.propuestaAlta.sociedad || '—'}</dd>
                        </div>
                        <div>
                          <dt>Creado por</dt>
                          <dd>{factura.propuestaAlta.creadoPor || '—'}</dd>
                        </div>
                        <div>
                          <dt>Documento de pago</dt>
                          <dd>{factura.propuestaAlta.nodocumentopago || '—'}</dd>
                        </div>
                        <div>
                          <dt>No recuperados como 0</dt>
                          <dd>
                            {factura.propuestaAlta.procedencia
                              .filter((campo) => campo.origen === 'NO_DISPONIBLE_CERO')
                              .map((campo) => campo.campo)
                              .join(', ') || 'Ninguno'}
                          </dd>
                        </div>
                      </dl>
                    ) : null}
                  </li>
                ))}
            </ul>
            {archivo.facturas.length > tamanoPagina ? (
              <nav aria-label={`Páginas de facturas del complemento ${indice + 1}`}>
                <button
                  type="button"
                  disabled={(paginas[indice] ?? 0) === 0}
                  onClick={() =>
                    setPaginas((actuales) => ({
                      ...actuales,
                      [indice]: Math.max(0, (actuales[indice] ?? 0) - 1),
                    }))
                  }
                >
                  Anterior
                </button>
                <span>
                  Página {(paginas[indice] ?? 0) + 1} de{' '}
                  {Math.ceil(archivo.facturas.length / tamanoPagina)}
                </span>
                <button
                  type="button"
                  disabled={
                    (paginas[indice] ?? 0) >= Math.ceil(archivo.facturas.length / tamanoPagina) - 1
                  }
                  onClick={() =>
                    setPaginas((actuales) => ({
                      ...actuales,
                      [indice]: (actuales[indice] ?? 0) + 1,
                    }))
                  }
                >
                  Siguiente
                </button>
              </nav>
            ) : null}
            <div className="complementos-acciones-archivo">
              {tokens.map((token) => (
                <button
                  key={token.accion}
                  type="button"
                  disabled={cargando}
                  onClick={() => alConfirmar(token)}
                >
                  {etiquetaAccion(token.accion)}
                </button>
              ))}
            </div>
          </article>
        );
      })}
    </section>
  );
}

/** Construye una confirmación legible antes de insertar o cambiar estatus. */
function textoConfirmacion(
  token: TokenOpcion,
  resultado?: RespuestaVistaPreviaComplementos['resultado'],
): string {
  const alcance =
    token.alcance.tipo === 'LOTE'
      ? 'todos los complementos del lote'
      : `el complemento ${token.alcance.indice + 1}`;
  if (token.accion === 'INSERTAR_FALTANTES')
    return `Se insertarán como PAGADA las facturas faltantes de ${alcance}. ¿Confirmas la operación?`;
  if (token.accion === 'MARCAR_PAGADAS')
    return `Las facturas CONTABILIZADO de ${alcance} cambiarán a PAGADA. ¿Confirmas la operación?`;
  const facturas =
    resultado?.archivos
      .filter((archivo) => token.alcance.tipo === 'LOTE' || archivo.indice === token.alcance.indice)
      .flatMap((archivo) => archivo.facturas)
      .filter((factura) => factura.restauracion !== null) ?? [];
  const referencias = facturas.reduce(
    (total, factura) => total + (factura.restauracion?.relacionesPorEliminar ?? 0),
    0,
  );
  return `${facturas.length} facturas con CON COMPLEMENTO o PARCIAL CON COMPLEMENTO volverán a PAGADA y se eliminarán hasta ${referencias} referencias anteriores en ${alcance}. ¿Confirmas la operación?`;
}

/** Traduce una acción fija a una etiqueta visible en español. */
function etiquetaAccion(accion: AccionComplementos): string {
  if (accion === 'INSERTAR_FALTANTES') return 'Insertar faltantes';
  if (accion === 'MARCAR_PAGADAS') return 'Marcar PAGADA';
  return 'Eliminar complemento previo';
}

/** Traduce los estados de conciliación a etiquetas explícitas. */
function etiquetaEstado(estado: string): string {
  if (estado === 'FALTANTE') return 'Faltante en BD';
  if (estado === 'CON_COMPLEMENTO') return 'CON COMPLEMENTO';
  if (estado === 'PARCIAL_CON_COMPLEMENTO') return 'PARCIAL CON COMPLEMENTO';
  return estado;
}

/** Traduce la procedencia de un campo del mapeo a una etiqueta breve. */
function etiquetaProcedencia(origen: string | undefined): string {
  const etiquetas: Readonly<Record<string, string>> = {
    EXTRAIDO: 'del XML',
    RECUPERADO: 'de factura relacionada',
    VALOR_PREDETERMINADO: 'valor predeterminado',
  };
  return origen === undefined ? 'origen no informado' : (etiquetas[origen] ?? 'calculado');
}

/** Describe cada resultado transaccional sin exponer detalles del driver. */
function etiquetaResultado(resultado: string): string {
  const etiquetas: Readonly<Record<string, string>> = {
    INSERTADA_VERIFICADA: 'Insertada y verificada',
    ESTADO_ACTUALIZADO_VERIFICADO: 'Actualizada y verificada',
    SIN_CAMBIO: 'Ya estaba PAGADA',
    YA_EXISTE: 'Ya existe; no se modificó',
    RECHAZADA: 'No elegible; sin cambios',
    ERROR_REVERTIDO: 'Error revertido',
    INDETERMINADO: 'Resultado indeterminado; requiere revisión',
  };
  return etiquetas[resultado] ?? 'Resultado no reconocido';
}
