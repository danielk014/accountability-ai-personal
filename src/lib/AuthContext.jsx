import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase } from '@/api/supabaseClient';
import { supabaseDB, _setUser, _clearUser } from '@/api/supabaseDB';
import { hydrateStorage, clearStorage } from '@/api/supabaseStorage';
import { queryClientInstance } from '@/lib/query-client';
import { setCurrentUser, clearCurrentUser } from '@/lib/userStore';

const AuthContext = createContext();

function buildUserObj(u) {
  return {
    id:        u.id,
    email:     u.email,
    full_name: u.user_metadata?.name || u.email.split('@')[0],
    picture:   u.user_metadata?.picture,
  };
}

export const AuthProvider = ({ children }) => {
  const [user, setUser]                             = useState(null);
  const [loading, setLoading]                       = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  useEffect(() => {
    let active = true;
    let hydratedUserId = null;
    let hydratedAt = 0;
    const applySession = u => {
      if (!active) return;
      _setUser(u.id, u.email);
      setCurrentUser(u.email);
      // Supabase can emit SIGNED_IN again on focus. Do not clear and reload
      // the entire cache repeatedly. A later focus can still refresh other-device changes.
      if (hydratedUserId !== u.id || Date.now() - hydratedAt > 30_000) {
        hydratedUserId = u.id;
        hydratedAt = Date.now();
        hydrateStorage(u.id).catch(() => {});
      }
      const next = buildUserObj(u);
      setUser(previous => previous?.id === next.id && previous?.email === next.email && previous?.full_name === next.full_name && previous?.picture === next.picture ? previous : next);
    };

    // Step 1: restore session immediately, hydrate storage in the background
    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user && active) {
          applySession(session.user);
        }
      } catch {}
      if (active) setLoading(false);
    };

    initAuth();

    // Step 2: listen for subsequent auth changes (sign in, sign out, token refresh, recovery)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'INITIAL_SESSION') return; // already handled by initAuth() above

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        return;
      }

      if (session?.user) {
        applySession(session.user);
      } else {
        hydratedUserId = null;
        _clearUser();
        clearCurrentUser();
        clearStorage();
        queryClientInstance.clear();
        setUser(null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const session = await supabaseDB.auth.login(email, password);
    queryClientInstance.clear();
    return session;
  }, []);

  const register = useCallback(async (email, password, name) => {
    const session = await supabaseDB.auth.register(email, password, name);
    queryClientInstance.clear();
    return session;
  }, []);

  const logout = useCallback(async () => {
    _clearUser();
    clearCurrentUser();
    clearStorage();
    queryClientInstance.clear();
    setUser(null);
    try { await supabaseDB.auth.logout(); } catch {}
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated: !!user,
      isLoading: loading,
      isPasswordRecovery,
      clearPasswordRecovery,
      login,
      register,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
};
