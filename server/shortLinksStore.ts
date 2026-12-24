import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  firstValidDate,
  flushDiscarded,
  getLoadedSnapshotSavedAt,
  loadPersisted,
  logHydrationSummary,
  recordDiscarded,
  savePersisted,
  type HydrationSummary,
} from './persistence.ts';

export type ShortLinkKind = 'center' | 'donation_lot' | 'source_verification';
export type ShortLinkStatus = 'activo' | 'revocado';

export interface ShortLinkRecord {
  code: string;
  kind: ShortLinkKind;
  target_key: string;
  label: string;
  canonical_path: string; // STRICT relative hash path: /#centro-..., /#lote-..., /#fuente-...
  external_redir_url: string | null;
  external_redir_id: string | null;
  status: ShortLinkStatus;
  scan_count: number;
  created_by_role: string;
  revoked_reason: string | null;
  created_at: string;
  last_scanned_at: string | null;
}

const ALLOWED_PATH_PREFIXES: Record<ShortLinkKind, string> = {
  center: '/#centro-',
  donation_lot: '/#lote-',
  source_verification: '/#fuente-',
};

const shortLinksStore = new Map<string, ShortLinkRecord>();
const targetKeyIndex = new Map<string, string>(); // `${kind}:${target_key}` -> code
const SHORT_LINK_KINDS = new Set<ShortLinkKind>(['center', 'donation_lot', 'source_verification']);
const PHASE_TWO_PATH = /reunification|fase2|phase2|persona|mascota/i;

let scanFlushTimer: NodeJS.Timeout | null = null;
let scanPersistPending = false;

function readScanDebounceMs(): number {
  const raw = Number(process.env.SHORT_LINK_SCAN_DEBOUNCE_MS);
  if (Number.isFinite(raw) && raw >= 20) return Math.min(Math.floor(raw), 60_000);
  return 1_000;
}

const SCAN_FLUSH_DEBOUNCE_MS = readScanDebounceMs();

function saveShortLinksSnapshot(): boolean {
  return savePersisted<ShortLinkRecord[]>('short_links', Array.from(shortLinksStore.values()));
}

function clearPendingScanFlush(): void {
  if (scanFlushTimer) {
    clearTimeout(scanFlushTimer);
    scanFlushTimer = null;
  }
  scanPersistPending = false;
}

function persistShortLinksState(): void {
  clearPendingScanFlush();
  saveShortLinksSnapshot();
}

function scheduleScanPersist(): void {
  scanPersistPending = true;
  if (scanFlushTimer) return;
  scanFlushTimer = setTimeout(() => {
    scanFlushTimer = null;
    if (!scanPersistPending) return;
    scanPersistPending = false;
    saveShortLinksSnapshot();
  }, SCAN_FLUSH_DEBOUNCE_MS);
  scanFlushTimer.unref();
}

export function flushShortLinks(): boolean {
  if (!scanPersistPending) return true;
  clearPendingScanFlush();
  return saveShortLinksSnapshot();
}

// Se registra antes de loadPersisted para que el volcado ocurra mientras el lock sigue tomado.
process.once('exit', () => {
  flushShortLinks();
});

function isShortLinkKind(value: unknown): value is ShortLinkKind {
  return typeof value === 'string' && SHORT_LINK_KINDS.has(value as ShortLinkKind);
}

function normalizeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

interface HydratedRecord {
  record: ShortLinkRecord | null;
  reason?: string;
  repaired: number;
}

function hydrateShortLinkRecord(raw: unknown, savedAt: string | null, now: string): HydratedRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { record: null, reason: 'invalido:estructura', repaired: 0 };
  }
  const source = raw as Record<string, unknown>;

  if (typeof source.code !== 'string') {
    return { record: null, reason: 'invalido:code', repaired: 0 };
  }
  const code = sanitizeCode(source.code);
  if (!code) return { record: null, reason: 'invalido:code', repaired: 0 };

  if (!isShortLinkKind(source.kind)) {
    return { record: null, reason: 'invalido:kind', repaired: 0 };
  }
  const kind = source.kind;

  if (typeof source.target_key !== 'string') {
    return { record: null, reason: 'invalido:target_key', repaired: 0 };
  }
  const targetKey = source.target_key.trim();
  if (!targetKey) return { record: null, reason: 'invalido:target_key', repaired: 0 };

  if (typeof source.canonical_path !== 'string') {
    return { record: null, reason: 'invalido:canonical_path', repaired: 0 };
  }
  const canonicalPath = source.canonical_path.trim();
  if (!canonicalPath.startsWith(ALLOWED_PATH_PREFIXES[kind])) {
    return { record: null, reason: 'invalido:canonical_path', repaired: 0 };
  }
  if (PHASE_TWO_PATH.test(canonicalPath)) {
    return { record: null, reason: 'invalido:fase2', repaired: 0 };
  }

  let status: ShortLinkStatus;
  if (source.status === undefined || source.status === null) status = 'activo';
  else if (source.status === 'activo' || source.status === 'revocado') status = source.status;
  else return { record: null, reason: 'invalido:status', repaired: 0 };

  const scanCount =
    typeof source.scan_count === 'number' && Number.isFinite(source.scan_count)
      ? Math.max(0, Math.floor(source.scan_count))
      : 0;

  const label =
    typeof source.label === 'string' && source.label.trim()
      ? source.label.trim().slice(0, 120)
      : code;
  const externalUrl = normalizeExternalUrl(source.external_redir_url);
  const externalId =
    externalUrl && typeof source.external_redir_id === 'string' && source.external_redir_id.trim()
      ? source.external_redir_id.trim()
      : null;
  const createdByRole =
    typeof source.created_by_role === 'string' && source.created_by_role.trim()
      ? source.created_by_role.trim().slice(0, 80)
      : 'system';
  const revokedReason =
    typeof source.revoked_reason === 'string' && source.revoked_reason.trim()
      ? source.revoked_reason.trim().slice(0, 240)
      : null;

  let repaired = 0;
  const validCreated = firstValidDate(source.created_at);
  let createdAt: string;
  if (validCreated) {
    createdAt = validCreated;
  } else {
    createdAt = firstValidDate(source.created_at, source.last_scanned_at, savedAt, now) ?? now;
    repaired += 1;
  }

  let lastScannedAt: string | null = null;
  if (source.last_scanned_at !== undefined && source.last_scanned_at !== null) {
    const validLastScanned = firstValidDate(source.last_scanned_at);
    if (validLastScanned) {
      lastScannedAt = validLastScanned;
    } else {
      lastScannedAt = firstValidDate(source.last_scanned_at, createdAt, savedAt);
      repaired += 1;
    }
  }

  return {
    record: {
      code,
      kind,
      target_key: targetKey,
      label,
      canonical_path: canonicalPath,
      external_redir_url: externalUrl,
      external_redir_id: externalId,
      status,
      scan_count: scanCount,
      created_by_role: createdByRole,
      revoked_reason: revokedReason,
      created_at: createdAt,
      last_scanned_at: lastScannedAt,
    },
    repaired,
  };
}

function sameShortLinkContent(a: ShortLinkRecord, b: ShortLinkRecord): boolean {
  return (
    a.code === b.code &&
    a.kind === b.kind &&
    a.target_key === b.target_key &&
    a.label === b.label &&
    a.canonical_path === b.canonical_path &&
    a.external_redir_url === b.external_redir_url &&
    a.external_redir_id === b.external_redir_id &&
    a.status === b.status &&
    a.scan_count === b.scan_count &&
    a.created_by_role === b.created_by_role &&
    a.revoked_reason === b.revoked_reason &&
    a.created_at === b.created_at &&
    a.last_scanned_at === b.last_scanned_at
  );
}

function nextAvailableShortLinkCode(baseCode: string): string {
  let suffixNumber = 2;
  while (true) {
    const suffix = `-${suffixNumber}`;
    const candidate = `${baseCode.slice(0, Math.max(1, 48 - suffix.length))}${suffix}`;
    if (!shortLinksStore.has(candidate)) return candidate;
    suffixNumber += 1;
  }
}

function hydrateShortLinks(saved: unknown): HydrationSummary {
  shortLinksStore.clear();
  targetKeyIndex.clear();
  const summary: HydrationSummary = { store: 'short_links', kept: 0, discarded: 0, repaired: 0 };
  const reasons: Record<string, number> = {};
  const addReason = (reason: string) => {
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  };

  if (!Array.isArray(saved)) {
    return summary;
  }

  const savedAt = getLoadedSnapshotSavedAt('short_links');
  const now = new Date().toISOString();

  for (const raw of saved) {
    const hydrated = hydrateShortLinkRecord(raw, savedAt, now);
    if (!hydrated.record) {
      const reason = hydrated.reason ?? 'invalido';
      recordDiscarded('short_links', raw, reason);
      summary.discarded += 1;
      addReason(reason);
      continue;
    }

    const record = hydrated.record;
    if (hydrated.repaired > 0) {
      summary.repaired = (summary.repaired ?? 0) + hydrated.repaired;
    }

    const existing = shortLinksStore.get(record.code);
    if (existing) {
      if (sameShortLinkContent(existing, record)) {
        recordDiscarded('short_links', raw, 'duplicado_identico');
        summary.discarded += 1;
        addReason('duplicado_identico');
        continue;
      }
      const originalCode = record.code;
      const reassignedCode = nextAvailableShortLinkCode(originalCode);
      record.code = reassignedCode;
      if (record.label === originalCode) record.label = reassignedCode;
      shortLinksStore.set(reassignedCode, record);
      summary.kept += 1;
      summary.repaired = (summary.repaired ?? 0) + 1;
      addReason('remapeo_codigo');
      continue;
    }

    shortLinksStore.set(record.code, record);
    summary.kept += 1;
  }

  if (Object.keys(reasons).length > 0) summary.reasons = reasons;

  for (const record of shortLinksStore.values()) {
    const indexKey = `${record.kind}:${record.target_key.toLowerCase()}`;
    if (!targetKeyIndex.has(indexKey)) targetKeyIndex.set(indexKey, record.code);
  }

  return summary;
}

const shortLinksHydration = hydrateShortLinks(loadPersisted<unknown>('short_links'));
flushDiscarded('short_links');
logHydrationSummary(shortLinksHydration);

function sanitizeCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function resolvePublicOrigin(req?: Request): string {
  const configured = process.env.PUBLIC_APP_ORIGIN?.trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(configured)) {
    return configured;
  }
  if (req) {
    const xfProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const proto = xfProto === 'https' || xfProto === 'http' ? xfProto : req.protocol || 'http';
    const xfHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
    const host = (xfHost || req.get('host') || '').trim();
    if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
      return `${proto}://${host}`;
    }
  }
  return process.env.NODE_ENV === 'production'
    ? 'https://app.ayudaecuador.online'
    : 'http://localhost:3000';
}

function defaultCodeFor(kind: ShortLinkKind, targetKey: string): string {
  const prefix = kind === 'center' ? 'ctr' : kind === 'donation_lot' ? 'lot' : 'src';
  const cleanKey = sanitizeCode(targetKey).slice(0, 32);
  if (cleanKey.length >= 2) {
    return `${prefix}-${cleanKey}`;
  }
  return `${prefix}-${crypto.randomBytes(3).toString('hex')}`;
}

export function getOrCreateShortLink(input: {
  kind: ShortLinkKind;
  target_key: string;
  label: string;
  canonical_path: string;
  actor_role?: string;
  preferred_code?: string;
}): ShortLinkRecord {
  const expectedPrefix = ALLOWED_PATH_PREFIXES[input.kind];
  if (!input.canonical_path.startsWith(expectedPrefix)) {
    throw new Error(`Invalid canonical path for ${input.kind}: must start with ${expectedPrefix}`);
  }
  // Never allow Phase 2 paths in short links
  if (PHASE_TWO_PATH.test(input.canonical_path)) {
    throw new Error('Phase 2 entities are strictly excluded from QR/short links.');
  }

  const indexKey = `${input.kind}:${input.target_key.toLowerCase()}`;
  const existingCode = targetKeyIndex.get(indexKey);
  if (existingCode) {
    const existing = shortLinksStore.get(existingCode);
    if (existing) {
      if (input.label.trim()) {
        existing.label = input.label.trim().slice(0, 120);
        persistShortLinksState();
      }
      return existing;
    }
  }

  let code = input.preferred_code
    ? sanitizeCode(input.preferred_code)
    : defaultCodeFor(input.kind, input.target_key);
  if (!code) code = defaultCodeFor(input.kind, input.target_key);
  if (shortLinksStore.has(code)) {
    code = `${code.slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const record: ShortLinkRecord = {
    code,
    kind: input.kind,
    target_key: input.target_key,
    label: input.label.trim().slice(0, 120) || code,
    canonical_path: input.canonical_path,
    external_redir_url: null,
    external_redir_id: null,
    status: 'activo',
    scan_count: 0,
    created_by_role: input.actor_role || 'system',
    revoked_reason: null,
    created_at: new Date().toISOString(),
    last_scanned_at: null,
  };

  shortLinksStore.set(code, record);
  targetKeyIndex.set(indexKey, code);
  persistShortLinksState();
  return record;
}

export function attachExternalRedirAlias(code: string, externalUrl: string, externalId?: string | null): void {
  const rec = shortLinksStore.get(sanitizeCode(code));
  if (!rec) return;
  rec.external_redir_url = externalUrl;
  rec.external_redir_id = externalId || null;
  persistShortLinksState();
}

export function getShortLink(code: string): ShortLinkRecord | null {
  return shortLinksStore.get(sanitizeCode(code)) || null;
}

export function recordShortLinkScan(code: string): ShortLinkRecord | null {
  const rec = shortLinksStore.get(sanitizeCode(code));
  if (!rec) return null;
  rec.scan_count += 1;
  rec.last_scanned_at = new Date().toISOString();
  scheduleScanPersist();
  return rec;
}

export function revokeShortLink(code: string, actorRole: string, reason: string): ShortLinkRecord | null {
  const rec = shortLinksStore.get(sanitizeCode(code));
  if (!rec) return null;
  rec.status = 'revocado';
  rec.revoked_reason = `${actorRole}: ${reason.trim().slice(0, 200) || 'Revocado por verificación'}`;
  persistShortLinksState();
  return rec;
}

export function restoreShortLink(code: string): ShortLinkRecord | null {
  const rec = shortLinksStore.get(sanitizeCode(code));
  if (!rec) return null;
  rec.status = 'activo';
  rec.revoked_reason = null;
  persistShortLinksState();
  return rec;
}

export function listShortLinks(kind?: ShortLinkKind): ShortLinkRecord[] {
  const all = Array.from(shortLinksStore.values());
  return (kind ? all.filter((l) => l.kind === kind) : all).sort(
    (a, b) => b.created_at.localeCompare(a.created_at)
  );
}

// ---------------------------------------------------------------------------
// Pure TypeScript Code 128-B Barcode SVG Encoder (ISO/IEC 15417)
// Zero external packages — ideal for warehouse box labels & offline printing.
// ---------------------------------------------------------------------------
const CODE128_PATTERNS: string[] = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112',
];

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateCode128BSvg(rawText: string, height = 56): string {
  // Restrict to printable ASCII 32..126 for Code 128-B
  const text = rawText.replace(/[^\x20-\x7E]/g, '').slice(0, 48) || 'AYUDA-EC';
  const startB = 104;
  const stop = 106;
  const values: number[] = [startB];
  let checksum = startB;
  for (let i = 0; i < text.length; i++) {
    const val = text.charCodeAt(i) - 32;
    values.push(val);
    checksum += val * (i + 1);
  }
  values.push(checksum % 103);
  values.push(stop);

  const quiet = 10;
  let x = quiet;
  const rects: string[] = [];
  for (const v of values) {
    const pattern = CODE128_PATTERNS[v];
    if (!pattern) continue;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        rects.push(`<rect x="${x}" y="4" width="${w}" height="${height}" fill="#1c1917"/>`);
      }
      x += w;
    }
  }
  const totalWidth = x + quiet;
  const svgHeight = height + 22;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${svgHeight}" width="${totalWidth * 2}" height="${svgHeight * 1.4}" role="img" aria-label="Código de barras ${escapeXml(text)}"><rect width="${totalWidth}" height="${svgHeight}" fill="#ffffff"/>${rects.join('')}<text x="${totalWidth / 2}" y="${svgHeight - 4}" text-anchor="middle" font-family="ui-monospace,monospace" font-size="9" fill="#1c1917">${escapeXml(text)}</text></svg>`;
}
