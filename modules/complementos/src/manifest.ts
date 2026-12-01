import type { ModuleManifest } from '../../../packages/contracts/src/module-manifest.js';

/** Manifiesto estático del módulo; no activa permisos ni publica la ruta por sí solo. */
export const manifiestoComplementos = {
  id: 'complementos',
  version: '0.1.0',
  displayName: 'Complementos',
  route: '/modules/complementos',
  requiredCapabilities: ['complementos:read'],
  supportedConnectionTypes: ['MYSQL_TCP', 'MYSQL_SSH'],
  backendActions: ['preview', 'insert-missing', 'mark-paid'],
  visibilityDefault: false,
  featureFlags: [],
  minimumCoreVersion: '0.2.0',
  health: 'ready',
} as const satisfies ModuleManifest;
