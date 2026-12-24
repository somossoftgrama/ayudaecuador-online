import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  curatorTokenHeader,
  jsonFetch,
  startTestServer,
  TEST_ADMIN_TOKEN,
  type StartedServer,
} from './helpers.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DONATIONS_MODULE_URL = pathToFileURL(path.join(ROOT, 'server', 'donationsStore.ts')).href;

const ISO = '2026-12-23T12:00:00.000Z';

const baseEnv = (dir: string) => ({
  PERSISTENCE_DIR: dir,
  PERSISTENCE_DISABLED: '0',
  LOPDP_HMAC_KEY: '',
  REDIR_API_KEY: '',
  REDIR_OAUTH_ACCESS_TOKEN: '',
  PUBLIC_APP_ORIGIN: '',
});

function makeLot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    folio: 'DON-EC-20261223-AAAA',
    actor_type: 'persona',
    donor_name: 'Persona de prueba',
    donor_public: false,
    intent: 'donar_bienes',
    category: 'agua',
    item_description: 'Botellones de agua de prueba',
    quantity: '5 botellones',
    origin_province: 'Pichincha',
    target_center_slug: 'mtdh-pichincha-quito-norte',
    target_center_name: 'Centro verificado de prueba',
    target_province: 'Pichincha',
    priority_score: 60,
    priority_reason: 'Centro verificado en Pichincha',
    status: 'comprometido',
    short_url: '/r/lote-prueba',
    created_at: ISO,
    updated_at: ISO,
    private_contact_enc: '00:11:22',
    history: [
      { status: 'comprometido', timestamp: ISO, note: 'Compromiso registrado.' },
    ],
    ...overrides,
  };
}

const makeQr = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  confirmed_at: ISO,
  receiver_name: 'Bodega de prueba',
  receiver_note: null,
  has_signature: false,
  evidence_photo_sha256: null,
  source_mode: 'online',
  ...overrides,
});

function writeSnapshot(dir: string, data: unknown): void {
  fs.writeFileSync(
    path.join(dir, 'donations.json'),
    JSON.stringify({ version: 1, saved_at: ISO, data })
  );
}

async function teamDonations(server: StartedServer): Promise<Record<string, any>[]> {
  const { res, body } = await jsonFetch(`${server.baseUrl}/api/v1/donations`, {
    headers: curatorTokenHeader(TEST_ADMIN_TOKEN),
  });
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.donations as Record<string, any>[];
}

async function confirmQr(
  server: StartedServer,
  folio: string,
  idempotencyKey: string,
  payload: Record<string, unknown> = {}
) {
  const { res, body } = await jsonFetch(
    `${server.baseUrl}/api/v1/donations/${encodeURIComponent(folio)}/confirm-qr`,
    {
      method: 'POST',
      headers: {
        ...curatorTokenHeader(TEST_ADMIN_TOKEN),
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ receiver_name: 'Bodega de prueba', ...payload }),
    }
  );
  return { status: res.status, body: body as Record<string, any> };
}

test('hidrata lotes válidos, reasigna folios duplicados, repara fechas y archiva descartados', {
  timeout: 90_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-validation-donations-'));
  let server: StartedServer | null = null;

  try {
    const validA = makeLot({
      folio: 'DON-EC-20261223-AAAA',
      donor_name: 'Primero',
      extra: 'no debe hidratarse',
      is_admin: true,
      consent: { version: '', accepted_at: 'sin fecha' },
    });
    const duplicateExact = makeLot({
      folio: 'DON-EC-20261223-AAAA',
      donor_name: 'Primero',
      extra: 'no debe hidratarse',
      is_admin: true,
      consent: { version: '', accepted_at: 'sin fecha' },
    });
    const duplicateA = makeLot({
      folio: 'don-ec-20261223-aaaa',
      donor_name: 'Duplicado',
      status: 'recibido_en_destino',
      history: [
        { status: 'comprometido', timestamp: ISO, note: 'Compromiso registrado.' },
        { status: 'recibido_en_destino', timestamp: ISO, note: 'Recepción registrada por QR.' },
      ],
      qr_confirmation: makeQr({ receiver_name: 'Bodega duplicada' }),
    });
    const validB = makeLot({
      folio: 'DON-EC-20261223-BBBB',
      donor_name: 'Segunda',
      status: 'recibido_en_destino',
      consent: { version: 'lopdp-ec-2026.2', accepted_at: ISO },
      history: [
        { status: 'comprometido', timestamp: ISO, note: 'Compromiso registrado.' },
        { status: 'recibido_en_destino', timestamp: ISO, note: 'Recepción registrada por QR.' },
      ],
      qr_confirmation: makeQr({ extra_qr: 'no debe hidratarse' }),
    });
    const repairedDates = makeLot({
      folio: 'DON-EC-20261223-JJJJ',
      donor_name: 'Fechas reparadas',
      created_at: 'no-es-fecha',
      updated_at: '',
      history: [
        {
          status: 'comprometido',
          timestamp: '2026-12-22T08:00:00.000Z',
          note: 'Compromiso registrado.',
        },
      ],
    });
    const repairedQrDate = makeLot({
      folio: 'DON-EC-20261223-KKKK',
      donor_name: 'QR con fecha reparada',
      status: 'recibido_en_destino',
      history: [
        { status: 'comprometido', timestamp: ISO, note: 'Compromiso registrado.' },
        { status: 'recibido_en_destino', timestamp: ISO, note: 'Recepción registrada por QR.' },
      ],
      qr_confirmation: makeQr({ confirmed_at: 'ayer' }),
    });

    writeSnapshot(dir, {
      lots: [
        validA,
        duplicateExact,
        duplicateA,
        null,
        42,
        { ...makeLot({ folio: 'DON-EC-20261223-CCCC' }), status: 'inventado' },
        {
          ...makeLot({ folio: 'DON-EC-20261223-DDDD' }),
          history: [{ status: 'comprometido', timestamp: '', note: 'Sin fecha.' }],
        },
        {
          ...makeLot({ folio: 'DON-EC-20261223-EEEE' }),
          history: [{ status: 'otro_estado', timestamp: ISO, note: 'Estado inválido.' }],
        },
        {
          ...makeLot({ folio: 'DON-EC-20261223-FFFF' }),
          qr_confirmation: makeQr({ source_mode: 'telepata' }),
        },
        { ...makeLot({ folio: 'DON-EC-20261223-GGGG' }), private_contact_enc: '' },
        { ...makeLot({ folio: 'DON-EC-20261223-HHHH' }), priority_score: Number.NaN },
        {
          ...makeLot({ folio: 'DON-EC-20261223-IIII' }),
          category: 'no_existe',
        },
        repairedDates,
        repairedQrDate,
        validB,
      ],
      qr_idempotency: [
        ['clave-b', 'DON-EC-20261223-BBBB'],
        ['clave-a-sin-qr', 'DON-EC-20261223-JJJJ'],
        ['clave-duplicado', 'don-ec-20261223-aaaa'],
        ['clave-fantasma', 'DON-EC-20261223-ZZZZ'],
        ['', 'DON-EC-20261223-BBBB'],
        [12345, 'DON-EC-20261223-BBBB'],
        ['clave-b', 'DON-EC-20261223-AAAA'],
        ['clave-b-extra', 'DON-EC-20261223-BBBB', 'sobra'],
        'no es una tupla',
      ],
    });

    server = await startTestServer(baseEnv(dir));

    const lots = await teamDonations(server);
    assert.deepEqual(
      lots.map((lot) => lot.folio).sort(),
      [
        'DON-EC-20261223-AAAA',
        'DON-EC-20261223-AAAA-2',
        'DON-EC-20261223-BBBB',
        'DON-EC-20261223-JJJJ',
        'DON-EC-20261223-KKKK',
      ],
      'los duplicados con distinto contenido se conservan con folio reasignado'
    );

    const a = lots.find((lot) => lot.folio === 'DON-EC-20261223-AAAA');
    assert.ok(a);
    assert.equal(a.donor_name, 'Primero', 'el primer folio válido debe conservarse');
    assert.equal('extra' in a, false, 'los campos desconocidos no deben pasar a memoria');
    assert.equal('is_admin' in a, false, 'los campos desconocidos no deben pasar a memoria');
    assert.equal(a.consent, undefined);
    assert.equal(a.qr_confirmation, undefined);

    const a2 = lots.find((lot) => lot.folio === 'DON-EC-20261223-AAAA-2');
    assert.ok(a2, 'el duplicado de folio con distinto contenido no debe desaparecer');
    assert.equal(a2.donor_name, 'Duplicado');
    assert.equal(a2.qr_confirmation.receiver_name, 'Bodega duplicada');

    const b = lots.find((lot) => lot.folio === 'DON-EC-20261223-BBBB');
    assert.ok(b);
    assert.equal(b.qr_confirmation.receiver_name, 'Bodega de prueba');
    assert.equal('extra_qr' in b.qr_confirmation, false);

    const repaired = lots.find((lot) => lot.folio === 'DON-EC-20261223-JJJJ');
    assert.ok(repaired, 'un lote con fechas secundarias inválidas debe conservarse');
    assert.equal(repaired.created_at, '2026-12-22T08:00:00.000Z');
    assert.equal(repaired.updated_at, '2026-12-22T08:00:00.000Z');

    const repairedQr = lots.find((lot) => lot.folio === 'DON-EC-20261223-KKKK');
    assert.ok(repairedQr, 'un lote con confirmed_at inválido debe conservarse');
    assert.equal(repairedQr.status, 'recibido_en_destino');
    assert.equal(repairedQr.qr_confirmation.confirmed_at, ISO);

    const archivePath = path.join(
      dir,
      fs.readdirSync(dir).find((name) => name.startsWith('donations.descartados-')) || '',
    );
    assert.ok(fs.existsSync(archivePath), 'los descartados deben quedar archivados');
    const archive = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
    assert.ok(
      archive.entries.some((entry: any) => entry.reason === 'duplicado_identico'),
      'el duplicado idéntico debe archivarse como descartado'
    );
    assert.ok(
      archive.entries.some((entry: any) => entry.reason === 'invalido'),
      'los registros inválidos deben archivarse como descartados'
    );

    // La clave válida sigue apuntando al lote confirmado.
    const dedup = await confirmQr(server, 'DON-EC-20261223-BBBB', 'clave-b');
    assert.equal(dedup.status, 200, JSON.stringify(dedup.body));
    assert.equal(dedup.body.deduplicated, true);

    // La clave que apuntaba al folio duplicado debe seguir al lote reasignado.
    const dedupDup = await confirmQr(server, 'DON-EC-20261223-AAAA-2', 'clave-duplicado');
    assert.equal(dedupDup.status, 200, JSON.stringify(dedupDup.body));
    assert.equal(dedupDup.body.deduplicated, true);
    assert.equal(dedupDup.body.donation.folio, 'DON-EC-20261223-AAAA-2');

    // La clave que apuntaba a un lote sin recepción confirmada fue descartada.
    const confirmedA = await confirmQr(server, 'DON-EC-20261223-JJJJ', 'clave-a-sin-qr');
    assert.equal(confirmedA.status, 200, JSON.stringify(confirmedA.body));
    assert.equal(confirmedA.body.deduplicated, false);
    assert.equal(confirmedA.body.donation.status, 'recibido_en_destino');

    // Avanzar B fuerza una escritura y permite verificar que los campos
    // válidos sobreviven a la rehidratación y que los inválidos no se cuelan.
    const delivered = await jsonFetch(`${server.baseUrl}/api/v1/donations/DON-EC-20261223-BBBB/status`, {
      method: 'PATCH',
      headers: curatorTokenHeader(TEST_ADMIN_TOKEN),
      body: JSON.stringify({ status: 'entregado' }),
    });
    assert.equal(delivered.res.status, 200, JSON.stringify(delivered.body));

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'donations.json'), 'utf8'));
    assert.equal(saved.version, 1);
    const savedA = (saved.data.lots as Array<Record<string, any>>).find(
      (lot) => lot.folio === 'DON-EC-20261223-AAAA'
    );
    const savedB = (saved.data.lots as Array<Record<string, any>>).find(
      (lot) => lot.folio === 'DON-EC-20261223-BBBB'
    );
    assert.ok(savedA && savedB);
    assert.equal('extra' in savedA, false);
    assert.equal('is_admin' in savedA, false);
    assert.equal(savedA.consent, undefined);
    assert.equal(savedA.private_contact_enc, '00:11:22');
    assert.deepEqual(savedB.consent, { version: 'lopdp-ec-2026.2', accepted_at: ISO });
    assert.equal(savedB.qr_confirmation.receiver_name, 'Bodega de prueba');
    assert.equal('extra_qr' in savedB.qr_confirmation, false);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('la hidratación avisa sobre remapeos y descartes en el resumen', { timeout: 60_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-validation-donations-warn-'));

  try {
    writeSnapshot(dir, {
      lots: [
        makeLot({ folio: 'DON-EC-20261223-AAAA', donor_name: 'Primero' }),
        makeLot({ folio: 'DON-EC-20261223-AAAA', donor_name: 'Distinto' }),
        makeLot({ folio: 'DON-EC-20261223-AAAA', donor_name: 'Primero' }),
        { ...makeLot({ folio: 'DON-EC-20261223-CCCC' }), status: 'inventado' },
      ],
      qr_idempotency: [],
    });

    const script = `
      const mod = await import(${JSON.stringify(DONATIONS_MODULE_URL)});
      const lots = mod.listPublicDonationLots({ team: () => true });
      process.stdout.write('__DONATIONS_JSON__' + JSON.stringify(lots.map((lot) => lot.folio)));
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
      { cwd: ROOT, env, encoding: 'utf8', timeout: 30_000 },
    );
    assert.equal(child.status, 0, `el subproceso falló: ${child.stderr || child.stdout}`);
    const stdout = child.stdout || '';
    const marker = stdout.lastIndexOf('__DONATIONS_JSON__');
    assert.ok(marker >= 0, `sin salida JSON del subproceso: ${stdout} ${child.stderr}`);
    const folios = JSON.parse(stdout.slice(marker + '__DONATIONS_JSON__'.length)) as string[];
    assert.deepEqual(folios.sort(), ['DON-EC-20261223-AAAA', 'DON-EC-20261223-AAAA-2']);

    const stderr = child.stderr || '';
    assert.match(stderr, /\[persistencia\] donations: folios reasignados:/);
    assert.match(stderr, /DON-EC-20261223-AAAA -> DON-EC-20261223-AAAA-2/);
    assert.match(stderr, /\[persistencia\] donations: .*duplicado_identico=1/);
    assert.match(stderr, /invalido=1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('un snapshot con contenedores inválidos no rompe el arranque ni hidrata basura', {
  timeout: 90_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-validation-shape-'));
  let server: StartedServer | null = null;

  try {
    writeSnapshot(dir, {
      lots: { folio: 'DON-EC-20261223-AAAA' },
      qr_idempotency: 'clave:folio',
    });

    server = await startTestServer(baseEnv(dir));
    const lots = await teamDonations(server);
    assert.deepEqual(lots, []);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('una donación creada y confirmada por QR sobrevive al reinicio con su idempotencia', {
  timeout: 90_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-validation-roundtrip-'));
  const env = baseEnv(dir);
  const key = randomUUID();
  let server: StartedServer | null = null;

  try {
    server = await startTestServer(env);
    const created = await jsonFetch(`${server.baseUrl}/api/v1/donations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_type: 'organizacion',
        donor_name: 'Organización de prueba',
        donor_contact: 'prueba@example.invalid',
        lopdp_consent_accepted: true,
        intent: 'donar_bienes',
        category: 'agua',
        item_description: 'Agua embotellada de prueba',
        quantity: '20 cajas',
        origin_province: 'Pichincha',
        target_center_slug: 'mtdh-pichincha-quito-norte',
      }),
    });
    assert.equal(created.res.status, 201, JSON.stringify(created.body));
    const folio = String((created.body.donation as Record<string, unknown>).folio || '');
    assert.ok(folio);

    const confirmed = await confirmQr(server, folio, key, {
      receiver_name: 'Bodega de prueba',
      receiver_note: 'Nota privada de prueba',
      evidence_photo_sha256: 'abcd'.repeat(16),
      source_mode: 'offline_sync',
    });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.deduplicated, false);
    assert.equal(confirmed.body.donation.status, 'recibido_en_destino');

    await server.stop();
    server = await startTestServer(env);

    const lots = await teamDonations(server);
    const restored = lots.find((lot) => lot.folio === folio);
    assert.ok(restored, 'el lote debe seguir después del reinicio');
    assert.equal(restored.status, 'recibido_en_destino');
    assert.equal(restored.history.length, 2);
    assert.equal(restored.qr_confirmation.receiver_name, 'Bodega de prueba');
    assert.equal(restored.qr_confirmation.receiver_note, 'Nota privada de prueba');
    assert.equal(restored.qr_confirmation.source_mode, 'offline_sync');
    assert.equal(restored.donor_public, false);

    const retry = await confirmQr(server, folio, key);
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.deduplicated, true);
    assert.equal(retry.body.donation.history.length, 2);

    const publicView = await jsonFetch(`${server.baseUrl}/api/v1/donations`);
    assert.equal(publicView.res.status, 200);
    const publicText = JSON.stringify(publicView.body);
    assert.equal(publicText.includes('Bodega de prueba'), false);
    assert.equal(publicText.includes('Nota privada de prueba'), false);
    assert.equal(publicText.includes('prueba@example.invalid'), false);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
