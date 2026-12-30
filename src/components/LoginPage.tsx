import React, { useState } from 'react';
import { Check, Eye, EyeOff, Lock, Moon, RefreshCw, Sun, User, UserPlus } from 'lucide-react';
import type { AppAuthStorage } from '../lib/api';

const REMEMBER_FLAG_KEY = 'kodesync_remember_username_enabled';
const REMEMBER_USERNAME_KEY = 'kodesync_saved_username';

function readRememberedAuth(): { remember: boolean; username: string } {
  try {
    const remember = window.localStorage.getItem(REMEMBER_FLAG_KEY) === 'true';
    const saved = remember ? window.localStorage.getItem(REMEMBER_USERNAME_KEY) || '' : '';
    return { remember, username: saved };
  } catch {
    return { remember: false, username: '' };
  }
}

function writeRememberedAuth(remember: boolean, username: string): void {
  try {
    if (remember) {
      window.localStorage.setItem(REMEMBER_FLAG_KEY, 'true');
      const trimmed = username.trim();
      if (trimmed) {
        window.localStorage.setItem(REMEMBER_USERNAME_KEY, trimmed);
      } else {
        window.localStorage.removeItem(REMEMBER_USERNAME_KEY);
      }
    } else {
      window.localStorage.removeItem(REMEMBER_FLAG_KEY);
      window.localStorage.removeItem(REMEMBER_USERNAME_KEY);
    }
  } catch {
    // Abaikan jika browser memblokir localStorage
  }
}

interface LoginPageProps {
  storage: AppAuthStorage;
  defaultTab?: 'login' | 'register';
  darkMode: boolean;
  isSubmitting: boolean;
  error: string;
  sheetError?: string;
  statusError?: string;
  onClearError: () => void;
  onToggleTheme: () => void;
  onLogin: (username: string, password: string) => void;
  onRegister: (username: string, name: string, password: string, confirmPassword: string) => void;
}

export function LoginPage(props: LoginPageProps) {
  const [initialRemembered] = useState(readRememberedAuth);
  const [tab, setTab] = useState<'login' | 'register'>(props.defaultTab || 'login');
  const [username, setUsername] = useState(initialRemembered.username);
  const [rememberUsername, setRememberUsername] = useState(initialRemembered.remember);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const isRegister = tab === 'register';

  const switchTab = (next: 'login' | 'register'): void => {
    setTab(next);
    props.onClearError();
  };

  const handleUsernameChange = (nextValue: string): void => {
    setUsername(nextValue);
    if (rememberUsername) {
      writeRememberedAuth(true, nextValue);
    }
  };

  const handleToggleRememberUsername = (): void => {
    const next = !rememberUsername;
    setRememberUsername(next);
    writeRememberedAuth(next, username);
  };

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    writeRememberedAuth(rememberUsername, username);
    if (isRegister) {
      props.onRegister(username.trim(), name.trim(), password, confirmPassword);
    } else {
      props.onLogin(username.trim(), password);
    }
  };

  const canSubmit = isRegister
    ? username.trim().length >= 3 && password.length >= 6 && password === confirmPassword
    : Boolean(username.trim()) && Boolean(password);

  return (
    <div className="openrouter-canvas-bg relative flex min-h-screen items-center justify-center p-4">
      <button
        type="button"
        onClick={props.onToggleTheme}
        title={props.darkMode ? 'Mode Terang' : 'Mode Gelap'}
        className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
      >
        {props.darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Brand */}
        <div className="mb-5 flex flex-col items-center text-center">
          <span className="mb-2.5 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-5 w-5"
              aria-hidden="true"
            >
              <path d="M5 12h6l4-6h4" />
              <path d="M11 12l4 6h4" />
              <circle cx="5" cy="12" r="1.5" />
              <circle cx="19" cy="6" r="1.5" />
              <circle cx="19" cy="18" r="1.5" />
            </svg>
          </span>
          <h1 className="font-display text-[19px] font-bold tracking-tight text-slate-900 dark:text-white">
            KodeSync Studio
          </h1>
        </div>

        {/* Tab Masuk / Daftar Akun */}
        <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => switchTab('login')}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition-colors ${
              !isRegister
                ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-indigo-200'
            }`}
          >
            Masuk
          </button>
          <button
            type="button"
            onClick={() => switchTab('register')}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition-colors ${
              isRegister
                ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-indigo-200'
            }`}
          >
            Daftar Akun
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {isRegister && (
            <div className="space-y-1">
              <label
                htmlFor="app-auth-name"
                className="text-[12px] font-medium text-slate-700 dark:text-slate-300"
              >
                Nama
              </label>
              <div className="relative">
                <UserPlus className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="app-auth-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  placeholder="Nama lengkap"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3.5 text-[13px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label
              htmlFor="app-auth-username"
              className="text-[12px] font-medium text-slate-700 dark:text-slate-300"
            >
              Username
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="app-auth-username"
                type="text"
                value={username}
                onChange={(e) => handleUsernameChange(e.target.value)}
                autoFocus={!initialRemembered.username}
                autoComplete="username"
                placeholder="Username"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3.5 text-[13px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="app-auth-password"
              className="text-[12px] font-medium text-slate-700 dark:text-slate-300"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="app-auth-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus={Boolean(initialRemembered.username) && !isRegister}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                placeholder="Password"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-10 text-[13px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                title={showPassword ? 'Sembunyikan' : 'Tampilkan'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-indigo-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {!isRegister && (
            <label
              htmlFor="app-auth-remember-username"
              className="flex cursor-pointer select-none items-center gap-2.5 pt-0.5"
            >
              <input
                id="app-auth-remember-username"
                type="checkbox"
                checked={rememberUsername}
                onChange={handleToggleRememberUsername}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                  rememberUsername
                    ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                    : 'border-slate-300 bg-slate-50 text-transparent hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950'
                }`}
              >
                <Check className="h-3 w-3 stroke-[3]" />
              </span>
              <span className="text-[12.5px] text-slate-600 dark:text-slate-300">
                Ingat username
              </span>
            </label>
          )}

          {isRegister && (
            <div className="space-y-1">
              <label
                htmlFor="app-auth-confirm"
                className="text-[12px] font-medium text-slate-700 dark:text-slate-300"
              >
                Konfirmasi Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="app-auth-confirm"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Ulangi password"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3.5 text-[13px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          {props.error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
              {props.error}
            </div>
          )}

          <button
            type="submit"
            disabled={props.isSubmitting || !canSubmit}
            className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
          >
            {props.isSubmitting && <RefreshCw className="h-4 w-4 animate-spin" />}
            {props.isSubmitting
              ? isRegister
                ? 'Mendaftarkan...'
                : 'Masuk...'
              : isRegister
              ? 'Daftar Akun'
              : 'Masuk'}
          </button>
        </form>

        {(props.statusError || props.sheetError) && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {props.statusError || props.sheetError}
          </div>
        )}

        <p className="mt-4 text-center text-[11px] text-slate-400">
          {props.statusError
            ? 'Status server belum terhubung'
            : props.storage === 'sheets'
            ? 'Akun tersimpan di Google Sheets'
            : 'Mode preview lokal'}
        </p>
      </div>
    </div>
  );
}
