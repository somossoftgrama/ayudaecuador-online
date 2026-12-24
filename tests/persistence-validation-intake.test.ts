import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INTAKE_MODULE_URL = pathToFileURL(path.join(ROOT, 'server', 'intakeStore.ts')).href;

interface DiscardedEntry {
  reason: string;
  raw: unknown;
}

interface HydrationResult {
  raw: Array<Record<string, any>>;
  counts: Record<string, number>;
  listedIds: string[];
  feedIds: string[];
  stderr: string;
  discardedArchives: Array<{ fileName: string; entries: DiscardedEntry[] }>;
}

function validIntakeItem(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id: 'in_test_valid',
    code: 'REP-2026-AAAA',
    idempotency_key: 'test-valid-1',
    flow: 'centros',
    category: 'acopio',
    title: 'Centro de acopio válido',
    raw_text: 'Recibe agua y alimentos en Manta.',
    summary: 'Recibe agua y alimentos en Manta.',
    province: 'Manabí',
    city: 'Manta',
    address_or_ref: 'Calle Principal 123',
    latitude: null,
    longitude: null,
    public_contact: '0991234567',
    operating_hours: '08:00 a 18:00',
    items_or_capacity: 'Agua y alimentos',
    alternate_route: null,
    flyer_image_data_url: null,
    ocr_text: null,
    text_incomplete: false,
    noise_flag: null,
    redacted_flags: [],
    sources: [
      {
        url: 'https://example.org/valid',
        label: 'Fuente de prueba',
        added_at: '2026-12-22T10:00:00.000Z',
      },
    ],
    source_published_at: '2026-12-22T10:00:00.000Z',
    last_confirmed_at: '2026-12-22T10:00:00.000Z',
    ttl_hours: 48,
    operational_status: 'activo',
    curation_state: 'aprobado',
    verification_tier: 'ciudadano',
    relocation_history: [],
    possible_duplicate_of: null,
    merged_from_ids: [],
    curator_note: 'Registro válido de prueba',
    created_at: '2026-12-22T10:00:00.000Z',
    updated_at: '2026-12-22T10:00:00.000Z',
    ...overrides,
  };
}

function hydrateWithSnapshot(data: unknown): HydrationResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-intake-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'intake.json'),
      JSON.stringify({
        version: 1,
        saved_at: '2026-12-23T00:00:00.000Z',
        data,
      })
    );

    const script = `
      const mod = await import(${JSON.stringify(INTAKE_MODULE_URL)});
      const raw = mod.listAllIntakeItemsRaw();
      const listed = mod.listIntakeItems({ include_discarded: true });
      const feeds = mod.getPublicIntakeForFeeds();
      process.stdout.write(
        '__INTAKE_JSON__' +
          JSON.stringify({
            raw,
            counts: listed.counts,
            listedIds: listed.items.map((item) => item.id),
            feedIds: feeds.map((item) => item.id),
          })
      );
    `;

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PERSISTENCE_DIR: dir,
      NODE_ENV: 'test',
    };
    delete env.PERSISTENCE_DISABLED;
    delete env.LOPDP_HMAC_KEY;
    delete env.LOPDP_HMAC_KEY_ANTERIOR;

    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 }
    );
    assert.equal(child.status, 0, `el subproceso falló: ${child.stderr || child.stdout}`);
    const stdout = child.stdout || '';
    const marker = stdout.lastIndexOf('__INTAKE_JSON__');
    assert.ok(marker >= 0, `sin salida JSON del subproceso: ${stdout} ${child.stderr}`);
    const parsed = JSON.parse(stdout.slice(marker + '__INTAKE_JSON__'.length)) as Omit<
      HydrationResult,
      'stderr' | 'discardedArchives'
    >;

    const discardedArchives = fs
      .readdirSync(dir)
      .filter((name) => /^intake\.descartados-.*\.json$/.test(name))
      .sort()
      .map((fileName) => {
        const archive = JSON.parse(fs.readFileSync(path.join(dir, fileName), 'utf8')) as {
          entries: DiscardedEntry[];
        };
        return { fileName, entries: archive.entries };
      });

    return { ...parsed, stderr: child.stderr || '', discardedArchives };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('hidrata intake conservando reportes reparables y descartando solo lo irreparable', { timeout: 60000 }, () => {
  const partial = validIntakeItem({
    id: 'in_test_partial',
    code: 'REP-2026-PART',
    idempotency_key: 'test-partial',
    category: 'necesidad',
    flow: 'necesidades',
    title: 'Necesidad con campos opcionales omitidos',
    operational_status: 'abierta',
    ttl_hours: 12,
  });
  for (const key of [
    'address_or_ref',
    'latitude',
    'longitude',
    'public_contact',
    'operating_hours',
    'items_or_capacity',
    'alternate_route',
    'flyer_image_data_url',
    'ocr_text',
    'text_incomplete',
    'noise_flag',
    'redacted_flags',
    'sources',
    'relocation_history',
    'possible_duplicate_of',
    'merged_from_ids',
    'curator_note',
  ]) {
    delete partial[key];
  }

  const snapshot = [
    validIntakeItem(),
    partial,
    null,
    'texto suelto',
    42,
    [],
    validIntakeItem({ id: '', code: 'REP-2026-EMPTYID' }),
    validIntakeItem({ id: 'in_bad_code', code: '   ' }),
    validIntakeItem({ id: 'in_bad_category', code: 'REP-2026-CAT', category: 'inventada' }),
    validIntakeItem({ id: 'in_bad_flow', code: 'REP-2026-FLOW', flow: 'necesidades' }),
    validIntakeItem({ id: 'in_bad_status', code: 'REP-2026-STATUS', operational_status: 'volando' }),
    validIntakeItem({ id: 'in_bad_curation', code: 'REP-2026-CUR', curation_state: 'publicado' }),
    validIntakeItem({ id: 'in_bad_tier', code: 'REP-2026-TIER', verification_tier: 'amigo' }),
    validIntakeItem({
      id: 'in_bad_sources',
      code: 'REP-2026-SRC',
      sources: [{ url: 'javascript:alert(1)', label: 'x', added_at: '2026-12-22T10:00:00.000Z' }],
    }),
    validIntakeItem({ id: 'in_bad_date', code: 'REP-2026-DATE', last_confirmed_at: 'ayer' }),
    validIntakeItem({ id: 'in_bad_ttl', code: 'REP-2026-TTL', ttl_hours: 0 }),
    validIntakeItem({ id: 'in_bad_lat', code: 'REP-2026-LAT', latitude: 95 }),
    validIntakeItem({ id: 'in_bad_flags', code: 'REP-2026-FLAGS', redacted_flags: ['ok', 3] }),
    validIntakeItem({
      id: 'in_bad_reloc',
      code: 'REP-2026-RELOC',
      relocation_history: [
        { from_address: 'A', to_address: '', changed_at: '2026-12-22T10:00:00.000Z' },
      ],
    }),
    validIntakeItem({
      id: 'in_bad_flyer',
      code: 'REP-2026-FLYER',
      flyer_image_data_url: 'javascript:alert(1)',
    }),
    validIntakeItem({ id: 'in_bad_bool', code: 'REP-2026-BOOL', text_incomplete: 'no' }),
    validIntakeItem({ id: 'in_dup', code: 'REP-2026-DUP1', idempotency_key: 'dup-first-key' }),
    validIntakeItem({ id: 'in_dup', code: 'REP-2026-DUP2', idempotency_key: 'dup-second-key' }),
    validIntakeItem({ id: 'in_dup_code', code: 'REP-2026-DUP1', idempotency_key: 'dup-code-key' }),
    validIntakeItem({ id: 'in_dup_key', code: 'REP-2026-KEY', idempotency_key: 'test-valid-1' }),
  ];

  const result = hydrateWithSnapshot(snapshot);
  const byId = new Map(result.raw.map((item) => [String(item.id), item]));

  assert.deepEqual(byId.get('in_test_valid'), validIntakeItem(), 'el registro válido debe conservarse íntegro');
  assert.deepEqual(
    byId.get('in_test_partial'),
    {
      ...validIntakeItem({
        id: 'in_test_partial',
        code: 'REP-2026-PART',
        idempotency_key: 'test-partial',
        category: 'necesidad',
        flow: 'necesidades',
        title: 'Necesidad con campos opcionales omitidos',
        operational_status: 'abierta',
        ttl_hours: 12,
      }),
      address_or_ref: null,
      latitude: null,
      longitude: null,
      public_contact: null,
      operating_hours: null,
      items_or_capacity: null,
      alternate_route: null,
      flyer_image_data_url: null,
      ocr_text: null,
      text_incomplete: false,
      noise_flag: null,
      redacted_flags: [],
      sources: [],
      relocation_history: [],
      possible_duplicate_of: null,
      merged_from_ids: [],
      curator_note: null,
    },
    'los campos opcionales ausentes deben normalizarse de forma segura'
  );

  assert.equal(byId.get('in_bad_code')?.code, 'REP-in_bad_code', 'un código vacío se repara');
  assert.equal(byId.get('in_bad_flow')?.flow, 'centros', 'el flow se deriva de la categoría');
  assert.notEqual(byId.get('in_bad_status')?.operational_status, 'volando');
  assert.equal(byId.get('in_bad_curation')?.curation_state, 'en_cola');
  assert.equal(byId.get('in_bad_tier')?.verification_tier, 'por_confirmar');
  assert.deepEqual(byId.get('in_bad_sources')?.sources, []);
  assert.equal(
    byId.get('in_bad_date')?.last_confirmed_at,
    '2026-12-22T10:00:00.000Z',
    'una fecha inválida se repara con otra fecha válida'
  );
  assert.ok(Number(byId.get('in_bad_ttl')?.ttl_hours) > 0);
  assert.equal(byId.get('in_bad_lat')?.latitude, null);
  assert.deepEqual(byId.get('in_bad_flags')?.redacted_flags, ['ok']);
  assert.equal(byId.get('in_bad_reloc')?.relocation_history?.length, 1);
  assert.equal(byId.get('in_bad_reloc')?.relocation_history?.[0]?.to_address, 'Dirección destino no precisada');
  assert.equal(byId.get('in_bad_flyer')?.flyer_image_data_url, null);
  assert.equal(byId.get('in_bad_bool')?.text_incomplete, false);

  assert.ok(byId.get('in_dup'), 'el primer registro con id repetido debe conservarse');
  assert.equal(byId.get('in_dup')?.code, 'REP-2026-DUP1');
  assert.equal(result.raw.filter((item) => item.id === 'in_dup').length, 1, 'no deben quedar ids duplicados');
  assert.ok(byId.has('in_dup_code'), 'un código repetido con otro id debe conservarse');
  assert.equal(byId.get('in_dup_code')?.code, 'REP-2026-DUP1');
  assert.ok(byId.has('in_dup_key'), 'una clave de idempotencia repetida con otro id debe conservarse');
  assert.equal(byId.get('in_dup_key')?.idempotency_key, 'test-valid-1');

  assert.ok(!byId.has('in_bad_category'), 'una categoría desconocida sí es irreparable');

  assert.ok(byId.has('in_seed_a-01'), 'los seeds públicos deben seguir presentes');
  const seedsCount = result.raw.filter((item) => String(item.id).startsWith('in_seed_')).length;
  assert.equal(result.raw.length, seedsCount + 18, 'deben añadirse los dieciocho registros guardados reparables');
  assert.equal(result.listedIds.length, result.raw.length, 'listIntakeItems debe poder listar todo sin fallar');
  assert.ok(result.feedIds.includes('in_test_valid'), 'el registro aprobado con fuente debe salir en feeds');
  assert.ok(Number.isFinite(result.counts.centros), 'los contadores deben seguir siendo numéricos');
  assert.ok(Number.isFinite(result.counts.aprobado), 'los contadores deben seguir siendo numéricos');

  const archived = result.discardedArchives.flatMap((archive) => archive.entries);
  assert.equal(archived.length, 7, 'los siete registros descartados deben quedar archivados');
  const archivedReasons = new Set(archived.map((entry) => entry.reason));
  for (const reason of ['no_objeto', 'id_invalido', 'categoria_invalida', 'id_duplicado']) {
    assert.ok(archivedReasons.has(reason), `debe archivarse el motivo ${reason}`);
  }
  assert.ok(archived.some((entry) => entry.raw === null && entry.reason === 'no_objeto'));
  assert.ok(
    archived.some(
      (entry) =>
        (entry.raw as Record<string, unknown> | null)?.id === 'in_bad_category' &&
        entry.reason === 'categoria_invalida'
    ),
    'se archiva el registro original descartado'
  );
  assert.match(result.stderr, /\[persistencia\] intake: 18 conservado\(s\), 7 descartado\(s\)/);
  assert.match(result.stderr, /reparado\(s\)/);
});

test('repara longitudes, fechas y arreglos inválidos sin descartar el reporte', { timeout: 60000 }, () => {
  const longTitle = 'T'.repeat(500);
  const item = validIntakeItem({
    id: ' in_long_id ',
    code: '   ',
    title: longTitle,
    raw_text: 'R'.repeat(15_000),
    summary: '',
    province: '',
    city: 'C'.repeat(400),
    address_or_ref: 'A'.repeat(1_000),
    public_contact: 'P'.repeat(1_000),
    operating_hours: 'H'.repeat(1_000),
    items_or_capacity: 'I'.repeat(2_000),
    alternate_route: 'L'.repeat(2_000),
    ocr_text: 'O'.repeat(20_000),
    noise_flag: 'N'.repeat(500),
    redacted_flags: 'no-es-array',
    sources: { url: 'https://example.org/no-array' },
    relocation_history: 'no-es-array',
    merged_from_ids: ['ok', 5, ''],
    possible_duplicate_of: 'D'.repeat(300),
    curator_note: 'N'.repeat(5_000),
    latitude: '12abc',
    longitude: '-80.5',
    ttl_hours: 999_999,
    source_published_at: 'no',
    last_confirmed_at: 'no',
    created_at: 'no',
    updated_at: 'no',
    text_incomplete: 'yes',
  });

  const result = hydrateWithSnapshot([item]);
  const byId = new Map(result.raw.map((entry) => [String(entry.id), entry]));
  const repaired = byId.get('in_long_id');

  assert.ok(repaired, 'el reporte con campos secundarios inválidos debe conservarse reparado');
  assert.equal(repaired?.code, 'REP-in_long_id');
  assert.equal(repaired?.title.length, 300);
  assert.equal(repaired?.raw_text.length, 10_000);
  assert.ok(typeof repaired?.summary === 'string' && repaired.summary.length > 0);
  assert.equal(repaired?.province, 'Por confirmar');
  assert.equal(repaired?.city.length, 160);
  assert.equal(repaired?.address_or_ref.length, 500);
  assert.equal(repaired?.public_contact.length, 500);
  assert.equal(repaired?.operating_hours.length, 500);
  assert.equal(repaired?.items_or_capacity.length, 1_000);
  assert.equal(repaired?.alternate_route.length, 1_000);
  assert.equal(repaired?.ocr_text.length, 10_000);
  assert.equal(repaired?.noise_flag.length, 120);
  assert.deepEqual(repaired?.redacted_flags, []);
  assert.deepEqual(repaired?.sources, []);
  assert.deepEqual(repaired?.relocation_history, []);
  assert.deepEqual(repaired?.merged_from_ids, ['ok']);
  assert.equal(repaired?.possible_duplicate_of.length, 128);
  assert.equal(repaired?.curator_note.length, 4_000);
  assert.equal(repaired?.latitude, null);
  assert.equal(repaired?.longitude, -80.5);
  assert.equal(repaired?.ttl_hours, 8_760);
  assert.equal(repaired?.source_published_at, '2026-12-23T00:00:00.000Z');
  assert.equal(repaired?.last_confirmed_at, '2026-12-23T00:00:00.000Z');
  assert.equal(repaired?.created_at, '2026-12-23T00:00:00.000Z');
  assert.equal(repaired?.updated_at, '2026-12-23T00:00:00.000Z');
  assert.equal(repaired?.text_incomplete, false);

  const seedsCount = result.raw.filter((entry) => String(entry.id).startsWith('in_seed_')).length;
  assert.equal(result.raw.length, seedsCount + 1);
  assert.equal(result.discardedArchives.length, 0, 'un reporte reparable no debe archivarse como descartado');
  assert.match(result.stderr, /1 reparado\(s\)/);
});

test('resuelve el conflicto con el seed por id y conserva codes y keys repetidos', { timeout: 60000 }, () => {
  const snapshot = [
    validIntakeItem({
      id: 'in_seed_a-01',
      code: 'REC-A-01',
      idempotency_key: 'seed_a-01',
      title: 'Orkiola Estudio actualizado',
      curation_state: 'descartado',
      curator_note: 'Cambio persistido de prueba',
      updated_at: '2026-12-22T11:00:00.000Z',
    }),
    validIntakeItem({
      id: 'in_conflict_code',
      code: 'REC-A-01',
      idempotency_key: 'conflict-code',
    }),
    validIntakeItem({
      id: 'in_conflict_key',
      code: 'REP-2026-KEYC',
      idempotency_key: 'seed_a-01',
    }),
    validIntakeItem({
      id: 'in_seed_a-02',
      code: 'REC-A-01',
      idempotency_key: 'seed_a-02',
      updated_at: '2026-12-22T11:00:00.000Z',
    }),
  ];

  const result = hydrateWithSnapshot(snapshot);
  const byId = new Map(result.raw.map((item) => [String(item.id), item]));

  assert.equal(result.raw.filter((item) => item.id === 'in_seed_a-01').length, 1);
  const updated = byId.get('in_seed_a-01');
  assert.ok(updated, 'el seed actualizado por id debe conservarse');
  assert.equal(updated?.curation_state, 'descartado');
  assert.equal(updated?.title, 'Orkiola Estudio actualizado');
  assert.ok(byId.has('in_conflict_code'), 'otro id con el código de un seed debe conservarse');
  assert.equal(byId.get('in_conflict_code')?.code, 'REC-A-01');
  assert.ok(byId.has('in_conflict_key'), 'otro id con la clave de un seed debe conservarse');
  assert.equal(byId.get('in_conflict_key')?.idempotency_key, 'seed_a-01');
  assert.equal(
    byId.get('in_seed_a-02')?.code,
    'REC-A-01',
    'el seed con id repetido se actualiza por id aunque traiga otro código'
  );
  assert.equal(result.raw.filter((item) => item.code === 'REC-A-01').length, 3);
  assert.equal(result.discardedArchives.length, 0, 'ningún registro válido debe descartarse');
});

test('ignora snapshots de intake que no son arreglos o que solo traen basura', { timeout: 60000 }, () => {
  const nonArray = hydrateWithSnapshot({ intake: [] });
  assert.ok(nonArray.raw.length > 0);
  assert.ok(nonArray.raw.every((item) => String(item.id).startsWith('in_seed_')));

  const garbage = hydrateWithSnapshot([null, { id: 'solo-id' }, 7, 'basura']);
  assert.ok(garbage.raw.length > 0);
  assert.ok(garbage.raw.every((item) => String(item.id).startsWith('in_seed_')));
  const archived = garbage.discardedArchives.flatMap((archive) => archive.entries);
  assert.equal(archived.length, 4, 'la basura descartada debe quedar archivada');
  assert.ok(archived.some((entry) => entry.reason === 'id_invalido' || entry.reason === 'categoria_invalida'));
});
