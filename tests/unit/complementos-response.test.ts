import { describe, expect, it } from 'vitest';
import {
  ErrorRespuestaVistaPrevia,
  serializarRespuestaVistaPrevia,
} from '../../apps/api/src/routes/complementos-response.js';

describe('serializarRespuestaVistaPrevia', () => {
  it('serializa un resultado grande que cumple el contrato de Complementos', () => {
    const facturas = Array.from({ length: 4_551 }, (_, indice) => ({
      uuid: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, '0')}`,
      estado: 'PAGADA' as const,
      restauracion: null,
      propuestaAlta: null,
    }));
    const resultado = {
      resultado: {
        archivos: [
          {
            indice: 0,
            uuidComplemento: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            estadoComplemento: 'NO_CARGADO' as const,
            fechaCargaComplemento: null,
            codigoError: null,
            relacionadas: facturas.length,
            encontradas: facturas.length,
            faltantes: 0,
            pagadas: facturas.length,
            contabilizadas: 0,
            conComplemento: 0,
            parcialesConComplemento: 0,
            otrosEstados: 0,
            facturas,
          },
        ],
        resumen: {
          relacionadas: facturas.length,
          encontradas: facturas.length,
          faltantes: 0,
          pagadas: facturas.length,
          contabilizadas: 0,
          conComplemento: 0,
          parcialesConComplemento: 0,
          otrosEstados: 0,
        },
      },
      tokens: [],
    };

    const serializado = serializarRespuestaVistaPrevia(resultado);

    expect(JSON.parse(serializado)).toEqual(resultado);
    expect(serializado.length).toBeGreaterThan(400_000);
  });

  it('rechaza respuestas que incumplen el contrato antes de serializarlas', () => {
    let error: unknown;
    try {
      serializarRespuestaVistaPrevia({ resultado: {}, tokens: [] } as never);
    } catch (recibido: unknown) {
      error = recibido;
    }

    expect(error).toBeInstanceOf(ErrorRespuestaVistaPrevia);
    expect((error as ErrorRespuestaVistaPrevia).campo).toMatch(/^[a-zA-Z_*]+(?:\.[a-zA-Z_*]+)*$/u);
    expect((error as ErrorRespuestaVistaPrevia).message).toBe(
      'INVALID_COMPLEMENTOS_PREVIEW_RESPONSE',
    );
  });

  it('sanitiza rutas de validación sin conservar segmentos dinámicos', () => {
    const error = new ErrorRespuestaVistaPrevia('/resultado/0/facturas/17/uuid-dinamico/valor');

    expect(error.campo).toBe('resultado.*.facturas.*.campo_no_reconocido.campo_no_reconocido');
    expect(error.campo).not.toContain('uuid-dinamico');
  });

  it('reporta el campo interno que incumple la rama propuestaAlta', () => {
    const propuestaAlta = {
      fecha: '2026-01-01',
      serie: '',
      folio: '1',
      moneda: 'MXN',
      totalFAC: '1.00',
      subtotalFAC: '1.00',
      importeIvaFAC: '0.00',
      retencionIsr: '0.00',
      retencionIva: '0.00',
      retencionIeps: '0.00',
      metododepago: 'PPD',
      formadepago: '99',
      nodocumentopago: 'DOCUMENTO11',
      sociedad: '1161',
      creadoPor: '102923',
      procedencia: [],
    };
    const respuesta = {
      resultado: {
        archivos: [
          {
            indice: 0,
            uuidComplemento: null,
            estadoComplemento: null,
            fechaCargaComplemento: null,
            codigoError: null,
            relacionadas: 1,
            encontradas: 0,
            faltantes: 1,
            pagadas: 0,
            contabilizadas: 0,
            conComplemento: 0,
            parcialesConComplemento: 0,
            otrosEstados: 0,
            facturas: [
              {
                uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                estado: 'FALTANTE' as const,
                restauracion: null,
                propuestaAlta,
              },
            ],
          },
        ],
        resumen: {
          relacionadas: 1,
          encontradas: 0,
          faltantes: 1,
          pagadas: 0,
          contabilizadas: 0,
          conComplemento: 0,
          parcialesConComplemento: 0,
          otrosEstados: 0,
        },
      },
      tokens: [],
    };

    let error: unknown;
    try {
      serializarRespuestaVistaPrevia(respuesta);
    } catch (recibido: unknown) {
      error = recibido;
    }

    expect(error).toBeInstanceOf(ErrorRespuestaVistaPrevia);
    expect((error as ErrorRespuestaVistaPrevia).campo).toBe(
      'resultado.archivos.*.facturas.*.propuestaAlta.nodocumentopago',
    );
  });
});
