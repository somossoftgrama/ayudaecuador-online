import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { compressPublicContent, serveWebFiles } from './server/fastDelivery.ts';
import { tipRoutes } from './server/reunificationTips.ts';
import {
  addRssSource,
  loadRssSources,
  removeRssSource,
  rssSourcesStore,
  type RegisteredRssSource,
} from './server/rssSourcesStore.ts';
import {
  FACT_CHECK_VERDICT_LABELS,
  matchesCenterNeeds,
  ECUADOR_PROVINCES,
  type DonationTrackingStatus,
  type EmergencySourceRef,
  type EmergencyTypeId,
  type FactCheckAiAnalysis,
  type IntelligenceFeedEntry,
  type NeedCategory,
} from './src/types/sitedeck.ts';
import { OFFICIAL_ASAMBLEA_CENTERS } from './src/data/officialAsambleaCenters.ts';
import { OFFICIAL_MTDH_CENTERS } from './src/data/officialMtdhCenters.ts';
import {
  createCommunityIdea,
  listCommunityIdeas,
  voteCommunityIdea,
} from './server/communityStore.ts';
import {
  attachExternalRedirAlias,
  generateCode128BSvg,
  getOrCreateShortLink,
  getShortLink,
  listShortLinks,
  recordShortLinkScan,
  resolvePublicOrigin,
} from './server/shortLinksStore.ts';
import {
  TIER_LABELS,
  createSourceRecord,
  exportSourcesLnd,
  getSourceByCodeOrId,
  listSources,
  redactSensitiveData,
  reviewSourceRecord,
  type SourceOriginKind,
  type TrustTier,
} from './server/sourcesStore.ts';
import {
  PORTABLE_SQL_SCHEMA,
  checkAiBudget,
  classifyAiPriority,
  getAiBudgetSnapshot,
  getCachedAiResponse,
  recordAiCallUsed,
  recordRulesHandled,
  setCachedAiResponse,
  triageCitizenQueryByRules,
} from './server/aiBudgetGate.ts';
import {
  ALLOWED_ABILITIES,
  createMeshPrincipal,
  exportMeshBundle,
  getNodeIdentity,
  importMeshBundle,
  issueCapabilityToken,
  listIssuedSummaries,
  listRevocations,
  revokeCapability,
  verifyCapabilityToken,
  type UcanAbility,
} from './server/ucanMeshStore.ts';
import {
  createBrandedDomainProxy,
  createCustomRedirLink,
  generateQrSvgLocal,
  getRedirPageStatus,
} from './server/redirPageClient.ts';
import {
  classifySeverityTriage,
  createCustodyLot,
  decodeRadioFrame,
  encodeRadioFrame,
  getFederatedOperationalState,
  getFederatedTopologySnapshot,
  processDeltaBatch,
  transitionCustodyLot,
  type CustodyStatus,
  type FederatedRole,
  type SyncDeltaEvent,
} from './server/federatedOpsStore.ts';

import { createWallRouter } from './server/wall.ts';
import { encryptionEnabled } from './server/atRest.ts';
import { createSsoRouter, ssoLogoutUrl } from './server/auth/sso.ts';
import { LOPDP_CONSENT_VERSION, readConsent } from './server/consent.ts';
import { SEAL_DELAY_MS, getPersistenceHealth, getPersistenceStatus, sealPersisted } from './server/persistence.ts';
import { privateFiles } from './server/privateFiles.ts';
import { adminRightsRouter, publicRightsRouter, RIGHTS_DAYS } from './server/rightsRequests.ts';
import { RIGHTS } from './src/types/rightsRequests.ts';
import { createQuickReportsRouter } from './server/quickReports.ts';

import { oneLine } from './server/plainText.ts';
import { createCentersRouter, isNeedCategory, OTHER_CENTER } from './server/centersRouter.ts';
import { CENTER_ENTITY_TYPES, centersOf, publicCenters as PUBLIC_ALL_CENTERS, rebuildCenters, sectorOf, worksAtCenter } from './server/centersStore.ts';
import {
  AGENTIC_WORKFLOWS,
  INTEGRATION_CONNECTORS,
  TACTICAL_ROLES,
} from './src/data/tacticalCatalog.ts';
import {
  buildDonationQrShortUrl,
  computePriorityMatches,
  createDonationLot,
  getPublicDonationLot,
  listPublicDonationLots,
  normalizeActorType,
  normalizeCategory,
  normalizeIntent,
  transitionDonationStatus,
} from './server/donationsStore.ts';
import { readDonationBalances } from './server/donationBalances.ts';
import {
  computeContentSha256,
  createEmergency,
  createFactCheck,
  getActiveValidatedEmergencies,
  getEmergencyById,
  getFactCheckById,
  isValidAlertLevel,
  isValidEmergencyStatus,
  isValidEmergencyType,
  isValidMediaKind,
  isValidVerdict,
  listEmergencies,
  listFactChecks,
  reviewFactCheck,
  updateEmergencyStatus,
} from './server/editorialStore.ts';
import {
  claimWorkerTask,
  getActivityReceipt,
  getVolunteerSummaryStats,
  isValidActivityCategory,
  isValidAvailability,
  isValidWorkerKind,
  listPublicActivities,
  listPublicVolunteers,
  listWorkerTasks,
  logVolunteerActivity,
  registerVolunteer,
  reviewVolunteer,
  submitWorkerTaskResult,
  verifyActivityChain,
  verifyVolunteerActivity,
} from './server/volunteersStore.ts';
import { extractCleanDocument } from './server/fastExtract.ts';
import { searchInProcess } from './server/inProcessIndex.ts';
import { buildLndCentersFeed, buildOfflinePackLnd } from './server/lndPack.ts';
import { buildPaquidermusSyncDocuments } from './server/paquidermusSync.ts';
import {
  buildActivitiesAttributionCsv,
  buildAlertsJsonFeed,
  buildCentersCsv,
  buildFeedsManifest,
  escapeCsvCell,
} from './server/flatFileFeeds.ts';
import fs from 'node:fs/promises';
import {
  CENTERS_CONFIRMED_AT,
  EL_NINO_2026_CUTOFF,
  EL_NINO_2026_SUMMARY,
  PUBLIC_EL_NINO_RECORDS,
} from './server/elNino2026Seed.ts';
import {
  ROLE_DEFAULT_SCOPES,
  listPaquidermusApps,
  registerPaquidermusApp,
  revokePaquidermusApp,
  rotatePaquidermusAppToken,
  verifyPaquidermusBearerToken,
} from './server/paquidermusTokensStore.ts';
import {
  buildA2AAgentCard,
  buildA2ARules,
  listA2AReports,
  submitA2AReport,
  type A2AResearchSubmission,
} from './server/a2aProtocol.ts';
import {
  ACTIVE_STACK_TABLE,
  ENV_VARIABLES_CATALOG,
  stackTableToMarkdown,
} from './server/stackCatalog.ts';
import {
  createIntakeReport,
  getPublicIntakeForFeeds,
  listIntakeItems,
  performIntakeAction,
  previewIntakeTransitionImpact,
  type IntakeCategory,
  type IntakeOperationalStatus,
  type IntakeVerificationTier,
} from './server/intakeStore.ts';
import {
  ALLOWED_RELATIONS,
  addOntologyEdge,
  confirmOntologyEdgeByHuman,
  deleteOntologyEdge,
  exportOntologyJson,
  exportOntologyMermaid,
  getCandidateTypes,
  isKnownCategory,
  listEntityTypes,
  listOntologyEdges,
  listOntologyVersions,
  publishOntologyCandidate,
  upsertEntityType,
  type OntologyEntityTypeDef,
  type OntologyRelation,
} from './server/ontologyRegistry.ts';
import {
  actorLabel,
  clearCuratorSessionCookie,
  issueCuratorSessionCookie,
  requireCurator,
  requireOntologyAdmin,
  requireRole,
  resolveActor,
  resolveRoleFromToken,
  ssoConfigured,
} from './server/auth/actor.ts';
import { CENTER_TEAM, hasRole, installRouteGuards, isTeam, PHASE2_MODERATORS, trustServerRole } from './server/auth/routeGuards.ts';
import {
  getAtlasOntologyDocument,
  getAtlasObject,
  listAtlasLinks,
  listAtlasObjects,
  listAtlasSyncRuns,
  loadAtlasObjectSet,
  type AtlasPublicItem,
} from './server/atlasLocal.ts';
import { verifyOntologyEdgesAgainstData } from './server/graphVerify.ts';
import {
  AUTO_ONTOLOGY_ALLOWED_TOOLS,
  getExternalConnectorsStatus,
  queryAutoOntologyMcp,
  syncGraphToAtlas,
  type AllowedMcpTool,
} from './server/externalGraphClients.ts';
import {
  appendAuditLog,
  assignEntityManager,
  listAuditLogs as listGovernanceAuditLogs,
  listPublicEntityApplications,
  toOpenEntity,
  readEntityContact,
  registerEntityApplication,
  transitionEntityStatus,
  verifyAuditChain,
  type CenterRequestDetails,
  type EntityApprovalStatus,
  type EntityDocumentEvidence,
  type GovernanceSector,
} from './server/governanceStore.ts';
import {
  createInfrastructureReport,
  isValidInfraCategory,
  isValidInfraStatus,
  isValidInfraUrgency,
  listInfrastructureReports,
  updateInfrastructureReport,
} from './server/infrastructureStore.ts';
import {
  appendMessageToThread,
  createMessageThread,
  createVerifiedIdentitySession,
  flagOrBlockThread,
  listThreadsForActor,
  resolveSessionFromAuthHeader,
} from './server/messagingStore.ts';
import { confirmDonationByQr } from './server/donationsStore.ts';
import {
  listVisitorCases,
  addAudit,
  createClaimRequest,
  createReunificationRecord,
  findClaimCase,
  getReviewSummary,
  hasSupervisedClaim,
  isCurrentCase,
  mayReadCase,
  purgeExpiredReunification,
  getInternalRecordById,
  getSummary as getReunificationSummary,
  listAuditLogs as listReunificationAuditLogs,
  listMatches as listReunificationMatches,
  listOppositeActiveCandidates,
  listPublicCases as listReunificationCases,
  listPublicClaims,
  moderateRecord as moderateReunificationRecord,
  reviewClaimRequest,
  reviewMatchCandidate,
  upsertAiMatchCandidate,
  validateSafeImageDataUrl,
} from './server/reunificationStore.ts';
import {
  availablePet, petAiEnabled, petSignals, reviewedPetImage, signalList,
} from './server/reunificationPetAi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOPDP_HMAC_KEY =
  process.env.LOPDP_HMAC_KEY?.trim() || crypto.randomBytes(32).toString('hex');

const app = express();
app.disable('x-powered-by');
// Solo se cree la IP que reenvía un proxy de la red privada (Caddy, Docker). Si alguien llega directo,
// no puede inventar X-Forwarded-For para saltarse los límites. TRUST_PROXY permite sumar otros rangos.
app.set('trust proxy', process.env.TRUST_PROXY?.trim() || 'loopback, linklocal, uniquelocal');

// Defensive HTTP security headers
app.use((req: Request, res: Response, next: NextFunction) => {
  const isProd = process.env.NODE_ENV === 'production';
  const scriptSrc = isProd ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";
  const connectSrc = isProd ? "'self'" : "'self' ws: wss:";

  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
      "font-src 'self' data: https://fonts.gstatic.com",
      "worker-src 'self' blob:",
      `connect-src ${connectSrc}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(self), camera=(), microphone=(), payment=(), usb=()'
  );
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (req.path.startsWith('/api/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method !== 'GET') {
      res.setHeader('Cache-Control', 'no-store, private');
    }
  }

  next();
});

app.use(compressPublicContent());

app.use('/api/v2/reunification/tips', express.json({ limit: '2kb' }));

// Allow larger JSON payloads strictly for Phase 2 photos and journalist verification attachments
app.use('/api/v2/reunification', express.json({ limit: '4mb' }));
app.use('/api/v1/factcheck', express.json({ limit: '6mb' }));
app.use('/api/v1/quick-reports', express.json({ limit: '6mb' }));
app.use('/api/v1/muro', express.json({ limit: '6mb' }));
app.use(express.json({ limit: '256kb' }));

// Handle malformed JSON payloads cleanly without leaking stack traces
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (_req.path.startsWith('/api/v2/reunification/tips') && (err as { status?: number })?.status === 413) {
    res.status(413).json({ error: 'El aviso debe contener solo los datos mínimos del formulario.' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Carga JSON inválida o malformada.' });
    return;
  }
  next(err);
});

// Sliding-window per-IP rate limiter for API routes
const rateBuckets = new Map<string, number[]>();
const rateCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, timestamps] of rateBuckets.entries()) {
    const fresh = timestamps.filter((t) => t > cutoff);
    if (fresh.length === 0) {
      rateBuckets.delete(key);
    } else {
      rateBuckets.set(key, fresh);
    }
  }
}, 300_000);
rateCleanupTimer.unref?.();

function createRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      res.status(429).json({
        error: 'Límite temporal de solicitudes alcanzado. Intenta nuevamente en un minuto.',
      });
      return;
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    next();
  };
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: getPersistenceStatus(),
    timezone: 'America/Guayaquil',
  });
});

app.use('/api/ai', createRateLimiter('ai', 15, 60_000));
app.use('/api/v2/reunification', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  purgeExpiredReunification();
  next();
});

app.use('/api/v2/reunification/ai-match', createRateLimiter('phase2_ai', 10, 60_000));
app.use('/api/v2/reunification/analyze-photo', createRateLimiter('phase2_photo', 10, 60_000));
app.use('/api/v2/reunification/cases', createRateLimiter('phase2_cases', 30, 60_000));
app.use('/api/public/lopdp/arco-requests', createRateLimiter('arco', 6, 60_000));
app.use('/api/public/validate-ecuador-id', createRateLimiter('idcheck', 20, 60_000));
app.use('/api/integrations/paquidermus/sync', createRateLimiter('pq_sync', 6, 60_000));
app.use('/api/integrations/paquidermus/search', createRateLimiter('pq_search', 30, 60_000));
app.use('/api/v1/donations', createRateLimiter('donations', 40, 60_000));
app.use('/api/v1/emergencies', createRateLimiter('emergencies', 40, 60_000));
app.use('/api/v1/factcheck', createRateLimiter('factcheck', 30, 60_000));
app.use('/api/v1/factcheck/analyze', createRateLimiter('factcheck_ai', 10, 60_000));
app.use('/api/v1/intelligence/feeds', createRateLimiter('intel_feeds', 20, 60_000));
app.use('/api/v1/extract/clean', createRateLimiter('fast_extract', 20, 60_000));
app.use('/api/v1/search/semantic', createRateLimiter('semantic_search', 40, 60_000));
app.use('/api/v1/auth/curator-session', createRateLimiter('curator_login', 10, 60_000));
app.use('/api', createRateLimiter('api_general', 120, 60_000));
app.post('/api/v2/reunification/tips', createRateLimiter('private_tips', 10, 60_000));
app.use('/api/v2/reunification/tips', tipRoutes());

// El rol sale de la sesión verificada, nunca de lo que diga el navegador
app.use('/api', trustServerRole);
installRouteGuards(app);

// Entrar con cuenta propia
app.use('/api/auth', createRateLimiter('sso', 60, 60_000), createSsoRouter());

// Pedidos de ayuda y reportes con fotos: canal privado, separado de la cola pública de intake
// Entregas y mensajes con fotos: nada sale sin que el equipo lo apruebe
app.use('/api', createCentersRouter());
app.use('/api/v1/muro', createWallRouter(createRateLimiter('muro', 10, 60_000)));
app.use('/api/v1/quick-reports', createQuickReportsRouter(createRateLimiter('quick_reports', 20, 60_000)));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
    return false;
  }
  if (version === 6) {
    const lower = clean.toLowerCase();
    if (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function validateSafePublicHttpsUrl(rawUrl: string): { valid: boolean; reason: string; host?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: true, reason: 'Sin enlace adjunto' };
  }
  if (trimmed.length > 500) {
    return { valid: false, reason: 'La URL supera la longitud máxima permitida (500 caracteres).' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Solo se permiten enlaces HTTPS públicos.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: 'URL bloqueada: no se permiten credenciales embebidas.' };
    }
    if (parsed.port && parsed.port !== '443') {
      return { valid: false, reason: 'Solo se permite el puerto HTTPS estándar (443).' };
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const blockedHosts = ['localhost', 'localhost.localdomain', '127.0.0.1', '0.0.0.0', '::1', '169.254.169.254'];
    if (
      !host ||
      blockedHosts.includes(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      (net.isIP(host) !== 0 && isPrivateOrReservedIp(host))
    ) {
      return { valid: false, reason: 'Host bloqueado por política de seguridad de red.' };
    }
    return { valid: true, reason: 'URL HTTPS pública válida', host };
  } catch {
    return { valid: false, reason: 'Formato de URL inválido.' };
  }
}

function isTestLoopbackUrl(rawUrl: string): { valid: boolean; reason: string; host?: string } | null {
  if (process.env.NODE_ENV !== 'test') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (loopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
      return { valid: true, reason: 'Loopback permitido solo en NODE_ENV=test', host };
    }
  } catch {
    return { valid: false, reason: 'Formato de URL inválido.' };
  }
  return null;
}

async function validateSafeExternalUrlWithDns(
  rawUrl: string
): Promise<{ valid: boolean; reason: string; host?: string }> {
  const testLoopback = isTestLoopbackUrl(rawUrl);
  if (testLoopback) return testLoopback;
  const basic = validateSafePublicHttpsUrl(rawUrl);
  if (!basic.valid || !basic.host) {
    return basic;
  }
  if (net.isIP(basic.host) !== 0) {
    return isPrivateOrReservedIp(basic.host)
      ? { valid: false, reason: 'IP destino bloqueada por seguridad de red.' }
      : basic;
  }
  try {
    const records = await dns.lookup(basic.host, { all: true, verbatim: true });
    if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
      return { valid: false, reason: 'Resolución DNS apunta a dirección privada o reservada.' };
    }
    return basic;
  } catch {
    return { valid: false, reason: 'No se pudo verificar la resolución DNS pública del host.' };
  }
}

const ECUADOR_PROVINCE_CODES: Record<string, string> = {
  '01': 'Azuay',
  '02': 'Bolívar',
  '03': 'Cañar',
  '04': 'Carchi',
  '05': 'Cotopaxi',
  '06': 'Chimborazo',
  '07': 'El Oro',
  '08': 'Esmeraldas',
  '09': 'Guayas',
  '10': 'Imbabura',
  '11': 'Loja',
  '12': 'Los Ríos',
  '13': 'Manabí',
  '14': 'Morona Santiago',
  '15': 'Napo',
  '16': 'Pastaza',
  '17': 'Pichincha',
  '18': 'Tungurahua',
  '19': 'Zamora Chinchipe',
  '20': 'Galápagos',
  '21': 'Sucumbíos',
  '22': 'Orellana',
  '23': 'Santo Domingo de los Tsáchilas',
  '24': 'Santa Elena',
  '30': 'Ecuatorianos en el exterior',
};

function checkModulo10(tenDigits: string): boolean {
  const coeffs = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    const prod = Number(tenDigits[i]) * coeffs[i];
    sum += prod >= 10 ? prod - 9 : prod;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(tenDigits[9]);
}

function checkModulo11(digits: string, coeffs: number[], checkIndex: number): boolean {
  let sum = 0;
  for (let i = 0; i < coeffs.length; i += 1) {
    sum += Number(digits[i]) * coeffs[i];
  }
  const mod = sum % 11;
  const check = mod === 0 ? 0 : 11 - mod;
  return check === Number(digits[checkIndex]);
}

function validateEcuadorId(rawId: string): {
  valid: boolean;
  normalized: string;
  type: string;
  province_code: string | null;
  province_name: string | null;
  reason: string;
} {
  const id = rawId.replace(/\D+/g, '');
  const len = id.length;

  if (len !== 10 && len !== 13) {
    return {
      valid: false,
      normalized: id,
      type: 'desconocido',
      province_code: null,
      province_name: null,
      reason: 'Debe tener 10 dígitos (Cédula) o 13 dígitos (RUC).',
    };
  }

  const provCode = id.slice(0, 2);
  const provNum = Number(provCode);
  if ((provNum < 1 || provNum > 24) && provNum !== 30) {
    return {
      valid: false,
      normalized: id,
      type: len === 13 ? 'ruc' : 'cedula',
      province_code: provCode,
      province_name: null,
      reason: 'Código provincial inicial fuera de rango Ecuador (01-24 o 30).',
    };
  }

  const provName = ECUADOR_PROVINCE_CODES[provCode] || null;
  if (len === 13 && id.slice(10, 13) === '000') {
    return {
      valid: false,
      normalized: id,
      type: 'ruc',
      province_code: provCode,
      province_name: provName,
      reason: 'Número de establecimiento RUC inválido (000).',
    };
  }

  const third = Number(id[2]);
  if (third < 6) {
    const ok = checkModulo10(id.slice(0, 10));
    return {
      valid: ok,
      normalized: id,
      type: len === 13 ? 'ruc_persona_natural' : 'cedula',
      province_code: provCode,
      province_name: provName,
      reason: ok ? 'Dígito verificador Módulo 10 válido.' : 'Dígito verificador Módulo 10 inválido.',
    };
  }

  if (len === 13 && third === 6) {
    const ok = checkModulo11(id, [3, 2, 7, 6, 5, 4, 3, 2], 8);
    return {
      valid: ok,
      normalized: id,
      type: 'ruc_sector_publico',
      province_code: provCode,
      province_name: provName,
      reason: ok ? 'RUC sector público válido (Módulo 11).' : 'Dígito verificador RUC público inválido.',
    };
  }

  if (len === 13 && third === 9) {
    const ok = checkModulo11(id, [4, 3, 2, 7, 6, 5, 4, 3, 2], 9);
    return {
      valid: ok,
      normalized: id,
      type: 'ruc_sociedad_privada',
      province_code: provCode,
      province_name: provName,
      reason: ok ? 'RUC sociedad/ONG válido (Módulo 11).' : 'Dígito verificador RUC sociedad inválido.',
    };
  }

  return {
    valid: false,
    normalized: id,
    type: 'ruc',
    province_code: provCode,
    province_name: provName,
    reason: 'Estructura de tercer dígito no reconocida para Ecuador.',
  };
}

// ---------------------------------------------------------------------------
// 1. OpenAPI 3.1 Specification for External Entities & Official Media
// ---------------------------------------------------------------------------
app.get('/api/v1/openapi.json', (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host') || 'ayudaecuador.online'}`;
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'ayudaecuador.online — Partner, Official Media & Public API',
      version: '1.1.0',
      description:
        'API interoperable para entidades verificadas, medios oficiales por capas (nacional/provincial/cantonal) y herramientas externas (n8n, Google Sheets, QGIS/ArcGIS, Slack, WhatsApp Cloud, lectores RSS).',
    },
    servers: [{ url: baseUrl }],
    security: [{ BearerPartnerToken: [] }],
    components: {
      securitySchemes: {
        BearerPartnerToken: {
          type: 'http',
          scheme: 'bearer',
          description: 'Token opaco con prefijo aec_live_... validado por SHA-256 y scopes granulares.',
        },
      },
      schemas: {
        NeedItem: {
          type: 'object',
          required: ['category', 'item_name', 'urgency'],
          properties: {
            category: {
              type: 'string',
              enum: [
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
              ],
            },
            item_name: { type: 'string', maxLength: 120 },
            urgency: { type: 'string', enum: ['critica', 'alta', 'media', 'cubierta'] },
            quantity_needed: { type: 'string', maxLength: 80 },
            stock_notes: { type: 'string', maxLength: 160 },
          },
        },
      },
    },
    paths: {
      '/api/public/centers': {
        get: {
          summary: 'Listado público de centros verificados',
          security: [],
          parameters: [
            { name: 'province_id', in: 'query', schema: { type: 'integer' } },
            { name: 'canton_id', in: 'query', schema: { type: 'integer' } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'urgency', in: 'query', schema: { type: 'string' } },
            { name: 'operational_status', in: 'query', schema: { type: 'string', enum: ['activo', 'saturado', 'cerrado_temporal'] } },
            { name: 'needs', in: 'query', description: 'Solo centros con pedidos abiertos', schema: { type: 'string', enum: ['abiertas'] } },
          ],
          responses: { '200': { description: 'Lista de centros verificados' } },
        },
      },
      '/api/public/centers/help': {
        get: {
          summary: 'Lugares donde la gente puede ir a recibir agua, comida, salud o techo',
          description: 'Solo lo que el centro o el equipo confirmó y sigue vigente (`expires_at`). Es distinto de `accepted_types`, que es lo que un centro recibe como donación.',
          security: [],
          responses: { '200': { description: 'Lista de lugares vigentes. Puede venir vacía.' } },
        },
      },
      '/api/v1/public/centers.geojson': {
        get: {
          summary: 'Feed GeoJSON RFC 7946 de centros verificados para QGIS / ArcGIS / Google My Maps',
          security: [],
          responses: { '200': { description: 'FeatureCollection GeoJSON' } },
        },
      },
      '/api/v1/public/centers.lnd': {
        get: {
          summary: 'Feed estructurado en formato LANDDY (.lnd) con hashes de bloque para ingesta en Paquidermus MCP',
          description: 'Compatible con vikingux/lnd-format y vikingux/paquidermus-index. Solo expone centros verificados sin PII privada.',
          security: [],
          responses: { '200': { description: 'Documento texto plano .lnd (text/plain; charset=utf-8)' } },
        },
      },
      '/api/public/citizen-reports': {
        post: {
          summary: 'Recepción ciudadana de reportes y enlaces RSS (requiere consentimiento LOPDP; entra en pending_review)',
          security: [],
          responses: { '201': { description: 'Reporte en cola de revisión para medio oficial o super_admin' } },
        },
      },
      '/api/public/lopdp/policy': {
        get: {
          summary: 'Aviso de privacidad y tratamiento bajo la Ley Orgánica de Protección de Datos Personales (LOPDP Ecuador)',
          security: [],
          responses: { '200': { description: 'Manifiesto de cumplimiento LOPDP y plazos ARCO+' } },
        },
      },
      '/api/public/lopdp/arco-requests': {
        post: {
          summary: 'Ejercicio de derechos ARCO+ (acceso, rectificación, actualización, eliminación, oposición, portabilidad, revocatoria)',
          security: [],
          responses: {
            '201': { description: 'Solicitud guardada con folio de seguimiento (plazo de 15 días)' },
            '503': { description: 'No se pudo guardar; no hay folio' },
          },
        },
      },
      '/api/admin/lopdp/arco-requests': {
        get: {
          summary: 'Solicitudes de derechos sobre datos personales (solo super_admin)',
          responses: { '200': { description: 'Solicitudes ordenadas por fecha límite' } },
        },
      },
      '/api/admin/lopdp/arco-requests/{folio}': {
        patch: {
          summary: 'Cambia el estado de una solicitud y anota qué se hizo (solo super_admin)',
          parameters: [{ name: 'folio', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Solicitud actualizada' } },
        },
      },
      '/api/media/bulletins': {
        post: {
          summary: 'Publicación de boletines oficiales acotados por capa (nacional, provincial, cantonal)',
          responses: { '201': { description: 'Boletín oficial publicado' } },
        },
      },
      '/api/v1/center/needs/bulk': {
        post: {
          summary: 'Sincronización masiva de necesidades desde ERP, Excel o Google Sheets',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['mode', 'items'],
                  properties: {
                    mode: { type: 'string', enum: ['upsert', 'replace_category'] },
                    items: { type: 'array', items: { $ref: '#/components/schemas/NeedItem' } },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Resumen de sincronización' } },
        },
      },
      '/api/v1/agent-playbook.json': {
        get: {
          summary: 'Playbook legible por máquina de roles RBAC, acciones, precondiciones y compuertas humanas para agentes IA / MCP',
          security: [],
          responses: { '200': { description: 'Contrato agéntico de roles y flujos tácticos' } },
        },
      },
      '/api/v1/webhooks': {
        post: {
          summary: 'Suscripción a webhooks firmados HMAC-SHA256',
          responses: { '201': { description: 'Webhook registrado' } },
        },
      },
      '/api/v2/reunification/cases': {
        get: {
          summary: 'Fase 2 aislada: listado público de personas/mascotas sin PII ni contactos privados',
          security: [],
          responses: { '200': { description: 'Lista de casos de reunificación y resumen' } },
        },
        post: {
          summary: 'Fase 2 aislada: registro de caso en pending_review con consentimiento LOPDP y cifrado AES-256-GCM',
          security: [],
          responses: { '201': { description: 'Caso recibido en cola de moderación humana' } },
        },
      },
      '/api/v2/reunification/ai-match': {
        post: {
          summary: 'Fase 2 aislada: emparejamiento multimodal Gemini (solo sugiere candidatos para revisión humana)',
          security: [],
          responses: { '200': { description: 'Candidatos sugeridos y lista de verificación humana' } },
        },
      },
      '/api/integrations/redir/center-qr/{slug}': {
        get: {
          summary: 'Fase 1: crea QR dinámico (POST /api/qr/add) y devuelve SVG imprimible (redir.page). Excluido de Fase 2.',
          security: [],
          responses: { '200': { description: 'Metadatos del QR dinámico, SVG escaneable y estado de conexión' } },
        },
      },
      '/api/integrations/paquidermus/status': {
        get: {
          summary: 'Fase 1: estado operativo y conteo de bloques del índice Paquidermus v0.5.1 (excluido de Fase 2)',
          security: [],
          responses: { '200': { description: 'Estado de salud, vectores y namespace ayudaecuador' } },
        },
      },
      '/api/integrations/paquidermus/sync': {
        post: {
          summary: 'Fase 1: empuja el feed .lnd de centros verificados hacia PUT /ingest/{ns}/centers.lnd',
          security: [],
          responses: { '200': { description: 'Resumen de ingesta .lnd (SHA-256 y bytes)' } },
        },
      },
      '/api/integrations/paquidermus/search': {
        post: {
          summary: 'Fase 1: consulta híbrida/contextual MCP JSON-RPC (search/context/recall) sobre centros verificados',
          security: [],
          responses: { '200': { description: 'Resultados con hashes de anclaje verificables' } },
        },
      },
      '/api/v1/donations/match': {
        post: {
          summary: 'Priorizador automático: ordena entidades verificadas según intención, tipo de aporte, urgencia y alerta oficial',
          security: [],
          responses: { '200': { description: 'Lista priorizada con puntaje y razones claras' } },
        },
      },
      '/api/v1/donations': {
        get: {
          summary: 'Listado público de lotes de donación registrados (sin exponer contactos privados)',
          security: [],
          responses: { '200': { description: 'Lotes y cadena de seguimiento' } },
        },
        post: {
          summary: 'Registra intención/compromiso de empresa, organización o ciudadano con folio único DON-EC-...',
          security: [],
          responses: { '201': { description: 'Lote registrado con folio y puntaje de prioridad' } },
        },
      },
      '/api/v1/donations/{folio}/status': {
        patch: {
          summary: 'Avanza el estado verificable del lote (comprometido -> en_transito -> recibido_en_destino -> verificado)',
          security: [],
          responses: { '200': { description: 'Lote actualizado con marca de tiempo' } },
        },
      },
      '/api/v1/donations/{folio}/qr': {
        get: {
          summary: 'Genera etiqueta QR SVG escaneable e imprimible para cajas/lotes (integrable con redir.page en Fase 1)',
          security: [],
          responses: { '200': { description: 'Metadatos del lote y SVG imprimible' } },
        },
      },
      '/api/v1/emergencies': {
        get: {
          summary: 'Registro dinámico de emergencias gestionadas y validadas con fuentes oficiales',
          security: [],
          responses: { '200': { description: 'Emergencias registradas (sin ejemplos estáticos obsoletos)' } },
        },
        post: {
          summary: 'Propone o registra una emergencia con fuente HTTPS verificable (solo editores validan como activa)',
          security: [],
          responses: { '201': { description: 'Emergencia registrada' } },
        },
      },
      '/api/v1/factcheck': {
        get: {
          summary: 'Verificaciones periodísticas contra desinformación (links RRSS, fotos, documentos) con hash SHA-256',
          security: [],
          responses: { '200': { description: 'Listado público de verificaciones y desmentidos' } },
        },
        post: {
          summary: 'Registra un enlace, foto o documento para verificar con detección de duplicados por SHA-256',
          security: [],
          responses: { '201': { description: 'Ficha de verificación creada' } },
        },
      },
      '/api/v1/intelligence/feeds': {
        get: {
          summary: 'Panel abierto: RSS oficial en vivo + emergencias validadas + verificaciones periodísticas publicadas',
          security: [],
          responses: { '200': { description: 'Entradas de monitoreo sin alertas obsoletas ni inventadas' } },
        },
      },
    },
  });
});

app.get('/api/v1/agent-playbook.json', (_req, res) => {
  res.json({
    platform: 'ayudaecuador.online',
    contribution_of: 'https://entusideas.com',
    license: 'LicenseRef-MITNC-1.0',
    license_url: 'https://github.com/the-shop/mitnc',
    documentation_url: '/docs/DOCUMENTACION_COLABORADORES.md',
    schema_version: '2026.1',
    timezone: 'America/Guayaquil',
    human_in_the_loop_invariants: [
      'AI copilots and external connectors NEVER flip centers.verification_status to verified autonomously.',
      'Citizen social/RSS submissions ALWAYS enter citizen_reports in verification_status=pending_review.',
      'Public endpoints (.json, .geojson, .lnd) strictly redact PII per Ecuador LOPDP (lopdp-ec-2026.1).',
      'All external URLs must pass HTTPS + DNS anti-SSRF UrlGuard validation before outbound fetch.',
    ],
    roles: TACTICAL_ROLES,
    workflows: AGENTIC_WORKFLOWS,
    connectors: INTEGRATION_CONNECTORS.map(({ payloadExample: _p, ...meta }) => meta),
  });
});

// ---------------------------------------------------------------------------
// 1B. Live Open Standard Public Feeds (JSON, GeoJSON RFC 7946, LANDDY .lnd) & Ecuador ID/SRI Check
// ---------------------------------------------------------------------------
app.get('/api/public/centers', (req, res) => {
  const province = typeof req.query.province === 'string' ? req.query.province.trim().toLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const urgency = typeof req.query.urgency === 'string' ? req.query.urgency.trim().toLowerCase() : '';
  const operationalStatus =
    typeof req.query.operational_status === 'string' ? req.query.operational_status.trim().toLowerCase() : '';

  const onlyAsking = req.query.needs === 'abiertas';

  const filtered = PUBLIC_ALL_CENTERS.filter((c) => {
    if (onlyAsking && !c.needs.some((n) => n.urgency !== 'cubierta')) return false;
    if (province && c.province.toLowerCase() !== province) return false;
    if (operationalStatus && c.operational_status !== operationalStatus) return false;
    if (!matchesCenterNeeds(c, category, urgency)) return false;
    return true;
  });

  res.json({
    verification_policy: 'only_verified',
    ordering_policy: 'publico_primero_luego_empresas_luego_ong_ciudadanos',
    contact_privacy: 'operational_public_allowed_pii_redacted',
    contact_policy_note:
      'Los contactos operativos publicados intencionalmente por entidades públicas, verificadas o centros son visibles sin registro. Cuentas bancarias personales, cédulas y datos Fase 2 permanecen aislados.',
    timezone: 'America/Guayaquil',
    official_mtdh_count: OFFICIAL_MTDH_CENTERS.length,
    official_asamblea_count: OFFICIAL_ASAMBLEA_CENTERS.length,
    count: filtered.length,
    centers: filtered.map((c) => ({
      ...c,
      public_contact: c.public_phone || null,
      last_confirmed_at: c.updates?.[0]?.time || CENTERS_CONFIRMED_AT,
    })),
  });
});

app.get('/api/v1/public/centers.geojson', (_req, res) => {
  const features = PUBLIC_ALL_CENTERS.map((c) => ({
    type: 'Feature',
    id: c.slug,
    geometry: {
      type: 'Point',
      coordinates: [c.longitude, c.latitude],
    },
    properties: {
      slug: c.slug,
      name: c.name,
      entity_type: c.entity_type,
      sector: c.sector,
      hierarchy_rank: c.sector === 'publico' ? 1 : c.sector === 'privado' ? 2 : c.sector === 'ong' ? 3 : 4,
      official_source_url: c.official_source_url || null,
      source_label: c.source_label || null,
      province: c.province,
      canton: c.canton,
      address_line: c.address_line,
      operating_hours: c.operating_hours,
      operational_status: c.operational_status,
      verification_status: 'verified',
      accepted_types: c.accepted_types,
      accepted_items: c.accepted_items,
      active_needs: c.needs.filter((n) => n.urgency !== 'cubierta'),
    },
  }));

  res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
  res.json({
    type: 'FeatureCollection',
    name: 'ayudaecuador_verified_centers',
    generated_at: new Date().toISOString(),
    features,
  });
});

function currentCentersLndFeed(): string {
  return buildLndCentersFeed(PUBLIC_ALL_CENTERS, CENTERS_CONFIRMED_AT);
}

app.get('/api/v1/public/centers.lnd', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(currentCentersLndFeed());
});

app.post('/api/public/validate-ecuador-id', async (req, res) => {
  const rawId = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const local = validateEcuadorId(rawId);

  const sriMcpUrl = process.env.SRI_MCP_URL?.trim().replace(/\/+$/, '') || '';
  if (local.valid && sriMcpUrl) {
    const dnsSafe = await validateSafeExternalUrlWithDns(sriMcpUrl);
    if (dnsSafe.valid) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (process.env.SRI_MCP_TOKEN?.trim()) {
          headers.Authorization = `Bearer ${process.env.SRI_MCP_TOKEN.trim()}`;
        }
        const upstream = await fetch(`${sriMcpUrl}/tools/verify_sri_id`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ identifier: local.normalized }),
          redirect: 'manual',
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (upstream.ok) {
          const sriData = await upstream.json();
          res.json({
            source: 'sri_mcp',
            sri_mcp_connected: true,
            local_validation: local,
            sri_status: sriData.estado ?? sriData.status ?? null,
            taxpayer_name: sriData.razon_social ?? sriData.name ?? null,
          });
          return;
        }
      } catch {
        // Degrada limpiamente a validación algorítmica local sin exponer detalles internos
      }
    }
  }

  res.json({
    source: 'local_modulo_check',
    sri_mcp_connected: false,
    local_validation: local,
    sri_status: null,
    taxpayer_name: null,
  });
});

// ---------------------------------------------------------------------------
// 1C. LOPDP Ecuador (Ley Orgánica de Protección de Datos Personales) Endpoints
// ---------------------------------------------------------------------------
app.get('/api/public/lopdp/policy', (_req, res) => {
  res.json({
    framework: 'Ley Orgánica de Protección de Datos Personales del Ecuador (LOPDP)',
    consent_version: LOPDP_CONSENT_VERSION,
    controller: 'Plataforma cívica ayudaecuador.online — aporte abierto de entusideas.com (licencia MITNC-1.0)',
    dpo_contact: process.env.LOPDP_DPO_EMAIL?.trim() || 'info@ayudaecuador.online',
    legal_basis: [
      'Consentimiento libre, específico, informado e inequívoco del titular (Art. 7 y 8 LOPDP)',
      'Interés público y asistencia humanitaria verificada en situaciones de emergencia (Art. 7 num. 5 y 6 LOPDP)',
    ],
    safeguards: [
      'Los datos públicos (mapa, RSS y exportaciones) no incluyen cédulas, correos, teléfonos personales ni direcciones IP',
      encryptionEnabled
        ? 'Los pedidos de ayuda, sus fotos, los registros del panel y estas solicitudes se guardan cifrados (AES-256)'
        : 'Los pedidos de ayuda y estas solicitudes se guardan en un servidor privado. El cifrado en disco todavía no está activado',
      'Las fichas de menores de edad no se publican ni aceptan fotos',
      'El navegador quita la ubicación escondida de las fotos antes de enviarlas',
      'Las fichas de personas y mascotas se borran al vencer su plazo. Los demás datos no se borran solos: pídelo con este formulario',
    ],
    sla_days: RIGHTS_DAYS,
    available_rights: RIGHTS.map((item) => item.id),
  });
});

app.use('/api/public/lopdp/arco-requests', publicRightsRouter(LOPDP_CONSENT_VERSION));
app.use('/api/admin/lopdp/arco-requests', adminRightsRouter());

// ---------------------------------------------------------------------------
// 2. Live Gemini AI: Needs Extractor from Unstructured Field Notes
// ---------------------------------------------------------------------------
app.post('/api/ai/extract-needs', async (req, res) => {
  try {
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
    if (rawText.length < 8 || rawText.length > 3000) {
      res.status(400).json({ error: 'Ingresa entre 8 y 3000 caracteres de reporte operativo para analizar.' });
      return;
    }

    const ai = getGeminiClient();
    const startedAt = Date.now();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Eres un coordinador logístico humanitario en Ecuador. Extrae necesidades operativas de un mensaje breve de campo (WhatsApp, radio o nota) para cargarlas al inventario del centro de acopio. Usa estrictamente las categorías: agua, alimentos, medicina, ropa, voluntarios, logistica, rescate, energia, albergue, saneamiento, salud_mental, conectividad, veterinaria. Usa estrictamente urgencias: critica, alta, media, cubierta. Si algo ya está cubierto o sobra, márcalo como cubierta. Responde solo JSON válido en español neutro.',
      input: `Mensaje de campo del centro de acopio:\n"""\n${hideLongNumbers(rawText)}\n"""`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            operational_summary: { type: 'string' },
            suggested_operational_status: {
              type: 'string',
              enum: ['activo', 'saturado', 'cerrado_temporal'],
            },
            needs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  category: {
                    type: 'string',
                    enum: [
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
                    ],
                  },
                  item_name: { type: 'string' },
                  urgency: {
                    type: 'string',
                    enum: ['critica', 'alta', 'media', 'cubierta'],
                  },
                  quantity_needed: { type: 'string' },
                  stock_notes: { type: 'string' },
                },
                required: ['category', 'item_name', 'urgency', 'quantity_needed', 'stock_notes'],
              },
            },
          },
          required: ['operational_summary', 'suggested_operational_status', 'needs'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      model: 'gemini-helium',
      latency_ms: Date.now() - startedAt,
      result: parsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error inesperado';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'GEMINI_API_KEY no está configurada en Settings > Secrets para ejecutar el analizador IA en vivo.',
      });
      return;
    }
    res.status(502).json({ error: 'Servicio de análisis temporalmente no disponible. Intenta nuevamente.' });
  }
});

// ---------------------------------------------------------------------------
// 3. Live Gemini AI: Entity Verification Copilot for super_admin
// ---------------------------------------------------------------------------
/** Tapa cédulas, RUC y teléfonos escritos dentro de un texto, aunque lleven espacios o guiones. */
const hideLongNumbers = (text: string) =>
  text.replace(/\+?\d(?:[\s-]?\d){8,14}/g, '[número oculto]');

app.post('/api/ai/triage-entity', async (req, res) => {
  try {
    const {
      name = '',
      entity_type = '',
      ruc_or_id = '',
      id_valid,
      province = '',
      canton = '',
      address_line = '',
      latitude = '',
      longitude = '',
      evidence_text = '',
    } = req.body ?? {};

    if (!String(name).trim() || (!String(ruc_or_id).trim() && typeof id_valid !== 'boolean')) {
      res.status(400).json({ error: 'Nombre de la entidad y RUC/Cédula son obligatorios para el triaje IA.' });
      return;
    }

    const ai = getGeminiClient();
    const startedAt = Date.now();
    // Google no recibe la cédula ni el RUC: se comprueban aquí y solo va el resultado
    const idCheck = typeof id_valid === 'boolean' ? { valid: id_valid, type: 'revisado al recibir la solicitud' } : validateEcuadorId(String(ruc_or_id));
    const prompt = [
      `Nombre entidad: ${String(name).slice(0, 180)}`,
      `Tipo: ${String(entity_type).slice(0, 50)}`,
      `RUC/Cédula: no se envía. Revisión hecha aquí: ${idCheck.valid ? 'número válido' : 'número no válido'} (${idCheck.type}).`,
      `Provincia / Cantón declarados: ${String(province).slice(0, 80)} / ${String(canton).slice(0, 80)}`,
      `Dirección: ${String(address_line).slice(0, 255)}`,
      `Coordenadas declaradas: lat=${Number(latitude).toFixed(4)}, lng=${Number(longitude).toFixed(4)}`,
      `Respaldo / notas del solicitante: ${String(evidence_text).slice(0, 1500)}`,
    ].map(hideLongNumbers).join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Eres un auditor de verificación de centros humanitarios en Ecuador (super_admin copilot). El número de RUC o cédula no se te entrega: usa el resultado de la revisión que recibes. Analiza la coherencia aproximada de coordenadas dentro del Ecuador respecto a la provincia indicada, y calidad de la evidencia. Nunca apruebes automáticamente: entrega una recomendación técnica para decisión humana.',
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            risk_level: { type: 'string', enum: ['bajo', 'medio', 'alto'] },
            suggested_action: { type: 'string', enum: ['verify', 'request_info', 'reject'] },
            geo_coherence: { type: 'string' },
            id_format_assessment: { type: 'string' },
            checklist_flags: {
              type: 'array',
              items: { type: 'string' },
            },
            audit_note_draft: { type: 'string' },
          },
          required: [
            'risk_level',
            'suggested_action',
            'geo_coherence',
            'id_format_assessment',
            'checklist_flags',
            'audit_note_draft',
          ],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      model: 'gemini-helium',
      latency_ms: Date.now() - startedAt,
      result: parsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error inesperado';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'GEMINI_API_KEY no está configurada en Settings > Secrets para ejecutar el copiloto de triaje.',
      });
      return;
    }
    res.status(502).json({ error: 'Servicio de análisis temporalmente no disponible. Intenta nuevamente.' });
  }
});

// ---------------------------------------------------------------------------
// 4. Live Gemini AI: Citizen Report & RSS Link Classifier (for Official Media Layers)
// ---------------------------------------------------------------------------
app.post('/api/ai/classify-report', async (req, res) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    const sourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
    const provinceHint = typeof req.body?.province === 'string' ? req.body.province.trim() : '';

    if (title.length < 5 || summary.length < 10) {
      res.status(400).json({ error: 'Ingresa un título y resumen del reporte o enlace RSS.' });
      return;
    }

    const urlCheck = validateSafePublicHttpsUrl(sourceUrl);
    if (!urlCheck.valid) {
      res.status(400).json({ error: urlCheck.reason });
      return;
    }

    const ai = getGeminiClient();
    const startedAt = Date.now();
    const prompt = [
      `Título: ${title.slice(0, 200)}`,
      `Resumen: ${hideLongNumbers(summary.slice(0, 1800))}`,
      `Provincia declarada: ${provinceHint.slice(0, 80) || 'No especificada'}`,
      `Enlace / Feed RSS aportado: ${sourceUrl ? `${sourceUrl.slice(0, 300)} (dominio: ${urlCheck.host})` : 'Ninguno'}`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Eres un editor de triaje de reportes ciudadanos y fuentes RSS para ayudaecuador.online en Ecuador. Clasifica el reporte para enrutarlo a la capa correcta de official_media (nacional, provincial o cantonal) o descartarlo si parece ruido/desinformación. Evalúa si la URL aportada corresponde a un dominio institucional o medio reconocible o requiere verificación manual. Nunca publiques ni confirmes hechos sin verificación humana.',
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            recommended_media_tier: { type: 'string', enum: ['nacional', 'provincial', 'cantonal'] },
            detected_province: { type: 'string' },
            topic_category: {
              type: 'string',
              enum: ['albergue_acopio', 'vialidad_acceso', 'emergencia_inundacion', 'boletin_oficial', 'descartar_ruido'],
            },
            urgency: { type: 'string', enum: ['critica', 'alta', 'media', 'informativa'] },
            rss_source_assessment: { type: 'string' },
            moderation_checklist: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: [
            'recommended_media_tier',
            'detected_province',
            'topic_category',
            'urgency',
            'rss_source_assessment',
            'moderation_checklist',
          ],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      model: 'gemini-helium',
      latency_ms: Date.now() - startedAt,
      url_guard: urlCheck,
      result: parsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error inesperado';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'GEMINI_API_KEY no está configurada en Settings > Secrets para clasificar reportes.',
      });
      return;
    }
    res.status(502).json({ error: 'Servicio de análisis temporalmente no disponible. Intenta nuevamente.' });
  }
});

// ---------------------------------------------------------------------------
// 4B. Rules + .lnd Cache First Citizen Matcher (AI Budget Gate -> gemini-helium)
// ---------------------------------------------------------------------------
app.get('/api/v1/ai/budget', (_req, res) => {
  res.json(getAiBudgetSnapshot());
});

app.post('/api/ai/citizen-match', async (req, res) => {
  const startedAt = Date.now();
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const rawCenters = Array.isArray(req.body?.centers) && req.body.centers.length
      ? req.body.centers
      : PUBLIC_ALL_CENTERS;
    const centers = rawCenters.slice(0, 85);

    if (query.length < 3 || query.length > 500) {
      res.status(400).json({ error: 'Describe qué deseas donar o qué cantón buscas (mínimo 3 caracteres).' });
      return;
    }

    const cacheKey = `match:${query.toLowerCase()}`;
    const cached = getCachedAiResponse<{ answer: string; recommended_slugs: string[]; practical_tip: string }>(cacheKey);
    if (cached) {
      res.json({
        model: 'cache-local-lnd',
        engine_mode: 'cache_hit',
        latency_ms: Date.now() - startedAt,
        result: cached,
        ai_budget: getAiBudgetSnapshot(),
      });
      return;
    }

    // Stage 1: Deterministic rules + public-first hierarchy (0 AI tokens!)
    const rulesMatch = triageCitizenQueryByRules(query, centers);
    const priority = classifyAiPriority(query);
    const hasKey = Boolean(process.env.GEMINI_API_KEY?.trim());

    if (rulesMatch.confident || priority === 'bajo' || !hasKey) {
      recordRulesHandled();
      const resultPayload = {
        answer: rulesMatch.answer,
        recommended_slugs: rulesMatch.recommended_slugs,
        practical_tip: rulesMatch.practical_tip,
      };
      setCachedAiResponse(cacheKey, resultPayload);
      res.json({
        model: 'reglas-locales-lnd (0 tokens IA)',
        engine_mode: 'rules_and_lnd',
        priority,
        latency_ms: Date.now() - startedAt,
        result: resultPayload,
        ai_budget: getAiBudgetSnapshot(),
      });
      return;
    }

    // Stage 2: Budget gate — reserve top 30% strictly for critical cases
    const budget = checkAiBudget(priority);
    if (!budget.allowed) {
      recordRulesHandled();
      res.json({
        model: 'reglas-locales-lnd (respaldo por cuota)',
        engine_mode: 'rules_fallback_budget',
        priority,
        budget_reason: budget.reason,
        latency_ms: Date.now() - startedAt,
        result: {
          answer: rulesMatch.answer,
          recommended_slugs: rulesMatch.recommended_slugs,
          practical_tip: rulesMatch.practical_tip,
        },
        ai_budget: getAiBudgetSnapshot(),
      });
      return;
    }

    // Stage 3: Escalate to Gemini only for ambiguous/critical requests
    const ai = getGeminiClient();
    recordAiCallUsed();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Eres el asistente cívico de ayudaecuador.online. Recomienda ÚNICAMENTE centros presentes en el catálogo JSON adjunto (todos previamente verificados, priorizando Nivel 1 Estado). Indica brevemente por qué coincide cada centro. Nunca inventes centros, direcciones ni teléfonos.',
      input: JSON.stringify({
        consulta_ciudadana: query,
        centros_verificados: centers.slice(0, 25).map((c: Record<string, unknown>) => ({
          slug: c.slug,
          name: c.name,
          sector: c.sector,
          province: c.province,
          canton: c.canton,
          accepted_types: c.accepted_types,
        })),
      }),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string' },
            recommended_slugs: {
              type: 'array',
              items: { type: 'string' },
            },
            practical_tip: { type: 'string' },
          },
          required: ['answer', 'recommended_slugs', 'practical_tip'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    setCachedAiResponse(cacheKey, parsed);
    res.json({
      model: 'gemini-helium',
      engine_mode: 'gemini_critical',
      priority,
      latency_ms: Date.now() - startedAt,
      result: parsed,
      ai_budget: getAiBudgetSnapshot(),
    });
  } catch {
    // Graceful degradation to rules so citizen always gets an answer
    const fallbackQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const rulesFallback = triageCitizenQueryByRules(fallbackQuery, PUBLIC_ALL_CENTERS);
    recordRulesHandled();
    res.json({
      model: 'reglas-locales-lnd (degradación segura)',
      engine_mode: 'rules_fallback_error',
      latency_ms: Date.now() - startedAt,
      result: {
        answer: rulesFallback.answer,
        recommended_slugs: rulesFallback.recommended_slugs,
        practical_tip: rulesFallback.practical_tip,
      },
      ai_budget: getAiBudgetSnapshot(),
    });
  }
});

// ---------------------------------------------------------------------------
// 5. HMAC-SHA256 Webhook Payload Signing Simulator
// ---------------------------------------------------------------------------
app.post('/api/integrations/test-hmac', (req, res) => {
  const eventName = typeof req.body?.eventName === 'string' && req.body.eventName.trim()
    ? req.body.eventName.trim()
    : 'need.critical_created';
  const secretInput = typeof req.body?.secret === 'string' && req.body.secret.trim()
    ? req.body.secret.trim()
    : 'whsec_demo_ayudaecuador';
  const centerSlug = typeof req.body?.centerSlug === 'string' && req.body.centerSlug.trim()
    ? req.body.centerSlug.trim()
    : 'centro-acopio-portoviejo-norte';

  const timestamp = Math.floor(Date.now() / 1000);
  const payloadObj = {
    id: `evt_${crypto.randomBytes(6).toString('hex')}`,
    event: eventName,
    occurred_at: new Date().toISOString(),
    timezone: 'America/Guayaquil',
    data: {
      center_slug: centerSlug,
      verification_status: 'verified',
      operational_status: 'activo',
      item: {
        category: 'agua',
        item_name: 'Agua embotellada 5L',
        urgency: 'critica',
        quantity_needed: '150 bidones',
      },
    },
  };
  const rawBody = JSON.stringify(payloadObj);
  const signedContent = `${timestamp}.${rawBody}`;
  const signature = crypto
    .createHmac('sha256', secretInput)
    .update(signedContent, 'utf8')
    .digest('hex');

  res.json({
    headers: {
      'Content-Type': 'application/json',
      'X-AyudaEC-Event': eventName,
      'X-AyudaEC-Timestamp': String(timestamp),
      'X-AyudaEC-Signature': `t=${timestamp},v1=${signature}`,
    },
    payload: payloadObj,
  });
});

// ---------------------------------------------------------------------------
// 6. LANDDY (.lnd) Block Exporter for Paquidermus MCP Indexer
// ---------------------------------------------------------------------------
app.post('/api/integrations/export-lnd', (req, res) => {
  const centerSlug = typeof req.body?.centerSlug === 'string' && req.body.centerSlug.trim()
    ? req.body.centerSlug.trim().replace(/[^a-z0-9-_]/gi, '-').toLowerCase()
    : 'centro-verificado-portoviejo';
  const province = typeof req.body?.province === 'string' && req.body.province.trim()
    ? req.body.province.trim().slice(0, 80)
    : 'Manabí';
  const operationalStatus = typeof req.body?.operationalStatus === 'string' && req.body.operationalStatus.trim()
    ? req.body.operationalStatus.trim().slice(0, 30)
    : 'activo';
  const items: Array<{ category?: string; item_name?: string; urgency?: string; quantity_needed?: string }> =
    Array.isArray(req.body?.items) && req.body.items.length > 0
      ? req.body.items.slice(0, 20)
      : [
          { category: 'agua', item_name: 'Agua segura 20L', urgency: 'critica', quantity_needed: '80 botellones' },
          { category: 'medicina', item_name: 'Insulina rápida', urgency: 'alta', quantity_needed: '30 dosis' },
        ];

  const lines = [
    `# @ayudaecuador · Feed LANDDY (.lnd) para Paquidermus MCP`,
    `# Estándar: https://github.com/vikingux/lnd-format | Indexador: https://github.com/vikingux/paquidermus-index`,
    `# Regla: Solo centros verification_status=verified · Memory Defense activo (cero PII)`,
    ``,
    `::center ${centerSlug}`,
    `province: ${province}`,
    `verification_status: verified`,
    `operational_status: ${operationalStatus}`,
    `timezone: America/Guayaquil`,
    `updated_at: ${new Date().toISOString()}`,
    ``,
  ];

  items.forEach((item, idx) => {
    const cat = String(item.category || 'logistica').slice(0, 30);
    const name = String(item.item_name || 'Insumo').slice(0, 120);
    const urg = String(item.urgency || 'media').slice(0, 20);
    const qty = String(item.quantity_needed || 'Por confirmar').slice(0, 80);
    const canonical = `${centerSlug}|${cat}|${name}|${urg}|${qty}`;
    const blockHash = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 12);
    lines.push(`@need ${centerSlug}#${idx + 1} · h:${blockHash}`);
    lines.push(`category: ${cat} | urgency: ${urg} | quantity: ${qty}`);
    lines.push(`item: ${name}`);
    lines.push('');
  });

  const lndDocument = lines.join('\n');
  const documentHash = crypto.createHash('sha256').update(lndDocument, 'utf8').digest('hex').slice(0, 16);

  res.json({
    mime_type: 'text/plain; charset=utf-8',
    citation_ref: `@center ${centerSlug} · h:${documentHash}`,
    lnd_document: lndDocument,
  });
});

// ---------------------------------------------------------------------------
// 6B. redir.page Official QR API (POST /api/qr/add) & Printable SVG Poster (Phase 1 ONLY)
//     Auth: Bearer REDIR_API_KEY or 1-year REDIR_OAUTH_ACCESS_TOKEN.
//     Strictly NEVER used for Phase 2 missing persons/pets module.
// ---------------------------------------------------------------------------
const redirStatsCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

function resolveRedirBearerToken(): {
  token: string | null;
  authMode: 'api_key' | 'oauth_access_token' | 'none';
} {
  const directApiKey = process.env.REDIR_API_KEY?.trim() || '';
  if (directApiKey) {
    return { token: directApiKey, authMode: 'api_key' };
  }

  const oauthAccessToken = process.env.REDIR_OAUTH_ACCESS_TOKEN?.trim() || '';
  if (oauthAccessToken) {
    return { token: oauthAccessToken, authMode: 'oauth_access_token' };
  }

  return { token: null, authMode: 'none' };
}

function isRedirApiSuccess(json: Record<string, unknown>): boolean {
  if (!('error' in json)) return true;
  const err = json.error;
  return err === false || err === 0 || err === '0';
}

// ---------------------------------------------------------------------------
// 6B. Internal Redirect Engine (/r/:code) + Optional redir.page Alias (Phase 1 ONLY)
// ---------------------------------------------------------------------------
function escapeHtmlSimple(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

app.get('/r/:code', createRateLimiter('redirect', 120, 60_000), (req, res) => {
  const link = getShortLink(req.params.code);
  if (!link) {
    res.status(404).type('html').send(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Enlace no encontrado — ayudaecuador.online</title></head><body style="font-family:system-ui,sans-serif;background:#f4f1ea;color:#23211c;padding:2rem;max-width:560px;margin:4rem auto;border:1px solid #ddd6c9;border-radius:12px"><h1 style="margin:0 0 .5rem;font-size:1.3rem">Enlace de verificación no encontrado</h1><p style="line-height:1.6">El código <code>${escapeHtmlSimple(req.params.code)}</code> no existe o fue emitido en otro entorno.</p><p><a href="/" style="color:#2f5d4f;font-weight:600">Ir a ayudaecuador.online</a></p></body></html>`
    );
    return;
  }

  recordShortLinkScan(link.code);
  if (link.status === 'revocado') {
    res.status(410).type('html').send(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fuente revocada — ayudaecuador.online</title></head><body style="font-family:system-ui,sans-serif;background:#fdf2f2;color:#7f1d1d;padding:2rem;max-width:560px;margin:4rem auto;border:1px solid #fecaca;border-radius:12px"><h1 style="margin:0 0 .5rem;font-size:1.3rem">Alerta: enlace o fuente revocada</h1><p style="line-height:1.6">No utilices este punto ni compartas esta información. Motivo registrado: <strong>${escapeHtmlSimple(link.revoked_reason || 'Retirada por verificación')}</strong></p><p><a href="/" style="color:#2f5d4f;font-weight:600">Consultar fuentes oficiales activas</a></p></body></html>`
    );
    return;
  }

  const origin = resolvePublicOrigin(req);
  res.redirect(302, `${origin}${link.canonical_path}`);
});

app.get('/api/v1/short-links', (req, res) => {
  const rawKind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
  const kind =
    rawKind === 'center' || rawKind === 'donation_lot' || rawKind === 'source_verification'
      ? rawKind
      : undefined;
  const origin = resolvePublicOrigin(req);
  res.json({
    origin,
    links: listShortLinks(kind).map((l) => ({
      ...l,
      internal_url: `${origin}/r/${l.code}`,
      canonical_url: `${origin}${l.canonical_path}`,
    })),
  });
});

app.get('/api/v1/portable/schema.sql', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(PORTABLE_SQL_SCHEMA);
});

// ---------------------------------------------------------------------------
// 6C. 4-Tier Verifiable Source Repository (Asamblea, MTDH, Manabí Quarantine)
// ---------------------------------------------------------------------------
/** Fuentes que puede ver cualquiera: solo las que el equipo ya verificó. */
const publicSources = () => listSources({ status: 'verificada' });
/** Una fuente en cuarentena o repetida no se abre ni con su código, salvo para el equipo. */
const findSource = (req: Request, code: string) => {
  const rec = getSourceByCodeOrId(code);
  const reviewed = rec?.verification_status === 'verificada' || rec?.verification_status === 'revocada';
  return reviewed || isTeam(req) ? rec : null;
};
/** Verificaciones terminadas. Lo que sigue en revisión es solo del equipo. */
const publicFactChecks = () => listFactChecks().filter((fc) => fc.verdict !== 'en_revision');

app.get('/api/v1/sources', (req, res) => {
  const tierRaw = Number(req.query.tier || 0);
  const tier = [1, 2, 3, 4].includes(tierRaw) ? tierRaw : undefined;
  const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : undefined;
  const province = typeof req.query.province === 'string' && req.query.province.trim() ? req.query.province.trim() : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const origin = resolvePublicOrigin(req);

  const items = listSources({ tier, status, province, search }).filter((s) => s.verification_status === 'verificada' || isTeam(req)).map((s) => ({
    ...s,
    tier_label: TIER_LABELS[s.trust_tier],
    verify_url: `${origin}/r/${s.short_code}`,
    canonical_url: `${origin}/#fuente-${encodeURIComponent(s.code)}`,
  }));

  res.json({
    origin,
    counts: {
      total: listSources().length,
      verified: listSources({ status: 'verificada' }).length,
      quarantined: listSources({ status: 'cuarentena_no_verificada' }).length,
      duplicates: listSources({ status: 'duplicado_posible' }).length,
      revoked: listSources({ status: 'revocada' }).length,
    },
    sources: items,
  });
});

app.get('/api/v1/sources/export.lnd', (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(exportSourcesLnd(origin));
});

app.get('/api/v1/sources/:code', (req, res) => {
  const rec = findSource(req, req.params.code);
  if (!rec) {
    res.status(404).json({ error: 'Fuente no encontrada en el repositorio.' });
    return;
  }
  const origin = resolvePublicOrigin(req);
  res.json({
    source: {
      ...rec,
      tier_label: TIER_LABELS[rec.trust_tier],
      verify_url: `${origin}/r/${rec.short_code}`,
      canonical_url: `${origin}/#fuente-${encodeURIComponent(rec.code)}`,
    },
  });
});

app.get('/api/v1/sources/:code/qr', async (req, res) => {
  const rec = findSource(req, req.params.code);
  if (!rec) {
    res.status(404).json({ error: 'Fuente no encontrada.' });
    return;
  }
  const origin = resolvePublicOrigin(req);
  const internalUrl = `${origin}/r/${rec.short_code}`;
  try {
    const qrSvg = await QRCode.toString(internalUrl, {
      type: 'svg',
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#1c1917', light: '#ffffff' },
    });
    const barcodeSvg = generateCode128BSvg(rec.code);
    res.json({
      code: rec.code,
      title: rec.title,
      trust_tier: rec.trust_tier,
      trust_weight: rec.trust_weight,
      verification_status: rec.verification_status,
      internal_url: internalUrl,
      canonical_url: `${origin}/#fuente-${encodeURIComponent(rec.code)}`,
      evidence_sha256: rec.evidence_sha256,
      qr_svg: qrSvg,
      barcode_svg: barcodeSvg,
    });
  } catch {
    res.status(500).json({ error: 'No se pudo generar el QR verificador.' });
  }
});

app.post('/api/v1/sources', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const issuerName = typeof req.body?.issuer_name === 'string' ? req.body.issuer_name.trim() : '';
  const province = typeof req.body?.province === 'string' ? req.body.province.trim() : 'Ecuador';
  const canton = typeof req.body?.canton === 'string' ? req.body.canton.trim() : 'Por precisar';
  const addressSummary = typeof req.body?.address_summary === 'string' ? req.body.address_summary.trim() : '';
  const itemsSummary = typeof req.body?.items_summary === 'string' ? req.body.items_summary.trim() : '';
  const sourceUrl = typeof req.body?.source_url === 'string' && req.body.source_url.trim() ? req.body.source_url.trim() : null;
  const actorRole = resolveActor(req).role;
  const rawKind = typeof req.body?.origin_kind === 'string' ? req.body.origin_kind : 'post_x';
  const validKinds: SourceOriginKind[] = ['pdf_oficial', 'imagen_oficial', 'collage_no_verificado', 'post_x', 'rss_oficial', 'medio_privado'];
  const originKind: SourceOriginKind = validKinds.includes(rawKind as SourceOriginKind) ? (rawKind as SourceOriginKind) : 'post_x';
  const rawTier = Number(req.body?.requested_tier || 4);
  const requestedTier: TrustTier = [1, 2, 3, 4].includes(rawTier) ? (rawTier as TrustTier) : 4;

  if (title.length < 5 || issuerName.length < 3 || addressSummary.length < 6) {
    res.status(400).json({ error: 'Completa título, emisor y descripción/ubicación mínima.' });
    return;
  }
  if (sourceUrl && !validateSafePublicHttpsUrl(sourceUrl).valid) {
    res.status(400).json({ error: 'La URL de fuente debe ser un enlace HTTPS público válido.' });
    return;
  }

  const created = createSourceRecord({
    title,
    issuer_name: issuerName,
    origin_kind: originKind,
    province,
    canton,
    address_summary: addressSummary,
    items_summary: itemsSummary,
    source_url: sourceUrl,
    requested_tier: requestedTier,
    actor_role: actorRole,
  });

  const origin = resolvePublicOrigin(req);
  res.status(201).json({
    duplicate_detected: created.duplicate_detected,
    source: {
      ...created.record,
      tier_label: TIER_LABELS[created.record.trust_tier],
      verify_url: `${origin}/r/${created.record.short_code}`,
      canonical_url: `${origin}/#fuente-${encodeURIComponent(created.record.code)}`,
    },
  });
});

const SOURCE_REVIEWER_ROLES = new Set(['super_admin', 'coordinator', 'official_media']);

app.patch('/api/v1/sources/:code/review', (req, res) => {
  const actor = requireRole(
    req,
    res,
    SOURCE_REVIEWER_ROLES,
    'Solo Coordinador, Periodista verificado o Super Admin pueden cambiar el estado de una fuente.'
  );
  if (!actor) return;
  const action = typeof req.body?.action === 'string' ? req.body.action : '';
  if (!['approve', 'revoke', 'mark_duplicate', 'restore_quarantine'].includes(action)) {
    res.status(400).json({ error: 'Acción de revisión inválida.' });
    return;
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
  const newTierRaw = Number(req.body?.new_tier || 0);
  const newTier: TrustTier | undefined = [1, 2, 3].includes(newTierRaw) ? (newTierRaw as TrustTier) : undefined;
  const dupOf = typeof req.body?.duplicate_of_code === 'string' ? req.body.duplicate_of_code : null;

  const result = reviewSourceRecord({
    codeOrId: req.params.code,
    action: action as 'approve' | 'revoke' | 'mark_duplicate' | 'restore_quarantine',
    actor_role: actor.role,
    reason,
    new_tier: newTier,
    duplicate_of_code: dupOf,
  });

  if (result.error || !result.record) {
    res.status(result.statusCode || 400).json({ error: result.error || 'Error actualizando fuente.' });
    return;
  }

  const origin = resolvePublicOrigin(req);
  res.json({
    source: {
      ...result.record,
      tier_label: TIER_LABELS[result.record.trust_tier],
      verify_url: `${origin}/r/${result.record.short_code}`,
      canonical_url: `${origin}/#fuente-${encodeURIComponent(result.record.code)}`,
    },
  });
});

app.get('/api/integrations/redir/center-qr/:slug', async (req, res) => {
  const rawSlug = String(req.params.slug || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
  if (!rawSlug) {
    res.status(400).json({ error: 'Slug de centro inválido.' });
    return;
  }

  const center = PUBLIC_ALL_CENTERS.find((c) => c.slug === rawSlug);
  const centerName = center?.name || rawSlug;
  const origin = resolvePublicOrigin(req);
  const canonicalPath = `/#centro-${encodeURIComponent(rawSlug)}`;
  const targetUrl = `${origin}${canonicalPath}`;

  // Internal short link ALWAYS works — zero dead external URLs
  const shortLink = getOrCreateShortLink({
    kind: 'center',
    target_key: rawSlug,
    label: centerName,
    canonical_path: canonicalPath,
    actor_role: 'public',
    preferred_code: `ctr-${rawSlug}`,
  });

  const internalShortUrl = `${origin}/r/${shortLink.code}`;
  let externalShortUrl: string | null = shortLink.external_redir_url;
  let redirLinkId: string | null = shortLink.external_redir_id;
  let source: 'internal_plus_redir' | 'internal_engine' = externalShortUrl
    ? 'internal_plus_redir'
    : 'internal_engine';

  const redirApiUrl = process.env.REDIR_API_URL?.trim().replace(/\/+$/, '') || 'https://redir.page/api';
  const logoUrl = process.env.REDIR_QR_LOGO_URL?.trim() || '';
  const auth = resolveRedirBearerToken();

  // Optional external alias ONLY when API key is configured and responds OK
  if (!externalShortUrl && redirApiUrl && auth.token) {
    const safeCheck = await validateSafeExternalUrlWithDns(redirApiUrl);
    if (safeCheck.valid) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const bodyPayload: Record<string, string> = {
          type: 'link',
          data: internalShortUrl,
          background: 'rgb(255,255,255)',
          foreground: 'rgb(28,25,23)',
          name: `Centro Verificado: ${centerName}`.slice(0, 96),
        };
        if (logoUrl && validateSafePublicHttpsUrl(logoUrl).valid) {
          bodyPayload.logo = logoUrl;
        }
        const upstream = await fetch(`${redirApiUrl}/qr/add`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${auth.token}`,
          },
          body: JSON.stringify(bodyPayload),
          redirect: 'manual',
          signal: controller.signal,
        });
        if (upstream.ok) {
          const json = (await upstream.json()) as Record<string, unknown>;
          if (isRedirApiSuccess(json)) {
            const candidateUrl = typeof json.link === 'string' ? json.link.trim() : '';
            if (candidateUrl && validateSafePublicHttpsUrl(candidateUrl).valid) {
              externalShortUrl = candidateUrl;
              if (json.id !== undefined && json.id !== null) redirLinkId = String(json.id);
              attachExternalRedirAlias(shortLink.code, candidateUrl, redirLinkId);
              source = 'internal_plus_redir';
            }
          }
        }
      } catch {
        // Internal /r/:code remains 100% live and functional
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  try {
    const qrSvg = await QRCode.toString(internalShortUrl, {
      type: 'svg',
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#1c1917', light: '#ffffff' },
    });
    const barcodeSvg = generateCode128BSvg(shortLink.code);

    res.json({
      center_slug: rawSlug,
      center_name: centerName,
      province: center?.province || null,
      canton: center?.canton || null,
      address_line: center?.address_line || null,
      operating_hours: center?.operating_hours || null,
      target_url: targetUrl,
      short_url: internalShortUrl,
      external_redir_url: externalShortUrl,
      redir_link_id: redirLinkId,
      short_code: shortLink.code,
      scan_count: shortLink.scan_count,
      utm_whatsapp_example: `${internalShortUrl}?utm_source=whatsapp&utm_campaign=ayuda_ecuador`,
      source,
      auth_mode: auth.authMode,
      phase2_excluded: true,
      cached: false,
      qr_svg: qrSvg,
      barcode_svg: barcodeSvg,
    });
  } catch {
    res.status(500).json({ error: 'No se pudo generar el código QR SVG para este centro.' });
  }
});

// ---------------------------------------------------------------------------
// 6B. Paquidermus Index v0.5.1 Integration (Phase 1 ONLY — verified .lnd feed)
//     Strictly excluded from Phase 2 reunification data and PII
// ---------------------------------------------------------------------------
function resolvePaquidermusConfig(): {
  baseUrl: string;
  mcpUrl: string;
  namespace: string;
  adminToken: string;
  readToken: string;
} {
  const rawNs = (process.env.PAQUIDERMUS_NAMESPACE || 'ayudaecuador').trim().toLowerCase();
  const namespace = /^[a-z0-9][a-z0-9_-]{0,62}$/.test(rawNs) ? rawNs : 'ayudaecuador';
  const configuredMcp = (process.env.PAQUIDERMUS_MCP_URL || '').trim().replace(/\/+$/, '');
  let baseUrl = (process.env.PAQUIDERMUS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl && configuredMcp) {
    baseUrl = configuredMcp.replace(/\/mcp\/[^/]+$/, '');
  }
  const mcpUrl = configuredMcp || (baseUrl ? `${baseUrl}/mcp/${namespace}` : '');
  const adminToken = (process.env.PAQUIDERMUS_MCP_TOKEN || '').trim();
  const readToken = (process.env.PAQUIDERMUS_READ_TOKEN || '').trim() || adminToken;
  return { baseUrl, mcpUrl, namespace, adminToken, readToken };
}

function decodeMcpResponsePayload(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      const jsonPart = line.slice(5).trim();
      if (jsonPart.startsWith('{')) {
        try {
          return JSON.parse(jsonPart) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

app.get('/api/integrations/paquidermus/status', async (_req, res) => {
  const cfg = resolvePaquidermusConfig();
  if (!cfg.baseUrl || !cfg.readToken) {
    res.json({
      connected: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      reason: 'PAQUIDERMUS_BASE_URL o token de lectura no configurados.',
    });
    return;
  }

  const statusUrl = `${cfg.baseUrl}/status`;
  const safe = await validateSafeExternalUrlWithDns(statusUrl);
  if (!safe.valid) {
    res.status(400).json({ connected: false, phase2_excluded: true, reason: safe.reason });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const [healthRes, statusRes] = await Promise.all([
      fetch(`${cfg.baseUrl}/healthz`, { redirect: 'manual', signal: controller.signal }),
      fetch(statusUrl, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${cfg.readToken}`,
        },
        redirect: 'manual',
        signal: controller.signal,
      }),
    ]);

    const health = healthRes.ok ? await healthRes.json() : null;
    const status = statusRes.ok ? await statusRes.json() : null;

    res.json({
      connected: statusRes.ok,
      http_status: statusRes.status,
      namespace: cfg.namespace,
      base_url: cfg.baseUrl,
      phase2_excluded: true,
      health,
      status,
    });
  } catch {
    res.json({
      connected: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      reason: 'No se pudo consultar Paquidermus Index en este momento.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.post('/api/integrations/paquidermus/sync', async (_req, res) => {
  const cfg = resolvePaquidermusConfig();
  if (!cfg.baseUrl || !cfg.adminToken) {
    res.status(503).json({
      connected: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      error: 'PAQUIDERMUS_BASE_URL y PAQUIDERMUS_MCP_TOKEN (write/admin) son requeridos.',
    });
    return;
  }

  const documents = buildPaquidermusSyncDocuments({
    centers: PUBLIC_ALL_CENTERS,
    emergencies: getActiveValidatedEmergencies(),
    elNinoRecords: PUBLIC_EL_NINO_RECORDS,
    factChecks: publicFactChecks(),
    volunteerStats: getVolunteerSummaryStats(),
    cutoff: EL_NINO_2026_CUTOFF,
  });

  const ingestBase = `${cfg.baseUrl}/ingest/${cfg.namespace}`;
  const safe = await validateSafeExternalUrlWithDns(`${ingestBase}/centers.lnd`);
  if (!safe.valid) {
    res.status(400).json({ connected: false, phase2_excluded: true, error: safe.reason });
    return;
  }

  const uploadDocument = async (doc: (typeof documents)[number]) => {
    const ingestUrl = `${ingestBase}/${doc.filename}`;
    const fileSafe = await validateSafeExternalUrlWithDns(ingestUrl);
    if (!fileSafe.valid) {
      return { ok: false as const, status: 400, error: fileSafe.reason, data: null };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(ingestUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Accept: 'application/json',
          Authorization: `Bearer ${cfg.adminToken}`,
        },
        body: doc.body,
        redirect: 'manual',
        signal: controller.signal,
      });
      const data = upstream.headers.get('content-type')?.includes('application/json')
        ? await upstream.json()
        : null;
      return { ok: upstream.ok, status: upstream.status, error: null, data };
    } catch {
      return { ok: false as const, status: 502, error: `No se pudo subir ${doc.filename}.`, data: null };
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    const uploads = [];
    // El paquete relevante ya incluye centros; se sube primero para que un fallo
    // posterior no deje el índice sin el bloque de búsqueda principal.
    const ordered = [...documents].sort((a, b) =>
      a.filename === 'offline-pack.lnd' ? -1 : b.filename === 'offline-pack.lnd' ? 1 : 0
    );

    for (const doc of ordered) {
      let result = await uploadDocument(doc);
      if (!result.ok) result = await uploadDocument(doc);
      uploads.push({
        filename: doc.filename,
        ok: result.ok,
        http_status: result.status,
        bytes_sent: doc.bytes,
        sha256_sent: doc.sha256,
        response: result.data,
      });
      if (!result.ok) {
        const uploaded = uploads.filter((item) => item.ok).map((item) => item.filename);
        res.status(result.status === 400 ? 400 : 502).json({
          connected: false,
          partial: uploaded.length > 0,
          http_status: result.status,
          namespace: cfg.namespace,
          phase2_excluded: true,
          documents: uploads.map(({ response: _response, ...rest }) => rest),
          indexed_files: uploaded,
          error: result.error || `Paquidermus rechazó ${doc.filename}. Reintenta la sincronización para completar el índice.`,
        });
        return;
      }
    }

    const bytesSent = documents.reduce((sum, doc) => sum + doc.bytes, 0);
    res.json({
      connected: true,
      partial: false,
      http_status: 200,
      namespace: cfg.namespace,
      phase2_excluded: true,
      bytes_sent: bytesSent,
      sha256_sent: documents[0]?.sha256,
      documents: uploads.map(({ response: _response, ...rest }) => rest),
      indexed_files: documents.map((doc) => doc.filename),
    });
  } catch {
    res.status(502).json({
      connected: false,
      partial: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      error: 'Error al sincronizar el feed .lnd con Paquidermus Index.',
    });
  }
});

app.post('/api/integrations/paquidermus/search', async (req, res) => {
  const cfg = resolvePaquidermusConfig();
  const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 240) : '';
  const mode = req.body?.mode === 'context' || req.body?.mode === 'recall' ? req.body.mode : 'search';
  const rawLimit = Number(req.body?.limit);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.floor(rawLimit))) : 8;

  if (query.length < 2) {
    res.status(400).json({ error: 'Ingresa al menos 2 caracteres para buscar en el índice.' });
    return;
  }

  if (!cfg.mcpUrl || !cfg.readToken) {
    res.status(503).json({
      connected: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      error: 'PAQUIDERMUS_MCP_URL y token de lectura no configurados.',
    });
    return;
  }

  const safe = await validateSafeExternalUrlWithDns(cfg.mcpUrl);
  if (!safe.valid) {
    res.status(400).json({ connected: false, phase2_excluded: true, error: safe.reason });
    return;
  }

  const toolArgs =
    mode === 'context'
      ? { question: query, max_tokens: 800, summaries: true }
      : mode === 'recall'
        ? { query, max: limit, max_tokens: 800 }
        : { text: query, max: limit };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const upstream = await fetch(cfg.mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${cfg.readToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: mode,
          arguments: toolArgs,
        },
      }),
      redirect: 'manual',
      signal: controller.signal,
    });

    const rawText = await upstream.text();
    const envelope = decodeMcpResponsePayload(rawText);
    const resultObj = (envelope?.result && typeof envelope.result === 'object'
      ? envelope.result
      : null) as { content?: Array<{ type?: string; text?: string }>; isError?: boolean } | null;

    const firstText = resultObj?.content?.[0]?.text;
    let parsedContent: unknown = firstText ?? resultObj ?? null;
    if (typeof firstText === 'string' && (firstText.trim().startsWith('{') || firstText.trim().startsWith('['))) {
      try {
        parsedContent = JSON.parse(firstText);
      } catch {
        parsedContent = firstText;
      }
    }

    res.status(upstream.ok ? 200 : 502).json({
      connected: upstream.ok && !resultObj?.isError,
      http_status: upstream.status,
      namespace: cfg.namespace,
      mode,
      query,
      phase2_excluded: true,
      result: parsedContent,
    });
  } catch {
    res.status(502).json({
      connected: false,
      namespace: cfg.namespace,
      phase2_excluded: true,
      error: 'No se pudo consultar el endpoint MCP de Paquidermus Index.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

// ---------------------------------------------------------------------------
// 6C. Phase 1 Donations Portal, Automatic Prioritizer, Tracking QR & RSS/LND Feeds
//     Strictly isolated from Phase 2 missing persons/pets data
// ---------------------------------------------------------------------------
const VALID_EMERGENCY_IDS = new Set<EmergencyTypeId>([
  'inundaciones',
  'deslizamientos',
  'actividad_volcanica',
  'sismo',
  'incendios_forestales',
  'energia_contingencia',
  'sanitaria',
  'otra',
]);

app.post('/api/v1/donations/match', async (req, res) => {
  const category = req.body?.category ? normalizeCategory(req.body.category) : '';
  if (category && category !== String(req.body.category).trim().toLowerCase()) {
    res.status(422).json({ error: 'Categoría de donación no reconocida.' });
    return;
  }
  const province = typeof req.body?.province === 'string' ? req.body.province.trim().slice(0, 80) : '';
  const rawEm = typeof req.body?.emergency_type === 'string' ? req.body.emergency_type.trim() : '';
  const emergencyType = VALID_EMERGENCY_IDS.has(rawEm as EmergencyTypeId)
    ? (rawEm as EmergencyTypeId)
    : '';
  const rawLimit = Number(req.body?.limit);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.floor(rawLimit))) : 8;

  const balances = await readDonationBalances(PUBLIC_ALL_CENTERS, category);
  if (!balances) {
    res.status(503).json({ error: 'No se pudo consultar el saldo de bodega. Vuelve a intentarlo.' });
    return;
  }
  const matches = computePriorityMatches({
    balances,
    category: category as NeedCategory | '',
    province,
    emergency_type: emergencyType,
    limit,
  });

  res.json({
    count: matches.length,
    criteria: { category: category || 'todas', province: province || 'todas', emergency_type: emergencyType || 'todas' },
    prioritizer_factors: [
      'Coincidencia exacta con necesidad activa o tipo de donación aceptado',
      'Nivel de urgencia reportado por la entidad (crítica / alta / media)',
      'Alertas de la provincia y del tipo de emergencia para pedidos vigentes',
      'Capacidad vigente y provincia de destino seleccionada',
    ],
    matches,
  });
});

app.get('/api/v1/donations', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  // Una sola vez por petición: comprobar la sesión en cada aporte dejaba frenar el servidor
  const actor = resolveActor(req);
  const lots = listPublicDonationLots({ status, category, q, team: (slug) => worksAtCenter(actor, slug) });
  res.json({
    count: lots.length,
    pii_redacted: true,
    donations: lots,
  });
});

app.post('/api/v1/donations', async (req, res) => {
  const body = req.body ?? {};
  const actorType = normalizeActorType(body.actor_type);
  const donorPublic = body.donor_public === true;
  const donorName = typeof body.donor_name === 'string' ? body.donor_name.trim() : '';
  const donorContact = typeof body.donor_contact === 'string' ? body.donor_contact.trim() : '';
  const intent = normalizeIntent(body.intent);
  const category = normalizeCategory(body.category);
  const itemDescription = typeof body.item_description === 'string' ? body.item_description.trim() : '';
  const quantity = typeof body.quantity === 'string' ? body.quantity.trim() : '';
  const originProvince = typeof body.origin_province === 'string' ? body.origin_province.trim() : 'Pichincha';
  const targetCenterSlug = typeof body.target_center_slug === 'string' ? body.target_center_slug.trim() : '';

  if ((donorPublic || donorName) && (donorName.length < 3 || donorName.length > 120)) {
    res.status(422).json({ error: 'Escribe el nombre que quieres mostrar (3 a 120 caracteres), o dona sin nombre.' });
    return;
  }
  if (donorContact.length < 6 || donorContact.length > 140) {
    res.status(422).json({ error: 'Ingresa un correo o teléfono de contacto (se almacena cifrado y no se publica).' });
    return;
  }
  if (itemDescription.length < 4 || itemDescription.length > 240) {
    res.status(422).json({ error: 'Describe brevemente el aporte o equipo que entregarás.' });
    return;
  }
  if (quantity.length < 1 || quantity.length > 80) {
    res.status(422).json({ error: 'Indica la cantidad o alcance aproximado del aporte.' });
    return;
  }
  if (!targetCenterSlug) {
    res.status(422).json({ error: 'Selecciona la entidad verificada destino.' });
    return;
  }

  const balances = await readDonationBalances(PUBLIC_ALL_CENTERS, category);
  if (!balances) {
    res.status(503).json({ error: 'No se pudo consultar el saldo de bodega. Vuelve a intentarlo.' });
    return;
  }
  const balance = balances.get(targetCenterSlug);
  if (balance?.unassigned === 0 ||
      (body.balance_confirmed_at !== undefined && body.balance_confirmed_at !== balance?.confirmed_at)) {
    res.status(409).json({ error: 'El saldo de bodega cambió o venció. Revisa el destino antes de continuar.' });
    return;
  }
  const created = createDonationLot({
    balances,
    actor_type: actorType,
    donor_name: donorName,
    donor_public: donorPublic,
    donor_contact: donorContact,
    consent: readConsent(body),
    intent,
    category,
    item_description: itemDescription,
    quantity,
    origin_province: originProvince.slice(0, 80),
    target_center_slug: targetCenterSlug,
  });

  if ('error' in created) {
    res.status(422).json({ error: created.error });
    return;
  }

  res.status(201).json({
    donation: created,
    message: `Compromiso ${created.folio} registrado. Llévalo al centro que elegiste.`,
  });
});

/** Un gestor solo recibe y mueve lo que va a sus centros. */
function isOtherCenterLot(req: express.Request<{ folio: string }>, res: express.Response): boolean {
  const lot = getPublicDonationLot(req.params.folio);
  if (!lot || worksAtCenter(resolveActor(req), lot.target_center_slug)) return false;
  res.status(403).json({ error: `Este aporte va a ${lot.target_center_name}. ${OTHER_CENTER}` });
  return true;
}

app.patch('/api/v1/donations/:folio/status', (req, res) => {
  const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : undefined;
  const validStatuses = new Set<DonationTrackingStatus>([
    'comprometido',
    'almacenado',
    'en_transito',
    'recibido_en_destino',
    'entregado',
    'verificado',
  ]);
  if (!validStatuses.has(nextStatus as DonationTrackingStatus)) {
    res.status(422).json({ error: 'Estado de seguimiento no válido.' });
    return;
  }
  if (isOtherCenterLot(req, res)) return;

  const result = transitionDonationStatus(
    req.params.folio,
    nextStatus as DonationTrackingStatus,
    note
  );
  if (result.error) {
    res.status(result.statusCode || 400).json({ error: result.error });
    return;
  }
  appendAuditLog({
    actor_role: resolveActor(req).role,
    actor_label: actorLabel(resolveActor(req)),
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: `donation.status_${nextStatus}`,
    target_type: 'donation',
    target_id: result.lot?.folio ?? req.params.folio.toUpperCase(),
    note: note || `Estado actualizado a ${nextStatus}.`,
  });
  res.json({ donation: result.lot });
});

app.post('/api/v1/donations/:folio/confirm-qr', (req, res) => {
  if (isOtherCenterLot(req, res)) return;
  const body = req.body ?? {};
  const receiverName = typeof body.receiver_name === 'string' ? body.receiver_name.trim() : '';
  if (receiverName.length < 2) {
    res.status(422).json({ error: 'Indica el nombre de quien recibe el lote.' });
    return;
  }
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);
  const sourceMode = body.source_mode === 'offline_sync' ? 'offline_sync' : 'online';

  const result = confirmDonationByQr({
    folio: req.params.folio,
    receiver_name: receiverName,
    receiver_note: typeof body.receiver_note === 'string' ? body.receiver_note : undefined,
    signature_data_url: typeof body.signature_data_url === 'string' ? body.signature_data_url : null,
    evidence_photo_sha256: typeof body.evidence_photo_sha256 === 'string' ? body.evidence_photo_sha256 : null,
    source_mode: sourceMode,
    idempotency_key: idempotencyKey,
  });

  if (result.error) {
    res.status(result.statusCode || 400).json({ error: result.error });
    return;
  }

  if (!result.deduplicated && result.lot) {
    appendAuditLog({
      actor_role: sourceMode === 'offline_sync' ? 'qr_offline_sync' : 'qr_scanner',
      actor_label: receiverName.slice(0, 60),
      ip: req.ip,
      user_agent: req.headers['user-agent'],
      action: 'donation.qr_confirmed',
      target_type: 'donation',
      target_id: result.lot.folio,
      note: `Recepción registrada por QR${result.lot.qr_confirmation?.has_signature ? ' con firma' : ''}.`,
    });
  }

  res.json({
    donation: result.lot,
    deduplicated: Boolean(result.deduplicated),
    message: result.deduplicated
      ? `Confirmación QR ya registrada (${result.lot?.folio}).`
      : `Recepción de ${result.lot?.folio} registrada por QR.`,
  });
});

app.get('/api/v1/donations/:folio/qr', async (req, res) => {
  const lot = getPublicDonationLot(req.params.folio);
  if (!lot) {
    res.status(404).json({ error: 'Folio de donación no encontrado.' });
    return;
  }

  const origin = resolvePublicOrigin(req);
  const canonicalPath = `/#lote-${encodeURIComponent(lot.folio)}`;
  const targetUrl = `${origin}${canonicalPath}`;

  const shortLink = getOrCreateShortLink({
    kind: 'donation_lot',
    target_key: lot.folio,
    label: `Lote ${lot.folio} -> ${lot.target_center_name}`,
    canonical_path: canonicalPath,
    actor_role: 'public',
    preferred_code: `lot-${lot.folio}`,
  });

  const internalShortUrl = `${origin}/r/${shortLink.code}`;
  let externalShortUrl: string | null = shortLink.external_redir_url;
  let source: 'internal_plus_redir' | 'internal_engine' = externalShortUrl
    ? 'internal_plus_redir'
    : 'internal_engine';

  const redirApiUrl = process.env.REDIR_API_URL?.trim().replace(/\/+$/, '') || 'https://redir.page/api';
  const auth = resolveRedirBearerToken();

  if (!externalShortUrl && redirApiUrl && auth.token) {
    const safeCheck = await validateSafeExternalUrlWithDns(redirApiUrl);
    if (safeCheck.valid) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const upstream = await fetch(`${redirApiUrl}/qr/add`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${auth.token}`,
          },
          body: JSON.stringify({
            type: 'link',
            data: internalShortUrl,
            background: 'rgb(255,255,255)',
            foreground: 'rgb(28,25,23)',
            name: `Lote ${lot.folio} -> ${lot.target_center_name}`.slice(0, 96),
          }),
          redirect: 'manual',
          signal: controller.signal,
        });
        if (upstream.ok) {
          const json = (await upstream.json()) as Record<string, unknown>;
          if (isRedirApiSuccess(json)) {
            const candidate = typeof json.link === 'string' ? json.link.trim() : '';
            if (candidate && validateSafePublicHttpsUrl(candidate).valid) {
              externalShortUrl = candidate;
              attachExternalRedirAlias(shortLink.code, candidate, json.id ? String(json.id) : null);
              buildDonationQrShortUrl(lot.folio, internalShortUrl);
              source = 'internal_plus_redir';
            }
          }
        }
      } catch {
        // Internal /r/:code remains 100% live and printable
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  try {
    const qrSvg = await QRCode.toString(internalShortUrl, {
      type: 'svg',
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#1c1917', light: '#ffffff' },
    });
    const barcodeSvg = generateCode128BSvg(lot.folio);

    res.json({
      folio: lot.folio,
      target_url: targetUrl,
      short_url: internalShortUrl,
      external_redir_url: externalShortUrl,
      short_code: shortLink.code,
      source,
      phase2_excluded: true,
      donation: lot,
      qr_svg: qrSvg,
      barcode_svg: barcodeSvg,
    });
  } catch {
    res.status(500).json({ error: 'No se pudo generar el código QR SVG para este lote.' });
  }
});

function stripXmlText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItemsSafely(xml: string, maxItems = 4): Array<{ title: string; summary: string; link: string; pubDate: string }> {
  const items: Array<{ title: string; summary: string; link: string; pubDate: string }> = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, maxItems)) {
    const title = stripXmlText((block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const desc = stripXmlText((block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '');
    const link = stripXmlText((block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = stripXmlText((block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    if (!title) continue;
    const safeLink = validateSafePublicHttpsUrl(link).valid ? link : '';
    items.push({
      title: title.slice(0, 180),
      summary: desc.slice(0, 320),
      link: safeLink,
      pubDate: pubDate.slice(0, 80),
    });
  }
  return items;
}

loadRssSources((url) => validateSafePublicHttpsUrl(url).valid);

let rssFeedCache: { fetchedAt: number; liveEntries: IntelligenceFeedEntry[]; sourceChecks: Array<{ id: string; name: string; url: string; source_group: 'publico' | 'privado' | 'verificacion'; status: 'live_rss' | 'unavailable'; items_count: number; builtin: boolean }> } | null = null;
const RSS_CACHE_TTL_MS = 120_000;

function escapeXml(raw: string): string {
  return raw
    // XML no admite caracteres de control: uno solo rompe todo el canal
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRfc822(value?: string | null): string {
  if (!value) return new Date().toUTCString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
}

interface OutboundRssItem {
  guid: string;
  title: string;
  description: string;
  link: string;
  pubDate: string;
  category: string;
}

function buildRssXml(meta: {
  title: string;
  link: string;
  description: string;
  selfUrl: string;
  items: OutboundRssItem[];
}): string {
  const itemsXml = meta.items
    .map(
      (item) => `    <item>
      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <description>${escapeXml(item.description)}</description>
      <category>${escapeXml(item.category)}</category>
      <pubDate>${escapeXml(toRfc822(item.pubDate))}</pubDate>
    </item>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(meta.title)}</title>
    <link>${escapeXml(meta.link)}</link>
    <description>${escapeXml(meta.description)}</description>
    <language>es-ec</language>
    <lastBuildDate>${escapeXml(new Date().toUTCString())}</lastBuildDate>
    <atom:link href="${escapeXml(meta.selfUrl)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>`;
}

// ---------------------------------------------------------------------------
// 6D. Managed Emergencies Registry (source-backed, human-validated) &
//     Journalist Anti-Disinformation Fact-Check Desk (URL, image, document)
// ---------------------------------------------------------------------------
const EDITORIAL_ROLES = new Set(['super_admin', 'official_media']);
const ALLOWED_DOC_MIMES = new Set(['application/pdf', 'text/plain']);
const ALLOWED_IMG_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB binary cap

function parseVerifiedAttachment(rawDataUrl: unknown): {
  valid: boolean;
  error?: string;
  mime?: string;
  base64?: string;
  sizeBytes?: number;
  isImage?: boolean;
} {
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.trim()) {
    return { valid: true };
  }
  const match = rawDataUrl.trim().match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { valid: false, error: 'Archivo adjunto inválido. Usa imagen (JPG/PNG/WebP) o documento (PDF/TXT).' };
  }
  const mime = match[1].toLowerCase();
  const base64 = match[2];
  const isImage = ALLOWED_IMG_MIMES.has(mime);
  const isDoc = ALLOWED_DOC_MIMES.has(mime);
  if (!isImage && !isDoc) {
    return { valid: false, error: 'Formato no permitido. Solo se aceptan JPG, PNG, WebP, PDF o TXT.' };
  }
  const sizeBytes = Math.floor((base64.length * 3) / 4);
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    return { valid: false, error: 'El archivo supera el límite permitido de 3 MB.' };
  }
  return { valid: true, mime, base64, sizeBytes, isImage };
}

app.get('/api/v1/emergencies', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const onlyActive = req.query.only_active === 'true';

  const items = listEmergencies({
    status,
    category,
    province,
    includeUnvalidated: !onlyActive && isTeam(req),
  });

  res.json({
    count: items.length,
    active_count: getActiveValidatedEmergencies().length,
    emergencies: items,
  });
});

app.post('/api/v1/emergencies', async (req, res) => {
  const body = req.body ?? {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const category = body.category;
  const alertLevel = body.alert_level;
  const provinces = Array.isArray(body.provinces)
    ? body.provinces.map((p: unknown) => String(p).trim()).filter(Boolean).slice(0, 24)
    : [];
  const cantons = typeof body.cantons === 'string' ? body.cantons.trim().slice(0, 200) : '';
  const issuingOrg = typeof body.issuing_org === 'string' ? body.issuing_org.trim() : '';
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  const eventDate = typeof body.event_date === 'string' && body.event_date.trim()
    ? body.event_date.trim().slice(0, 32)
    : new Date().toISOString().slice(0, 10);
  const sourceLabel = typeof body.source_label === 'string' && body.source_label.trim()
    ? body.source_label.trim().slice(0, 120)
    : issuingOrg || 'Fuente primaria';
  const sourceUrl = typeof body.source_url === 'string' ? body.source_url.trim() : '';
  const recommendedCategories = Array.isArray(body.recommended_categories)
    ? (body.recommended_categories as NeedCategory[]).slice(0, 13)
    : [];
  const actorRole = resolveActor(req).role;
  const validateNow = body.validate_now === true;

  if (title.length < 5 || title.length > 160) {
    res.status(422).json({ error: 'Ingresa un título claro de la emergencia (5 a 160 caracteres).' });
    return;
  }
  if (!isValidEmergencyType(category)) {
    res.status(422).json({ error: 'Selecciona un tipo de evento válido.' });
    return;
  }
  if (!isValidAlertLevel(alertLevel)) {
    res.status(422).json({ error: 'Selecciona un nivel de alerta válido.' });
    return;
  }
  if (provinces.length === 0) {
    res.status(422).json({ error: 'Indica al menos una provincia afectada.' });
    return;
  }
  if (issuingOrg.length < 3 || issuingOrg.length > 120) {
    res.status(422).json({ error: 'Indica la entidad o medio que emite la alerta o fuente.' });
    return;
  }
  if (summary.length < 15 || summary.length > 1200) {
    res.status(422).json({ error: 'Describe la situación actual verificable (mínimo 15 caracteres).' });
    return;
  }
  if (!sourceUrl) {
    res.status(422).json({ error: 'Toda emergencia debe incluir al menos un enlace HTTPS de fuente verificable.' });
    return;
  }
  const urlCheck = await validateSafeExternalUrlWithDns(sourceUrl);
  if (!urlCheck.valid) {
    res.status(422).json({ error: `Enlace de fuente rechazado: ${urlCheck.reason}` });
    return;
  }

  const canValidate = EDITORIAL_ROLES.has(actorRole);
  const sources: EmergencySourceRef[] = [
    { label: sourceLabel, url: sourceUrl, added_at: new Date().toISOString() },
  ];

  const created = createEmergency({
    title,
    category,
    alert_level: alertLevel,
    provinces,
    cantons,
    issuing_org: issuingOrg,
    summary,
    event_date: eventDate,
    sources,
    recommended_categories: recommendedCategories,
    submitted_by_role: actorRole,
    auto_validate_by_editor: canValidate && validateNow,
  });

  res.status(201).json({
    emergency: created,
    message: created.status === 'activa_verificada'
      ? `Emergencia ${created.code} registrada y validada con fuente.`
      : `Emergencia ${created.code} recibida en espera de validación editorial.`,
  });
});

app.patch('/api/v1/emergencies/:id/status', async (req, res) => {
  const actor = requireRole(
    req,
    res,
    EDITORIAL_ROLES,
    'Solo periodistas verificados (official_media) o super_admin pueden validar o cerrar emergencias.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  const extraUrl = typeof req.body?.source_url === 'string' ? req.body.source_url.trim() : '';
  const extraLabel = typeof req.body?.source_label === 'string' ? req.body.source_label.trim() : '';

  if (!isValidEmergencyStatus(nextStatus)) {
    res.status(422).json({ error: 'Estado de emergencia inválido.' });
    return;
  }

  let extraSource: EmergencySourceRef | null = null;
  if (extraUrl) {
    const check = await validateSafeExternalUrlWithDns(extraUrl);
    if (!check.valid) {
      res.status(422).json({ error: `Fuente adicional inválida: ${check.reason}` });
      return;
    }
    extraSource = {
      label: extraLabel || 'Fuente de contraste',
      url: extraUrl,
      added_at: new Date().toISOString(),
    };
  }

  const existing = getEmergencyById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Emergencia no encontrada.' });
    return;
  }

  const updated = updateEmergencyStatus(req.params.id, nextStatus, actorRole, note, extraSource);
  res.json({ emergency: updated });
});

app.get('/api/v1/factcheck', (req, res) => {
  const verdict = typeof req.query.verdict === 'string' ? req.query.verdict : undefined;
  const mediaKind = typeof req.query.media_kind === 'string' ? req.query.media_kind : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const items = listFactChecks({ verdict, media_kind: mediaKind, q }).filter((f) => f.verdict !== 'en_revision' || isTeam(req));
  res.json({
    count: items.length,
    items,
  });
});

app.post('/api/v1/factcheck/analyze', async (req, res) => {
  try {
    const headline = typeof req.body?.headline === 'string' ? req.body.headline.trim() : '';
    const claimSummary = typeof req.body?.claim_summary === 'string' ? req.body.claim_summary.trim() : '';
    const sourceUrl = typeof req.body?.source_url === 'string' ? req.body.source_url.trim() : '';
    const platform = typeof req.body?.platform === 'string' ? req.body.platform.trim() : 'desconocida';
    const attachment = parseVerifiedAttachment(req.body?.attachment_data_url);

    if (!attachment.valid) {
      res.status(422).json({ error: attachment.error });
      return;
    }
    if (headline.length < 4 && claimSummary.length < 10 && !sourceUrl && !attachment.base64) {
      res.status(422).json({ error: 'Aporta un texto, enlace o archivo para analizar.' });
      return;
    }
    if (sourceUrl) {
      const urlCheck = validateSafePublicHttpsUrl(sourceUrl);
      if (!urlCheck.valid) {
        res.status(422).json({ error: urlCheck.reason });
        return;
      }
    }

    const ai = getGeminiClient();
    const startedAt = Date.now();
    const promptText = [
      `Titular o afirmación a verificar: ${headline || 'Sin titular'}`,
      `Resumen / contexto aportado: ${claimSummary || 'Sin resumen adicional'}`,
      `Plataforma / origen: ${platform}`,
      `Enlace aportado: ${sourceUrl || 'Ninguno'}`,
      `Adjunto: ${attachment.mime ? `${attachment.mime} (${attachment.sizeBytes} bytes)` : 'Ninguno'}`,
      'Evalúa señales objetivas de posible desinformación, reciclaje de contenido antiguo, falta de fuente primaria, lenguaje alarmista o incoherencias. NO publiques ni afirmes con certeza absoluta sin contraste humano; entrega una recomendación técnica y preguntas concretas de verificación para el periodista.',
    ].join('\n');

    const inputParts: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];
    if (attachment.isImage && attachment.mime && attachment.base64) {
      inputParts.push({ type: 'image', mime_type: attachment.mime, data: attachment.base64 });
    }
    inputParts.push({ type: 'text', text: promptText });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Eres un asistente editorial de verificación de hechos (fact-checking) en Ecuador para periodistas que combaten desinformación en emergencias (videos, fotos, capturas, audios o noticias falsas). Responde estrictamente JSON válido en español neutro. Usa recommended_verdict solo entre: en_revision, verificado_real, parcialmente_cierto, fuera_de_contexto, falso_manipulado.',
      input: inputParts,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            risk_signal: { type: 'string', enum: ['bajo', 'medio', 'alto'] },
            observed_cues: { type: 'array', items: { type: 'string' } },
            recommended_verdict: {
              type: 'string',
              enum: [
                'en_revision',
                'verificado_real',
                'parcialmente_cierto',
                'fuera_de_contexto',
                'falso_manipulado',
              ],
            },
            verification_questions: { type: 'array', items: { type: 'string' } },
            summary: { type: 'string' },
          },
          required: ['risk_signal', 'observed_cues', 'recommended_verdict', 'verification_questions', 'summary'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as Omit<FactCheckAiAnalysis, 'latency_ms'>;
    res.json({
      analysis: {
        ...parsed,
        latency_ms: Date.now() - startedAt,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'El asistente de análisis necesita GEMINI_API_KEY configurada en el servidor. Puedes continuar la verificación manualmente.',
      });
      return;
    }
    res.status(502).json({
      error: 'No se pudo completar el análisis automático en este momento. Puedes publicar tu verificación manualmente.',
    });
  }
});

app.post('/api/v1/factcheck', async (req, res) => {
  const body = req.body ?? {};
  const headline = typeof body.headline === 'string' ? body.headline.trim() : '';
  const claimSummary = typeof body.claim_summary === 'string' ? body.claim_summary.trim() : '';
  const mediaKind = body.media_kind;
  const platform = typeof body.platform === 'string' && body.platform.trim()
    ? body.platform.trim().slice(0, 60)
    : 'web';
  const sourceUrl = typeof body.source_url === 'string' ? body.source_url.trim() : '';
  const fileName = typeof body.file_name === 'string' ? body.file_name.trim().slice(0, 140) : null;
  const province = typeof body.province === 'string' ? body.province.trim().slice(0, 80) : 'Nacional';
  const emergencyId = typeof body.emergency_id === 'string' && body.emergency_id.trim()
    ? body.emergency_id.trim()
    : null;
  const verdict = isValidVerdict(body.verdict) ? body.verdict : 'en_revision';
  const explanation = typeof body.explanation === 'string' ? body.explanation.trim().slice(0, 1200) : '';
  const refUrl = typeof body.reference_source_url === 'string' ? body.reference_source_url.trim() : '';
  const refLabel = typeof body.reference_source_label === 'string' && body.reference_source_label.trim()
    ? body.reference_source_label.trim().slice(0, 120)
    : 'Fuente de contraste';
  const submittedByName = typeof body.submitted_by_name === 'string' && body.submitted_by_name.trim()
    ? body.submitted_by_name.trim().slice(0, 120)
    : 'Redacción verificada';
  const actorRole = resolveActor(req).role;

  if (headline.length < 5 || headline.length > 180) {
    res.status(422).json({ error: 'Escribe un titular claro del contenido a verificar (5 a 180 caracteres).' });
    return;
  }
  if (!isValidMediaKind(mediaKind)) {
    res.status(422).json({ error: 'Selecciona el tipo de contenido (enlace, imagen, documento o texto).' });
    return;
  }
  if (claimSummary.length < 10 || claimSummary.length > 1500) {
    res.status(422).json({ error: 'Describe brevemente qué afirma el enlace, foto o documento (mínimo 10 caracteres).' });
    return;
  }

  const attachment = parseVerifiedAttachment(body.attachment_data_url);
  if (!attachment.valid) {
    res.status(422).json({ error: attachment.error });
    return;
  }

  if (mediaKind === 'url' && !sourceUrl) {
    res.status(422).json({ error: 'Ingresa el enlace HTTPS de la publicación o noticia a verificar.' });
    return;
  }
  if (sourceUrl) {
    const check = validateSafePublicHttpsUrl(sourceUrl);
    if (!check.valid) {
      res.status(422).json({ error: `Enlace evaluado no válido: ${check.reason}` });
      return;
    }
  }

  const referenceSources: EmergencySourceRef[] = [];
  if (refUrl) {
    const refCheck = await validateSafeExternalUrlWithDns(refUrl);
    if (!refCheck.valid) {
      res.status(422).json({ error: `Fuente de contraste inválida: ${refCheck.reason}` });
      return;
    }
    referenceSources.push({ label: refLabel, url: refUrl, added_at: new Date().toISOString() });
  }

  const contentSha256 = computeContentSha256({
    fileBufferBase64: attachment.base64 || null,
    sourceUrl,
    claimSummary,
  });

  const canPublish = EDITORIAL_ROLES.has(actorRole);
  const aiAnalysis: FactCheckAiAnalysis | null =
    body.ai_analysis && typeof body.ai_analysis === 'object' ? (body.ai_analysis as FactCheckAiAnalysis) : null;

  const created = createFactCheck({
    headline,
    claim_summary: claimSummary,
    media_kind: mediaKind,
    platform,
    source_url: sourceUrl,
    file_name: attachment.base64 ? (fileName || `evidencia.${attachment.mime?.split('/')[1] || 'bin'}`) : null,
    file_mime: attachment.mime || null,
    file_size_bytes: attachment.sizeBytes || null,
    content_sha256: contentSha256,
    image_preview_data_url: attachment.isImage ? String(body.attachment_data_url).trim() : null,
    province,
    emergency_id: emergencyId,
    verdict,
    explanation: explanation || (canPublish ? '' : 'Pendiente de revisión por periodista verificado.'),
    reference_sources: referenceSources,
    ai_analysis: aiAnalysis,
    submitted_by_name: submittedByName,
    can_publish_directly: canPublish,
    actor_role: actorRole,
  });

  res.status(201).json({
    item: created,
    message: created.duplicate_of_folio
      ? `Atención: esta huella digital SHA-256 coincide con el reporte previo ${created.duplicate_of_folio}.`
      : created.published_at
        ? `Verificación ${created.folio} publicada (${FACT_CHECK_VERDICT_LABELS[created.verdict]}).`
        : `Reporte ${created.folio} enviado a revisión de periodistas verificados.`,
  });
});

app.patch('/api/v1/factcheck/:id/review', async (req, res) => {
  const actor = requireRole(
    req,
    res,
    EDITORIAL_ROLES,
    'Solo periodistas verificados (official_media) o super_admin pueden emitir o modificar veredictos públicos.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const verdict = req.body?.verdict;
  const explanation = typeof req.body?.explanation === 'string' ? req.body.explanation.trim() : '';
  const refUrl = typeof req.body?.reference_source_url === 'string' ? req.body.reference_source_url.trim() : '';
  const refLabel = typeof req.body?.reference_source_label === 'string' && req.body.reference_source_label.trim()
    ? req.body.reference_source_label.trim().slice(0, 120)
    : 'Fuente de contraste';

  if (!isValidVerdict(verdict)) {
    res.status(422).json({ error: 'Veredicto inválido.' });
    return;
  }
  if (explanation.length < 10) {
    res.status(422).json({ error: 'Explica brevemente el fundamento de la verificación (mínimo 10 caracteres).' });
    return;
  }

  let refSource: EmergencySourceRef | null = null;
  if (refUrl) {
    const check = await validateSafeExternalUrlWithDns(refUrl);
    if (!check.valid) {
      res.status(422).json({ error: `Fuente de contraste inválida: ${check.reason}` });
      return;
    }
    refSource = { label: refLabel, url: refUrl, added_at: new Date().toISOString() };
  }

  const existing = getFactCheckById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Verificación no encontrada.' });
    return;
  }

  const updated = reviewFactCheck(req.params.id, {
    verdict,
    explanation,
    reference_source: refSource,
    actor_role: actorRole,
  });

  res.json({ item: updated });
});

// Dynamic RSS sources management (anti-SSRF + editorial RBAC)
function notSaved(res: express.Response): void {
  res.status(503).json({ error: 'No se pudo guardar el cambio, así que no se aplicó. Vuelve a intentarlo.' });
}

app.get('/api/v1/intelligence/rss-sources', (_req, res) => {
  res.json({
    count: rssSourcesStore.length,
    sources: rssSourcesStore,
  });
});

app.post('/api/v1/intelligence/rss-sources', async (req, res) => {
  const actor = requireRole(
    req,
    res,
    EDITORIAL_ROLES,
    'Solo periodistas verificados (official_media) o super_admin pueden agregar nuevas fuentes RSS.'
  );
  if (!actor) return;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const province = typeof req.body?.province === 'string' && req.body.province.trim()
    ? req.body.province.trim().slice(0, 60)
    : 'Ecuador';
  const emergencyType = isValidEmergencyType(req.body?.emergency_type) ? req.body.emergency_type : 'otra';

  if (name.length < 3) {
    res.status(422).json({ error: 'Ingresa un nombre claro para la fuente RSS (mínimo 3 caracteres).' });
    return;
  }
  const safe = await validateSafeExternalUrlWithDns(url);
  if (!safe.valid) {
    res.status(422).json({ error: `Enlace RSS rechazado: ${safe.reason}` });
    return;
  }
  if (rssSourcesStore.some((s) => s.url.toLowerCase() === url.toLowerCase())) {
    res.status(409).json({ error: 'Esta fuente RSS ya está registrada.' });
    return;
  }

  const created: RegisteredRssSource = {
    id: `rss_${crypto.randomBytes(4).toString('hex')}`,
    name,
    url,
    emergency_type: emergencyType,
    province,
    builtin: false,
    added_at: new Date().toISOString(),
    last_status: 'pending',
    last_items_count: 0,
    last_checked_at: null,
  };
  if (!addRssSource(created)) {
    notSaved(res);
    return;
  }
  rssFeedCache = null;
  res.status(201).json({ source: created });
});

app.delete('/api/v1/intelligence/rss-sources/:id', (req, res) => {
  const actor = requireRole(
    req,
    res,
    EDITORIAL_ROLES,
    'Solo periodistas verificados (official_media) o super_admin pueden quitar fuentes RSS.'
  );
  if (!actor) return;
  const idx = rssSourcesStore.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Fuente RSS no encontrada.' });
    return;
  }
  if (rssSourcesStore[idx].builtin) {
    res.status(422).json({ error: 'No se puede eliminar la fuente oficial base.' });
    return;
  }
  const removed = removeRssSource(idx);
  if (removed === 'not_saved') {
    notSaved(res);
    return;
  }
  rssFeedCache = null;
  res.json({ removed });
});

app.get('/api/v1/intelligence/feeds', async (req, res) => {
  const forceRefresh = req.query.refresh === '1';
  let liveEntries: IntelligenceFeedEntry[] = [];
  let sourceChecks: Array<{
    id: string;
    name: string;
    url: string;
    source_group: 'publico' | 'privado' | 'verificacion';
    status: 'live_rss' | 'unavailable';
    items_count: number;
    builtin: boolean;
  }> = [];

  if (!forceRefresh && rssFeedCache && Date.now() - rssFeedCache.fetchedAt < RSS_CACHE_TTL_MS) {
    liveEntries = rssFeedCache.liveEntries;
    sourceChecks = rssFeedCache.sourceChecks;
  } else {
    const settled = await Promise.allSettled(
      rssSourcesStore.map(async (src) => {
        const group = src.source_group || 'privado';
        const safe = await validateSafeExternalUrlWithDns(src.url);
        if (!safe.valid) {
          src.last_status = 'unavailable';
          src.last_items_count = 0;
          src.last_checked_at = new Date().toISOString();
          return {
            items: [] as IntelligenceFeedEntry[],
            check: { id: src.id, name: src.name, url: src.url, source_group: group, status: 'unavailable' as const, items_count: 0, builtin: src.builtin },
          };
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const upstream = await fetch(src.url, {
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
              'User-Agent': 'AyudaEcuadorRSS/1.0 (+https://ayudaecuador.online)',
            },
            redirect: 'manual',
            signal: controller.signal,
          });
          if (!upstream.ok) {
            throw new Error(`HTTP ${upstream.status}`);
          }
          const xml = await upstream.text();
          const parsed = parseRssItemsSafely(xml, 3);
          const items: IntelligenceFeedEntry[] = parsed.map((item, idx) => ({
            id: `live-${src.id}-${idx}`,
            source_name: src.name,
            source_kind: group === 'verificacion' ? 'verificacion_periodistica' : 'rss_oficial',
            source_group: group,
            source_status: 'live_rss',
            emergency_type: src.emergency_type,
            alert_level: 'informativa',
            province: src.province,
            title: item.title,
            summary: item.summary || `Titular obtenido directamente vía RSS de ${src.name}.`,
            url: item.link || src.url,
            published_at: item.pubDate || 'RSS en vivo',
          }));
          const status = parsed.length > 0 ? ('live_rss' as const) : ('unavailable' as const);
          src.last_status = status;
          src.last_items_count = parsed.length;
          src.last_checked_at = new Date().toISOString();
          return {
            items,
            check: { id: src.id, name: src.name, url: src.url, source_group: group, status, items_count: parsed.length, builtin: src.builtin },
          };
        } catch {
          src.last_status = 'unavailable';
          src.last_items_count = 0;
          src.last_checked_at = new Date().toISOString();
          return {
            items: [] as IntelligenceFeedEntry[],
            check: { id: src.id, name: src.name, url: src.url, source_group: group, status: 'unavailable' as const, items_count: 0, builtin: src.builtin },
          };
        } finally {
          clearTimeout(timeout);
        }
      })
    );

    const nextLive: IntelligenceFeedEntry[] = [];
    const nextChecks: typeof sourceChecks = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') {
        nextLive.push(...r.value.items);
        nextChecks.push(r.value.check);
      }
    }
    // Order RSS entries: public official institutions first, then verification, then private media
    const groupRank = (g?: string) => (g === 'publico' ? 0 : g === 'verificacion' ? 1 : 2);
    nextLive.sort((a, b) => groupRank(a.source_group) - groupRank(b.source_group));
    liveEntries = nextLive;
    sourceChecks = nextChecks;
    rssFeedCache = { fetchedAt: Date.now(), liveEntries, sourceChecks };
  }

  // Strictly combine ONLY real live RSS items + validated registered emergencies + published journalist fact-checks
  const validatedEmergencies = getActiveValidatedEmergencies();
  const emergencyEntries: IntelligenceFeedEntry[] = validatedEmergencies.map((em) => ({
    id: em.id,
    source_name: `${em.issuing_org} · ${em.code}`,
    source_kind: 'emergencia_validada',
    source_status: 'validated_registry',
    emergency_type: em.category,
    alert_level: em.alert_level,
    province: em.provinces[0] || 'Nacional',
    title: em.title,
    summary: em.summary,
    url: em.sources[0]?.url || '',
    published_at: em.event_date,
  }));

  const factCheckEntries: IntelligenceFeedEntry[] = listFactChecks()
    .filter((fc) => fc.verdict !== 'en_revision')
    .slice(0, 6)
    .map((fc) => ({
      id: fc.id,
      source_name: `Verificación · ${fc.folio}`,
      source_kind: 'verificacion_periodistica',
      source_status: 'validated_registry',
      emergency_type: 'otra',
      alert_level: fc.verdict === 'falso_manipulado' ? 'roja' : fc.verdict === 'fuera_de_contexto' ? 'naranja' : 'informativa',
      province: fc.province || 'Nacional',
      title: `[${FACT_CHECK_VERDICT_LABELS[fc.verdict]}] ${fc.headline}`,
      summary: fc.explanation || fc.claim_summary,
      url: fc.reference_sources[0]?.url || fc.source_url || '',
      published_at: fc.published_at ? fc.published_at.slice(0, 10) : fc.created_at.slice(0, 10),
      verdict: fc.verdict,
    }));

  const criticalCount = PUBLIC_ALL_CENTERS.reduce(
    (sum, c) => sum + c.needs.filter((n) => n.urgency === 'critica' || n.urgency === 'alta').length,
    0
  );

  res.json({
    updated_at: new Date().toISOString(),
    live_rss_count: liveEntries.length,
    validated_emergencies_count: validatedEmergencies.length,
    fact_checks_count: factCheckEntries.length,
    source_checks: sourceChecks,
    emergencies: validatedEmergencies,
    outbound_rss: [
      { id: 'all', label: 'Todo el flujo', url: '/api/v1/feeds/all.rss' },
      { id: 'emergencies', label: 'Emergencias validadas', url: '/api/v1/feeds/emergencies.rss' },
      { id: 'factcheck', label: 'Verificaciones', url: '/api/v1/feeds/factcheck.rss' },
      { id: 'needs', label: 'Necesidades críticas', url: '/api/v1/feeds/needs.rss' },
    ],
    lnd_summary: {
      feed_url: '/api/v1/public/centers.lnd',
      verified_centers: PUBLIC_ALL_CENTERS.length,
      critical_needs: criticalCount,
      emergency_types_tracked: validatedEmergencies.length,
    },
    entries: [...emergencyEntries, ...factCheckEntries, ...liveEntries],
  });
});

// Community Public Roadmap & Ideas Mailbox
app.get('/api/v1/community/ideas', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
  const ideas = listCommunityIdeas(status || undefined).filter((idea) => !idea.unreviewed || isTeam(req));
  res.json({ count: ideas.length, ideas });
});

app.post('/api/v1/community/ideas', createRateLimiter('community_ideas', 10, 60_000), (req, res) => {
  const result = createCommunityIdea({
    title: String(req.body?.title || ''),
    summary: String(req.body?.summary || ''),
    category: String(req.body?.category || ''),
    author_label: typeof req.body?.author_label === 'string' ? req.body.author_label : undefined,
  });
  if (result === 'not_saved') {
    res.status(503).json({ error: 'No se pudo guardar tu propuesta. Vuelve a intentarlo.' });
    return;
  }
  if ('error' in result) {
    res.status(422).json(result);
    return;
  }
  appendAuditLog({
    actor_role: 'public',
    actor_label: result.author_label,
    ip: req.ip,
    user_agent: req.get('user-agent'),
    action: 'community.idea.submitted',
    target_type: 'community_idea',
    target_id: result.code,
    note: result.title,
  });
  res.status(201).json({ idea: result });
});

app.post('/api/v1/community/ideas/:id/vote', createRateLimiter('community_votes', 30, 60_000), (req, res) => {
  const vote = voteCommunityIdea(req.params.id, req.ip ?? '', req.get('user-agent') ?? '');
  if (vote === 'not_saved') {
    res.status(503).json({ error: 'No se pudo guardar tu apoyo. Vuelve a intentarlo.' });
    return;
  }
  if (!vote) {
    res.status(404).json({ error: 'Propuesta no encontrada o descartada.' });
    return;
  }
  if (!vote.counted) {
    res.status(409).json({ error: 'Ya apoyaste esta idea.', idea: vote.idea });
    return;
  }
  res.json({ idea: vote.idea });
});

// Outbound RSS 2.0 public feeds (strictly zero PII, never Phase 2)
function getPublicOrigin(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'app.ayudaecuador.online';
  return `${proto}://${host}`;
}

function buildEmergencyRssItems(origin: string): OutboundRssItem[] {
  return getActiveValidatedEmergencies().map((em) => ({
    guid: `ayudaec-emg-${em.code}`,
    title: `[${em.alert_level.toUpperCase()}] ${em.title} (${em.provinces.join(', ')})`,
    description: `${em.summary} | Fuente: ${em.issuing_org} | Código: ${em.code}`,
    link: em.sources[0]?.url || `${origin}/`,
    pubDate: em.updated_at || em.created_at,
    category: `emergencia/${em.category}`,
  }));
}

function buildFactCheckRssItems(origin: string): OutboundRssItem[] {
  return listFactChecks()
    .filter((fc) => fc.verdict !== 'en_revision')
    .map((fc) => ({
      guid: `ayudaec-fc-${fc.folio}`,
      title: `[${FACT_CHECK_VERDICT_LABELS[fc.verdict]}] ${fc.headline}`,
      description: `${fc.explanation || fc.claim_summary} | Plataforma: ${fc.platform} | Provincia: ${fc.province} | SHA-256: ${fc.content_sha256.slice(0, 16)}...`,
      link: fc.reference_sources[0]?.url || fc.source_url || `${origin}/`,
      pubDate: fc.published_at || fc.updated_at,
      category: `verificacion/${fc.verdict}`,
    }));
}

function buildNeedsRssItems(origin: string): OutboundRssItem[] {
  const items: OutboundRssItem[] = [];
  for (const center of PUBLIC_ALL_CENTERS) {
    if (center.operational_status === 'cerrado_temporal') continue;
    for (const need of center.needs) {
      if (need.urgency !== 'critica' && need.urgency !== 'alta') continue;
      items.push({
        guid: `ayudaec-need-${center.slug}-${need.category}-${need.item_name}`,
        title: `[${need.urgency.toUpperCase()}] ${need.item_name} — ${center.name} (${center.province})`,
        description: `Centro verificado en ${center.canton}, ${center.province}. Cantidad requerida: ${need.quantity_needed}. Categoría: ${need.category}. Confirmado: ${center.last_confirmed_at || CENTERS_CONFIRMED_AT}.`,
        link: center.official_source_url || `${origin}/#centro-${center.slug}`,
        pubDate: center.last_confirmed_at || CENTERS_CONFIRMED_AT,
        category: `necesidad/${need.category}`,
      });
    }
  }
  return items;
}

app.get('/api/v1/feeds/emergencies.rss', (req, res) => {
  const origin = getPublicOrigin(req);
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(
    buildRssXml({
      title: 'ayudaecuador.online — Emergencias validadas',
      link: origin,
      description: 'Emergencias activas o en monitoreo en Ecuador respaldadas con fuente HTTPS verificable.',
      selfUrl: `${origin}/api/v1/feeds/emergencies.rss`,
      items: buildEmergencyRssItems(origin),
    })
  );
});

app.get('/api/v1/feeds/factcheck.rss', (req, res) => {
  const origin = getPublicOrigin(req);
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(
    buildRssXml({
      title: 'ayudaecuador.online — Verificaciones y desmentidos',
      link: origin,
      description: 'Veredictos periodísticos publicados contra desinformación en emergencias (sin PII).',
      selfUrl: `${origin}/api/v1/feeds/factcheck.rss`,
      items: buildFactCheckRssItems(origin),
    })
  );
});

app.get('/api/v1/feeds/needs.rss', (req, res) => {
  const origin = getPublicOrigin(req);
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(
    buildRssXml({
      title: 'ayudaecuador.online — Necesidades críticas verificadas',
      link: origin,
      description: 'Insumos urgentes solicitados por centros de acopio verificados en Ecuador.',
      selfUrl: `${origin}/api/v1/feeds/needs.rss`,
      items: buildNeedsRssItems(origin),
    })
  );
});

app.get('/api/v1/feeds/all.rss', (req, res) => {
  const origin = getPublicOrigin(req);
  const combined = [
    ...buildEmergencyRssItems(origin),
    ...buildFactCheckRssItems(origin),
    ...buildNeedsRssItems(origin),
  ];
  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(
    buildRssXml({
      title: 'ayudaecuador.online — Flujo humanitario abierto',
      link: origin,
      description: 'Feed unificado sin PII: emergencias validadas, verificaciones periodísticas y urgencias críticas.',
      selfUrl: `${origin}/api/v1/feeds/all.rss`,
      items: combined,
    })
  );
});

// Machine-readable Offline Sync & Integration Manifest
app.get('/api/v1/sync/manifest.json', (req, res) => {
  const origin = getPublicOrigin(req);
  res.json({
    platform: 'ayudaecuador.online',
    version: '2026.2',
    contribution_of: 'https://entusideas.com',
    license: 'LicenseRef-MITNC-1.0',
    license_url: 'https://github.com/the-shop/mitnc',
    spec_url: `${origin}/docs/ESPECIFICACION_INTEGRACIONES_OFFLINE_SYNC.md`,
    timezone: 'America/Guayaquil',
    offline_sync: {
      client_storage: ['IndexedDB', 'SQLite/SQLCipher'],
      idempotency_header: 'Idempotency-Key (UUIDv7)',
      conflict_policy: {
        editorial_verdicts: 'server_wins',
        emergencies_status: 'server_wins',
        field_evidence: 'append_only',
        donation_tracking: 'monotonic_forward',
      },
      allowed_evidence_mimes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'],
      max_evidence_bytes: MAX_ATTACHMENT_BYTES,
      strip_exif_on_client: true,
    },
    rss_feeds: {
      all: `${origin}/api/v1/feeds/all.rss`,
      emergencies: `${origin}/api/v1/feeds/emergencies.rss`,
      factcheck: `${origin}/api/v1/feeds/factcheck.rss`,
      needs: `${origin}/api/v1/feeds/needs.rss`,
      manage_sources: `${origin}/api/v1/intelligence/rss-sources`,
    },
    provision_channels: {
      openapi: `${origin}/api/v1/openapi.json`,
      agent_playbook: `${origin}/api/v1/agent-playbook.json`,
      geojson: `${origin}/api/v1/public/centers.geojson`,
      landdy_lnd: `${origin}/api/v1/public/centers.lnd`,
      odbc_strategy: 'read_only_views_over_wireguard_or_ssh_tunnel_never_public_db_port',
      file_imports: ['csv', 'xlsx', 'geojson', 'lnd', 'cap-xml'],
    },
    companion_services: {
      apprise_api_url: process.env.APPRISE_API_URL?.trim() || null,
      authentik_issuer_url: process.env.AUTHENTIK_ISSUER_URL?.trim() || null,
      paquidermus_url: process.env.PAQUIDERMUS_BASE_URL?.trim() || null,
      datos_abiertos_url: 'https://www.datosabiertos.gob.ec/dataset/',
    },
    isolation_notice: 'Phase 2 (reunification of persons and pets) is strictly excluded from RSS, ODBC, Apprise, redir.page, and Paquidermus.',
  });
});

// ---------------------------------------------------------------------------
// 6E. Volunteers Registry & Activity Log (Online/Offline Idempotent Sync) +
//     Datos Abiertos Ecuador CKAN Proxy + Single Offline .lnd Pack
// ---------------------------------------------------------------------------
const VOLUNTEER_VERIFIER_ROLES = new Set(['coordinator', 'center_admin', 'super_admin', 'official_media']);

app.get('/api/v1/volunteers', (req, res) => {
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const skill = typeof req.query.skill === 'string' ? req.query.skill : undefined;
  const items = listPublicVolunteers({ province, skill, team: hasRole(req, CENTER_TEAM) });
  res.json({
    count: items.length,
    summary: getVolunteerSummaryStats(),
    volunteers: items,
  });
});

app.post('/api/v1/volunteers', (req, res) => {
  const body = req.body ?? {};
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const province = typeof body.province === 'string' ? body.province.trim() : '';
  const canton = typeof body.canton === 'string' ? body.canton.trim() : '';
  const skills = Array.isArray(body.skills) ? body.skills.map(String) : [];
  const availability = isValidAvailability(body.availability) ? body.availability : 'inmediata';
  const organization = typeof body.organization === 'string' ? body.organization.trim() : 'Independiente';
  const privateContact = typeof body.private_contact === 'string' ? body.private_contact.trim() : '';
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);
  const offlineCreatedAt = typeof body.offline_created_at === 'string' ? body.offline_created_at : null;

  if (fullName.length < 3) {
    res.status(422).json({ error: 'Ingresa tu nombre y apellido o alias de voluntario (mínimo 3 caracteres).' });
    return;
  }
  if (!province) {
    res.status(422).json({ error: 'Selecciona tu provincia de cobertura.' });
    return;
  }
  if (privateContact.length < 5) {
    res.status(422).json({ error: 'Indica un medio de contacto privado (no se publica en abierto).' });
    return;
  }

  const { volunteer, deduplicated } = registerVolunteer({
    full_name: fullName,
    province,
    canton: canton || province,
    skills,
    availability,
    organization,
    private_contact: privateContact,
    idempotency_key: idempotencyKey,
    offline_created_at: offlineCreatedAt,
    consent: readConsent(body),
  });

  res.status(deduplicated ? 200 : 201).json({
    volunteer,
    deduplicated,
    message: deduplicated
      ? `Registro sincronizado previamente (${volunteer.code}).`
      : `Voluntario registrado con código ${volunteer.code}. Saldrá en la lista cuando el equipo lo revise.`,
  });
});

app.patch('/api/v1/volunteers/:id/review', (req, res) => {
  const status = req.body?.status;
  if (status !== 'aprobado' && status !== 'rechazado') {
    res.status(422).json({ error: 'Indica si la inscripción queda aprobada o rechazada.' });
    return;
  }
  const { role } = resolveActor(req);
  const volunteer = reviewVolunteer(req.params.id, status, role);
  if (!volunteer) {
    res.status(404).json({ error: 'Voluntario no encontrado.' });
    return;
  }
  appendAuditLog({
    actor_role: role,
    actor_label: actorLabel(resolveActor(req)),
    ip: req.ip,
    user_agent: req.get('user-agent'),
    action: `volunteer.${status}`,
    target_type: 'volunteer',
    target_id: volunteer.code,
    note: `Inscripción: ${status}.`,
  });
  res.json({ volunteer });
});

app.get('/api/v1/volunteers/activities', (req, res) => {
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const volunteerCode = typeof req.query.volunteer_code === 'string' ? req.query.volunteer_code : undefined;
  // El texto lo escribe cualquiera y puede traer teléfonos: sin revisar, solo lo ve el equipo
  const activities = listPublicActivities({ province, status: hasRole(req, CENTER_TEAM) ? status : 'verificado', volunteer_code: volunteerCode });
  res.json({
    count: activities.length,
    summary: getVolunteerSummaryStats(),
    activities,
  });
});

app.post('/api/v1/volunteers/activities', (req, res) => {
  const body = req.body ?? {};
  const volunteerCode = typeof body.volunteer_code === 'string' ? body.volunteer_code.trim() : '';
  const volunteerName = typeof body.volunteer_display_name === 'string' ? body.volunteer_display_name.trim() : '';
  const province = typeof body.province === 'string' ? body.province.trim() : '';
  const centerSlug = typeof body.center_slug === 'string' ? body.center_slug.trim() : null;
  const category = isValidActivityCategory(body.category) ? body.category : 'otro';
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  const hours = Number(body.hours);
  const evidenceSha256 = typeof body.evidence_sha256 === 'string' ? body.evidence_sha256 : null;
  const sourceMode = body.source_mode === 'offline_sync' ? 'offline_sync' : 'online';
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);
  const clientCreatedAt = typeof body.client_created_at === 'string' ? body.client_created_at : null;

  if (volunteerCode.length < 3) {
    res.status(422).json({ error: 'Ingresa tu código de voluntario (ej. VOL-EC-2026-XXXX) o alias.' });
    return;
  }
  if (!province) {
    res.status(422).json({ error: 'Indica la provincia donde realizaste la actividad.' });
    return;
  }
  if (summary.length < 10) {
    res.status(422).json({ error: 'Describe brevemente la actividad realizada (mínimo 10 caracteres).' });
    return;
  }

  const { activity, deduplicated } = logVolunteerActivity({
    volunteer_code: volunteerCode,
    volunteer_display_name: volunteerName,
    worker_kind: isValidWorkerKind(body.worker_kind) ? body.worker_kind : undefined,
    worker_device_id: typeof body.worker_device_id === 'string' ? body.worker_device_id : null,
    province,
    center_slug: centerSlug,
    category,
    summary,
    hours,
    evidence_sha256: evidenceSha256,
    source_mode: sourceMode,
    idempotency_key: idempotencyKey,
    client_created_at: clientCreatedAt,
  });

  res.status(deduplicated ? 200 : 201).json({
    activity,
    deduplicated,
    message: deduplicated
      ? `Actividad ya sincronizada (${activity.folio}).`
      : activity.possible_duplicate_of_folio
        ? `Actividad ${activity.folio} registrada con aviso de posible duplicado respecto a ${activity.possible_duplicate_of_folio}.`
        : `Actividad ${activity.folio} registrada y sellada en cadena (#${activity.chain_index}).`,
  });
});

app.get('/api/v1/volunteers/activities/:folio/receipt', (req, res) => {
  const receipt = getActivityReceipt(req.params.folio);
  if (!receipt) {
    res.status(404).json({ error: 'Folio o actividad no encontrada.' });
    return;
  }
  // El folio se puede adivinar: el texto sin revisar no sale por aquí tampoco
  if (receipt.activity.status !== 'verificado' && !hasRole(req, CENTER_TEAM)) {
    res.json({ ...receipt, activity: { ...receipt.activity, summary: '', volunteer_display_name: 'Por validar', verified_note: null } });
    return;
  }
  res.json(receipt);
});

app.get('/api/v1/volunteers/chain/verify', (_req, res) => {
  res.json(verifyActivityChain());
});

app.get('/api/v1/volunteers/worker-tasks', (_req, res) => {
  const tasks = listWorkerTasks();
  res.json({
    count: tasks.length,
    human_gate_required: true,
    note: 'Las tareas enviadas por PCs o móviles voluntarios generan un recibo firmado y pasan siempre a revisión humana.',
    tasks,
  });
});

app.post('/api/v1/volunteers/worker-tasks/:taskId/claim', (req, res) => {
  const volunteerCode =
    typeof req.body?.volunteer_code === 'string' ? req.body.volunteer_code.trim() : '';
  if (volunteerCode.length < 3) {
    res.status(422).json({ error: 'Ingresa tu código de voluntario o alias para reservar la tarea.' });
    return;
  }
  const claimed = claimWorkerTask(req.params.taskId, volunteerCode);
  if (!claimed) {
    res.status(404).json({ error: 'Tarea no encontrada.' });
    return;
  }
  res.json({ task: claimed });
});

app.post('/api/v1/volunteers/worker-tasks/:taskId/submit', (req, res) => {
  const body = req.body ?? {};
  const volunteerCode =
    typeof body.volunteer_code === 'string' ? body.volunteer_code.trim() : '';
  const findingSummary =
    typeof body.finding_summary === 'string' ? body.finding_summary.trim() : '';
  const evidenceUrl =
    typeof body.evidence_url === 'string' ? body.evidence_url.trim() : '';
  const evidenceSha256 =
    typeof body.evidence_sha256 === 'string' ? body.evidence_sha256.trim() : null;
  const workerKind = isValidWorkerKind(body.worker_kind) ? body.worker_kind : 'pc_cliente';
  const workerDeviceId =
    typeof body.worker_device_id === 'string' ? body.worker_device_id.trim() : null;
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);

  if (volunteerCode.length < 3) {
    res.status(422).json({ error: 'Ingresa tu código de voluntario o alias.' });
    return;
  }
  if (findingSummary.length < 10) {
    res.status(422).json({ error: 'Resume tu verificación o extracción con al menos 10 caracteres.' });
    return;
  }
  if (evidenceUrl) {
    const check = validateSafePublicHttpsUrl(evidenceUrl);
    if (!check.valid) {
      res.status(422).json({ error: check.reason });
      return;
    }
  }

  const submitted = submitWorkerTaskResult({
    task_id: req.params.taskId,
    volunteer_code: volunteerCode,
    worker_kind: workerKind,
    worker_device_id: workerDeviceId,
    finding_summary: findingSummary,
    evidence_url: evidenceUrl || null,
    evidence_sha256: evidenceSha256,
    idempotency_key: idempotencyKey,
  });

  if (!submitted) {
    res.status(404).json({ error: 'Tarea no encontrada.' });
    return;
  }

  res.status(submitted.deduplicated ? 200 : 201).json({
    ...submitted,
    message: `Resultado registrado con recibo sellado ${submitted.activity.folio} (#${submitted.activity.chain_index}). Pasa a revisión humana.`,
  });
});

app.patch('/api/v1/volunteers/activities/:id/verify', (req, res) => {
  const actor = requireRole(
    req,
    res,
    VOLUNTEER_VERIFIER_ROLES,
    'Solo coordinadores, administradores de centro, medios verificados o super_admin pueden validar horas.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const nextStatus = req.body?.status === 'rechazado' ? 'rechazado' : 'verificado';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  const updated = verifyVolunteerActivity(req.params.id, nextStatus, actorRole, note);
  if (!updated) {
    res.status(404).json({ error: 'Actividad no encontrada.' });
    return;
  }
  res.json({ activity: updated });
});

// Pure TypeScript fast HTML/text extractor (zero-browser, SSRF-guarded, auto-redacts PII)
app.post('/api/v1/extract/clean', async (req, res) => {
  const rawContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';

  if (!rawContent && !rawUrl) {
    res.status(422).json({ error: 'Pega texto/HTML público o proporciona una URL HTTPS válida.' });
    return;
  }

  let sourceToExtract = rawContent;
  let fetchedUrl: string | null = rawUrl || null;

  if (!sourceToExtract && rawUrl) {
    const safeCheck = await validateSafeExternalUrlWithDns(rawUrl);
    if (!safeCheck.valid) {
      res.status(422).json({ error: safeCheck.reason });
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const upstream = await fetch(rawUrl, {
        headers: {
          Accept: 'text/html,text/plain,application/xhtml+xml;q=0.9',
          'User-Agent': 'ayudaecuador.online/1.0 (civic verification extractor)',
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (!upstream.ok || upstream.status >= 300) {
        res.status(502).json({
          error: 'No se pudo leer esa URL directamente (bloqueo o redirección). Puedes copiar y pegar el texto público abajo.',
        });
        return;
      }
      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('text/') && !ctype.includes('html') && !ctype.includes('xml')) {
        res.status(415).json({ error: 'Solo se admiten páginas HTML o texto plano.' });
        return;
      }
      const text = await upstream.text();
      sourceToExtract = text.slice(0, 120_000);
      fetchedUrl = rawUrl;
    } catch {
      res.status(502).json({
        error: 'El sitio remoto no respondió a tiempo. Pega el contenido HTML o texto directamente para extraerlo en local.',
      });
      return;
    } finally {
      clearTimeout(timeout);
    }
  }

  const extracted = extractCleanDocument(sourceToExtract, fetchedUrl);
  res.json({
    extracted,
    quarantine_required: true,
    note: 'Extracción limpia completada en memoria. Todo dato personal sensible fue redactado automáticamente; nunca se publica sin revisión humana.',
  });
});

// Zero-daemon in-process search index with Ecuadorian humanitarian ontology expansion
app.get('/api/v1/search/semantic', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 160) : '';
  const province = typeof req.query.province === 'string' ? req.query.province.trim() : undefined;
  const limit = Number(req.query.limit) || 18;
  const result = searchInProcess(
    q,
    {
      centers: PUBLIC_ALL_CENTERS,
      sources: publicSources(),
      activities: listPublicActivities({ status: 'verificado' }),
    },
    { limit, province }
  );
  res.json(result);
});

// Open flat-file feeds (RFC 4180 formula-safe CSV, JSON Feed 1.1 & SHA-256 diff manifest)
app.get('/api/v1/public/centers.csv', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ayudaecuador-centros-verificados.csv"');
  res.send(buildCentersCsv(PUBLIC_ALL_CENTERS));
});

app.get('/api/v1/public/activities.csv', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ayudaecuador-bitacora-firmada.csv"');
  res.send(buildActivitiesAttributionCsv(listPublicActivities({ status: 'verificado' })));
});

app.get('/api/v1/public/alerts.json', (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.setHeader('Content-Type', 'application/feed+json; charset=utf-8');
  res.json(buildAlertsJsonFeed(origin, PUBLIC_ALL_CENTERS, publicSources(), listPublicActivities({ status: 'verificado' })));
});

app.get('/api/v1/public/feeds-manifest.json', (req, res) => {
  const origin = resolvePublicOrigin(req);
  const sources = publicSources();
  const activities = listPublicActivities({ status: 'verificado' });
  const centersCsv = buildCentersCsv(PUBLIC_ALL_CENTERS);
  const activitiesCsv = buildActivitiesAttributionCsv(activities);
  const alertsJson = JSON.stringify(buildAlertsJsonFeed(origin, PUBLIC_ALL_CENTERS, sources, activities));
  res.json(
    buildFeedsManifest(
      origin,
      centersCsv,
      activitiesCsv,
      alertsJson,
      PUBLIC_ALL_CENTERS.length,
      sources.length,
      activities.length
    )
  );
});

// Safe official proxy to Datos Abiertos Ecuador CKAN API (never fabricates datasets)
app.get('/api/v1/datos-abiertos/search', async (req, res) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : 'emergencia';
  const q = rawQuery || 'emergencia';
  const officialPortalUrl = `https://www.datosabiertos.gob.ec/dataset/?q=${encodeURIComponent(q)}`;
  const ckanUrl = `https://www.datosabiertos.gob.ec/api/3/action/package_search?q=${encodeURIComponent(q)}&rows=8`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const upstream = await fetch(ckanUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ayudaecuador.online/1.0 (civic open data viewer)',
      },
      redirect: 'manual',
      signal: controller.signal,
    });
    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !contentType.includes('application/json')) {
      res.json({
        source: 'datosabiertos.gob.ec',
        status: 'blocked_by_upstream',
        query: q,
        official_search_url: officialPortalUrl,
        datasets: [],
        message: 'El portal estatal restringió la consulta automatizada desde este servidor. Abre la búsqueda oficial directa para descargar los archivos.',
      });
      return;
    }

    const payload = (await upstream.json()) as {
      success?: boolean;
      result?: {
        count?: number;
        results?: Array<{
          id?: string;
          name?: string;
          title?: string;
          notes?: string;
          metadata_modified?: string;
          organization?: { title?: string };
          resources?: Array<{ name?: string; format?: string; url?: string }>;
        }>;
      };
    };

    const datasets = (payload.result?.results || []).map((ds) => ({
      id: ds.id || ds.name || '',
      title: ds.title || ds.name || 'Conjunto de datos',
      summary: (ds.notes || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260),
      organization: ds.organization?.title || 'Institución pública',
      updated_at: ds.metadata_modified ? ds.metadata_modified.slice(0, 10) : '',
      url: ds.name ? `https://www.datosabiertos.gob.ec/dataset/${encodeURIComponent(ds.name)}` : officialPortalUrl,
      formats: Array.from(
        new Set(
          (ds.resources || [])
            .map((r) => (r.format || '').toUpperCase().trim())
            .filter(Boolean)
        )
      ).slice(0, 5),
      resources: (ds.resources || [])
        .filter((r) => r.url && validateSafePublicHttpsUrl(r.url).valid)
        .slice(0, 3)
        .map((r) => ({
          name: r.name || 'Recurso',
          format: (r.format || 'WEB').toUpperCase(),
          url: r.url as string,
        })),
    }));

    res.json({
      source: 'datosabiertos.gob.ec',
      status: 'live_ckan',
      total_found: payload.result?.count ?? datasets.length,
      query: q,
      official_search_url: officialPortalUrl,
      datasets,
    });
  } catch {
    res.json({
      source: 'datosabiertos.gob.ec',
      status: 'unavailable',
      query: q,
      official_search_url: officialPortalUrl,
      datasets: [],
      message: 'No se pudo conectar con Datos Abiertos Ecuador en este momento. Usa el enlace oficial directo.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

// Single self-contained LANDDY .lnd 1.1 pack for online + offline search & viewing
app.get('/api/v1/public/offline-pack.lnd', (_req, res) => {
  const output = buildOfflinePackLnd({
    centers: PUBLIC_ALL_CENTERS,
    emergencies: getActiveValidatedEmergencies(),
    elNinoRecords: PUBLIC_EL_NINO_RECORDS,
    factChecks: publicFactChecks(),
    volunteerStats: getVolunteerSummaryStats(),
    cutoff: EL_NINO_2026_CUTOFF,
  });
  const fullSha = crypto.createHash('sha256').update(output, 'utf8').digest('hex');

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.setHeader('X-AyudaEC-SHA256', fullSha);
  res.send(output);
});

// ---------------------------------------------------------------------------
// 6F. Governance: Entity Verification, Center Manager Assignment & Immutable Audit Log
// ---------------------------------------------------------------------------
const GOVERNANCE_ADMIN_ROLES = new Set(['super_admin', 'coordinator', 'official_media']);
const CENTER_OPERATION_ROLES = new Set([...GOVERNANCE_ADMIN_ROLES, 'center_admin']);
const VALID_SECTORS = new Set<GovernanceSector>(['publico', 'privado', 'ong', 'ciudadano']);
const VALID_ENTITY_STATUSES = new Set<EntityApprovalStatus>([
  'pendiente',
  'en_revision',
  'verificado',
  'rechazado',
  'suspendido',
]);

app.get('/api/v1/governance/entities', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const team = isTeam(req);
  const items = listPublicEntityApplications(status)
    .filter((e) => team || e.status === 'verificado')
    .map((e) => (team ? e : toOpenEntity(e)));
  res.json({ count: items.length, entities: items });
});

app.post('/api/v1/governance/entities', createRateLimiter('entity_requests', 10, 60_000), (req, res) => {
  const body = req.body ?? {};
  const name = typeof body.name === 'string' ? oneLine(body.name) : '';
  const sector = VALID_SECTORS.has(body.sector) ? (body.sector as GovernanceSector) : 'ong';
  const rucOrId = typeof body.ruc_or_id === 'string' ? oneLine(body.ruc_or_id) : '';
  const province = typeof body.province === 'string' ? oneLine(body.province) : '';
  const canton = typeof body.canton === 'string' ? oneLine(body.canton) : '';
  const addressLine = typeof body.address_line === 'string' ? oneLine(body.address_line) : '';
  const repName = typeof body.representative_name === 'string' ? oneLine(body.representative_name) : '';
  const privateContact = typeof body.private_contact === 'string' ? oneLine(body.private_contact) : '';
  const documents = Array.isArray(body.documents) ? (body.documents as EntityDocumentEvidence[]) : [];
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);

  if (name.length < 3 || rucOrId.length < 8 || !province || !addressLine || repName.length < 3 || privateContact.length < 5) {
    res.status(422).json({
      error: 'Completa nombre de la entidad, RUC/cédula, ubicación, representante y contacto privado.',
    });
    return;
  }

  const lat = Number(body.latitude);
  const lng = Number(body.longitude);

  let center: CenterRequestDetails | undefined;
  if (body.center && typeof body.center === 'object') {
    const accepted = Array.isArray(body.center.accepted_types) ? [...new Set<unknown>(body.center.accepted_types)].filter(isNeedCategory) : [];
    const entityType = CENTER_ENTITY_TYPES.includes(body.center.entity_type) ? body.center.entity_type : 'colectivo_ciudadano';
    if (!(lat > -5.2 && lat < 1.8 && lng > -92.3 && lng < -75)) {
      res.status(422).json({ error: 'Marca dónde queda el centro. El punto tiene que estar en Ecuador.' });
      return;
    }
    if (!ECUADOR_PROVINCES.includes(province) || !accepted.length) {
      res.status(422).json({ error: 'Elige la provincia y qué recibe el centro.' });
      return;
    }
    const { valid, reason } = validateEcuadorId(rucOrId);
    center = {
      entity_type: entityType,
      operating_hours: typeof body.center.operating_hours === 'string' && oneLine(body.center.operating_hours)
        ? oneLine(body.center.operating_hours).slice(0, 120) : 'Por consultar',
      accepted_types: accepted,
      evidence_note: typeof body.center.evidence_note === 'string' ? body.center.evidence_note.trim().slice(0, 1000) : '',
      id_check: { valid, reason },
    };
  }

  const { application, deduplicated } = registerEntityApplication({
    name,
    center,
    sector: center ? sectorOf(center.entity_type) : sector,
    ruc_or_id: rucOrId,
    province,
    canton: canton || province,
    address_line: addressLine,
    latitude: Number.isFinite(lat) && lat !== 0 ? lat : null,
    longitude: Number.isFinite(lng) && lng !== 0 ? lng : null,
    representative_name: repName,
    private_contact: privateContact,
    consent: readConsent(body),
    documents,
    idempotency_key: idempotencyKey,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
  });

  res.status(deduplicated ? 200 : 201).json({
    entity: application,
    deduplicated,
    message: deduplicated
      ? `Solicitud ya registrada (${application.code}).`
      : `Solicitud ${application.code} ingresada en estado Pendiente para revisión.`,
  });
});

app.patch('/api/v1/governance/entities/:id/status', (req, res) => {
  const actor = requireRole(
    req,
    res,
    GOVERNANCE_ADMIN_ROLES,
    'Solo un rol superior (super_admin, coordinador o medio acreditado) puede aprobar o suspender entidades.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
  if (!VALID_ENTITY_STATUSES.has(nextStatus as EntityApprovalStatus)) {
    res.status(422).json({ error: 'Estado de aprobación no válido.' });
    return;
  }

  const result = transitionEntityStatus({
    id: req.params.id,
    next_status: nextStatus as EntityApprovalStatus,
    actor_role: actorRole,
    actor_label: actorLabel(actor),
    note: typeof req.body?.note === 'string' ? req.body.note : undefined,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
  });
  if (result.error) {
    res.status(result.statusCode || 400).json({ error: result.error });
    return;
  }
  rebuildCenters();
  res.json({ entity: result.application });
});

// Para llamar a quien pide el registro antes de aprobarlo. Cada lectura queda en la auditoría.
app.post('/api/v1/governance/entities/:id/contact', (req, res) => {
  const actor = requireRole(req, res, new Set(['super_admin', 'coordinator']), 'Solo coordinación puede ver el contacto.');
  if (!actor) return;
  const found = readEntityContact(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'No encontramos esa solicitud.' });
    return;
  }
  appendAuditLog({
    actor_role: actor.role,
    actor_label: actorLabel(actor),
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: 'entity.contact_viewed',
    target_type: 'entity',
    target_id: found.code,
    note: 'Vio el contacto privado para revisar la solicitud.',
  });
  res.setHeader('Cache-Control', 'no-store, private');
  if (!found.contact) {
    res.status(409).json({ error: 'Este contacto se guardó con otra clave y ya no se puede leer.' });
    return;
  }
  res.json({ representative: found.representative, contact: found.contact });
});

app.post('/api/v1/governance/entities/:id/assign-manager', (req, res) => {
  const actor = requireRole(
    req,
    res,
    GOVERNANCE_ADMIN_ROLES,
    'No tienes permisos para asignar un Gestor de Centro.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const managerLabel = typeof req.body?.manager_label === 'string' ? req.body.manager_label.trim() : '';
  if (managerLabel.length < 3) {
    res.status(422).json({ error: 'Indica el nombre o alias del Gestor de Centro.' });
    return;
  }

  const result = assignEntityManager({
    id: req.params.id,
    manager_label: managerLabel,
    actor_role: actorRole,
    actor_label: actorLabel(actor),
    ip: req.ip,
    user_agent: req.headers['user-agent'],
  });
  if (result.error) {
    res.status(result.statusCode || 400).json({ error: result.error });
    return;
  }
  res.json({ entity: result.application });
});

app.get('/api/v1/audit', (req, res) => {
  const targetId = typeof req.query.target_id === 'string' ? req.query.target_id : undefined;
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 80;
  res.json({
    chain: verifyAuditChain(),
    entries: listGovernanceAuditLogs({ target_id: targetId, limit }),
  });
});

app.get('/api/v1/audit/verify', (_req, res) => {
  res.json(verifyAuditChain());
});

// ---------------------------------------------------------------------------
// 6G. Expanded Emergency & Infrastructure Reports (offline-first idempotent)
// ---------------------------------------------------------------------------
app.get('/api/v1/infrastructure', (req, res) => {
  const items = listInfrastructureReports({
    province: typeof req.query.province === 'string' ? req.query.province : undefined,
    category: typeof req.query.category === 'string' ? req.query.category : undefined,
    urgency: typeof req.query.urgency === 'string' ? req.query.urgency : undefined,
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
  });
  if (!hasRole(req, CENTER_TEAM)) {
    // Un reporte ciudadano sale al público cuando el equipo lo revisa o cuando trae fuente
    const visible = items
      .filter((r) => r.source_uri || r.status !== 'reportado')
      .map((r) => ({ ...r, idempotency_key: null, history: [] }));
    res.json({ count: visible.length, reports: visible });
    return;
  }
  res.json({ count: items.length, reports: items });
});

app.post('/api/v1/infrastructure', (req, res) => {
  const body = req.body ?? {};
  const category = isValidInfraCategory(body.category) ? body.category : 'dano_estructural';
  const urgency = isValidInfraUrgency(body.urgency) ? body.urgency : 'alta';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const province = typeof body.province === 'string' ? body.province.trim() : '';
  const canton = typeof body.canton === 'string' ? body.canton.trim() : '';
  const lat = Number(body.latitude);
  const lng = Number(body.longitude);
  const evidenceUrlRaw = typeof body.evidence_url === 'string' ? body.evidence_url.trim() : '';
  const safeEvidenceUrl =
    evidenceUrlRaw && validateSafePublicHttpsUrl(evidenceUrlRaw).valid ? evidenceUrlRaw : null;
  const idempotencyKey =
    (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null) ||
    (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);
  const sourceMode = body.source_mode === 'offline_sync' ? 'offline_sync' : 'online';

  if (title.length < 5 || description.length < 10 || !province) {
    res.status(422).json({
      error: 'Completa título, descripción (mín. 10 caracteres) y provincia del incidente.',
    });
    return;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.status(422).json({ error: 'Indica coordenadas geográficas válidas (latitud/longitud).' });
    return;
  }

  const { report, deduplicated } = createInfrastructureReport({
    category,
    title,
    description,
    urgency,
    province,
    canton: canton || province,
    latitude: lat,
    longitude: lng,
    evidence_url: safeEvidenceUrl,
    evidence_sha256: typeof body.evidence_sha256 === 'string' ? body.evidence_sha256 : null,
    source_mode: sourceMode,
    idempotency_key: idempotencyKey,
  });

  if (!deduplicated) {
    appendAuditLog({
      actor_role: sourceMode === 'offline_sync' ? 'field_offline' : 'reporter',
      actor_label: 'Reporte ciudadano',
      ip: req.ip,
      user_agent: req.headers['user-agent'],
      action: `infra.reported_${category}`,
      target_type: 'infrastructure',
      target_id: report.folio,
      note: `${title} (${province}, urgencia ${urgency}).`,
    });
  }

  res.status(deduplicated ? 200 : 201).json({ report, deduplicated });
});

app.patch('/api/v1/infrastructure/:id', (req, res) => {
  const actor = requireRole(
    req,
    res,
    CENTER_OPERATION_ROLES,
    'No tienes permisos para actualizar el estado de atención.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const status = isValidInfraStatus(req.body?.status) ? req.body.status : 'en_evaluacion';
  const updated = updateInfrastructureReport({
    id: req.params.id,
    status,
    assigned_entity: typeof req.body?.assigned_entity === 'string' ? req.body.assigned_entity : undefined,
    actor_role: actorRole,
    note: typeof req.body?.note === 'string' ? req.body.note : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Reporte de infraestructura no encontrado.' });
    return;
  }
  appendAuditLog({
    actor_role: actorRole,
    actor_label: actorLabel(resolveActor(req)),
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: `infra.status_${status}`,
    target_type: 'infrastructure',
    target_id: updated.folio,
    note: `Asignado: ${updated.assigned_entity || 'sin asignar'}.`,
  });
  res.json({ report: updated });
});

// ---------------------------------------------------------------------------
// 6H. Anti-Fraud Verified Identity & Internal Traceable Messaging
// ---------------------------------------------------------------------------
app.post('/api/v1/identity/session', createRateLimiter('identity_session', 20, 60_000), (req, res) => {
  const body = req.body ?? {};
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const idDocument = typeof body.id_document === 'string' ? body.id_document.trim() : '';
  const organization = typeof body.organization === 'string' ? body.organization.trim() : '';
  const validRoles = new Set(['ciudadano', 'empresa', 'ong', 'entidad_publica', 'voluntario']);
  const roleDeclared = validRoles.has(body.role_declared) ? body.role_declared : 'ciudadano';

  if (fullName.length < 3 || idDocument.length < 6) {
    res.status(422).json({
      error: 'Para escribir a una entidad debes identificarte con tu nombre y cédula/RUC (se almacena solo su hash cifrado).',
    });
    return;
  }

  const { token, session } = createVerifiedIdentitySession({
    full_name: fullName,
    id_document: idDocument,
    organization,
    role_declared: roleDeclared,
    consent: readConsent(body),
  });

  appendAuditLog({
    actor_role: roleDeclared,
    actor_label: session.display_name,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: 'identity.session_created',
    target_type: 'identity',
    target_id: session.sender_id,
    note: `Identidad verificada para mensajería interna (${session.organization}).`,
  });

  res.status(201).json({ token, session });
});

/** El equipo modera todo; un gestor, solo lo que le escriben a sus centros. */
const moderatesThread = (actor: ReturnType<typeof resolveActor>, slug: string) =>
  actor.role === 'center_admin' ? worksAtCenter(actor, slug) : CENTER_OPERATION_ROLES.has(actor.role);

function threadsFor(req: express.Request, session: ReturnType<typeof resolveSessionFromAuthHeader>, target_slug?: string) {
  const actor = resolveActor(req);
  const own = new Set(listThreadsForActor({ session, isModerator: false, target_slug }));
  return listThreadsForActor({ session, isModerator: true, target_slug })
    .filter((thread) => own.has(thread) || moderatesThread(actor, thread.target_slug));
}

app.get('/api/v1/messages/threads', (req, res) => {
  const session = resolveSessionFromAuthHeader(req.headers.authorization);
  const isModerator = CENTER_OPERATION_ROLES.has(resolveActor(req).role);
  if (!session && !isModerator) {
    res.status(401).json({ error: 'Inicia tu identidad verificada para consultar conversaciones.' });
    return;
  }
  const targetSlug = typeof req.query.target_slug === 'string' ? req.query.target_slug : undefined;
  const threads = threadsFor(req, session, targetSlug);
  res.json({ count: threads.length, threads });
});

app.post('/api/v1/messages/threads', (req, res) => {
  const session = resolveSessionFromAuthHeader(req.headers.authorization);
  if (!session) {
    res.status(401).json({ error: 'Identidad verificada requerida antes de contactar a un centro.' });
    return;
  }
  const body = req.body ?? {};
  const targetSlug = typeof body.target_slug === 'string' ? body.target_slug.trim() : '';
  const targetName = typeof body.target_name === 'string' ? body.target_name.trim() : targetSlug;
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';

  if (!targetSlug || subject.length < 3 || message.length < 8) {
    res.status(422).json({ error: 'Completa asunto y mensaje inicial (mín. 8 caracteres).' });
    return;
  }

  const thread = createMessageThread({
    session,
    target_slug: targetSlug,
    target_name: targetName,
    subject,
    initial_message: message,
  });

  appendAuditLog({
    actor_role: session.role_declared,
    actor_label: session.display_name,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: 'message.thread_created',
    target_type: 'message_thread',
    target_id: thread.folio,
    note: `Contacto interno hacia ${thread.target_name} (${subject}).`,
  });

  res.status(201).json({ thread });
});

app.post('/api/v1/messages/threads/:id/reply', (req, res) => {
  const session = resolveSessionFromAuthHeader(req.headers.authorization);
  const actorRole = resolveActor(req).role;
  const target = threadsFor(req, session).find((t) => t.id === req.params.id || t.folio === req.params.id);
  const isModerator = Boolean(target && moderatesThread(resolveActor(req), target.target_slug));
  const bodyText = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (bodyText.length < 2) {
    res.status(422).json({ error: 'Escribe una respuesta.' });
    return;
  }

  const result = appendMessageToThread({
    thread_id: req.params.id,
    session,
    moderator_role: isModerator ? actorRole : null,
    body: bodyText,
  });
  if (result.error) {
    res.status(result.statusCode || 400).json({ error: result.error });
    return;
  }

  appendAuditLog({
    actor_role: isModerator || !session ? actorRole : session.role_declared,
    actor_label: isModerator || !session ? actorLabel(resolveActor(req)) : session.display_name,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: 'message.replied',
    target_type: 'message_thread',
    target_id: result.thread?.folio || req.params.id,
    note: 'Mensaje registrado en historial auditable.',
  });

  res.json({ thread: result.thread });
});

app.patch('/api/v1/messages/threads/:id/flag', (req, res) => {
  const session = resolveSessionFromAuthHeader(req.headers.authorization);
  const actorRole = resolveActor(req).role;
  const visible = threadsFor(req, session).find((t) => t.id === req.params.id || t.folio === req.params.id);
  const isModerator = visible ? moderatesThread(resolveActor(req), visible.target_slug) : CENTER_OPERATION_ROLES.has(actorRole);
  const nextStatus = req.body?.status === 'bloqueado' ? 'bloqueado' : 'denunciado';
  if (nextStatus === 'bloqueado' && !isModerator) {
    res.status(403).json({ error: 'Solo moderadores o gestores verificados pueden bloquear hilos.' });
    return;
  }
  if (!session && !isModerator) {
    res.status(401).json({ error: 'Identificación requerida para denunciar una conversación.' });
    return;
  }
  if (visible?.status === 'bloqueado' && !isModerator) {
    res.status(403).json({ error: 'Esta conversación está bloqueada; solo moderación puede cambiarla.' });
    return;
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : 'Posible uso indebido / fraude';
  const updated = visible && flagOrBlockThread({ thread_id: req.params.id, status: nextStatus, reason });
  if (!updated) {
    res.status(404).json({ error: 'Conversación no encontrada.' });
    return;
  }

  appendAuditLog({
    actor_role: isModerator || !session ? actorRole : session.role_declared,
    actor_label: isModerator || !session ? actorLabel(resolveActor(req)) : session.display_name,
    ip: req.ip,
    user_agent: req.headers['user-agent'],
    action: `message.thread_${nextStatus}`,
    target_type: 'message_thread',
    target_id: updated.folio,
    note: reason,
  });

  res.json({ thread: updated });
});

// ---------------------------------------------------------------------------
// 6I. Portable Emergency Deployment Manifest
// ---------------------------------------------------------------------------
app.get('/api/v1/portable/manifest.json', (_req, res) => {
  res.json({
    name: 'ayudaecuador.online — Kit Portable de Emergencias',
    license: 'MITNC-1.0',
    offline_capabilities: [
      'PWA instalable con caché de aplicación y datos verificados (Workbox)',
      'Colas locales idempotentes (Idempotency-Key) para voluntarios, infraestructura y confirmaciones QR',
      'Paquete único verificable LANDDY .lnd 1.1 (/api/v1/public/offline-pack.lnd)',
      'Auditoría inmutable con cadena de hashes SHA-256 (/api/v1/audit/verify)',
    ],
    quick_start_files: [
      '/portable/docker-compose.portable.yml',
      '/portable/start-portable.sh',
      '/portable/README_PORTABLE.md',
    ],
    requirements: ['Docker 24+ (o Node.js 22+)', '512 MB RAM mínimo', 'Sin internet obligatorio para LAN municipal'],
  });
});

app.get('/api/v1/architecture/plugins.json', (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.json({
    name: 'ayudaecuador.online — Arquitectura Modular & Plugins',
    license: 'MITNC-1.0',
    model: 'wordpress_style_hooks_and_manifest',
    docs_url: `${origin}/docs/ARQUITECTURA_PLUGINS_MCP_RBAC.md`,
    phase2_firewall: {
      isolated: true,
      note: 'Ningún plugin, MCP externo, RSS ni worker AG2 puede acceder a /api/v2/reunification/*.',
    },
    hooks: [
      'onInit',
      'onSourceIngest',
      'onTriageEvaluate',
      'onDonationTransition',
      'onQrScan',
      'onExportLnd',
    ],
    rbac_roles: [
      { id: 'public', label: 'Ciudadano / Donante', verify: false, manage_centers: false, phase2: 'read_sanitized' },
      { id: 'reporter', label: 'Voluntario / Reportero', verify: false, manage_centers: false, phase2: 'submit_sanitized' },
      { id: 'center_admin', label: 'Gestor de Centro', verify: false, manage_centers: true, phase2: 'blocked' },
      { id: 'coordinator', label: 'Coordinador territorial', verify: true, manage_centers: true, phase2: 'blocked' },
      { id: 'official_media', label: 'Periodista / Medio verificado', verify: true, manage_centers: false, phase2: 'human_gate' },
      { id: 'super_admin', label: 'Super Administrador', verify: true, manage_centers: true, phase2: 'human_gate' },
      { id: 'partner_api', label: 'Sistema / ERP / ODBC', verify: false, manage_centers: false, phase2: 'blocked' },
      { id: 'ai_copilot', label: 'Copiloto / Worker AG2 / MCP', verify: false, manage_centers: false, phase2: 'blocked' },
    ],
    external_ecosystem: [
      { id: 'ag2', url: 'https://github.com/ag2ai/ag2', role: 'optional_vps_worker', license: 'Apache-2.0', note: 'AG2 v1.0+ (Python >= 3.11) solo en VPS Easypanel con MCPToolkit de solo lectura.' },
      { id: 'ingot-ui', url: 'https://ingotui.com/templates', role: 'design_reference', license: 'MIT (Loopo) / Pro (otros)', note: 'No almacenar tokens MCP en el repositorio; cuota gratuita diaria limitada.' },
      { id: 'deft-mcp', url: 'https://usedeft.dev/mcp', role: 'dev_only_mcp', license: 'Variable por skill', note: 'Guías SKILL.md para desarrollo; no requerido en runtime.' },
      { id: 'open-ai-index', url: 'https://felixjiashengfu.github.io/open-ai-index/', role: 'benchmark_reference', license: 'Público GitHub', note: 'Catálogo semanal de modelos/plataformas IA para evaluar costos.' },
      { id: 'freesvgicons', url: 'https://freesvgicons.org', role: 'build_time_icons', license: 'Variable por pack', note: 'Verificar licencia por pack; nunca permitir SVG subidos por usuarios en runtime.' },
    ],
  });
});

app.get('/api/v1/portable/cpanel-wsgi.json', (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.json({
    verdict: 'stdlib_wsgi_in_cpanel_ag2_in_vps',
    summary: 'Usa passenger_wsgi.py + app.py (stdlib pura, <25 MB RAM) en cPanel compartido. Ejecuta AG2 solo en un VPS/Easypanel separado para no saturar los 30 Entry Processes.',
    cpanel_form_mapping: {
      python_version: '3.11+',
      application_root: 'ayuda_python_bridge',
      application_url: 'py.ayudaecuador.online',
      startup_file: 'passenger_wsgi.py',
      entry_point: 'application',
      environment_variables: [
        'AYUDA_CORE_API_URL',
        'BRIDGE_API_TOKEN',
        'AG2_WORKER_URL (opcional HTTPS)',
        'AG2_WORKER_HMAC_SECRET (opcional)',
      ],
    },
    files: [
      { name: 'passenger_wsgi.py', url: `${origin}/portable/cpanel-python/passenger_wsgi.py` },
      { name: 'app.py', url: `${origin}/portable/cpanel-python/app.py` },
      { name: 'ag2_triage_worker.py', url: `${origin}/portable/cpanel-python/ag2_triage_worker.py` },
      { name: 'requirements-cpanel.txt', url: `${origin}/portable/cpanel-python/requirements-cpanel.txt` },
      { name: 'requirements-ag2-vps.txt', url: `${origin}/portable/cpanel-python/requirements-ag2-vps.txt` },
      { name: 'README_CPANEL_PYTHON_AG2.md', url: `${origin}/portable/cpanel-python/README_CPANEL_PYTHON_AG2.md` },
    ],
  });
});

const CPANEL_PY_ALLOWLIST = new Map<string, string>([
  ['passenger_wsgi.py', 'text/x-python; charset=utf-8'],
  ['app.py', 'text/x-python; charset=utf-8'],
  ['ag2_triage_worker.py', 'text/x-python; charset=utf-8'],
  ['requirements-cpanel.txt', 'text/plain; charset=utf-8'],
  ['requirements-ag2-vps.txt', 'text/plain; charset=utf-8'],
  ['README_CPANEL_PYTHON_AG2.md', 'text/markdown; charset=utf-8'],
]);

app.get('/portable/cpanel-python/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  const contentType = CPANEL_PY_ALLOWLIST.get(filename);
  if (!contentType) {
    res.status(404).json({ error: 'Archivo no disponible.' });
    return;
  }
  res.setHeader('Content-Type', contentType);
  res.sendFile(path.resolve(__dirname, 'portable', 'cpanel-python', filename));
});

// ---------------------------------------------------------------------------
// 7. Phase 2 Isolated Module: Reunification of Missing/Found Persons & Pets
//    Strictly isolated from Phase 1 centers/needs tables and public open feeds
// ---------------------------------------------------------------------------
const PHASE2_MODERATOR_ROLES = new Set(['super_admin', 'official_media']);
const PHASE2_DECISIONS = new Set(['approve', 'reject', 'mark_reunited', 'archive']);

function reunificationReviewer(req: Request, res: Response) {
  return requireRole(req, res, PHASE2_MODERATOR_ROLES, 'Se requiere una credencial de revisión de reunificación.')?.role;
}

app.get('/api/v2/reunification/cases', (req, res) => {
  // Una sesión abierta no basta para incluir a menores. El equipo debe abrir la revisión.
  const reviewing = req.query.review === '1';
  const session = reviewing
    ? requireRole(req, res, PHASE2_MODERATOR_ROLES, 'Se requiere una credencial de revisión de reunificación.')
    : resolveActor(req);
  if (!session) return;
  // Los clientes editoriales con credencial propia conservan su vista de adultos y mascotas.
  const editorial = req.query.review === undefined && session.source === 'bearer' && session.role === 'official_media';
  const role = reviewing || editorial ? session.role : 'public';
  if (role !== 'public') {
    addAudit(null, role, 'private_cases_read', 'Consulta de la bandeja privada de reunificación.');
  }
  const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
  const direction = typeof req.query.direction === 'string' ? req.query.direction : undefined;
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;

  res.json({
    lopdp_policy: LOPDP_CONSENT_VERSION,
    ai_enabled: petAiEnabled() && PHASE2_MODERATOR_ROLES.has(resolveActor(req).role),
    summary: getReunificationSummary(),
    review_summary: role === 'public' ? undefined : getReviewSummary(role),
    cases: role === 'public'
      ? listVisitorCases({ kind, direction, province, status, q })
      : listReunificationCases({ kind, direction, province, status, q }, role),
    matches: listReunificationMatches(role),
    claims: listPublicClaims(role),
    audit_logs: listReunificationAuditLogs(role),
  });
});

app.post('/api/v2/reunification/cases', (req, res) => {
  const body = req.body ?? {};
  const subjectKind = body.subject_kind === 'person' || body.subject_kind === 'pet' ? body.subject_kind : null;
  const direction = body.direction === 'missing' || body.direction === 'found' ? body.direction : null;
  const isMinor = subjectKind === 'person' && body.is_minor === true;
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const approximateAge = typeof body.approximate_age === 'string' ? body.approximate_age.trim() : '';
  const speciesOrProfile = typeof body.species_or_profile === 'string' ? body.species_or_profile.trim() : '';
  const physicalDescription = typeof body.physical_description === 'string' ? body.physical_description.trim() : '';
  const distinctiveMarks = typeof body.distinctive_marks === 'string' ? body.distinctive_marks.trim() : '';
  const clothingOrCollar = typeof body.clothing_or_collar === 'string' ? body.clothing_or_collar.trim() : '';
  const privateVerificationDetail =
    typeof body.private_verification_detail === 'string'
      ? body.private_verification_detail.trim().slice(0, 500)
      : '';
  const province = typeof body.province === 'string' ? body.province.trim() : '';
  const canton = typeof body.canton === 'string' ? body.canton.trim() : '';
  const lastSeenZone = typeof body.last_seen_zone === 'string' ? body.last_seen_zone.trim() : '';
  const lastSeenAt = typeof body.last_seen_at === 'string' ? body.last_seen_at.trim() : new Date().toISOString();
  const reporterName = typeof body.reporter_name === 'string' ? body.reporter_name.trim() : '';
  const reporterContact = typeof body.reporter_contact === 'string' ? body.reporter_contact.trim() : '';
  const consentAccepted = body.lopdp_consent_accepted === true;
  const guardianAuthorization = body.guardian_authorization === true;

  if (!subjectKind || !direction) {
    res.status(422).json({ error: 'Selecciona si corresponde a persona o mascota, y si está extraviada o encontrada.' });
    return;
  }
  if (subjectKind === 'person' && typeof body.is_minor !== 'boolean') {
    res.status(422).json({ error: 'Indica si la persona es menor de edad para proteger su expediente.' });
    return;
  }
  if (!consentAccepted) {
    res.status(422).json({ error: 'Debes aceptar el consentimiento informado LOPDP Ecuador para registrar el caso.' });
    return;
  }
  if (isMinor && body.photo_data_url) {
    res.status(422).json({ error: 'Para proteger a menores, registra el reporte sin fotografía.' });
    return;
  }
  if (isMinor && !guardianAuthorization) {
    res.status(422).json({
      error: 'Para registrar un menor de edad se exige autorización expresa del representante legal o autoridad competente (Art. 21 LOPDP).',
    });
    return;
  }
  if (fullName.length < 2 || fullName.length > 120) {
    res.status(422).json({ error: 'Ingresa el nombre o alias identificativo (2 a 120 caracteres).' });
    return;
  }
  if (physicalDescription.length < 10 || physicalDescription.length > 1000) {
    res.status(422).json({ error: 'Describe rasgos físicos con al menos 10 caracteres.' });
    return;
  }
  if (!province || !canton || !lastSeenZone) {
    res.status(422).json({ error: 'Provincia, cantón y zona aproximada son obligatorios.' });
    return;
  }
  if (reporterName.length < 3 || reporterContact.length < 6) {
    res.status(422).json({ error: 'Ingresa nombre y medio de contacto privado del reportante (se almacenan cifrados).' });
    return;
  }

  let safePhotoDataUrl: string | null = null;
  let safePhotoMime: string | null = null;
  let safePhotoBase64: string | null = null;

  if (typeof body.photo_data_url === 'string' && body.photo_data_url.trim()) {
    const check = validateSafeImageDataUrl(body.photo_data_url.trim());
    if (!check.valid) {
      res.status(422).json({ error: check.reason || 'Imagen adjunta inválida.' });
      return;
    }
    safePhotoDataUrl = body.photo_data_url.trim();
    safePhotoMime = check.mime_type || null;
    safePhotoBase64 = check.base64 || null;
  }

  const ipHmac = crypto
    .createHmac('sha256', LOPDP_HMAC_KEY)
    .update(req.ip || 'unknown')
    .digest('hex');

  const created = createReunificationRecord({
    subject_kind: subjectKind,
    direction,
    is_minor: isMinor,
    full_name: fullName,
    approximate_age: approximateAge || 'Por confirmar',
    species_or_profile: speciesOrProfile || (subjectKind === 'person' ? 'Persona' : 'Mascota'),
    physical_description: physicalDescription,
    distinctive_marks: distinctiveMarks,
    clothing_or_collar: clothingOrCollar,
    province,
    canton,
    last_seen_zone: lastSeenZone,
    last_seen_at: lastSeenAt,
    reporter_name: reporterName,
    reporter_contact: reporterContact,
    reporter_ip_hmac: ipHmac,
    private_verification_detail: privateVerificationDetail || undefined,
    photo_data_url: safePhotoDataUrl,
    photo_mime_type: safePhotoMime,
    photo_base64: safePhotoBase64,
    photo_public_mode:
      body.photo_public_mode === 'visible' || body.photo_public_mode === 'hidden_minor'
        ? body.photo_public_mode
        : 'blurred_pending',
    guardian_authorization: guardianAuthorization,
  });

  res.status(201).json({
    case: { id: created.id, case_code: created.case_code, status: created.status },
    summary: getReunificationSummary(),
    message: 'Reporte recibido para revisión humana. Tu contacto y detalle de verificación se guardan cifrados y nunca se publican.',
  });
});

app.get('/api/v2/reunification/matches', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const role = reunificationReviewer(req, res);
  if (role) res.json({ enabled: petAiEnabled(), matches: listReunificationMatches(role) });
});

function requirePetAnalysis(req: Request, res: Response, next: NextFunction) {
  res.set('Cache-Control', 'private, no-store');
  if (!petAiEnabled()) {
    res.status(503).json({ error: 'Análisis de mascotas desactivado. Requiere PHASE2_AI_ENABLED y GEMINI_API_KEY.' });
    return;
  }
  if (!reunificationReviewer(req, res)) return;
  if (req.body?.subject_kind !== 'pet' || req.body.external_analysis_approved !== true) {
    res.status(422).json({ error: 'Solo se admite el envío autorizado de rasgos de mascotas.' });
    return;
  }
  next();
}

app.post('/api/v2/reunification/analyze-photo', requirePetAnalysis, async (req, res) => {
  try {
    const image = reviewedPetImage(req.body.photo_data_url);
    if (!image) {
      res.status(422).json({ error: 'Usa una foto de mascota sin metadatos, recodificada por el formulario.' });
      return;
    }
    const ai = getGeminiClient();
    const startedAt = Date.now();
    const guidance = 'Describe solo características de la mascota, como tipo, tamaño, pelaje y collar. No transcribas placas, documentos, ubicaciones ni datos personales. Si hay personas o no hay una mascota, devuelve los campos vacíos.';

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: `${guidance} Responde únicamente JSON válido en español neutro.`,
      input: [
        image,
        {
          type: 'text',
          text: 'Extrae los rasgos visibles para llenar la ficha de búsqueda y recuerda al usuario reservar un detalle secreto para verificación de entrega.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            suggested_profile: { type: 'string' },
            approximate_age: { type: 'string' },
            physical_description: { type: 'string' },
            clothing_or_collar: { type: 'string' },
            distinctive_marks: { type: 'string' },
            verification_tip: { type: 'string' },
          },
          required: [
            'suggested_profile',
            'approximate_age',
            'physical_description',
            'clothing_or_collar',
            'distinctive_marks',
            'verification_tip',
          ],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      latency_ms: Date.now() - startedAt,
      traits: parsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error inesperado';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'La función de análisis automático de fotos necesita GEMINI_API_KEY configurada en el servidor. Mientras tanto, puedes completar los rasgos manualmente.',
      });
      return;
    }
    res.status(502).json({
      error: 'No se pudo analizar la fotografía en este momento. Puedes escribir la descripción manualmente.',
    });
  }
});

app.post('/api/v2/reunification/cases/:id/claims', createRateLimiter('phase2_claims', 10, 60_000), (req, res) => {
  const caseRecord = getInternalRecordById(req.params.id);
  if (!caseRecord || !isCurrentCase(caseRecord) || !mayReadCase(caseRecord, resolveActor(req).role)) {
    res.status(404).json({ error: 'Caso no encontrado.' });
    return;
  }

  const body = req.body ?? {};
  const relationshipType = typeof body.relationship_type === 'string' ? body.relationship_type.trim() : '';
  const claimantName = typeof body.claimant_name === 'string' ? body.claimant_name.trim() : '';
  const claimantContact = typeof body.claimant_contact === 'string' ? body.claimant_contact.trim() : '';
  const proofDescription = typeof body.proof_description === 'string' ? body.proof_description.trim() : '';
  const inPersonIdAgreed = body.in_person_id_agreed === true;
  const consentAccepted = body.lopdp_consent_accepted === true;

  if (!consentAccepted || !inPersonIdAgreed) {
    res.status(422).json({
      error: 'Debes aceptar la verificación presencial con documento de identidad y la política de privacidad.',
    });
    return;
  }
  if (relationshipType.length < 3 || claimantName.length < 3 || claimantContact.length < 6) {
    res.status(422).json({
      error: 'Completa el parentesco o vínculo, tu nombre y un medio de contacto privado.',
    });
    return;
  }
  if (proofDescription.length < 10 || proofDescription.length > 600) {
    res.status(422).json({
      error: 'Describe una prueba o detalle privado que solo el familiar o dueño real conozca (mínimo 10 caracteres).',
    });
    return;
  }

  const ipHmac = crypto
    .createHmac('sha256', LOPDP_HMAC_KEY)
    .update(req.ip || 'unknown')
    .digest('hex');

  const created = createClaimRequest({
    caseRecord,
    relationship_type: relationshipType,
    claimant_name: claimantName,
    claimant_contact: claimantContact,
    proof_description: proofDescription,
    claimant_ip_hmac: ipHmac,
    in_person_id_agreed: inPersonIdAgreed,
  });

  res.status(201).json({
    claim: created,
    summary: getReunificationSummary(),
    message: caseRecord.is_minor
      ? `Solicitud ${created.claim_code} recibida. Al tratarse de un menor, la entrega únicamente se coordina con verificación presencial junto a DINAPEN / autoridad competente.`
      : `Solicitud ${created.claim_code} recibida. Un revisor humano contrastará tu detalle privado antes de autorizar cualquier contacto.`,
  });
});

app.post('/api/v2/reunification/claims/:id/review', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PHASE2_MODERATOR_ROLES,
    'Solo un revisor autorizado (super_admin u official_media) puede decidir sobre reclamos de entrega.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const decision = typeof req.body?.decision === 'string' ? req.body.decision.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

  if (
    decision !== 'authorize_supervised' &&
    decision !== 'more_proof_needed' &&
    decision !== 'reject'
  ) {
    res.status(422).json({ error: 'Decisión inválida.' });
    return;
  }

  const target = findClaimCase(req.params.id);
  if (!target || !isCurrentCase(target) || !mayReadCase(target, actorRole)) {
    res.status(404).json({ error: 'Solicitud de verificación no encontrada.' });
    return;
  }
  if (target.is_minor && decision === 'authorize_supervised' &&
      !(req.body.identity_verified === true && req.body.relationship_verified === true && req.body.authority_present === true)) {
    res.status(422).json({ error: 'Confirma en persona la identidad y el vínculo en presencia de la autoridad competente.' });
    return;
  }

  const updated = reviewClaimRequest(
    req.params.id,
    decision,
    actorRole,
    note
  );
  if (!updated) {
    res.status(404).json({ error: 'Solicitud de verificación no encontrada.' });
    return;
  }

  res.json({
    claim: updated,
    summary: getReviewSummary(actorRole),
  });
});

app.post('/api/v2/reunification/cases/:id/moderate', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PHASE2_MODERATOR_ROLES,
    'Compuerta humana denegada: solo los roles super_admin u official_media pueden moderar casos de Fase 2.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const decision = typeof req.body?.decision === 'string' ? req.body.decision.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

  if (!PHASE2_DECISIONS.has(decision)) {
    res.status(422).json({ error: 'Decisión de moderación no válida.' });
    return;
  }

  const record = getInternalRecordById(req.params.id);
  if (!record || !mayReadCase(record, actorRole)) {
    res.status(404).json({ error: 'Caso no encontrado en Fase 2.' });
    return;
  }
  if (record.is_minor && decision === 'mark_reunited' && !hasSupervisedClaim(record.id)) {
    res.status(409).json({ error: 'Primero se requiere un encuentro supervisado con identidad y vínculo verificados.' });
    return;
  }

  const updated = moderateReunificationRecord(
    req.params.id,
    decision as 'approve' | 'reject' | 'mark_reunited' | 'archive',
    actorRole,
    note
  );
  if (!updated) {
    res.status(404).json({ error: 'Caso no encontrado en Fase 2.' });
    return;
  }

  res.json({
    case: updated.is_minor ? { id: updated.id, case_code: updated.case_code, status: updated.status } : updated,
    summary: getReviewSummary(actorRole),
  });
});

app.use('/api/v2/reunification/matches', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

app.post('/api/v2/reunification/matches/:id/review', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PHASE2_MODERATOR_ROLES,
    'Solo un revisor humano autorizado (super_admin u official_media) puede confirmar o descartar coincidencias.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const decision = typeof req.body?.decision === 'string' ? req.body.decision.trim() : '';
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

  if (decision !== 'confirm_reunion' && decision !== 'dismiss') {
    res.status(422).json({ error: 'Decisión inválida. Usa confirm_reunion o dismiss.' });
    return;
  }

  if (!listReunificationMatches(actorRole).some(match => match.id === req.params.id)) {
    res.status(404).json({ error: 'Coincidencia candidata no encontrada.' });
    return;
  }
  const updated = reviewMatchCandidate(req.params.id, decision, actorRole, note);
  if (!updated) {
    res.status(404).json({ error: 'Coincidencia candidata no encontrada.' });
    return;
  }

  res.json({
    match: updated,
    summary: getReviewSummary(actorRole),
  });
});

app.post('/api/v2/reunification/ai-match', requirePetAnalysis, async (req, res) => {
  try {
    const sourceCaseId = typeof req.body?.source_case_id === 'string' ? req.body.source_case_id.trim() : '';
    const sourceRecord = getInternalRecordById(sourceCaseId);

    if (!sourceRecord || sourceRecord.is_minor || !isCurrentCase(sourceRecord)) {
      res.status(404).json({ error: 'Selecciona un caso válido de Fase 2 para buscar coincidencias.' });
      return;
    }

    if (!availablePet(sourceRecord)) {
      res.status(404).json({ error: 'Selecciona un caso válido de Fase 2 para buscar coincidencias.' });
      return;
    }
    const queryImageBlock = req.body.query_photo_data_url == null
      ? null : reviewedPetImage(req.body.query_photo_data_url);
    if (req.body.query_photo_data_url != null && !queryImageBlock) {
      res.status(422).json({ error: 'Usa una foto de mascota sin metadatos, recodificada por el formulario.' });
      return;
    }
    const signals = petSignals(sourceRecord);
    if (!queryImageBlock && signals.length === 0) {
      res.status(422).json({ error: 'No hay rasgos comparables. Revisa la ficha manualmente.' });
      return;
    }
    const candidates = listOppositeActiveCandidates('pet', sourceRecord.direction, sourceRecord.id)
      .filter(c => availablePet(c) && petSignals(c).length > 0).slice(0, 12);

    if (candidates.length === 0) {
      res.json({
        model: 'gemini-helium',
        latency_ms: 0,
        source_case_code: sourceRecord.case_code,
        candidates_evaluated: 0,
        matches: [],
        note: 'No hay casos activos en sentido opuesto (extraviado ↔ encontrado) para comparar en este momento.',
      });
      return;
    }

    // Las referencias solo tienen sentido dentro de esta consulta.
    const allowedIds = new Map(candidates.map((c, index) => [`m${index}`, c]));
    const ai = getGeminiClient();
    const startedAt = Date.now();
    const textPrompt = JSON.stringify({
      caso_origen: { rasgos: signals },
      candidatos_activos_opuestos: Array.from(allowedIds, ([case_id, c]) => ({ case_id, rasgos: petSignals(c) })),
    });

    const inputPayload = queryImageBlock
      ? [queryImageBlock, { type: 'text' as const, text: textPrompt }]
      : textPrompt;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'Compara solo las mascotas del catálogo por rasgos. No transcribas placas ni datos personales. No proceses imágenes con personas. Sugiere coincidencias para revisión humana usando solo las referencias recibidas. No confirmes identidad. Responde en JSON en español.',
      input: inputPayload,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            analysis_summary: { type: 'string' },
            candidates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  case_id: { type: 'string' },
                  affinity_band: { type: 'string', enum: ['alta', 'media', 'baja'] },
                  matching_signals: { type: 'array', items: { type: 'string' } },
                  divergences: { type: 'array', items: { type: 'string' } },
                  verification_checklist: { type: 'array', items: { type: 'string' } },
                  rationale: { type: 'string' },
                },
                required: [
                  'case_id',
                  'affinity_band',
                  'matching_signals',
                  'divergences',
                  'verification_checklist',
                  'rationale',
                ],
              },
            },
          },
          required: ['analysis_summary', 'candidates'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      analysis_summary?: string;
      candidates?: Array<{
        case_id: string;
        affinity_band: 'alta' | 'media' | 'baja';
        matching_signals: string[];
        divergences: string[];
        verification_checklist: string[];
        rationale: string;
      }>;
    };

    if (!availablePet(sourceRecord) || getInternalRecordById(sourceRecord.id) !== sourceRecord) {
      res.status(409).json({ error: 'El caso ya no está disponible para comparar.' });
      return;
    }
    const savedMatches = [];
    for (const item of Array.isArray(parsed.candidates) ? parsed.candidates : []) {
      const candidateRec = allowedIds.get(item?.case_id);
      if (!candidateRec || !availablePet(candidateRec) || getInternalRecordById(candidateRec.id) !== candidateRec
        || !['alta', 'media', 'baja'].includes(item.affinity_band)) continue;
      allowedIds.delete(item.case_id);
      savedMatches.push(
        upsertAiMatchCandidate({
          source: sourceRecord,
          candidate: candidateRec,
          affinity_band: item.affinity_band,
          matching_signals: signalList(item.matching_signals),
          divergences: signalList(item.divergences),
          verification_checklist: signalList(item.verification_checklist),
          ai_rationale: typeof item.rationale === 'string' ? item.rationale.slice(0, 600) : '',
        })
      );
    }

    addAudit(
      null,
      'ai_copilot',
      'multimodal_match_scan',
      `Análisis IA (${queryImageBlock ? 'imagen+texto' : 'texto'}) evaluó ${candidates.length} candidatos opuestos.`
    );

    res.json({
      model: 'gemini-helium',
      used_image_input: Boolean(queryImageBlock),
      latency_ms: Date.now() - startedAt,
      source_case_code: sourceRecord.case_code,
      candidates_evaluated: candidates.length,
      analysis_summary: typeof parsed.analysis_summary === 'string' ? parsed.analysis_summary.slice(0, 600) : '',
      matches: savedMatches,
      summary: getReunificationSummary(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error inesperado';
    if (message === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({
        error: 'GEMINI_API_KEY no está configurada en Settings > Secrets para ejecutar el emparejamiento IA.',
      });
      return;
    }
    res.status(502).json({
      error: 'No se pudo completar el análisis IA de coincidencias en este momento. Intenta nuevamente.',
    });
  }
});

// ---------------------------------------------------------------------------
// Dev (Vite middleware) vs Prod (dist/)
// ---------------------------------------------------------------------------
function resolveServerPort(): number {
  const portFlagIdx = process.argv.findIndex((arg) => arg === '--port' || arg.startsWith('--port='));
  if (portFlagIdx !== -1) {
    const arg = process.argv[portFlagIdx];
    const raw = arg.includes('=') ? arg.split('=')[1] : process.argv[portFlagIdx + 1];
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
      return parsed;
    }
  }

  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;

  if (
    process.env.NODE_ENV !== 'production' &&
    nginxPort > 0 &&
    envPort === nginxPort
  ) {
    return defaultAppPort;
  }

  return Number.isInteger(envPort) && envPort > 0 ? envPort : defaultAppPort;
}

// Public open-source documentation & license endpoints
app.get('/docs/DOCUMENTACION_COLABORADORES.md', (_req, res) => {
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.sendFile(path.resolve(__dirname, 'docs', 'DOCUMENTACION_COLABORADORES.md'));
});

app.get('/docs/ESPECIFICACION_INTEGRACIONES_OFFLINE_SYNC.md', (_req, res) => {
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.sendFile(path.resolve(__dirname, 'docs', 'ESPECIFICACION_INTEGRACIONES_OFFLINE_SYNC.md'));
});

app.get('/docs/ARQUITECTURA_PLUGINS_MCP_RBAC.md', (_req, res) => {
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.sendFile(path.resolve(__dirname, 'docs', 'ARQUITECTURA_PLUGINS_MCP_RBAC.md'));
});

app.get('/LICENSE', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.sendFile(path.resolve(__dirname, 'LICENSE'));
});

// ---------------------------------------------------------------------------
// 7. Unified Public Timeline (El Niño 2026 curated + live volunteer activities)
// ---------------------------------------------------------------------------
app.get('/api/v1/timeline', (req, res) => {
  const province = typeof req.query.province === 'string' ? req.query.province.trim().toLowerCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const onlyVerify = req.query.needs_verification === 'true' || req.query.needs_verification === '1';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  const volunteerItems = listPublicActivities({ status: 'verificado' }).map((act) => ({
    id: `vol-${act.folio}`,
    category: 'actividad_voluntaria' as const,
    title: `${act.volunteer_display_name}: ${act.category.replace(/_/g, ' ')}`,
    summary: `${act.summary} (${act.hours} h · recibo ${act.receipt_hash.slice(0, 12)}…).`,
    province: act.province,
    city: act.center_slug || act.province,
    address_or_ref: act.center_slug || act.worker_kind,
    public_contact: null,
    operating_hours: null,
    items_or_capacity: `${act.hours} h`,
    confidence: act.status === 'verificado' ? ('alta' as const) : ('media' as const),
    verification_status: act.status === 'verificado' ? ('verificado_oficial' as const) : ('por_confirmar' as const),
    needs_verification: act.status !== 'verificado',
    verification_note: act.status === 'verificado' ? null : 'Pendiente de confirmación de coordinador.',
    alternate_route: null,
    source_name: `Bitácora voluntaria (${act.folio})`,
    source_uri: '',
    published_at: act.synced_at || act.client_created_at,
    is_public: true,
  }));

  const combined = [...PUBLIC_EL_NINO_RECORDS, ...volunteerItems]
    .filter((r) => {
      if (!r.is_public) return false;
      if (province && r.province.toLowerCase() !== province) return false;
      if (category && r.category !== category) return false;
      if (onlyVerify && !r.needs_verification) return false;
      if (q) {
        const hay = `${r.id} ${r.title} ${r.summary} ${r.province} ${r.city} ${r.address_or_ref || ''} ${r.source_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());

  res.json({
    cutoff_utc5: EL_NINO_2026_CUTOFF,
    timezone: 'America/Guayaquil',
    phase2_excluded: true,
    summary: EL_NINO_2026_SUMMARY,
    count: combined.length,
    items: combined,
  });
});

// ---------------------------------------------------------------------------
// 8. Paquidermus App & Token Manager (no-CLI UI, SHA-256 hash only)
// ---------------------------------------------------------------------------
const PAQUIDERMUS_ADMIN_ROLES = new Set(['super_admin', 'coordinator']);

app.get('/api/v1/paquidermus/apps', (_req, res) => {
  res.json({
    namespace_default: process.env.PAQUIDERMUS_NAMESPACE || 'ayudaecuador',
    base_url: process.env.PAQUIDERMUS_BASE_URL || 'https://index.ayudaecuador.online',
    mcp_url: process.env.PAQUIDERMUS_MCP_URL || 'https://index.ayudaecuador.online/mcp/ayudaecuador',
    role_default_scopes: ROLE_DEFAULT_SCOPES,
    apps: listPaquidermusApps(),
  });
});

app.post('/api/v1/paquidermus/apps', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PAQUIDERMUS_ADMIN_ROLES,
    'Solo los roles super_admin o coordinator pueden registrar apps y emitir tokens de Paquidermus.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const organization = typeof req.body?.organization === 'string' ? req.body.organization.trim() : '';
  if (!name || name.length < 3) {
    res.status(422).json({ error: 'Indica un nombre válido para la app o agente (mínimo 3 caracteres).' });
    return;
  }

  const created = registerPaquidermusApp({
    name,
    organization: organization || 'Organización colaboradora',
    namespace: typeof req.body?.namespace === 'string' ? req.body.namespace : undefined,
    role: typeof req.body?.role === 'string' ? req.body.role : 'reader',
    scopes: Array.isArray(req.body?.scopes) ? req.body.scopes : undefined,
    expiry_days: Number(req.body?.expiry_days) || 90,
    notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
    created_by_role: actorRole,
  });
  if (created === 'not_saved') {
    res.status(503).json({ error: 'No se pudo guardar la app, así que no se creó. Vuelve a intentarlo.' });
    return;
  }

  res.status(201).json({
    ...created,
    warning: 'Guarda este token ahora: se muestra una sola vez y en servidor solo se almacena su hash SHA-256.',
  });
});

app.post('/api/v1/paquidermus/apps/:id/rotate', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PAQUIDERMUS_ADMIN_ROLES,
    'Solo super_admin o coordinator pueden rotar tokens.'
  );
  if (!actor) return;
  const rotated = rotatePaquidermusAppToken(req.params.id);
  if (!rotated) {
    res.status(404).json({ error: 'App no encontrada.' });
    return;
  }
  if (rotated === 'not_saved') {
    res.status(503).json({ error: 'No se pudo guardar la clave nueva. La anterior sigue igual. Vuelve a intentarlo.' });
    return;
  }
  res.json({
    ...rotated,
    warning: 'Token anterior invalidado. Guarda el nuevo token ahora: no podrá verse nuevamente.',
  });
});

app.post('/api/v1/paquidermus/apps/:id/revoke', (req, res) => {
  const actor = requireRole(
    req,
    res,
    PAQUIDERMUS_ADMIN_ROLES,
    'Solo super_admin o coordinator pueden revocar apps.'
  );
  if (!actor) return;
  const revoked = revokePaquidermusApp(req.params.id);
  if (!revoked) {
    res.status(404).json({ error: 'App no encontrada.' });
    return;
  }
  if (!revoked.saved) {
    res.status(503).json({
      error: 'La app ya no tiene acceso, pero no se pudo guardar el cambio. Quítale el acceso otra vez para que se mantenga al reiniciar.',
    });
    return;
  }
  res.json({ app: revoked.app });
});

app.post('/api/v1/paquidermus/verify-token', (req, res) => {
  const appRecord = verifyPaquidermusBearerToken(req.headers.authorization);
  if (!appRecord) {
    res.status(401).json({ valid: false, error: 'Token Bearer inválido, revocado o expirado.' });
    return;
  }
  res.json({ valid: true, app: appRecord });
});

// ---------------------------------------------------------------------------
// 9. A2A Verifiable Research Protocol & Agent Card
// ---------------------------------------------------------------------------
const A2A_ALLOWED_CATS = new Set<A2AResearchSubmission['category']>([
  'acopio',
  'albergue',
  'necesidad',
  'organizacion',
  'alerta',
  'via',
]);

app.get(['/.well-known/agent.json', '/api/v1/a2a/agent-card.json'], (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.json(buildA2AAgentCard(origin));
});

app.get('/api/v1/a2a/rules.json', (_req, res) => {
  res.json(buildA2ARules());
});

app.get('/api/v1/a2a/reports', (_req, res) => {
  const reports = listA2AReports();
  res.json({ count: reports.length, reports });
});

app.post('/api/v1/a2a/reports', createRateLimiter('a2a_reports', 20, 60_000), (req, res) => {
  const body = req.body ?? {};
  const tokenApp = verifyPaquidermusBearerToken(req.headers.authorization);
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  const sourceUri = typeof body.source_uri === 'string' ? body.source_uri.trim() : '';

  if (!A2A_ALLOWED_CATS.has(category as A2AResearchSubmission['category'])) {
    res.status(422).json({
      error: 'Categoría no admitida. Categorías válidas: acopio, albergue, necesidad, organizacion, alerta, via. No se aceptan casos Fase 2.',
    });
    return;
  }
  if (!title || !summary) {
    res.status(422).json({ error: 'Los campos title y summary son obligatorios.' });
    return;
  }

  const urlCheck = validateSafePublicHttpsUrl(sourceUri);
  if (!urlCheck.valid) {
    res.status(422).json({ error: `source_uri inválido: ${urlCheck.reason}` });
    return;
  }

  const confidence =
    body.confidence === 'alta' || body.confidence === 'media' || body.confidence === 'baja'
      ? body.confidence
      : 'media';

  const record = submitA2AReport({
    agent_id: tokenApp?.id || (typeof body.agent_id === 'string' ? body.agent_id : 'agente_sin_token'),
    app_name: tokenApp?.name || (typeof body.app_name === 'string' ? body.app_name : 'Envío A2A en cuarentena'),
    category: category as A2AResearchSubmission['category'],
    title,
    summary,
    province: typeof body.province === 'string' && body.province.trim() ? body.province.trim() : 'Por confirmar',
    city: typeof body.city === 'string' ? body.city.trim() : '',
    address_or_ref: typeof body.address_or_ref === 'string' ? body.address_or_ref : null,
    public_contact: typeof body.public_contact === 'string' ? body.public_contact : null,
    source_uri: sourceUri,
    published_at_utc5:
      typeof body.published_at_utc5 === 'string' && body.published_at_utc5.trim()
        ? body.published_at_utc5.trim()
        : new Date().toISOString(),
    confidence,
    needs_verification: Boolean(body.needs_verification),
    verification_note: typeof body.verification_note === 'string' ? body.verification_note : null,
    authenticated_by_token: Boolean(tokenApp && tokenApp.scopes.includes('a2a:research')),
  });
  if (record === 'not_saved') {
    res.status(503).json({ error: 'No se pudo guardar el reporte, así que no se recibió. Vuelve a intentarlo.' });
    return;
  }

  res.status(201).json({
    report: record,
    human_gate: 'Recibido en status=cuarentena_a2a; requiere verificación humana antes de publicar en canales oficiales.',
  });
});

// ---------------------------------------------------------------------------
// 10. Clean Stack & Licenses Table, ENV Variables Catalog & LEAN Markdown Docs
// ---------------------------------------------------------------------------
app.get('/api/v1/meta/stack', (req, res) => {
  const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
  if (format === 'md' || format === 'markdown') {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(`# Stack Activo y Licencias — ayudaecuador.online\n\n${stackTableToMarkdown()}\n`);
    return;
  }
  if (format === 'csv') {
    const header = ['capa', 'herramienta', 'version', 'licencia', 'url', 'proposito'].map(escapeCsvCell).join(',');
    const rows = ACTIVE_STACK_TABLE.map((r) =>
      [r.layer, r.name, r.version, r.license, r.url, r.purpose].map(escapeCsvCell).join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ayudaecuador-stack-licencias.csv"');
    res.send([header, ...rows].join('\n'));
    return;
  }
  res.json({
    count: ACTIVE_STACK_TABLE.length,
    cleaned_policy: 'Solo dependencias y servicios activos; sin herramientas descartadas ni datos personales.',
    stack: ACTIVE_STACK_TABLE,
  });
});

app.get('/api/v1/meta/env', (_req, res) => {
  res.json({
    count: ENV_VARIABLES_CATALOG.length,
    security_note: 'No se exponen valores ni secretos; solo nombres, ámbitos y explicación de uso.',
    variables: ENV_VARIABLES_CATALOG,
  });
});

const LEAN_DOCS_DIR = path.resolve(__dirname, 'docs', 'lean');
const SAFE_LEAN_FILENAME = /^[a-z0-9][a-z0-9._-]*\.md$/i;

app.get('/api/v1/docs/lean', async (_req, res) => {
  try {
    const entries = await fs.readdir(LEAN_DOCS_DIR, { withFileTypes: true });
    const files: Array<{ filename: string; title: string; bytes: number; lines: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_LEAN_FILENAME.test(entry.name)) continue;
      const fullPath = path.resolve(LEAN_DOCS_DIR, entry.name);
      if (!fullPath.startsWith(LEAN_DOCS_DIR + path.sep)) continue;
      const raw = await fs.readFile(fullPath, 'utf8');
      const firstHeading = raw.split(/\r?\n/).find((l) => l.startsWith('# '))?.replace(/^#\s+/, '').trim();
      files.push({
        filename: entry.name,
        title: firstHeading || entry.name,
        bytes: Buffer.byteLength(raw, 'utf8'),
        lines: raw.split(/\r?\n/).length,
      });
    }
    files.sort((a, b) => a.filename.localeCompare(b.filename));
    res.json({ style: 'nanote-lean-markdown', count: files.length, docs: files });
  } catch {
    res.json({ style: 'nanote-lean-markdown', count: 0, docs: [] });
  }
});

app.get('/api/v1/docs/lean/:filename', async (req, res) => {
  const name = req.params.filename || '';
  if (!SAFE_LEAN_FILENAME.test(name)) {
    res.status(400).json({ error: 'Nombre de documento LEAN no válido.' });
    return;
  }
  const resolved = path.resolve(LEAN_DOCS_DIR, name);
  if (!resolved.startsWith(LEAN_DOCS_DIR + path.sep)) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  try {
    const raw = await fs.readFile(resolved, 'utf8');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(raw);
  } catch {
    res.status(404).json({ error: 'Documento LEAN no encontrado.' });
  }
});

const FULL_DOCS_DIR = path.resolve(__dirname, 'docs', 'full');

app.get('/api/v1/docs/full', async (_req, res) => {
  try {
    const entries = await fs.readdir(FULL_DOCS_DIR, { withFileTypes: true });
    const files: Array<{ filename: string; title: string; bytes: number; lines: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_LEAN_FILENAME.test(entry.name)) continue;
      const fullPath = path.resolve(FULL_DOCS_DIR, entry.name);
      if (!fullPath.startsWith(FULL_DOCS_DIR + path.sep)) continue;
      const raw = await fs.readFile(fullPath, 'utf8');
      const firstHeading = raw.split(/\r?\n/).find((l) => l.startsWith('# '))?.replace(/^#\s+/, '').trim();
      files.push({
        filename: entry.name,
        title: firstHeading || entry.name,
        bytes: Buffer.byteLength(raw, 'utf8'),
        lines: raw.split(/\r?\n/).length,
      });
    }
    files.sort((a, b) => a.filename.localeCompare(b.filename));
    res.json({ style: 'emdash-full-markdown', count: files.length, docs: files });
  } catch {
    res.json({ style: 'emdash-full-markdown', count: 0, docs: [] });
  }
});

app.get('/api/v1/docs/full/:filename', async (req, res) => {
  const name = req.params.filename || '';
  if (!SAFE_LEAN_FILENAME.test(name)) {
    res.status(400).json({ error: 'Nombre de documento completo no válido.' });
    return;
  }
  const resolved = path.resolve(FULL_DOCS_DIR, name);
  if (!resolved.startsWith(FULL_DOCS_DIR + path.sep)) {
    res.status(403).json({ error: 'Acceso denegado.' });
    return;
  }
  try {
    const raw = await fs.readFile(resolved, 'utf8');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(raw);
  } catch {
    res.status(404).json({ error: 'Documento completo no encontrado.' });
  }
});

// ---------------------------------------------------------------------------
// 11. Health Alias (Docker / Baremetal) & Zero-Friction Intake + Curation Queue
// ---------------------------------------------------------------------------
app.get('/api/v1/health', (_req, res) => {
  const status = getPersistenceStatus();
  res.json({
    ok: status === 'ok',
    status,
    service: 'ayudaecuador-backend',
    timezone: 'America/Guayaquil',
    verified_official_centers: PUBLIC_ALL_CENTERS.length,
    active_emergencies: getActiveValidatedEmergencies().length,
    roads_tracked: listInfrastructureReports().length,
    ts: new Date().toISOString(),
  });
});

// Detalle de persistencia solo para el equipo: no expone cifrado ni almacenes en público.
app.get('/api/v1/health/persistence', (req, res) => {
  const actor = resolveActor(req);
  if (!actor.authenticated) {
    res.status(401).json({ error: 'Entra con tu credencial del equipo para ver el detalle de persistencia.' });
    return;
  }
  if (!isTeam(req)) {
    res.status(403).json({ error: 'Tu credencial no tiene permiso para ver el detalle de persistencia.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store, private');
  res.json({
    status: getPersistenceStatus(),
    ...getPersistenceHealth(),
  });
});

const INTAKE_VALID_CATEGORIES = new Set<IntakeCategory>([
  'acopio',
  'albergue',
  'necesidad',
  'organizacion',
  'alerta',
  'via',
]);
const INTAKE_VALID_STATUSES = new Set<IntakeOperationalStatus>([
  'activo',
  'casi_lleno',
  'saturado',
  'cerrado_temporal',
  'reubicado',
]);
const INTAKE_VALID_TIERS = new Set<IntakeVerificationTier>([
  'oficial',
  'centro',
  'medio',
  'ciudadano',
  'por_confirmar',
]);
const INTAKE_CURATOR_ROLES = new Set(['super_admin', 'coordinator', 'official_media', 'field_reporter']);

function validateFlyerDataUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (!/^data:image\/(?:jpeg|jpg|png|webp);base64,[a-zA-Z0-9+/=\r\n]+$/.test(trimmed)) {
    return null;
  }
  if (trimmed.length > 2_000_000) return null; // ~1.5 MB binary max
  return trimmed;
}

function redactPublicContacts(value: string) {
  return redactSensitiveData(value).sanitized
    .replace(/\+\d(?:[\s().-]*\d){7,14}\b/g, '[TELÉFONO REDACTADO]')
    .replace(/(?:\+?593[\s().-]*|\b0)(?:9(?:[\s().-]*\d){8}|[2-7](?:[\s().-]*\d){7})\b/g, '[TELÉFONO REDACTADO]')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[CORREO OMITIDO]');
}

function publicListText(value: string | null): string | null {
  if (!value) return value;
  return redactPublicContacts(value.replace(/(?:https?:\/\/|(?:www\.)?wa\.me\/)\S+/gi, '[ENLACE OMITIDO]'));
}

app.get('/api/public/reviewed', (_req, res) => {
  const { items } = listIntakeItems({ curation_state: 'aprobado', include_discarded: false });
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    generated_at: new Date().toISOString(),
    items: items
      .filter((i) =>
        ((i.category === 'albergue' || i.category === 'acopio') && i.operational_status === 'activo') ||
        (i.category === 'necesidad' && i.operational_status === 'abierta') ||
        (i.category === 'via' && ['cerrada', 'cerrada_total', 'paso_parcial'].includes(i.operational_status))
      )
      .map((i) => {
        const source = i.sources.find(({ url }) => {
          try {
            const parsed = new URL(url);
            if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return false;
            if (/(^|\.)(wa\.me|whatsapp\.com)\.?$/i.test(parsed.hostname)) return false;
            const decoded = decodeURIComponent(url);
            const query = [...parsed.searchParams.values()].join(' ');
            return redactPublicContacts(decoded) === decoded && redactPublicContacts(query) === query;
          } catch {
            return false;
          }
        });
        return {
          id: i.id,
          category: i.category,
          operational_status: i.operational_status,
          curation_state: 'aprobado',
          title: publicListText(i.title),
          summary: publicListText(i.summary),
          city: publicListText(i.city),
          province: publicListText(i.province),
          address_or_ref: publicListText(i.address_or_ref),
          latitude: i.latitude,
          longitude: i.longitude,
          items_or_capacity: publicListText(i.items_or_capacity),
          verification_tier: i.verification_tier,
          last_confirmed_at: i.last_confirmed_at,
          ttl_hours: i.ttl_hours,
          operating_hours: publicListText(i.operating_hours),
          alternate_route: publicListText(i.alternate_route),
          sources: source ? [{ url: source.url }] : [],
          help_types: i.help_types ?? null,
        };
      }),
  });
});

app.get('/api/v1/intake', (req, res) => {
  const flow = typeof req.query.flow === 'string' ? req.query.flow : undefined;
  // Lo que nadie ha revisado puede traer teléfonos y fotos: solo lo ve el equipo
  const team = isTeam(req);
  const curationState = !team ? 'aprobado' : typeof req.query.curation_state === 'string' ? req.query.curation_state : undefined;
  const province = typeof req.query.province === 'string' ? req.query.province : undefined;
  const includeDiscarded = team && (req.query.include_discarded === 'true' || req.query.include_discarded === '1');

  const result = listIntakeItems({
    flow,
    curation_state: curationState,
    province,
    include_discarded: includeDiscarded,
  });

  res.json({
    timezone: 'America/Guayaquil',
    phase2_excluded: true,
    ttl_policy_hours: { vias_y_alertas: 6, necesidades: 12, acopios_y_albergues: 48 },
    ...result,
    items: team
      ? result.items
      : result.items.map((i) => ({ ...i, raw_text: '', ocr_text: null, flyer_image_data_url: null, curator_note: null, idempotency_key: null })),
  });
});

type IntakeCoordinates =
  | { provided: false }
  | { provided: true; latitude: number | null; longitude: number | null }
  | { error: string };

function readIntakeCoordinates(rawLat: unknown, rawLng: unknown): IntakeCoordinates {
  const missing = (value: unknown) => value === undefined || value === null || value === '';
  if (missing(rawLat) && missing(rawLng)) {
    // Ambos en null quitan el punto (edit_fields); si no vienen, no se toca.
    if (rawLat === null && rawLng === null) return { provided: true, latitude: null, longitude: null };
    return { provided: false };
  }
  if (missing(rawLat) || missing(rawLng)) {
    return { error: 'Coordenadas inválidas: envía latitud y longitud dentro de Ecuador.' };
  }
  const latitude = typeof rawLat === 'number' ? rawLat : Number(rawLat);
  const longitude = typeof rawLng === 'number' ? rawLng : Number(rawLng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !(latitude > -5.2 && latitude < 1.8 && longitude > -92.3 && longitude < -75)) {
    return { error: 'Coordenadas inválidas: envía latitud y longitud dentro de Ecuador.' };
  }
  return { provided: true, latitude, longitude };
}

app.post('/api/v1/intake', (req, res) => {
  const body = req.body ?? {};
  const rawInput = typeof body.raw_input === 'string' ? body.raw_input.trim() : '';
  const sourceUrl = typeof body.source_url === 'string' ? body.source_url.trim() : '';
  const ocrText = typeof body.ocr_text === 'string' ? body.ocr_text.trim() : '';
  const flyerDataUrl = validateFlyerDataUrl(body.flyer_image_data_url);

  if (!rawInput && !sourceUrl && !flyerDataUrl && !ocrText) {
    res.status(422).json({
      error: 'Pega al menos un enlace, un texto corto o una foto del flyer. No se exige cédula, RUC ni coordenadas.',
    });
    return;
  }

  if (sourceUrl) {
    const check = validateSafePublicHttpsUrl(sourceUrl);
    if (!check.valid) {
      res.status(422).json({ error: `Enlace inválido: ${check.reason}` });
      return;
    }
  }

  const coords = readIntakeCoordinates(body.latitude, body.longitude);
  if ('error' in coords) {
    res.status(422).json({ error: coords.error });
    return;
  }

  const idemHeader = req.get('Idempotency-Key') || (typeof body.idempotency_key === 'string' ? body.idempotency_key : '');
  const catRaw = typeof body.category === 'string' ? body.category.trim().toLowerCase() : '';
  const dynamicTypeIds = new Set(listEntityTypes().map((t) => t.id));
  if (catRaw && !INTAKE_VALID_CATEGORIES.has(catRaw as IntakeCategory) && !dynamicTypeIds.has(catRaw) && !isKnownCategory(catRaw)) {
    res.status(422).json({ error: `Categoría desconocida «${catRaw}». No se trata como centro de acopio.` });
    return;
  }
  const category =
    catRaw && (INTAKE_VALID_CATEGORIES.has(catRaw as IntakeCategory) || dynamicTypeIds.has(catRaw) || isKnownCategory(catRaw))
      ? (catRaw as IntakeCategory)
      : undefined;

  try {
  const created = createIntakeReport({
    raw_input: rawInput,
    source_url: sourceUrl || null,
    category,
    address_or_ref: typeof body.address_or_ref === 'string' ? body.address_or_ref : null,
    public_contact: typeof body.public_contact === 'string' ? body.public_contact : null,
    province: typeof body.province === 'string' ? body.province : null,
    city: typeof body.city === 'string' ? body.city : null,
    flyer_image_data_url: flyerDataUrl,
    ocr_text: ocrText || null,
    note_tweet: typeof body.note_tweet === 'string' ? body.note_tweet : null,
    idempotency_key: idemHeader || null,
    source_published_at: typeof body.source_published_at === 'string' ? body.source_published_at : null,
    ...(coords.provided ? { latitude: coords.latitude, longitude: coords.longitude } : {}),
  });

  res.status(created.deduplicated ? 200 : 201).json(created);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/intake/:id/action', (req, res) => {
  const body = req.body ?? {};
  const actor = resolveActor(req);
  const actorRole = actor.role;
  const action = typeof body.action === 'string' ? body.action.trim() : '';

  const allowedActions = new Set([
    'confirm_active',
    'approve',
    'mark_needs_verification',
    'update_status',
    'transition_state',
    'merge_into',
    'discard',
    'edit_fields',
  ]);
  if (!allowedActions.has(action)) {
    res.status(422).json({ error: 'Acción de curación no válida.' });
    return;
  }

  const privilegedCuration = new Set(['approve', 'merge_into', 'discard', 'edit_fields', 'update_status', 'transition_state']);
  if (privilegedCuration.has(action) && (!actor.authenticated || !INTAKE_CURATOR_ROLES.has(actorRole))) {
    res.status(actor.authenticated ? 403 : 401).json({
      error: 'Se requiere credencial de curación válida para esta acción. El rol declarado por el cliente no autoriza.',
    });
    return;
  }

  const nextStatusRaw =
    typeof body.target_state === 'string' && body.target_state.trim()
      ? body.target_state.trim()
      : typeof body.operational_status === 'string'
        ? body.operational_status.trim()
        : '';
  const tierRaw = typeof body.verification_tier === 'string' ? body.verification_tier.trim() : '';
  const tier = INTAKE_VALID_TIERS.has(tierRaw as IntakeVerificationTier)
    ? (tierRaw as IntakeVerificationTier)
    : undefined;

  if (typeof body.source_url === 'string' && body.source_url.trim()) {
    const check = validateSafePublicHttpsUrl(body.source_url.trim());
    if (!check.valid) {
      res.status(422).json({ error: `source_url inválido: ${check.reason}` });
      return;
    }
  }

  const coords = readIntakeCoordinates(body.latitude, body.longitude);
  if ('error' in coords) {
    res.status(422).json({ error: coords.error });
    return;
  }

  const outcome = performIntakeAction(req.params.id, {
    action: action as
      | 'confirm_active'
      | 'approve'
      | 'mark_needs_verification'
      | 'update_status'
      | 'transition_state'
      | 'merge_into'
      | 'discard'
      | 'edit_fields',
    actor_role: actorRole,
    operational_status: nextStatusRaw || undefined,
    target_state: nextStatusRaw || undefined,
    verification_tier: tier,
    new_address: typeof body.new_address === 'string' ? body.new_address : undefined,
    alternate_route: typeof body.alternate_route === 'string' ? body.alternate_route : undefined,
    double_confirmed: Boolean(body.double_confirmed),
    province: typeof body.province === 'string' ? body.province : undefined,
    city: typeof body.city === 'string' ? body.city : undefined,
    address_or_ref: typeof body.address_or_ref === 'string' ? body.address_or_ref : undefined,
    public_contact: typeof body.public_contact === 'string' ? body.public_contact : undefined,
    operating_hours: typeof body.operating_hours === 'string' ? body.operating_hours : undefined,
    source_url: typeof body.source_url === 'string' ? body.source_url : undefined,
    source_label: typeof body.source_label === 'string' ? body.source_label : undefined,
    target_code: typeof body.target_code === 'string' ? body.target_code : undefined,
    note: typeof body.note === 'string' ? body.note : undefined,
    ...(coords.provided ? { latitude: coords.latitude, longitude: coords.longitude } : {}),
  });

  if (outcome.error) {
    res.status(outcome.requires_double_confirm ? 409 : 422).json({
      error: outcome.error,
      requires_double_confirm: Boolean(outcome.requires_double_confirm),
      impact_preview: outcome.impact_preview || null,
    });
    return;
  }

  res.json(outcome);
});

// ---------------------------------------------------------------------------
// 13. Adaptive Ontology, Configurable Operational Types, Impact Graph,
//     auto-ontology-mcp (allow-listed read tools) & Atlas External Connector
// ---------------------------------------------------------------------------
function toAtlasPublicItems(): AtlasPublicItem[] {
  return getPublicIntakeForFeeds().map((i) => ({
    code: i.code,
    category: i.category,
    title: i.title,
    province: i.province,
    city: i.city,
    address_or_ref: i.address_or_ref,
    alternate_route: i.alternate_route,
    operational_status: i.operational_status,
    verification_tier: i.verification_tier,
    last_confirmed_at: i.last_confirmed_at,
    flow: i.flow,
  }));
}

app.post('/api/v1/auth/curator-session', (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const role = token ? resolveRoleFromToken(token) : null;
  if (!role) {
    res.status(401).json({ error: 'Esa credencial no es válida.' });
    return;
  }
  const cookieSet = issueCuratorSessionCookie(res, role, token);
  res.json({ ok: true, role, cookie: cookieSet, source: cookieSet ? 'cookie' : 'bearer_only' });
});

app.post('/api/v1/auth/logout', async (req, res) => {
  const { source } = resolveActor(req);
  clearCuratorSessionCookie(res);
  res.json({ ok: true, logout_url: source === 'sso' ? await ssoLogoutUrl() : null });
});

app.get('/api/v1/auth/me', (req, res) => {
  const actor = resolveActor(req);
  res.json({ role: actor.role, authenticated: actor.authenticated, source: actor.source, name: actor.name ?? null, sso: ssoConfigured(), centers: centersOf(actor) });
});

app.get('/api/v1/ontology/schema', (_req, res) => {
  const items = listIntakeItems({ include_discarded: true }).items;
  const verification = verifyOntologyEdgesAgainstData(items);
  res.json({
    types: listEntityTypes(),
    candidate_types: getCandidateTypes(),
    versions: listOntologyVersions(),
    edges: listOntologyEdges(),
    relations: Array.from(ALLOWED_RELATIONS),
    connectors: getExternalConnectorsStatus(),
    verification,
  });
});

app.get('/api/v1/ontology/versions', (_req, res) => {
  res.json(listOntologyVersions());
});

app.post('/api/v1/ontology/versions/publish', (req, res) => {
  if (!requireOntologyAdmin(req, res)) return;
  const published = publishOntologyCandidate();
  if (published === 'not_saved') {
    notSaved(res);
    return;
  }
  res.json({
    idempotent: published.idempotent,
    version: published.version.version,
    content_hash: published.version.content_hash,
    types: listEntityTypes(),
    versions: listOntologyVersions(),
  });
});

app.get('/api/v1/ontology/export.json', (_req, res) => {
  res.json(exportOntologyJson());
});

app.get('/api/v1/ontology/graph.mmd', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(exportOntologyMermaid());
});

app.post('/api/v1/ontology/types', (req, res) => {
  if (!requireOntologyAdmin(req, res)) return;
  const body = req.body ?? {};
  try {
    const saved = upsertEntityType(body as OntologyEntityTypeDef);
    if (saved === 'not_saved') {
      notSaved(res);
      return;
    }
    res.status(201).json({
      type: saved,
      candidate: true,
      types: listEntityTypes(),
      candidate_types: getCandidateTypes(),
      versions: listOntologyVersions(),
    });
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/ontology/edges', (req, res) => {
  if (!requireCurator(req, res)) return;
  const body = req.body ?? {};
  try {
    const edge = addOntologyEdge({
      from_code: String(body.from_code || ''),
      to_code: String(body.to_code || ''),
      relation: String(body.relation || 'conecta_a') as OntologyRelation,
      source: 'curador',
      verified_by_human: true,
      note: typeof body.note === 'string' ? body.note : null,
    });
    if (edge === 'not_saved') {
      notSaved(res);
      return;
    }
    res.status(201).json({ edge, edges: listOntologyEdges() });
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/ontology/edges/:edgeId/verify', (req, res) => {
  if (!requireCurator(req, res)) return;
  try {
    const edge = confirmOntologyEdgeByHuman(req.params.edgeId);
    if (!edge) {
      res.status(404).json({ error: 'Relación no encontrada.' });
      return;
    }
    if (edge === 'not_saved') {
      notSaved(res);
      return;
    }
    res.json({ edge, edges: listOntologyEdges() });
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.delete('/api/v1/ontology/edges/:edgeId', (req, res) => {
  if (!requireCurator(req, res)) return;
  const removed = deleteOntologyEdge(req.params.edgeId);
  if (removed === 'not_saved') {
    notSaved(res);
    return;
  }
  if (!removed) {
    res.status(404).json({ error: 'Relación no encontrada.' });
    return;
  }
  res.json({ deleted: true, edges: listOntologyEdges() });
});

app.post('/api/v1/ontology/impact-preview', (req, res) => {
  const itemId = typeof req.body?.item_id === 'string' ? req.body.item_id.trim() : '';
  const targetState = typeof req.body?.target_state === 'string' ? req.body.target_state.trim() : '';
  if (!itemId || !targetState) {
    res.status(422).json({ error: 'item_id y target_state son obligatorios.' });
    return;
  }
  const preview = previewIntakeTransitionImpact(itemId, targetState);
  if (!preview) {
    res.status(404).json({ error: 'Registro no encontrado.' });
    return;
  }
  res.json({ impact_preview: preview });
});

app.get('/api/v1/ontology/mcp/status', (_req, res) => {
  res.json(getExternalConnectorsStatus().auto_ontology_mcp);
});

app.post('/api/v1/ontology/mcp/query', async (req, res) => {
  const toolRaw = typeof req.body?.tool === 'string' ? req.body.tool.trim() : 'search_terms';
  if (!AUTO_ONTOLOGY_ALLOWED_TOOLS.has(toolRaw as AllowedMcpTool)) {
    res.status(422).json({
      error: `Herramienta MCP no permitida. Permitidas: ${Array.from(AUTO_ONTOLOGY_ALLOWED_TOOLS).join(', ')}.`,
    });
    return;
  }
  const args = req.body?.arguments && typeof req.body.arguments === 'object'
    ? (req.body.arguments as Record<string, unknown>)
    : {};
  try {
    const out = await queryAutoOntologyMcp(toolRaw as AllowedMcpTool, args, validateSafeExternalUrlWithDns);
    res.json(out);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.get('/api/v1/ontology/atlas/status', (_req, res) => {
  res.json(getExternalConnectorsStatus().atlas);
});

app.post('/api/v1/ontology/atlas/sync', async (req, res) => {
  if (!requireCurator(req, res)) return;
  const publicItems = getPublicIntakeForFeeds();
  const result = await syncGraphToAtlas(publicItems, validateSafeExternalUrlWithDns);
  res.status(result.ok ? 200 : 502).json(result);
});

app.get('/api/v1/atlas/ontology', (_req, res) => {
  res.json(getAtlasOntologyDocument());
});

app.get('/api/v1/atlas/objects/:type', (req, res) => {
  const listed = listAtlasObjects(req.params.type, req.query as Record<string, unknown>, toAtlasPublicItems());
  if ('error' in listed) {
    res.status(422).json(listed);
    return;
  }
  res.json({ ...listed, phase2_excluded: true, source: 'atlas_local' });
});

app.get('/api/v1/atlas/objects/:type/:id', (req, res) => {
  const obj = getAtlasObject(req.params.type, req.params.id, toAtlasPublicItems());
  if (!obj) {
    res.status(404).json({ error: 'Objeto Atlas no encontrado o no publicado.' });
    return;
  }
  res.json({ object: obj, phase2_excluded: true });
});

app.get('/api/v1/atlas/objects/:type/:id/links/:linkName', (req, res) => {
  const linked = listAtlasLinks(req.params.type, req.params.id, req.params.linkName, toAtlasPublicItems());
  if ('error' in linked) {
    res.status(linked.status).json({ error: linked.error });
    return;
  }
  res.json({ ...linked, phase2_excluded: true });
});

app.get('/api/v1/atlas/links/:name', (req, res) => {
  const approved = toAtlasPublicItems();
  const type = typeof req.query.type === 'string' ? req.query.type : 'Centro';
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (!id) {
    res.status(422).json({ error: 'Indica ?id=CODIGO del objeto origen.' });
    return;
  }
  const linked = listAtlasLinks(type, id, req.params.name, approved);
  if ('error' in linked) {
    res.status(linked.status).json({ error: linked.error });
    return;
  }
  res.json({ ...linked, phase2_excluded: true });
});

app.post('/api/v1/atlas/objectSets/load', (req, res) => {
  const loaded = loadAtlasObjectSet(req.body ?? {}, toAtlasPublicItems());
  res.json({ ...loaded, phase2_excluded: true, source: 'atlas_local' });
});

app.get('/api/v1/atlas/sync-runs', (_req, res) => {
  res.json({ runs: listAtlasSyncRuns(), phase2_excluded: true });
});

// Dynamic cross-ontology report aggregation (Fase 1 only, zero PII, zero Fase 2)
function buildOntologyReportSummary() {
  const types = listEntityTypes();
  const edges = listOntologyEdges();
  const { items } = listIntakeItems({ include_discarded: false });

  const byType = types.map((t) => {
    const matching = items.filter((it) => it.category === t.id);
    const stateCounts: Record<string, number> = {};
    for (const s of t.states) stateCounts[s.id] = 0;
    let staleCount = 0;
    let criticalCount = 0;
    const provCounts: Record<string, number> = {};

    for (const it of matching) {
      stateCounts[it.operational_status] = (stateCounts[it.operational_status] || 0) + 1;
      if (it.is_stale) staleCount += 1;
      const stDef = t.states.find((s) => s.id === it.operational_status);
      if (stDef?.tone === 'critical') criticalCount += 1;
      const prov = it.province || 'Por confirmar';
      provCounts[prov] = (provCounts[prov] || 0) + 1;
    }

    return {
      id: t.id,
      label: t.label,
      flow: t.flow,
      default_severity: t.default_severity,
      default_ttl_hours: t.default_ttl_hours,
      is_builtin: t.is_builtin,
      total: matching.length,
      stale_count: staleCount,
      critical_count: criticalCount,
      states: t.states.map((s) => ({
        id: s.id,
        label: s.label,
        tone: s.tone,
        count: stateCounts[s.id] || 0,
      })),
      provinces: Object.entries(provCounts)
        .map(([province, count]) => ({ province, count }))
        .sort((a, b) => b.count - a.count),
    };
  });

  // Cross-province matrix unifying intake items + verified official centers
  const provinceMap = new Map<
    string,
    { province: string; intake_total: number; verified_centers: number; critical_items: number; stale_items: number; linked_edges: number; by_type: Record<string, number> }
  >();
  const ensureProv = (prov: string) => {
    const key = (prov || 'Por confirmar').trim() || 'Por confirmar';
    let entry = provinceMap.get(key);
    if (!entry) {
      entry = { province: key, intake_total: 0, verified_centers: 0, critical_items: 0, stale_items: 0, linked_edges: 0, by_type: {} };
      provinceMap.set(key, entry);
    }
    return entry;
  };

  for (const it of items) {
    const p = ensureProv(it.province);
    p.intake_total += 1;
    p.by_type[it.category] = (p.by_type[it.category] || 0) + 1;
    if (it.is_stale) p.stale_items += 1;
    const tDef = types.find((t) => t.id === it.category);
    const stDef = tDef?.states.find((s) => s.id === it.operational_status);
    if (stDef?.tone === 'critical') p.critical_items += 1;
  }

  for (const c of PUBLIC_ALL_CENTERS) {
    const p = ensureProv(c.province);
    p.verified_centers += 1;
  }

  const codeToProv = new Map<string, string>();
  for (const it of items) codeToProv.set(it.code, it.province || 'Por confirmar');
  for (const ed of edges) {
    const prov = codeToProv.get(ed.from_code) || codeToProv.get(ed.to_code);
    if (prov) ensureProv(prov).linked_edges += 1;
  }

  const provinces = Array.from(provinceMap.values()).sort(
    (a, b) => b.critical_items - a.critical_items || (b.intake_total + b.verified_centers) - (a.intake_total + a.verified_centers)
  );

  const edgeByRelation: Record<string, number> = {};
  for (const ed of edges) {
    edgeByRelation[ed.relation] = (edgeByRelation[ed.relation] || 0) + 1;
  }

  return {
    generated_at: new Date().toISOString(),
    phase2_excluded: true,
    totals: {
      entity_types: types.length,
      custom_types: types.filter((t) => !t.is_builtin).length,
      intake_items: items.length,
      verified_centers: PUBLIC_ALL_CENTERS.length,
      edges: edges.length,
      stale_items: items.filter((i) => i.is_stale).length,
      critical_items: byType.reduce((sum, t) => sum + t.critical_count, 0),
    },
    by_type: byType,
    provinces,
    edge_by_relation: edgeByRelation,
    ai_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}

app.get('/api/v1/ontology/reports/summary', (_req, res) => {
  res.json(buildOntologyReportSummary());
});

app.post('/api/v1/ontology/reports/ai-plan', async (req, res) => {
  const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim().slice(0, 400) : '';
  const summary = buildOntologyReportSummary();

  const budget = checkAiBudget('medio');
  if (!budget.allowed) {
    res.status(429).json({
      error: `Cuota IA alcanzada temporalmente (${budget.reason}). La vista determinista sigue operativa.`,
      ai_budget: getAiBudgetSnapshot(),
    });
    return;
  }

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    res.status(503).json({
      error: 'GEMINI_API_KEY no está configurada en el servidor. Configúrala en Settings > Secrets o .env para activar la autogestión IA.',
    });
    return;
  }

  const startedAt = Date.now();
  try {
    recordAiCallUsed();
    const compactContext = {
      totals: summary.totals,
      types: summary.by_type.map((t) => ({
        id: t.id,
        label: t.label,
        flow: t.flow,
        severity: t.default_severity,
        total: t.total,
        critical: t.critical_count,
        stale: t.stale_count,
        states: t.states.filter((s) => s.count > 0).map((s) => `${s.id}:${s.count}`),
      })),
      top_provinces: summary.provinces.slice(0, 10).map((p) => ({
        province: p.province,
        intake: p.intake_total,
        verified_centers: p.verified_centers,
        critical: p.critical_items,
        stale: p.stale_items,
        edges: p.linked_edges,
      })),
      edge_by_relation: summary.edge_by_relation,
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Eres el planificador operativo de reportes de ayudaecuador.online (estándar COE/OCHA). Responde SOLO en español claro y conciso. Nunca inventes números ni nombres propios que no estén en los datos agregados. Nunca menciones Fase 2 ni datos personales. Tu trabajo es adaptar automáticamente el panel de reportes según la ontología real y la meta del coordinador.',
      input: JSON.stringify({
        goal: goal || 'Generar el mejor tablero operativo priorizando riesgos críticos, datos vencidos y cobertura provincial.',
        aggregated_phase1_snapshot: compactContext,
      }),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            report_title: { type: 'string', description: 'Título breve y claro del reporte recomendado.' },
            executive_summary: { type: 'string', description: 'Resumen ejecutivo en 2 a 3 oraciones basadas estrictamente en los conteos.' },
            recommended_focus_type: { type: 'string', description: 'id del tipo ontológico prioritario o "all".' },
            recommended_focus_province: { type: 'string', description: 'Nombre exacto de la provincia prioritaria o cadena vacía para todo el país.' },
            recommended_widgets: {
              type: 'array',
              items: { type: 'string' },
              description: 'Subconjunto ordenado de: kpi_strip, status_matrix, province_coverage, freshness_health, dependency_risks, social_feed.',
            },
            key_alerts: {
              type: 'array',
              items: { type: 'string' },
              description: 'Hasta 4 alertas puntuales basadas en los conteos reales.',
            },
            next_actions: {
              type: 'array',
              items: { type: 'string' },
              description: 'Hasta 4 acciones sugeridas para coordinadores humanos (nunca auto-aprobar).',
            },
            lnd_summary_block: { type: 'string', description: 'Bloque @stat resumido en formato LANDDY .lnd sin datos personales.' },
          },
          required: [
            'report_title',
            'executive_summary',
            'recommended_focus_type',
            'recommended_focus_province',
            'recommended_widgets',
            'key_alerts',
            'next_actions',
            'lnd_summary_block',
          ],
        },
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawJson = interaction.output_text?.trim() || '{}';
    const plan = JSON.parse(rawJson);
    res.json({
      ok: true,
      model: 'gemini-helium',
      latency_ms: Date.now() - startedAt,
      plan,
      snapshot_generated_at: summary.generated_at,
      ai_budget: getAiBudgetSnapshot(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error llamando a Gemini Interactions API.';
    res.status(502).json({
      error: `No se pudo generar el plan con IA: ${message}`,
      ai_budget: getAiBudgetSnapshot(),
    });
  }
});

// ---------------------------------------------------------------------------
// 11. Offline/Mesh Ed25519 UCAN Capabilities & redir.page Branded QR Proxy
//     - ucan1 tokens (storacha/ucanto-inspired) validate identity, packages,
//       pets, protected Phase 2 cases, and access permissions offline/mesh.
//     - redir.page branded domain & short links are STRICTLY Fase 1 only.
// ---------------------------------------------------------------------------
const UCAN_VALID_SHORT_KINDS = new Set(['center', 'donation_lot', 'source_verification']);

app.get('/api/v1/ucan/node', (_req, res) => {
  res.json({
    node: getNodeIdentity(),
    recent_issued: listIssuedSummaries().slice(0, 30),
    revocations: listRevocations().slice(0, 50),
  });
});

app.post('/api/v1/ucan/principal', (req, res) => {
  const label = typeof req.body?.label === 'string' ? req.body.label : 'Nodo de campo';
  res.status(201).json(createMeshPrincipal(label));
});

app.post('/api/v1/ucan/issue', (req, res) => {
  const body = req.body ?? {};
  const parentToken = typeof body.parent_token === 'string' ? body.parent_token.trim() : '';

  // The node only signs without a credential when it narrows a token it issued itself.
  // A caller delegating with its own seed signs with its own key, so it needs no credential.
  const callerSigns = typeof body.issuer_private_seed_b64url === 'string' && body.issuer_private_seed_b64url.trim() !== '';
  const canDelegate =
    parentToken !== '' &&
    (callerSigns || verifyCapabilityToken(parentToken).payload?.iss === getNodeIdentity().did);
  if (
    !canDelegate &&
    !requireRole(
      req,
      res,
      INTAKE_CURATOR_ROLES,
      'Tu credencial no permite emitir un token raíz. Pega un token padre para delegar permisos atenuados.'
    )
  ) {
    return;
  }

  const abilityRaw = typeof body.ability_can === 'string' ? body.ability_can.trim() : '';
  if (!ALLOWED_ABILITIES.has(abilityRaw as UcanAbility)) {
    res.status(422).json({ error: 'Capacidad UCAN no válida.' });
    return;
  }

  const resourceWith = typeof body.resource_with === 'string' ? body.resource_with.trim() : '';
  if (!resourceWith) {
    res.status(422).json({ error: 'Especifica el identificador de recurso (ej. ayudaec:lot:LOT-101).' });
    return;
  }

  try {
    const issued = issueCapabilityToken({
      audience_did: typeof body.audience_did === 'string' ? body.audience_did : undefined,
      resource_with: resourceWith,
      ability_can: abilityRaw as UcanAbility,
      ttl_hours: body.ttl_hours !== undefined ? Number(body.ttl_hours) : 24,
      label: typeof body.label === 'string' ? body.label : undefined,
      facts: body.facts && typeof body.facts === 'object' ? (body.facts as Record<string, unknown>) : undefined,
      parent_token: parentToken || undefined,
      issuer_private_seed_b64url:
        typeof body.issuer_private_seed_b64url === 'string' ? body.issuer_private_seed_b64url : undefined,
    });
    res.status(201).json(issued);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/ucan/verify', (req, res) => {
  const body = req.body ?? {};
  const token = typeof body.token === 'string' ? body.token : '';
  const requiredCanRaw = typeof body.required_can === 'string' ? body.required_can.trim() : '';
  const requiredCan =
    requiredCanRaw && ALLOWED_ABILITIES.has(requiredCanRaw as UcanAbility)
      ? (requiredCanRaw as UcanAbility)
      : undefined;
  const requiredWith = typeof body.required_with === 'string' ? body.required_with.trim() : undefined;

  const result = verifyCapabilityToken(token, requiredCan, requiredWith);
  res.json(result);
});

app.post('/api/v1/ucan/revoke', (req, res) => {
  const body = req.body ?? {};
  const actor = requireRole(
    req,
    res,
    INTAKE_CURATOR_ROLES,
    'Solo roles de curación/coordinación pueden revocar tokens en la lista CRL.'
  );
  if (!actor) return;
  const actorRole = actor.role;
  const target = typeof body.target === 'string' ? body.target : '';
  const reason = typeof body.reason === 'string' ? body.reason : 'Revocado por verificación';
  try {
    const entry = revokeCapability(target, reason, actorRole);
    res.json({ revoked: true, entry });
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.get('/api/v1/ucan/mesh-bundle', (_req, res) => {
  const bundle = exportMeshBundle();
  res.setHeader('Cache-Control', 'no-store');
  res.json(bundle);
});

app.post('/api/v1/ucan/mesh-sync', (req, res) => {
  try {
    const result = importMeshBundle(req.body);
    res.json(result);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.get('/api/v1/ucan/qr.svg', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token || !token.startsWith('ucan1.')) {
    res.status(422).type('text/plain').send('Token ucan1 requerido.');
    return;
  }
  try {
    const svg = await generateQrSvgLocal(token, 260);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(svg);
  } catch (err) {
    res.status(422).type('text/plain').send((err as Error).message);
  }
});

app.get('/api/v1/redir/status', (_req, res) => {
  res.json(getRedirPageStatus());
});

app.post('/api/v1/redir/branded-domain', async (req, res) => {
  const body = req.body ?? {};
  const actor = requireRole(
    req,
    res,
    INTAKE_CURATOR_ROLES,
    'Solo Coordinador o Super Admin puede registrar o validar un dominio de marca en redir.page.'
  );
  if (!actor) return;
  const domain = typeof body.domain === 'string' ? body.domain : '';
  try {
    const outcome = await createBrandedDomainProxy(domain, validateSafeExternalUrlWithDns);
    res.status(outcome.ok ? 200 : 502).json(outcome);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/redir/custom-link', async (req, res) => {
  const body = req.body ?? {};
  const actorRole = resolveActor(req).role;
  const kindRaw = typeof body.kind === 'string' ? body.kind.trim() : 'center';
  if (!UCAN_VALID_SHORT_KINDS.has(kindRaw)) {
    res.status(422).json({
      error: 'Tipo inválido. Permitidos en redir.page: center, donation_lot, source_verification (Fase 1).',
    });
    return;
  }

  const targetKey = typeof body.target_key === 'string' ? body.target_key.trim() : '';
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const canonicalPath = typeof body.canonical_path === 'string' ? body.canonical_path.trim() : '';
  const customSlug = typeof body.custom_slug === 'string' ? body.custom_slug.trim() : undefined;

  if (!targetKey || !canonicalPath) {
    res.status(422).json({ error: 'target_key y canonical_path son obligatorios.' });
    return;
  }

  try {
    const result = await createCustomRedirLink(
      {
        kind: kindRaw as 'center' | 'donation_lot' | 'source_verification',
        target_key: targetKey,
        label: label || targetKey,
        canonical_path: canonicalPath,
        custom_slug: customSlug,
        actor_role: actorRole,
      },
      req,
      validateSafeExternalUrlWithDns
    );
    res.status(201).json(result);
  } catch (err) {
    const message = (err as Error).message;
    const isPrivacyBlock = /LOPDP|Fase 2|Phase 2/i.test(message);
    res.status(isPrivacyBlock ? 403 : 422).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// 12. Federated COE/OCHA Architecture (5 Layers)
//     MAIN Authority, cPanel Semi-Offline Subnodes, Python A2A Quarantine,
//     Edge Radio/SMS/LoRa Codec, Last-Mile Hash-Chained QR Custody.
// ---------------------------------------------------------------------------
const FEDERATED_ROLE_MAP: Record<string, FederatedRole> = {
  super_admin: 'super_admin',
  center_admin: 'center_admin',
  coordinator: 'coordinator',
  official_media: 'coordinator',
  reporter: 'reporter',
  field_reporter: 'reporter',
  verified_family: 'verified_family',
  public_user: 'public_user',
  public: 'public_user',
};

const FEDERATED_VALID_CUSTODY = new Set<CustodyStatus>([
  'created',
  'packed',
  'in_transit',
  'arrived_center',
  'delivered_verified',
  'disputed',
  'revoked',
]);

const FEDERATED_BLUEPRINTS: Record<string, { file: string; mime: string }> = {
  'schema_mariadb.sql': { file: 'portable/cpanel-laravel/schema_mariadb.sql', mime: 'text/plain; charset=utf-8' },
  'DeltaSyncController.php': { file: 'portable/cpanel-laravel/DeltaSyncController.php', mime: 'text/plain; charset=utf-8' },
  'env.subnode.example': { file: 'portable/cpanel-laravel/env.subnode.example', mime: 'text/plain; charset=utf-8' },
  '11-arquitectura-federada-coe.md': { file: 'docs/lean/11-arquitectura-federada-coe.md', mime: 'text/markdown; charset=utf-8' },
};

function mapFederatedRole(raw: unknown): FederatedRole {
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : 'public';
  return FEDERATED_ROLE_MAP[key] || 'public_user';
}

const FEDERATED_ROLE_RANK: Record<FederatedRole, number> = {
  public_user: 0,
  verified_family: 1,
  reporter: 1,
  center_admin: 2,
  coordinator: 3,
  super_admin: 4,
};

/** A relayed event keeps its declared role only up to the role of the credential that sends it. */
function capFederatedRole(declared: FederatedRole, credential: FederatedRole): FederatedRole {
  return FEDERATED_ROLE_RANK[declared] <= FEDERATED_ROLE_RANK[credential] ? declared : credential;
}

const CUSTODY_OPERATOR_ROLES = new Set([...CENTER_OPERATION_ROLES, 'field_reporter']);
const CUSTODY_FORBIDDEN_MESSAGE =
  'Solo Coordinador, Admin de Centro, Reportero, Medio verificado o Super Admin pueden operar la custodia QR.';

app.get('/api/v1/federated/topology', (_req, res) => {
  res.json(getFederatedTopologySnapshot());
});

app.get('/api/v1/federated/state', (req, res) => {
  const state = getFederatedOperationalState();
  // Un nodo sin credencial puede enviar avisos: el público no los ve hasta que el equipo actúe
  res.json(hasRole(req, CENTER_TEAM) ? state : { ...state, entity_states: [], resolution_log: [] });
});

app.post('/api/v1/federated/deltas/sync', (req, res) => {
  const body = req.body ?? {};
  const rawEvents = Array.isArray(body.events) ? body.events : body.event ? [body.event] : [];
  if (rawEvents.length === 0) {
    res.status(422).json({ error: 'Envía events[] con al menos un delta para sincronizar.' });
    return;
  }
  const credentialRole = mapFederatedRole(resolveActor(req).role);
  const normalized: SyncDeltaEvent[] = rawEvents.map((e: Record<string, unknown>) => ({
    event_id: String(e?.event_id || ''),
    idempotency_key: String(e?.idempotency_key || ''),
    origin_node_id: String(e?.origin_node_id || 'unknown'),
    origin_layer:
      e?.origin_layer === 'main' ||
      e?.origin_layer === 'cpanel_subnode' ||
      e?.origin_layer === 'python_bridge' ||
      e?.origin_layer === 'edge_radio'
        ? e.origin_layer
        : 'edge_radio',
    hlc: {
      wall_ms: Number((e?.hlc as Record<string, unknown> | undefined)?.wall_ms) || Date.now(),
      logical: Number((e?.hlc as Record<string, unknown> | undefined)?.logical) || 0,
      node_id: String(
        (e?.hlc as Record<string, unknown> | undefined)?.node_id || e?.origin_node_id || 'unknown'
      ),
    },
    entity_type:
      e?.entity_type === 'center' ||
      e?.entity_type === 'incident' ||
      e?.entity_type === 'identity' ||
      e?.entity_type === 'custody_lot' ||
      e?.entity_type === 'alert'
        ? e.entity_type
        : 'incident',
    entity_id: String(e?.entity_id || ''),
    prev_state: String(e?.prev_state || 'unknown'),
    next_state: String(e?.next_state || 'updated'),
    actor_did: String(e?.actor_did || 'did:key:anonymous'),
    actor_role: capFederatedRole(mapFederatedRole(e?.actor_role), credentialRole),
    human_signed: Boolean(e?.human_signed),
    reason: String(e?.reason || ''),
    payload_hash: String(e?.payload_hash || ''),
  }));

  const { summary, saved } = processDeltaBatch(normalized);
  if (!saved) {
    res.status(503).json({ error: 'No se pudieron guardar los eventos. Reenvía el mismo lote con las mismas claves: no se duplicará.' });
    return;
  }
  res.json(summary);
});

app.post('/api/v1/federated/triage/classify', (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
  if (!text) {
    res.status(422).json({ error: 'Ingresa la descripción del incidente o necesidad.' });
    return;
  }
  res.json(classifySeverityTriage({ text, category }));
});

app.post('/api/v1/federated/edge/encode', (req, res) => {
  const body = req.body ?? {};
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  if (!summary) {
    res.status(422).json({ error: 'Ingresa un resumen corto para codificar la trama.' });
    return;
  }
  const encoded = encodeRadioFrame({
    priority: (Math.min(Math.max(Number(body.priority) || 3, 1), 5) as 1 | 2 | 3 | 4 | 5),
    type: typeof body.type === 'string' ? body.type : 'insumos',
    province_code: typeof body.province_code === 'string' ? body.province_code : 'EC',
    node_short: typeof body.node_short === 'string' ? body.node_short : 'edge1',
    ttl_minutes: Number(body.ttl_minutes) || 120,
    summary,
  });
  res.json(encoded);
});

app.post('/api/v1/federated/edge/decode', (req, res) => {
  const frame = typeof req.body?.frame === 'string' ? req.body.frame : '';
  res.json(decodeRadioFrame(frame));
});

app.get('/api/v1/federated/edge-pack/:province', (req, res) => {
  const target = decodeURIComponent(req.params.province || '').trim().toLowerCase();
  const matching = PUBLIC_ALL_CENTERS.filter(
    (c) => target === 'all' || target === 'nacional' || c.province.toLowerCase().includes(target)
  );
  // Minimal jurisdiction-sliced offline index (zero personal phones/emails)
  const items = matching.map((c) => ({
    id: c.slug.replace(/[^a-z0-9-_]/gi, '-'),
    n: c.name.slice(0, 64),
    p: c.province,
    c: c.canton,
    s: c.operational_status,
    v: c.verification_tier || 'oficial',
    t: c.last_confirmed_at || new Date().toISOString(),
  }));
  const raw = JSON.stringify(items);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    format: 'ayudaec-edge-pack/v1',
    province_filter: req.params.province,
    generated_at_ec: `${new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().slice(0, 19)}-05:00`,
    count: items.length,
    payload_bytes: Buffer.byteLength(raw, 'utf8'),
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    items,
  });
});

app.post('/api/v1/federated/custody/create', async (req, res) => {
  const actor = requireRole(req, res, CUSTODY_OPERATOR_ROLES, CUSTODY_FORBIDDEN_MESSAGE);
  if (!actor) return;
  const actorRole = mapFederatedRole(actor.role);
  const body = req.body ?? {};
  const cargo = typeof body.cargo_summary === 'string' ? body.cargo_summary.trim() : '';
  const origin = typeof body.origin_center === 'string' ? body.origin_center.trim() : '';
  const dest = typeof body.destination_center === 'string' ? body.destination_center.trim() : '';
  if (!cargo || !origin || !dest) {
    res.status(422).json({ error: 'cargo_summary, origin_center y destination_center son obligatorios.' });
    return;
  }
  try {
    const created = await createCustodyLot({
      cargo_summary: cargo,
      origin_center: origin,
      destination_center: dest,
      actor_role: actorRole,
      actor_id: typeof body.actor_id === 'string' ? body.actor_id.trim() : actorRole,
    });
    if (created === 'not_saved') {
      res.status(503).json({ error: 'No se pudo guardar la carga, así que no se registró. Vuelve a intentarlo.' });
      return;
    }
    res.status(201).json(created);
  } catch (err) {
    res.status(422).json({ error: (err as Error).message });
  }
});

app.post('/api/v1/federated/custody/:lotId/transition', (req, res) => {
  const actor = requireRole(req, res, CUSTODY_OPERATOR_ROLES, CUSTODY_FORBIDDEN_MESSAGE);
  if (!actor) return;
  const body = req.body ?? {};
  const nextRaw = typeof body.next_status === 'string' ? body.next_status.trim() : '';
  if (!FEDERATED_VALID_CUSTODY.has(nextRaw as CustodyStatus)) {
    res.status(422).json({ error: 'Estado de custodia inválido.' });
    return;
  }
  try {
    const lot = transitionCustodyLot({
      lot_id: req.params.lotId,
      next_status: nextRaw as CustodyStatus,
      actor_role: mapFederatedRole(actor.role),
      actor_id: typeof body.actor_id === 'string' ? body.actor_id.trim() : 'operador',
      location_label: typeof body.location_label === 'string' ? body.location_label.trim() : '',
      note: typeof body.note === 'string' ? body.note.trim() : '',
    });
    if (lot === 'not_saved') {
      res.status(503).json({ error: 'No se pudo guardar el cambio. La carga sigue como estaba. Vuelve a intentarlo.' });
      return;
    }
    res.json({ lot });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(/no autorizado/i.test(msg) ? 403 : 422).json({ error: msg });
  }
});

app.get('/api/v1/federated/blueprints/:name', async (req, res) => {
  const entry = FEDERATED_BLUEPRINTS[req.params.name];
  if (!entry) {
    res.status(404).json({ error: 'Blueprint no encontrado.' });
    return;
  }
  const baseDir = path.resolve(__dirname);
  const resolved = path.resolve(baseDir, entry.file);
  if (!resolved.startsWith(baseDir + path.sep)) {
    res.status(403).json({ error: 'Ruta denegada.' });
    return;
  }
  try {
    const content = await fs.readFile(resolved, 'utf8');
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('Cache-Control', 'no-cache');
    res.send(content);
  } catch {
    res.status(404).json({ error: 'Archivo blueprint no disponible.' });
  }
});

async function startServer() {
  const port = resolveServerPort();

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(serveWebFiles(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else if (process.env.NODE_ENV === 'test') {
    app.get('*', (_req, res) => {
      res.status(404).json({ error: 'Ruta no encontrada en modo prueba API.' });
    });
  } else {
    const hmrEnabled = process.env.DISABLE_HMR !== 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrEnabled,
        ws: hmrEnabled ? undefined : false,
      },
      appType: 'spa',
    });
    if (!hmrEnabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patched = transformed.code
            .replaceAll(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: skip WebSocket connection */'
            )
            .replaceAll(
              'await wsTransport.connect(handlers);',
              '/* HMR disabled */'
            )
            .replaceAll(
              'wsTransport.send(data);',
              '/* HMR disabled */'
            );
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
    if (!encryptionEnabled) {
      console.warn('[cifrado] Falta LOPDP_HMAC_KEY: los pedidos de ayuda se guardan SIN cifrar. Genera una con: openssl rand -hex 32');
      return;
    }
    // Se espera a que la versión nueva quede en firme: la anterior no sabe leer lo cifrado.
    setTimeout(() => {
      const stores = sealPersisted();
      if (stores > 0) console.log(`[cifrado] ${stores} almacenes quedaron cifrados.`);
      privateFiles.sealExisting().then(
        (n) => n > 0 && console.log(`[cifrado] ${n} archivos antiguos quedaron cifrados.`),
        (err: Error) => console.error('[cifrado]', err.message),
      );
    }, SEAL_DELAY_MS).unref();
  });
}

startServer();
