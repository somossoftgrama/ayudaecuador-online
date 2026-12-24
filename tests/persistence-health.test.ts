import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TEST_ADMIN_TOKEN,
  TEST_CURATOR_TOKEN,
  jsonFetch,
  sha256Hex,
  startTestServer,
  teamHeaders,
  type StartedServer,
} from './helpers.ts';

const TEST_CENTER_TOKEN = 'test-center-token-ayudaecuador';

const HEALTH_DETAIL_FIELDS = [
  'persistence',
  'enabled',
  'lock_held',
  'encryption_enabled',
  'blocked_snapshots',
  'last_write_ok',
  'last_write_at',
  'last_write_error',
  'last_write_error_at',
  'last_read_error',
  'last_read_error_at',
];

function assertPersistenceDetailShape(value: unknown) {
  assert.ok(value && typeof value === 'object', 'el detalle privado debe ser un objeto');
  const health = value as Record<string, unknown>;
  assert.ok(health.status === 'ok' || health.status === 'degradado', 'status debe ser ok o degradado');
  for (const field of ['enabled', 'lock_held', 'encryption_enabled']) {
    assert.equal(typeof health[field], 'boolean', `${field} debe ser booleano`);
  }
  assert.ok(Array.isArray(health.blocked_snapshots), 'blocked_snapshots debe ser una lista');
  assert.ok(
    health.last_write_ok === null || typeof health.last_write_ok === 'boolean',
    'last_write_ok debe ser booleano o null'
  );
  for (const field of [
    'last_write_at',
    'last_write_error',
    'last_write_error_at',
    'last_read_error',
    'last_read_error_at',
  ]) {
    assert.ok(
      health[field] === null || typeof health[field] === 'string',
      `${field} debe ser texto o null`
    );
  }
  return health;
}

function assertNoPersistenceDetails(body: Record<string, unknown>, route: string) {
  for (const field of HEALTH_DETAIL_FIELDS) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(body, field),
      false,
      `${route} no debe exponer ${field}`
    );
  }
}

function assertDegradedPublicHealth(body: Record<string, unknown>, route: string) {
  assert.equal(body.status, 'degradado', `${route} debe reportar estado degradado`);
}

function assertOkPublicHealth(body: Record<string, unknown>, route: string) {
  assert.equal(body.status, 'ok', `${route} debe reportar estado ok`);
}

const teamEnv = {
  CURATOR_TOKENS: [
    `coordinator:${sha256Hex(TEST_CURATOR_TOKEN)}`,
    `super_admin:${sha256Hex(TEST_ADMIN_TOKEN)}`,
    `center_admin:${sha256Hex(TEST_CENTER_TOKEN)}`,
  ].join(','),
};

test('health público no expone detalles de persistencia y el privado exige sesión del equipo', { timeout: 60000 }, async () => {
  const server: StartedServer = await startTestServer(teamEnv);
  try {
    const legacy = await jsonFetch(`${server.baseUrl}/api/health`);
    assert.equal(legacy.res.status, 200);
    assert.equal(legacy.body.status, 'ok');
    assert.equal(typeof legacy.body.timezone, 'string');
    assert.equal(legacy.body.timezone, 'America/Guayaquil');
    assertNoPersistenceDetails(legacy.body, '/api/health');

    const v1 = await jsonFetch(`${server.baseUrl}/api/v1/health`);
    assert.equal(v1.res.status, 200);
    assert.equal(v1.body.ok, true);
    assert.equal(v1.body.status, 'ok');
    assertNoPersistenceDetails(v1.body, '/api/v1/health');

    const anonymous = await jsonFetch(`${server.baseUrl}/api/v1/health/persistence`);
    assert.equal(anonymous.res.status, 401);

    const wrongRole = await jsonFetch(`${server.baseUrl}/api/v1/health/persistence`, {
      headers: { Authorization: `Bearer ${TEST_CENTER_TOKEN}` },
    });
    assert.equal(wrongRole.res.status, 403);

    const detail = await jsonFetch(`${server.baseUrl}/api/v1/health/persistence`, {
      headers: teamHeaders('super_admin'),
    });
    assert.equal(detail.res.status, 200, JSON.stringify(detail.body));
    assert.match(String(detail.res.headers.get('cache-control') || ''), /no-store/);
    const health = assertPersistenceDetailShape(detail.body);
    assert.equal(health.status, 'ok');
    assert.equal(health.enabled, false);
    assert.equal(health.lock_held, false);
    assert.deepEqual(health.blocked_snapshots, []);
    assert.equal(health.last_write_ok, null);
    assert.equal(health.last_write_error, null);
    assert.equal(health.last_read_error, null);
  } finally {
    await server.stop();
  }
});

test('el detalle privado refleja persistencia activa, lock tomado y última escritura', { timeout: 60000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-health-'));
  const server = await startTestServer({ ...teamEnv, PERSISTENCE_DIR: dataDir });
  try {
    const donation = await jsonFetch(`${server.baseUrl}/api/v1/donations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_type: 'persona',
        donor_name: 'Prueba Salud',
        donor_contact: 'salud@example.org',
        intent: 'donar_insumos',
        category: 'agua',
        item_description: 'Botellones de agua de 20 litros',
        quantity: '2 botellones',
        origin_province: 'Pichincha',
        target_center_slug: 'mtdh-azuay-cuenca-sucre',
      }),
    });
    assert.equal(donation.res.status, 201, JSON.stringify(donation.body));

    const legacy = await jsonFetch(`${server.baseUrl}/api/health`);
    assert.equal(legacy.res.status, 200);
    assertOkPublicHealth(legacy.body, '/api/health');
    assert.equal(legacy.body.timezone, 'America/Guayaquil');
    assertNoPersistenceDetails(legacy.body, '/api/health');

    const v1 = await jsonFetch(`${server.baseUrl}/api/v1/health`);
    assert.equal(v1.res.status, 200);
    assert.equal(v1.body.ok, true);
    assert.equal(v1.body.status, 'ok');
    assertNoPersistenceDetails(v1.body, '/api/v1/health');

    const detail = await jsonFetch(`${server.baseUrl}/api/v1/health/persistence`, {
      headers: teamHeaders('super_admin'),
    });
    assert.equal(detail.res.status, 200, JSON.stringify(detail.body));
    const health = assertPersistenceDetailShape(detail.body);
    assert.equal(health.status, 'ok');
    assert.equal(health.enabled, true);
    assert.equal(health.lock_held, true);
    assert.equal(health.last_write_ok, true);
    assert.equal(typeof health.last_write_at, 'string');
    assert.equal(health.last_write_error, null);
    assert.deepEqual(health.blocked_snapshots, []);
    assert.equal(health.last_read_error, null);
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('un snapshot bloqueado marca la salud pública como degradada y se ve en el detalle privado', { timeout: 60000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-health-degradado-'));
  // Un directorio con nombre de snapshot provoca EISDIR y bloquea ese snapshot sin sobrescribirlo.
  fs.mkdirSync(path.join(dataDir, 'donations.json'));
  const server = await startTestServer({ ...teamEnv, PERSISTENCE_DIR: dataDir });
  try {
    const legacy = await jsonFetch(`${server.baseUrl}/api/health`);
    assert.equal(legacy.res.status, 200);
    assertDegradedPublicHealth(legacy.body, '/api/health');
    assertNoPersistenceDetails(legacy.body, '/api/health');

    const v1 = await jsonFetch(`${server.baseUrl}/api/v1/health`);
    assert.equal(v1.res.status, 200);
    assert.equal(v1.body.ok, false);
    assert.equal(v1.body.status, 'degradado');
    assertNoPersistenceDetails(v1.body, '/api/v1/health');

    const detail = await jsonFetch(`${server.baseUrl}/api/v1/health/persistence`, {
      headers: teamHeaders('super_admin'),
    });
    assert.equal(detail.res.status, 200, JSON.stringify(detail.body));
    const health = assertPersistenceDetailShape(detail.body);
    assert.equal(health.status, 'degradado');
    assert.equal(health.enabled, true);
    assert.ok(
      (health.blocked_snapshots as string[]).includes('donations'),
      'debe listar donations como snapshot bloqueado'
    );
    assert.equal(health.last_read_error, 'EISDIR');
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('/r/:code tiene límite de solicitudes por IP', { timeout: 90000 }, async () => {
  const server = await startTestServer({});
  try {
    const donation = await jsonFetch(`${server.baseUrl}/api/v1/donations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor_type: 'persona',
        donor_name: 'Prueba Redirección',
        donor_contact: 'redirect@example.org',
        intent: 'donar_insumos',
        category: 'agua',
        item_description: 'Botellones de agua de 20 litros',
        quantity: '1 botellón',
        origin_province: 'Pichincha',
        target_center_slug: 'mtdh-azuay-cuenca-sucre',
      }),
    });
    assert.equal(donation.res.status, 201, JSON.stringify(donation.body));
    const shortUrl = String((donation.body.donation as Record<string, unknown>)?.short_url || '');
    assert.ok(shortUrl.startsWith('/r/'), 'la donación debe tener short_url');

    const valid = await fetch(`${server.baseUrl}${shortUrl}`, { redirect: 'manual' });
    assert.equal(valid.status, 302, 'el enlace válido debe redirigir antes del límite');

    const missing = await fetch(`${server.baseUrl}/r/no-existe-prueba`);
    assert.equal(missing.status, 404, 'un código inexistente debe responder 404 antes del límite');

    let limited: Response | null = null;
    for (let i = 0; i < 200; i += 1) {
      const res = await fetch(`${server.baseUrl}/r/no-existe-prueba`);
      if (res.status === 429) {
        limited = res;
        break;
      }
      assert.equal(res.status, 404, `la solicitud ${i + 1} debe seguir respondiendo 404`);
    }

    assert.ok(limited, 'el enlace corto debe responder 429 al superar el límite');
    assert.ok(limited.headers.get('retry-after'), 'la respuesta 429 debe incluir Retry-After');
    const body = await limited.json() as Record<string, unknown>;
    assert.match(String(body.error || ''), /Límite temporal de solicitudes/);
  } finally {
    await server.stop();
  }
});
