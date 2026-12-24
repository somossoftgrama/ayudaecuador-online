import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptionEnabled, isSealed, needsSealing, seal, unseal, UnreadableFileError } from './atRest.ts';

/**
 * Persistencia durable mínima para los almacenes que hoy viven en memoria.
 *
 * Cada almacén guarda una instantánea JSON en `PERSISTENCE_DIR` (por defecto
 * `.data` en el directorio de trabajo). La escritura es atómica (archivo
 * temporal + fsync + rename) y un lock de escritor único con latido evita que
 * dos procesos pisen los mismos snapshots. En pruebas la persistencia se
 * desactiva salvo que `PERSISTENCE_DIR` se pase explícitamente.
 *
 * Con LOPDP_HMAC_KEY los archivos se guardan cifrados. La versión anterior de la app no sabe leerlos, así
 * que se empieza a cifrar pasados unos minutos del arranque: si el despliegue falla, se puede volver atrás.
 */

const SNAPSHOT_VERSION = 1;
const LOCK_FILENAME = '.persistence.lock';
const ERROR_LOG_INTERVAL_MS = 60_000;
const MAX_LOCK_ATTEMPTS = 4;
const STALE_EMPTY_LOCK_MS = 5_000;

function readMsEnv(name: string, fallback: number, min: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
}

const LOCK_HEARTBEAT_MS = readMsEnv('PERSISTENCE_LOCK_HEARTBEAT_MS', 5_000, 100);
const LOCK_TTL_MS = Math.max(readMsEnv('PERSISTENCE_LOCK_TTL_MS', 20_000, 200), LOCK_HEARTBEAT_MS * 2);

export const SEAL_DELAY_MS = Number(process.env.SEAL_DELAY_MS ?? 10 * 60_000);

/** Almacenes que se leen con loadPersisted. La bandeja de avisos lee y cifra su archivo por su cuenta. */
const managed = new Set<string>();
const loadedSnapshotSavedAt = new Map<string, string>();
const discardedQueues = new Map<string, Array<{ reason: string; raw: unknown; hash: string }>>();

interface SnapshotEnvelope<T> {
  version: number;
  saved_at: string;
  data: T;
}

interface LockMetadata {
  version: number;
  pid: number;
  hostname: string;
  token: string;
  acquired_at: string;
}

class PersistenceLockHeldError extends Error {}

class PersistenceUnavailableError extends Error {}

export interface PersistenceHealth {
  enabled: boolean;
  lock_held: boolean;
  encryption_enabled: boolean;
  blocked_snapshots: string[];
  last_write_ok: boolean | null;
  last_write_at: string | null;
  last_write_error: string | null;
  last_write_error_at: string | null;
  last_read_error: string | null;
  last_read_error_at: string | null;
}

const heldLocks = new Map<string, string>();
const heartbeatTimers = new Map<string, NodeJS.Timeout>();
const blockedSnapshots = new Map<string, string>();
const lastLoggedAt = new Map<string, number>();

let exitHooksRegistered = false;
let lastWriteOk: boolean | null = null;
let lastWriteAt: string | null = null;
let lastWriteError: string | null = null;
let lastWriteErrorAt: string | null = null;
let lastReadError: string | null = null;
let lastReadErrorAt: string | null = null;

function startsSealed(file: string): boolean {
  try {
    return isSealed(fs.readFileSync(file));
  } catch {
    return false;
  }
}

function resolvePersistenceDir(): string | null {
  if (process.env.PERSISTENCE_DISABLED === '1') return null;
  const configured = process.env.PERSISTENCE_DIR?.trim();
  if (configured) return path.resolve(configured);
  if (process.env.NODE_ENV === 'test') return null;
  return path.resolve(process.cwd(), '.data');
}

export function isPersistenceEnabled(): boolean {
  return resolvePersistenceDir() !== null;
}

function logPersistenceError(key: string, message: string, error?: unknown): void {
  const now = Date.now();
  const previous = lastLoggedAt.get(key) ?? 0;
  if (now - previous < ERROR_LOG_INTERVAL_MS) return;
  lastLoggedAt.set(key, now);
  if (error !== undefined) console.error(message, error);
  else console.error(message);
}

function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // Si Atomics no está disponible, el reintento sigue sin espera.
  }
}

function readLockMetadata(lockPath: string): LockMetadata | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<LockMetadata>;
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.pid === 'number' &&
      Number.isInteger(parsed.pid) &&
      parsed.pid > 0 &&
      typeof parsed.hostname === 'string' &&
      typeof parsed.token === 'string' &&
      typeof parsed.acquired_at === 'string'
    ) {
      return parsed as LockMetadata;
    }
    return null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Un lock es abandonado si su latido supera el TTL. En el mismo host además se
 * puede detectar antes un proceso muerto o un PID reciclado por este proceso.
 */
function isLockStale(lockPath: string): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(lockPath);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }

  const age = Date.now() - stat.mtimeMs;
  if (age > LOCK_TTL_MS) return true;

  const metadata = readLockMetadata(lockPath);
  if (!metadata) return age > Math.min(LOCK_TTL_MS, STALE_EMPTY_LOCK_MS);

  if (metadata.hostname === os.hostname()) {
    // Si el PID guardado es el de este mismo proceso no puede ser otro dueño
    // vivo: es un PID reciclado tras un reinicio (típico PID 1 en contenedores).
    if (metadata.pid === process.pid) return true;
    if (!isProcessAlive(metadata.pid)) return true;
  }
  return false;
}

function releaseLocksOnExit(): void {
  releasePersistenceLocks();
}

function registerExitHooks(): void {
  if (exitHooksRegistered) return;
  exitHooksRegistered = true;
  process.once('exit', releaseLocksOnExit);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const handler = () => {
      releasePersistenceLocks();
      process.removeListener(signal, handler);
      process.kill(process.pid, signal);
    };
    process.once(signal, handler);
  }
}

export function releasePersistenceLocks(): void {
  for (const [dir, token] of heldLocks) {
    const timer = heartbeatTimers.get(dir);
    if (timer) clearInterval(timer);
    const lockPath = path.join(dir, LOCK_FILENAME);
    try {
      const metadata = readLockMetadata(lockPath);
      if (metadata?.token === token) fs.unlinkSync(lockPath);
    } catch {
      // El lock ya no existe o no se puede borrar; no es fatal.
    }
  }
  heldLocks.clear();
  heartbeatTimers.clear();
}

function markLockLost(dir: string, token: string): void {
  if (heldLocks.get(dir) !== token) return;
  heldLocks.delete(dir);
  const timer = heartbeatTimers.get(dir);
  if (timer) clearInterval(timer);
  heartbeatTimers.delete(dir);
  console.error(`[persistencia] Se perdió el lock de ${dir}; otra instancia pudo tomarlo.`);
}

function startLockHeartbeat(dir: string, token: string): void {
  const lockPath = path.join(dir, LOCK_FILENAME);
  const timer = setInterval(() => {
    try {
      const metadata = readLockMetadata(lockPath);
      if (!metadata || metadata.token !== token) {
        markLockLost(dir, token);
        return;
      }
      const now = new Date();
      fs.utimesSync(lockPath, now, now);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') markLockLost(dir, token);
      else logPersistenceError(`heartbeat:${dir}`, `[persistencia] No se pudo renovar el lock de ${dir}.`, error);
    }
  }, LOCK_HEARTBEAT_MS);
  timer.unref();
  heartbeatTimers.set(dir, timer);
}

function acquireLock(dir: string): void {
  if (heldLocks.has(dir)) return;

  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      logPersistenceError(`chmod:${dir}`, `[persistencia] No se pudieron ajustar los permisos de ${dir} a 0700.`);
    }
  } catch (error) {
    throw new PersistenceUnavailableError(
      `[persistencia] No se puede crear el directorio ${dir}. Define PERSISTENCE_DIR a una ruta escribible o PERSISTENCE_DISABLED=1.`,
      { cause: error }
    );
  }

  const lockPath = path.join(dir, LOCK_FILENAME);
  for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt += 1) {
    if (fs.existsSync(lockPath) && isLockStale(lockPath)) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Otro proceso puede haberlo limpiado al mismo tiempo.
      }
    }

    try {
      const token = crypto.randomBytes(16).toString('hex');
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        const metadata: LockMetadata = {
          version: 1,
          pid: process.pid,
          hostname: os.hostname(),
          token,
          acquired_at: new Date().toISOString(),
        };
        fs.writeFileSync(fd, JSON.stringify(metadata), { encoding: 'utf8' });
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      heldLocks.set(dir, token);
      startLockHeartbeat(dir, token);
      registerExitHooks();
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw new PersistenceUnavailableError(
          `[persistencia] No se pudo crear el lock ${lockPath}. Verifica permisos del directorio.`,
          { cause: error }
        );
      }
      if (isLockStale(lockPath)) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // Reintentamos; si persiste, se informa abajo.
        }
      }
      if (attempt < MAX_LOCK_ATTEMPTS - 1) {
        sleepSync(50);
        continue;
      }
      const holder = readLockMetadata(lockPath);
      const holderLabel = holder
        ? `el proceso ${holder.pid} en ${holder.hostname}`
        : 'otro proceso';
      throw new PersistenceLockHeldError(
        `[persistencia] ${dir} está en uso por ${holderLabel}. Si ese proceso terminó, el candado se libera en ${Math.ceil(LOCK_TTL_MS / 1000)} s.`
      );
    }
  }
}

function ensurePersistenceLock(): string | null {
  const dir = resolvePersistenceDir();
  if (!dir) return null;
  acquireLock(dir);
  return dir;
}

export function getPersistenceDir(): string | null {
  return resolvePersistenceDir();
}

export function getPersistenceHealth(): PersistenceHealth {
  return {
    enabled: isPersistenceEnabled(),
    lock_held: heldLocks.size > 0,
    encryption_enabled: encryptionEnabled,
    blocked_snapshots: Array.from(blockedSnapshots.keys()).sort(),
    last_write_ok: lastWriteOk,
    last_write_at: lastWriteAt,
    last_write_error: lastWriteError,
    last_write_error_at: lastWriteErrorAt,
    last_read_error: lastReadError,
    last_read_error_at: lastReadErrorAt,
  };
}

export type PersistenceStatus = 'ok' | 'degradado';

/** Estado público, sin detalles de almacenes ni cifrado. */
export function getPersistenceStatus(): PersistenceStatus {
  if (!isPersistenceEnabled()) return 'ok';
  if (blockedSnapshots.size > 0 || lastWriteOk === false || lastReadError !== null) return 'degradado';
  if (heldLocks.size === 0) return 'degradado';
  return 'ok';
}

/** Fecha `saved_at` del último sobre cargado para un almacén (null si no se cargó). */
export function getLoadedSnapshotSavedAt(name: string): string | null {
  return loadedSnapshotSavedAt.get(name) ?? null;
}

function recordReadError(code: string, message: string, error: unknown): void {
  lastReadError = code;
  lastReadErrorAt = new Date().toISOString();
  logPersistenceError(`read:${code}`, message, error);
}

function recordWriteFailure(code: string, message: string, error?: unknown): void {
  lastWriteOk = false;
  lastWriteError = code;
  lastWriteErrorAt = new Date().toISOString();
  logPersistenceError(`write:${code}`, message, error);
}

export function loadPersisted<T>(name: string): T | null {
  let dir: string | null;
  try {
    dir = ensurePersistenceLock();
  } catch (error) {
    // Un directorio mal configurado no debe tumbar el servicio de emergencia:
    // el almacén arranca con sus seeds y la salud expone el fallo. Si el lock
    // pertenece a otro proceso vivo sí se detiene el arranque.
    if (error instanceof PersistenceLockHeldError) throw error;
    recordReadError('LOCK_UNAVAILABLE', `[persistencia] No se pudo preparar la persistencia para ${name}.`, error);
    return null;
  }
  if (!dir) return null;

  managed.add(name);
  const file = path.join(dir, `${name}.json`);
  let raw: string;
  try {
    raw = unseal(`${name}.json`, fs.readFileSync(file)).toString('utf8');
  } catch (error) {
    if (error instanceof UnreadableFileError) {
      const kept = `${file}.otra-clave-${Date.now()}`;
      console.error(`[persistencia] ${error.message} Se conserva en ${kept}: con la clave correcta, devuélvele su nombre.`);
      // Si no se puede apartar, es mejor no arrancar que escribir encima de datos que aún se pueden recuperar.
      fs.renameSync(file, kept);
      blockedSnapshots.delete(name);
      return null;
    }
    const code = (error as NodeJS.ErrnoException).code || 'READ_ERROR';
    if (code === 'ENOENT') {
      blockedSnapshots.delete(name);
      return null;
    }
    blockedSnapshots.set(name, code);
    recordReadError(code, `[persistencia] No se pudo leer ${file} (${code}); no se sobrescribirá ese snapshot.`, error);
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<SnapshotEnvelope<T>>;
    if (!parsed || parsed.version !== SNAPSHOT_VERSION || parsed.data === undefined) {
      const versionLabel =
        parsed && typeof parsed.version === 'number' ? `v${parsed.version}` : 'desconocida';
      const target = `${file}.unsupported-${versionLabel}-${Date.now()}`;
      try {
        fs.renameSync(file, target);
        blockedSnapshots.delete(name);
        logPersistenceError(
          `version:${versionLabel}`,
          `[persistencia] ${file} tiene una versión ${versionLabel} no soportada; se preservó y se ignoró.`
        );
      } catch (renameError) {
        blockedSnapshots.set(name, 'UNSUPPORTED_VERSION');
        recordReadError(
          'UNSUPPORTED_VERSION',
          `[persistencia] ${file} tiene una versión ${versionLabel} no soportada y no se pudo preservar; no se sobrescribirá.`,
          renameError
        );
      }
      return null;
    }
    if (typeof parsed.saved_at === 'string') loadedSnapshotSavedAt.set(name, parsed.saved_at);
    blockedSnapshots.delete(name);
    return parsed.data;
  } catch (error) {
    const target = `${file}.corrupt-${Date.now()}`;
    try {
      fs.renameSync(file, target);
      blockedSnapshots.delete(name);
      recordReadError(
        'CORRUPT_JSON',
        `[persistencia] ${file} está dañado; se renombró a ${target} y se ignoró.`,
        error
      );
    } catch (renameError) {
      blockedSnapshots.set(name, 'CORRUPT_JSON');
      recordReadError(
        'CORRUPT_JSON',
        `[persistencia] ${file} está dañado y no se pudo renombrar; no se sobrescribirá.`,
        renameError
      );
    }
    return null;
  }
}

function hashDiscardedEntry(reason: string, raw: unknown): string {
  let serialized: string;
  try {
    serialized = JSON.stringify({ reason, raw });
  } catch {
    serialized = `${reason}:${String(raw)}`;
  }
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

/** Guarda en cola un registro que la hidratación no pudo conservar. Se escribe antes de sobrescribir. */
export function recordDiscarded(name: string, raw: unknown, reason: string): void {
  if (!isPersistenceEnabled()) return;
  const entries = discardedQueues.get(name) ?? [];
  const hash = hashDiscardedEntry(reason, raw);
  if (!entries.some((entry) => entry.hash === hash)) {
    entries.push({ reason, raw, hash });
    discardedQueues.set(name, entries);
  }
}

interface DiscardedArchive {
  version: number;
  store: string;
  saved_at: string;
  entries: Array<{ reason: string; raw: unknown }>;
}

export function flushDiscarded(name: string): boolean {
  const queue = discardedQueues.get(name);
  if (!queue || queue.length === 0) return true;

  let dir: string | null;
  try {
    dir = ensurePersistenceLock();
  } catch (error) {
    recordWriteFailure('DISCARD_BACKUP_FAILED', `[persistencia] No se archivaron los descartados de ${name}: no se pudo asegurar el lock.`, error);
    return false;
  }
  if (!dir) return true;

  const day = new Date().toISOString().slice(0, 10);
  const archiveName = `${name}.descartados-${day}.json`;
  const archivePath = path.join(dir, archiveName);
  const entriesByHash = new Map<string, { reason: string; raw: unknown; hash: string }>();

  try {
    if (fs.existsSync(archivePath)) {
      const decoded = unseal(archiveName, fs.readFileSync(archivePath)).toString('utf8');
      const parsed = JSON.parse(decoded) as Partial<DiscardedArchive>;
      if (
        !parsed ||
        parsed.version !== 1 ||
        !Array.isArray(parsed.entries) ||
        parsed.entries.some((entry) => !entry || typeof entry.reason !== 'string' || !('raw' in entry))
      ) {
        throw new Error('archivo de descartados con forma inválida');
      }
      for (const entry of parsed.entries) {
        const hash = hashDiscardedEntry(entry.reason, entry.raw);
        entriesByHash.set(hash, { reason: entry.reason, raw: entry.raw, hash });
      }
    }
  } catch (error) {
    recordWriteFailure(
      'DISCARD_BACKUP_FAILED',
      `[persistencia] No se pudo leer ${archivePath} para anexar descartados de ${name}; no se sobrescribirá.`,
      error
    );
    return false;
  }

  const before = entriesByHash.size;
  for (const entry of queue) {
    if (!entriesByHash.has(entry.hash)) entriesByHash.set(entry.hash, entry);
  }
  if (entriesByHash.size === before && fs.existsSync(archivePath)) {
    discardedQueues.delete(name);
    return true;
  }

  const archive: DiscardedArchive = {
    version: 1,
    store: name,
    saved_at: new Date().toISOString(),
    entries: Array.from(entriesByHash.values()).map(({ reason, raw }) => ({ reason, raw })),
  };
  const plain = Buffer.from(JSON.stringify(archive));
  const output = encryptionEnabled ? seal(archiveName, plain) : plain;
  const tmp = path.join(dir, `${name}.descartados.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileFsync(tmp, output);
    fs.renameSync(tmp, archivePath);
    fsyncDir(dir);
    discardedQueues.delete(name);
    console.warn(`[persistencia] ${name}: ${queue.length} registro(s) descartado(s) se guardaron en ${archivePath}.`);
    return true;
  } catch (error) {
    recordWriteFailure(
      'DISCARD_BACKUP_FAILED',
      `[persistencia] No se pudo escribir ${archivePath}; no se sobrescribirá el snapshot de ${name}.`,
      error
    );
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Nada que limpiar.
    }
    return false;
  }
}

export interface HydrationSummary {
  store: string;
  kept: number;
  discarded: number;
  repaired?: number;
  reasons?: Record<string, number>;
}

export function logHydrationSummary(summary: HydrationSummary): void {
  if (summary.discarded === 0 && !(summary.repaired && summary.repaired > 0)) return;
  const reasons = summary.reasons
    ? ` (${Object.entries(summary.reasons).map(([reason, count]) => `${reason}=${count}`).join(', ')})`
    : '';
  const repaired = summary.repaired ? `, ${summary.repaired} reparado(s)` : '';
  console.warn(`[persistencia] ${summary.store}: ${summary.kept} conservado(s), ${summary.discarded} descartado(s)${reasons}${repaired}.`);
}

/** Devuelve el primer texto de fecha parseable; sirve para reparar fechas secundarias. */
export function firstValidDate(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (trimmed && Number.isFinite(Date.parse(trimmed))) return trimmed;
  }
  return null;
}

function writeFileFsync(file: string, data: Buffer): void {
  const fd = fs.openSync(file, 'w', 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function fsyncDir(dir: string): void {
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    // fsync del directorio no está disponible en todos los sistemas.
  }
}

export function savePersisted<T>(name: string, data: T): boolean {
  let dir: string | null;
  try {
    dir = ensurePersistenceLock();
  } catch (error) {
    recordWriteFailure('LOCK_UNAVAILABLE', `[persistencia] No se guardó ${name}: no se pudo asegurar el lock del directorio.`, error);
    return false;
  }
  if (!dir) return true;

  if (blockedSnapshots.has(name)) {
    const blockedBy = blockedSnapshots.get(name) || 'READ_ERROR';
    recordWriteFailure(
      `BLOCKED_${blockedBy}`,
      `[persistencia] No se guardó ${name}: una lectura previa falló (${blockedBy}) y se evita sobrescribir.`
    );
    return false;
  }

  if (!flushDiscarded(name)) {
    recordWriteFailure(
      'DISCARD_BACKUP_FAILED',
      `[persistencia] No se guardó ${name}: no se pudieron archivar antes los registros descartados.`
    );
    return false;
  }

  const file = path.join(dir, `${name}.json`);
  const tmp = path.join(dir, `${name}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    const envelope: SnapshotEnvelope<T> = {
      version: SNAPSHOT_VERSION,
      saved_at: new Date().toISOString(),
      data,
    };
    const plain = Buffer.from(JSON.stringify(envelope));
    const sealNow = managed.has(name) && encryptionEnabled && (process.uptime() * 1000 >= SEAL_DELAY_MS || startsSealed(file));
    writeFileFsync(tmp, sealNow ? seal(`${name}.json`, plain) : plain);
    fs.renameSync(tmp, file);
    fsyncDir(dir);
    lastWriteOk = true;
    lastWriteAt = new Date().toISOString();
    lastWriteError = null;
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code || 'WRITE_ERROR';
    recordWriteFailure(
      code,
      `[persistencia] No se pudo guardar ${file}. El servidor sigue en memoria pero el dato no quedó en disco.`,
      error
    );
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Nada que limpiar.
    }
    return false;
  }
}

/** Cifra las instantáneas que siguen en claro o con una clave anterior. Devuelve cuántas cambió. */
export function sealPersisted(): number {
  let dir: string | null;
  try {
    dir = ensurePersistenceLock();
  } catch (error) {
    logPersistenceError('seal:lock', '[persistencia] No se pudo cifrar: el lock del directorio no está disponible.', error);
    return 0;
  }
  if (!dir || !encryptionEnabled) return 0;
  let changed = 0;
  for (const name of managed) {
    const file = path.join(dir, `${name}.json`);
    const tmp = path.join(dir, `${name}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
      const raw = fs.readFileSync(file);
      if (!needsSealing(raw)) continue;
      writeFileFsync(tmp, seal(`${name}.json`, unseal(`${name}.json`, raw)));
      fs.renameSync(tmp, file);
      fsyncDir(dir);
      changed += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`[persistencia] No se pudo cifrar ${file}:`, error);
      }
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // Nada que limpiar.
      }
    }
  }
  return changed;
}

/**
 * Devuelve la lista guardada y le agrega los seeds nuevos que todavía no
 * existan. Así las actualizaciones de código pueden añadir datos base sin
 * perder los cambios de estado que ya estaban en disco.
 */
export function mergeSavedWithSeeds<T extends { id: string }>(
  seeds: T[],
  saved: T[] | null | undefined
): T[] {
  if (!Array.isArray(saved) || saved.length === 0) return [...seeds];
  const savedIds = new Set(saved.map((item) => item.id));
  return [...saved, ...seeds.filter((seed) => !savedIds.has(seed.id))];
}

/**
 * Un dato base que nadie del equipo tocó se cambia por su versión nueva del código.
 * Si alguien lo editó, manda lo que hizo esa persona.
 */
export function refreshUntouched<T extends { id: string; created_at: string; updated_at: string }>(seeds: T[], saved: T[]): T[] {
  const byId = new Map(seeds.map((seed) => [seed.id, seed]));
  return saved.map((item) => {
    const seed = byId.get(item.id);
    return seed && item.updated_at === item.created_at && Date.parse(seed.updated_at) > Date.parse(item.updated_at) ? seed : item;
  });
}
