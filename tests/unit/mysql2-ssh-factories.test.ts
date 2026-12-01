import { PassThrough } from 'node:stream';
import { getCACertificates } from 'node:tls';
import { describe, expect, it } from 'vitest';
import {
  crearOpcionesAutenticacionSsh,
  crearOpcionesConexionMysql,
} from '../../packages/connectors/src/mysql2-ssh-factories.js';
import type { DatosConexionMySql } from '../../packages/connectors/src/mysql-connection-broker.js';

const destino = {
  id: 'db-sintetica',
  hostname: 'mysql.test.invalid',
  address: '192.0.2.20',
  port: 3306,
};

/** Construye una configuración de conexión solo con datos sintéticos de prueba. */
function crearDatos(stream?: PassThrough): DatosConexionMySql {
  return {
    destino,
    database: 'portal_sintetico',
    mysqlUsername: 'usuario_sintetico',
    mysqlPassword: 'secreto-sintetico',
    tls: {
      ca: 'CA sintética',
      cert: 'certificado sintético',
      key: 'llave sintética',
      rejectUnauthorized: true,
    },
    ...(stream === undefined ? {} : { stream }),
    timeoutMs: 4_000,
  };
}

describe('configuración de fábricas MySQL y SSH', () => {
  it('fija el stream a la IP permitida y exige TLS con identidad del hostname', () => {
    const stream = new PassThrough();

    const opciones = crearOpcionesConexionMysql(crearDatos(), stream);

    expect(opciones).toMatchObject({
      host: 'mysql.test.invalid',
      port: 3306,
      user: 'usuario_sintetico',
      password: 'secreto-sintetico',
      database: 'portal_sintetico',
      stream,
      connectTimeout: 4_000,
      multipleStatements: false,
      flags: ['-LOCAL_FILES'],
      ssl: {
        ca: 'CA sintética',
        cert: 'certificado sintético',
        key: 'llave sintética',
        rejectUnauthorized: true,
        verifyIdentity: true,
        minVersion: 'TLSv1.2',
      },
    });
  });

  it('combina raíces estándar, bundle RDS adicional y CA específica del perfil', () => {
    const opciones = crearOpcionesConexionMysql(
      crearDatos(),
      new PassThrough(),
      '-----BEGIN CERTIFICATE-----\nCA RDS sintética\n-----END CERTIFICATE-----',
    );

    const ca = opciones.ssl && typeof opciones.ssl !== 'string' ? opciones.ssl.ca : undefined;
    expect(Array.isArray(ca)).toBe(true);
    const autoridadesEfectivas = getCACertificates();
    expect(ca).toHaveLength(autoridadesEfectivas.length + 2);
    expect(ca).toContain(autoridadesEfectivas[0]);
    expect(ca).toContain(
      '-----BEGIN CERTIFICATE-----\nCA RDS sintética\n-----END CERTIFICATE-----',
    );
    expect(ca).toContain('CA sintética');
    expect(opciones.ssl).toMatchObject({
      rejectUnauthorized: true,
      verifyIdentity: true,
      minVersion: 'TLSv1.2',
    });
  });

  it('omite TLS MySQL adicional en túnel SSH según AP-023', () => {
    const datos = crearDatos();
    const opciones = crearOpcionesConexionMysql(
      {
        ...datos,
        gateway: {
          id: 'gateway-sintetico',
          hostname: 'ssh.test.invalid',
          address: '192.0.2.21',
          port: 22,
        },
      },
      new PassThrough(),
    );

    expect(opciones.ssl).toBeUndefined();
  });

  it('configura contraseña SSH sin agregar campos de llave o agente', () => {
    const opciones = crearOpcionesAutenticacionSsh({
      username: 'ssh_sintetico',
      authentication: 'PASSWORD',
      password: 'secreto-ssh-sintetico',
    });

    expect(opciones).toEqual({ password: 'secreto-ssh-sintetico' });
  });
});
