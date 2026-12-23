'use client';

import { useEffect, useRef } from 'react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import {
  loadCoffeeHubConfig,
  normalizeHubBase,
  pullAndApplyCoffeeHubDeductions,
  pullAndApplyCoffeeHubRoasts,
} from './hubSync';

const FOCUS_THROTTLE_MS = 5_000;

export function useCoffeeHubAutoSync(enabled: boolean): void {
  const beansInitialized = useCoffeeBeanStore(state => state.initialized);
  const lastAttemptRef = useRef(0);

  useEffect(() => {
    if (!enabled || !beansInitialized || typeof window === 'undefined') return;

    const triggerPull = (force: boolean) => {
      const cfg = loadCoffeeHubConfig();
      if (!normalizeHubBase(cfg.url)) return;

      const now = Date.now();
      if (!force && now - lastAttemptRef.current < FOCUS_THROTTLE_MS) return;
      lastAttemptRef.current = now;

      // Apply pending ERoast batches first (creates roasted beans + deducts green beans),
      // then reconcile pending Lita espresso shots (deducts roasted beans).
      void pullAndApplyCoffeeHubRoasts(cfg)
        .catch(() => undefined)
        .finally(() => {
          void pullAndApplyCoffeeHubDeductions(cfg).catch(() => {
            // Silent background sync: never disrupt UI
          });
        });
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
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (capRemove) void capRemove();
    };
  }, [enabled, beansInitialized]);
}
