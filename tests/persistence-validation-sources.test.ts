import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jsonFetch, startTestServer, teamHeaders, type StartedServer } from './helpers.ts';

function makeValidSource(overrides: Record<string, unknown> = {}): Record<string, any> {
  const now = '2026-12-23T12:00:00.000Z';
  return {
    id: 'src-validacion-valida',
    code: 'VAL-2026-VALIDA',
    title: 'Fuente válida de prueba de hidratación',
    issuer_name: 'Equipo de prueba de fuentes',
    trust_tier: 4,
    trust_weight: 20,
    origin_kind: 'post_x',
    verification_status: 'cuarentena_no_verificada',
    province: 'Manabí',
    canton: 'Manta',
    address_summary: 'Punto de acopio de prueba en Manta para validar hidratación.',
    items_summary: 'Agua y alimentos no perecibles.',
    source_url: null,
    media_ref: null,
    evidence_sha256: 'b'.repeat(64),
    redacted_flags: ['telefono_oculto'],
    duplicate_of_code: null,
    priority_flag: 'normal',
    submitted_by_role: 'reporter',
    verified_by_role: null,
    short_code: 'src-val-2026-valida',
    created_at: now,
    updated_at: now,
    audit_history: [
      {
        timestamp: now,
        actor_role: 'reporter',
        prev_status: 'nuevo',
        next_status: 'cuarentena_no_verificada',
        reason: 'Registro válido para la prueba de hidratación.',
      },
    ],
    ...overrides,
  };
}

function readSnapshot(snapshotPath: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as Record<string, any>;
}

test('conserva códigos repetidos y repara secundarios al hidratar el snapshot', { timeout: 90000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-sources-validation-'));
  const env = { PERSISTENCE_DIR: dataDir };
  const snapshotPath = path.join(dataDir, 'sources.json');
  let server: StartedServer | null = null;

  try {
    server = await startTestServer(env);
    const list = async (role = 'super_admin') => {
      const { res, body } = await jsonFetch(`${server!.baseUrl}/api/v1/sources`, {
        headers: teamHeaders(role),
      });
      assert.equal(res.status, 200, JSON.stringify(body));
      return body as Record<string, any>;
    };

    const initial = await list();
    assert.ok(Number(initial.counts?.total || 0) > 0, 'debe haber fuentes iniciales');
    await server.stop();

    const snapshot = readSnapshot(snapshotPath);
    assert.equal(snapshot.version, 1, 'el snapshot debe usar la versión 1');
    const originalSources = snapshot.data.sources as Array<Record<string, any>>;
    assert.ok(Array.isArray(originalSources) && originalSources.length > 0);
    const originalCount = originalSources.length;

    const validExtra = makeValidSource();
    const duplicateByCode = makeValidSource({
      id: 'src-validacion-duplicada-codigo',
      title: 'Segunda fuente válida que comparte código con distinto id',
    });
    const duplicateById = makeValidSource({
      code: 'VAL-2026-DUPLICADO-ID',
      title: 'Duplicado que no debe hidratarse por id',
    });
    const repairedSource = makeValidSource({
      id: 'src-validacion-reparada',
      code: 'VAL-2026-REPARADA',
      title: 'Fuente reparable con campos secundarios dañados',
      trust_weight: 'no-es-un-numero',
      priority_flag: 'prioridad-desconocida',
      source_url: 123,
      media_ref: undefined,
      duplicate_of_code: undefined,
      verified_by_role: '',
      redacted_flags: undefined,
      created_at: 'fecha-invalida',
      updated_at: '2026-12-20T08:00:00.000Z',
      audit_history: [
        {
          timestamp: 'no-es-fecha',
          actor_role: 'reporter',
          prev_status: 'nuevo',
          next_status: 'cuarentena_no_verificada',
          reason: 'Entrada de auditoría con fecha inválida.',
        },
      ],
    });

    const invalidTier = makeValidSource({
      id: 'src-invalida-tier',
      code: 'INVALIDA-TIER',
      trust_tier: 9,
    });
    const invalidOrigin = makeValidSource({
      id: 'src-invalida-origen',
      code: 'INVALIDA-ORIGEN',
      origin_kind: 'rumor_no_soportado',
    });
    const invalidStatus = makeValidSource({
      id: 'src-invalida-estado',
      code: 'INVALIDA-ESTADO',
      verification_status: 'estado_desconocido',
    });
    const invalidFlags = makeValidSource({
      id: 'src-invalida-flags',
      code: 'INVALIDA-FLAGS',
      redacted_flags: 'telefono_oculto',
    });
    const invalidAudit = makeValidSource({
      id: 'src-invalida-auditoria',
      code: 'INVALIDA-AUDITORIA',
      audit_history: [
        {
          timestamp: '2026-12-23T12:00:00.000Z',
          actor_role: 'reporter',
          prev_status: 'estado_raro',
          next_status: 'cuarentena_no_verificada',
          reason: 'Entrada de auditoría inválida.',
        },
      ],
    });
    const invalidHash = makeValidSource({
      id: 'src-invalida-hash',
      code: 'INVALIDA-HASH',
      evidence_sha256: 'no-es-un-sha256',
    });
    const invalidTitle = makeValidSource({
      id: 'src-invalida-titulo',
      code: 'INVALIDA-TITULO',
      title: '   ',
    });

    snapshot.data.initialized = true;
    snapshot.data.sources = [
      ...originalSources,
      validExtra,
      duplicateByCode,
      duplicateById,
      repairedSource,
      null,
      'no-es-un-objeto',
      { id: 'src-incompleta', code: 'INCOMPLETA' },
      invalidTier,
      invalidOrigin,
      invalidStatus,
      invalidFlags,
      invalidAudit,
      invalidHash,
      invalidTitle,
    ];
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot), 'utf8');

    server = await startTestServer(env);
    const hydrated = await list();
    const items = hydrated.sources as Array<Record<string, any>>;

    assert.equal(
      Number(hydrated.counts?.total),
      originalCount + 3,
      'deben añadirse la fuente válida, el código repetido y la fuente reparada'
    );
    assert.equal(items.length, originalCount + 3, 'las entradas inválidas no deben listarse');

    const codes = items.map((item) => String(item.code));
    const ids = items.map((item) => String(item.id));
    assert.equal(new Set(ids).size, ids.length, 'no debe haber ids duplicados');

    const extra = items.find((item) => item.id === validExtra.id);
    assert.ok(extra, 'la fuente válida adicional debe hidratarse');
    assert.equal(extra!.code, validExtra.code);
    assert.equal(extra!.title, validExtra.title);
    assert.equal(extra!.trust_weight, 20);
    assert.equal(extra!.audit_history.length, 1);

    const sameCode = items.filter((item) => item.code === validExtra.code);
    assert.deepEqual(
      sameCode.map((item) => item.id).sort(),
      [validExtra.id, duplicateByCode.id].sort(),
      'las dos fuentes válidas con el mismo código y distinto id deben conservarse'
    );
    const duplicateByCodeKept = items.find((item) => item.id === duplicateByCode.id);
    assert.ok(duplicateByCodeKept, 'el código repetido con distinto id no debe descartarse');
    assert.equal(duplicateByCodeKept!.title, duplicateByCode.title);

    assert.equal(
      items.some((item) => item.title === duplicateById.title),
      false,
      'el duplicado por id sigue descartándose'
    );

    const repaired = items.find((item) => item.id === repairedSource.id);
    assert.ok(repaired, 'la fuente con campos secundarios dañados debe repararse y conservarse');
    assert.equal(repaired!.trust_weight, 20, 'el peso se deriva del nivel');
    assert.equal(repaired!.priority_flag, 'normal');
    assert.equal(repaired!.source_url, null);
    assert.equal(repaired!.media_ref, null);
    assert.equal(repaired!.duplicate_of_code, null);
    assert.equal(repaired!.verified_by_role, null);
    assert.deepEqual(repaired!.redacted_flags, []);
    assert.equal(repaired!.created_at, '2026-12-20T08:00:00.000Z');
    assert.equal(repaired!.updated_at, '2026-12-20T08:00:00.000Z');
    assert.equal(
      repaired!.audit_history[0].timestamp,
      '2026-12-20T08:00:00.000Z',
      'la fecha de auditoría inválida se repara con firstValidDate'
    );

    for (const badCode of [
      'INVALIDA-TIER',
      'INVALIDA-ORIGEN',
      'INVALIDA-ESTADO',
      'INVALIDA-FLAGS',
      'INVALIDA-AUDITORIA',
      'INVALIDA-HASH',
      'INVALIDA-TITULO',
      'INCOMPLETA',
    ]) {
      assert.equal(codes.includes(badCode), false, `${badCode} no debe hidratarse`);
    }

    const archiveFiles = fs
      .readdirSync(dataDir)
      .filter((name) => /^sources\.descartados-\d{4}-\d{2}-\d{2}\.json$/.test(name));
    assert.equal(archiveFiles.length, 1, 'debe existir un archivo de descartados del día');
    const archive = JSON.parse(
      fs.readFileSync(path.join(dataDir, archiveFiles[0]), 'utf8')
    ) as Record<string, any>;
    assert.equal(archive.version, 1);
    assert.equal(archive.store, 'sources');
    const discardedEntries = archive.entries as Array<Record<string, any>>;
    assert.equal(discardedEntries.length, 11, 'solo lo irreparable debe archivarse');
    assert.ok(
      discardedEntries.every(
        (entry) => typeof entry.reason === 'string' && entry.raw !== undefined && 'raw' in entry
      ),
      'cada descartado debe conservar su raw y su motivo'
    );
    const discardedById = discardedEntries.find((entry) => entry.raw?.id === duplicateById.id);
    assert.ok(discardedById, 'el duplicado por id debe quedar archivado');
    assert.equal(discardedById!.reason, 'id_duplicado');
    assert.equal(discardedById!.raw.title, duplicateById.title);
    const discardedTier = discardedEntries.find((entry) => entry.raw?.id === invalidTier.id);
    assert.equal(discardedTier?.reason, 'trust_tier_invalido');
    const discardedAudit = discardedEntries.find((entry) => entry.raw?.id === invalidAudit.id);
    assert.equal(discardedAudit?.reason, 'auditoria_invalida');
    const discardedFlags = discardedEntries.find((entry) => entry.raw?.id === invalidFlags.id);
    assert.equal(discardedFlags?.reason, 'flags_invalidos');

    const detail = await jsonFetch(
      `${server.baseUrl}/api/v1/sources/${encodeURIComponent(validExtra.code)}`,
      { headers: teamHeaders('super_admin') }
    );
    assert.equal(detail.res.status, 200, JSON.stringify(detail.body));
    assert.equal((detail.body as Record<string, any>).source?.id, validExtra.id);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('vuelve a sembrar fuentes si el snapshot no aporta registros válidos', { timeout: 90000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-sources-seeds-'));
  const env = { PERSISTENCE_DIR: dataDir };
  const snapshotPath = path.join(dataDir, 'sources.json');
  let server: StartedServer | null = null;

  try {
    server = await startTestServer(env);
    const list = async (role = 'super_admin') => {
      const { res, body } = await jsonFetch(`${server!.baseUrl}/api/v1/sources`, {
        headers: teamHeaders(role),
      });
      assert.equal(res.status, 200, JSON.stringify(body));
      return body as Record<string, any>;
    };

    const initial = await list();
    const initialTotal = Number(initial.counts?.total || 0);
    assert.ok(initialTotal > 0, 'debe haber fuentes iniciales');
    await server.stop();

    const snapshot = readSnapshot(snapshotPath);
    snapshot.data.initialized = true;
    snapshot.data.sources = [
      null,
      { id: 'src-invalida-simple', code: 'FUENTE-INVALIDA' },
      makeValidSource({
        id: 'src-invalida-tier-texto',
        code: 'FUENTE-INVALIDA-2',
        trust_tier: '1',
      }),
    ];
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot), 'utf8');

    server = await startTestServer(env);
    const afterInvalidRecords = await list();
    assert.equal(
      Number(afterInvalidRecords.counts?.total),
      initialTotal,
      'sin registros válidos deben restaurarse los seeds'
    );
    const restoredCodes = (afterInvalidRecords.sources as Array<Record<string, any>>).map((item) =>
      String(item.code)
    );
    for (const seedCode of ['MTDH-2026-PDF', 'AN-CASAS-2026', 'MAN-Q01-ROTARACT']) {
      assert.ok(restoredCodes.includes(seedCode), `el seed ${seedCode} debe restaurarse`);
    }
    assert.equal(restoredCodes.includes('FUENTE-INVALIDA'), false);
    assert.equal(restoredCodes.includes('FUENTE-INVALIDA-2'), false);
    await server.stop();

    const shapedSnapshot = readSnapshot(snapshotPath);
    shapedSnapshot.data.initialized = true;
    shapedSnapshot.data.sources = { roto: true };
    fs.writeFileSync(snapshotPath, JSON.stringify(shapedSnapshot), 'utf8');

    server = await startTestServer(env);
    const afterBadShape = await list();
    assert.equal(
      Number(afterBadShape.counts?.total),
      initialTotal,
      'un arreglo ausente o mal formado no debe vaciar las fuentes'
    );
    const codesAfterBadShape = (afterBadShape.sources as Array<Record<string, any>>).map((item) =>
      String(item.code)
    );
    assert.ok(codesAfterBadShape.includes('MTDH-2026-PDF'));
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
