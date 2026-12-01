import type { JSX } from 'react';
import type { Metadata } from 'next';
import { MarcoAutenticado } from '../../../components/auth/auth-shell';
import { ComplementosWorkbench } from '../../../components/complementos/complementos-workbench';

/** Impide prerenderizar resultados fiscales vinculados con sesión y cliente. */
export const dynamic = 'force-dynamic';

/** Metadatos privados del módulo de conciliación de complementos de pago. */
export const metadata: Metadata = {
  title: 'Complementos · Portal de Soporte',
  description: 'Concilia complementos de pago CFDI con facturas autorizadas.',
  robots: { index: false, follow: false },
};

/** Renderiza Complementos bajo sesión validada y controles backend por cliente. */
export default function PaginaComplementos(): JSX.Element {
  return (
    <MarcoAutenticado>
      <ComplementosWorkbench />
    </MarcoAutenticado>
  );
}
