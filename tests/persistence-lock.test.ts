import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type * as PersistenceModule from '../server/persistence.ts';

/**
 * Pruebas del lock de escritor único de la persistencia.
 *
 * Los tiempos (latido y TTL) se leen al importar el módulo, así que cada
 * configuración se carga como una instancia distinta del módulo mediante un
 * query en la URL. Cada prueba usa su propio directorio mkdtemp y libera sus
 * locks y timers en finally.
 */

type PersistenceApi = typeof PersistenceModule;

async function loadPersistence(tag: string, env: Record<string, string>): Promise<PersistenceApi> {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const url = new URL(`../server/persistence.ts?caso=${tag}`, import.meta.url);
    return (await import(url.href)) as PersistenceApi;
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// Instancia A: latido 100 ms y TTL 200 ms (el mínimo permitido).
const A = await loadPersistence('latido-corto', {
  PERSISTENCE_LOCK_HEARTBEAT_MS: '100',
  PERSISTENCE_LOCK_TTL_MS: '200',
});

// Instancia B: latido 600 ms y TTL pedido 200 ms; el TTL efectivo se eleva a 1200 ms.
const B = await loadPersistence('ttl-minimo', {
  PERSISTENCE_LOCK_HEARTBEAT_MS: '600',
  PERSISTENCE_LOCK_TTL_MS: '200',
});

const LOCK_NAME = '.persistence.lock';

function tempDir(tag: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ayudaec-lock-${tag}-`));
}

function usePersistenceDir(dir: string): () => void {
  const previousDir = process.env.PERSISTENCE_DIR;
  const previousDisabled = process.env.PERSISTENCE_DISABLED;
  process.env.PERSISTENCE_DIR = dir;
  delete process.env.PERSISTENCE_DISABLED;
  return () => {
    if (previousDir === undefined) delete process.env.PERSISTENCE_DIR;
    else process.env.PERSISTENCE_DIR = previousDir;
    if (previousDisabled === undefined) delete process.env.PERSISTENCE_DISABLED;
    else process.env.PERSISTENCE_DISABLED = previousDisabled;
  };
}

function lockPath(dir: string): string {
  return path.join(dir, LOCK_NAME);
}

function readLock(dir: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(lockPath(dir), 'utf8')) as Record<string, unknown>;
}

function writeLock(dir: string, metadata: Record<string, unknown>): void {
  fs.writeFileSync(lockPath(dir), JSON.stringify(metadata), 'utf8');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(check: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await sleep(25);
  }
  assert.fail(`tiempo agotado esperando ${label}`);
}

async function withoutConsoleError<T>(fn: () => Promise<T> | T): Promise<{ result: T; logged: string[] }> {
  const original = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    return { result: await fn(), logged };
  } finally {
    console.error = original;
  }
}

async function startSleeper(): Promise<{ pid: number; stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(child, 'spawn');
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  };
  return { pid: child.pid!, stop };
}

test('adquiere el lock con metadata, lo renueva con el latido y lo libera', async () => {
  const dir = tempDir('latido');
  const restoreEnv = usePersistenceDir(dir);
  try {
    const initial = A.getPersistenceHealth();
    assert.equal(initial.enabled, true);
    assert.equal(initial.lock_held, false);
    assert.deepEqual(initial.blocked_snapshots, []);
    assert.equal(initial.last_write_ok, null);

    assert.equal(A.loadPersisted('vacio'), null);
    const metadata = readLock(dir);
    assert.equal(metadata.version, 1);
    assert.equal(metadata.pid, process.pid);
    assert.equal(metadata.hostname, os.hostname());
    assert.match(String(metadata.token), /^[0-9a-f]{32}$/);
    assert.ok(Number.isFinite(Date.parse(String(metadata.acquired_at))));
    assert.equal(A.getPersistenceHealth().lock_held, true);

    const mtimeBefore = fs.statSync(lockPath(dir)).mtimeMs;
    const tokenBefore = metadata.token;
    assert.equal(A.savePersisted('demo', { n: 1, texto: 'hola' }), true);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'demo.json'), 'utf8'));
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.data, { n: 1, texto: 'hola' });
    assert.ok(Number.isFinite(Date.parse(stored.saved_at)));
    assert.deepEqual(A.loadPersisted('demo'), { n: 1, texto: 'hola' });

    const written = A.getPersistenceHealth();
    assert.equal(written.last_write_ok, true);
    assert.equal(written.last_write_error, null);
    assert.ok(Number.isFinite(Date.parse(String(written.last_write_at))));

    await waitUntil(
      () => fs.statSync(lockPath(dir)).mtimeMs > mtimeBefore,
      2000,
      'que el latido renueve el mtime del lock'
    );
    const renewed = readLock(dir);
    assert.equal(renewed.token, tokenBefore, 'el latido no debe cambiar de dueño');
    assert.equal(renewed.pid, process.pid);
    assert.equal(A.getPersistenceHealth().lock_held, true);

    A.releasePersistenceLocks();
    assert.equal(fs.existsSync(lockPath(dir)), false);
    assert.equal(A.getPersistenceHealth().lock_held, false);
    A.releasePersistenceLocks();

    // Tras liberar se puede volver a tomar el lock, con un token nuevo.
    assert.deepEqual(A.loadPersisted('demo'), { n: 1, texto: 'hola' });
    const reacquired = readLock(dir);
    assert.notEqual(reacquired.token, tokenBefore);
  } finally {
    A.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('el latido detecta que otro tomó el lock y la liberación no borra el ajeno', async () => {
  const dir = tempDir('ajeno');
  const restoreEnv = usePersistenceDir(dir);
  const sleeper = await startSleeper();
  try {
    assert.equal(A.loadPersisted('x'), null);
    const ours = readLock(dir);

    const foreign = {
      version: 1,
      pid: sleeper.pid,
      hostname: os.hostname(),
      token: 'token-ajeno',
      acquired_at: new Date().toISOString(),
    };
    writeLock(dir, foreign);

    const { logged } = await withoutConsoleError(async () => {
      await waitUntil(
        () => A.getPersistenceHealth().lock_held === false,
        2500,
        'que el latido detecte el lock ajeno'
      );
    });
    assert.ok(
      logged.some((line) => line.includes('Se perdió el lock')),
      `debe registrar la pérdida del lock: ${JSON.stringify(logged)}`
    );
    assert.equal(readLock(dir).token, 'token-ajeno', 'el latido no debe pisar el lock ajeno');
    assert.notEqual(ours.token, 'token-ajeno');

    A.releasePersistenceLocks();
    assert.equal(fs.existsSync(lockPath(dir)), true, 'no debe borrar un lock que ya no es suyo');
    assert.equal(readLock(dir).token, 'token-ajeno');
    assert.equal(A.getPersistenceHealth().lock_held, false);
  } finally {
    await sleeper.stop();
    A.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('salud registra errores de lectura y bloquea la sobrescritura del snapshot afectado', async () => {
  const dir = tempDir('salud');
  const restoreEnv = usePersistenceDir(dir);
  try {
    const corruptFile = path.join(dir, 'danado.json');
    fs.writeFileSync(corruptFile, '{"version":1,"data":', 'utf8');

    await withoutConsoleError(() => {
      assert.equal(A.loadPersisted('danado'), null);
    });
    assert.equal(fs.existsSync(corruptFile), false);
    assert.equal(
      fs.readdirSync(dir).filter((name) => name.startsWith('danado.json.corrupt-')).length,
      1
    );
    let health = A.getPersistenceHealth();
    assert.equal(health.last_read_error, 'CORRUPT_JSON');
    assert.ok(Number.isFinite(Date.parse(String(health.last_read_error_at))));
    assert.deepEqual(health.blocked_snapshots, [], 'un JSON dañado apartado no bloquea el nombre');

    fs.writeFileSync(
      path.join(dir, 'futuro.json'),
      JSON.stringify({ version: 99, saved_at: new Date().toISOString(), data: {} }),
      'utf8'
    );
    await withoutConsoleError(() => {
      assert.equal(A.loadPersisted('futuro'), null);
    });
    assert.equal(
      fs.readdirSync(dir).some((name) => /^futuro\.json\.unsupported-v99-/.test(name)),
      true
    );
    assert.deepEqual(A.getPersistenceHealth().blocked_snapshots, []);

    // Un directorio con nombre de snapshot provoca un error de lectura que no se puede apartar.
    const unreadableFile = path.join(dir, 'directorio.json');
    fs.mkdirSync(unreadableFile);
    await withoutConsoleError(() => {
      assert.equal(A.loadPersisted('directorio'), null);
    });
    health = A.getPersistenceHealth();
    assert.deepEqual(health.blocked_snapshots, ['directorio']);
    assert.equal(health.last_read_error, 'EISDIR');
    assert.ok(Number.isFinite(Date.parse(String(health.last_read_error_at))));
    assert.equal(fs.existsSync(unreadableFile), true, 'no debe renombrar lo que no pudo leer');

    await withoutConsoleError(() => {
      assert.equal(A.savePersisted('directorio', { intento: 1 }), false);
    });
    health = A.getPersistenceHealth();
    assert.equal(health.last_write_ok, false);
    assert.equal(health.last_write_error, 'BLOCKED_EISDIR');
    assert.ok(Number.isFinite(Date.parse(String(health.last_write_error_at))));

    // Otro snapshot distinto se sigue guardando y leyendo con normalidad.
    assert.equal(A.savePersisted('sano', { ok: true }), true);
    health = A.getPersistenceHealth();
    assert.equal(health.last_write_ok, true);
    assert.equal(health.last_write_error, null);
    assert.equal(health.lock_held, true);
    assert.deepEqual(A.loadPersisted('sano'), { ok: true });
  } finally {
    A.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('respeta PERSISTENCE_DISABLED y registra el fallo al no poder crear el directorio', async () => {
  const root = tempDir('directorio');
  const restoreEnv = usePersistenceDir(path.join(root, 'datos'));
  try {
    process.env.PERSISTENCE_DISABLED = '1';
    assert.equal(A.getPersistenceHealth().enabled, false);
    assert.equal(A.loadPersisted('x'), null);
    assert.equal(A.savePersisted('x', { a: 1 }), true);
    assert.equal(fs.existsSync(path.join(root, 'datos', LOCK_NAME)), false);

    delete process.env.PERSISTENCE_DISABLED;
    const archivo = path.join(root, 'archivo');
    fs.writeFileSync(archivo, 'no es una carpeta', 'utf8');
    process.env.PERSISTENCE_DIR = path.join(archivo, 'sub');

    assert.equal(A.loadPersisted('x'), null, 'un directorio inválido no tumba el servicio');
    assert.equal(A.getPersistenceHealth().last_read_error, 'LOCK_UNAVAILABLE');
    const { logged } = await withoutConsoleError(() => {
      assert.equal(A.savePersisted('x', { a: 1 }), false);
    });
    assert.ok(
      logged.some((line) => line.includes('No se guardó x')),
      `debe registrar el fallo de escritura: ${JSON.stringify(logged)}`
    );
    const health = A.getPersistenceHealth();
    assert.equal(health.enabled, true);
    assert.equal(health.lock_held, false);
    assert.equal(health.last_write_ok, false);
    assert.equal(health.last_write_error, 'LOCK_UNAVAILABLE');
    assert.ok(Number.isFinite(Date.parse(String(health.last_write_error_at))));
  } finally {
    A.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('un lock de proceso vivo bloquea y se puede tomar cuando el proceso muere', async () => {
  const dir = tempDir('vivo');
  const restoreEnv = usePersistenceDir(dir);
  const sleeper = await startSleeper();
  try {
    B.releasePersistenceLocks();
    writeLock(dir, {
      version: 1,
      pid: sleeper.pid,
      hostname: os.hostname(),
      token: 'externo',
      acquired_at: new Date().toISOString(),
    });

    // TTL pedido 200 ms con latido 600 ms: el TTL efectivo es 1200 ms (aviso de 2 s).
    assert.throws(
      () => B.loadPersisted('x'),
      (error: unknown) => {
        const message = (error as Error).message;
        assert.ok(
          message.includes(`el proceso ${sleeper.pid} en ${os.hostname()}`),
          `mensaje inesperado: ${message}`
        );
        assert.match(message, /se libera en 2 s/);
        return true;
      }
    );
    assert.equal(readLock(dir).token, 'externo');
    assert.equal(B.getPersistenceHealth().lock_held, false);

    await sleeper.stop();
    assert.equal(B.loadPersisted('x'), null, 'un PID muerto se considera lock abandonado');
    const taken = readLock(dir);
    assert.notEqual(taken.token, 'externo');
    assert.equal(taken.pid, process.pid);
    assert.equal(taken.hostname, os.hostname());
    assert.equal(B.getPersistenceHealth().lock_held, true);
  } finally {
    await sleeper.stop();
    B.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detecta PID reciclado, TTL vencido, host ajeno y lock sin metadata', async () => {
  const dir = tempDir('stale');
  const restoreEnv = usePersistenceDir(dir);
  const sleeper = await startSleeper();
  const staleDate = new Date(Date.now() - 60_000);
  try {
    B.releasePersistenceLocks();

    // PID igual al de este proceso con hostname local: solo puede ser un PID reciclado.
    writeLock(dir, {
      version: 1,
      pid: process.pid,
      hostname: os.hostname(),
      token: 'reciclado',
      acquired_at: new Date().toISOString(),
    });
    assert.equal(B.loadPersisted('reciclado'), null);
    const afterRecycled = readLock(dir);
    assert.notEqual(afterRecycled.token, 'reciclado');
    assert.match(String(afterRecycled.token), /^[0-9a-f]{32}$/);
    assert.equal(afterRecycled.pid, process.pid);
    assert.equal(B.getPersistenceHealth().lock_held, true);
    B.releasePersistenceLocks();
    assert.equal(fs.existsSync(lockPath(dir)), false);

    // PID vivo ajeno, pero mtime más viejo que el TTL: expiró.
    writeLock(dir, {
      version: 1,
      pid: sleeper.pid,
      hostname: os.hostname(),
      token: 'vencido',
      acquired_at: staleDate.toISOString(),
    });
    fs.utimesSync(lockPath(dir), staleDate, staleDate);
    assert.equal(B.loadPersisted('vencido'), null);
    const afterExpired = readLock(dir);
    assert.notEqual(afterExpired.token, 'vencido');
    assert.equal(afterExpired.pid, process.pid);
    B.releasePersistenceLocks();

    // Hostname distinto y metadata fresca: no se puede comprobar el PID remoto, sigue bloqueando.
    writeLock(dir, {
      version: 1,
      pid: sleeper.pid,
      hostname: `${os.hostname()}-otro`,
      token: 'remoto',
      acquired_at: new Date().toISOString(),
    });
    assert.throws(
      () => B.loadPersisted('remoto'),
      /está en uso por el proceso/,
      'un lock fresco de otro host no debe robarse'
    );
    assert.equal(readLock(dir).token, 'remoto');
    assert.equal(B.getPersistenceHealth().lock_held, false);
    fs.rmSync(lockPath(dir), { force: true });

    // Contenido inválido y fresco: se reporta como lock de otro proceso.
    writeLock(dir, { roto: true });
    assert.throws(
      () => B.loadPersisted('sin-metadata'),
      /está en uso por otro proceso/,
      'un lock sin metadata fresca no se roba'
    );
    // Contenido inválido y viejo: se considera abandonado.
    fs.utimesSync(lockPath(dir), staleDate, staleDate);
    assert.equal(B.loadPersisted('sin-metadata'), null);
    assert.equal(readLock(dir).pid, process.pid);
    assert.equal(B.getPersistenceHealth().lock_held, true);
  } finally {
    await sleeper.stop();
    B.releasePersistenceLocks();
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
