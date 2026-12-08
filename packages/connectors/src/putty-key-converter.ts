import { spawn } from 'node:child_process';
import { Writable } from 'node:stream';

const TAMANO_MAXIMO_LLAVE = 16_384;
const TAMANO_MAXIMO_SALIDA = 16_384;
const TIEMPO_MAXIMO_CONVERSION_MS = 5_000;
const MEMORIA_ARGON2_MAXIMA_KIB = 65_536;
const PASADAS_ARGON2_MAXIMAS = 20;
const PARALELISMO_ARGON2_MAXIMO = 4;
const TAMANO_MAXIMO_PASSPHRASE_BYTES = 4_096;
/** PuTTYgen reabre archivos y exige una ruta de salida; memfd conserva el material en memoria. */
const EJECUTOR_PUTTYGEN = `
import os, subprocess
def leer(fd):
    """Lee una passphrase acotada desde el pipe heredado por el proceso."""
    valor = bytearray()
    while True:
        fragmento = os.read(fd, 2048)
        if not fragmento:
            return valor
        valor.extend(fragmento)
        if len(valor) > ${TAMANO_MAXIMO_PASSPHRASE_BYTES + 1}:
            os._exit(2)
def crear_memfd(valor):
    """Expone bytes de passphrase como archivo anónimo requerido por PuTTYgen."""
    descriptor = os.memfd_create('portal-ppk-passphrase', 0)
    restante = memoryview(valor)
    while restante:
        restante = restante[os.write(descriptor, restante):]
    os.lseek(descriptor, 0, os.SEEK_SET)
    return descriptor
antigua = leer(3)
nueva = leer(4)
fd_antigua = crear_memfd(antigua)
fd_nueva = crear_memfd(nueva)
fd_salida = os.memfd_create('portal-ppk-convertida', 0)
antigua[:] = b'\\0' * len(antigua)
nueva[:] = b'\\0' * len(nueva)
argumentos = ['/usr/bin/puttygen', '-', '-q', '-O', 'private-openssh', '-o', f'/proc/self/fd/{fd_salida}', '--old-passphrase', f'/proc/self/fd/{fd_antigua}', '--new-passphrase', f'/proc/self/fd/{fd_nueva}']
resultado = subprocess.run(argumentos, stdin=0, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, pass_fds=(fd_antigua, fd_nueva, fd_salida), check=False)
if resultado.returncode != 0:
    os._exit(resultado.returncode)
os.lseek(fd_salida, 0, os.SEEK_SET)
while True:
    fragmento = bytearray(os.read(fd_salida, 4096))
    if not fragmento:
        break
    vista = memoryview(fragmento)
    while vista:
        vista = vista[os.write(1, vista):]
    fragmento[:] = b'\\0' * len(fragmento)
os.close(fd_antigua)
os.close(fd_nueva)
os.close(fd_salida)
`;
/** Evita multiplicar la reserva máxima de memoria Argon2 con solicitudes concurrentes. */
let conversionesPpkActivas = 0;

/** Convierte PPK v3 RSA mediante PuTTYgen sin archivos temporales ni shell.
 *
 * @param llave - PPK recibido desde la custodia y mantenido en memoria.
 * @param passphrase - Passphrase opcional asociada a la llave.
 * @param senal - Señal para cancelar la conversión si termina la operación solicitante.
 * @returns Llave OpenSSH que se valida y consume en memoria por el cliente SSH.
 * @throws Error con código estable cuando el formato, KDF, proceso o tiempo no es válido.
 */
export async function convertirPpkV3Rsa(
  llave: string,
  passphrase: string | undefined,
  senal: AbortSignal,
): Promise<string> {
  validarPpkV3Rsa(llave, passphrase);
  if (senal.aborted) {
    throw new Error('SSH_CONNECTION_ABORTED');
  }
  if (conversionesPpkActivas >= 1) {
    throw new Error('CONNECTOR_BUSY');
  }
  conversionesPpkActivas += 1;

  try {
    const ejecutable = '/usr/bin/python3';

    return await new Promise<string>((resolver, rechazar) => {
      const proceso = spawn(ejecutable, ['-I', '-c', EJECUTOR_PUTTYGEN], {
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        env: { HOME: '/tmp', LANG: 'C.UTF-8', PATH: '/usr/bin:/bin' },
        stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe'],
      });
      const salida: Buffer[] = [];
      const buffersEntrada: Buffer[] = [];
      let bytesSalida = 0;
      let finalizado = false;
      const salidaProceso = proceso.stdout;
      const entrada = proceso.stdin;

      const finalizar = (error?: Error, resultado?: string): void => {
        if (finalizado) {
          return;
        }
        finalizado = true;
        clearTimeout(temporizador);
        senal.removeEventListener('abort', cancelar);
        salida.forEach((fragmento) => fragmento.fill(0));
        buffersEntrada.forEach((fragmento) => fragmento.fill(0));
        if (error !== undefined) {
          rechazar(error);
        } else if (resultado !== undefined) {
          resolver(resultado);
        } else {
          rechazar(new Error('SSH_KEY_INVALID'));
        }
      };

      const cancelar = (): void => {
        matarGrupoConversor(proceso);
        finalizar(new Error('SSH_CONNECTION_ABORTED'));
      };

      const temporizador = setTimeout(() => {
        matarGrupoConversor(proceso);
        finalizar(new Error('CONNECTION_TIMEOUT'));
      }, TIEMPO_MAXIMO_CONVERSION_MS);
      senal.addEventListener('abort', cancelar, { once: true });

      if (salidaProceso === null || entrada === null) {
        matarGrupoConversor(proceso);
        finalizar(new Error('SSH_KEY_CONVERTER_UNAVAILABLE'));
        return;
      }

      salidaProceso.on('data', (fragmento: Buffer) => {
        bytesSalida += fragmento.length;
        if (bytesSalida > TAMANO_MAXIMO_SALIDA) {
          matarGrupoConversor(proceso);
          finalizar(new Error('SSH_KEY_INVALID'));
          return;
        }
        salida.push(fragmento);
      });
      proceso.once('error', (error: NodeJS.ErrnoException) => {
        finalizar(
          error.code === 'ENOENT'
            ? new Error('SSH_KEY_CONVERTER_UNAVAILABLE')
            : new Error('SSH_KEY_INVALID'),
        );
      });
      proceso.once('close', (codigo) => {
        if (codigo !== 0 || bytesSalida === 0) {
          finalizar(new Error('SSH_KEY_INVALID'));
          return;
        }
        const llaveOpenSsh = Buffer.concat(salida);
        const resultado = llaveOpenSsh.toString('utf8');
        llaveOpenSsh.fill(0);
        finalizar(undefined, resultado);
      });

      const passphraseAntigua = proceso.stdio[3];
      const passphraseNueva = proceso.stdio[4];
      if (!(passphraseAntigua instanceof Writable) || !(passphraseNueva instanceof Writable)) {
        matarGrupoConversor(proceso);
        finalizar(new Error('SSH_KEY_CONVERTER_UNAVAILABLE'));
        return;
      }

      entrada.on('error', () => undefined);
      passphraseAntigua.on('error', () => undefined);
      passphraseNueva.on('error', () => undefined);

      const bytesLlave = Buffer.from(llave, 'utf8');
      const bytesPassphrase = Buffer.from(`${passphrase ?? ''}\n`, 'utf8');
      const bytesNuevaPassphrase = Buffer.from(`${passphrase ?? ''}\n`, 'utf8');
      buffersEntrada.push(bytesLlave, bytesPassphrase, bytesNuevaPassphrase);
      entrada.end(bytesLlave, () => bytesLlave.fill(0));
      passphraseAntigua.end(bytesPassphrase, () => bytesPassphrase.fill(0));
      passphraseNueva.end(bytesNuevaPassphrase, () => bytesNuevaPassphrase.fill(0));
    });
  } finally {
    conversionesPpkActivas -= 1;
  }
}

/** Termina el wrapper y su proceso PuTTYgen cuando se cancela o excede el timeout.
 *
 * @param proceso Proceso wrapper iniciado como grupo independiente para poder terminar ambos procesos.
 * @returns Nada; el grupo se detiene o se ignora si ya finalizó.
 */
function matarGrupoConversor(proceso: ReturnType<typeof spawn>): void {
  if (process.platform === 'win32' || proceso.pid === undefined) {
    proceso.kill('SIGKILL');
    return;
  }
  try {
    process.kill(-proceso.pid, 'SIGKILL');
  } catch {
    // El proceso puede haber terminado antes de que llegue la señal.
  }
}

/** Rechaza PPK v3 no RSA y configuraciones Argon2 capaces de consumir recursos excesivos.
 *
 * @param llave - Contenido recibido desde la custodia, no se registra ni se modifica.
 * @param passphrase - Passphrase opcional; PPK reserva una sola línea para este valor.
 * @returns Nada si el encabezado y los parámetros criptográficos están dentro de límites.
 * @throws Error con código estable si la llave o passphrase no cumple las restricciones admitidas.
 */
function validarPpkV3Rsa(llave: string, passphrase: string | undefined): void {
  if (
    Buffer.byteLength(llave, 'utf8') > TAMANO_MAXIMO_LLAVE ||
    !/^PuTTY-User-Key-File-3: ssh-rsa\r?\n/u.test(llave) ||
    Buffer.byteLength(passphrase ?? '', 'utf8') > TAMANO_MAXIMO_PASSPHRASE_BYTES ||
    /[\r\n\0]/u.test(passphrase ?? '')
  ) {
    throw new Error('SSH_KEY_FORMAT_UNSUPPORTED');
  }

  const cifrado = /^Encryption: (none|aes256-cbc)\r?$/mu.exec(llave)?.[1];
  if (cifrado === 'none') {
    return;
  }
  const derivacion = /^Key-Derivation: (Argon2(?:id|i|d))\r?$/mu.exec(llave)?.[1];
  const memoria = Number(/^Argon2-Memory: ([0-9]+)\r?$/mu.exec(llave)?.[1]);
  const pasadas = Number(/^Argon2-Passes: ([0-9]+)\r?$/mu.exec(llave)?.[1]);
  const paralelismo = Number(/^Argon2-Parallelism: ([0-9]+)\r?$/mu.exec(llave)?.[1]);
  if (
    derivacion === undefined ||
    !Number.isSafeInteger(memoria) ||
    memoria < 1 ||
    memoria > MEMORIA_ARGON2_MAXIMA_KIB ||
    !Number.isSafeInteger(pasadas) ||
    pasadas < 1 ||
    pasadas > PASADAS_ARGON2_MAXIMAS ||
    !Number.isSafeInteger(paralelismo) ||
    paralelismo < 1 ||
    paralelismo > PARALELISMO_ARGON2_MAXIMO
  ) {
    throw new Error('SSH_KEY_FORMAT_UNSUPPORTED');
  }
}
