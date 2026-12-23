import type { BrewingNote } from '@/lib/core/config';
import {
  formatCoffeeBeanAmount,
  parseCoffeeBeanAmount,
} from '@/lib/coffee-beans/amount';
import { buildQuickDecrementRecord } from '@/lib/coffee-beans/inventoryRecords';
import {
  getNextAvailableNumber,
  parseBeanName,
} from '@/lib/coffee-beans/repurchaseNaming';
import type { RoastingCommand } from '@/lib/coffee-beans/roastingBatch';
import { getDefaultFlavorPeriodByRoastLevelSync } from '@/lib/utils/flavorPeriodUtils';
import { getRoastProfileFromAmounts } from '@/lib/utils/roastProfileUtils';
import type { CoffeeBean } from '@/types/app';

export interface CoffeeHubConfig {
  url: string;
  token: string;
  lastSyncedAt?: number;
}

const STORAGE_KEY = 'brew-guide-coffee-hub';
export const DEDUCTED_IDS_STORAGE_KEY = 'brew-guide-coffee-hub-deducted-ids';
export const APPLIED_ROAST_IDS_STORAGE_KEY =
  'brew-guide-coffee-hub-applied-roast-ids';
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

export function loadAppliedRoastIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(APPLIED_ROAST_IDS_STORAGE_KEY);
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

export function saveAppliedRoastIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const capped = recordDeductedShotIds([], ids, MAX_DEDUCTED_IDS);
    window.localStorage.setItem(
      APPLIED_ROAST_IDS_STORAGE_KEY,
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
  grinder?: string | null;
  grind_setting?: string | null;
  brew_method?: string | null;
  note?: string | null;
  inventory_deducted?: number;
  deducted_bean_id?: string | null;
  deducted_dose_g?: number | null;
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
  getExistingNote?: (id: string) => BrewingNote | undefined;
  applyQuickDecrement?: (
    note: BrewingNote,
    options?: { expectedRecord?: BrewingNote }
  ) => Promise<void>;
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

    const deductedBeanId =
      typeof rec.deducted_bean_id === 'string' && rec.deducted_bean_id.trim()
        ? rec.deducted_bean_id.trim()
        : null;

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
      grinder: typeof rec.grinder === 'string' ? rec.grinder.trim() : null,
      grind_setting:
        typeof rec.grind_setting === 'string' ? rec.grind_setting.trim() : null,
      brew_method:
        typeof rec.brew_method === 'string' ? rec.brew_method.trim() : null,
      note: typeof rec.note === 'string' ? rec.note : null,
      inventory_deducted: parseFiniteNumber(rec.inventory_deducted) ?? 0,
      deducted_bean_id: deductedBeanId,
      deducted_dose_g: parseFiniteNumber(rec.deducted_dose_g),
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

export function formatShotGrindSize(shot: HubPendingShot): string {
  return [shot.grinder?.trim(), shot.grind_setting?.trim()]
    .filter(Boolean)
    .join(' · ');
}

export function shotNeedsDeltaReconciliation(shot: HubPendingShot): boolean {
  if (shot.inventory_deducted !== 1) return false;
  const curBean = shot.bean_id ?? '';
  const prevBean = shot.deducted_bean_id ?? '';
  if (curBean !== prevBean) return true;
  const prevDose = shot.deducted_dose_g ?? 0;
  return Math.abs(shot.dose_g - prevDose) >= 0.05;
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
  const grindStr = formatShotGrindSize(shot);
  if (grindStr) {
    parts.push(grindStr);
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
  let getExistingNote = deps?.getExistingNote;
  let applyQuickDecrement = deps?.applyQuickDecrement;
  if (deps?.applyQuickDecrement && !getExistingNote) {
    getExistingNote = () => undefined;
  }
  if (!getBeans || !applyQuickDecrement || !getExistingNote) {
    const [{ useCoffeeBeanStore }, { useBrewingNoteStore }] = await Promise.all(
      [
        import('@/lib/stores/coffeeBeanStore'),
        import('@/lib/stores/brewingNoteStore'),
      ]
    );
    if (!getBeans) {
      getBeans = () => useCoffeeBeanStore.getState().beans;
    }
    if (!getExistingNote) {
      if (!useBrewingNoteStore.getState().initialized) {
        await useBrewingNoteStore.getState().loadNotes();
      }
      getExistingNote = id => useBrewingNoteStore.getState().getNoteById(id);
    }
    if (!applyQuickDecrement) {
      applyQuickDecrement = async (note, saveOpts) => {
        await useBrewingNoteStore
          .getState()
          .saveNoteWithInventory(note, saveOpts);
      };
    }
  }

  let ledger = loadIds();
  const deductedSet = new Set(ledger);
  const ackItems: Array<{
    id: string;
    beanId: string | null;
    doseGrams: number;
  }> = [];
  let deductedCount = 0;
  let totalGrams = 0;
  let inventoryChanged = false;

  for (const shot of pendingShots) {
    if (!shot.bean_id || !(shot.dose_g > 0)) continue;

    const isDelta = shotNeedsDeltaReconciliation(shot);
    if (!isDelta && deductedSet.has(shot.id)) {
      ackItems.push({
        id: shot.id,
        beanId: shot.bean_id,
        doseGrams: shot.dose_g,
      });
      continue;
    }

    const bean = getBeans().find(b => b.id === shot.bean_id);
    if (!bean || bean.beanState === 'green') continue;

    const noteId = `coffee-hub-shot-${shot.id}`;
    const existingNote = getExistingNote(noteId);

    // For delta reconciliation on an existing note, available stock includes reversing the prior dose on the same bean
    const prevSameBeanDose =
      existingNote && existingNote.beanId === bean.id
        ? (existingNote.quickDecrementAmount ?? 0)
        : 0;
    const currentRem = Math.max(0, parseCoffeeBeanAmount(bean.remaining) ?? 0);
    const availableForShot = roundGrams(currentRem + prevSameBeanDose);
    const targetAmount = existingNote
      ? roundGrams(Math.min(shot.dose_g, availableForShot))
      : computeShotDeduction(bean, shot.dose_g).actualDeduction;

    if (targetAmount > 0) {
      const baseRecord = buildQuickDecrementRecord(
        bean,
        targetAmount,
        existingNote?.timestamp ?? parseShotTimestamp(shot.started_at, nowFn())
      );
      const grindSize = formatShotGrindSize(shot);
      const note: BrewingNote = {
        ...baseRecord,
        id: noteId,
        notes: formatLitaShotNote(shot),
        totalTime:
          typeof shot.duration_sec === 'number' &&
          Number.isFinite(shot.duration_sec) &&
          shot.duration_sec > 0
            ? Math.round(shot.duration_sec)
            : 0,
        params: {
          coffee: baseRecord.params?.coffee ?? `${formatCoffeeBeanAmount(targetAmount)}g`,
          water:
            typeof shot.yield_g === 'number' &&
            Number.isFinite(shot.yield_g) &&
            shot.yield_g > 0
              ? `${formatCoffeeBeanAmount(shot.yield_g)}g`
              : '',
          ratio: baseRecord.params?.ratio ?? '',
          grindSize: grindSize || baseRecord.params?.grindSize || '',
          temp:
            typeof shot.temp_c === 'number' &&
            Number.isFinite(shot.temp_c) &&
            shot.temp_c > 0
              ? `${formatCoffeeBeanAmount(shot.temp_c)}°C`
              : '',
        },
      };

      const beforeRemaining = parseCoffeeBeanAmount(bean.remaining) ?? 0;
      const oldBeanId = existingNote?.beanId;
      const oldBeanBefore =
        oldBeanId && oldBeanId !== bean.id
          ? (parseCoffeeBeanAmount(
              getBeans().find(b => b.id === oldBeanId)?.remaining
            ) ?? 0)
          : 0;
      try {
        await applyQuickDecrement(
          note,
          existingNote ? { expectedRecord: existingNote } : undefined
        );
      } catch {
        // Leave unacked so the shot can retry safely later
        continue;
      }

      const afterBean = getBeans().find(b => b.id === bean.id);
      const afterRemaining =
        parseCoffeeBeanAmount(afterBean?.remaining) ?? beforeRemaining;
      const oldBeanAfter =
        oldBeanId && oldBeanId !== bean.id
          ? (parseCoffeeBeanAmount(
              getBeans().find(b => b.id === oldBeanId)?.remaining
            ) ?? oldBeanBefore)
          : oldBeanBefore;
      const deltaGrams = roundGrams(beforeRemaining - afterRemaining);
      const oldChanged = Math.abs(oldBeanAfter - oldBeanBefore) >= 0.001;
      if (Math.abs(deltaGrams) >= 0.001 || oldChanged) {
        deductedCount += 1;
        totalGrams = roundGrams(totalGrams + Math.max(0, deltaGrams));
        inventoryChanged = true;
      }
    }

    deductedSet.add(shot.id);
    ledger = recordDeductedShotIds(ledger, [shot.id]);
    saveIds(ledger);
    ackItems.push({
      id: shot.id,
      beanId: shot.bean_id,
      doseGrams: shot.dose_g,
    });
  }

  const dedupMap = new Map<
    string,
    { id: string; beanId: string | null; doseGrams: number }
  >();
  for (const it of ackItems) dedupMap.set(it.id, it);
  const uniqueItems = Array.from(dedupMap.values());
  const uniqueAckIds = uniqueItems.map(i => i.id);
  if (uniqueAckIds.length > 0) {
    try {
      const ackRes = await fetchFn(`${origin}/api/shots/ack-deduction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ ids: uniqueAckIds, items: uniqueItems }),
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

export interface HubPendingRoast {
  id: string;
  started_at?: string | number | null;
  device_name?: string | null;
  bean_name?: string | null;
  green_bean_id: string | null;
  green_bean_name?: string | null;
  weight_in: number;
  weight_out: number;
  weight_loss?: number | null;
  duration_sec?: number | null;
  drop_temp?: number | null;
  first_crack_sec?: number | null;
  dev_pct?: number | null;
  note?: string | null;
}

export interface PullRoastsResult {
  ok: boolean;
  appliedCount: number;
  totalGreenGrams: number;
  totalRoastedGrams: number;
  error?: string;
}

export interface PullRoastsDeps {
  fetchFn?: typeof fetch;
  getBeans?: () => CoffeeBean[];
  saveRoastBatch?: (command: Omit<RoastingCommand, 'now'>) => Promise<unknown>;
  loadAppliedRoastIds?: () => string[];
  saveAppliedRoastIds?: (ids: string[]) => void;
  now?: () => number;
}

export interface PullRoastsOptions {
  syncBack?: boolean;
  deps?: PullRoastsDeps;
}

export function parsePendingRoasts(payload: unknown): HubPendingRoast[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = (payload as { roasts?: unknown }).roasts;
  if (!Array.isArray(raw)) return [];

  const roasts: HubPendingRoast[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;
    const greenBeanId =
      typeof rec.green_bean_id === 'string' && rec.green_bean_id.trim()
        ? rec.green_bean_id.trim()
        : null;
    const weightIn = parseFiniteNumber(rec.weight_in) ?? 0;
    const weightOut = parseFiniteNumber(rec.weight_out) ?? 0;
    roasts.push({
      id,
      started_at:
        typeof rec.started_at === 'string' || typeof rec.started_at === 'number'
          ? rec.started_at
          : null,
      device_name:
        typeof rec.device_name === 'string' ? rec.device_name.trim() : null,
      bean_name:
        typeof rec.bean_name === 'string' ? rec.bean_name.trim() : null,
      green_bean_id: greenBeanId,
      green_bean_name:
        typeof rec.green_bean_name === 'string'
          ? rec.green_bean_name.trim()
          : null,
      weight_in: weightIn > 0 ? weightIn : 0,
      weight_out: weightOut > 0 ? weightOut : 0,
      weight_loss: parseFiniteNumber(rec.weight_loss),
      duration_sec: parseFiniteNumber(rec.duration_sec),
      drop_temp: parseFiniteNumber(rec.drop_temp),
      first_crack_sec: parseFiniteNumber(rec.first_crack_sec),
      dev_pct: parseFiniteNumber(rec.dev_pct),
      note: typeof rec.note === 'string' ? rec.note.trim() : null,
    });
  }
  return roasts;
}

export function formatLocalDateFromEpoch(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatERoastBatchNote(roast: HubPendingRoast): string {
  const parts: string[] = [];
  if (
    typeof roast.weight_loss === 'number' &&
    Number.isFinite(roast.weight_loss)
  ) {
    parts.push(`失重 ${formatCoffeeBeanAmount(roast.weight_loss)}%`);
  }
  if (typeof roast.dev_pct === 'number' && Number.isFinite(roast.dev_pct)) {
    parts.push(`DTR ${formatCoffeeBeanAmount(roast.dev_pct)}%`);
  }
  if (typeof roast.drop_temp === 'number' && Number.isFinite(roast.drop_temp)) {
    parts.push(`出豆 ${formatCoffeeBeanAmount(roast.drop_temp)}°C`);
  }
  if (
    typeof roast.duration_sec === 'number' &&
    Number.isFinite(roast.duration_sec) &&
    roast.duration_sec > 0
  ) {
    const mins = Math.floor(roast.duration_sec / 60);
    const secs = Math.round(roast.duration_sec % 60);
    parts.push(`${mins}:${String(secs).padStart(2, '0')}`);
  }
  if (roast.note) {
    parts.push(roast.note);
  }
  return parts.length ? `ERoast · ${parts.join(' · ')}` : 'ERoast 自动同步';
}

export function suggestRoastedBatchName(
  greenBean: CoffeeBean,
  allBeans: CoffeeBean[]
): string {
  const { baseName } = parseBeanName(greenBean.name);
  const hasExisting = allBeans.some(
    b => b.beanState !== 'green' && parseBeanName(b.name).baseName === baseName
  );
  return hasExisting
    ? `${baseName} #${getNextAvailableNumber(baseName, allBeans)}`
    : baseName;
}

let inFlightRoastPull: Promise<PullRoastsResult> | null = null;

async function runPullAndApplyCoffeeHubRoasts(
  cfg: CoffeeHubConfig,
  options?: PullRoastsOptions
): Promise<PullRoastsResult> {
  const origin = normalizeHubBase(cfg.url);
  if (!origin) {
    return {
      ok: false,
      appliedCount: 0,
      totalGreenGrams: 0,
      totalRoastedGrams: 0,
      error: '地址无效',
    };
  }

  const deps = options?.deps;
  const fetchFn = deps?.fetchFn ?? fetch;
  const syncBack = options?.syncBack ?? true;
  const nowFn = deps?.now ?? Date.now;
  const loadIds = deps?.loadAppliedRoastIds ?? loadAppliedRoastIds;
  const saveIds = deps?.saveAppliedRoastIds ?? saveAppliedRoastIds;

  const authHeaders: Record<string, string> = {};
  if (cfg.token.trim()) {
    authHeaders.Authorization = `Bearer ${cfg.token.trim()}`;
  }

  let pendingRoasts: HubPendingRoast[];
  try {
    const r = await fetchFn(`${origin}/api/roasts/pending-inventory`, {
      headers: authHeaders,
    });
    if (r.status === 401) {
      return {
        ok: false,
        appliedCount: 0,
        totalGreenGrams: 0,
        totalRoastedGrams: 0,
        error: 'Token 错误 (401)',
      };
    }
    if (!r.ok) {
      return {
        ok: false,
        appliedCount: 0,
        totalGreenGrams: 0,
        totalRoastedGrams: 0,
        error: `HTTP ${r.status}`,
      };
    }
    const data = (await r.json().catch(() => ({}))) as unknown;
    pendingRoasts = parsePendingRoasts(data);
  } catch (err) {
    return {
      ok: false,
      appliedCount: 0,
      totalGreenGrams: 0,
      totalRoastedGrams: 0,
      error: err instanceof Error ? err.message : '网络异常',
    };
  }

  if (pendingRoasts.length === 0) {
    return {
      ok: true,
      appliedCount: 0,
      totalGreenGrams: 0,
      totalRoastedGrams: 0,
    };
  }

  let getBeans = deps?.getBeans;
  let saveRoastBatch = deps?.saveRoastBatch;
  if (!getBeans || !saveRoastBatch) {
    const [{ useCoffeeBeanStore }, { saveRoastingBatch }] = await Promise.all([
      import('@/lib/stores/coffeeBeanStore'),
      import('@/lib/managers/roastingBatchManager'),
    ]);
    if (!getBeans) getBeans = () => useCoffeeBeanStore.getState().beans;
    if (!saveRoastBatch) saveRoastBatch = saveRoastingBatch;
  }

  let ledger = loadIds();
  const appliedSet = new Set(ledger);
  const ackIds: string[] = [];
  let appliedCount = 0;
  let totalGreenGrams = 0;
  let totalRoastedGrams = 0;
  let inventoryChanged = false;

  for (const roast of pendingRoasts) {
    if (!roast.green_bean_id || !(roast.weight_in > 0) || !(roast.weight_out > 0)) {
      continue;
    }

    const noteId = `coffee-hub-roast-${roast.id}`;
    const roastedBeanId = `coffee-hub-roast-bean-${roast.id}`;
    const currentBeans = getBeans();

    if (
      appliedSet.has(roast.id) ||
      currentBeans.some(b => b.id === roastedBeanId)
    ) {
      appliedSet.add(roast.id);
      ledger = recordDeductedShotIds(ledger, [roast.id]);
      saveIds(ledger);
      ackIds.push(roast.id);
      continue;
    }

    const greenBean = currentBeans.find(b => b.id === roast.green_bean_id);
    if (!greenBean || greenBean.beanState !== 'green' || greenBean.isInTransit) {
      continue;
    }

    const available = Math.max(
      0,
      parseCoffeeBeanAmount(greenBean.remaining) ?? 0
    );
    if (available <= 0) {
      continue;
    }

    const inputAmount = roundGrams(Math.min(roast.weight_in, available));
    const outputAmount = roundGrams(Math.min(roast.weight_out, inputAmount));
    if (inputAmount <= 0 || outputAmount <= 0) {
      continue;
    }

    const roastProfile = getRoastProfileFromAmounts(inputAmount, outputAmount);
    const roastLevel = roastProfile.roastLevel || '中度烘焙';
    const period = getDefaultFlavorPeriodByRoastLevelSync(roastLevel);
    const tsMs = parseShotTimestamp(roast.started_at, nowFn());
    const roastDate = formatLocalDateFromEpoch(tsMs);
    const name = suggestRoastedBatchName(greenBean, currentBeans);

    try {
      await saveRoastBatch({
        noteId,
        beanId: roastedBeanId,
        draft: {
          inputs: [{ greenBeanId: greenBean.id, amount: inputAmount }],
          name,
          roaster: greenBean.roaster || '',
          outputAmount,
          roastDate,
          roastLevel,
          beanType: greenBean.beanType ?? 'omni',
          notes: formatERoastBatchNote(roast),
          flavor: Array.isArray(greenBean.flavor) ? greenBean.flavor : [],
          startDay: period.startDay,
          endDay: period.endDay,
        },
      });
    } catch {
      // Leave unacked so it can safely retry on next sync
      continue;
    }

    appliedCount += 1;
    totalGreenGrams = roundGrams(totalGreenGrams + inputAmount);
    totalRoastedGrams = roundGrams(totalRoastedGrams + outputAmount);
    inventoryChanged = true;

    appliedSet.add(roast.id);
    ledger = recordDeductedShotIds(ledger, [roast.id]);
    saveIds(ledger);
    ackIds.push(roast.id);
  }

  const uniqueAckIds = Array.from(new Set(ackIds));
  if (uniqueAckIds.length > 0) {
    try {
      const ackRes = await fetchFn(`${origin}/api/roasts/ack-inventory`, {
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
          appliedCount,
          totalGreenGrams,
          totalRoastedGrams,
          error: 'Token 错误 (401)',
        };
      }
      if (!ackRes.ok) {
        return {
          ok: false,
          appliedCount,
          totalGreenGrams,
          totalRoastedGrams,
          error: `HTTP ${ackRes.status}`,
        };
      }
    } catch (err) {
      return {
        ok: false,
        appliedCount,
        totalGreenGrams,
        totalRoastedGrams,
        error: err instanceof Error ? err.message : '网络异常',
      };
    }
  }

  if (inventoryChanged && syncBack) {
    const pushRes = await syncBeansToCoffeeHub(getBeans(), cfg, fetchFn);
    if (!pushRes.ok) {
      return {
        ok: false,
        appliedCount,
        totalGreenGrams,
        totalRoastedGrams,
        error: pushRes.error,
      };
    }
  }

  return {
    ok: true,
    appliedCount,
    totalGreenGrams,
    totalRoastedGrams,
  };
}

export async function pullAndApplyCoffeeHubRoasts(
  cfg: CoffeeHubConfig,
  options?: PullRoastsOptions
): Promise<PullRoastsResult> {
  if (options?.deps) {
    return runPullAndApplyCoffeeHubRoasts(cfg, options);
  }
  if (inFlightRoastPull) {
    return inFlightRoastPull;
  }
  inFlightRoastPull = runPullAndApplyCoffeeHubRoasts(cfg, options).finally(
    () => {
      inFlightRoastPull = null;
    }
  );
  return inFlightRoastPull;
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
