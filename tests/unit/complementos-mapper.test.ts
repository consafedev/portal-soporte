import { describe, expect, it } from 'vitest';
import {
  agruparRelacionesPago,
  mapearFacturaComplemento,
  type RelacionConOrigenComplemento,
} from '../../modules/complementos/src/payment-aggregation.js';

const UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Genera una relación de pago mínima y sintética para las pruebas del mapeo. */
function crearRelacion(
  overrides: Partial<RelacionConOrigenComplemento> = {},
): RelacionConOrigenComplemento {
  return {
    uuid: UUID,
    serie: 'A',
    folio: '7',
    moneda: 'MXN',
    numeroParcialidad: '1',
    saldoAnterior: '116.00',
    importePagado: '116.00',
    saldoInsoluto: '0.00',
    operacionesPago: ['P-1'],
    metodoDePagoDR: 'PPD',
    formaDePagoP: '03',
    traslados: [{ impuesto: '002', importe: '16.00', base: '100.00' }],
    retenciones: [{ impuesto: '001', importe: '2.00' }],
    complemento: {
      uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fecha: '2026-01-01T23:40:00-06:00',
      rfcEmisor: 'AAA010101AAA',
      rfcReceptor: 'BBB010101BBB',
    },
    ...overrides,
  };
}

describe('mapeo de factura desde complemento', () => {
  it('calcula fecha -1 día, importes exactos, origen y documentos sin usar punto flotante', () => {
    const fila = mapearFacturaComplemento([crearRelacion()], new Date('2026-11-24T12:00:00Z'));

    expect(fila).toMatchObject({
      uuid: UUID.toUpperCase(),
      fecha: '2025-12-31',
      ejercicio: '2025',
      totalFAC: '116.00',
      subtotalFAC: '102.00',
      importeIvaFAC: '16.00',
      retencionIsr: '2.00',
      estatus: 'PAGADA',
      rutaXml: 'Agregado automáticamente por Complementos',
      moduloOrigen: 'REF',
      nodocumentopago: 'P-1',
      creadoPor: '',
      sociedad: '',
      metododepago: 'PPD',
      formadepago: '03',
    });
    expect(fila.procedencia['subtotalFAC']).toBe('BASE_NETA_DERIVADA');
  });

  it('marca montos no recuperables con cero y deja vacíos los textos desconocidos', () => {
    const fila = mapearFacturaComplemento(
      [
        crearRelacion({
          saldoAnterior: null,
          importePagado: null,
          saldoInsoluto: null,
          operacionesPago: [],
        }),
      ],
      new Date('2026-11-24T12:00:00Z'),
    );

    expect(fila.totalFAC).toBe('0');
    expect(fila.procedencia['totalFAC']).toBe('NO_DISPONIBLE_CERO');
    expect(fila.nodocumentopago).toBe('');
    expect(fila.procedencia['nodocumentopago']).toBe('NO_DISPONIBLE_VACIO');
  });

  it('no trunca NumOperacion largo y recupera solo un documento hermano válido', () => {
    const relacion = crearRelacion({ operacionesPago: ['OPERACION-MUY-LARGA'] });
    const recuperada = mapearFacturaComplemento([relacion], new Date('2026-11-24T12:00:00Z'), {
      documentoPagoHermana: '1500401200',
    });

    expect(recuperada.nodocumentopago).toBe('1500401200');
    expect(recuperada.nodocumentopago).toHaveLength(10);
    expect(recuperada.procedencia['nodocumentopago']).toBe('RECUPERADO');

    const sinFuenteValida = mapearFacturaComplemento([relacion], new Date('2026-11-24T12:00:00Z'), {
      documentoPagoHermana: 'DOCUMENTO-DE-PAGO-LARGO',
    });
    expect(sinFuenteValida.nodocumentopago).toBe('');
    expect(sinFuenteValida.procedencia['nodocumentopago']).toBe('NO_DISPONIBLE_VACIO');
  });

  it('deduplica UUID entre complementos sin perder sus relaciones de pago', () => {
    const agrupados = agruparRelacionesPago([
      { indiceComplemento: 0, relacion: crearRelacion() },
      { indiceComplemento: 1, relacion: crearRelacion({ importePagado: '10.00' }) },
    ]);

    expect(agrupados).toHaveLength(1);
    expect(agrupados[0]?.relaciones).toHaveLength(2);
    expect(agrupados[0]?.indicesComplemento).toEqual([0, 1]);
  });

  it('reutiliza método y forma hermanos antes de aplicar sus defaults', () => {
    const relacion = crearRelacion({ metodoDePagoDR: '', formaDePagoP: '' });
    const recuperada = mapearFacturaComplemento([relacion], new Date('2026-11-24T12:00:00Z'), {
      metodoDePagoHermana: 'PUE',
      formaDePagoHermana: '28',
    });
    expect(recuperada).toMatchObject({ metododepago: 'PUE', formadepago: '28' });
    expect(recuperada.procedencia).toMatchObject({
      metododepago: 'RECUPERADO',
      formadepago: 'RECUPERADO',
    });

    const predeterminada = mapearFacturaComplemento([relacion], new Date('2026-11-24T12:00:00Z'));
    expect(predeterminada).toMatchObject({ metododepago: 'PPD', formadepago: '99' });
    expect(predeterminada.procedencia).toMatchObject({
      metododepago: 'VALOR_PREDETERMINADO',
      formadepago: 'VALOR_PREDETERMINADO',
    });
  });

  it('trata valores contradictorios entre parcialidades como no recuperables', () => {
    const factura = mapearFacturaComplemento(
      [
        crearRelacion({ metodoDePagoDR: 'PPD', formaDePagoP: '03' }),
        crearRelacion({ metodoDePagoDR: 'PUE', formaDePagoP: '28' }),
      ],
      new Date('2026-11-24T12:00:00Z'),
    );

    expect(factura).toMatchObject({ metododepago: 'PPD', formadepago: '99' });
    expect(factura.procedencia).toMatchObject({
      metododepago: 'VALOR_PREDETERMINADO',
      formadepago: 'VALOR_PREDETERMINADO',
    });
  });
});
