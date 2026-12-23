'use client';

import React, { useState, useCallback } from 'react';
import { SettingSection, SettingRow, SettingInput } from '../atomic';
import {
  formatCoffeeBeanAmount,
  useCoffeeBeanStore,
} from '@/lib/stores/coffeeBeanStore';
import {
  loadCoffeeHubConfig,
  pullAndApplyCoffeeHubDeductions,
  pullAndApplyCoffeeHubRoasts,
  saveCoffeeHubConfig,
  syncBeansToCoffeeHub,
  testCoffeeHub,
  type CoffeeHubConfig,
} from '@/lib/coffee-hub/hubSync';

export const CoffeeHubSyncSection: React.FC = () => {
  const [cfg, setCfg] = useState<CoffeeHubConfig>(() => loadCoffeeHubConfig());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const update = useCallback((patch: Partial<CoffeeHubConfig>) => {
    setCfg(prev => {
      const next = { ...prev, ...patch };
      saveCoffeeHubConfig(next);
      return next;
    });
  }, []);

  const handleUrlChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      update({ url: e.target.value });
    },
    [update]
  );

  const handleTokenChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      update({ token: e.target.value });
    },
    [update]
  );

  const handleTest = useCallback(async () => {
    setBusy(true);
    setStatus('测试中…');
    const res = await testCoffeeHub(cfg);
    setStatus(res.ok ? '连通正常' : res.error || '失败');
    setBusy(false);
  }, [cfg]);

  const handleSync = useCallback(async () => {
    setBusy(true);
    setStatus('同步中…');
    const roastRes = await pullAndApplyCoffeeHubRoasts(cfg, {
      syncBack: false,
    });
    if (!roastRes.ok) {
      setStatus(roastRes.error || '同步失败');
      setBusy(false);
      return;
    }

    const pullRes = await pullAndApplyCoffeeHubDeductions(cfg, {
      syncBack: false,
    });
    if (!pullRes.ok) {
      setStatus(pullRes.error || '同步失败');
      setBusy(false);
      return;
    }

    const beans = useCoffeeBeanStore.getState().beans;
    const res = await syncBeansToCoffeeHub(beans, cfg);
    if (res.ok) {
      update({ lastSyncedAt: Date.now() });
      const savedCount = res.saved ?? beans.length;
      const summaryParts: string[] = [];
      if (roastRes.appliedCount > 0) {
        summaryParts.push(
          `新熟豆 ${roastRes.appliedCount} 锅（-${formatCoffeeBeanAmount(roastRes.totalGreenGrams)}g 生豆）`
        );
      }
      if (pullRes.deductedCount > 0) {
        summaryParts.push(
          `扣减 ${pullRes.deductedCount} 杯（${formatCoffeeBeanAmount(pullRes.totalGrams)}g）`
        );
      }
      summaryParts.push(`已同步 ${savedCount} 支豆`);
      setStatus(summaryParts.join('，'));
    } else {
      setStatus(res.error || '同步失败');
    }
    setBusy(false);
  }, [cfg, update]);

  return (
    <SettingSection title="Coffee Hub" footer={status || undefined}>
      <SettingRow label="地址">
        <SettingInput
          type="url"
          value={cfg.url}
          onChange={handleUrlChange}
          placeholder="https://coffee-hub.xxx.workers.dev"
          aria-label="Coffee Hub 地址"
        />
      </SettingRow>
      <SettingRow label="Token">
        <SettingInput
          type="password"
          value={cfg.token}
          onChange={handleTokenChange}
          placeholder="HUB_TOKEN"
          aria-label="Coffee Hub Token"
        />
      </SettingRow>
      <SettingRow label="同步豆仓" isLast>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || !cfg.url.trim()}
            onClick={handleTest}
            className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 disabled:opacity-40 dark:bg-neutral-800 dark:text-neutral-200"
          >
            测试
          </button>
          <button
            type="button"
            disabled={busy || !cfg.url.trim()}
            onClick={handleSync}
            className="rounded-full bg-neutral-800 px-3 py-1 text-xs font-medium text-neutral-50 disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            同步
          </button>
        </div>
      </SettingRow>
    </SettingSection>
  );
};
