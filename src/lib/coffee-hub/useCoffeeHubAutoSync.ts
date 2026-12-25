'use client';

import { useEffect, useRef } from 'react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import {
  loadCoffeeHubConfig,
  normalizeHubBase,
  pullAndApplyCoffeeHubDeductions,
  pullAndApplyCoffeeHubRoasts,
  syncBeansToCoffeeHub,
} from './hubSync';

const FOCUS_THROTTLE_MS = 5_000;
const BEAN_PUSH_DEBOUNCE_MS = 3_000;

export function useCoffeeHubAutoSync(enabled: boolean): void {
  const beansInitialized = useCoffeeBeanStore(state => state.initialized);
  const lastAttemptRef = useRef(0);
  const pullingFromHubRef = useRef(false);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled || !beansInitialized || typeof window === 'undefined') return;

    const triggerPull = (force: boolean) => {
      const cfg = loadCoffeeHubConfig();
      if (!normalizeHubBase(cfg.url)) return;

      const now = Date.now();
      if (!force && now - lastAttemptRef.current < FOCUS_THROTTLE_MS) return;
      lastAttemptRef.current = now;

      pullingFromHubRef.current = true;
      // Apply pending ERoast batches first (creates roasted beans + deducts green beans),
      // then reconcile pending Lita espresso shots (deducts roasted beans).
      void pullAndApplyCoffeeHubRoasts(cfg)
        .catch(() => undefined)
        .finally(() => {
          void pullAndApplyCoffeeHubDeductions(cfg)
            .catch(() => {
              // Silent background sync: never disrupt UI
            })
            .finally(() => {
              pullingFromHubRef.current = false;
            });
        });
    };

    const scheduleBeanPush = () => {
      if (pullingFromHubRef.current) return;
      const cfg = loadCoffeeHubConfig();
      if (!normalizeHubBase(cfg.url)) return;
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
      pushTimerRef.current = setTimeout(() => {
        pushTimerRef.current = null;
        if (pullingFromHubRef.current) return;
        const latestCfg = loadCoffeeHubConfig();
        if (!normalizeHubBase(latestCfg.url)) return;
        const beans = useCoffeeBeanStore.getState().beans;
        void syncBeansToCoffeeHub(beans, latestCfg).catch(() => {
          // Silent background sync
        });
      }, BEAN_PUSH_DEBOUNCE_MS);
    };

    triggerPull(true);

    const handleFocus = () => {
      triggerPull(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerPull(false);
      }
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handleFocus);
    window.addEventListener('coffeeBeanDataChanged', scheduleBeanPush);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let capRemove: (() => Promise<void>) | null = null;
    let cancelled = false;
    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) triggerPull(false);
        })
      )
      .then(handle => {
        if (cancelled) {
          void handle.remove();
        } else {
          capRemove = () => handle.remove();
        }
      })
      .catch(() => {
        // Non-Capacitor (browser/desktop) runtime
      });

    return () => {
      cancelled = true;
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handleFocus);
      window.removeEventListener('coffeeBeanDataChanged', scheduleBeanPush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (capRemove) void capRemove();
    };
  }, [enabled, beansInitialized]);
}
