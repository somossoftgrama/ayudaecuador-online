import crypto from 'node:crypto';
import { EL_NINO_2026_RECORDS } from './elNino2026Seed.ts';
import type {
  EmergencyAlertLevel,
  EmergencySourceRef,
  EmergencyStatus,
  EmergencyTypeId,
  FactCheckAiAnalysis,
  FactCheckItem,
  FactCheckMediaKind,
  FactCheckVerdict,
  NeedCategory,
  RegisteredEmergency,
} from '../src/types/sitedeck.ts';
import {
  firstValidDate,
  flushDiscarded,
  getLoadedSnapshotSavedAt,
  loadPersisted,
  logHydrationSummary,
  mergeSavedWithSeeds,
  recordDiscarded,
  refreshUntouched,
  savePersisted,
} from './persistence.ts';

const VALID_EMERGENCY_TYPES = new Set<EmergencyTypeId>([
  'inundaciones',
  'deslizamientos',
  'actividad_volcanica',
  'sismo',
  'incendios_forestales',
  'energia_contingencia',
  'sanitaria',
  'otra',
]);

const VALID_ALERT_LEVELS = new Set<EmergencyAlertLevel>([
  'roja',
  'naranja',
  'amarilla',
  'blanca',
  'informativa',
]);

const VALID_EMERGENCY_STATUSES = new Set<EmergencyStatus>([
  'pendiente_validacion',
  'activa_verificada',
  'en_monitoreo',
  'cerrada',
  'rechazada',
]);

const VALID_MEDIA_KINDS = new Set<FactCheckMediaKind>(['url', 'imagen', 'documento', 'texto']);

const VALID_VERDICTS = new Set<FactCheckVerdict>([
  'en_revision',
  'verificado_real',
  'parcialmente_cierto',
  'fuera_de_contexto',
  'falso_manipulado',
]);

const VALID_AI_RISK_SIGNALS = new Set<FactCheckAiAnalysis['risk_signal']>([
  'bajo',
  'medio',
  'alto',
]);

const VALID_NEED_CATEGORIES = new Set<NeedCategory>([
  'agua',
  'alimentos',
  'medicina',
  'ropa',
  'voluntarios',
  'logistica',
  'rescate',
  'energia',
  'albergue',
  'saneamiento',
  'salud_mental',
  'conectividad',
  'veterinaria',
]);

function seedElNinoEmergencies(): RegisteredEmergency[] {
  const byId = new Map(EL_NINO_2026_RECORDS.map((r) => [r.id, r]));
  const definitions: Array<{
    seedId: string;
    code: string;
    category: EmergencyTypeId;
    alert_level: EmergencyAlertLevel;
    status: EmergencyStatus;
    provinces: string[];
    cantons: string;
    issuing_org: string;
    recommended_categories: NeedCategory[];
  }> = [
    {
      seedId: 'v-01',
      code: 'EMG-EC-2026-INAMHI94',
      category: 'inundaciones',
      alert_level: 'naranja',
      status: 'activa_verificada',
      provinces: ['Esmeraldas', 'Manabí', 'Santa Elena'],
      cantons: 'Esmeraldas, Manabí, Santa Elena, El Carmen y Flavio Alfaro',
      issuing_org: 'INAMHI',
      recommended_categories: ['agua', 'albergue', 'saneamiento', 'ropa'],
    },
    {
      seedId: 'v-02',
      code: 'EMG-EC-2026-COENAC',
      category: 'inundaciones',
      alert_level: 'roja',
      status: 'activa_verificada',
      provinces: ['Guayas', 'El Oro', 'Los Ríos', 'Manabí', 'Esmeraldas'],
      cantons: 'Perfil costero y zonas bajas',
      issuing_org: 'COE Nacional',
      recommended_categories: ['rescate', 'agua', 'alimentos', 'medicina', 'albergue'],
    },
    {
      seedId: 'v-08',
      code: 'EMG-EC-2026-RIOBURRO',
      category: 'inundaciones',
      alert_level: 'roja',
      status: 'en_monitoreo',
      provinces: ['Manabí'],
      cantons: 'Manta (río Burro / río Manta)',
      issuing_org: 'Alcaldía de Manta / Última Hora Ecuador',
      recommended_categories: ['rescate', 'albergue', 'agua', 'ropa'],
    },
    {
      seedId: 'v-09',
      code: 'EMG-EC-2026-RIODAULE',
      category: 'inundaciones',
      alert_level: 'naranja',
      status: 'en_monitoreo',
      provinces: ['Guayas'],
      cantons: 'Santa Lucía (río Daule)',
      issuing_org: 'ECU 911 Samborondón',
      recommended_categories: ['agua', 'alimentos', 'albergue', 'saneamiento'],
    },
    {
      seedId: 'v-14',
      code: 'EMG-EC-2026-SNGR23',
      category: 'inundaciones',
      alert_level: 'roja',
      status: 'activa_verificada',
      provinces: ['Manabí', 'Los Ríos', 'Guayas', 'Esmeraldas', 'Santa Elena', 'El Oro'],
      cantons: '23 ríos desbordados y 29 en aumento (balance nacional)',
      issuing_org: 'SNGR / Diario Expreso',
      recommended_categories: ['agua', 'alimentos', 'medicina', 'albergue', 'logistica'],
    },
    // Las fuentes de estos avisos no dan un color de alerta: por eso van como informativos.
    ...([
      ['v-23', 'CANITAS', ['Manabí'], 'Charapotó (Cañitas)', 'Diario Extra', 'en_monitoreo'],
      ['v-24', 'RIOPULA', ['Guayas'], 'Daule (Laurel)', 'ECU 911 Samborondón', 'en_monitoreo'],
      ['v-25', 'SANJACINTO', ['Guayas'], 'Naranjal', 'ECU 911 Samborondón', 'en_monitoreo'],
      ['v-26', 'GUAYAQUIL', ['Guayas'], 'Guayaquil', 'ECU 911', 'en_monitoreo'],
      ['v-27', 'PRONOSTICO', [], 'Costa, Sierra y Galápagos', 'COE Nacional', 'activa_verificada'],
      ['v-28', 'MONTECRISTI', ['Manabí'], 'Montecristi', 'El Diario', 'en_monitoreo'],
    ] as [string, string, string[], string, string, EmergencyStatus][]).map(([seedId, code, provinces, cantons, issuing_org, status]) => ({
      seedId, code: `EMG-EC-2026-${code}`, category: 'inundaciones' as const, alert_level: 'informativa' as const, status, provinces, cantons, issuing_org,
      recommended_categories: ['agua', 'alimentos', 'albergue'] as NeedCategory[],
    })),
  ];

  const out: RegisteredEmergency[] = [];
  for (const def of definitions) {
    const rec = byId.get(def.seedId);
    if (!rec) continue;
    out.push({
      id: `emg_seed_${def.seedId}`,
      code: def.code,
      title: rec.title,
      category: def.category,
      alert_level: def.alert_level,
      status: def.status,
      provinces: def.provinces,
      cantons: def.cantons,
      issuing_org: def.issuing_org,
      summary: rec.summary,
      event_date: rec.published_at.slice(0, 10),
      sources: [
        {
          label: rec.source_name,
          url: rec.source_uri,
          added_at: rec.published_at,
        },
        ...(rec.earlier ?? []).map((e) => ({ label: e.source_name, url: e.source_uri, added_at: e.published_at })),
      ],
      recommended_categories: def.recommended_categories,
      submitted_by_role: 'curated_seed',
      validated_by_role: def.status === 'activa_verificada' ? 'official_source_seed' : null,
      validation_note: rec.verification_note || `Registro curado con la fuente del ${rec.published_at.slice(0, 10)}.`,
      created_at: rec.published_at,
      updated_at: rec.published_at,
    });
  }
  return out;
}

const emergenciesStore: RegisteredEmergency[] = seedElNinoEmergencies();
const factChecksStore: FactCheckItem[] = [];

interface EditorialPersistedState {
  emergencies: RegisteredEmergency[];
  fact_checks: FactCheckItem[];
}

function persistEditorialState(): void {
  savePersisted<EditorialPersistedState>('editorial', {
    emergencies: emergenciesStore,
    fact_checks: factChecksStore,
  });
}

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function isStringValue(raw: unknown): raw is string {
  return typeof raw === 'string';
}

function isNonEmptyString(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.trim().length > 0;
}

function isValidDateString(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.trim().length > 0 &&
    !Number.isNaN(Date.parse(raw))
  );
}

function isStringArray(raw: unknown): raw is string[] {
  return Array.isArray(raw) && raw.every((item) => typeof item === 'string');
}

type RepairResult<T> =
  | { ok: true; value: T; repaired: boolean }
  | { ok: false; reason: string };

function resolveDate(
  primary: unknown,
  candidates: unknown[],
  fallbackIso: string
): { value: string; repaired: boolean } {
  const value = firstValidDate(primary, ...candidates) ?? fallbackIso;
  return { value, repaired: value !== primary };
}

function repairNullableString(raw: unknown): { value: string | null; repaired: boolean } {
  if (typeof raw === 'string' || raw === null) return { value: raw, repaired: false };
  return { value: null, repaired: true };
}

function repairSourceList(
  raw: unknown,
  fallbackDates: unknown[],
  fallbackIso: string
): { ok: true; value: EmergencySourceRef[]; repaired: boolean } | { ok: false; reason: string } {
  if (!Array.isArray(raw)) return { ok: false, reason: 'sources_invalido' };
  const sources: EmergencySourceRef[] = [];
  let repaired = false;
  for (const item of raw) {
    if (!isPlainRecord(item) || !isNonEmptyString(item.label) || !isNonEmptyString(item.url)) {
      return { ok: false, reason: 'source_invalido' };
    }
    const addedAt = resolveDate(item.added_at, fallbackDates, fallbackIso);
    if (addedAt.repaired) repaired = true;
    sources.push({ label: item.label, url: item.url, added_at: addedAt.value });
  }
  return { ok: true, value: sources, repaired };
}

function repairEmergency(
  raw: unknown,
  savedAt: string | null,
  nowIso: string
): RepairResult<RegisteredEmergency> {
  if (!isPlainRecord(raw)) return { ok: false, reason: 'emergencia_no_es_objeto' };
  if (!isNonEmptyString(raw.id)) return { ok: false, reason: 'emergencia_sin_id' };
  if (!isNonEmptyString(raw.code)) return { ok: false, reason: 'emergencia_sin_codigo' };
  if (!isNonEmptyString(raw.title)) return { ok: false, reason: 'emergencia_sin_titulo' };
  if (typeof raw.category !== 'string' || !isValidEmergencyType(raw.category)) {
    return { ok: false, reason: 'emergencia_categoria_invalida' };
  }
  if (typeof raw.alert_level !== 'string' || !isValidAlertLevel(raw.alert_level)) {
    return { ok: false, reason: 'emergencia_alerta_invalida' };
  }
  if (typeof raw.status !== 'string' || !isValidEmergencyStatus(raw.status)) {
    return { ok: false, reason: 'emergencia_estado_invalido' };
  }
  if (!Array.isArray(raw.provinces)) return { ok: false, reason: 'emergencia_provincias_invalidas' };
  const provinces = raw.provinces.filter((province): province is string => isNonEmptyString(province));
  if (provinces.length === 0) return { ok: false, reason: 'emergencia_sin_provincias' };
  if (
    !isNonEmptyString(raw.cantons) ||
    !isNonEmptyString(raw.issuing_org) ||
    !isNonEmptyString(raw.summary)
  ) {
    return { ok: false, reason: 'emergencia_campos_principales_invalidos' };
  }

  let repaired = provinces.length !== raw.provinces.length;

  const createdAt = resolveDate(raw.created_at, [raw.updated_at, savedAt, raw.event_date], nowIso);
  const updatedAt = resolveDate(
    raw.updated_at,
    [raw.created_at, createdAt.value, savedAt, raw.event_date],
    nowIso
  );
  const eventDate = resolveDate(
    raw.event_date,
    [createdAt.value, updatedAt.value, savedAt],
    nowIso
  );
  if (createdAt.repaired || updatedAt.repaired || eventDate.repaired) repaired = true;

  const sources = repairSourceList(
    raw.sources,
    [createdAt.value, updatedAt.value, eventDate.value, savedAt],
    nowIso
  );
  if (!sources.ok) return { ok: false, reason: sources.reason };
  if (sources.repaired) repaired = true;

  if (!Array.isArray(raw.recommended_categories)) {
    return { ok: false, reason: 'emergencia_categorias_recomendadas_invalidas' };
  }
  const recommendedCategories = raw.recommended_categories.filter(
    (category): category is NeedCategory =>
      typeof category === 'string' && VALID_NEED_CATEGORIES.has(category as NeedCategory)
  );
  if (recommendedCategories.length !== raw.recommended_categories.length) repaired = true;

  if (!isNonEmptyString(raw.submitted_by_role)) {
    return { ok: false, reason: 'emergencia_rol_emisor_invalido' };
  }
  const validatedByRole = repairNullableString(raw.validated_by_role);
  const validationNote = repairNullableString(raw.validation_note);
  if (validatedByRole.repaired || validationNote.repaired) repaired = true;

  const value: RegisteredEmergency = {
    id: raw.id,
    code: raw.code,
    title: raw.title,
    category: raw.category as EmergencyTypeId,
    alert_level: raw.alert_level as EmergencyAlertLevel,
    status: raw.status as EmergencyStatus,
    provinces,
    cantons: raw.cantons,
    issuing_org: raw.issuing_org,
    summary: raw.summary,
    event_date: eventDate.value,
    sources: sources.value,
    recommended_categories: recommendedCategories,
    submitted_by_role: raw.submitted_by_role,
    validated_by_role: validatedByRole.value,
    validation_note: validationNote.value,
    created_at: createdAt.value,
    updated_at: updatedAt.value,
  };
  if (Array.isArray(raw.media)) value.media = raw.media as RegisteredEmergency['media'];
  if (Array.isArray(raw.photos)) value.photos = raw.photos as RegisteredEmergency['photos'];
  return { ok: true, value, repaired };
}

function isValidFactCheckAiAnalysis(raw: unknown): raw is FactCheckAiAnalysis {
  if (!isPlainRecord(raw)) return false;
  if (
    typeof raw.risk_signal !== 'string' ||
    !VALID_AI_RISK_SIGNALS.has(raw.risk_signal as FactCheckAiAnalysis['risk_signal'])
  ) {
    return false;
  }
  if (!isStringArray(raw.observed_cues) || !isStringArray(raw.verification_questions)) {
    return false;
  }
  if (
    typeof raw.recommended_verdict !== 'string' ||
    !isValidVerdict(raw.recommended_verdict)
  ) {
    return false;
  }
  if (!isStringValue(raw.summary)) return false;
  if (
    typeof raw.latency_ms !== 'number' ||
    !Number.isFinite(raw.latency_ms) ||
    raw.latency_ms < 0
  ) {
    return false;
  }
  return true;
}

function repairFactCheck(
  raw: unknown,
  savedAt: string | null,
  nowIso: string
): RepairResult<FactCheckItem> {
  if (!isPlainRecord(raw)) return { ok: false, reason: 'verificacion_no_es_objeto' };
  if (!isNonEmptyString(raw.id)) return { ok: false, reason: 'verificacion_sin_id' };
  if (!isNonEmptyString(raw.folio)) return { ok: false, reason: 'verificacion_sin_folio' };
  if (!isNonEmptyString(raw.headline)) return { ok: false, reason: 'verificacion_sin_titular' };
  if (!isNonEmptyString(raw.claim_summary)) {
    return { ok: false, reason: 'verificacion_sin_resumen_afirmacion' };
  }
  if (typeof raw.media_kind !== 'string' || !isValidMediaKind(raw.media_kind)) {
    return { ok: false, reason: 'verificacion_media_kind_invalido' };
  }
  if (!isNonEmptyString(raw.platform)) {
    return { ok: false, reason: 'verificacion_plataforma_invalida' };
  }
  if (
    !(
      raw.file_size_bytes === null ||
      (typeof raw.file_size_bytes === 'number' &&
        Number.isInteger(raw.file_size_bytes) &&
        raw.file_size_bytes >= 0)
    )
  ) {
    return { ok: false, reason: 'verificacion_tamano_archivo_invalido' };
  }
  if (!isNonEmptyString(raw.content_sha256)) {
    return { ok: false, reason: 'verificacion_sin_huella' };
  }
  if (!isNonEmptyString(raw.province)) {
    return { ok: false, reason: 'verificacion_sin_provincia' };
  }
  if (typeof raw.verdict !== 'string' || !isValidVerdict(raw.verdict)) {
    return { ok: false, reason: 'verificacion_veredicto_invalido' };
  }
  const aiAnalysisRaw = raw.ai_analysis;
  if (
    aiAnalysisRaw !== null &&
    aiAnalysisRaw !== undefined &&
    !isValidFactCheckAiAnalysis(aiAnalysisRaw)
  ) {
    return { ok: false, reason: 'verificacion_ai_analysis_invalido' };
  }
  if (!isNonEmptyString(raw.submitted_by_name)) {
    return { ok: false, reason: 'verificacion_sin_autor' };
  }

  let repaired = false;

  let sourceUrl = '';
  if (typeof raw.source_url === 'string') sourceUrl = raw.source_url;
  else repaired = true;

  let explanation = '';
  if (typeof raw.explanation === 'string') explanation = raw.explanation;
  else repaired = true;

  const fileName = repairNullableString(raw.file_name);
  const fileMime = repairNullableString(raw.file_mime);
  const imagePreview = repairNullableString(raw.image_preview_data_url);
  const emergencyId = repairNullableString(raw.emergency_id);
  const duplicateOfFolio = repairNullableString(raw.duplicate_of_folio);
  const reviewedByRole = repairNullableString(raw.reviewed_by_role);
  if (
    fileName.repaired ||
    fileMime.repaired ||
    imagePreview.repaired ||
    emergencyId.repaired ||
    duplicateOfFolio.repaired ||
    reviewedByRole.repaired ||
    aiAnalysisRaw === undefined
  ) {
    repaired = true;
  }

  const createdAt = resolveDate(raw.created_at, [raw.updated_at, savedAt, raw.published_at], nowIso);
  const updatedAt = resolveDate(
    raw.updated_at,
    [raw.created_at, createdAt.value, savedAt, raw.published_at],
    nowIso
  );
  if (createdAt.repaired || updatedAt.repaired) repaired = true;

  let publishedAt: string | null = null;
  if (raw.published_at !== null && raw.published_at !== undefined) {
    const cleanedPublished = isValidDateString(raw.published_at)
      ? firstValidDate(raw.published_at)
      : null;
    if (cleanedPublished === null) {
      publishedAt = null;
      repaired = true;
    } else {
      publishedAt = cleanedPublished;
      if (cleanedPublished !== raw.published_at) repaired = true;
    }
  } else if (raw.published_at === undefined) {
    repaired = true;
  }

  const referenceSources = repairSourceList(
    raw.reference_sources,
    [createdAt.value, updatedAt.value, publishedAt, savedAt],
    nowIso
  );
  if (!referenceSources.ok) {
    return { ok: false, reason: `verificacion_${referenceSources.reason}` };
  }
  if (referenceSources.repaired) repaired = true;

  const value: FactCheckItem = {
    id: raw.id,
    folio: raw.folio,
    headline: raw.headline,
    claim_summary: raw.claim_summary,
    media_kind: raw.media_kind as FactCheckMediaKind,
    platform: raw.platform,
    source_url: sourceUrl,
    file_name: fileName.value,
    file_mime: fileMime.value,
    file_size_bytes: raw.file_size_bytes as number | null,
    content_sha256: raw.content_sha256,
    image_preview_data_url: imagePreview.value,
    province: raw.province,
    emergency_id: emergencyId.value,
    verdict: raw.verdict as FactCheckVerdict,
    explanation,
    reference_sources: referenceSources.value,
    duplicate_of_folio: duplicateOfFolio.value,
    ai_analysis: (aiAnalysisRaw ?? null) as FactCheckItem['ai_analysis'],
    submitted_by_name: raw.submitted_by_name,
    reviewed_by_role: reviewedByRole.value,
    published_at: publishedAt,
    created_at: createdAt.value,
    updated_at: updatedAt.value,
  };
  return { ok: true, value, repaired };
}

const savedEditorial = loadPersisted<EditorialPersistedState>('editorial');
if (savedEditorial) {
  const savedAt = getLoadedSnapshotSavedAt('editorial');
  const nowIso = new Date().toISOString();
  const reasons: Record<string, number> = {};
  let keptEmergencies = 0;
  let keptFactChecks = 0;
  let discardedEmergencies = 0;
  let discardedFactChecks = 0;
  let repairedEmergencies = 0;
  let repairedFactChecks = 0;

  const discard = (raw: unknown, reason: string): void => {
    recordDiscarded('editorial', raw, reason);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  };

  if (Array.isArray(savedEditorial.emergencies)) {
    const accepted: RegisteredEmergency[] = [];
    const seenIds = new Set<string>();
    for (const candidate of savedEditorial.emergencies as unknown[]) {
      const result = repairEmergency(candidate, savedAt, nowIso);
      if (!result.ok) {
        discardedEmergencies += 1;
        discard(candidate, result.reason);
        continue;
      }
      if (seenIds.has(result.value.id)) {
        discardedEmergencies += 1;
        discard(candidate, 'emergencia_id_duplicado');
        continue;
      }
      seenIds.add(result.value.id);
      if (result.repaired) repairedEmergencies += 1;
      accepted.push(result.value);
    }
    keptEmergencies = accepted.length;
    const merged = mergeSavedWithSeeds(emergenciesStore, refreshUntouched(emergenciesStore, accepted));
    emergenciesStore.splice(0, emergenciesStore.length, ...merged);
  }

  if (Array.isArray(savedEditorial.fact_checks)) {
    const accepted: FactCheckItem[] = [];
    const seenIds = new Set<string>();
    for (const candidate of savedEditorial.fact_checks as unknown[]) {
      const result = repairFactCheck(candidate, savedAt, nowIso);
      if (!result.ok) {
        discardedFactChecks += 1;
        discard(candidate, result.reason);
        continue;
      }
      if (seenIds.has(result.value.id)) {
        discardedFactChecks += 1;
        discard(candidate, 'verificacion_id_duplicado');
        continue;
      }
      seenIds.add(result.value.id);
      if (result.repaired) repairedFactChecks += 1;
      accepted.push(result.value);
    }
    keptFactChecks = accepted.length;
    factChecksStore.splice(0, factChecksStore.length, ...accepted);
  }

  const totalDiscarded = discardedEmergencies + discardedFactChecks;
  const totalKept = keptEmergencies + keptFactChecks;
  const totalRepaired = repairedEmergencies + repairedFactChecks;
  flushDiscarded('editorial');
  logHydrationSummary({
    store: 'editorial',
    kept: totalKept,
    discarded: totalDiscarded,
    repaired: totalRepaired,
    reasons: Object.keys(reasons).length > 0 ? reasons : undefined,
  });
}

export function isValidEmergencyType(raw: unknown): raw is EmergencyTypeId {
  return VALID_EMERGENCY_TYPES.has(String(raw || '') as EmergencyTypeId);
}

export function isValidAlertLevel(raw: unknown): raw is EmergencyAlertLevel {
  return VALID_ALERT_LEVELS.has(String(raw || '') as EmergencyAlertLevel);
}

export function isValidEmergencyStatus(raw: unknown): raw is EmergencyStatus {
  return VALID_EMERGENCY_STATUSES.has(String(raw || '') as EmergencyStatus);
}

export function isValidMediaKind(raw: unknown): raw is FactCheckMediaKind {
  return VALID_MEDIA_KINDS.has(String(raw || '') as FactCheckMediaKind);
}

export function isValidVerdict(raw: unknown): raw is FactCheckVerdict {
  return VALID_VERDICTS.has(String(raw || '') as FactCheckVerdict);
}

export function listEmergencies(filters?: {
  status?: string;
  category?: string;
  province?: string;
  includeUnvalidated?: boolean;
}): RegisteredEmergency[] {
  const statusFilter = (filters?.status || '').trim();
  const categoryFilter = (filters?.category || '').trim();
  const provinceFilter = (filters?.province || '').trim().toLowerCase();
  const includeUnvalidated = filters?.includeUnvalidated !== false;

  return emergenciesStore
    .filter((em) => {
      if (!includeUnvalidated && em.status !== 'activa_verificada' && em.status !== 'en_monitoreo') {
        return false;
      }
      if (statusFilter && em.status !== statusFilter) return false;
      if (categoryFilter && em.category !== categoryFilter) return false;
      if (
        provinceFilter &&
        !em.provinces.some((p) => p.toLowerCase() === provinceFilter)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getActiveValidatedEmergencies(): RegisteredEmergency[] {
  return listEmergencies({ includeUnvalidated: false });
}

export function getEmergencyById(id: string): RegisteredEmergency | null {
  return emergenciesStore.find((e) => e.id === id) || null;
}

export function createEmergency(input: {
  title: string;
  category: EmergencyTypeId;
  alert_level: EmergencyAlertLevel;
  provinces: string[];
  cantons: string;
  issuing_org: string;
  summary: string;
  event_date: string;
  sources: EmergencySourceRef[];
  recommended_categories: NeedCategory[];
  submitted_by_role: string;
  auto_validate_by_editor: boolean;
}): RegisteredEmergency {
  const now = new Date().toISOString();
  const year = new Date().getFullYear();
  const code = `EMG-EC-${year}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const cleanCats = input.recommended_categories.filter((c) => VALID_NEED_CATEGORIES.has(c));
  const record: RegisteredEmergency = {
    id: `emg_${crypto.randomBytes(6).toString('hex')}`,
    code,
    title: input.title,
    category: input.category,
    alert_level: input.alert_level,
    status: input.auto_validate_by_editor ? 'activa_verificada' : 'pendiente_validacion',
    provinces: input.provinces,
    cantons: input.cantons,
    issuing_org: input.issuing_org,
    summary: input.summary,
    event_date: input.event_date,
    sources: input.sources,
    recommended_categories: cleanCats,
    submitted_by_role: input.submitted_by_role,
    validated_by_role: input.auto_validate_by_editor ? input.submitted_by_role : null,
    validation_note: input.auto_validate_by_editor
      ? 'Registrada y validada con fuente por editor verificado.'
      : null,
    created_at: now,
    updated_at: now,
  };

  emergenciesStore.unshift(record);
  persistEditorialState();
  return record;
}

export function updateEmergencyStatus(
  id: string,
  nextStatus: EmergencyStatus,
  actorRole: string,
  note?: string,
  extraSource?: EmergencySourceRef | null
): RegisteredEmergency | null {
  const em = emergenciesStore.find((e) => e.id === id);
  if (!em) return null;
  em.status = nextStatus;
  em.validated_by_role = actorRole;
  em.validation_note = note?.trim().slice(0, 300) || null;
  if (extraSource && extraSource.url) {
    em.sources.push(extraSource);
  }
  em.updated_at = new Date().toISOString();
  persistEditorialState();
  return em;
}

// ---------------------------------------------------------------------------
// Journalist Fact-Check & Anti-Disinformation Registry
// ---------------------------------------------------------------------------
export function computeContentSha256(input: {
  fileBufferBase64?: string | null;
  sourceUrl?: string;
  claimSummary?: string;
}): string {
  const hash = crypto.createHash('sha256');
  if (input.fileBufferBase64) {
    hash.update(Buffer.from(input.fileBufferBase64, 'base64'));
  } else {
    hash.update(`${(input.sourceUrl || '').trim().toLowerCase()}|${(input.claimSummary || '').trim()}`);
  }
  return hash.digest('hex');
}

export function listFactChecks(filters?: {
  verdict?: string;
  media_kind?: string;
  q?: string;
}): FactCheckItem[] {
  const verdict = (filters?.verdict || '').trim();
  const kind = (filters?.media_kind || '').trim();
  const q = (filters?.q || '').trim().toLowerCase();

  return factChecksStore
    .filter((item) => {
      if (verdict && item.verdict !== verdict) return false;
      if (kind && item.media_kind !== kind) return false;
      if (q) {
        const hay = `${item.folio} ${item.headline} ${item.claim_summary} ${item.source_url} ${item.content_sha256} ${item.platform} ${item.province} ${item.file_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function getFactCheckById(id: string): FactCheckItem | null {
  return factChecksStore.find((f) => f.id === id) || null;
}

export function createFactCheck(input: {
  headline: string;
  claim_summary: string;
  media_kind: FactCheckMediaKind;
  platform: string;
  source_url: string;
  file_name: string | null;
  file_mime: string | null;
  file_size_bytes: number | null;
  content_sha256: string;
  image_preview_data_url: string | null;
  province: string;
  emergency_id: string | null;
  verdict: FactCheckVerdict;
  explanation: string;
  reference_sources: EmergencySourceRef[];
  ai_analysis: FactCheckAiAnalysis | null;
  submitted_by_name: string;
  can_publish_directly: boolean;
  actor_role: string;
}): FactCheckItem {
  const now = new Date().toISOString();
  const year = new Date().getFullYear();
  const folio = `VER-NOT-${year}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const existingDuplicate = factChecksStore.find(
    (f) => f.content_sha256 === input.content_sha256
  );

  const effectiveVerdict: FactCheckVerdict = input.can_publish_directly
    ? input.verdict
    : 'en_revision';

  const record: FactCheckItem = {
    id: `fc_${crypto.randomBytes(6).toString('hex')}`,
    folio,
    headline: input.headline,
    claim_summary: input.claim_summary,
    media_kind: input.media_kind,
    platform: input.platform,
    source_url: input.source_url,
    file_name: input.file_name,
    file_mime: input.file_mime,
    file_size_bytes: input.file_size_bytes,
    content_sha256: input.content_sha256,
    image_preview_data_url: input.image_preview_data_url,
    province: input.province,
    emergency_id: input.emergency_id,
    verdict: effectiveVerdict,
    explanation: input.explanation,
    reference_sources: input.reference_sources,
    duplicate_of_folio: existingDuplicate ? existingDuplicate.folio : null,
    ai_analysis: input.ai_analysis,
    submitted_by_name: input.submitted_by_name,
    reviewed_by_role: input.can_publish_directly && effectiveVerdict !== 'en_revision' ? input.actor_role : null,
    published_at: input.can_publish_directly && effectiveVerdict !== 'en_revision' ? now : null,
    created_at: now,
    updated_at: now,
  };

  factChecksStore.unshift(record);
  persistEditorialState();
  return record;
}

export function reviewFactCheck(
  id: string,
  input: {
    verdict: FactCheckVerdict;
    explanation: string;
    reference_source?: EmergencySourceRef | null;
    actor_role: string;
  }
): FactCheckItem | null {
  const item = factChecksStore.find((f) => f.id === id);
  if (!item) return null;
  const now = new Date().toISOString();
  item.verdict = input.verdict;
  if (input.explanation.trim()) {
    item.explanation = input.explanation.trim().slice(0, 1200);
  }
  if (input.reference_source && input.reference_source.url) {
    item.reference_sources.push(input.reference_source);
  }
  item.reviewed_by_role = input.actor_role;
  item.published_at = input.verdict === 'en_revision' ? null : now;
  item.updated_at = now;
  persistEditorialState();
  return item;
}
