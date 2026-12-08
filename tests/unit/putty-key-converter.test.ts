import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { convertirPpkV3Rsa } from '../../packages/connectors/src/putty-key-converter.js';

/** Contrato mínimo del parser requerido para validar los resultados de las pruebas. */
interface ParserSsh2 {
  readonly utils: {
    parseKey(
      llave: string,
      passphrase?: string,
    ):
      { readonly isPrivateKey: () => boolean } | { readonly isPrivateKey: () => boolean }[] | Error;
  };
}

const ssh2 = createRequire(new URL('../../packages/connectors/package.json', import.meta.url))(
  'ssh2',
) as ParserSsh2;

/** Ejecuta estas pruebas de conversión solo en Linux con PuTTYgen instalado. */
const PUTTYGEN_DISPONIBLE = spawnSync('/usr/bin/puttygen', ['--version']).status === 0;
const PASS_PHRASE_SINTETICA = 'frase de prueba local';
const directoriosTemporales: string[] = [];

afterEach(limpiarDirectoriosTemporales);

/** Elimina las llaves sintéticas creadas durante esta suite, incluso si falla una aserción. */
async function limpiarDirectoriosTemporales(): Promise<void> {
  await Promise.all(
    directoriosTemporales.splice(0).map((directorio) =>
      rm(directorio, {
        recursive: true,
        force: true,
      }),
    ),
  );
}

describe('convertirPpkV3Rsa', () => {
  it.skipIf(!PUTTYGEN_DISPONIBLE)(
    'convierte una PPK v3 RSA sin passphrase y entrega una llave privada válida para ssh2',
    async () => {
      const llave = await generarPpkSintetica();
      const convertida = await convertirPpkV3Rsa(llave, undefined, new AbortController().signal);
      const analizada = ssh2.utils.parseKey(convertida);

      expect(llave).toMatch(/^PuTTY-User-Key-File-3: ssh-rsa\r?\n/u);
      expect(esLlavePrivadaValida(analizada)).toBe(true);
    },
  );

  it.skipIf(!PUTTYGEN_DISPONIBLE)(
    'convierte una PPK v3 RSA cifrada conservando la passphrase para ssh2',
    async () => {
      const llave = await generarPpkSintetica(PASS_PHRASE_SINTETICA);
      const convertida = await convertirPpkV3Rsa(
        llave,
        PASS_PHRASE_SINTETICA,
        new AbortController().signal,
      );
      const analizada = ssh2.utils.parseKey(convertida, PASS_PHRASE_SINTETICA);

      expect(llave).toMatch(/^PuTTY-User-Key-File-3: ssh-rsa\r?\n/u);
      expect(esLlavePrivadaValida(analizada)).toBe(true);
    },
  );
});

/** Genera una llave PPK v3 RSA local descartable para probar ambos modos de cifrado.
 *
 * @param passphrase Frase sintética opcional; no corresponde a ninguna credencial real.
 * @returns El contenido PPK para la prueba, leído en memoria y borrado al cerrar la suite.
 * @throws Error si PuTTYgen no puede crear o leer la llave de prueba.
 */
async function generarPpkSintetica(passphrase?: string): Promise<string> {
  const directorio = await mkdtemp(join(tmpdir(), 'portal-ppk-test-'));
  directoriosTemporales.push(directorio);
  const rutaLlave = join(directorio, 'synthetic.ppk');
  const rutaPassphrase = join(directorio, 'synthetic-passphrase');
  const argumentos = ['-t', 'rsa', '-b', '2048', '-o', rutaLlave];
  if (passphrase === undefined) {
    argumentos.push('--new-passphrase', '/dev/null');
  } else {
    await writeFile(rutaPassphrase, `${passphrase}\n`, { mode: 0o600 });
    argumentos.push('--new-passphrase', rutaPassphrase);
  }
  const resultado = spawnSync('/usr/bin/puttygen', argumentos, {
    maxBuffer: 32_768,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  if (resultado.error !== undefined || resultado.status !== 0) {
    throw new Error('No se pudo generar la llave sintética de prueba.');
  }
  return readFile(rutaLlave, 'utf8');
}

/** Comprueba que `ssh2` interprete el resultado como una sola llave privada usable.
 *
 * @param resultado Salida del parser para la llave recién convertida.
 * @returns `true` si existe exactamente una llave privada parseable.
 */
function esLlavePrivadaValida(resultado: ReturnType<ParserSsh2['utils']['parseKey']>): boolean {
  return !(resultado instanceof Error) && !Array.isArray(resultado) && resultado.isPrivateKey();
}
