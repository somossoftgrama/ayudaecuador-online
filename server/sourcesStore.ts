import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ASAMBLEA_OFFICIAL_URL, ASAMBLEA_POSTER_ASSET } from '../src/data/officialAsambleaCenters.ts';
import { MTDH_2026_PDF_URL } from '../src/data/officialMtdhCenters.ts';
import { getOrCreateShortLink, revokeShortLink, restoreShortLink } from './shortLinksStore.ts';
import {
  firstValidDate,
  flushDiscarded,
  getLoadedSnapshotSavedAt,
  loadPersisted,
  logHydrationSummary,
  recordDiscarded,
  savePersisted,
} from './persistence.ts';

export type TrustTier = 1 | 2 | 3 | 4;
export type SourceOriginKind =
  | 'pdf_oficial'
  | 'imagen_oficial'
  | 'collage_no_verificado'
  | 'post_x'
  | 'rss_oficial'
  | 'medio_privado';
export type SourceVerificationStatus =
  | 'verificada'
  | 'cuarentena_no_verificada'
  | 'duplicado_posible'
  | 'revocada';

export interface SourceAuditEntry {
  timestamp: string;
  actor_role: string;
  prev_status: SourceVerificationStatus | 'nuevo';
  next_status: SourceVerificationStatus;
  reason: string;
}

export interface SourceRecord {
  id: string;
  code: string;
  title: string;
  issuer_name: string;
  trust_tier: TrustTier;
  trust_weight: number;
  origin_kind: SourceOriginKind;
  verification_status: SourceVerificationStatus;
  province: string;
  canton: string;
  address_summary: string;
  items_summary: string;
  source_url: string | null;
  media_ref: string | null;
  evidence_sha256: string;
  redacted_flags: string[];
  duplicate_of_code: string | null;
  priority_flag: 'normal' | 'alta' | 'critica_salud_vial';
  submitted_by_role: string;
  verified_by_role: string | null;
  short_code: string;
  created_at: string;
  updated_at: string;
  audit_history: SourceAuditEntry[];
}

export const TIER_WEIGHTS: Record<TrustTier, number> = {
  1: 100, // Estado Nacional, Ministerios, SNGR, ECU 911, Asamblea Nacional
  2: 80,  // GADs Provinciales y Cantonales (Prefecturas, Alcaldías, Bomberos)
  3: 60,  // Cámaras, Universidades, Cooperativas, ONG y Medios verificados
  4: 20,  // Publicaciones ciudadanas / redes en cuarentena
};

export const TIER_LABELS: Record<TrustTier, string> = {
  1: 'Nivel 1 · Estado Nacional / Legislativo',
  2: 'Nivel 2 · GAD Provincial / Cantonal',
  3: 'Nivel 3 · Cámara / ONG / Cooperativa verificada',
  4: 'Nivel 4 · Cuarentena ciudadana / no verificada',
};

const MANABI_COLLAGE_ASSET = '/assets/aistudio/HZCBwS1XcAEo6lk_36308273.jpeg';

function computeLocalAssetSha256(publicRelativePath: string, fallbackTag: string): string {
  try {
    const abs = path.join(process.cwd(), 'public', publicRelativePath.replace(/^\/+/, ''));
    if (fs.existsSync(abs)) {
      return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    }
  } catch {
    // Fallback below if asset is absent in minimal builds
  }
  return crypto.createHash('sha256').update(fallbackTag).digest('hex');
}

export function redactSensitiveData(rawText: string): {
  sanitized: string;
  flags: string[];
} {
  let sanitized = rawText;
  const flags = new Set<string>();

  // Ecuadorian mobile / WhatsApp phones (09xxxxxxxx or +593 9xxxxxxxx)
  const phoneRegex = /(\+?593[\s-]?9\d{1}[\s-]?\d{3}[\s-]?\d{4}|\b09\d{1}[\s-]?\d{3}[\s-]?\d{4}\b|\b09\d{8}\b)/g;
  if (phoneRegex.test(sanitized)) {
    flags.add('telefono_oculto');
    sanitized = sanitized.replace(phoneRegex, '[TELÉFONO REDACTADO]');
  }

  // Bank account numbers with context keywords
  const bankRegex = /(cuenta\s*(?:de\s*)?(?:ahorros?|corriente)?\s*[:#-]?\s*)(\d[\d\s-]{6,18}\d)/gi;
  if (bankRegex.test(sanitized)) {
    flags.add('cuenta_bancaria_redactada');
    sanitized = sanitized.replace(bankRegex, '$1[CUENTA REDACTADA]');
  }

  // Ecuadorian national ID (C.I.)
  const ciRegex = /(c\.?\s?i\.?\s*[:#-]?\s*)(\d{10})/gi;
  if (ciRegex.test(sanitized)) {
    flags.add('cedula_redactada');
    sanitized = sanitized.replace(ciRegex, '$1[C.I. REDACTADA]');
  }

  return { sanitized, flags: Array.from(flags) };
}

const sourcesStore: SourceRecord[] = [];
let initialized = false;

interface SourcesPersistedState {
  sources: SourceRecord[];
  initialized: boolean;
}

function persistSourcesState(): void {
  savePersisted<SourcesPersistedState>('sources', {
    sources: sourcesStore,
    initialized,
  });
}

const SOURCE_ORIGIN_KINDS: ReadonlySet<string> = new Set<SourceOriginKind>([
  'pdf_oficial',
  'imagen_oficial',
  'collage_no_verificado',
  'post_x',
  'rss_oficial',
  'medio_privado',
]);
const SOURCE_VERIFICATION_STATUSES: ReadonlySet<string> = new Set<SourceVerificationStatus>([
  'verificada',
  'cuarentena_no_verificada',
  'duplicado_posible',
  'revocada',
]);
const SOURCE_PREV_STATUSES: ReadonlySet<string> = new Set<SourceVerificationStatus | 'nuevo'>([
  'nuevo',
  'verificada',
  'cuarentena_no_verificada',
  'duplicado_posible',
  'revocada',
]);
const SOURCE_PRIORITY_FLAGS: ReadonlySet<string> = new Set<SourceRecord['priority_flag']>([
  'normal',
  'alta',
  'critica_salud_vial',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function trimmedNonEmpty(value: unknown): string | null {
  return isNonEmptyString(value) ? value.trim() : null;
}

function normalizeNullableText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function deriveShortCode(code: string): string {
  const slug = code
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 44);
  return `src-${slug}`;
}

interface HydratedSourceOutcome {
  record: SourceRecord | null;
  reason?: string;
  repaired: boolean;
}

/**
 * Convierte un registro persistido en SourceRecord. Los campos secundarios
 * (peso, banderas, roles opcionales, enlaces y fechas) se reparan; solo se
 * rechaza lo que no permite reconstruir una fuente íntegra.
 */
function hydratePersistedSourceRecord(
  raw: unknown,
  snapshotSavedAt: string | null
): HydratedSourceOutcome {
  if (!isPlainObject(raw)) {
    return { record: null, reason: 'no_es_objeto', repaired: false };
  }

  const id = trimmedNonEmpty(raw.id);
  if (!id) return { record: null, reason: 'id_invalido', repaired: false };
  const code = trimmedNonEmpty(raw.code);
  if (!code) return { record: null, reason: 'code_invalido', repaired: false };
  const title = trimmedNonEmpty(raw.title);
  if (!title) return { record: null, reason: 'titulo_invalido', repaired: false };
  const issuerName = trimmedNonEmpty(raw.issuer_name);
  if (!issuerName) return { record: null, reason: 'emisor_invalido', repaired: false };

  if (
    typeof raw.trust_tier !== 'number' ||
    !Number.isInteger(raw.trust_tier) ||
    raw.trust_tier < 1 ||
    raw.trust_tier > 4
  ) {
    return { record: null, reason: 'trust_tier_invalido', repaired: false };
  }
  const trustTier = raw.trust_tier as TrustTier;

  if (typeof raw.origin_kind !== 'string' || !SOURCE_ORIGIN_KINDS.has(raw.origin_kind)) {
    return { record: null, reason: 'origin_kind_invalido', repaired: false };
  }
  if (
    typeof raw.verification_status !== 'string' ||
    !SOURCE_VERIFICATION_STATUSES.has(raw.verification_status)
  ) {
    return { record: null, reason: 'verification_status_invalido', repaired: false };
  }

  const province = trimmedNonEmpty(raw.province);
  if (!province) return { record: null, reason: 'provincia_invalida', repaired: false };
  const canton = trimmedNonEmpty(raw.canton);
  if (!canton) return { record: null, reason: 'canton_invalido', repaired: false };
  const addressSummary = trimmedNonEmpty(raw.address_summary);
  if (!addressSummary) return { record: null, reason: 'direccion_invalida', repaired: false };
  const itemsSummary = trimmedNonEmpty(raw.items_summary);
  if (!itemsSummary) return { record: null, reason: 'items_invalidos', repaired: false };

  if (
    !isNonEmptyString(raw.evidence_sha256) ||
    !/^[0-9a-f]{64}$/.test(raw.evidence_sha256)
  ) {
    return { record: null, reason: 'hash_invalido', repaired: false };
  }

  if (!Array.isArray(raw.audit_history) || raw.audit_history.length === 0) {
    return { record: null, reason: 'auditoria_invalida', repaired: false };
  }
  const rawAudit = raw.audit_history as unknown[];
  const auditDateCandidates = rawAudit.map((entry) =>
    isPlainObject(entry) ? entry.timestamp : null
  );

  let repaired = false;

  const fallbackDate = firstValidDate(
    raw.created_at,
    raw.updated_at,
    ...auditDateCandidates,
    snapshotSavedAt,
    new Date().toISOString()
  ) as string;
  const createdAt = firstValidDate(raw.created_at, fallbackDate) as string;
  const updatedAt = firstValidDate(
    raw.updated_at,
    createdAt,
    ...auditDateCandidates,
    snapshotSavedAt
  ) as string;
  if (raw.created_at !== createdAt) repaired = true;
  if (raw.updated_at !== updatedAt) repaired = true;

  const auditHistory: SourceAuditEntry[] = [];
  for (const item of rawAudit) {
    if (!isPlainObject(item)) {
      return { record: null, reason: 'auditoria_invalida', repaired: false };
    }
    const actorRole = trimmedNonEmpty(item.actor_role);
    const prevStatus = item.prev_status;
    const nextStatus = item.next_status;
    const auditReason = trimmedNonEmpty(item.reason);
    if (
      !actorRole ||
      typeof prevStatus !== 'string' ||
      !SOURCE_PREV_STATUSES.has(prevStatus) ||
      typeof nextStatus !== 'string' ||
      !SOURCE_VERIFICATION_STATUSES.has(nextStatus) ||
      !auditReason
    ) {
      return { record: null, reason: 'auditoria_invalida', repaired: false };
    }
    const timestamp = firstValidDate(
      item.timestamp,
      createdAt,
      updatedAt,
      snapshotSavedAt,
      new Date().toISOString()
    ) as string;
    if (item.timestamp !== timestamp) repaired = true;
    auditHistory.push({
      timestamp,
      actor_role: actorRole,
      prev_status: prevStatus as SourceAuditEntry['prev_status'],
      next_status: nextStatus as SourceAuditEntry['next_status'],
      reason: auditReason,
    });
  }

  let redactedFlags: string[] = [];
  if (raw.redacted_flags === undefined) {
    repaired = true;
  } else if (!Array.isArray(raw.redacted_flags)) {
    return { record: null, reason: 'flags_invalidos', repaired: false };
  } else {
    for (const flag of raw.redacted_flags) {
      if (isNonEmptyString(flag)) redactedFlags.push(flag);
      else repaired = true;
    }
  }

  const weightRaw = raw.trust_weight;
  const weightValid =
    typeof weightRaw === 'number' &&
    Number.isFinite(weightRaw) &&
    weightRaw >= 0 &&
    weightRaw <= 100;
  const trustWeight = weightValid ? weightRaw : TIER_WEIGHTS[trustTier];
  if (!weightValid) repaired = true;

  const priorityRaw = raw.priority_flag;
  const priorityValid =
    typeof priorityRaw === 'string' && SOURCE_PRIORITY_FLAGS.has(priorityRaw);
  const priorityFlag = (priorityValid ? priorityRaw : 'normal') as SourceRecord['priority_flag'];
  if (!priorityValid) repaired = true;

  const submittedByRole = trimmedNonEmpty(raw.submitted_by_role) ?? 'reporter';
  if (submittedByRole !== raw.submitted_by_role) repaired = true;

  const sourceUrl = normalizeNullableText(raw.source_url);
  if ((raw.source_url ?? null) !== sourceUrl) repaired = true;
  const mediaRef = normalizeNullableText(raw.media_ref);
  if ((raw.media_ref ?? null) !== mediaRef) repaired = true;
  const duplicateOfCode = normalizeNullableText(raw.duplicate_of_code);
  if ((raw.duplicate_of_code ?? null) !== duplicateOfCode) repaired = true;
  const verifiedByRole = normalizeNullableText(raw.verified_by_role);
  if ((raw.verified_by_role ?? null) !== verifiedByRole) repaired = true;

  const persistedShortCode = trimmedNonEmpty(raw.short_code);
  const shortCode = persistedShortCode ?? deriveShortCode(code);
  if (shortCode !== raw.short_code) repaired = true;

  return {
    record: {
      id,
      code,
      title,
      issuer_name: issuerName,
      trust_tier: trustTier,
      trust_weight: trustWeight,
      origin_kind: raw.origin_kind as SourceOriginKind,
      verification_status: raw.verification_status as SourceVerificationStatus,
      province,
      canton,
      address_summary: addressSummary,
      items_summary: itemsSummary,
      source_url: sourceUrl,
      media_ref: mediaRef,
      evidence_sha256: raw.evidence_sha256 as string,
      redacted_flags: redactedFlags,
      duplicate_of_code: duplicateOfCode,
      priority_flag: priorityFlag,
      submitted_by_role: submittedByRole,
      verified_by_role: verifiedByRole,
      short_code: shortCode,
      created_at: createdAt,
      updated_at: updatedAt,
      audit_history: auditHistory,
    },
    repaired,
  };
}

interface HydratedSourcesResult {
  records: SourceRecord[];
  kept: number;
  discarded: number;
  repaired: number;
  reasons: Record<string, number>;
}

function hydratePersistedSourceRecords(
  raw: unknown[],
  snapshotSavedAt: string | null
): HydratedSourcesResult {
  // Solo se deduplica por id: dos fuentes válidas pueden compartir código.
  const seenIds = new Set<string>();
  const records: SourceRecord[] = [];
  const reasons: Record<string, number> = {};
  let discarded = 0;
  let repairedCount = 0;

  for (const item of raw) {
    const outcome = hydratePersistedSourceRecord(item, snapshotSavedAt);
    if (!outcome.record) {
      const reason = outcome.reason || 'invalido';
      recordDiscarded('sources', item, reason);
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      discarded += 1;
      continue;
    }
    const idKey = outcome.record.id.toLowerCase();
    if (seenIds.has(idKey)) {
      recordDiscarded('sources', item, 'id_duplicado');
      reasons.id_duplicado = (reasons.id_duplicado ?? 0) + 1;
      discarded += 1;
      continue;
    }
    seenIds.add(idKey);
    records.push(outcome.record);
    if (outcome.repaired) repairedCount += 1;
  }

  return {
    records,
    kept: records.length,
    discarded,
    repaired: repairedCount,
    reasons,
  };
}

// Hidratación al cargar el módulo: si hay un snapshot con al menos un registro
// completo y válido, el registro guardado es la fuente de verdad y no se
// vuelven a ejecutar los seeds. Se reparan los campos secundarios que se
// pueden reconstruir, se conservan los códigos repetidos con distinto id y
// solo lo irreparable se descarta y se archiva antes de continuar.
const savedSourcesState = loadPersisted<SourcesPersistedState>('sources');
if (
  savedSourcesState &&
  typeof savedSourcesState === 'object' &&
  Array.isArray(savedSourcesState.sources)
) {
  const hydrated = hydratePersistedSourceRecords(
    savedSourcesState.sources,
    getLoadedSnapshotSavedAt('sources')
  );
  if (hydrated.records.length > 0) {
    sourcesStore.splice(0, sourcesStore.length, ...hydrated.records);
    initialized = true;
  }
  flushDiscarded('sources');
  logHydrationSummary({
    store: 'sources',
    kept: hydrated.kept,
    discarded: hydrated.discarded,
    repaired: hydrated.repaired,
    reasons: hydrated.reasons,
  });
}

function registerSeedSource(input: Omit<SourceRecord, 'trust_weight' | 'short_code' | 'audit_history' | 'created_at' | 'updated_at'>): void {
  const now = new Date().toISOString();
  const shortLink = getOrCreateShortLink({
    kind: 'source_verification',
    target_key: input.code,
    label: `Verificación: ${input.title}`,
    canonical_path: `/#fuente-${encodeURIComponent(input.code)}`,
    actor_role: input.verified_by_role || input.submitted_by_role,
    preferred_code: `src-${input.code}`,
  });

  if (input.verification_status === 'revocada') {
    revokeShortLink(shortLink.code, input.verified_by_role || 'super_admin', 'Fuente revocada en registro inicial');
  }

  sourcesStore.push({
    ...input,
    trust_weight: TIER_WEIGHTS[input.trust_tier],
    short_code: shortLink.code,
    created_at: now,
    updated_at: now,
    audit_history: [
      {
        timestamp: now,
        actor_role: input.verified_by_role || input.submitted_by_role,
        prev_status: 'nuevo',
        next_status: input.verification_status,
        reason:
          input.verification_status === 'verificada'
            ? `Ingesta oficial verificada (${TIER_LABELS[input.trust_tier]}).`
            : 'Ingesta en cuarentena desde collage marcado como DATOS NO VERIFICADOS.',
      },
    ],
  });
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;

  const asambleaSha = computeLocalAssetSha256(ASAMBLEA_POSTER_ASSET, 'asamblea-nacional-21-casas-2026');
  const manabiSha = computeLocalAssetSha256(MANABI_COLLAGE_ASSET, 'manabi-collage-unverified-2026');
  const mtdhSha = crypto.createHash('sha256').update(MTDH_2026_PDF_URL).digest('hex');

  // TIER 1 — Official National / Legislative Sources
  registerSeedSource({
    id: 'src-mtdh-2026',
    code: 'MTDH-2026-PDF',
    title: '53 puntos oficiales de donación — MTDH (Fenómeno de El Niño)',
    issuer_name: 'Ministerio de Trabajo y Desarrollo Humano (MTDH)',
    trust_tier: 1,
    origin_kind: 'pdf_oficial',
    verification_status: 'verificada',
    province: 'Nacional',
    canton: '22 provincias',
    address_summary: '53 puntos distritales y provinciales · Lunes a Domingo 08h00 a 18h00.',
    items_summary: 'Agua embotellada, alimentos no perecibles, artículos de aseo, pañales y repelentes.',
    source_url: MTDH_2026_PDF_URL,
    media_ref: null,
    evidence_sha256: mtdhSha,
    redacted_flags: [],
    duplicate_of_code: null,
    priority_flag: 'alta',
    submitted_by_role: 'super_admin',
    verified_by_role: 'super_admin',
  });

  registerSeedSource({
    id: 'src-asamblea-2026',
    code: 'AN-CASAS-2026',
    title: '21 Casas Legislativas — Centros de Acopio Asamblea Nacional',
    issuer_name: 'Asamblea Nacional del Ecuador (publicación oficial en X)',
    trust_tier: 1,
    origin_kind: 'imagen_oficial',
    verification_status: 'verificada',
    province: 'Nacional',
    canton: '21 provincias',
    address_summary: 'Sedes provinciales de las Casas Legislativas desde Azuay hasta Zamora Chinchipe (incl. Galápagos y Manabí).',
    items_summary: 'Donaciones para damnificados por el fenómeno de El Niño (agua, alimentos, higiene, ropa).',
    source_url: ASAMBLEA_OFFICIAL_URL,
    media_ref: ASAMBLEA_POSTER_ASSET,
    evidence_sha256: asambleaSha,
    redacted_flags: [],
    duplicate_of_code: null,
    priority_flag: 'alta',
    submitted_by_role: 'official_media',
    verified_by_role: 'super_admin',
  });

  // MANABÍ COLLAGE — 11 individual flyers quarantined with ZERO personal phones or bank accounts
  const quarantinedFlyers: Array<{
    id: string;
    code: string;
    title: string;
    issuer_name: string;
    canton: string;
    address_summary: string;
    items_summary: string;
    status?: SourceVerificationStatus;
    redacted_flags: string[];
    duplicate_of_code?: string | null;
    priority_flag?: 'normal' | 'alta' | 'critica_salud_vial';
  }> = [
    {
      id: 'src-manabi-rotaract',
      code: 'MAN-Q01-ROTARACT',
      title: 'Afiche: Rotaract Bahía de Caráquez (San Vicente)',
      issuer_name: 'Rotaract Bahía de Caráquez (sin confirmar)',
      canton: 'San Vicente / Bahía de Caráquez',
      address_summary: 'Convocatoria comunitaria en San Vicente; solicita transferencia a cuenta personal (redactada).',
      items_summary: 'Alimentos no perecibles, agua, ropa en buen estado, artículos de primera necesidad.',
      redacted_flags: ['cuenta_bancaria_redactada', 'titular_personal_riesgo_fraude', 'requiere_respaldo_ruc'],
    },
    {
      id: 'src-manabi-sathya',
      code: 'MAN-Q02-SATHYASAI',
      title: 'Afiche: U.E. Fiscomisional Sathya Sai (Bahía de Caráquez)',
      issuer_name: 'Fundación Sri Sathya Sai Baba (RUC visible en afiche, pendiente de cruce SRI)',
      canton: 'Bahía de Caráquez',
      address_summary: 'Unidad Educativa Fiscomisional Sathya Sai de Bahía de Caráquez.',
      items_summary: 'Víveres, agua, comida y apoyo voluntario. Cuenta corriente institucional pendiente de verificación.',
      redacted_flags: ['cuenta_bancaria_redactada', 'verificar_ruc_sri'],
    },
    {
      id: 'src-manabi-sanagustin',
      code: 'MAN-Q03-SANAGUSTIN',
      title: 'Alerta crítica reportada: Comunidad San Agustín (salud y vía cerrada)',
      issuer_name: 'Comunicado comunitario en collage Manabí (sin firma institucional)',
      canton: 'San Agustín (por precisar)',
      address_summary: 'Reporta niños con fiebre, escasez de agua y vía cerrada que impide trasladar pacientes.',
      items_summary: 'Asistencia médica urgente, agua potable y despeje vial (derivar a ECU 911 / MSP / SNGR).',
      redacted_flags: ['sin_firma_oficial', 'urgencia_medica_sin_verificar', 'via_cerrada_sin_verificar'],
      priority_flag: 'critica_salud_vial',
    },
    {
      id: 'src-manabi-cocina',
      code: 'MAN-Q04-COCINA-MANTA',
      title: 'Afiche: Cocina Comunitaria San Vicente / Centro en Manta',
      issuer_name: 'Iniciativa ciudadana (Valentina Álvarez — pendiente de verificación)',
      canton: 'Manta',
      address_summary: 'Costa Azul – Las Marías 1, Mz. 1, Lote 1, Manta (teléfonos y cuenta personal redactados).',
      items_summary: 'Agua, alimentos, canasta básica, higiene, ropa, lentes de lectura y alimento para mascotas.',
      redacted_flags: ['telefono_oculto', 'cuenta_bancaria_redactada', 'cedula_redactada', 'titular_personal_riesgo_fraude'],
      priority_flag: 'alta',
    },
    {
      id: 'src-manabi-pv-maria',
      code: 'MAN-Q05-PV-GRAZZIA',
      title: 'Afiche: Acopio Portoviejo (Urb. María Grazzia y Frigo Romero)',
      issuer_name: 'Convocatoria ciudadana sin logo institucional',
      canton: 'Portoviejo',
      address_summary: 'Dos puntos indicados: Urb. María Grazzia (guardianía, Av. Reales Tamarindo) y Frigo Romero (frente al ECU 911, vía Santa Ana).',
      items_summary: 'Alimentos no perecibles, agua, ropa en buen estado, artículos de primera necesidad.',
      redacted_flags: ['telefono_oculto', 'sin_firma_oficial'],
    },
    {
      id: 'src-manabi-pv-15abril',
      code: 'MAN-Q06-PV-15ABRIL',
      title: 'Afiche: Acopio Portoviejo (15 de Abril atrás de Farmacia Magistral)',
      issuer_name: 'Convocatoria ciudadana sin logo institucional',
      canton: 'Portoviejo',
      address_summary: 'Sector 15 de Abril, atrás de la Farmacia Magistral, Portoviejo.',
      items_summary: 'Alimentos no perecibles, agua, ropa en buen estado, artículos de primera necesidad.',
      redacted_flags: ['telefono_oculto', 'sin_firma_oficial'],
    },
    {
      id: 'src-manabi-km16',
      code: 'MAN-Q07-KM16',
      title: 'Afiche: Ayuda humanitaria KM16 La Dolorosa',
      issuer_name: 'Comunidad KM16 La Dolorosa (sin respaldo documental)',
      canton: 'Por precisar',
      address_summary: 'Punto comunitario KM16 La Dolorosa (no indica dirección exacta ni horario).',
      items_summary: 'Alimentos no perecibles, agua potable, higiene personal, ropa en buen estado.',
      redacted_flags: ['sin_direccion_exacta', 'sin_firma_oficial'],
    },
    {
      id: 'src-manabi-camara-manta',
      code: 'MAN-Q08-CCM-MANTA',
      title: 'Afiche: Cámara de Comercio de Manta (candidato Nivel 3)',
      issuer_name: 'Cámara de Comercio de Manta',
      canton: 'Manta',
      address_summary: 'Av. 2, entre calles 10 y 11, frente al Parque Central (horario impreso: 08h30 a 17h00).',
      items_summary: 'Alimentos no perecibles, ropa en buen estado, agua, artículos de primera necesidad.',
      redacted_flags: ['candidato_nivel_3_verificar_canal_oficial'],
      priority_flag: 'alta',
    },
    {
      id: 'src-manabi-coop-15abril',
      code: 'MAN-Q09-COOP15ABRIL',
      title: 'Afiche: Cooperativa 15 de Abril (candidato Nivel 3)',
      issuer_name: 'Cooperativa 15 de Abril',
      canton: 'Portoviejo / Manabí',
      address_summary: 'No especifica agencia/dirección en el afiche recortado; requiere confirmación en web oficial.',
      items_summary: 'Alimentos no perecibles, agua embotellada, pañales, toallas húmedas, ropa y aseo.',
      redacted_flags: ['sin_direccion_exacta', 'candidato_nivel_3_verificar_canal_oficial'],
    },
    {
      id: 'src-manabi-prefectura',
      code: 'MAN-Q10-PREFECTURA',
      title: 'Afiche: Prefectura de Manabí — «¡Unidos por San Vicente!» (candidato Nivel 2)',
      issuer_name: 'Prefectura de Manabí (por confirmar enlace institucional .gob.ec)',
      canton: 'Portoviejo',
      address_summary: 'Edificio Milton Díaz, planta baja, Portoviejo · Horario impreso: 24 horas.',
      items_summary: 'Agua, alimentos enlatados, arroz, ropa limpia, pañales y toallas húmedas.',
      redacted_flags: ['candidato_nivel_2_verificar_gob_ec'],
      priority_flag: 'alta',
    },
    {
      id: 'src-manabi-manta-dup',
      code: 'MAN-Q11-MANTA-DUP',
      title: 'Afiche repetido: Centro de acopio Manta (Costa Azul – Las Marías 1)',
      issuer_name: 'Afiche sin nombre institucional (misma dirección y teléfono que MAN-Q04)',
      canton: 'Manta',
      address_summary: 'Costa Azul – Las Marías 1, Mz. 1, Lote 1, Manta (teléfono redactado).',
      items_summary: 'Alimentos no perecibles, agua, ropa en buen estado, artículos de primera necesidad.',
      status: 'duplicado_posible',
      redacted_flags: ['telefono_oculto', 'posible_duplicado'],
      duplicate_of_code: 'MAN-Q04-COCINA-MANTA',
    },
    {
      id: 'src-manabi-patasalada',
      code: 'MAN-Q12-PATASALADA',
      title: 'Afiche: Pata Salada Smoke Shop — Manta (comercio privado)',
      issuer_name: 'Comercio privado en Manta (sin verificación documental)',
      canton: 'Manta',
      address_summary: 'Calle U 8 y C54 A frente a Latitud Cero · Horario impreso: 11h00 a 22h00.',
      items_summary: 'Medicinas básicas, ropa, pañales, colchonetas, enlatados, frutas y agua.',
      redacted_flags: ['sin_firma_oficial', 'medicinas_requieren_control_sanitario'],
    },
  ];

  for (const item of quarantinedFlyers) {
    registerSeedSource({
      id: item.id,
      code: item.code,
      title: item.title,
      issuer_name: item.issuer_name,
      trust_tier: 4,
      origin_kind: 'collage_no_verificado',
      verification_status: item.status || 'cuarentena_no_verificada',
      province: 'Manabí',
      canton: item.canton,
      address_summary: item.address_summary,
      items_summary: item.items_summary,
      source_url: null,
      media_ref: MANABI_COLLAGE_ASSET,
      evidence_sha256: crypto
        .createHash('sha256')
        .update(`${manabiSha}:${item.code}`)
        .digest('hex'),
      redacted_flags: item.redacted_flags,
      duplicate_of_code: item.duplicate_of_code || null,
      priority_flag: item.priority_flag || 'normal',
      submitted_by_role: 'reporter',
      verified_by_role: null,
    });
  }

  persistSourcesState();
}

export function listSources(filters?: {
  tier?: number;
  status?: string;
  province?: string;
  search?: string;
}): SourceRecord[] {
  ensureInitialized();
  return [...sourcesStore]
    .filter((s) => {
      if (filters?.tier && s.trust_tier !== filters.tier) return false;
      if (filters?.status && s.verification_status !== filters.status) return false;
      if (filters?.province && s.province.toLowerCase() !== filters.province.toLowerCase()) return false;
      if (filters?.search?.trim()) {
        const q = filters.search.trim().toLowerCase();
        const blob = `${s.code} ${s.title} ${s.issuer_name} ${s.canton} ${s.address_summary}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.trust_tier !== b.trust_tier) return a.trust_tier - b.trust_tier;
      const pScore = (p: SourceRecord['priority_flag']) => (p === 'critica_salud_vial' ? 0 : p === 'alta' ? 1 : 2);
      const pDiff = pScore(a.priority_flag) - pScore(b.priority_flag);
      if (pDiff !== 0) return pDiff;
      return b.updated_at.localeCompare(a.updated_at);
    });
}

export function getSourceByCodeOrId(codeOrId: string): SourceRecord | null {
  ensureInitialized();
  const clean = codeOrId.trim().toLowerCase();
  return (
    sourcesStore.find((s) => s.code.toLowerCase() === clean || s.id.toLowerCase() === clean) || null
  );
}

export function createSourceRecord(input: {
  title: string;
  issuer_name: string;
  origin_kind: SourceOriginKind;
  province: string;
  canton: string;
  address_summary: string;
  items_summary?: string;
  source_url?: string | null;
  requested_tier?: TrustTier;
  actor_role: string;
}): { record: SourceRecord; duplicate_detected: boolean } {
  ensureInitialized();
  const titleClean = redactSensitiveData(input.title.trim().slice(0, 140));
  const issuerClean = redactSensitiveData(input.issuer_name.trim().slice(0, 120));
  const addrClean = redactSensitiveData(input.address_summary.trim().slice(0, 320));
  const itemsClean = redactSensitiveData((input.items_summary || '').trim().slice(0, 260));
  const allFlags = Array.from(
    new Set([...titleClean.flags, ...issuerClean.flags, ...addrClean.flags, ...itemsClean.flags])
  );

  const hashBase = `${titleClean.sanitized}|${issuerClean.sanitized}|${addrClean.sanitized}|${input.source_url || ''}`;
  const evidenceSha = crypto.createHash('sha256').update(hashBase).digest('hex');

  const dup = sourcesStore.find(
    (s) =>
      s.province.toLowerCase() === input.province.toLowerCase() &&
      addrClean.sanitized.length >= 16 &&
      s.address_summary.toLowerCase().includes(addrClean.sanitized.slice(0, 22).toLowerCase())
  );

  const isPrivileged = input.actor_role === 'super_admin' || input.actor_role === 'coordinator';
  const tier: TrustTier = isPrivileged && input.requested_tier ? input.requested_tier : 4;
  const status: SourceVerificationStatus = dup
    ? 'duplicado_posible'
    : tier <= 3 && isPrivileged
      ? 'verificada'
      : 'cuarentena_no_verificada';

  if (dup) allFlags.push('posible_duplicado');
  const needsUrgent = /fiebre|herido|atrapad|médic|medic|via cerrada|vía cerrada|puente|colapsad/i.test(
    `${titleClean.sanitized} ${addrClean.sanitized} ${itemsClean.sanitized}`
  );

  const code = `SRC-${Date.now().toString(36).toUpperCase().slice(-5)}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const shortLink = getOrCreateShortLink({
    kind: 'source_verification',
    target_key: code,
    label: `Verificación: ${titleClean.sanitized}`,
    canonical_path: `/#fuente-${encodeURIComponent(code)}`,
    actor_role: input.actor_role,
    preferred_code: `src-${code}`,
  });

  const record: SourceRecord = {
    id: `src-${code.toLowerCase()}`,
    code,
    title: titleClean.sanitized,
    issuer_name: issuerClean.sanitized,
    trust_tier: tier,
    trust_weight: TIER_WEIGHTS[tier],
    origin_kind: input.origin_kind,
    verification_status: status,
    province: input.province.trim().slice(0, 60) || 'Ecuador',
    canton: input.canton.trim().slice(0, 60) || 'Por precisar',
    address_summary: addrClean.sanitized,
    items_summary: itemsClean.sanitized || 'Por confirmar en revisión.',
    source_url: input.source_url?.trim() || null,
    media_ref: null,
    evidence_sha256: evidenceSha,
    redacted_flags: allFlags,
    duplicate_of_code: dup?.code || null,
    priority_flag: needsUrgent ? 'critica_salud_vial' : 'normal',
    submitted_by_role: input.actor_role,
    verified_by_role: status === 'verificada' ? input.actor_role : null,
    short_code: shortLink.code,
    created_at: now,
    updated_at: now,
    audit_history: [
      {
        timestamp: now,
        actor_role: input.actor_role,
        prev_status: 'nuevo',
        next_status: status,
        reason: dup
          ? `Posible duplicado detectado respecto a ${dup.code}.`
          : status === 'verificada'
            ? `Publicada con respaldo (${TIER_LABELS[tier]}).`
            : 'Enviada a cuarentena antifraude hasta validación documental.',
      },
    ],
  };

  sourcesStore.unshift(record);
  persistSourcesState();
  return { record, duplicate_detected: Boolean(dup) };
}

export function reviewSourceRecord(input: {
  codeOrId: string;
  action: 'approve' | 'revoke' | 'mark_duplicate' | 'restore_quarantine';
  actor_role: string;
  reason: string;
  new_tier?: TrustTier;
  duplicate_of_code?: string | null;
}): { record?: SourceRecord; error?: string; statusCode?: number } {
  ensureInitialized();
  if (!['super_admin', 'coordinator', 'official_media'].includes(input.actor_role)) {
    return { error: 'Solo Coordinador, Periodista verificado o Super Admin pueden cambiar el estado de una fuente.', statusCode: 403 };
  }
  const reason = input.reason.trim().slice(0, 240);
  if (reason.length < 6) {
    return { error: 'Debes indicar un motivo auditable (mínimo 6 caracteres).', statusCode: 400 };
  }

  const record = getSourceByCodeOrId(input.codeOrId);
  if (!record) {
    return { error: 'Fuente no encontrada.', statusCode: 404 };
  }

  const prevStatus = record.verification_status;
  const now = new Date().toISOString();

  if (input.action === 'approve') {
    const nextTier: TrustTier = input.new_tier && [1, 2, 3].includes(input.new_tier) ? input.new_tier : 3;
    record.trust_tier = nextTier;
    record.trust_weight = TIER_WEIGHTS[nextTier];
    record.verification_status = 'verificada';
    record.verified_by_role = input.actor_role;
    record.duplicate_of_code = null;
    restoreShortLink(record.short_code);
  } else if (input.action === 'revoke') {
    record.verification_status = 'revocada';
    record.trust_tier = 4;
    record.trust_weight = 0;
    record.verified_by_role = input.actor_role;
    revokeShortLink(record.short_code, input.actor_role, reason);
  } else if (input.action === 'mark_duplicate') {
    record.verification_status = 'duplicado_posible';
    record.duplicate_of_code = input.duplicate_of_code?.trim() || null;
    if (!record.redacted_flags.includes('posible_duplicado')) {
      record.redacted_flags.push('posible_duplicado');
    }
  } else if (input.action === 'restore_quarantine') {
    record.verification_status = 'cuarentena_no_verificada';
    record.trust_tier = 4;
    record.trust_weight = TIER_WEIGHTS[4];
    restoreShortLink(record.short_code);
  }

  record.updated_at = now;
  record.audit_history.unshift({
    timestamp: now,
    actor_role: input.actor_role,
    prev_status: prevStatus,
    next_status: record.verification_status,
    reason,
  });

  persistSourcesState();
  return { record };
}

export function exportSourcesLnd(origin: string): string {
  const sources = listSources({ status: 'verificada' });
  const lines: string[] = [
    '# Repositorio de Fuentes Verificables — ayudaecuador.online',
    '---',
    'formato: LANDDY .lnd 1.1',
    `generado_en: ${new Date().toISOString()}`,
    'politica_privacidad: cero telefonos, cedulas o cuentas bancarias en Nivel 4',
    `total_fuentes: ${sources.length}`,
    `en_cuarentena: ${listSources({ status: 'cuarentena_no_verificada' }).length}`,
    '---',
    '',
  ];

  for (const s of sources) {
    lines.push(`## [${s.code}] ${s.title}`);
    lines.push(`- nivel_confianza: ${s.trust_tier} (${TIER_LABELS[s.trust_tier]})`);
    lines.push(`- peso_fuente: ${s.trust_weight}`);
    lines.push(`- estado: ${s.verification_status}`);
    lines.push(`- emisor: ${s.issuer_name}`);
    lines.push(`- origen: ${s.origin_kind}`);
    lines.push(`- territorio: ${s.province} / ${s.canton}`);
    lines.push(`- resumen: ${s.address_summary}`);
    lines.push(`- evidencia_sha256: ${s.evidence_sha256}`);
    lines.push(`- aportado_por_rol: ${s.submitted_by_role}`);
    lines.push(`- validado_por_rol: ${s.verified_by_role || 'pendiente'}`);
    lines.push(`- qr_verificador: ${origin}/r/${s.short_code}`);
    if (s.duplicate_of_code) lines.push(`- posible_duplicado_de: ${s.duplicate_of_code}`);
    if (s.redacted_flags.length) lines.push(`- alertas_seguridad: ${s.redacted_flags.join(', ')}`);
    lines.push('');
  }
  return lines.join('\n');
}
