import type { BrewingNote } from '@/lib/core/config';
import {
  formatCoffeeBeanAmount,
  parseCoffeeBeanAmount,
} from '@/lib/coffee-beans/amount';
import { buildQuickDecrementRecord } from '@/lib/coffee-beans/inventoryRecords';
import type { CoffeeBean } from '@/types/app';

export interface CoffeeHubConfig {
  url: string;
  token: string;
  lastSyncedAt?: number;
}

const STORAGE_KEY = 'brew-guide-coffee-hub';
export const DEDUCTED_IDS_STORAGE_KEY = 'brew-guide-coffee-hub-deducted-ids';
export const MAX_DEDUCTED_IDS = 500;

export function loadCoffeeHubConfig(): CoffeeHubConfig {
  if (typeof window === 'undefined') return { url: '', token: '' };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { url: '', token: '' };
    const parsed = JSON.parse(raw) as Partial<CoffeeHubConfig>;
    return {
      url: typeof parsed.url === 'string' ? parsed.url : '',
      token: typeof parsed.token === 'string' ? parsed.token : '',
      lastSyncedAt:
        typeof parsed.lastSyncedAt === 'number'
          ? parsed.lastSyncedAt
          : undefined,
    };
  } catch {
    return { url: '', token: '' };
  }
}

export function saveCoffeeHubConfig(cfg: CoffeeHubConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

export function recordDeductedShotIds(
  existing: string[],
  additions: string[],
  limit = MAX_DEDUCTED_IDS
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const id of [...existing, ...additions]) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    merged.push(trimmed);
  }
  return limit > 0 ? merged.slice(-limit) : [];
}

export function loadDeductedShotIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DEDUCTED_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return recordDeductedShotIds(
      [],
      parsed.filter((v): v is string => typeof v === 'string')
    );
  } catch {
    return [];
  }
}

export function saveDeductedShotIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const capped = recordDeductedShotIds([], ids, MAX_DEDUCTED_IDS);
    window.localStorage.setItem(
      DEDUCTED_IDS_STORAGE_KEY,
      JSON.stringify(capped)
    );
  } catch {
    // ignore quota errors
  }
}

export function normalizeHubBase(raw: string): string {
  let s = raw.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    return new URL(s).origin;
  } catch {
    return '';
  }
}

function firstStr(v: string | string[] | undefined): string {
  if (!v) return '';
  return Array.isArray(v) ? v.filter(Boolean).join(' / ') : v;
}

function parseGrams(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = parseFloat(String(raw).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function roundGrams(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface HubBeanUpsert {
  id: string;
  name: string;
  beanState: 'green' | 'roasted';
  beanType: 'espresso' | 'filter' | 'omni';
  roaster: string;
  roastDate: string;
  roastLevel: string;
  origin: string;
  process: string;
  variety: string;
  flavor: string[];
  capacityGrams: number | null;
  remainingGrams: number | null;
  sourceGreenBeanId: string | null;
  notes: string;
  active: boolean;
}

export interface HubPendingShot {
  id: string;
  started_at?: string | number | null;
  bean_id: string | null;
  bean_name?: string | null;
  roast_id?: string | null;
  dose_g: number;
  yield_g?: number | null;
  duration_sec?: number | null;
  temp_c?: number | null;
  pressure_bar?: number | null;
  note?: string | null;
}

export interface PullDeductionsResult {
  ok: boolean;
  deductedCount: number;
  totalGrams: number;
  error?: string;
}

export interface PullDeductionsDeps {
  fetchFn?: typeof fetch;
  getBeans?: () => CoffeeBean[];
  applyQuickDecrement?: (note: BrewingNote) => Promise<void>;
  loadDeductedIds?: () => string[];
  saveDeductedIds?: (ids: string[]) => void;
  now?: () => number;
}

export interface PullDeductionsOptions {
  syncBack?: boolean;
  deps?: PullDeductionsDeps;
}

export function parsePendingShots(payload: unknown): HubPendingShot[] {
  if (!payload || typeof payload !== 'object') return [];
  const rawShots = (payload as { shots?: unknown }).shots;
  if (!Array.isArray(rawShots)) return [];

  const shots: HubPendingShot[] = [];
  for (const item of rawShots) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;

    const beanId =
      typeof rec.bean_id === 'string' && rec.bean_id.trim()
        ? rec.bean_id.trim()
        : null;
    const dose = parseFiniteNumber(rec.dose_g) ?? 0;

    shots.push({
      id,
      started_at:
        typeof rec.started_at === 'string' || typeof rec.started_at === 'number'
          ? rec.started_at
          : null,
      bean_id: beanId,
      bean_name: typeof rec.bean_name === 'string' ? rec.bean_name : null,
      roast_id: typeof rec.roast_id === 'string' ? rec.roast_id : null,
      dose_g: dose > 0 ? dose : 0,
      yield_g: parseFiniteNumber(rec.yield_g),
      duration_sec: parseFiniteNumber(rec.duration_sec),
      temp_c: parseFiniteNumber(rec.temp_c),
      pressure_bar: parseFiniteNumber(rec.pressure_bar),
      note: typeof rec.note === 'string' ? rec.note : null,
    });
  }
  return shots;
}

export function parseShotTimestamp(
  startedAt: string | number | null | undefined,
  fallback = Date.now()
): number {
  if (typeof startedAt === 'number' && Number.isFinite(startedAt)) {
    if (startedAt <= 0) return fallback;
    return startedAt < 1e12
      ? Math.round(startedAt * 1000)
      : Math.round(startedAt);
  }
  if (typeof startedAt === 'string') {
    const trimmed = startedAt.trim();
    if (!trimmed) return fallback;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1e12
          ? Math.round(numeric * 1000)
          : Math.round(numeric);
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function formatLitaShotNote(shot: HubPendingShot): string {
  const doseStr = `${formatCoffeeBeanAmount(shot.dose_g)}g`;
  const hasYield =
    typeof shot.yield_g === 'number' &&
    Number.isFinite(shot.yield_g) &&
    shot.yield_g > 0;
  const extraction = hasYield
    ? `${doseStr}→${formatCoffeeBeanAmount(shot.yield_g!)}g`
    : doseStr;

  const parts = [`Lita ${extraction}`];
  if (
    typeof shot.duration_sec === 'number' &&
    Number.isFinite(shot.duration_sec) &&
    shot.duration_sec > 0
  ) {
    parts.push(`${Math.round(shot.duration_sec)}s`);
  }
  if (
    typeof shot.temp_c === 'number' &&
    Number.isFinite(shot.temp_c) &&
    shot.temp_c > 0
  ) {
    parts.push(`${formatCoffeeBeanAmount(shot.temp_c)}°C`);
  }
  if (typeof shot.note === 'string' && shot.note.trim()) {
    parts.push(shot.note.trim());
  }
  return parts.join(' · ');
}

export function computeShotDeduction(
  bean: CoffeeBean,
  doseGrams: number
): { eligible: boolean; actualDeduction: number; nextRemaining: number } {
  const current = Math.max(0, parseCoffeeBeanAmount(bean.remaining) ?? 0);
  if (bean.beanState === 'green') {
    return { eligible: false, actualDeduction: 0, nextRemaining: current };
  }
  if (!Number.isFinite(doseGrams) || doseGrams <= 0) {
    return { eligible: true, actualDeduction: 0, nextRemaining: current };
  }
  const actualDeduction = roundGrams(Math.min(doseGrams, current));
  const nextRemaining = Math.max(0, roundGrams(current - actualDeduction));
  return { eligible: true, actualDeduction, nextRemaining };
}

export function toHubBeanPayload(bean: CoffeeBean): HubBeanUpsert {
  const c0 = bean.blendComponents?.[0];
  const origin = [
    firstStr(c0?.country),
    firstStr(c0?.region),
    firstStr(c0?.origin),
    firstStr(c0?.estate),
  ]
    .filter(Boolean)
    .join(' ');
  const rem = parseGrams(bean.remaining);
  const cap = parseGrams(bean.capacity);
  const sourceGreen =
    bean.sourceGreenBeanIds?.[0] || bean.sourceGreenBeanId || null;
  return {
    id: bean.id,
    name: bean.name,
    beanState: bean.beanState === 'green' ? 'green' : 'roasted',
    beanType:
      bean.beanType === 'espresso' || bean.beanType === 'filter'
        ? bean.beanType
        : 'omni',
    roaster: bean.roaster || '',
    roastDate: bean.roastDate || bean.purchaseDate || '',
    roastLevel: bean.roastLevel || '',
    origin,
    process: firstStr(c0?.process),
    variety: firstStr(c0?.variety),
    flavor: Array.isArray(bean.flavor) ? bean.flavor : [],
    capacityGrams: cap,
    remainingGrams: rem,
    sourceGreenBeanId: sourceGreen,
    notes: bean.notes || '',
    active: !bean.isInTransit && (rem === null || rem > 0),
  };
}

export async function testCoffeeHub(
  cfg: CoffeeHubConfig
): Promise<{ ok: boolean; error?: string }> {
  const origin = normalizeHubBase(cfg.url);
  if (!origin) return { ok: false, error: '地址无效' };
  const headers: Record<string, string> = {};
  if (cfg.token.trim()) headers.Authorization = `Bearer ${cfg.token.trim()}`;
  try {
    const r = await fetch(`${origin}/api/beans?limit=1`, { headers });
    if (r.status === 401) return { ok: false, error: 'Token 错误 (401)' };
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络异常',
    };
  }
}

export async function syncBeansToCoffeeHub(
  beans: CoffeeBean[],
  cfg: CoffeeHubConfig,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; saved?: number; error?: string }> {
  const origin = normalizeHubBase(cfg.url);
  if (!origin) return { ok: false, error: '地址无效' };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.token.trim()) headers.Authorization = `Bearer ${cfg.token.trim()}`;
  const payload = { beans: beans.map(toHubBeanPayload) };
  try {
    const r = await fetchFn(`${origin}/api/beans`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (r.status === 401) return { ok: false, error: 'Token 错误 (401)' };
    const data = (await r.json().catch(() => ({}))) as {
      ok?: boolean;
      saved?: number;
      error?: string;
    };
    if (!r.ok) return { ok: false, error: data.error || `HTTP ${r.status}` };
    return { ok: true, saved: data.saved ?? beans.length };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '网络异常',
    };
  }
}

let inFlightDeduction: Promise<PullDeductionsResult> | null = null;

async function runPullAndApplyCoffeeHubDeductions(
  cfg: CoffeeHubConfig,
  options?: PullDeductionsOptions
): Promise<PullDeductionsResult> {
  const origin = normalizeHubBase(cfg.url);
  if (!origin) {
    return { ok: false, deductedCount: 0, totalGrams: 0, error: '地址无效' };
  }

  const deps = options?.deps;
  const fetchFn = deps?.fetchFn ?? fetch;
  const syncBack = options?.syncBack ?? true;
  const nowFn = deps?.now ?? Date.now;
  const loadIds = deps?.loadDeductedIds ?? loadDeductedShotIds;
  const saveIds = deps?.saveDeductedIds ?? saveDeductedShotIds;

  const authHeaders: Record<string, string> = {};
  if (cfg.token.trim()) {
    authHeaders.Authorization = `Bearer ${cfg.token.trim()}`;
  }

  let pendingShots: HubPendingShot[];
  try {
    const r = await fetchFn(`${origin}/api/shots/pending-deduction`, {
      headers: authHeaders,
    });
    if (r.status === 401) {
      return {
        ok: false,
        deductedCount: 0,
        totalGrams: 0,
        error: 'Token 错误 (401)',
      };
    }
    if (!r.ok) {
      return {
        ok: false,
        deductedCount: 0,
        totalGrams: 0,
        error: `HTTP ${r.status}`,
      };
    }
    const data = (await r.json().catch(() => ({}))) as unknown;
    pendingShots = parsePendingShots(data);
  } catch (err) {
    return {
      ok: false,
      deductedCount: 0,
      totalGrams: 0,
      error: err instanceof Error ? err.message : '网络异常',
    };
  }

  if (pendingShots.length === 0) {
    return { ok: true, deductedCount: 0, totalGrams: 0 };
  }

  let getBeans = deps?.getBeans;
  let applyQuickDecrement = deps?.applyQuickDecrement;
  if (!getBeans || !applyQuickDecrement) {
    const [{ useCoffeeBeanStore }, { useBrewingNoteStore }] = await Promise.all(
      [
        import('@/lib/stores/coffeeBeanStore'),
        import('@/lib/stores/brewingNoteStore'),
      ]
    );
    if (!getBeans) {
      getBeans = () => useCoffeeBeanStore.getState().beans;
    }
    if (!applyQuickDecrement) {
      applyQuickDecrement = async note => {
        await useBrewingNoteStore.getState().saveNoteWithInventory(note);
      };
    }
  }

  let ledger = loadIds();
  const deductedSet = new Set(ledger);
  const ackIds: string[] = [];
  let deductedCount = 0;
  let totalGrams = 0;
  let inventoryChanged = false;

  for (const shot of pendingShots) {
    if (!shot.bean_id || !(shot.dose_g > 0)) continue;

    if (deductedSet.has(shot.id)) {
      ackIds.push(shot.id);
      continue;
    }

    const bean = getBeans().find(b => b.id === shot.bean_id);
    if (!bean || bean.beanState === 'green') continue;

    const { actualDeduction } = computeShotDeduction(bean, shot.dose_g);
    if (actualDeduction > 0) {
      const baseRecord = buildQuickDecrementRecord(
        bean,
        actualDeduction,
        parseShotTimestamp(shot.started_at, nowFn())
      );
      const note: BrewingNote = {
        id: `coffee-hub-shot-${shot.id}`,
        ...baseRecord,
        notes: formatLitaShotNote(shot),
        totalTime:
          typeof shot.duration_sec === 'number' &&
          Number.isFinite(shot.duration_sec) &&
          shot.duration_sec > 0
            ? Math.round(shot.duration_sec)
            : 0,
        params: {
          ...baseRecord.params,
          water:
            typeof shot.yield_g === 'number' &&
            Number.isFinite(shot.yield_g) &&
            shot.yield_g > 0
              ? `${formatCoffeeBeanAmount(shot.yield_g)}g`
              : '',
          temp:
            typeof shot.temp_c === 'number' &&
            Number.isFinite(shot.temp_c) &&
            shot.temp_c > 0
              ? `${formatCoffeeBeanAmount(shot.temp_c)}°C`
              : '',
        },
      };

      const beforeRemaining = parseCoffeeBeanAmount(bean.remaining) ?? 0;
      try {
        await applyQuickDecrement(note);
      } catch {
        // Leave unacked so the shot can retry safely later
        continue;
      }

      const afterBean = getBeans().find(b => b.id === bean.id);
      const afterRemaining =
        parseCoffeeBeanAmount(afterBean?.remaining) ?? beforeRemaining;
      const appliedGrams = Math.max(
        0,
        roundGrams(beforeRemaining - afterRemaining)
      );
      if (appliedGrams > 0) {
        deductedCount += 1;
        totalGrams = roundGrams(totalGrams + appliedGrams);
        inventoryChanged = true;
      }
    }

    deductedSet.add(shot.id);
    ledger = recordDeductedShotIds(ledger, [shot.id]);
    saveIds(ledger);
    ackIds.push(shot.id);
  }

  const uniqueAckIds = Array.from(new Set(ackIds));
  if (uniqueAckIds.length > 0) {
    try {
      const ackRes = await fetchFn(`${origin}/api/shots/ack-deduction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ ids: uniqueAckIds }),
      });
      if (ackRes.status === 401) {
        return {
          ok: false,
          deductedCount,
          totalGrams,
          error: 'Token 错误 (401)',
        };
      }
      if (!ackRes.ok) {
        return {
          ok: false,
          deductedCount,
          totalGrams,
          error: `HTTP ${ackRes.status}`,
        };
      }
    } catch (err) {
      return {
        ok: false,
        deductedCount,
        totalGrams,
        error: err instanceof Error ? err.message : '网络异常',
      };
    }
  }

  if (inventoryChanged && syncBack) {
    const pushRes = await syncBeansToCoffeeHub(getBeans(), cfg, fetchFn);
    if (!pushRes.ok) {
      return {
        ok: false,
        deductedCount,
        totalGrams,
        error: pushRes.error,
      };
    }
  }

  return { ok: true, deductedCount, totalGrams };
}

export async function pullAndApplyCoffeeHubDeductions(
  cfg: CoffeeHubConfig,
  options?: PullDeductionsOptions
): Promise<PullDeductionsResult> {
  if (options?.deps) {
    return runPullAndApplyCoffeeHubDeductions(cfg, options);
  }
  if (inFlightDeduction) {
    return inFlightDeduction;
  }
  inFlightDeduction = runPullAndApplyCoffeeHubDeductions(cfg, options).finally(
    () => {
      inFlightDeduction = null;
    }
  );
  return inFlightDeduction;
}
