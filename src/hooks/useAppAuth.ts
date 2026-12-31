/**
 * useAppAuth — mengelola sesi autentikasi akun aplikasi (Admin / User).
 *
 * Token sesi hanya disimpan di memori JS (via lib/api.ts), tidak pernah
 * ditulis ke localStorage maupun sessionStorage.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appAuthGetStatus,
  appAuthLogin,
  appAuthLogout,
  appAuthRegister,
  onAppAuthRequired,
  setAppSessionToken,
  type AppAuthStorage,
  type AppUser,
} from '../lib/api';
import type { PushToastFn } from './useToasts';

export interface UseAppAuthOptions {
  pushToast: PushToastFn;
  onLoggedOut?: () => void;
}

export function useAppAuth({ pushToast, onLoggedOut }: UseAppAuthOptions) {
  const [appAuthChecking, setAppAuthChecking] = useState(true);
  const [appAuthenticated, setAppAuthenticated] = useState(false);
  const [appAuthStorage, setAppAuthStorage] = useState<AppAuthStorage>('local');
  const [appAuthHasUsers, setAppAuthHasUsers] = useState(true);
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [appAuthError, setAppAuthError] = useState('');
  const [appAuthSheetError, setAppAuthSheetError] = useState('');
  const [appAuthStatusError, setAppAuthStatusError] = useState('');
  const [isAppAuthSubmitting, setIsAppAuthSubmitting] = useState(false);

  const isAdmin = appUser?.role === 'admin';
  const isAuthenticatedRef = useRef(appAuthenticated);
  isAuthenticatedRef.current = appAuthenticated;

  useEffect(() => {
    onAppAuthRequired(() => {
      if (!isAuthenticatedRef.current) return;
      isAuthenticatedRef.current = false;
      setAppAuthenticated(false);
      setAppUser(null);
      setAppAuthError('Sesi login telah berakhir. Silakan masuk kembali.');
    });
    return () => onAppAuthRequired(null);
  }, []);

  useEffect(() => {
    let active = true;
    appAuthGetStatus()
      .then((status) => {
        if (!active) return;
        setAppAuthStorage(status.storage);
        setAppAuthHasUsers(status.hasUsers);
        setAppAuthSheetError(status.sheetError || '');
        setAppAuthStatusError('');
        setAppUser(status.user);
        setAppAuthenticated(status.authenticated);
      })
      .catch((err) => {
        if (!active) return;
        setAppAuthenticated(false);
        setAppAuthStatusError(
          err instanceof Error ? err.message : 'Gagal memeriksa status server.'
        );
      })
      .finally(() => {
        if (active) setAppAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAppLogin = useCallback(
    async (username: string, password: string): Promise<void> => {
      setAppAuthError('');
      setIsAppAuthSubmitting(true);
      try {
        const res = await appAuthLogin(username, password);
        setAppSessionToken(res.token);
        setAppAuthStorage(res.storage);
        setAppUser(res.user);
        setAppAuthHasUsers(true);
        setAppAuthenticated(true);
      } catch (err) {
        setAppAuthError(err instanceof Error ? err.message : 'Login gagal.');
      } finally {
        setIsAppAuthSubmitting(false);
      }
    },
    []
  );

  const handleAppRegister = useCallback(
    async (
      username: string,
      name: string,
      password: string,
      confirmPassword: string
    ): Promise<void> => {
      setAppAuthError('');
      setIsAppAuthSubmitting(true);
      try {
        const res = await appAuthRegister(username, name, password, confirmPassword);
        setAppSessionToken(res.token);
        setAppAuthStorage(res.storage);
        setAppUser(res.user);
        setAppAuthHasUsers(true);
        setAppAuthenticated(true);
        pushToast({
          type: 'success',
          title: `Akun @${res.user.username} terdaftar`,
          detail:
            res.storage === 'sheets'
              ? 'Tersimpan di tab Users Google Sheets.'
              : 'Aktif pada sesi preview lokal.',
        });
      } catch (err) {
        setAppAuthError(err instanceof Error ? err.message : 'Gagal mendaftarkan akun.');
      } finally {
        setIsAppAuthSubmitting(false);
      }
    },
    [pushToast]
  );

  const handleAppLogout = useCallback(async (): Promise<void> => {
    try {
      await appAuthLogout();
    } catch {
      // Jika pemanggilan logout ke server gagal (mis. jaringan terputus),
      // tetap lakukan pembersihan sesi lokal agar UI tidak terjebak dalam status login.
    }
    onLoggedOut?.();
    setAppAuthenticated(false);
    setAppUser(null);
    setAppAuthError('');
    appAuthGetStatus()
      .then((s) => {
        setAppAuthStorage(s.storage);
        setAppAuthHasUsers(s.hasUsers);
        setAppAuthSheetError(s.sheetError || '');
        setAppAuthStatusError('');
      })
      .catch(() => {});
  }, [onLoggedOut]);

  return {
    appAuthChecking,
    appAuthenticated,
    appAuthStorage,
    appAuthHasUsers,
    appUser,
    isAdmin,
    appAuthError,
    setAppAuthError,
    appAuthSheetError,
    appAuthStatusError,
    isAppAuthSubmitting,
    handleAppLogin,
    handleAppRegister,
    handleAppLogout,
  };
}
