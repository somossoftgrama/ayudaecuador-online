import crypto from 'node:crypto';
import { EL_NINO_2026_RECORDS } from './elNino2026Seed.ts';
import {
  firstValidDate,
  flushDiscarded,
  loadPersisted,
  logHydrationSummary,
  mergeSavedWithSeeds,
  recordDiscarded,
  refreshUntouched,
  savePersisted,
} from './persistence.ts';

export type InfraCategory =
  | 'dano_estructural'
  | 'via_colapsada'
  | 'puente_afectado'
  | 'maquinaria_pesada'
  | 'socorro_rescate'
  | 'apoyo_aereo';

export type InfraUrgency = 'critica' | 'alta' | 'media' | 'baja';

export type InfraStatus = 'reportado' | 'en_evaluacion' | 'atendido' | 'cerrado';

export interface InfraHistoryEvent {
  status: InfraStatus;
  timestamp: string;
  actor_role: string;
  note: string;
}

export interface InfrastructureReport {
  id: string;
  folio: string;
  idempotency_key: string | null;
  category: InfraCategory;
  title: string;
  description: string;
  urgency: InfraUrgency;
  province: string;
  canton: string;
  latitude: number;
  longitude: number;
  /** Qué tan exacta es la ubicación, en palabras de quien lee. */
  location_note?: string;
  address_reference?: string | null;
  source_uri?: string | null;
  evidence_url: string | null;
  evidence_sha256: string | null;
  status: InfraStatus;
  assigned_entity: string | null;
  source_mode: 'online' | 'offline_sync';
  created_at: string;
  updated_at: string;
  history: InfraHistoryEvent[];
}

export const INFRA_CATEGORIES: Array<{ id: InfraCategory; label: string }> = [
  { id: 'dano_estructural', label: 'Daños estructurales' },
  { id: 'via_colapsada', label: 'Vías colapsadas' },
  { id: 'puente_afectado', label: 'Puentes afectados' },
  { id: 'maquinaria_pesada', label: 'Maquinaria pesada' },
  { id: 'socorro_rescate', label: 'Socorro y rescate' },
  { id: 'apoyo_aereo', label: 'Apoyo aéreo (helicóptero)' },
];

const VALID_CATS = new Set<InfraCategory>(INFRA_CATEGORIES.map((c) => c.id));
const VALID_URG = new Set<InfraUrgency>(['critica', 'alta', 'media', 'baja']);
const VALID_STATUS = new Set<InfraStatus>(['reportado', 'en_evaluacion', 'atendido', 'cerrado']);

export function isValidInfraCategory(raw: unknown): raw is InfraCategory {
  return VALID_CATS.has(String(raw || '') as InfraCategory);
}

export function isValidInfraUrgency(raw: unknown): raw is InfraUrgency {
  return VALID_URG.has(String(raw || '') as InfraUrgency);
}

export function isValidInfraStatus(raw: unknown): raw is InfraStatus {
  return VALID_STATUS.has(String(raw || '') as InfraStatus);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const INFRA_STORE_NAME = 'infrastructure';
const DEFAULT_URGENCY: InfraUrgency = 'alta';
const DEFAULT_STATUS: InfraStatus = 'reportado';
const DEFAULT_SOURCE_MODE: InfrastructureReport['source_mode'] = 'online';
const DEFAULT_PROVINCE = 'No especificada';
const EVIDENCE_SHA256_RE = /^[a-f0-9]{16,64}$/i;

const INFRA_TEXT_LIMITS = {
  title: 140,
  description: 1000,
  province: 80,
  canton: 80,
  location_note: 400,
  address_reference: 240,
  source_uri: 400,
  evidence_url: 400,
  assigned_entity: 120,
  idempotency_key: 120,
  actor_role: 80,
  note: 500,
} as const;

type SanitizedInfrastructure =
  | { ok: true; record: InfrastructureReport; repaired: boolean }
  | { ok: false; reason: string };

function truncateText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function cleanRequiredText(
  value: unknown,
  max: number,
  fallback: string
): { value: string; changed: boolean } {
  if (typeof value !== 'string') return { value: fallback, changed: true };
  const trimmed = value.trim();
  const result = truncateText(trimmed || fallback, max);
  return { value: result, changed: result !== value };
}

function cleanOptionalText(value: unknown, max: number): { value: string | null; changed: boolean } {
  if (value === undefined || value === null) return { value: null, changed: false };
  if (typeof value !== 'string') return { value: null, changed: true };
  const trimmed = value.trim();
  const result = trimmed ? truncateText(trimmed, max) : null;
  return { value: result, changed: result !== value };
}

/** Acepta números y textos numéricos; cualquier otra cosa deja el reporte sin ubicación válida. */
function parseCoordinate(value: unknown, limit: number): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && Math.abs(parsed) <= limit ? parsed : null;
  }
  return null;
}

function infraCategoryLabel(category: InfraCategory): string {
  return INFRA_CATEGORIES.find((item) => item.id === category)?.label || 'Reporte de infraestructura';
}

/**
 * Repara un reporte guardado en lugar de descartarlo. Solo se rechaza lo que no
 * se puede reconstruir sin inventar datos: identidad, categoría o ubicación esencial.
 * Los campos secundarios (fechas, historial, hash de evidencia, textos opcionales,
 * urgencia, estado y modo de origen) se normalizan con valores por defecto.
 */
function sanitizeInfrastructureReport(raw: unknown): SanitizedInfrastructure {
  if (!isPlainObject(raw)) return { ok: false, reason: 'forma_invalida' };
  let repaired = false;

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const folio = typeof raw.folio === 'string' ? raw.folio.trim() : '';
  if (!id || !folio) return { ok: false, reason: 'identidad_invalida' };
  if (id !== raw.id || folio !== raw.folio) repaired = true;

  const rawCategory = typeof raw.category === 'string' ? raw.category.trim() : '';
  if (!VALID_CATS.has(rawCategory as InfraCategory)) {
    return { ok: false, reason: 'categoria_invalida' };
  }
  const category = rawCategory as InfraCategory;
  if (category !== raw.category) repaired = true;

  const latitude = parseCoordinate(raw.latitude, 90);
  const longitude = parseCoordinate(raw.longitude, 180);
  if (latitude === null || longitude === null) return { ok: false, reason: 'ubicacion_invalida' };
  if (latitude !== raw.latitude || longitude !== raw.longitude) repaired = true;

  const rawUrgency = typeof raw.urgency === 'string' ? raw.urgency.trim() : '';
  const urgency = VALID_URG.has(rawUrgency as InfraUrgency)
    ? (rawUrgency as InfraUrgency)
    : DEFAULT_URGENCY;
  if (urgency !== raw.urgency) repaired = true;

  const rawStatus = typeof raw.status === 'string' ? raw.status.trim() : '';
  const status = VALID_STATUS.has(rawStatus as InfraStatus)
    ? (rawStatus as InfraStatus)
    : DEFAULT_STATUS;
  if (status !== raw.status) repaired = true;

  const rawSourceMode = typeof raw.source_mode === 'string' ? raw.source_mode.trim() : '';
  const sourceMode =
    rawSourceMode === 'online' || rawSourceMode === 'offline_sync'
      ? rawSourceMode
      : DEFAULT_SOURCE_MODE;
  if (sourceMode !== raw.source_mode) repaired = true;

  const title = cleanRequiredText(raw.title, INFRA_TEXT_LIMITS.title, infraCategoryLabel(category));
  const description = cleanRequiredText(raw.description, INFRA_TEXT_LIMITS.description, '');
  const province = cleanRequiredText(raw.province, INFRA_TEXT_LIMITS.province, DEFAULT_PROVINCE);
  const canton = cleanRequiredText(raw.canton, INFRA_TEXT_LIMITS.canton, province.value);
  if (title.changed || description.changed || province.changed || canton.changed) repaired = true;

  const idempotencyKey = cleanOptionalText(raw.idempotency_key, INFRA_TEXT_LIMITS.idempotency_key);
  const locationNote = cleanOptionalText(raw.location_note, INFRA_TEXT_LIMITS.location_note);
  const addressReference = cleanOptionalText(raw.address_reference, INFRA_TEXT_LIMITS.address_reference);
  const sourceUri = cleanOptionalText(raw.source_uri, INFRA_TEXT_LIMITS.source_uri);
  const evidenceUrl = cleanOptionalText(raw.evidence_url, INFRA_TEXT_LIMITS.evidence_url);
  const assignedEntity = cleanOptionalText(raw.assigned_entity, INFRA_TEXT_LIMITS.assigned_entity);
  if (
    idempotencyKey.changed ||
    locationNote.changed ||
    addressReference.changed ||
    sourceUri.changed ||
    evidenceUrl.changed ||
    assignedEntity.changed
  ) {
    repaired = true;
  }

  let evidenceSha256: string | null = null;
  if (typeof raw.evidence_sha256 === 'string') {
    const trimmed = raw.evidence_sha256.trim();
    if (EVIDENCE_SHA256_RE.test(trimmed)) evidenceSha256 = trimmed.toLowerCase();
  }
  const rawSha = typeof raw.evidence_sha256 === 'string' ? raw.evidence_sha256 : null;
  if (evidenceSha256 !== rawSha) repaired = true;

  const rawHistory = Array.isArray(raw.history) ? raw.history : [];
  if (!Array.isArray(raw.history)) repaired = true;
  const validHistoryDates = rawHistory
    .filter(isPlainObject)
    .map((event) => firstValidDate(event.timestamp))
    .filter((value): value is string => value !== null);

  const nowIso = new Date().toISOString();
  const createdAt =
    firstValidDate(raw.created_at, raw.updated_at, validHistoryDates[0], validHistoryDates.at(-1)) ??
    nowIso;
  const updatedAt =
    firstValidDate(raw.updated_at, raw.created_at, validHistoryDates.at(-1), createdAt) ?? createdAt;
  if (createdAt !== raw.created_at || updatedAt !== raw.updated_at) repaired = true;

  const history: InfraHistoryEvent[] = [];
  for (const event of rawHistory) {
    if (!isPlainObject(event)) {
      repaired = true;
      continue;
    }
    const eventStatusRaw = typeof event.status === 'string' ? event.status.trim() : '';
    if (!VALID_STATUS.has(eventStatusRaw as InfraStatus)) {
      repaired = true;
      continue;
    }
    const eventStatus = eventStatusRaw as InfraStatus;
    const timestamp = firstValidDate(event.timestamp, updatedAt, createdAt) ?? updatedAt;
    const actorRole = cleanRequiredText(event.actor_role, INFRA_TEXT_LIMITS.actor_role, 'sistema');
    const note = cleanRequiredText(event.note, INFRA_TEXT_LIMITS.note, '');
    if (
      eventStatus !== event.status ||
      timestamp !== event.timestamp ||
      actorRole.changed ||
      note.changed
    ) {
      repaired = true;
    }
    history.push({
      status: eventStatus,
      timestamp,
      actor_role: actorRole.value,
      note: note.value,
    });
  }
  if (history.length === 0) {
    repaired = true;
    history.push({
      status,
      timestamp: updatedAt,
      actor_role: 'hidratacion',
      note: 'Historial reconstruido al hidratar el reporte.',
    });
  }

  const record: InfrastructureReport = {
    id,
    folio,
    idempotency_key: idempotencyKey.value,
    category,
    title: title.value,
    description: description.value,
    urgency,
    province: province.value,
    canton: canton.value,
    latitude,
    longitude,
    evidence_url: evidenceUrl.value,
    evidence_sha256: evidenceSha256,
    status,
    assigned_entity: assignedEntity.value,
    source_mode: sourceMode,
    created_at: createdAt,
    updated_at: updatedAt,
    history,
  };
  if (locationNote.value !== null) record.location_note = locationNote.value;
  if (addressReference.value !== null || raw.address_reference !== undefined) {
    record.address_reference = addressReference.value;
  }
  if (sourceUri.value !== null || raw.source_uri !== undefined) {
    record.source_uri = sourceUri.value;
  }
  return { ok: true, record, repaired };
}

function seedElNinoRoads(): InfrastructureReport[] {
  const byId = new Map(EL_NINO_2026_RECORDS.map((r) => [r.id, r]));
  const defs: Array<{
    seedId: string;
    folio: string;
    category: InfraCategory;
    urgency: InfraUrgency;
    status: InfraStatus;
    lat: number;
    lng: number;
    where: string;
    assigned: string | null;
  }> = [
    { seedId: 'v-03', folio: 'INF-EC-2026-V03', category: 'via_colapsada', urgency: 'critica', status: 'en_evaluacion', lat: -0.29397, lng: -79.06069, where: 'La fuente dice km 82 y 83. Marcamos esa zona contando desde Alóag.', assigned: 'ECU 911 Portoviejo / MIT' },
    { seedId: 'v-05', folio: 'INF-EC-2026-V05', category: 'via_colapsada', urgency: 'critica', status: 'en_evaluacion', lat: -0.52299, lng: -80.43987, where: 'La fuente nombra el tramo San Vicente – Canoa. Marcamos la zona de Briceño.', assigned: 'Ministerio de Infraestructura y Transporte' },
    { seedId: 'v-06', folio: 'INF-EC-2026-V06', category: 'via_colapsada', urgency: 'alta', status: 'en_evaluacion', lat: -2.02458, lng: -80.72030, where: 'La fuente dice «a la altura de Colonche», sin punto exacto.', assigned: 'ECU 911 Zonal 5-8' },
    { seedId: 'v-07', folio: 'INF-EC-2026-V07', category: 'via_colapsada', urgency: 'media', status: 'en_evaluacion', lat: -1.81866, lng: -79.12828, where: 'La fuente nombra Huilluloma, entre San Miguel y Balsapamba, sin punto exacto.', assigned: 'Ministerio de Infraestructura y Transporte' },
    { seedId: 'v-10', folio: 'INF-EC-2026-V10', category: 'puente_afectado', urgency: 'alta', status: 'reportado', lat: -1.84484, lng: -79.54795, where: 'La fuente nombra la vía Babahoyo – Jujan, sin punto exacto.', assigned: 'ECU 911 / SNGR Los Ríos' },
    { seedId: 'v-11', folio: 'INF-EC-2026-V11', category: 'via_colapsada', urgency: 'media', status: 'reportado', lat: -1.07084, lng: -80.55263, where: 'La fuente nombra la vía Montecristi – Portoviejo, sin punto exacto.', assigned: 'Oromar TV (reporte medio)' },
    { seedId: 'v-12', folio: 'INF-EC-2026-V12', category: 'via_colapsada', urgency: 'alta', status: 'reportado', lat: -1.60995, lng: -80.83247, where: 'La fuente nombra la vía Ayampe – Puerto López, sin punto exacto.', assigned: 'ECU 911 Portoviejo' },
    { seedId: 'v-16', folio: 'INF-EC-2026-V16', category: 'via_colapsada', urgency: 'critica', status: 'en_evaluacion', lat: -0.85412, lng: -80.46919, where: 'La fuente nombra la vía Cañitas – Charapotó. Marcamos el recinto Cañitas.', assigned: 'ECU 911 Portoviejo' },
    { seedId: 'v-17', folio: 'INF-EC-2026-V17', category: 'via_colapsada', urgency: 'critica', status: 'en_evaluacion', lat: -1.67175, lng: -79.46260, where: 'La fuente nombra el ingreso a Caracol. Marcamos el centro de la parroquia.', assigned: 'ECU 911 / Prefectura de Los Ríos' },
  ];

  const out: InfrastructureReport[] = [];
  for (const def of defs) {
    const rec = byId.get(def.seedId);
    if (!rec) continue;
    const altNote = rec.alternate_route ? ` Ruta alterna: ${rec.alternate_route}.` : '';
    const refNote = ' Coordenadas referenciales del sector; confirmar punto exacto en sitio.';
    out.push({
      id: `inf_seed_${def.seedId}`,
      folio: def.folio,
      idempotency_key: `seed_${def.seedId}`,
      category: def.category,
      title: rec.title,
      description: `${rec.summary}${altNote}${refNote}`,
      urgency: def.urgency,
      province: rec.province,
      canton: rec.city,
      latitude: def.lat,
      longitude: def.lng,
      location_note: def.where,
      address_reference: rec.address_or_ref || rec.city,
      source_uri: rec.source_uri,
      evidence_url: rec.source_uri,
      evidence_sha256: null,
      status: def.status,
      assigned_entity: def.assigned,
      source_mode: 'online',
      created_at: rec.published_at,
      updated_at: rec.published_at,
      history: [
        ...(rec.earlier ?? []).map((e) => ({ status: def.status, timestamp: e.published_at, actor_role: 'curated_seed', note: `Antes: ${e.title}. Fuente: ${e.source_name}, ${e.source_uri}` })),
        {
          status: def.status,
          timestamp: rec.published_at,
          actor_role: 'curated_seed',
          note: `Importado desde ${rec.source_name} (${rec.published_at.slice(0, 10)}).${rec.verification_note ? ` ${rec.verification_note}` : ''}`,
        },
      ],
    });
  }
  return out;
}

const infraStore: InfrastructureReport[] = seedElNinoRoads();

function persistInfrastructureState(): void {
  savePersisted<InfrastructureReport[]>(INFRA_STORE_NAME, infraStore);
}

const savedInfrastructure = loadPersisted<unknown>(INFRA_STORE_NAME);
if (Array.isArray(savedInfrastructure)) {
  const seeds = new Map(infraStore.map((item) => [item.id, item]));
  const seenIds = new Set<string>();
  const accepted: InfrastructureReport[] = [];
  const reasons: Record<string, number> = {};
  let discarded = 0;
  let repairedCount = 0;

  const discard = (raw: unknown, reason: string): void => {
    discarded += 1;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    recordDiscarded(INFRA_STORE_NAME, raw, reason);
  };

  for (const raw of savedInfrastructure) {
    const result = sanitizeInfrastructureReport(raw);
    if (!result.ok) {
      discard(raw, result.reason);
      continue;
    }
    const item = result.record;
    // El id es la única identidad: un folio repetido con otro id conserva ambos reportes.
    if (seenIds.has(item.id)) {
      discard(raw, 'id_duplicado');
      continue;
    }
    seenIds.add(item.id);
    if (result.repaired) repairedCount += 1;
    accepted.push(item);
  }

  // Los datos base que nadie tocó se actualizan desde el código; la ubicación de los seeds también.
  const located = refreshUntouched(infraStore, accepted).map((item) => {
    const seed = seeds.get(item.id);
    return seed
      ? { ...item, latitude: seed.latitude, longitude: seed.longitude, location_note: seed.location_note }
      : item;
  });

  // Lo descartado se archiva antes de que cualquier guardado posterior pueda sobrescribir la instantánea.
  flushDiscarded(INFRA_STORE_NAME);
  logHydrationSummary({
    store: INFRA_STORE_NAME,
    kept: located.length,
    discarded,
    repaired: repairedCount,
    reasons: discarded > 0 ? reasons : undefined,
  });

  const merged = mergeSavedWithSeeds(infraStore, located);
  infraStore.splice(0, infraStore.length, ...merged);
}

export function listInfrastructureReports(filters?: {
  province?: string;
  category?: string;
  urgency?: string;
  status?: string;
}): InfrastructureReport[] {
  const prov = (filters?.province || '').trim().toLowerCase();
  const cat = (filters?.category || '').trim();
  const urg = (filters?.urgency || '').trim();
  const st = (filters?.status || '').trim();

  return infraStore.filter((item) => {
    if (prov && item.province.toLowerCase() !== prov) return false;
    if (cat && item.category !== cat) return false;
    if (urg && item.urgency !== urg) return false;
    if (st && item.status !== st) return false;
    return true;
  });
}

export function createInfrastructureReport(input: {
  category: InfraCategory;
  title: string;
  description: string;
  urgency: InfraUrgency;
  province: string;
  canton: string;
  latitude: number;
  longitude: number;
  evidence_url?: string | null;
  evidence_sha256?: string | null;
  source_mode: 'online' | 'offline_sync';
  idempotency_key?: string | null;
}): { report: InfrastructureReport; deduplicated: boolean } {
  const key = input.idempotency_key?.trim() || null;
  if (key) {
    const existing = infraStore.find((r) => r.idempotency_key === key);
    if (existing) return { report: existing, deduplicated: true };
  }

  const now = new Date().toISOString();
  const folio = `INF-EC-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const cleanHash =
    input.evidence_sha256 && EVIDENCE_SHA256_RE.test(input.evidence_sha256.trim())
      ? input.evidence_sha256.trim().toLowerCase()
      : null;

  const record: InfrastructureReport = {
    id: `inf_${crypto.randomBytes(6).toString('hex')}`,
    folio,
    idempotency_key: key,
    category: input.category,
    title: input.title.trim().slice(0, 140),
    description: input.description.trim().slice(0, 1000),
    urgency: input.urgency,
    province: input.province.trim().slice(0, 80),
    canton: input.canton.trim().slice(0, 80),
    latitude: input.latitude,
    longitude: input.longitude,
    evidence_url: input.evidence_url?.trim().slice(0, 400) || null,
    evidence_sha256: cleanHash,
    status: 'reportado',
    assigned_entity: null,
    source_mode: input.source_mode,
    created_at: now,
    updated_at: now,
    history: [
      {
        status: 'reportado',
        timestamp: now,
        actor_role: input.source_mode === 'offline_sync' ? 'field_offline' : 'reporter',
        note:
          input.source_mode === 'offline_sync'
            ? 'Reporte recibido vía sincronización offline.'
            : 'Reporte registrado en plataforma.',
      },
    ],
  };

  infraStore.unshift(record);
  persistInfrastructureState();
  return { report: record, deduplicated: false };
}

export function updateInfrastructureReport(input: {
  id: string;
  status: InfraStatus;
  assigned_entity?: string | null;
  actor_role: string;
  note?: string;
}): InfrastructureReport | null {
  const item = infraStore.find((r) => r.id === input.id || r.folio === input.id);
  if (!item) return null;

  item.status = input.status;
  if (input.assigned_entity !== undefined) {
    item.assigned_entity = input.assigned_entity ? input.assigned_entity.trim().slice(0, 120) : null;
  }
  item.updated_at = new Date().toISOString();
  item.history.push({
    status: input.status,
    timestamp: item.updated_at,
    actor_role: input.actor_role,
    note:
      input.note?.trim().slice(0, 240) ||
      `Estado actualizado a ${input.status.replace(/_/g, ' ')}${
        item.assigned_entity ? ` (${item.assigned_entity})` : ''
      }.`,
  });
  persistInfrastructureState();
  return item;
}
