'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { UbecLogo } from './ubec-logo';
import { AccountMenu } from './workspace-account-menu';
import { NotificationBell } from './notifications/notification-bell';
import type { LocalUser } from '@/lib/local-session';
import { canManageSchoolRegister, canManageStateUsers } from '@/lib/subeb-access';

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback);
  window.addEventListener('popstate', callback);
  return () => {
    window.removeEventListener('hashchange', callback);
    window.removeEventListener('popstate', callback);
  };
}

type HeaderUser = LocalUser & { canManageSchools?: boolean };

export function SubebHeader({ user, plan = false, users = false, schools = false, procurement = false }: { user?: HeaderUser | null; plan?: boolean; users?: boolean; schools?: boolean; procurement?: boolean; observations?: boolean }) {
  const [sessionUser, setSessionUser] = useState<HeaderUser | null>(null);
  useEffect(() => {
    if (user !== undefined) return;
    const controller = new AbortController();
    void fetch('/api/auth/session', { cache: 'no-store', signal: controller.signal })
      .then(async response => response.ok ? await response.json() as { user?: LocalUser | null } : null)
      .then(result => { if (!controller.signal.aborted) setSessionUser(result?.user ?? null); })
      .catch(() => {});
    return () => controller.abort();
  }, [user]);
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  const plansActive = plan || hash === '#action-plans';
  const current = user === undefined ? sessionUser : user;
  return <header className="subeb-header">
    <div className="subeb-navigation-capsule">
      <a href="/dashboard" className="subeb-header-brand" aria-label="BEAPMS Portal overview"><UbecLogo /><span>BEAPMS Portal</span></a>
      <nav aria-label="SUBEB navigation">
        <a href="/dashboard#action-plans" aria-current={plansActive ? (plan ? 'page' : 'location') : undefined}>Plans</a>
        {canManageSchoolRegister(current?.role, current?.isBeapChair, current?.canManageSchools) && <a href="/schools" aria-current={schools ? 'page' : undefined}>Schools</a>}
        {/* UBEC244: everyone in the state reads the price list; Procurement keeps it. */}
        {current && <a href="/procurement" aria-current={procurement ? 'page' : undefined}>Price list</a>}
        {/* UBEC292: observation requests were retired (UBEC217), so the SUBEB nav has no Observations link. Earlier requests
            stay reachable from their notifications and the plan page's observations card (/beap/observations). */}
        {canManageStateUsers(current?.role, current?.isBeapChair) && <a href="/users" aria-current={users ? 'page' : undefined}>Users</a>}
      </nav>
    </div>
    <div className="subeb-header-actions">
      <NotificationBell />
      <div className="subeb-header-account"><AccountMenu user={current} /></div>
    </div>
  </header>;
}
