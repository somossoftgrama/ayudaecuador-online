import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jsonFetch, startTestServer, teamHeaders, type StartedServer } from './helpers.ts';

function readDiscardedArchive(dataDir: string): {
  store: string;
  entries: Array<{ reason: string; raw: unknown }>;
} {
  const files = fs
    .readdirSync(dataDir)
    .filter((name) => /^infrastructure\.descartados-\d{4}-\d{2}-\d{2}\.json$/.test(name));
  assert.equal(files.length, 1, `debe haber un archivo de descartados: ${files.join(', ') || 'ninguno'}`);
  return JSON.parse(fs.readFileSync(path.join(dataDir, files[0]), 'utf8'));
}

function countReasons(entries: Array<{ reason: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of entries) counts[entry.reason] = (counts[entry.reason] ?? 0) + 1;
  return counts;
}

test('hidrata reportes reparables, deduplica solo por id y archiva los descartados', { timeout: 120000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-infra-validation-'));
  const env = { PERSISTENCE_DIR: dataDir };
  const snapshotPath = path.join(dataDir, 'infrastructure.json');
  let server: StartedServer | null = await startTestServer(env);

  const listReports = async (current: StartedServer) => {
    const { res, body } = await jsonFetch(`${current.baseUrl}/api/v1/infrastructure`, {
      headers: teamHeaders('super_admin'),
    });
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.reports as Array<Record<string, any>>;
  };

  try {
    const initial = await listReports(server);
    const seedCount = initial.length;
    assert.ok(seedCount > 0, 'debe haber reportes seed iniciales');
    const originalSeed = initial.find((item) => item.id === 'inf_seed_v-05');
    assert.ok(originalSeed, 'debe existir el seed de la vía San Vicente - Canoa');

    const createdRes = await jsonFetch(`${server.baseUrl}/api/v1/infrastructure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'via_colapsada',
        urgency: 'alta',
        title: 'Vía de prueba validación de snapshot',
        description: 'Descripción amplia para verificar la hidratación validada del snapshot de infraestructura.',
        province: 'Manabí',
        canton: 'Manta',
        latitude: -1.05,
        longitude: -80.45,
      }),
    });
    assert.equal(createdRes.res.status, 201, JSON.stringify(createdRes.body));
    const created = createdRes.body.report as Record<string, any>;
    assert.ok(created?.id && created?.folio, 'el reporte debe tener id y folio');
    assert.equal(created.idempotency_key, null, 'el reporte sin clave debe guardarse con clave nula');

    const patchedRes = await jsonFetch(
      `${server.baseUrl}/api/v1/infrastructure/${encodeURIComponent(String(created.id))}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...teamHeaders('super_admin') },
        body: JSON.stringify({
          status: 'atendido',
          assigned_entity: 'Defensa Civil Prueba',
          note: 'Atendido durante la prueba de validación.',
        }),
      }
    );
    assert.equal(patchedRes.res.status, 200, JSON.stringify(patchedRes.body));
    assert.equal((patchedRes.body.report as Record<string, any> | undefined)?.status, 'atendido', JSON.stringify(patchedRes.body));

    await server.stop();
    server = null;

    const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as Record<string, any>;
    assert.equal(snapshot.version, 1, 'el snapshot debe usar la versión 1');
    assert.ok(Array.isArray(snapshot.data), 'los reportes se guardan como arreglo');

    const savedCreated = snapshot.data.find((item: Record<string, any>) => item.id === created.id);
    const savedSeed = snapshot.data.find((item: Record<string, any>) => item.id === 'inf_seed_v-05');
    assert.ok(savedCreated, 'el reporte creado debe estar en el snapshot');
    assert.ok(savedSeed, 'el seed debe estar en el snapshot');

    // El seed guarda una ubicación vieja y un estado distinto: la ubicación se corrige,
    // pero el estado atendido del equipo debe conservarse.
    savedSeed.latitude = 0;
    savedSeed.longitude = 0;
    savedSeed.location_note = 'Ubicación obsoleta guardada en el snapshot.';
    savedSeed.status = 'atendido';
    savedSeed.assigned_entity = 'Equipo de prueba';

    // La clave de idempotencia no es obligatoria en los snapshots.
    delete savedCreated.idempotency_key;

    const validHistory = [
      {
        status: 'reportado',
        timestamp: '2026-12-22T10:00:00.000Z',
        actor_role: 'reporter',
        note: 'Reporte registrado en plataforma.',
      },
    ];

    // Duplicado real: mismo id que el original. Debe conservarse la primera copia y archivar esta.
    const duplicateIdRecord = {
      ...savedCreated,
      title: 'Duplicado que no debe reemplazar al original',
    };

    // Mismo folio con otro id: son dos reportes distintos y ambos deben conservarse.
    const sameFolioRecord = {
      ...savedCreated,
      id: 'inf_otro_con_folio_repetido',
      title: 'Otro reporte con el mismo folio pero distinto id',
      history: validHistory,
    };

    // Reporte válido sin clave de idempotencia.
    const validNoKey = {
      ...savedCreated,
      id: 'inf_valido_sin_clave',
      folio: 'INF-EC-2026-SINCLAVE',
      title: 'Reporte válido sin clave de idempotencia',
      status: 'reportado',
      source_mode: 'offline_sync',
      assigned_entity: null,
      source_uri: null,
      location_note: 'Ubicación referencial de prueba.',
      history: validHistory,
    };
    delete validNoKey.idempotency_key;

    // Todos los campos secundarios están dañados, pero identidad, categoría y coordenadas se pueden reparar.
    const repairedRecord = {
      ...savedCreated,
      id: 'inf_reparado',
      folio: 'INF-EC-2026-REPARADO',
      idempotency_key: undefined,
      title: 'T'.repeat(300),
      description: 'D'.repeat(2000),
      province: 'P'.repeat(120),
      canton: 'C'.repeat(120),
      urgency: 'extrema',
      status: 'desconocido',
      source_mode: 'otro',
      evidence_url: `https://example.org/${'x'.repeat(600)}`,
      evidence_sha256: 'zzzz',
      assigned_entity: 'A'.repeat(200),
      location_note: 'L'.repeat(600),
      latitude: '-1.25',
      longitude: '-80.5',
      created_at: 'no es fecha',
      updated_at: 123,
      history: [],
    };

    // Historial con entradas basura, estados inválidos, fecha inválida y campos no textuales.
    const historyRepairCreatedAt = '2026-12-20T08:30:00.000Z';
    const repairedHistoryRecord = {
      ...savedCreated,
      id: 'inf_hist_reparado',
      folio: 'INF-EC-2026-HISTREP',
      title: 'Reporte con historial dañado',
      status: 'en_evaluacion',
      created_at: historyRepairCreatedAt,
      updated_at: 'fecha inválida',
      history: [
        'basura',
        { status: 'invalido', timestamp: historyRepairCreatedAt, actor_role: 'x', note: 'y' },
        { status: 'en_evaluacion', timestamp: 'sin fecha', actor_role: 7, note: null },
      ],
    };

    // Solo estos casos son irreparables: identidad, categoría o ubicación esencial.
    const baseRecord = { ...savedCreated, id: 'inf_invalido_base', folio: 'INF-EC-2026-BASE' };
    const irreparableRecords: unknown[] = [
      null,
      'texto suelto',
      42,
      [],
      {},
      { ...baseRecord, id: 99 },
      { ...baseRecord, id: '', folio: 'INF-EC-2026-IDVACIO' },
      { ...baseRecord, id: 'inf_sin_folio', folio: undefined },
      { ...baseRecord, id: 'inf_folio_vacio', folio: '' },
      { ...baseRecord, id: 'inf_categoria_mala', folio: 'INF-EC-2026-CAT', category: 'otra_categoria' },
      { ...baseRecord, id: 'inf_categoria_ausente', folio: 'INF-EC-2026-CAT0', category: undefined },
      { ...baseRecord, id: 'inf_lat_alta', folio: 'INF-EC-2026-LATA', latitude: 91 },
      { ...baseRecord, id: 'inf_lng_baja', folio: 'INF-EC-2026-LNGB', longitude: -181 },
      { ...baseRecord, id: 'inf_lat_nula', folio: 'INF-EC-2026-LATN', latitude: null },
      { ...baseRecord, id: 'inf_lng_texto', folio: 'INF-EC-2026-LNGT', longitude: 'sin coordenada' },
      { ...baseRecord, id: 'inf_lat_ausente', folio: 'INF-EC-2026-LATA0', latitude: undefined },
    ];

    snapshot.data.push(
      duplicateIdRecord,
      ...irreparableRecords,
      repairedRecord,
      repairedHistoryRecord,
      sameFolioRecord,
      validNoKey
    );

    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot), 'utf8');
    server = await startTestServer(env);

    // Los descartados se archivan durante la hidratación, sin esperar a un guardado posterior.
    const archive = readDiscardedArchive(dataDir);
    assert.equal(archive.store, 'infrastructure');
    assert.deepEqual(
      countReasons(archive.entries),
      {
        forma_invalida: 4,
        identidad_invalida: 5,
        categoria_invalida: 2,
        ubicacion_invalida: 5,
        id_duplicado: 1,
      },
      'cada descartado debe quedar archivado con su motivo'
    );
    assert.ok(
      archive.entries.some((entry) => entry.reason === 'forma_invalida' && entry.raw === null),
      'el archivo debe conservar el valor original descartado'
    );
    const archivedBadCategory = archive.entries.find(
      (entry) => (entry.raw as Record<string, any> | null)?.id === 'inf_categoria_mala'
    );
    assert.equal(archivedBadCategory?.reason, 'categoria_invalida');
    assert.equal((archivedBadCategory?.raw as Record<string, any>).category, 'otra_categoria');
    const archivedDuplicate = archive.entries.find(
      (entry) => (entry.raw as Record<string, any> | null)?.title === duplicateIdRecord.title
    );
    assert.equal(archivedDuplicate?.reason, 'id_duplicado');
    for (const keptId of ['inf_reparado', 'inf_hist_reparado', 'inf_valido_sin_clave', 'inf_otro_con_folio_repetido']) {
      assert.ok(
        !archive.entries.some((entry) => (entry.raw as Record<string, any> | null)?.id === keptId),
        `el reporte conservado ${keptId} no debe archivarse como descartado`
      );
    }

    const hydrated = await listReports(server);
    assert.equal(
      hydrated.length,
      seedCount + 5,
      'deben quedar los seeds, el creado, el reparado, el de historial reparado, el de folio repetido y el válido sin clave'
    );

    const ids = hydrated.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length, 'no debe haber ids duplicados');

    const repairedFolioCount = hydrated.filter((item) => item.folio === created.folio).length;
    assert.equal(repairedFolioCount, 2, 'un folio repetido con otro id conserva ambos reportes');

    for (const invalid of [
      'inf_invalido_base',
      'inf_sin_folio',
      'inf_folio_vacio',
      'inf_categoria_mala',
      'inf_categoria_ausente',
      'inf_lat_alta',
      'inf_lng_baja',
      'inf_lat_nula',
      'inf_lng_texto',
      'inf_lat_ausente',
    ]) {
      assert.ok(!ids.includes(invalid), `el registro irreparable ${invalid} no debe hidratarse`);
    }

    const hydratedCreated = hydrated.find((item) => item.id === created.id);
    assert.ok(hydratedCreated, 'el reporte creado debe sobrevivir al reinicio');
    assert.equal(hydratedCreated.title, created.title, 'la primera copia válida debe ganar sobre el duplicado por id');
    assert.equal(hydratedCreated.idempotency_key, null, 'la clave ausente se normaliza a nula');
    assert.equal(hydratedCreated.status, 'atendido', 'el estado actualizado debe conservarse');
    assert.equal(hydratedCreated.assigned_entity, 'Defensa Civil Prueba');
    assert.equal(hydratedCreated.history.length, 2, 'el historial de cambios debe conservarse');
    assert.equal(hydratedCreated.history.at(-1)?.status, 'atendido');
    assert.equal(hydratedCreated.latitude, created.latitude);
    assert.equal(hydratedCreated.longitude, created.longitude);

    const hydratedSameFolio = hydrated.find((item) => item.id === 'inf_otro_con_folio_repetido');
    assert.ok(hydratedSameFolio, 'el reporte con folio repetido y otro id debe conservarse');
    assert.equal(hydratedSameFolio.folio, created.folio);
    assert.equal(hydratedSameFolio.title, sameFolioRecord.title);

    const hydratedNoKey = hydrated.find((item) => item.id === 'inf_valido_sin_clave');
    assert.ok(hydratedNoKey, 'un reporte válido sin clave debe hidratarse');
    assert.equal(hydratedNoKey.idempotency_key, null);
    assert.equal(hydratedNoKey.source_mode, 'offline_sync');
    assert.equal(hydratedNoKey.history.length, 1);

    const hydratedRepaired = hydrated.find((item) => item.id === 'inf_reparado');
    assert.ok(hydratedRepaired, 'un reporte con campos secundarios dañados debe repararse y conservarse');
    assert.equal(hydratedRepaired.title.length, 140, 'el título se trunca al máximo permitido');
    assert.equal(hydratedRepaired.description.length, 1000, 'la descripción se trunca al máximo permitido');
    assert.equal(hydratedRepaired.province.length, 80, 'la provincia se trunca al máximo permitido');
    assert.equal(hydratedRepaired.canton.length, 80, 'el cantón se trunca al máximo permitido');
    assert.equal(hydratedRepaired.evidence_url.length, 400, 'la URL de evidencia se trunca');
    assert.equal(hydratedRepaired.assigned_entity.length, 120, 'la entidad asignada se trunca');
    assert.equal(hydratedRepaired.location_note.length, 400, 'la nota de ubicación se trunca');
    assert.equal(hydratedRepaired.urgency, 'alta', 'una urgencia inválida usa el valor por defecto');
    assert.equal(hydratedRepaired.status, 'reportado', 'un estado inválido usa el valor por defecto');
    assert.equal(hydratedRepaired.source_mode, 'online', 'un modo de origen inválido usa el valor por defecto');
    assert.equal(hydratedRepaired.evidence_sha256, null, 'un hash de evidencia inválido se normaliza a nulo');
    assert.equal(hydratedRepaired.idempotency_key, null);
    assert.equal(hydratedRepaired.latitude, -1.25, 'una latitud numérica en texto se repara');
    assert.equal(hydratedRepaired.longitude, -80.5, 'una longitud numérica en texto se repara');
    assert.ok(Number.isFinite(Date.parse(hydratedRepaired.created_at)), 'created_at debe quedar con fecha válida');
    assert.equal(hydratedRepaired.updated_at, hydratedRepaired.created_at);
    assert.equal(hydratedRepaired.history.length, 1, 'un historial vacío se reconstruye');
    assert.equal(hydratedRepaired.history[0].status, 'reportado');
    assert.equal(hydratedRepaired.history[0].timestamp, hydratedRepaired.updated_at);
    assert.equal(hydratedRepaired.history[0].actor_role, 'hidratacion');

    const hydratedHistory = hydrated.find((item) => item.id === 'inf_hist_reparado');
    assert.ok(hydratedHistory, 'un reporte con historial dañado debe conservarse');
    assert.equal(hydratedHistory.created_at, historyRepairCreatedAt, 'la fecha de creación válida se conserva');
    assert.equal(hydratedHistory.updated_at, historyRepairCreatedAt, 'la fecha de actualización se repara con la de creación');
    assert.equal(hydratedHistory.history.length, 1, 'las entradas irrecuperables del historial se omiten');
    assert.deepEqual(hydratedHistory.history[0], {
      status: 'en_evaluacion',
      timestamp: historyRepairCreatedAt,
      actor_role: 'sistema',
      note: '',
    });

    const hydratedSeed = hydrated.find((item) => item.id === 'inf_seed_v-05');
    assert.ok(hydratedSeed, 'el seed debe seguir presente');
    assert.equal(hydratedSeed.latitude, originalSeed.latitude, 'la latitud del seed sale del código');
    assert.equal(hydratedSeed.longitude, originalSeed.longitude, 'la longitud del seed sale del código');
    assert.equal(hydratedSeed.location_note, originalSeed.location_note, 'la nota de ubicación se corrige');
    assert.equal(hydratedSeed.status, 'atendido', 'el estado guardado del seed se conserva');
    assert.equal(hydratedSeed.assigned_entity, 'Equipo de prueba');

    // Un guardado posterior reescribe la instantánea sin perder lo conservado ni reabrir lo descartado.
    const afterRes = await jsonFetch(`${server.baseUrl}/api/v1/infrastructure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'puente_afectado',
        urgency: 'media',
        title: 'Reporte posterior a la hidratación',
        description: 'Reporte que fuerza el guardado del snapshot después de reparar la hidratación.',
        province: 'Los Ríos',
        canton: 'Babahoyo',
        latitude: -1.8,
        longitude: -79.5,
      }),
    });
    assert.equal(afterRes.res.status, 201, JSON.stringify(afterRes.body));

    const rewritten = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as Record<string, any>;
    const savedIds = new Set(rewritten.data.map((item: Record<string, any>) => item.id));
    for (const keptId of [
      created.id,
      'inf_reparado',
      'inf_hist_reparado',
      'inf_valido_sin_clave',
      'inf_otro_con_folio_repetido',
      'inf_seed_v-05',
    ]) {
      assert.ok(savedIds.has(keptId), `el snapshot reescrito debe conservar ${keptId}`);
    }
    for (const invalid of [
      'inf_categoria_mala',
      'inf_lat_alta',
      'inf_lng_texto',
      'inf_sin_folio',
    ]) {
      assert.ok(!savedIds.has(invalid), `el snapshot reescrito no debe incluir ${invalid}`);
    }
    const savedRepaired = rewritten.data.find((item: Record<string, any>) => item.id === 'inf_reparado');
    assert.equal(savedRepaired.title.length, 140);
    assert.equal(savedRepaired.evidence_sha256, null);
    assert.equal(savedRepaired.history.length, 1);
    assert.equal(
      JSON.stringify(rewritten.data).includes(duplicateIdRecord.title),
      false,
      'el duplicado por id no debe volver a la instantánea'
    );
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ignora snapshots de infraestructura con forma superior inválida y conserva los seeds', { timeout: 120000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-infra-shape-'));
  const env = { PERSISTENCE_DIR: dataDir };
  const snapshotPath = path.join(dataDir, 'infrastructure.json');
  let server: StartedServer | null = null;

  const listReports = async (current: StartedServer) => {
    const { res, body } = await jsonFetch(`${current.baseUrl}/api/v1/infrastructure`, {
      headers: teamHeaders('super_admin'),
    });
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.reports as Array<Record<string, any>>;
  };

  const writeSnapshot = (data: unknown) => {
    fs.writeFileSync(
      snapshotPath,
      JSON.stringify({ version: 1, saved_at: new Date().toISOString(), data }),
      'utf8'
    );
  };

  try {
    writeSnapshot({ reports: [] });
    server = await startTestServer(env);
    const fromObject = await listReports(server);
    assert.ok(fromObject.length > 0, 'con datos no arreglados deben quedar los seeds');
    assert.ok(fromObject.every((item) => String(item.id).startsWith('inf_seed_')));

    await server.stop();
    server = null;

    writeSnapshot([null, 'texto', 5, { id: 'solo_id' }, { id: 7, folio: 'INF-EC-2026-X' }]);
    server = await startTestServer(env);
    const fromInvalidList = await listReports(server);
    assert.equal(
      fromInvalidList.length,
      fromObject.length,
      'una lista sin registros válidos debe conservar exactamente los seeds'
    );
    assert.deepEqual(
      fromInvalidList.map((item) => item.id).sort(),
      fromObject.map((item) => item.id).sort(),
      'los seeds deben ser los mismos tras descartar registros inválidos'
    );
    assert.ok(
      fromInvalidList.some((item) => item.id === 'inf_seed_v-05'),
      'debe estar el seed corregido de vía'
    );

    const archive = readDiscardedArchive(dataDir);
    assert.deepEqual(
      countReasons(archive.entries),
      { forma_invalida: 3, identidad_invalida: 2 },
      'los registros sin identidad recuperable deben archivarse con su motivo'
    );
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
