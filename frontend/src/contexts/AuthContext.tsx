import React, { createContext, useContext, useEffect, useState } from 'react';
import { authApi } from '../lib/api';

export interface User {
  id: number;
  uuid: string;
  username: string;
  fullName: string;
  email: string;
  phone?: string;
  tenantId: number;
  branchId?: number;
  roles: string[];
  status: string;
  mfaEnabled: boolean;
  tenantName?: string;
  plan?: string;
  subscriptionStatus?: string;
  queueMode?: boolean;
  queueOpeningMinutesBefore?: number;
  timezone?: string;
  isDemo?: boolean;
  demoIgnoreSessionHours?: boolean;
  enabledFeatures?: string[];
}

interface AuthCtx {
  user: User | null;
  isLoading: boolean;
  login: (username: string, password: string, tenantId: number, mfaCode?: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshEntitlements: () => Promise<void>;
  hasRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshEntitlements = async () => {
    const token = localStorage.getItem('accessToken');
    if (!token) return;
    try {
      const ent = await authApi.getEntitlements();
      setUser((prev) => {
        if (!prev) return prev;
        const next: User = {
          ...prev,
          tenantName: ent.tenantName ?? prev.tenantName,
          plan: ent.planCode ?? prev.plan,
          subscriptionStatus: ent.subscriptionStatus ?? prev.subscriptionStatus,
          queueMode: Boolean(ent.queueMode ?? prev.queueMode),
          queueOpeningMinutesBefore: ent.queueOpeningMinutesBefore ?? prev.queueOpeningMinutesBefore ?? 60,
          timezone: ent.timezone ?? prev.timezone ?? 'Asia/Kolkata',
          isDemo: Boolean(ent.isDemo ?? prev.isDemo),
          demoIgnoreSessionHours: Boolean(ent.demoIgnoreSessionHours ?? prev.demoIgnoreSessionHours),
          enabledFeatures: Array.isArray(ent.enabledFeatures) ? ent.enabledFeatures : prev.enabledFeatures,
        };
        localStorage.setItem('user', JSON.stringify(next));
        return next;
      });
    } catch {
      /* ignore transient refresh failure */
    }
  };

  useEffect(() => {
    const stored = localStorage.getItem('user');
    const token = localStorage.getItem('accessToken');
    if (stored && token) {
      try {
        setUser(JSON.parse(stored));
        void refreshEntitlements();
      } catch {
        localStorage.clear();
      }
    }
    setIsLoading(false);
  }, []);

  const login = async (username: string, password: string, tenantId: number, mfaCode?: string): Promise<User> => {
    const data = await authApi.login({ username, password, tenantId, mfaCode });
    if (data.mfaRequired) throw new Error('MFA_REQUIRED');
    localStorage.setItem('accessToken', data.accessToken);
    localStorage.setItem('refreshToken', data.refreshToken);
    localStorage.setItem('user', JSON.stringify(data.user));
    setUser(data.user);
    await refreshEntitlements();
    return data.user as User;
  };

  const logout = async () => {
    try { await authApi.logout(); } catch { /* ignore */ }
    localStorage.clear();
    setUser(null);
  };

  const hasRole = (...roles: string[]) =>
    !!user && roles.some((r) => user.roles.includes(r));

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout, refreshEntitlements, hasRole }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
