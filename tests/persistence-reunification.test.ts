import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jsonFetch, startTestServer, teamHeaders, type StartedServer } from './helpers.ts';
import { releasePersistenceLocks } from '../server/persistence.ts';

test('persiste casos, claims, matches, auditoría y contadores de reunificación al reiniciar', { timeout: 90000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ayudaec-persist-reu-'));
  const env = {
    PERSISTENCE_DIR: dataDir,
    PHASE2_CONTACT_KEY: 'clave-de-prueba-persistencia-reunificacion',
  };
  let server: StartedServer | null = await startTestServer(env);

  const reporterContact = '0991234567';
  const claimantContact = 'claimant.secreto@example.org';
  const reporterName = 'Reportante Secreto Prueba';
  const claimantName = 'Familiar Secreto Prueba';
  const proofDescription = 'Prueba privada unica: cicatriz en hombro izquierdo y nombre de mascota.';
  const privateVerificationDetail = 'Detalle privado unico de verificacion: lunar en la espalda.';

  try {
    const post = async (route: string, payload: Record<string, unknown>) => {
      const { res, body } = await jsonFetch(`${server!.baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...teamHeaders(payload?.actor_role) },
        body: JSON.stringify(payload),
      });
      return { status: res.status, body: body as Record<string, any> };
    };

    // 1. Crear un caso de persona por la API (queda pendiente de revisión).
    const createdRes = await post('/api/v2/reunification/cases', {
      subject_kind: 'person',
      direction: 'missing',
      is_minor: false,
      full_name: 'Persona Persistente Prueba',
      approximate_age: '40 años',
      species_or_profile: 'Adulto',
      physical_description: 'Estatura media, cabello oscuro y chaqueta azul para prueba de persistencia.',
      distinctive_marks: 'Cicatriz visible en la muñeca derecha.',
      clothing_or_collar: 'Chaqueta azul y pantalón negro.',
      province: 'Manabí',
      canton: 'Manta',
      last_seen_zone: 'Sector de prueba persistencia',
      reporter_name: reporterName,
      reporter_contact: reporterContact,
      private_verification_detail: privateVerificationDetail,
      lopdp_consent_accepted: true,
    });
    assert.equal(createdRes.status, 201, JSON.stringify(createdRes.body));
    const createdCase = createdRes.body.case as Record<string, any>;
    assert.ok(createdCase?.id, 'el caso creado debe tener id');
    assert.equal(createdCase.status, 'pending_review');
    assert.equal(createdCase.reporter_contact, undefined, 'la respuesta no debe exponer contacto');
    assert.equal(createdCase.full_name_enc, undefined, 'la respuesta no debe exponer cifrado interno');

    // 2. Moderar el caso para que quede activo.
    const moderateRes = await post(`/api/v2/reunification/cases/${createdCase.id}/moderate`, {
      actor_role: 'super_admin',
      decision: 'approve',
      note: 'Aprobado en prueba de persistencia.',
    });
    assert.equal(moderateRes.status, 200, JSON.stringify(moderateRes.body));
    assert.equal(moderateRes.body.case?.status, 'active');

    // 3. Crear una solicitud de claim sobre el caso.
    const claimRes = await post(`/api/v2/reunification/cases/${createdCase.id}/claims`, {
      relationship_type: 'familiar',
      claimant_name: claimantName,
      claimant_contact: claimantContact,
      proof_description: proofDescription,
      in_person_id_agreed: true,
      lopdp_consent_accepted: true,
    });
    assert.equal(claimRes.status, 201, JSON.stringify(claimRes.body));
    const createdClaim = claimRes.body.claim as Record<string, any>;
    assert.ok(createdClaim?.id, 'el claim creado debe tener id');
    assert.ok(createdClaim?.claim_code, 'el claim creado debe tener código');
    assert.equal(createdClaim.claimant_contact, undefined, 'la respuesta no debe exponer contacto del reclamante');
    assert.equal(createdClaim.claimant_contact_enc, undefined, 'la respuesta no debe exponer cifrado del reclamante');

    // 4. Revisar el claim (decisión humana).
    const reviewClaimRes = await post(`/api/v2/reunification/claims/${createdClaim.id}/review`, {
      actor_role: 'official_media',
      decision: 'authorize_supervised',
      note: 'Verificación presencial supervisada aprobada en prueba.',
    });
    assert.equal(reviewClaimRes.status, 200, JSON.stringify(reviewClaimRes.body));
    assert.equal(reviewClaimRes.body.claim?.status, 'authorized_supervised');

    // 5. Comprobar el snapshot en disco y su privacidad.
    const snapshotPath = path.join(dataDir, 'reunification.json');
    assert.ok(fs.existsSync(snapshotPath), 'debe existir reunification.json');
    assert.equal(fs.statSync(snapshotPath).mode & 0o777, 0o600, 'el snapshot debe tener permisos 0600');
    const rawSnapshot = fs.readFileSync(snapshotPath, 'utf8');
    const snapshot = JSON.parse(rawSnapshot) as { version: number; data: Record<string, any> };
    assert.equal(snapshot.version, 1);
    assert.ok(Array.isArray(snapshot.data.records));
    assert.ok(Array.isArray(snapshot.data.matches));
    assert.ok(Array.isArray(snapshot.data.claims));
    assert.ok(Array.isArray(snapshot.data.audit_logs));
    assert.ok(snapshot.data.records.some((r: any) => r.id === createdCase.id), 'el caso debe estar en el snapshot');
    assert.ok(snapshot.data.claims.some((c: any) => c.id === createdClaim.id), 'el claim debe estar en el snapshot');
    assert.ok(
      snapshot.data.audit_logs.some((a: any) => a.action === 'case_submitted_pending_review'),
      'la auditoría de creación debe estar en el snapshot'
    );
    assert.ok(
      snapshot.data.audit_logs.some((a: any) => a.action === 'case_approve'),
      'la auditoría de moderación debe estar en el snapshot'
    );
    assert.ok(
      snapshot.data.audit_logs.some((a: any) => a.action === 'claim_authorize_supervised'),
      'la auditoría de revisión de claim debe estar en el snapshot'
    );
    // Secretos privados nunca en claro en el snapshot.
    for (const secret of [
      reporterContact,
      reporterName,
      claimantContact,
      claimantName,
      proofDescription,
      privateVerificationDetail,
    ]) {
      assert.ok(!rawSnapshot.includes(secret), `el snapshot no debe contener en claro: ${secret}`);
    }

    // 6. Crear un match candidato: /ai-match requiere credenciales de Gemini y red,
    // por eso se usa la función del store con el mismo PERSISTENCE_DIR.
    await server.stop();
    server = null;
    process.env.PERSISTENCE_DIR = dataDir;
    process.env.PHASE2_CONTACT_KEY = env.PHASE2_CONTACT_KEY;
    delete process.env.PERSISTENCE_DISABLED;
    const reunificationStore = await import('../server/reunificationStore.ts');
    const sourceRecord = reunificationStore.getInternalRecordById(String(createdCase.id));
    const candidateRecord = reunificationStore.getInternalRecordById('reu-p-1002');
    assert.ok(sourceRecord, 'el caso creado debe hidratarse en el store directo');
    assert.ok(candidateRecord, 'el seed encontrado debe seguir disponibles');
    const match = reunificationStore.upsertAiMatchCandidate({
      source: sourceRecord,
      candidate: candidateRecord,
      affinity_band: 'media',
      matching_signals: ['Edad compatible', 'Zona cercana'],
      divergences: ['Ropa distinta'],
      verification_checklist: ['Confirmar seña privada'],
      ai_rationale: 'Prueba de persistencia de coincidencia sugerida.',
    });
    assert.ok(match.id, 'el match debe tener id');

    // El proceso padre escribió en el snapshot con el store directo y conserva
    // el lock de escritor único. Se libera antes de arrancar el servidor hijo.
    releasePersistenceLocks();

    // 7. Reiniciar el servidor con el mismo directorio de persistencia.
    server = await startTestServer(env);
    const get = async (route: string) => {
      const { res, body } = await jsonFetch(`${server!.baseUrl}${route}`, { headers: teamHeaders('super_admin') });
      assert.equal(res.status, 200, `${route} respondió ${res.status}`);
      return body as Record<string, any>;
    };

    const list = await get('/api/v2/reunification/cases?review=1');
    const cases = list.cases as Array<Record<string, any>>;
    const claims = list.claims as Array<Record<string, any>>;
    const matches = list.matches as Array<Record<string, any>>;
    const auditLogs = list.audit_logs as Array<Record<string, any>>;

    const persistedCase = cases.find((c) => c.id === createdCase.id);
    assert.ok(persistedCase, 'el caso debe seguir después del reinicio');
    assert.equal(persistedCase.status, 'active', 'el estado moderado debe persistir');
    const persistedClaim = claims.find((c) => c.id === createdClaim.id);
    assert.ok(persistedClaim, 'el claim debe seguir después del reinicio');
    assert.equal(persistedClaim.status, 'authorized_supervised', 'el estado del claim debe persistir');
    const persistedMatch = matches.find((m) => m.id === match.id);
    assert.ok(persistedMatch, 'el match debe seguir después del reinicio');
    assert.equal(persistedMatch.human_status, 'pending_human_review');
    assert.ok(
      auditLogs.some((a) => a.action === 'case_submitted_pending_review') &&
        auditLogs.some((a) => a.action === 'case_approve') &&
        auditLogs.some((a) => a.action === 'claim_submitted_for_verification') &&
        auditLogs.some((a) => a.action === 'claim_authorize_supervised') &&
        auditLogs.some((a) => a.action === 'ai_candidate_match_suggested'),
      'la auditoría debe conservarse después del reinicio'
    );

    // 8. Los contadores no deben colisionar al crear nuevos casos y claims.
    const secondCaseRes = await post('/api/v2/reunification/cases', {
      subject_kind: 'person',
      direction: 'found',
      is_minor: false,
      full_name: 'Segunda Persona Persistente',
      physical_description: 'Descripción física suficiente para el segundo caso de prueba persistente.',
      province: 'Manabí',
      canton: 'Manta',
      last_seen_zone: 'Zona de prueba dos',
      reporter_name: 'Reportante Dos',
      reporter_contact: 'reportante.dos@example.org',
      lopdp_consent_accepted: true,
    });
    assert.equal(secondCaseRes.status, 201, JSON.stringify(secondCaseRes.body));
    const secondCase = secondCaseRes.body.case as Record<string, any>;
    assert.notEqual(secondCase.case_code, createdCase.case_code, 'el nuevo caso no debe colisionar');
    const firstSeq = Number(String(createdCase.case_code).split('-').pop());
    const secondSeq = Number(String(secondCase.case_code).split('-').pop());
    assert.equal(secondSeq, firstSeq + 1, 'el secuencial de personas debe continuar');

    const petRes = await post('/api/v2/reunification/cases', {
      subject_kind: 'pet',
      direction: 'found',
      full_name: 'Mascota Persistente Prueba',
      species_or_profile: 'Perro mestizo',
      physical_description: 'Perro mediano de pelaje claro para la prueba de persistencia de mascotas.',
      province: 'Guayas',
      canton: 'Durán',
      last_seen_zone: 'Zona de prueba mascota',
      reporter_name: 'Reportante Mascota',
      reporter_contact: 'mascota@example.org',
      lopdp_consent_accepted: true,
    });
    assert.equal(petRes.status, 201, JSON.stringify(petRes.body));
    const petCase = petRes.body.case as Record<string, any>;
    assert.equal(petCase.case_code, 'REU-M-2026-0004', 'el secuencial de mascotas no debe colisionar con los seeds');

    // Un caso sin aprobar no se muestra ni admite solicitudes.
    const secondModerateRes = await post(`/api/v2/reunification/cases/${secondCase.id}/moderate`, {
      actor_role: 'super_admin',
      decision: 'approve',
      note: 'Segundo caso aprobado en prueba de persistencia.',
    });
    assert.equal(secondModerateRes.status, 200, JSON.stringify(secondModerateRes.body));

    const secondClaimRes = await post(`/api/v2/reunification/cases/${secondCase.id}/claims`, {
      relationship_type: 'vecino',
      claimant_name: 'Vecino Secreto Prueba',
      claimant_contact: 'vecino@example.org',
      proof_description: 'Detalle privado del segundo reclamo para validar el secuencial persistente.',
      in_person_id_agreed: true,
      lopdp_consent_accepted: true,
    });
    assert.equal(secondClaimRes.status, 201, JSON.stringify(secondClaimRes.body));
    const secondClaim = secondClaimRes.body.claim as Record<string, any>;
    assert.notEqual(secondClaim.claim_code, createdClaim.claim_code, 'el segundo claim no debe colisionar');
    const secondClaimSeq = Number(String(secondClaim.claim_code).split('-').pop());
    const firstClaimSeq = Number(String(createdClaim.claim_code).split('-').pop());
    assert.equal(secondClaimSeq, firstClaimSeq + 1, 'el secuencial de claims debe continuar');

    // 9. Revisar el match por HTTP y verificar que el estado quede persistido.
    const matchReviewRes = await post(`/api/v2/reunification/matches/${match.id}/review`, {
      actor_role: 'super_admin',
      decision: 'confirm_reunion',
      note: 'Coincidencia confirmada para verificación humana en prueba.',
    });
    assert.equal(matchReviewRes.status, 200, JSON.stringify(matchReviewRes.body));
    assert.equal(matchReviewRes.body.match?.human_status, 'confirmed_reunion');
    const snapshotAfter = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as { data: Record<string, any> };
    assert.ok(
      snapshotAfter.data.matches.some(
        (m: any) => m.id === match.id && m.human_status === 'confirmed_reunion'
      ),
      'la revisión del match debe persistirse en el snapshot'
    );
    assert.ok(
      snapshotAfter.data.records.some((r: any) => r.id === secondCase.id),
      'el segundo caso debe agregarse al snapshot'
    );

    // La ficha de un menor sigue privada y sin foto después de aprobarla y reiniciar,
    // aunque el archivo guardado venga de una versión que sí aceptaba la foto.
    const minorRes = await post('/api/v2/reunification/cases', {
      subject_kind: 'person', direction: 'missing', is_minor: true, guardian_authorization: true,
      full_name: 'Menor Persistente Prueba', physical_description: 'Descripción ficticia de una ficha privada.',
      province: 'Manabí', canton: 'Manta', last_seen_zone: 'Zona privada de prueba',
      reporter_name: 'Representante Prueba', reporter_contact: 'representante@example.org', lopdp_consent_accepted: true,
    });
    assert.equal(minorRes.status, 201, JSON.stringify(minorRes.body));
    const minorId = String(minorRes.body.case.id);
    const minorApproved = await post(`/api/v2/reunification/cases/${minorId}/moderate`, {
      actor_role: 'super_admin', decision: 'approve', note: 'Aprobado en prueba.',
    });
    assert.equal(minorApproved.status, 200, JSON.stringify(minorApproved.body));
    await server.stop();
    server = null;
    const oldPhoto = 'data:image/jpeg;base64,FOTOANTIGUA';
    const stored = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    stored.data.records.find((r: any) => r.id === minorId).photo_data_url = oldPhoto;
    fs.writeFileSync(snapshotPath, JSON.stringify(stored));
    server = await startTestServer(env);
    const reviewed = (await get('/api/v2/reunification/cases?review=1')).cases as Array<Record<string, any>>;
    const minorCase = reviewed.find((c) => c.id === minorId);
    assert.equal(minorCase?.status, 'active', 'el equipo sigue viendo la ficha del menor');
    assert.equal(minorCase?.photo_preview_url, null);
    const open = JSON.stringify((await jsonFetch(`${server.baseUrl}/api/v2/reunification/cases`)).body);
    assert.ok(!open.includes(minorId) && !open.includes('Zona privada de prueba'), 'el público no ve la ficha del menor');
    assert.ok(!fs.readFileSync(snapshotPath, 'utf8').includes('FOTOANTIGUA'), 'la foto antigua se borra del disco');

    // 10. Las respuestas públicas no exponen contacto directo ni campos cifrados.
    const publicJson = JSON.stringify(list);
    for (const secret of [reporterContact, claimantContact, proofDescription, privateVerificationDetail]) {
      assert.ok(!publicJson.includes(secret), `la API pública no debe exponer: ${secret}`);
    }
    for (const item of cases) {
      assert.equal(item.reporter_contact_enc, undefined);
      assert.equal(item.full_name_enc, undefined);
      assert.equal(item.reporter_name_enc, undefined);
      assert.equal(item.private_verification_secret_enc, undefined);
    }
    for (const item of claims) {
      assert.equal(item.claimant_contact_enc, undefined);
      assert.equal(item.claimant_name_enc, undefined);
      assert.equal(item.proof_description_enc, undefined);
    }
  } finally {
    if (server) await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
