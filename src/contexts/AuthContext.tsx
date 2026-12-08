import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch } from '../services/api';
import { supabase } from '../services/supabaseClient';
import type { StorageUsage, UserProfile, UserSettings } from '../types/drive';

interface AuthStatus {
  needsAdminSetup: boolean;
  googleClientId: string | null;
  supabaseConfigured: boolean;
}

interface AuthContextValue {
  token: string | null;
  user: UserProfile | null;
  storage: StorageUsage | null;
  settings: UserSettings | null;
  authStatus: AuthStatus | null;
  backendUnavailable: boolean;
  isLoading: boolean;
  supabaseRecoveryMode: boolean;
  oauthError: string | null;
  clearOauthError: () => void;
  clearSupabaseRecovery: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, fullName: string, password: string) => Promise<void>;
  setupAdmin: (email: string, fullName: string, password: string) => Promise<void>;
  loginWithGoogleCredential: (credential: string) => Promise<void>;
  logout: () => void;
  refreshMe: () => Promise<void>;
  setStorage: (storage: StorageUsage) => void;
  setSettings: (settings: UserSettings) => void;
  setUser: (user: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function urlIndicatesRecovery(): boolean {
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const searchParams = new URLSearchParams(window.location.search);
  return hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Token kept strictly in React memory (never persisted in localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [supabaseRecoveryMode, setSupabaseRecoveryMode] = useState<boolean>(() =>
    urlIndicatesRecovery()
  );
  const [oauthError, setOauthError] = useState<string | null>(null);

  const recoveryRef = useRef(supabaseRecoveryMode);
  const lastExchangedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    recoveryRef.current = supabaseRecoveryMode;
  }, [supabaseRecoveryMode]);

  const applySession = useCallback(
    (data: {
      token: string;
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }) => {
      setToken(data.token);
      setUser(data.user);
      setStorage(data.storage);
      setSettings(data.settings);
      setAuthStatus((prev) => (prev ? { ...prev, needsAdminSetup: false } : prev));
    },
    []
  );

  const exchangeSupabaseAccessToken = useCallback(
    async (accessToken: string) => {
      if (!accessToken || recoveryRef.current) return;
      if (lastExchangedTokenRef.current === accessToken) return;
      lastExchangedTokenRef.current = accessToken;

      try {
        setOauthError(null);
        const res = await apiFetch<{
          token: string;
          user: UserProfile;
          storage: StorageUsage;
          settings: UserSettings;
        }>('/api/auth/supabase-session', {
          method: 'POST',
          body: JSON.stringify({ accessToken }),
        });
        applySession(res);
      } catch (err) {
        lastExchangedTokenRef.current = null;
        setOauthError(err instanceof Error ? err.message : 'Google Sign-In via Supabase failed');
      }
    },
    [applySession]
  );

  const loadStatus = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
      setBackendUnavailable(false);
    } catch {
      setBackendUnavailable(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!supabase) return;

    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const session = data.session;
      if (session?.access_token && !recoveryRef.current) {
        exchangeSupabaseAccessToken(session.access_token);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        recoveryRef.current = true;
        setSupabaseRecoveryMode(true);
        return;
      }
      if (event === 'SIGNED_OUT') {
        lastExchangedTokenRef.current = null;
        return;
      }
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session?.access_token) {
        if (!recoveryRef.current) {
          exchangeSupabaseAccessToken(session.access_token);
        }
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [exchangeSupabaseAccessToken]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{
      token: string;
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    applySession(res);
  };

  const register = async (email: string, fullName: string, password: string) => {
    const res = await apiFetch<{
      token: string;
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, fullName, password }),
    });
    applySession(res);
  };

  const setupAdmin = async (email: string, fullName: string, password: string) => {
    const res = await apiFetch<{
      token: string;
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify({ email, fullName, password }),
    });
    applySession(res);
  };

  const loginWithGoogleCredential = async (credential: string) => {
    const res = await apiFetch<{
      token: string;
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    });
    applySession(res);
  };

  const refreshMe = useCallback(async () => {
    if (!token) return;
    const res = await apiFetch<{
      user: UserProfile;
      storage: StorageUsage;
      settings: UserSettings;
    }>('/api/auth/me', {}, token);
    setUser(res.user);
    setStorage(res.storage);
    setSettings(res.settings);
  }, [token]);

  const clearSupabaseRecovery = useCallback(() => {
    recoveryRef.current = false;
    setSupabaseRecoveryMode(false);
  }, []);

  const clearOauthError = useCallback(() => {
    setOauthError(null);
  }, []);

  const logout = () => {
    lastExchangedTokenRef.current = null;
    setToken(null);
    setUser(null);
    setStorage(null);
    setSettings(null);
    supabase?.auth.signOut().catch(() => {});
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        storage,
        settings,
        authStatus,
        backendUnavailable,
        isLoading,
        supabaseRecoveryMode,
        oauthError,
        clearOauthError,
        clearSupabaseRecovery,
        login,
        register,
        setupAdmin,
        loginWithGoogleCredential,
        logout,
        refreshMe,
        setStorage,
        setSettings,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
