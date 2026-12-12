'use client';

import { useEffect } from 'react';
import { usageActions, usageOptOutCookie } from '@/lib/usage';

const storageKey = 'soi62.usage';
const sessionIdleMs = 30 * 60 * 1000;
const namedActions = new Set<string>(usageActions);

type UsageSession = {
  visitorId: string;
  sessionId: string;
  lastActivity: number;
};

function nextUsageSession(): UsageSession {
  const now = Date.now();
  const stored = localStorage.getItem(storageKey);
  const previous: Partial<UsageSession> | null = stored ? JSON.parse(stored) : null;
  const age = now - (previous?.lastActivity ?? 0);
  const continuing = age >= 0 && age < sessionIdleMs;
  const session = {
    visitorId: previous?.visitorId ?? crypto.randomUUID(),
    sessionId: continuing && previous?.sessionId ? previous.sessionId : crypto.randomUUID(),
    lastActivity: now,
  };
  localStorage.setItem(storageKey, JSON.stringify(session));
  return session;
}

function optedOut() {
  return document.cookie.split(/;\s*/).includes(`${usageOptOutCookie}=1`);
}

export function UsageAnalytics() {
  useEffect(() => {
    if (navigator.webdriver || optedOut()) return;

    function record(action: string) {
      if (optedOut()) return;
      try {
        const { visitorId, sessionId } = nextUsageSession();
        void fetch('/api/usage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, visitorId, sessionId }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // An unavailable browser store should never interrupt the study.
      }
    }

    function trackClick(event: MouseEvent) {
      const control = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-usage]') : null;
      if (!control || control.matches(':disabled, [aria-disabled="true"]')) return;
      const action = control.dataset.usage;
      if (action && namedActions.has(action)) record(action);
    }

    record('page-view');
    document.addEventListener('click', trackClick, true);
    return () => document.removeEventListener('click', trackClick, true);
  }, []);

  return null;
}
