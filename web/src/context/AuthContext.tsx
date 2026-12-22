import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signInWithCredential,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from '../lib/firebase';
import { registerPlugin } from '@capacitor/core';
import { getMe, registerShop as registerShopDoc, watchShop, latestVerification as fetchLatestVerification } from '../lib/data/session';
import { AdminRole, User, Shop, ShopVerification, RegisterShopPayload } from '@yorbalance/shared';
import { setActiveShop } from '../lib/api';
import { sendEmailVerification } from 'firebase/auth';
import { resolveAdminRole } from '../lib/adminAccess';
import { isAndroidApp, isMobileWebOrPwa, shouldFallbackToGoogleRedirect } from '../lib/platform';

interface GoogleAuthNativePlugin {
  signIn(options?: { webClientId?: string }): Promise<{ idToken: string; email?: string }>;
}
const GoogleAuthNative = registerPlugin<GoogleAuthNativePlugin>('GoogleAuth');
import { friendlyAuthError } from '../lib/authErrors';

interface AuthContextType {
  user: User | null;
  shop: Shop | null;
  latestVerification: ShopVerification | null;
  loading: boolean;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  isApproved: boolean;
  isPending: boolean;
  isRejected: boolean;
  authRedirectError: string | null;
  clearAuthRedirectError: () => void;
  loginWithEmail: (email: string, pass: string, remember?: boolean) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginAsAdmin: (email: string, pass: string) => Promise<void>;
  loginAsAdminWithGoogle: () => Promise<void>;
  registerShop: (email: string, pass: string, shopPayload: Omit<RegisterShopPayload, 'email'>) => Promise<void>;
  sendResetEmail: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [latestVerification, setLatestVerification] = useState<ShopVerification | null>(null);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);
  const clearAuthRedirectError = useCallback(() => setAuthRedirectError(null), []);
  const shopWatch = useRef<(() => void) | null>(null);
  const inFlightRefresh = useRef<Promise<void> | null>(null);

  // Keep the data layer pointed at the signed-in user's own shop.
  useEffect(() => {
    setActiveShop(shop);
  }, [shop]);

  const clear = () => {
    shopWatch.current?.();
    shopWatch.current = null;
    setActiveShop(null);
    setUser(null);
    setShop(null);
    setLatestVerification(null);
    setAdminRole(null);
  };

  const refreshSession = useCallback(async () => {
    if (inFlightRefresh.current) return inFlightRefresh.current;
    const run = (async () => {
      try {
        if (auth.currentUser) {
          setAdminRole(await resolveAdminRole());
        } else {
          setAdminRole(null);
        }
        const me = await getMe();
        if (!me) {
          // Signed in to Firebase but no shop registered yet (e.g. first Google sign-in).
          shopWatch.current?.();
          shopWatch.current = null;
          setUser(auth.currentUser ? {
            id: auth.currentUser.uid, firebase_uid: auth.currentUser.uid, shop_id: null,
            email: auth.currentUser.email ?? '', role: 'OWNER',
            created_at: auth.currentUser.metadata.creationTime ?? new Date().toISOString()
          } : null);
          setShop(null);
          setLatestVerification(null);
          return;
        }
        setUser(me.user);
        setActiveShop(me.shop);
        setShop(me.shop);
        setLatestVerification(me.latest_verification ?? null);
        // Live status: approval/rejection by the admin shows up immediately.
        shopWatch.current?.();
        shopWatch.current = me.shop
          ? watchShop(me.shop.id, async s => {
              setActiveShop(s);
              setShop(s);
              if (s) setLatestVerification(await fetchLatestVerification(s.id));
            })
          : null;
      } catch (err) {
        console.error('Session refresh failed:', err);
        clear();
      } finally {
        setLoading(false);
        inFlightRefresh.current = null;
      }
    })();
    inFlightRefresh.current = run;
    return run;
  }, []);

  useEffect(() => {
    // Complete any Google redirect sign-in (mobile browser / blocked popup fallback).
    getRedirectResult(auth)
      .then(async result => {
        if (!result?.user) return;
        const wasAdmin = sessionStorage.getItem('yl_google_redirect_admin') === '1';
        sessionStorage.removeItem('yl_google_redirect_admin');
        if (wasAdmin) {
          await requireAdminAfterSignIn();
        }
      })
      .catch(err => {
        sessionStorage.removeItem('yl_google_redirect_admin');
        setAuthRedirectError(friendlyAuthError(err, 'Google sign-in was canceled or failed.'));
      });
    const unsub = onAuthStateChanged(auth, async fbUser => {
      if (fbUser) {
        await refreshSession();
      } else {
        clear();
        setLoading(false);
      }
    });
    return () => {
      unsub();
      shopWatch.current?.();
    };
  }, [refreshSession]);

  const withLoading = async (fn: () => Promise<void>) => {
    setLoading(true);
    try {
      await fn();
    } finally {
      setLoading(false);
    }
  };

  const loginWithEmail = async (email: string, pass: string, remember = true) => {
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
    await signInWithEmailAndPassword(auth, email.trim(), pass);
    await refreshSession();
  };

  // Admin access: super-admin email, custom claim, portal membership or a pending invite
  // (see lib/adminAccess.ts). Invites need a verified email.
  const requireAdminAfterSignIn = async () => {
    const u = auth.currentUser!;
    if (!(await resolveAdminRole(true))) {
      if (!u.emailVerified) {
        try { await sendEmailVerification(u); } catch { /* rate limited */ }
        await signOut(auth);
        throw new Error('Please verify your email first. We sent a link to your inbox; open it, then sign in again.');
      }
      await signOut(auth);
      throw new Error('This account does not have administrator access.');
    }
    await refreshSession();
  };
  const loginAsAdmin = async (email: string, pass: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), pass);
    await requireAdminAfterSignIn();
  };

  const signInGoogleWithFallback = async (isAdminFlow = false) => {
    setAuthRedirectError(null);
    await setPersistence(auth, browserLocalPersistence);
    if (isAndroidApp) {
      const webClientId = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined;
      const nativeRes = await GoogleAuthNative.signIn(webClientId ? { webClientId } : undefined);
      const cred = GoogleAuthProvider.credential(nativeRes.idToken);
      await signInWithCredential(auth, cred);
      return true;
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    if (isMobileWebOrPwa()) {
      sessionStorage.setItem('yl_google_redirect_admin', isAdminFlow ? '1' : '0');
      await signInWithRedirect(auth, provider);
      return false;
    }
    try {
      await signInWithPopup(auth, provider);
    } catch (err: any) {
      if (shouldFallbackToGoogleRedirect(err?.code)) {
        sessionStorage.setItem('yl_google_redirect_admin', isAdminFlow ? '1' : '0');
        await signInWithRedirect(auth, provider);
        return false;
      }
      throw err;
    }
    return true;
  };

  const loginAsAdminWithGoogle = async () => {
    if (await signInGoogleWithFallback(true)) {
      await requireAdminAfterSignIn();
    }
  };

  const loginWithGoogle = async () => {
    if (await signInGoogleWithFallback(false)) {
      await refreshSession();
    }
  };

  const registerShop = (email: string, pass: string, shopPayload: Omit<RegisterShopPayload, 'email'>) =>
    withLoading(async () => {
      // A Google-signed-in user registering a shop already has a Firebase account.
      if (!auth.currentUser) {
        await createUserWithEmailAndPassword(auth, email.trim(), pass);
      }
      await registerShopDoc({ ...shopPayload, email: auth.currentUser?.email ?? email });
      await refreshSession();
    });

  const sendResetEmail = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const logout = () =>
    withLoading(async () => {
      // Unsubscribe all active Firestore listeners before clearing auth so they do not
      // fire permission-denied errors on sign-out.
      setActiveShop(null);
      clear();
      await signOut(auth);
    });

  return (
    <AuthContext.Provider
      value={{
        user,
        shop,
        latestVerification,
        loading,
        isAdmin: user?.role === 'ADMIN',
        adminRole,
        isApproved: shop?.status === 'APPROVED',
        isPending: shop?.status === 'PENDING',
        isRejected: shop?.status === 'REJECTED',
        authRedirectError,
        clearAuthRedirectError,
        loginWithEmail,
        loginWithGoogle,
        loginAsAdmin,
        loginAsAdminWithGoogle,
        registerShop,
        sendResetEmail,
        logout,
        refreshSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
};
