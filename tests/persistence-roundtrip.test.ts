import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N_INTAKE = 700;
const N_INFRA = 700;
const EMERGENCY_TITLE = 'Emergencia de prueba con fecha de texto libre';

function runStoreChild(dataDir: string, script: string, timeout = 180000): Record<string, any> {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    {
      cwd: ROOT,
      env: { ...process.env, PERSISTENCE_DIR: dataDir, PERSISTENCE_DISABLED: '', NODE_ENV: 'test' },
      encoding: 'utf8',
      timeout,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  assert.equal(result.status, 0, `falló el proceso hijo: ${result.stderr || result.stdout}`);
  const line = result.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => l.startsWith('{'))
    .pop();
  assert.ok(line, `el proceso hijo no devolvió JSON: ${result.stdout}`);
  return JSON.parse(line);
}

test('700 reportes ciudadanos, 700 de infraestructura y una emergencia sobreviven a recargar y guardar', { timeout: 240000 }, () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-roundtrip-'));
  try {
    const created = runStoreChild(
      dataDir,
      `
        const intake = await import('./server/intakeStore.ts');
        const infra = await import('./server/infrastructureStore.ts');
        const editorial = await import('./server/editorialStore.ts');
        const seedIntake = intake.listAllIntakeItemsRaw().length;
        const seedInfra = infra.listInfrastructureReports().length;
        for (let i = 0; i < ${N_INTAKE}; i++) {
          intake.createIntakeReport({
            raw_input: 'Reporte ciudadano de prueba ' + i + ' con agua y alimentos en Manta.',
            category: 'acopio',
            province: 'Manabí',
            city: 'Manta',
            address_or_ref: 'Calle de prueba ' + i,
          });
        }
        for (let i = 0; i < ${N_INFRA}; i++) {
          infra.createInfrastructureReport({
            category: 'via_colapsada',
            title: 'Vía de prueba ' + i,
            description: 'Descripción de la vía de prueba número ' + i + ' en Manabí.',
            urgency: 'alta',
            province: 'Manabí',
            canton: 'Manta',
            latitude: -1.05 - (i % 10) * 0.001,
            longitude: -80.45,
            source_mode: 'online',
            idempotency_key: 'roundtrip-infra-' + i,
          });
        }
        const emergency = editorial.createEmergency({
          title: ${JSON.stringify(EMERGENCY_TITLE)},
          category: 'inundaciones',
          alert_level: 'naranja',
          provinces: ['Manabí'],
          cantons: 'Manta',
          issuing_org: 'Equipo de prueba',
          summary: 'Emergencia creada con una fecha de texto libre para probar la reparación.',
          event_date: 'ayer en la noche',
          sources: [{ label: 'Fuente de prueba', url: 'https://example.org/emergencia', added_at: '2026-12-22T10:00:00.000Z' }],
          recommended_categories: [],
          submitted_by_role: 'super_admin',
          auto_validate_by_editor: true,
        });
        const intakeItems = intake.listAllIntakeItemsRaw();
        const infraReports = infra.listInfrastructureReports();
        const output = {
          seedIntake,
          seedInfra,
          intake: intakeItems.length,
          intakeCodes: new Set(intakeItems.map((item) => item.code)).size,
          infra: infraReports.length,
          infraFolios: new Set(infraReports.map((item) => item.folio)).size,
          emergencyId: emergency.id,
        };
        process.stdout.write(JSON.stringify(output) + '\\n');
      `
    );

    assert.equal(created.intake, N_INTAKE + created.seedIntake, 'deben quedar los 700 reportes ciudadanos y los seeds');
    assert.equal(created.infra, N_INFRA + created.seedInfra, 'deben quedar los 700 reportes de infraestructura y los seeds');
    assert.ok(created.emergencyId, 'la emergencia debe tener id');

    const reloaded = runStoreChild(
      dataDir,
      `
        const intake = await import('./server/intakeStore.ts');
        const infra = await import('./server/infrastructureStore.ts');
        const editorial = await import('./server/editorialStore.ts');
        const beforeIntake = intake.listAllIntakeItemsRaw();
        const beforeInfra = infra.listInfrastructureReports();
        const emergency = editorial.listEmergencies().find((item) => item.id === ${JSON.stringify(created.emergencyId)});
        intake.createIntakeReport({
          raw_input: 'Reporte adicional que fuerza el guardado del snapshot ciudadano.',
          category: 'acopio',
          province: 'Manabí',
          city: 'Manta',
        });
        infra.createInfrastructureReport({
          category: 'via_colapsada',
          title: 'Vía adicional para forzar guardado',
          description: 'Reporte adicional que fuerza el guardado del snapshot de infraestructura.',
          urgency: 'media',
          province: 'Manabí',
          canton: 'Manta',
          latitude: -1.06,
          longitude: -80.46,
          source_mode: 'online',
          idempotency_key: 'roundtrip-infra-extra',
        });
        const output = {
          intakeBefore: beforeIntake.length,
          infraBefore: beforeInfra.length,
          intakeAfter: intake.listAllIntakeItemsRaw().length,
          infraAfter: infra.listInfrastructureReports().length,
          emergencyFound: Boolean(emergency),
          eventDate: emergency ? emergency.event_date : null,
        };
        process.stdout.write(JSON.stringify(output) + '\\n');
      `
    );

    assert.equal(reloaded.intakeBefore, created.intake, 'no se debe perder ningún reporte ciudadano al recargar');
    assert.equal(reloaded.infraBefore, created.infra, 'no se debe perder ningún reporte de infraestructura al recargar');
    assert.equal(reloaded.intakeAfter, created.intake + 1);
    assert.equal(reloaded.infraAfter, created.infra + 1);
    assert.equal(reloaded.emergencyFound, true, 'la emergencia con fecha de texto libre debe sobrevivir');
    assert.notEqual(reloaded.eventDate, 'ayer en la noche');
    assert.ok(Number.isFinite(Date.parse(String(reloaded.eventDate))), `event_date no quedó en fecha válida: ${reloaded.eventDate}`);

    const finalCounts = runStoreChild(
      dataDir,
      `
        const intake = await import('./server/intakeStore.ts');
        const infra = await import('./server/infrastructureStore.ts');
        process.stdout.write(JSON.stringify({
          intake: intake.listAllIntakeItemsRaw().length,
          infra: infra.listInfrastructureReports().length,
        }) + '\\n');
      `
    );

    assert.equal(finalCounts.intake, reloaded.intakeAfter, 'el segundo guardado no debe perder ciudadanos');
    assert.equal(finalCounts.infra, reloaded.infraAfter, 'el segundo guardado no debe perder infraestructura');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
