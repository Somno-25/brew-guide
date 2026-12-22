import { describe, expect, it } from 'vitest';
import type { CoffeeBean } from '@/types/app';
import { normalizeHubBase, toHubBeanPayload } from './hubSync';

const buildBean = (overrides: Partial<CoffeeBean>): CoffeeBean => ({
  id: 'bean-1',
  timestamp: 1700000000000,
  name: 'Test Bean',
  ...overrides,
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
