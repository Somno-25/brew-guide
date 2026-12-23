import { describe, expect, it, vi } from 'vitest';
import type { BrewingNote } from '@/lib/core/config';
import {
  formatInventoryAmount,
  parseCoffeeBeanAmount,
} from '@/lib/coffee-beans/amount';
import type { CoffeeBean } from '@/types/app';
import {
  computeShotDeduction,
  formatLitaShotNote,
  MAX_DEDUCTED_IDS,
  normalizeHubBase,
  parsePendingRoasts,
  parsePendingShots,
  parseShotTimestamp,
  pullAndApplyCoffeeHubDeductions,
  pullAndApplyCoffeeHubRoasts,
  recordDeductedShotIds,
  suggestRoastedBatchName,
  toHubBeanPayload,
  type CoffeeHubConfig,
} from './hubSync';

const buildBean = (overrides: Partial<CoffeeBean>): CoffeeBean => ({
  id: 'bean-1',
  timestamp: 1700000000000,
  name: 'Test Bean',
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('toHubBeanPayload', () => {
  it('maps a green bean with purchaseDate fallback and blend metadata', () => {
    const greenBean = buildBean({
      id: 'green-1',
      name: 'Ethiopia Guji Green',
      beanState: 'green',
      beanType: 'filter',
      roaster: 'Direct Trade',
      purchaseDate: '2026-03-15',
      capacity: '1000g',
      remaining: '750.26g',
      flavor: ['Jasmine', 'Bergamot'],
      notes: 'Stored in GrainPro',
      blendComponents: [
        {
          country: 'Ethiopia',
          region: 'Guji',
          estate: ['Hambela', 'Alaka'],
          process: 'Washed',
          variety: ['74110', '74112'],
        },
      ],
    });

    expect(toHubBeanPayload(greenBean)).toEqual({
      id: 'green-1',
      name: 'Ethiopia Guji Green',
      beanState: 'green',
      beanType: 'filter',
      roaster: 'Direct Trade',
      roastDate: '2026-03-15',
      roastLevel: '',
      origin: 'Ethiopia Guji Hambela / Alaka',
      process: 'Washed',
      variety: '74110 / 74112',
      flavor: ['Jasmine', 'Bergamot'],
      capacityGrams: 1000,
      remainingGrams: 750.3,
      sourceGreenBeanId: null,
      notes: 'Stored in GrainPro',
      active: true,
    });
  });

  it('maps a roasted bean with sourceGreenBeanIds precedence and defaults', () => {
    const roastedBean = buildBean({
      id: 'roasted-1',
      name: 'Guji Batch #4',
      beanState: 'roasted',
      beanType: 'espresso',
      roaster: 'Home Roaster',
      roastDate: '2026-04-01',
      purchaseDate: '2026-03-15',
      roastLevel: 'Medium-Light',
      capacity: '250',
      remaining: '120.5',
      sourceGreenBeanId: 'legacy-green',
      sourceGreenBeanIds: ['green-1', 'green-2'],
      flavor: ['Peach', 'Honey'],
      notes: '18% dev',
      blendComponents: [
        {
          origin: 'Ethiopia Yirgacheffe',
          process: 'Natural',
          variety: 'Heirloom',
        },
      ],
    });

    expect(toHubBeanPayload(roastedBean)).toEqual({
      id: 'roasted-1',
      name: 'Guji Batch #4',
      beanState: 'roasted',
      beanType: 'espresso',
      roaster: 'Home Roaster',
      roastDate: '2026-04-01',
      roastLevel: 'Medium-Light',
      origin: 'Ethiopia Yirgacheffe',
      process: 'Natural',
      variety: 'Heirloom',
      flavor: ['Peach', 'Honey'],
      capacityGrams: 250,
      remainingGrams: 120.5,
      sourceGreenBeanId: 'green-1',
      notes: '18% dev',
      active: true,
    });
  });

  it('defaults omitted beanState/beanType and marks empty or in-transit beans inactive', () => {
    const emptyBean = buildBean({
      id: 'empty-1',
      name: 'Finished Bean',
      remaining: '0',
      sourceGreenBeanId: 'green-legacy',
    });

    const inTransitBean = buildBean({
      id: 'transit-1',
      name: 'In Transit Bean',
      isInTransit: true,
      remaining: '200',
    });

    const emptyPayload = toHubBeanPayload(emptyBean);
    expect(emptyPayload.beanState).toBe('roasted');
    expect(emptyPayload.beanType).toBe('omni');
    expect(emptyPayload.sourceGreenBeanId).toBe('green-legacy');
    expect(emptyPayload.remainingGrams).toBe(0);
    expect(emptyPayload.active).toBe(false);

    const transitPayload = toHubBeanPayload(inTransitBean);
    expect(transitPayload.active).toBe(false);
  });
});

describe('normalizeHubBase', () => {
  it('normalizes bare hosts, trailing slashes, and rejects invalid inputs', () => {
    expect(normalizeHubBase('https://coffee-hub.example.workers.dev///')).toBe(
      'https://coffee-hub.example.workers.dev'
    );
    expect(normalizeHubBase('coffee-hub.example.workers.dev/api/beans')).toBe(
      'https://coffee-hub.example.workers.dev'
    );
    expect(normalizeHubBase('http://127.0.0.1:8787/')).toBe(
      'http://127.0.0.1:8787'
    );
    expect(normalizeHubBase('   ')).toBe('');
  });
});

describe('pending shot helpers', () => {
  it('parses valid pending shots and ignores malformed items', () => {
    const parsed = parsePendingShots({
      shots: [
        {
          id: 'shot-1',
          started_at: '2026-04-17T08:00:00Z',
          bean_id: 'bean-1',
          bean_name: 'Guji',
          roast_id: 'roast-1',
          dose_g: 18,
          yield_g: 38.5,
          duration_sec: 29.4,
          temp_c: 93,
          pressure_bar: 9,
          note: 'syrupy',
        },
        { id: '', bean_id: 'bean-1', dose_g: 18 },
        { id: 'shot-no-dose', bean_id: 'bean-1', dose_g: -5 },
        null,
      ],
    });

    expect(parsed).toEqual([
      {
        id: 'shot-1',
        started_at: '2026-04-17T08:00:00Z',
        bean_id: 'bean-1',
        bean_name: 'Guji',
        roast_id: 'roast-1',
        dose_g: 18,
        yield_g: 38.5,
        duration_sec: 29.4,
        temp_c: 93,
        pressure_bar: 9,
        grinder: null,
        grind_setting: null,
        brew_method: null,
        note: 'syrupy',
        inventory_deducted: 0,
        deducted_bean_id: null,
        deducted_dose_g: null,
      },
      {
        id: 'shot-no-dose',
        started_at: null,
        bean_id: 'bean-1',
        bean_name: null,
        roast_id: null,
        dose_g: 0,
        yield_g: null,
        duration_sec: null,
        temp_c: null,
        pressure_bar: null,
        grinder: null,
        grind_setting: null,
        brew_method: null,
        note: null,
        inventory_deducted: 0,
        deducted_bean_id: null,
        deducted_dose_g: null,
      },
    ]);
  });

  it('formats Lita extraction summary notes cleanly', () => {
    expect(
      formatLitaShotNote({
        id: 's1',
        bean_id: 'b1',
        dose_g: 18,
        yield_g: 38,
        duration_sec: 29.2,
        temp_c: 93,
      })
    ).toBe('Lita 18g→38g · 29s · 93°C');

    expect(
      formatLitaShotNote({
        id: 's2',
        bean_id: 'b1',
        dose_g: 18.5,
        yield_g: null,
        duration_sec: null,
        temp_c: 92.5,
        note: 'bright',
      })
    ).toBe('Lita 18.5g · 92.5°C · bright');
  });

  it('parses ISO, epoch-sec, and epoch-ms timestamps with fallback', () => {
    const fallback = 1700000000000;
    expect(parseShotTimestamp('2026-04-17T08:00:00Z', fallback)).toBe(
      Date.parse('2026-04-17T08:00:00Z')
    );
    expect(parseShotTimestamp(1713340800, fallback)).toBe(1713340800000);
    expect(parseShotTimestamp(1713340800123, fallback)).toBe(1713340800123);
    expect(parseShotTimestamp(null, fallback)).toBe(fallback);
  });

  it('caps and deduplicates the local deducted ID ledger to 500 entries', () => {
    const existing = Array.from({ length: 500 }, (_, i) => `shot-${i}`);
    const next = recordDeductedShotIds(existing, ['shot-500', 'shot-1']);
    expect(next).toHaveLength(MAX_DEDUCTED_IDS);
    expect(next[0]).toBe('shot-1');
    expect(next[next.length - 1]).toBe('shot-500');
  });

  it('clamps shot deduction to available stock and rejects green beans', () => {
    const roasted = buildBean({
      id: 'r1',
      beanState: 'roasted',
      remaining: '12g',
    });
    expect(computeShotDeduction(roasted, 18)).toEqual({
      eligible: true,
      actualDeduction: 12,
      nextRemaining: 0,
    });

    const green = buildBean({
      id: 'g1',
      beanState: 'green',
      remaining: '500g',
    });
    expect(computeShotDeduction(green, 18)).toEqual({
      eligible: false,
      actualDeduction: 0,
      nextRemaining: 500,
    });
  });
});

describe('pullAndApplyCoffeeHubDeductions', () => {
  const cfg: CoffeeHubConfig = {
    url: 'https://coffee-hub.example.workers.dev',
    token: 'secret-token',
  };

  it('deducts roasted beans, clamps to 0, creates quick-decrement notes, acks, and syncs updated beans back', async () => {
    let beans: CoffeeBean[] = [
      buildBean({
        id: 'bean-a',
        name: 'Guji Espresso',
        beanState: 'roasted',
        capacity: '250',
        remaining: '100',
      }),
      buildBean({
        id: 'bean-low',
        name: 'Almost Empty',
        beanState: 'roasted',
        capacity: '250',
        remaining: '10',
      }),
    ];
    let ledger: string[] = [];
    const createdNotes: BrewingNote[] = [];
    const ackBodies: Array<{ ids: string[] }> = [];
    const beanPushBodies: Array<{
      beans: Array<{
        id: string;
        remainingGrams: number | null;
        active: boolean;
      }>;
    }> = [];

    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/shots/pending-deduction')) {
          return jsonResponse({
            shots: [
              {
                id: 'shot-1',
                started_at: '2026-04-17T08:00:00Z',
                bean_id: 'bean-a',
                dose_g: 18,
                yield_g: 38,
                duration_sec: 29,
                temp_c: 93,
              },
              {
                id: 'shot-2',
                started_at: '2026-04-17T08:15:00Z',
                bean_id: 'bean-low',
                dose_g: 18,
                yield_g: 36,
                duration_sec: 27,
                temp_c: 92,
              },
            ],
          });
        }
        if (url.endsWith('/api/shots/ack-deduction')) {
          ackBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, acked: 2 });
        }
        if (url.endsWith('/api/beans')) {
          beanPushBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, saved: beans.length });
        }
        return jsonResponse({ error: 'not found' }, 404);
      }
    ) as unknown as typeof fetch;

    const applyQuickDecrement = vi.fn(async (note: BrewingNote) => {
      createdNotes.push(note);
      beans = beans.map(b => {
        if (b.id !== note.beanId) return b;
        const cur = parseCoffeeBeanAmount(b.remaining) ?? 0;
        const next = Math.max(0, cur - (note.quickDecrementAmount ?? 0));
        return { ...b, remaining: formatInventoryAmount(next) };
      });
    });

    const result = await pullAndApplyCoffeeHubDeductions(cfg, {
      deps: {
        fetchFn,
        getBeans: () => beans,
        applyQuickDecrement,
        loadDeductedIds: () => ledger,
        saveDeductedIds: ids => {
          ledger = ids;
        },
      },
    });

    expect(result).toEqual({ ok: true, deductedCount: 2, totalGrams: 28 });
    expect(beans.find(b => b.id === 'bean-a')?.remaining).toBe('82');
    expect(beans.find(b => b.id === 'bean-low')?.remaining).toBe('0');

    expect(createdNotes).toHaveLength(2);
    expect(createdNotes[0]).toMatchObject({
      id: 'coffee-hub-shot-shot-1',
      source: 'quick-decrement',
      beanId: 'bean-a',
      quickDecrementAmount: 18,
      notes: 'Lita 18g→38g · 29s · 93°C',
    });
    expect(createdNotes[1]).toMatchObject({
      id: 'coffee-hub-shot-shot-2',
      source: 'quick-decrement',
      beanId: 'bean-low',
      quickDecrementAmount: 10,
      notes: 'Lita 18g→36g · 27s · 92°C',
    });

    expect(ledger).toEqual(['shot-1', 'shot-2']);
    expect(ackBodies[0]).toMatchObject({
      ids: ['shot-1', 'shot-2'],
      items: [
        { id: 'shot-1', beanId: 'bean-a', doseGrams: 18 },
        { id: 'shot-2', beanId: 'bean-low', doseGrams: 18 },
      ],
    });
    expect(beanPushBodies).toHaveLength(1);
    expect(beanPushBodies[0].beans).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'bean-a',
          remainingGrams: 82,
          active: true,
        }),
        expect.objectContaining({
          id: 'bean-low',
          remainingGrams: 0,
          active: false,
        }),
      ])
    );
  });

  it('is idempotent on repeated shot IDs: deducts 0g on second run and still acks', async () => {
    let beans: CoffeeBean[] = [
      buildBean({
        id: 'bean-a',
        name: 'Guji Espresso',
        beanState: 'roasted',
        remaining: '100',
      }),
    ];
    let ledger: string[] = [];
    const ackBodies: Array<{ ids: string[] }> = [];
    let beanPushCount = 0;

    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/shots/pending-deduction')) {
          return jsonResponse({
            shots: [
              {
                id: 'shot-dup',
                bean_id: 'bean-a',
                dose_g: 18,
                yield_g: 36,
                duration_sec: 28,
                temp_c: 93,
              },
            ],
          });
        }
        if (url.endsWith('/api/shots/ack-deduction')) {
          ackBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, acked: 1 });
        }
        if (url.endsWith('/api/beans')) {
          beanPushCount += 1;
          return jsonResponse({ ok: true, saved: 1 });
        }
        return jsonResponse({ error: 'not found' }, 404);
      }
    ) as unknown as typeof fetch;

    const applyQuickDecrement = vi.fn(async (note: BrewingNote) => {
      beans = beans.map(b => {
        if (b.id !== note.beanId) return b;
        const cur = parseCoffeeBeanAmount(b.remaining) ?? 0;
        return {
          ...b,
          remaining: formatInventoryAmount(
            Math.max(0, cur - (note.quickDecrementAmount ?? 0))
          ),
        };
      });
    });

    const deps = {
      fetchFn,
      getBeans: () => beans,
      applyQuickDecrement,
      loadDeductedIds: () => ledger,
      saveDeductedIds: (ids: string[]) => {
        ledger = ids;
      },
    };

    const first = await pullAndApplyCoffeeHubDeductions(cfg, { deps });
    expect(first).toEqual({ ok: true, deductedCount: 1, totalGrams: 18 });
    expect(beans[0].remaining).toBe('82');
    expect(beanPushCount).toBe(1);

    const second = await pullAndApplyCoffeeHubDeductions(cfg, { deps });
    expect(second).toEqual({ ok: true, deductedCount: 0, totalGrams: 0 });
    expect(beans[0].remaining).toBe('82');
    expect(applyQuickDecrement).toHaveBeenCalledTimes(1);
    expect(ackBodies.map(b => b.ids)).toEqual([['shot-dup'], ['shot-dup']]);
    expect(beanPushCount).toBe(1);
  });

  it('safely skips green beans, unknown bean IDs, and non-positive doses', async () => {
    const beans: CoffeeBean[] = [
      buildBean({
        id: 'green-1',
        name: 'Raw Ethiopia',
        beanState: 'green',
        remaining: '1000',
      }),
    ];
    let ledger: string[] = [];
    let ackCalled = false;
    let beanPushCalled = false;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/shots/pending-deduction')) {
        return jsonResponse({
          shots: [
            { id: 'shot-green', bean_id: 'green-1', dose_g: 18 },
            { id: 'shot-unknown', bean_id: 'missing-bean', dose_g: 18 },
            { id: 'shot-zero', bean_id: 'green-1', dose_g: 0 },
            { id: 'shot-no-bean', bean_id: null, dose_g: 18 },
          ],
        });
      }
      if (url.endsWith('/api/shots/ack-deduction')) {
        ackCalled = true;
        return jsonResponse({ ok: true, acked: 0 });
      }
      if (url.endsWith('/api/beans')) {
        beanPushCalled = true;
        return jsonResponse({ ok: true, saved: 1 });
      }
      return jsonResponse({ error: 'not found' }, 404);
    }) as unknown as typeof fetch;

    const applyQuickDecrement = vi.fn(async () => {});

    const res = await pullAndApplyCoffeeHubDeductions(cfg, {
      deps: {
        fetchFn,
        getBeans: () => beans,
        applyQuickDecrement,
        loadDeductedIds: () => ledger,
        saveDeductedIds: ids => {
          ledger = ids;
        },
      },
    });

    expect(res).toEqual({ ok: true, deductedCount: 0, totalGrams: 0 });
    expect(beans[0].remaining).toBe('1000');
    expect(applyQuickDecrement).not.toHaveBeenCalled();
    expect(ledger).toEqual([]);
    expect(ackCalled).toBe(false);
    expect(beanPushCalled).toBe(false);
  });

  it('acks shots for already-empty roasted beans without throwing and handles multiple shots for one bean in one batch', async () => {
    let beans: CoffeeBean[] = [
      buildBean({
        id: 'bean-empty',
        name: 'Empty Roasted',
        beanState: 'roasted',
        remaining: '0',
      }),
      buildBean({
        id: 'bean-batch',
        name: 'Batch Roasted',
        beanState: 'roasted',
        remaining: '30',
      }),
    ];
    let ledger: string[] = [];
    const ackBodies: Array<{ ids: string[] }> = [];

    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/shots/pending-deduction')) {
          return jsonResponse({
            shots: [
              { id: 'shot-empty', bean_id: 'bean-empty', dose_g: 18 },
              { id: 'shot-b1', bean_id: 'bean-batch', dose_g: 18 },
              { id: 'shot-b2', bean_id: 'bean-batch', dose_g: 18 },
            ],
          });
        }
        if (url.endsWith('/api/shots/ack-deduction')) {
          ackBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, acked: 3 });
        }
        if (url.endsWith('/api/beans')) {
          return jsonResponse({ ok: true, saved: 2 });
        }
        return jsonResponse({ error: 'not found' }, 404);
      }
    ) as unknown as typeof fetch;

    const applyQuickDecrement = vi.fn(async (note: BrewingNote) => {
      beans = beans.map(b => {
        if (b.id !== note.beanId) return b;
        const cur = parseCoffeeBeanAmount(b.remaining) ?? 0;
        return {
          ...b,
          remaining: formatInventoryAmount(
            Math.max(0, cur - (note.quickDecrementAmount ?? 0))
          ),
        };
      });
    });

    const res = await pullAndApplyCoffeeHubDeductions(cfg, {
      deps: {
        fetchFn,
        getBeans: () => beans,
        applyQuickDecrement,
        loadDeductedIds: () => ledger,
        saveDeductedIds: ids => {
          ledger = ids;
        },
      },
    });

    expect(res).toEqual({ ok: true, deductedCount: 2, totalGrams: 30 });
    expect(beans.find(b => b.id === 'bean-empty')?.remaining).toBe('0');
    expect(beans.find(b => b.id === 'bean-batch')?.remaining).toBe('0');
    expect(applyQuickDecrement).toHaveBeenCalledTimes(2);
    expect(ledger).toEqual(['shot-empty', 'shot-b1', 'shot-b2']);
    expect(ackBodies[0]).toMatchObject({
      ids: ['shot-empty', 'shot-b1', 'shot-b2'],
    });
  });

  it('reconciles post-deduction dose edit (+1g delta) and bean swap (refund old + deduct new) with grinder metadata', async () => {
    let beans: CoffeeBean[] = [
      buildBean({
        id: 'bean-a',
        name: 'Kenya AA #13',
        beanState: 'roasted',
        capacity: '120',
        remaining: '82', // already had 18g deducted from 100g
      }),
      buildBean({
        id: 'bean-b',
        name: 'Ethiopia Washed',
        beanState: 'roasted',
        capacity: '120',
        remaining: '90',
      }),
    ];
    const notesById = new Map<string, BrewingNote>([
      [
        'coffee-hub-shot-shot-edit',
        {
          id: 'coffee-hub-shot-shot-edit',
          timestamp: 1_700_000_000_000,
          source: 'quick-decrement',
          beanId: 'bean-a',
          quickDecrementAmount: 18,
          equipment: '',
          method: '',
          params: {
            coffee: '18g',
            water: '36g',
            ratio: '',
            grindSize: '',
            temp: '93°C',
          },
          rating: 0,
          taste: { acidity: 0, sweetness: 0, bitterness: 0, body: 0 },
          notes: 'Lita 18g→36g',
        },
      ],
    ]);
    let ledger: string[] = ['shot-edit'];
    const ackBodies: Array<{
      ids: string[];
      items: Array<{ id: string; beanId: string | null; doseGrams: number }>;
    }> = [];

    let currentShot = {
      id: 'shot-edit',
      bean_id: 'bean-a',
      dose_g: 19,
      yield_g: 41.2,
      duration_sec: 35,
      temp_c: 94.1,
      grinder: 'DF64V',
      grind_setting: '12.5',
      inventory_deducted: 1,
      deducted_bean_id: 'bean-a',
      deducted_dose_g: 18,
    };

    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/shots/pending-deduction')) {
          return jsonResponse({ shots: [currentShot] });
        }
        if (url.endsWith('/api/shots/ack-deduction')) {
          ackBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, acked: 1 });
        }
        if (url.endsWith('/api/beans')) {
          return jsonResponse({ ok: true, saved: beans.length });
        }
        return jsonResponse({ error: 'not found' }, 404);
      }
    ) as unknown as typeof fetch;

    const applyQuickDecrement = vi.fn(
      async (note: BrewingNote, options?: { expectedRecord?: BrewingNote }) => {
        const prev = options?.expectedRecord;
        if (prev?.beanId && (prev.quickDecrementAmount ?? 0) > 0) {
          beans = beans.map(b => {
            if (b.id !== prev.beanId) return b;
            const cur = parseCoffeeBeanAmount(b.remaining) ?? 0;
            return {
              ...b,
              remaining: formatInventoryAmount(
                cur + (prev.quickDecrementAmount ?? 0)
              ),
            };
          });
        }
        beans = beans.map(b => {
          if (b.id !== note.beanId) return b;
          const cur = parseCoffeeBeanAmount(b.remaining) ?? 0;
          return {
            ...b,
            remaining: formatInventoryAmount(
              Math.max(0, cur - (note.quickDecrementAmount ?? 0))
            ),
          };
        });
        notesById.set(note.id, note);
      }
    );

    const deps = {
      fetchFn,
      getBeans: () => beans,
      getExistingNote: (id: string) => notesById.get(id),
      applyQuickDecrement,
      loadDeductedIds: () => ledger,
      saveDeductedIds: (ids: string[]) => {
        ledger = ids;
      },
    };

    // Step 1: Dose edited 18g -> 19g on same bean -> only +1g deducted (82 -> 81)
    const r1 = await pullAndApplyCoffeeHubDeductions(cfg, { deps });
    expect(r1).toEqual({ ok: true, deductedCount: 1, totalGrams: 1 });
    expect(beans.find(b => b.id === 'bean-a')?.remaining).toBe('81');
    expect(notesById.get('coffee-hub-shot-shot-edit')?.params?.grindSize).toBe(
      'DF64V · 12.5'
    );
    expect(notesById.get('coffee-hub-shot-shot-edit')?.notes).toContain(
      'DF64V · 12.5'
    );
    expect(ackBodies[0].items).toEqual([
      { id: 'shot-edit', beanId: 'bean-a', doseGrams: 19 },
    ]);

    // Step 2: Bean swapped bean-a -> bean-b (19g) -> bean-a refunded +19g (81 -> 100), bean-b deducted -19g (90 -> 71)
    currentShot = {
      ...currentShot,
      bean_id: 'bean-b',
      deducted_bean_id: 'bean-a',
      deducted_dose_g: 19,
    };
    const r2 = await pullAndApplyCoffeeHubDeductions(cfg, { deps });
    expect(r2).toEqual({ ok: true, deductedCount: 1, totalGrams: 19 });
    expect(beans.find(b => b.id === 'bean-a')?.remaining).toBe('100');
    expect(beans.find(b => b.id === 'bean-b')?.remaining).toBe('71');
    expect(ackBodies[1].items).toEqual([
      { id: 'shot-edit', beanId: 'bean-b', doseGrams: 19 },
    ]);
  });
});

describe('pullAndApplyCoffeeHubRoasts', () => {
  const cfg: CoffeeHubConfig = {
    url: 'https://coffee-hub.example.workers.dev',
    token: 'secret-token',
  };

  it('deducts green bean stock, creates auto-numbered roasted bean, acks, is idempotent, and syncs back', async () => {
    let beans: CoffeeBean[] = [
      buildBean({
        id: 'gb-kenya',
        name: '柏拉AA+',
        beanState: 'green',
        beanType: 'espresso',
        capacity: '1000',
        remaining: '500',
        flavor: ['黑加仑', '焦糖'],
      }),
      buildBean({
        id: 'rb-14',
        name: '柏拉AA+ #14',
        beanState: 'roasted',
        capacity: '104',
        remaining: '104',
        sourceGreenBeanId: 'gb-kenya',
      }),
    ];
    let ledger: string[] = [];
    const ackBodies: Array<{ ids: string[] }> = [];
    const pushedBeans: Array<{
      beans: Array<{ id: string; name: string; remainingGrams: number | null }>;
    }> = [];

    expect(
      parsePendingRoasts({
        roasts: [
          {
            id: 'r1',
            green_bean_id: 'gb-kenya',
            weight_in: 120,
            weight_out: 102.7,
          },
        ],
      })
    ).toHaveLength(1);
    expect(suggestRoastedBatchName(beans[0], beans)).toBe('柏拉AA+ #15');

    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/roasts/pending-inventory')) {
          return jsonResponse({
            roasts: [
              {
                id: 'roast-uuid-1',
                started_at: '2026-12-23T16:29:01Z',
                bean_name: '柏拉AA+',
                green_bean_id: 'gb-kenya',
                green_bean_name: '柏拉AA+',
                weight_in: 120,
                weight_out: 102.7,
                weight_loss: 14.4,
                duration_sec: 636,
                drop_temp: 242.1,
                dev_pct: 21.1,
              },
            ],
          });
        }
        if (url.endsWith('/api/roasts/ack-inventory')) {
          ackBodies.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, acked: 1 });
        }
        if (url.endsWith('/api/beans')) {
          pushedBeans.push(JSON.parse(String(init?.body)));
          return jsonResponse({ ok: true, saved: beans.length });
        }
        return jsonResponse({ error: 'not found' }, 404);
      }
    ) as unknown as typeof fetch;

    const saveRoastBatch = vi.fn(async cmd => {
      const inp = cmd.draft!.inputs[0];
      beans = beans.map(b =>
        b.id === inp.greenBeanId
          ? {
              ...b,
              remaining: formatInventoryAmount(
                (parseCoffeeBeanAmount(b.remaining) ?? 0) - inp.amount
              ),
            }
          : b
      );
      beans.push(
        buildBean({
          id: cmd.beanId,
          name: cmd.draft!.name,
          beanState: 'roasted',
          beanType: cmd.draft!.beanType ?? 'omni',
          roastDate: cmd.draft!.roastDate,
          roastLevel: cmd.draft!.roastLevel,
          capacity: String(cmd.draft!.outputAmount),
          remaining: String(cmd.draft!.outputAmount),
          sourceGreenBeanId: inp.greenBeanId,
          flavor: cmd.draft!.flavor ?? [],
          notes: cmd.draft!.notes,
        })
      );
    });

    const deps = {
      fetchFn,
      getBeans: () => beans,
      saveRoastBatch,
      loadAppliedRoastIds: () => ledger,
      saveAppliedRoastIds: (ids: string[]) => {
        ledger = ids;
      },
    };

    const r1 = await pullAndApplyCoffeeHubRoasts(cfg, { deps });
    expect(r1).toEqual({
      ok: true,
      appliedCount: 1,
      totalGreenGrams: 120,
      totalRoastedGrams: 102.7,
    });
    expect(beans.find(b => b.id === 'gb-kenya')?.remaining).toBe('380');
    const created = beans.find(
      b => b.id === 'coffee-hub-roast-bean-roast-uuid-1'
    );
    expect(created).toBeDefined();
    expect(created?.name).toBe('柏拉AA+ #15');
    expect(created?.remaining).toBe('102.7');
    expect(created?.flavor).toEqual(['黑加仑', '焦糖']);
    expect(created?.notes).toContain('失重 14.4%');
    expect(created?.notes).toContain('DTR 21.1%');
    expect(ackBodies).toEqual([{ ids: ['roast-uuid-1'] }]);
    expect(pushedBeans).toHaveLength(1);

    // Second run is strictly idempotent: does not deduct again or duplicate roasted bean
    const r2 = await pullAndApplyCoffeeHubRoasts(cfg, { deps });
    expect(r2).toEqual({
      ok: true,
      appliedCount: 0,
      totalGreenGrams: 0,
      totalRoastedGrams: 0,
    });
    expect(saveRoastBatch).toHaveBeenCalledTimes(1);
    expect(beans.find(b => b.id === 'gb-kenya')?.remaining).toBe('380');
  });
});
