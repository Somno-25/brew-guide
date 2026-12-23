'use client';

import { useEffect, useRef } from 'react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import {
  loadCoffeeHubConfig,
  normalizeHubBase,
  pullAndApplyCoffeeHubDeductions,
} from './hubSync';

const FOCUS_THROTTLE_MS = 60_000;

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

      void pullAndApplyCoffeeHubDeductions(cfg).catch(() => {
        // Silent background sync: never disrupt UI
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
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, beansInitialized]);
}
