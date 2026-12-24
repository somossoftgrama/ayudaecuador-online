import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('los descartados se archivan antes de guardar y un fallo de archivo bloquea el snapshot', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-discarded-'));
  const previousDir = process.env.PERSISTENCE_DIR;
  const previousDisabled = process.env.PERSISTENCE_DISABLED;
  process.env.PERSISTENCE_DIR = dir;
  delete process.env.PERSISTENCE_DISABLED;
  try {
    const mod = (await import(new URL('../server/persistence.ts?caso=discarded', import.meta.url).href)) as typeof import('../server/persistence.ts');
    const archiveName = `demo.descartados-${new Date().toISOString().slice(0, 10)}.json`;
    const archivePath = path.join(dir, archiveName);
    const snapshotPath = path.join(dir, 'demo.json');

    // Un directorio con el nombre del archivo de descartados simula un fallo de archivo.
    fs.mkdirSync(archivePath);
    mod.recordDiscarded('demo', { id: 'malo-1', detalle: 'se conserva el raw' }, 'invalido');
    assert.equal(mod.savePersisted('demo', { ok: false }), false);
    assert.equal(fs.existsSync(snapshotPath), false, 'no debe escribirse el snapshot si falla el archivo de descartados');
    assert.equal(mod.getPersistenceHealth().last_write_error, 'DISCARD_BACKUP_FAILED');

    fs.rmdirSync(archivePath);
    assert.equal(mod.savePersisted('demo', { ok: true }), true);
    assert.equal(fs.existsSync(snapshotPath), true);
    const archive = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
    assert.equal(archive.version, 1);
    assert.equal(archive.store, 'demo');
    assert.equal(archive.entries.length, 1);
    assert.equal(archive.entries[0].reason, 'invalido');
    assert.deepEqual(archive.entries[0].raw, { id: 'malo-1', detalle: 'se conserva el raw' });

    // Un segundo guardado no vuelve a duplicar la entrada del mismo archivo del día.
    mod.recordDiscarded('demo', { id: 'malo-1', detalle: 'se conserva el raw' }, 'invalido');
    assert.equal(mod.savePersisted('demo', { ok: true, segundo: true }), true);
    const archiveAgain = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
    assert.equal(archiveAgain.entries.length, 1);
    mod.releasePersistenceLocks();
  } finally {
    if (previousDir === undefined) delete process.env.PERSISTENCE_DIR;
    else process.env.PERSISTENCE_DIR = previousDir;
    if (previousDisabled === undefined) delete process.env.PERSISTENCE_DISABLED;
    else process.env.PERSISTENCE_DISABLED = previousDisabled;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
