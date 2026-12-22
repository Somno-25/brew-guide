import type { CoffeeBean } from '@/types/app';

export interface CoffeeHubConfig {
  url: string;
  token: string;
  lastSyncedAt?: number;
}

const STORAGE_KEY = 'brew-guide-coffee-hub';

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
  cfg: CoffeeHubConfig
): Promise<{ ok: boolean; saved?: number; error?: string }> {
  const origin = normalizeHubBase(cfg.url);
  if (!origin) return { ok: false, error: '地址无效' };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.token.trim()) headers.Authorization = `Bearer ${cfg.token.trim()}`;
  const payload = { beans: beans.map(toHubBeanPayload) };
  try {
    const r = await fetch(`${origin}/api/beans`, {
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
