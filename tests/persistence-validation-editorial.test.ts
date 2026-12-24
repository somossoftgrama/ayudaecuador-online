import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jsonFetch, startTestServer, teamHeaders, type StartedServer } from './helpers.ts';

const ISO_NOW = '2026-12-22T15:00:00.000Z';

function makeEmergency(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'emg_test_saved_valid',
    code: 'EMG-EC-2026-TEST01',
    title: 'Emergencia guardada válida',
    category: 'inundaciones',
    alert_level: 'naranja',
    status: 'activa_verificada',
    provinces: ['Manabí', 'Guayas'],
    cantons: 'Manta',
    issuing_org: 'Prueba de validación',
    summary: 'Emergencia válida usada para probar la hidratación endurecida.',
    event_date: '2026-12-22',
    sources: [
      {
        label: 'Fuente válida',
        url: 'https://example.org/emergencia-valida',
        added_at: ISO_NOW,
      },
    ],
    recommended_categories: ['agua', 'albergue'],
    submitted_by_role: 'coordinator',
    validated_by_role: 'super_admin',
    validation_note: 'Validada en prueba',
    created_at: ISO_NOW,
    updated_at: ISO_NOW,
    ...overrides,
  };
}

function makeFactCheck(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'fc_test_saved_valid',
    folio: 'VER-NOT-2026-TEST01',
    headline: 'Verificación guardada válida',
    claim_summary: 'Resumen de la afirmación para probar la hidratación de verificaciones.',
    media_kind: 'texto',
    platform: 'web',
    source_url: '',
    file_name: null,
    file_mime: null,
    file_size_bytes: null,
    content_sha256: 'a'.repeat(64),
    image_preview_data_url: null,
    province: 'Manabí',
    emergency_id: null,
    verdict: 'en_revision',
    explanation: '',
    reference_sources: [],
    duplicate_of_folio: null,
    ai_analysis: null,
    submitted_by_name: 'Prueba de validación',
    reviewed_by_role: null,
    published_at: null,
    created_at: ISO_NOW,
    updated_at: ISO_NOW,
    ...overrides,
  };
}

test('hidrata editorial reparando fechas secundarias, deduplica solo por id y archiva descartados', { timeout: 90000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-editorial-val-'));
  let server: StartedServer | null = null;

  const validEmergency = makeEmergency();
  const { sources: _omittedSources, ...emergencyWithoutSources } = validEmergency;

  const repairedEmergencyEventDate = makeEmergency({
    id: 'emg_repaired_event_date',
    code: 'EMG-EC-2026-TEST02',
    title: 'Emergencia con fecha de evento en texto libre',
    event_date: 'ayer en la noche',
    sources: [
      {
        label: 'Fuente con fecha inválida',
        url: 'https://example.org/aviso',
        added_at: 'fecha-mala',
      },
    ],
    validation_note: undefined,
  });

  const repairedEmergencyCreatedDates = makeEmergency({
    id: 'emg_repaired_created_dates',
    code: 'EMG-EC-2026-TEST03',
    title: 'Emergencia con fechas de creación inválidas',
    event_date: '2026-12-21',
    created_at: 'fecha-mala',
    updated_at: 'ayer en la noche',
    sources: [
      {
        label: 'Fuente sin fecha válida',
        url: 'https://example.org/aviso-2',
        added_at: 'ayer en la noche',
      },
    ],
  });

  const duplicateEmergency = makeEmergency({
    id: 'emg_test_saved_valid',
    title: 'Duplicado de emergencia guardada válida',
  });

  const invalidEmergencies: Array<Record<string, unknown>> = [
    makeEmergency({ id: 'emg_invalid_provinces', provinces: 'Manabí' }),
    { ...emergencyWithoutSources, id: 'emg_invalid_sources_missing' },
    makeEmergency({ id: 'emg_invalid_alert', alert_level: 'morada' }),
    makeEmergency({ id: 'emg_invalid_status', status: 'abierta' }),
    makeEmergency({
      id: 'emg_invalid_source_item',
      sources: [{ label: 'Fuente', url: 123, added_at: ISO_NOW }],
    }),
  ];

  const validFactCheck = makeFactCheck();
  const validFactCheckWithAnalysis = makeFactCheck({
    id: 'fc_test_saved_valid_analysis',
    folio: 'VER-NOT-2026-TEST02',
    verdict: 'verificado_real',
    file_size_bytes: 1024,
    reference_sources: [
      {
        label: 'Contraste válido',
        url: 'https://example.org/contraste',
        added_at: ISO_NOW,
      },
    ],
    ai_analysis: {
      risk_signal: 'medio',
      observed_cues: ['recorte visible'],
      recommended_verdict: 'parcialmente_cierto',
      verification_questions: ['¿Cuál es la fecha original?'],
      summary: 'Análisis de prueba válido.',
      latency_ms: 1200,
    },
    reviewed_by_role: 'coordinator',
    published_at: ISO_NOW,
  });

  const repairedFactCheckPublished = makeFactCheck({
    id: 'fc_repaired_published_at',
    folio: 'VER-NOT-2026-TEST03',
    verdict: 'verificado_real',
    published_at: 'fecha-mala',
    reference_sources: [
      {
        label: 'Referencia con fecha inválida',
        url: 'https://example.org/referencia',
        added_at: 'ayer en la noche',
      },
    ],
  });

  const repairedFactCheckCreatedDates = makeFactCheck({
    id: 'fc_repaired_created_dates',
    folio: 'VER-NOT-2026-TEST04',
    verdict: 'verificado_real',
    published_at: '2026-12-21T10:00:00.000Z',
    created_at: 'fecha-mala',
    updated_at: 'ayer en la noche',
    reference_sources: [
      {
        label: 'Referencia sin fecha válida',
        url: 'https://example.org/referencia-2',
        added_at: 'ayer en la noche',
      },
    ],
  });

  const duplicateFactCheck = makeFactCheck({
    id: 'fc_test_saved_valid',
    folio: 'VER-NOT-2026-DUP',
    headline: 'Duplicado de verificación guardada válida',
  });

  const invalidFactChecks: Array<Record<string, unknown>> = [
    makeFactCheck({ id: 'fc_invalid_media_kind', media_kind: 'video' }),
    makeFactCheck({ id: 'fc_invalid_verdict', verdict: 'mentira' }),
    makeFactCheck({
      id: 'fc_invalid_reference',
      reference_sources: [{ label: 'Fuente', url: 123, added_at: ISO_NOW }],
    }),
    makeFactCheck({
      id: 'fc_invalid_ai_analysis',
      ai_analysis: {
        risk_signal: 'extremo',
        observed_cues: [],
        recommended_verdict: 'en_revision',
        verification_questions: [],
        summary: 'Análisis inválido.',
        latency_ms: 10,
      },
    }),
    makeFactCheck({ id: 'fc_invalid_number', file_size_bytes: 'muchos' }),
  ];

  const duplicateCount = 2;
  const expectedDiscarded =
    invalidEmergencies.length + invalidFactChecks.length + duplicateCount;

  const snapshot = {
    version: 1,
    saved_at: ISO_NOW,
    data: {
      emergencies: [
        validEmergency,
        repairedEmergencyEventDate,
        repairedEmergencyCreatedDates,
        duplicateEmergency,
        ...invalidEmergencies,
      ],
      fact_checks: [
        validFactCheck,
        validFactCheckWithAnalysis,
        repairedFactCheckPublished,
        repairedFactCheckCreatedDates,
        duplicateFactCheck,
        ...invalidFactChecks,
      ],
    },
  };

  try {
    fs.writeFileSync(
      path.join(dataDir, 'editorial.json'),
      JSON.stringify(snapshot, null, 2),
      'utf8'
    );

    server = await startTestServer({ PERSISTENCE_DIR: dataDir });

    const emergenciesRes = await jsonFetch(`${server.baseUrl}/api/v1/emergencies`);
    assert.equal(emergenciesRes.res.status, 200, JSON.stringify(emergenciesRes.body));
    const emergencies = emergenciesRes.body.emergencies as Array<Record<string, any>>;
    assert.ok(Array.isArray(emergencies), 'la respuesta debe incluir emergencies');
    assert.equal(emergenciesRes.body.count, emergencies.length);

    const emergencyIds = emergencies.map((item) => item.id);
    assert.ok(
      emergencyIds.includes('emg_test_saved_valid'),
      'la emergencia guardada válida debe hidratarse'
    );
    assert.ok(
      emergencyIds.includes('emg_repaired_event_date'),
      'la emergencia con event_date en texto libre debe hidratarse reparada'
    );
    assert.ok(
      emergencyIds.includes('emg_repaired_created_dates'),
      'la emergencia con fechas inválidas debe hidratarse reparada'
    );
    for (const invalid of invalidEmergencies) {
      assert.ok(
        !emergencyIds.includes(String(invalid.id)),
        `la emergencia inválida ${String(invalid.id)} no debe hidratarse`
      );
    }
    assert.equal(
      emergencyIds.filter((id) => id === 'emg_test_saved_valid').length,
      1,
      'debe deduplicarse por id'
    );
    assert.equal(
      new Set(emergencyIds).size,
      emergencyIds.length,
      'no debe haber emergencias duplicadas'
    );
    assert.ok(
      emergencyIds.includes('emg_seed_v-01'),
      'los seeds editoriales deben seguir presentes'
    );

    const hydratedValidEmergency = emergencies.find((item) => item.id === 'emg_test_saved_valid');
    assert.equal(hydratedValidEmergency?.title, 'Emergencia guardada válida');

    const hydratedRepairedEvent = emergencies.find((item) => item.id === 'emg_repaired_event_date');
    assert.equal(hydratedRepairedEvent?.event_date, ISO_NOW);
    assert.equal(hydratedRepairedEvent?.sources?.[0]?.added_at, ISO_NOW);
    assert.equal(hydratedRepairedEvent?.validation_note, null);

    const hydratedRepairedDates = emergencies.find(
      (item) => item.id === 'emg_repaired_created_dates'
    );
    assert.equal(hydratedRepairedDates?.created_at, ISO_NOW);
    assert.equal(hydratedRepairedDates?.updated_at, ISO_NOW);
    assert.equal(hydratedRepairedDates?.event_date, '2026-12-21');
    assert.equal(hydratedRepairedDates?.sources?.[0]?.added_at, ISO_NOW);

    const factChecksRes = await jsonFetch(`${server.baseUrl}/api/v1/factcheck`, {
      headers: teamHeaders('coordinator'),
    });
    assert.equal(factChecksRes.res.status, 200, JSON.stringify(factChecksRes.body));
    const factChecks = factChecksRes.body.items as Array<Record<string, any>>;
    assert.ok(Array.isArray(factChecks), 'la respuesta debe incluir items');
    assert.equal(factChecksRes.body.count, factChecks.length);

    const factCheckIds = factChecks.map((item) => item.id);
    assert.ok(
      factCheckIds.includes('fc_test_saved_valid'),
      'la verificación guardada válida debe hidratarse'
    );
    assert.ok(
      factCheckIds.includes('fc_test_saved_valid_analysis'),
      'la verificación válida con análisis debe hidratarse'
    );
    assert.ok(
      factCheckIds.includes('fc_repaired_published_at'),
      'la verificación con published_at inválido debe hidratarse reparada'
    );
    assert.ok(
      factCheckIds.includes('fc_repaired_created_dates'),
      'la verificación con fechas de creación inválidas debe hidratarse reparada'
    );
    for (const invalid of invalidFactChecks) {
      assert.ok(
        !factCheckIds.includes(String(invalid.id)),
        `la verificación inválida ${String(invalid.id)} no debe hidratarse`
      );
    }
    assert.equal(
      factCheckIds.filter((id) => id === 'fc_test_saved_valid').length,
      1,
      'las verificaciones deben deduplicarse solo por id'
    );
    assert.equal(
      new Set(factCheckIds).size,
      factCheckIds.length,
      'no debe haber verificaciones duplicadas'
    );

    const hydratedValidFactCheck = factChecks.find((item) => item.id === 'fc_test_saved_valid');
    assert.equal(hydratedValidFactCheck?.headline, 'Verificación guardada válida');

    const hydratedRepairedPublished = factChecks.find(
      (item) => item.id === 'fc_repaired_published_at'
    );
    assert.equal(hydratedRepairedPublished?.published_at, null);
    assert.equal(hydratedRepairedPublished?.reference_sources?.[0]?.added_at, ISO_NOW);

    const hydratedRepairedFactDates = factChecks.find(
      (item) => item.id === 'fc_repaired_created_dates'
    );
    assert.equal(hydratedRepairedFactDates?.created_at, ISO_NOW);
    assert.equal(hydratedRepairedFactDates?.updated_at, ISO_NOW);
    assert.equal(hydratedRepairedFactDates?.published_at, '2026-12-21T10:00:00.000Z');
    assert.equal(hydratedRepairedFactDates?.reference_sources?.[0]?.added_at, ISO_NOW);

    const archiveName = fs
      .readdirSync(dataDir)
      .find((name) => name.startsWith('editorial.descartados-'));
    assert.ok(archiveName, 'debe existir el archivo de descartados editoriales');
    const archive = JSON.parse(
      fs.readFileSync(path.join(dataDir, archiveName as string), 'utf8')
    ) as {
      version: number;
      store: string;
      entries: Array<{ reason: string; raw: Record<string, any> }>;
    };
    assert.equal(archive.version, 1);
    assert.equal(archive.store, 'editorial');
    assert.equal(
      archive.entries.length,
      expectedDiscarded,
      'cada registro descartado debe quedar archivado una sola vez'
    );
    for (const entry of archive.entries) {
      assert.ok(
        typeof entry.reason === 'string' && entry.reason.trim().length > 0,
        'cada descartado debe incluir motivo'
      );
      assert.ok(entry.raw && typeof entry.raw === 'object', 'cada descartado debe conservar el raw');
    }
    const archivedEmergencyIds = archive.entries
      .map((entry) => String(entry.raw?.id || ''))
      .filter((id) => id.startsWith('emg_'));
    for (const invalid of invalidEmergencies) {
      assert.ok(
        archivedEmergencyIds.includes(String(invalid.id)),
        `la emergencia inválida ${String(invalid.id)} debe quedar archivada`
      );
    }
    assert.ok(
      archive.entries.some(
        (entry) =>
          entry.raw?.title === duplicateEmergency.title &&
          entry.reason === 'emergencia_id_duplicado'
      ),
      'el duplicado por id debe quedar archivado con su motivo'
    );
    assert.ok(
      !archive.entries.some((entry) => entry.raw?.id === 'emg_repaired_event_date'),
      'una emergencia reparada no debe archivarse como descartada'
    );
    assert.ok(
      !archive.entries.some((entry) => entry.raw?.id === 'fc_repaired_published_at'),
      'una verificación reparada no debe archivarse como descartada'
    );

    // Un guardado posterior debe persistir las versiones reparadas y no reintroducir descartados.
    const created = await jsonFetch(`${server.baseUrl}/api/v1/emergencies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Emergencia nueva tras hidratación',
        category: 'inundaciones',
        alert_level: 'amarilla',
        provinces: ['Manabí'],
        cantons: 'Manta',
        issuing_org: 'Prueba de hidratación',
        summary: 'Resumen de prueba para forzar un guardado tras la hidratación editorial.',
        event_date: '2026-12-22',
        source_label: 'Fuente nueva',
        source_url: 'https://example.org/emergencia-nueva',
      }),
    });
    assert.equal(created.res.status, 201, JSON.stringify(created.body));

    const persisted = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'editorial.json'), 'utf8')
    ) as {
      data: {
        emergencies: Array<Record<string, any>>;
        fact_checks: Array<Record<string, any>>;
      };
    };
    const persistedEmergencyIds = persisted.data.emergencies.map((item) => item.id);
    assert.ok(persistedEmergencyIds.includes('emg_repaired_event_date'));
    assert.ok(persistedEmergencyIds.includes('emg_repaired_created_dates'));
    for (const invalid of invalidEmergencies) {
      assert.ok(!persistedEmergencyIds.includes(String(invalid.id)));
    }
    const persistedRepaired = persisted.data.emergencies.find(
      (item) => item.id === 'emg_repaired_event_date'
    );
    assert.equal(persistedRepaired?.event_date, ISO_NOW);
    assert.ok(!persisted.data.emergencies.some((item) => item.title === duplicateEmergency.title));

    const persistedFactCheckIds = persisted.data.fact_checks.map((item) => item.id);
    assert.ok(persistedFactCheckIds.includes('fc_repaired_published_at'));
    assert.ok(persistedFactCheckIds.includes('fc_repaired_created_dates'));
    for (const invalid of invalidFactChecks) {
      assert.ok(!persistedFactCheckIds.includes(String(invalid.id)));
    }

    // Reinicio real: lo reparado sigue presente y lo descartado no vuelve.
    await server.stop();
    server = await startTestServer({ PERSISTENCE_DIR: dataDir });

    const againEmergenciesRes = await jsonFetch(`${server.baseUrl}/api/v1/emergencies`);
    assert.equal(againEmergenciesRes.res.status, 200);
    const againEmergencyIds = (againEmergenciesRes.body.emergencies as Array<{ id: string }>).map(
      (item) => item.id
    );
    assert.ok(againEmergencyIds.includes('emg_test_saved_valid'));
    assert.ok(againEmergencyIds.includes('emg_repaired_event_date'));
    assert.ok(againEmergencyIds.includes('emg_repaired_created_dates'));
    for (const invalid of invalidEmergencies) {
      assert.ok(!againEmergencyIds.includes(String(invalid.id)));
    }

    const againFactChecksRes = await jsonFetch(`${server.baseUrl}/api/v1/factcheck`, {
      headers: teamHeaders('coordinator'),
    });
    assert.equal(againFactChecksRes.res.status, 200);
    const againFactCheckIds = (againFactChecksRes.body.items as Array<{ id: string }>).map(
      (item) => item.id
    );
    assert.ok(againFactCheckIds.includes('fc_test_saved_valid'));
    assert.ok(againFactCheckIds.includes('fc_repaired_published_at'));
    assert.ok(againFactCheckIds.includes('fc_repaired_created_dates'));
    for (const invalid of invalidFactChecks) {
      assert.ok(!againFactCheckIds.includes(String(invalid.id)));
    }
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
