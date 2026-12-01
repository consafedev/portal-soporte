import { expect, test, type Page, type Route } from '@playwright/test';

const CLIENTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERFIL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FACTURA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Completa una ruta API sintética y no persiste contenido de formularios. */
async function responderJson(ruta: Route, cuerpo: unknown, estado = 200): Promise<void> {
  await ruta.fulfill({
    status: estado,
    contentType: 'application/json',
    body: JSON.stringify(cuerpo),
  });
}

/** Configura identidad, CSRF y catálogo aislados para probar el workbench sin destinos reales. */
async function prepararPortal(page: Page): Promise<void> {
  await page.route('**/api/v1/auth/me', (ruta) =>
    responderJson(ruta, {
      user: {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        username: 'admin_sintetico',
        displayName: 'Administración de prueba',
        role: 'ADMIN',
      },
    }),
  );
  await page.route('**/api/v1/auth/csrf', (ruta) => responderJson(ruta, { token: 'A'.repeat(43) }));
  await page.route('**/api/v1/me/preferences', (ruta) => responderJson(ruta, { theme: 'system' }));
  await page.route('**/api/v1/modules/complementos/clients', (ruta) =>
    responderJson(ruta, [{ id: CLIENTE, nombre: 'Cliente sintético', estado: 'ACTIVE' }]),
  );
  await page.route(`**/api/v1/clients/${CLIENTE}/modules/complementos/profiles`, (ruta) =>
    responderJson(ruta, [
      {
        id: PERFIL,
        clientId: CLIENTE,
        nombre: 'Perfil de prueba',
        tipo: 'MYSQL_TCP',
        entorno: 'TEST',
        estado: 'ACTIVE',
      },
    ]),
  );
  await page.goto('/modules/complementos');
  await expect(page.getByRole('heading', { name: 'Complementos', level: 1 })).toBeVisible();
}

/** Respuesta de lectura sintética para un CFDI P que referencia una factura faltante. */
function crearVistaPrevia(
  cantidad = 1,
  estadoFactura = 'FALTANTE',
  restauracion: {
    documentoPago: string | null;
    requiereDocumentoPago: boolean;
    relacionesPorEliminar: number;
  } | null = null,
): unknown {
  const propuestaAlta = {
    fecha: '2025-12-31',
    serie: 'A',
    folio: '10',
    moneda: 'MXN',
    totalFAC: '116.00',
    subtotalFAC: '100.00',
    importeIvaFAC: '16.00',
    retencionIsr: '0.00',
    retencionIva: '0.00',
    retencionIeps: '0.00',
    metododepago: 'PPD',
    formadepago: '99',
    nodocumentopago: 'PAGO-SINT',
    sociedad: '1000',
    creadoPor: 'PROV001',
    procedencia: [
      { campo: 'totalFAC', origen: 'CALCULADO' },
      { campo: 'metododepago', origen: 'EXTRAIDO' },
      { campo: 'formadepago', origen: 'VALOR_PREDETERMINADO' },
    ],
  };
  const facturas = Array.from({ length: cantidad }, (_, indice) => ({
    uuid: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, '0')}`,
    estado: estadoFactura,
    restauracion,
    propuestaAlta,
  }));
  return {
    resultado: {
      archivos: [
        {
          indice: 0,
          uuidComplemento: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          estadoComplemento: 'NO_CARGADO',
          fechaCargaComplemento: null,
          codigoError: null,
          relacionadas: cantidad,
          encontradas: 0,
          faltantes: cantidad,
          pagadas: 0,
          contabilizadas: 0,
          conComplemento: 0,
          parcialesConComplemento: estadoFactura === 'PARCIAL_CON_COMPLEMENTO' ? cantidad : 0,
          otrosEstados: 0,
          facturas,
        },
      ],
      resumen: {
        relacionadas: cantidad,
        encontradas: 0,
        faltantes: cantidad,
        pagadas: 0,
        contabilizadas: 0,
        conComplemento: 0,
        parcialesConComplemento: estadoFactura === 'PARCIAL_CON_COMPLEMENTO' ? cantidad : 0,
        otrosEstados: 0,
      },
    },
    tokens:
      estadoFactura === 'FALTANTE'
        ? [
            {
              accion: 'INSERTAR_FALTANTES',
              alcance: { tipo: 'LOTE' },
              token: 'token-sintetico-lote-000000000000000000000001',
            },
          ]
        : (estadoFactura === 'CON_COMPLEMENTO' || estadoFactura === 'PARCIAL_CON_COMPLEMENTO') &&
            restauracion &&
            !restauracion.requiereDocumentoPago
          ? [
              {
                accion: 'ELIMINAR_COMPLEMENTO_PREVIO',
                alcance: { tipo: 'LOTE' },
                token: 'token-sintetico-restaurar-lote-000000000000000001',
              },
              {
                accion: 'ELIMINAR_COMPLEMENTO_PREVIO',
                alcance: { tipo: 'COMPLEMENTO', indice: 0 },
                token: 'token-sintetico-restaurar-archivo-000000000001',
              },
            ]
          : [],
  };
}

/** Verifica que se pueda seleccionar un CFDI P y revisar faltantes y campos calculados. */
test('analiza un complemento y presenta el resumen de faltantes', async ({ page }) => {
  await prepararPortal(page);
  await page.route('**/modules/complementos/preview?*', (ruta) =>
    responderJson(ruta, crearVistaPrevia()),
  );
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });

  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await expect(page.getByText('1 relacionadas · 0 en BD · 1 faltantes')).toBeVisible();
  await expect(page.getByText('Estado del complemento: No cargado')).toBeVisible();
  await expect(page.getByText('Subtotal neto derivado')).toBeVisible();
  await expect(page.getByText('Método de pago')).toBeVisible();
  await expect(page.getByText('PPD · del XML')).toBeVisible();
  await expect(page.getByText('Forma de pago')).toBeVisible();
  await expect(page.getByText('99 · valor predeterminado')).toBeVisible();
  await expect(page.getByText('Sociedad')).toBeVisible();
  await expect(page.getByText('1000')).toBeVisible();
  await expect(page.getByText('Creado por')).toBeVisible();
  await expect(page.getByText('PROV001')).toBeVisible();
  await expect(page.getByText('Documento de pago')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Insertar faltantes · todo el lote' }),
  ).toBeVisible();
});

/** Mantiene el DOM acotado y permite recorrer resultados con miles de relaciones. */
test('pagina las facturas de un complemento grande', async ({ page }) => {
  await prepararPortal(page);
  await page.route('**/modules/complementos/preview?*', (ruta) =>
    responderJson(ruta, crearVistaPrevia(2_101)),
  );
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-grande-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });

  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await expect(page.getByText('2101 relacionadas · 0 en BD · 2101 faltantes')).toBeVisible();
  await expect(page.locator('.complementos-facturas > li')).toHaveCount(100);
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await expect(page.locator('.complementos-facturas > li')).toHaveCount(100);
  await expect(page.getByText('Mostrando 101–200 de 2101 facturas')).toBeVisible();
});

/** Verifica que la operación mutante use confirmación y presente resultados verificados. */
test('confirma la operación de lote y muestra resultado por factura', async ({ page }) => {
  await prepararPortal(page);
  await page.route('**/modules/complementos/preview?*', (ruta) =>
    responderJson(ruta, crearVistaPrevia()),
  );
  await page.route('**/modules/complementos/insert-missing?*', async (ruta) => {
    const cuerpo = ruta.request().postDataBuffer()?.toString('utf8') ?? '';
    expect(cuerpo).toContain('confirmationToken');
    expect(cuerpo).toContain('LOTE');
    await responderJson(ruta, {
      resultados: [{ uuid: FACTURA, resultado: 'INSERTADA_VERIFICADA' }],
      validacion: {
        archivos: [
          {
            indice: 0,
            uuidComplemento: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            estadoComplemento: 'CARGADO',
            fechaCargaComplemento: '2026-10-07 12:00:00',
            codigoError: null,
            relacionadas: 1,
            encontradas: 1,
            faltantes: 0,
            pagadas: 1,
            contabilizadas: 0,
            conComplemento: 0,
            parcialesConComplemento: 0,
            otrosEstados: 0,
            facturas: [
              { uuid: FACTURA, estado: 'PAGADA', propuestaAlta: null, restauracion: null },
            ],
          },
        ],
        resumen: {
          relacionadas: 1,
          encontradas: 1,
          faltantes: 0,
          pagadas: 1,
          contabilizadas: 0,
          conComplemento: 0,
          parcialesConComplemento: 0,
          otrosEstados: 0,
        },
      },
      tokens: [],
    });
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });
  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Insertar faltantes · todo el lote' }).click();

  await expect(page.getByRole('heading', { name: 'Resultado de la operación' })).toBeVisible();
  await expect(page.getByText('Insertada y verificada')).toBeVisible();
  await expect(page.getByText('1 relacionadas · 1 en BD · 0 faltantes')).toBeVisible();
  await expect(page.getByText('Estado del complemento: Complemento ya cargado')).toBeVisible();
  await expect(page.getByText('Fecha de carga: 2026-10-07 12:00:00')).toBeVisible();
});

/** Mantiene habilitada la acción individual cuando el post-check conserva facturas faltantes. */
test('conserva el botón renovado si una operación deja trabajo pendiente', async ({ page }) => {
  await prepararPortal(page);
  const previa = crearVistaPrevia() as { resultado: unknown; tokens: unknown[] };
  await page.route('**/modules/complementos/preview?*', (ruta) => responderJson(ruta, previa));
  await page.route('**/modules/complementos/insert-missing?*', async (ruta) => {
    await responderJson(ruta, {
      resultados: [{ uuid: FACTURA, resultado: 'ERROR_REVERTIDO' }],
      validacion: previa.resultado,
      tokens: previa.tokens,
    });
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });
  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Insertar faltantes · todo el lote' }).click();

  await expect(
    page.getByRole('button', { name: 'Insertar faltantes · todo el lote' }),
  ).toBeVisible();
});

/** Verifica el mapeo parcial y confirma que restaurar presenta la operación y resultado explícitos. */
test('ofrece eliminar complemento previo para parcial y confirma la restauración', async ({
  page,
}) => {
  await prepararPortal(page);
  const previa = crearVistaPrevia(1, 'PARCIAL_CON_COMPLEMENTO', {
    documentoPago: 'PAGO-SINT',
    requiereDocumentoPago: false,
    relacionesPorEliminar: 3,
  }) as {
    resultado: { archivos: Array<Record<string, unknown>>; resumen: Record<string, unknown> };
    tokens: unknown[];
  };
  await page.route('**/modules/complementos/preview?*', (ruta) => responderJson(ruta, previa));
  await page.route('**/modules/complementos/remove-prior?*', async (ruta) => {
    const cuerpo = ruta.request().postDataBuffer()?.toString('utf8') ?? '';
    expect(cuerpo).toContain('confirmationToken');
    expect(ruta.request().url()).toContain('/remove-prior?');
    await responderJson(ruta, {
      resultados: [{ uuid: FACTURA, resultado: 'ESTADO_ACTUALIZADO_VERIFICADO' }],
      validacion: previa.resultado,
      tokens: [],
    });
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-parcial-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });
  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await expect(page.getByRole('article').getByText('PARCIAL CON COMPLEMENTO')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Eliminar complemento previo · todo el lote' }),
  ).toBeVisible();
  await expect(
    page.getByRole('article').getByRole('button', { name: 'Eliminar complemento previo' }),
  ).toBeVisible();
  await page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('1 facturas');
    expect(dialog.message()).toContain('3 referencias');
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Eliminar complemento previo · todo el lote' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado de la operación' })).toBeVisible();
});

/** Exige capturar con etiqueta accesible el documento solo cuando no hay fuente automática. */
test('solicita documento de pago únicamente cuando se requiere captura manual', async ({
  page,
}) => {
  await prepararPortal(page);
  let analisis = 0;
  await page.route('**/modules/complementos/preview?*', async (ruta) => {
    analisis += 1;
    if (analisis === 1) {
      await responderJson(
        ruta,
        crearVistaPrevia(1, 'CON_COMPLEMENTO', {
          documentoPago: null,
          requiereDocumentoPago: true,
          relacionesPorEliminar: 0,
        }),
      );
      return;
    }
    const cuerpo = ruta.request().postDataBuffer()?.toString('utf8') ?? '';
    expect(cuerpo).toContain('documentosPagoManuales');
    expect(cuerpo).toContain('PAGO-CAPT');
    await responderJson(
      ruta,
      crearVistaPrevia(1, 'CON_COMPLEMENTO', {
        documentoPago: 'PAGO-CAPT',
        requiereDocumentoPago: false,
        relacionesPorEliminar: 0,
      }),
    );
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'complemento-sin-operacion-sintetico.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<Complemento sintetico="true"/>'),
  });
  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  const documento = page.getByRole('textbox', { name: 'Documento de Pago' });
  await expect(documento).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Eliminar complemento previo · todo el lote' }),
  ).toHaveCount(0);
  await documento.fill('PAGO-CAPT');
  await page.getByRole('button', { name: 'Analizar complemento' }).click();
  await expect(page.getByText('Documento de pago: PAGO-CAPT')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Eliminar complemento previo · todo el lote' }),
  ).toBeVisible();
});
