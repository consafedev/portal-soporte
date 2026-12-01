'use client';

import { useState, useSyncExternalStore, type JSX } from 'react';
import { useTemaPortal } from './theme-provider';

/**
 * Alterna el tema claro y oscuro con iconos, estado accesible y persistencia existente.
 *
 * @returns Control global de tema con estado anunciable para tecnologías de asistencia.
 * @throws Error si no está montado dentro de `ProveedorTemaPortal`.
 * @effects Persiste el tema mediante el contexto y comunica fallos en una región accesible.
 */
export function BotonAlternarTema(): JSX.Element {
  const { theme, loading, guardarTema } = useTemaPortal();
  const temaSistema = useSyncExternalStore(
    suscribirCambioTemaSistema,
    obtenerTemaSistema,
    obtenerTemaSistemaServidor,
  );
  const temaActual = theme === 'system' ? temaSistema : theme;
  const temaDestino = temaActual === 'dark' ? 'light' : 'dark';
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  /**
   * Persiste el destino y anuncia un error accesible si la actualización no se confirma.
   *
   * @returns Promesa resuelta luego de guardar o manejar el error de la preferencia.
   * @effects Alterna estado de espera y puede actualizar el contexto de tema.
   */
  async function alternarTema(): Promise<void> {
    if (loading || guardando) return;

    setGuardando(true);
    setError('');
    try {
      await guardarTema(temaDestino);
    } catch {
      setError('No se guardó el tema. Tu preferencia anterior sigue activa.');
    } finally {
      setGuardando(false);
    }
  }

  /**
   * Atiende el clic sin dejar una promesa rechazada sin manejar.
   *
   * @returns Nada; delega el cambio al manejador asíncrono con errores controlados.
   */
  function manejarClic(): void {
    void alternarTema();
  }

  const nombreTemaDestino = temaDestino === 'dark' ? 'oscuro' : 'claro';

  return (
    <div className="control-tema-global">
      <button
        className="boton-cambiar-tema"
        type="button"
        role="switch"
        aria-checked={temaActual === 'dark'}
        data-theme={temaActual}
        aria-label="Tema oscuro"
        aria-busy={guardando}
        title={`Cambiar a tema ${nombreTemaDestino}`}
        disabled={loading || guardando}
        onClick={manejarClic}
      />
      <span className="texto-solo-lector" aria-live="polite" aria-atomic="true">
        {error}
      </span>
    </div>
  );
}

/**
 * Suscribe el botón a cambios del esquema de color del dispositivo.
 *
 * @param actualizar - Función React que vuelve a leer el esquema del sistema.
 * @returns Función para retirar el listener al desmontar el componente.
 */
function suscribirCambioTemaSistema(actualizar: () => void): () => void {
  const consulta = window.matchMedia('(prefers-color-scheme: dark)');
  consulta.addEventListener('change', actualizar);
  return (): void => consulta.removeEventListener('change', actualizar);
}

/**
 * Devuelve el tema preferido del dispositivo.
 *
 * @returns `dark` o `light` según la media query del navegador.
 */
function obtenerTemaSistema(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Mantiene un valor determinista durante SSR e hidratación inicial.
 *
 * @returns Tema claro como fallback hasta consultar la preferencia del dispositivo.
 */
function obtenerTemaSistemaServidor(): 'light' {
  return 'light';
}
