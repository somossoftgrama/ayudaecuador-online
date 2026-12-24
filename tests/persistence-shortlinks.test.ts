import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_URL = pathToFileURL(path.join(ROOT, 'server', 'shortLinksStore.ts')).href;

function runStoreProcess(
  dataDir: string,
  body: string,
  extraEnv: Record<string, string> = {}
): { data: Record<string, any> | null; stderr: string; stdout: string } {
  const script = `
    const store = await import(${JSON.stringify(STORE_URL)});
    ${body}
  `;
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PERSISTENCE_DIR: dataDir,
      PERSISTENCE_DISABLED: '',
      LOPDP_HMAC_KEY: '',
      ...extraEnv,
    },
    encoding: 'utf8',
    timeout: 25000,
  });
  assert.equal(
    result.status,
    0,
    `el proceso hijo falló (${result.status}):\n${result.stderr}\n${result.stdout}`
  );
  const lines = result.stdout
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    data: lines.length > 0 ? JSON.parse(lines[lines.length - 1]) : null,
    stderr: result.stderr,
    stdout: result.stdout,
  };
}

function runStoreScript(
  dataDir: string,
  body: string,
  extraEnv: Record<string, string> = {}
): Record<string, any> | null {
  return runStoreProcess(dataDir, body, extraEnv).data;
}

function readDiscardedArchive(dataDir: string): Record<string, any> | null {
  const archiveName = fs
    .readdirSync(dataDir)
    .find((name) => name.startsWith('short_links.descartados-') && name.endsWith('.json'));
  if (!archiveName) return null;
  return JSON.parse(fs.readFileSync(path.join(dataDir, archiveName), 'utf8'));
}

function readSnapshot(dataDir: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'short_links.json'), 'utf8'));
}

test('hidrata enlaces cortos válidos y descarta registros corruptos', { timeout: 30000 }, () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-shortlinks-hydrate-'));
  try {
    const now = '2026-12-23T12:00:00.000Z';
    const saved = [
      {
        code: 'ctr-valid',
        kind: 'center',
        target_key: 'Centro Uno',
        label: 'Centro Uno',
        canonical_path: '/#centro-uno',
        external_redir_url: 'https://example.org/redir',
        external_redir_id: 'redir-1',
        status: 'activo',
        scan_count: 7,
        created_by_role: 'coordinator',
        revoked_reason: null,
        created_at: now,
        last_scanned_at: now,
        campo_extra: 'se ignora',
      },
      {
        code: 'lot-revocado',
        kind: 'donation_lot',
        target_key: 'LOTE-9',
        label: 'Lote 9',
        canonical_path: '/#lote-9',
        external_redir_url: null,
        external_redir_id: null,
        status: 'revocado',
        scan_count: 3,
        created_by_role: 'admin',
        revoked_reason: 'admin: prueba',
        created_at: now,
        last_scanned_at: null,
      },
      {
        code: 'ctr-valid',
        kind: 'center',
        target_key: 'Otro',
        label: 'Duplicado distinto',
        canonical_path: '/#centro-duplicado',
        status: 'activo',
        scan_count: 99,
        created_at: now,
      },
      {
        code: 'ctr-valid',
        kind: 'center',
        target_key: 'Centro Uno',
        label: 'Centro Uno',
        canonical_path: '/#centro-uno',
        external_redir_url: 'https://example.org/redir',
        external_redir_id: 'redir-1',
        status: 'activo',
        scan_count: 7,
        created_by_role: 'coordinator',
        revoked_reason: null,
        created_at: now,
        last_scanned_at: now,
        campo_extra: 'se ignora',
      },
      null,
      42,
      { code: '   ', kind: 'center', target_key: 'x', canonical_path: '/#centro-x' },
      { code: 'ctr-kind-malo', kind: 'otro', target_key: 'x', canonical_path: '/#centro-x' },
      { code: 'ctr-target-malo', kind: 'center', target_key: 12, canonical_path: '/#centro-x' },
      { code: 'ctr-path-malo', kind: 'center', target_key: 'x', canonical_path: '/#lote-x' },
      { code: 'ctr-fase2', kind: 'center', target_key: 'y', canonical_path: '/#centro-persona-y' },
      { code: 'ctr-status-malo', kind: 'center', target_key: 'z', canonical_path: '/#centro-z', status: 'raro' },
      {
        code: '  SRC-Normalizado!! ',
        kind: 'source_verification',
        target_key: '  Fuente  ',
        canonical_path: '  /#fuente-abc  ',
        label: '   ',
        scan_count: -9,
        created_by_role: '',
        external_redir_url: 'javascript:alert(1)',
        external_redir_id: 'secreto',
        created_at: 'no-es-fecha',
        last_scanned_at: 'tampoco',
      },
    ];

    const snapshotPath = path.join(dataDir, 'short_links.json');
    const original = JSON.stringify({ version: 1, saved_at: now, data: saved });
    fs.writeFileSync(snapshotPath, original);

    const processResult = runStoreProcess(
      dataDir,
      `
        const links = store.listShortLinks();
        const existing = store.getOrCreateShortLink({
          kind: 'center',
          target_key: 'centro uno',
          label: '',
          canonical_path: '/#centro-uno',
        });
        console.log(JSON.stringify({
          links,
          existingCode: existing.code,
          normalized: store.getShortLink('SRC-NORMALIZADO'),
        }));
      `
    );
    const result = processResult.data;

    assert.ok(result);
    const byCode = new Map<string, Record<string, any>>(
      (result.links as Array<Record<string, any>>).map((link) => [link.code, link])
    );
    assert.deepEqual(
      [...byCode.keys()].sort(),
      ['ctr-valid', 'ctr-valid-2', 'lot-revocado', 'src-normalizado'],
      'un código duplicado con distinto destino se conserva con un código único reasignado'
    );
    assert.equal(result.existingCode, 'ctr-valid', 'el índice por clave debe reconstruirse sin distinguir mayúsculas');

    const centro = byCode.get('ctr-valid')!;
    assert.equal(centro.label, 'Centro Uno', 'el primer registro válido gana ante códigos duplicados');
    assert.equal(centro.scan_count, 7);
    assert.equal(centro.external_redir_url, 'https://example.org/redir');
    assert.equal(centro.external_redir_id, 'redir-1');
    assert.equal('campo_extra' in centro, false, 'los campos desconocidos no deben hidratarse');

    const reasignado = byCode.get('ctr-valid-2')!;
    assert.equal(reasignado.kind, 'center');
    assert.equal(reasignado.target_key, 'Otro');
    assert.equal(reasignado.label, 'Duplicado distinto');
    assert.equal(reasignado.canonical_path, '/#centro-duplicado');
    assert.equal(reasignado.scan_count, 99);

    const lote = byCode.get('lot-revocado')!;
    assert.equal(lote.status, 'revocado');
    assert.equal(lote.revoked_reason, 'admin: prueba');

    const normalizado = result.normalized as Record<string, any>;
    assert.ok(normalizado);
    assert.equal(normalizado.code, 'src-normalizado');
    assert.equal(normalizado.kind, 'source_verification');
    assert.equal(normalizado.target_key, 'Fuente');
    assert.equal(normalizado.canonical_path, '/#fuente-abc');
    assert.equal(normalizado.label, 'src-normalizado');
    assert.equal(normalizado.status, 'activo', 'un estado ausente se normaliza a activo');
    assert.equal(normalizado.scan_count, 0);
    assert.equal(normalizado.created_by_role, 'system');
    assert.equal(normalizado.external_redir_url, null, 'se descartan URLs con esquemas inseguros');
    assert.equal(normalizado.external_redir_id, null);
    assert.equal(normalizado.created_at, now, 'created_at inválido se repara con la fecha del snapshot');
    assert.equal(normalizado.last_scanned_at, now, 'last_scanned_at inválido se repara con firstValidDate');

    const archive = readDiscardedArchive(dataDir);
    assert.ok(archive, 'los registros descartados deben quedar archivados antes de continuar');
    assert.equal(archive.version, 1);
    assert.equal(archive.store, 'short_links');
    const archivedReasons = (archive.entries as Array<Record<string, any>>).map((entry) => entry.reason);
    assert.ok(
      archivedReasons.includes('duplicado_identico'),
      'un duplicado idéntico se conserva una vez y el otro se archiva'
    );
    assert.ok(archivedReasons.some((reason) => reason.startsWith('invalido:')), 'lo inválido se archiva con su motivo');
    assert.equal(archivedReasons.length, 9, 'se archivan 8 registros inválidos y 1 duplicado idéntico');

    assert.match(processResult.stderr, /short_links: 4 conservado\(s\), 9 descartado\(s\)/);
    assert.match(processResult.stderr, /duplicado_identico=1/);
    assert.match(processResult.stderr, /remapeo_codigo=1/, 'el resumen debe registrar el remapeo de código');
    assert.match(processResult.stderr, /3 reparado\(s\)/);

    assert.equal(fs.readFileSync(snapshotPath, 'utf8'), original, 'hidratar no debe reescribir el snapshot');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('agrupa los escaneos con debounce, guarda con flush y también al salir', { timeout: 30000 }, () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-shortlinks-debounce-'));
  try {
    const snapshotPath = path.join(dataDir, 'short_links.json');
    const result = runStoreScript(
      dataDir,
      `
        const fs = await import('node:fs');
        const file = ${JSON.stringify(snapshotPath)};
        const readScan = (code) => {
          const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
          const record = snapshot.data.find((item) => item.code === code);
          return record ? { scan_count: record.scan_count, status: record.status } : null;
        };
        const rec = store.getOrCreateShortLink({
          kind: 'center',
          target_key: 'Centro Debounce',
          label: 'Centro Debounce',
          canonical_path: '/#centro-debounce',
        });
        const afterCreate = readScan(rec.code);
        for (let i = 0; i < 5; i += 1) store.recordShortLinkScan(rec.code);
        const beforeFlush = readScan(rec.code);
        const flushResult = store.flushShortLinks();
        const afterFlush = readScan(rec.code);
        const flushAgain = store.flushShortLinks();
        store.recordShortLinkScan(rec.code);
        store.recordShortLinkScan(rec.code);
        await new Promise((resolve) => setTimeout(resolve, 220));
        const afterTimer = readScan(rec.code);
        store.recordShortLinkScan(rec.code);
        store.revokeShortLink(rec.code, 'coordinator', 'motivo de prueba');
        const afterRevoke = readScan(rec.code);
        console.log(JSON.stringify({
          code: rec.code,
          afterCreate,
          beforeFlush,
          afterFlush,
          flushResult,
          flushAgain,
          afterTimer,
          afterRevoke,
          memoryCount: store.getShortLink(rec.code).scan_count,
        }));
      `,
      { SHORT_LINK_SCAN_DEBOUNCE_MS: '40' }
    );

    assert.ok(result);
    assert.equal(result.afterCreate.scan_count, 0, 'crear el enlace sí persiste de inmediato');
    assert.equal(result.beforeFlush.scan_count, 0, 'los escaneos no deben escribir en cada hit');
    assert.equal(result.flushResult, true);
    assert.equal(result.afterFlush.scan_count, 5, 'flush vuelca todos los escaneos pendientes');
    assert.equal(result.flushAgain, true);
    assert.equal(result.afterTimer.scan_count, 7, 'el temporizador debe volcar tras el debounce');
    assert.equal(result.afterRevoke.scan_count, 8, 'revocar persiste de inmediato los escaneos pendientes');
    assert.equal(result.afterRevoke.status, 'revocado');
    assert.equal(result.memoryCount, 8);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('vuelca escaneos pendientes al salir del proceso sin flush explícito', { timeout: 30000 }, () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-shortlinks-exit-'));
  try {
    const result = runStoreScript(
      dataDir,
      `
        const rec = store.getOrCreateShortLink({
          kind: 'donation_lot',
          target_key: 'Lote Salida',
          label: 'Lote Salida',
          canonical_path: '/#lote-salida',
        });
        for (let i = 0; i < 3; i += 1) store.recordShortLinkScan(rec.code);
        console.log(JSON.stringify({ code: rec.code }));
      `,
      { SHORT_LINK_SCAN_DEBOUNCE_MS: '60000' }
    );

    assert.ok(result);
    const snapshot = readSnapshot(dataDir);
    const record = (snapshot.data as Array<Record<string, any>>).find((item) => item.code === result.code);
    assert.ok(record, 'el enlace debe seguir en el snapshot');
    assert.equal(record.scan_count, 3, 'el cierre del proceso debe volcar los escaneos pendientes');
    assert.equal(
      fs.existsSync(path.join(dataDir, '.persistence.lock')),
      false,
      'el volcado de salida no debe dejar el lock tomado'
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
