import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepositorioPerfilesConexionPostgres } from '../../apps/api/src/clients/postgres-connection-profile-repository.js';
import type { BaseDatosAuth } from '../../apps/api/src/db/client.js';
import { clients, users } from '../../apps/api/src/db/schema.js';
import type { AltaPerfilConexionPersistido } from '../../packages/core/src/clients/connection-profile-ports.js';
import type { ActorAdministracionClientes } from '../../packages/core/src/clients/ports.js';

const baseSimulada = new PGlite();
const baseDrizzle = drizzle(baseSimulada);
const baseRepositorio = baseDrizzle as unknown as BaseDatosAuth;
const identificadorCliente = '60c2a78e-f323-4a1e-b1b8-7c91e199c876';
const identificadorUsuario = '60c2a78e-f323-4a1e-b1b8-7c91e199c877';
const identificadorPerfil = '60c2a78e-f323-4a1e-b1b8-7c91e199c878';

/** Prepara el esquema real del Portal en PostgreSQL efímero para ejercitar el repositorio. */
async function prepararBasePerfiles(): Promise<void> {
  const migraciones = fileURLToPath(new URL('../../apps/api/drizzle/', import.meta.url));
  await migrate(baseDrizzle, { migrationsFolder: migraciones, migrationsSchema: 'portal' });
  await baseSimulada.exec('SET search_path TO portal');
  await baseDrizzle.insert(users).values({
    id: identificadorUsuario,
    username: 'admin_sintetico',
    usernameNormalized: 'admin_sintetico',
    displayName: 'Administración sintética',
    email: 'admin@example.test',
    emailNormalized: 'admin@example.test',
    passwordHash: 'hash-sintetico-no-autenticable',
    role: 'ADMIN',
    status: 'ACTIVE',
  });
  await baseDrizzle.insert(clients).values({
    id: identificadorCliente,
    displayName: 'Cliente sintético',
    status: 'ACTIVE',
    createdByUserId: identificadorUsuario,
  });
}

/** Cierra la base efímera al terminar las comprobaciones del repositorio. */
async function cerrarBasePerfiles(): Promise<void> {
  await baseSimulada.close();
}

/** Verifica que un perfil SSH sin huella se inserte y vuelva a mapear correctamente. */
async function guardarGatewaySinHuella(): Promise<void> {
  const repositorio = new RepositorioPerfilesConexionPostgres(baseRepositorio);
  const entrada: AltaPerfilConexionPersistido = {
    id: identificadorPerfil,
    clientId: identificadorCliente,
    nombre: 'Perfil SSH sintético',
    tipo: 'MYSQL_SSH',
    entorno: 'PRODUCTION',
    destinoMySqlId: `perfil-${identificadorPerfil}`,
    destinoMySql: { hostname: '127.0.0.1', port: 3306 },
    gatewaySshId: `gateway-${identificadorPerfil}`,
    gatewaySsh: { hostname: '198.51.100.24', port: 22, fingerprint: null },
    baseDatos: 'ebilliadb_test',
    sobre: {
      version: 1,
      algoritmo: 'AES-256-GCM',
      idClave: 'clave-sintetica',
      nonceClave: 'AA==',
      claveDatosEnvuelta: 'AA==',
      tagClave: 'AA==',
      nonceDato: 'AA==',
      datoCifrado: 'AA==',
      tagDato: 'AA==',
    },
    createdAt: new Date('2026-12-07T12:00:00.000Z'),
  };
  const actor: ActorAdministracionClientes = {
    actorUserId: identificadorUsuario,
    requestId: 'prueba-perfil-ssh-sin-huella',
  };

  const resultado = await repositorio.crear(entrada, actor);

  expect(resultado.kind).toBe('CREATED');
  if (resultado.kind === 'CREATED') {
    expect(resultado.perfil.gatewaySsh).toEqual({
      hostname: '198.51.100.24',
      port: 22,
    });
  }
}

describe('repositorio PostgreSQL de perfiles SSH', () => {
  it('admite guardar y mapear un gateway SSH sin huella bajo AP-023', guardarGatewaySinHuella);
});

beforeAll(prepararBasePerfiles);
afterAll(cerrarBasePerfiles);
