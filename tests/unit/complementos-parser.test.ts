import { describe, expect, it } from 'vitest';
import { analizarComplementoPago } from '../../modules/complementos/src/payment-xml-parser.js';

const UUID_COMPLEMENTO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UUID_FACTURA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Construye un CFDI P sintético para probar el parser sin datos fiscales reales. */
function crearXmlComplemento(): Uint8Array {
  const xml = `<?xml version="1.0"?>
<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" xmlns:p="http://www.sat.gob.mx/Pagos20" Version="4.0" TipoDeComprobante="P" Fecha="2026-01-01T00:00:00">
  <c:Emisor Rfc="AAA010101AAA"/><c:Receptor Rfc="BBB010101BBB"/>
  <c:Complemento><t:TimbreFiscalDigital UUID="${UUID_COMPLEMENTO}"/><p:Pagos Version="2.0"><p:Pago FechaPago="2025-12-31T00:00:00" NumOperacion="PAGO-1"><p:DoctoRelacionado IdDocumento="${UUID_FACTURA}" Serie="A" Folio="10" MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="116.00" ImpPagado="116.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"><p:ImpuestosDR><p:TrasladosDR><p:TrasladoDR BaseDR="100.00" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="16.00"/></p:TrasladosDR></p:ImpuestosDR></p:DoctoRelacionado></p:Pago></p:Pagos></c:Complemento>
</c:Comprobante>`;
  return new TextEncoder().encode(xml);
}

describe('analizarComplementoPago', () => {
  it('extrae por namespace los UUID, saldos e impuestos de CFDI P Pagos 2.0', () => {
    const resultado = analizarComplementoPago(crearXmlComplemento());

    expect(resultado).toMatchObject({
      uuid: UUID_COMPLEMENTO.toUpperCase(),
      fecha: '2026-01-01T00:00:00',
      rfcEmisor: 'AAA010101AAA',
      rfcReceptor: 'BBB010101BBB',
      relaciones: [
        {
          uuid: UUID_FACTURA.toUpperCase(),
          serie: 'A',
          folio: '10',
          moneda: 'MXN',
          numeroParcialidad: '1',
          saldoAnterior: '116.00',
          importePagado: '116.00',
          saldoInsoluto: '0.00',
          operacionesPago: ['PAGO-1'],
          traslados: [{ impuesto: '002', importe: '16.00' }],
        },
      ],
    });
  });

  it('rechaza DTD y CFDI que no sea tipo P', () => {
    expect(() => analizarComplementoPago(new TextEncoder().encode('<!DOCTYPE x><x/>'))).toThrow(
      'XML_DOCTYPE_FORBIDDEN',
    );
    expect(() => analizarComplementoPago(new TextEncoder().encode('<x/>'))).toThrow(
      'COMPLEMENTO_ROOT_INVALID',
    );
  });

  it('asocia MetodoDePagoDR a la factura y FormaDePagoP a su Pago', () => {
    const xml = new TextDecoder()
      .decode(crearXmlComplemento())
      .replace('NumOperacion="PAGO-1"', 'NumOperacion="PAGO-1" FormaDePagoP="03"')
      .replace('MonedaDR="MXN"', 'MonedaDR="MXN" MetodoDePagoDR="PPD"');

    expect(analizarComplementoPago(new TextEncoder().encode(xml)).relaciones[0]).toMatchObject({
      metodoDePagoDR: 'PPD',
      formaDePagoP: '03',
    });
  });

  it('representa explícitamente que el XML no aporta NumOperacion', () => {
    const xml = new TextDecoder()
      .decode(crearXmlComplemento())
      .replace(' NumOperacion="PAGO-1"', '');

    expect(
      analizarComplementoPago(new TextEncoder().encode(xml)).relaciones[0]?.operacionesPago,
    ).toEqual([]);
  });

  it('conserva NumOperacion de varios pagos para detectar valores contradictorios', () => {
    const xmlBase = new TextDecoder().decode(crearXmlComplemento());
    const xml = xmlBase.replace(
      '</p:Pagos>',
      `<p:Pago FechaPago="2025-12-31T00:00:00" NumOperacion="PAGO-2"><p:DoctoRelacionado IdDocumento="${UUID_FACTURA}"/></p:Pago></p:Pagos>`,
    );

    expect(analizarComplementoPago(new TextEncoder().encode(xml)).relaciones).toMatchObject([
      { operacionesPago: ['PAGO-1'] },
      { operacionesPago: ['PAGO-2'] },
    ]);
  });

  it('acepta prefijos alternativos y conserva relaciones independientes', () => {
    const primerDocumento = new TextDecoder().decode(crearXmlComplemento());
    const segundoUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const xml = primerDocumento
      .replace(
        /(<\/?)(c|t|p):/gu,
        (_coincidencia, apertura: string, prefijo: string) =>
          `${apertura}${{ c: 'cfdi', t: 'tfd', p: 'pago20' }[prefijo as 'c' | 't' | 'p']}:`,
      )
      .replace('xmlns:c=', 'xmlns:cfdi=')
      .replace('xmlns:t=', 'xmlns:tfd=')
      .replace('xmlns:p=', 'xmlns:pago20=')
      .replace(
        '</pago20:Pagos>',
        `<pago20:Pago><pago20:DoctoRelacionado IdDocumento="${segundoUuid}"/></pago20:Pago></pago20:Pagos>`,
      );

    expect(analizarComplementoPago(new TextEncoder().encode(xml)).relaciones).toHaveLength(2);
  });

  it('rechaza versión CFDI y tipo de comprobante incompatibles', () => {
    const xml = new TextDecoder().decode(crearXmlComplemento());
    expect(() =>
      analizarComplementoPago(
        new TextEncoder().encode(xml.replace('Version="4.0"', 'Version="3.3"')),
      ),
    ).toThrow('COMPLEMENTO_VERSION_UNSUPPORTED');
    expect(() =>
      analizarComplementoPago(
        new TextEncoder().encode(xml.replace('TipoDeComprobante="P"', 'TipoDeComprobante="I"')),
      ),
    ).toThrow('COMPLEMENTO_TYPE_UNSUPPORTED');
  });

  it('aplica los límites estructurales del documento', () => {
    const xml = crearXmlComplemento();
    expect(() => analizarComplementoPago(xml, { tamanoMaximoBytes: 10 })).toThrow('XML_TOO_LARGE');
    expect(() => analizarComplementoPago(xml, { profundidadMaxima: 2 })).toThrow('XML_DEPTH_LIMIT');
    expect(() => analizarComplementoPago(xml, { nodosMaximos: 2 })).toThrow('XML_NODE_LIMIT');
    expect(() => analizarComplementoPago(xml, { relacionesMaximas: 0 })).toThrow(
      'XML_RELATION_LIMIT',
    );
  });

  it('rechaza sintaxis y UUID relacionado inválidos', () => {
    expect(() => analizarComplementoPago(new TextEncoder().encode('<c:Comprobante'))).toThrow(
      'XML_MALFORMED',
    );
    const xml = new TextDecoder().decode(crearXmlComplemento()).replace(UUID_FACTURA, 'no-es-uuid');
    expect(() => analizarComplementoPago(new TextEncoder().encode(xml))).toThrow(
      'COMPLEMENTO_UUID_INVALID',
    );
  });
});
