/**
 * googleDriveAuth — autentikasi sisi klien untuk Google Drive via Firebase Auth.
 *
 * Access token OAuth hanya disimpan di memori JS (tidak pernah di localStorage
 * maupun sessionStorage) sesuai standar keamanan Google Workspace OAuth.
 */
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

let cachedAccessToken: string | null = null;

export const initDriveAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (signedInUser?: User | null) => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
        return;
      }
      // Coba dapatkan token OAuth drive secara diam-diam jika pengguna sudah login sebelumnya di browser
      try {
        const credentialResult = await user.getIdTokenResult(true);
        if (credentialResult && auth.currentUser) {
          // Jika token Firebase aktif tetapi akses token Drive kosong, coba ambil ulang lewat popup ringkas atau pertahankan user
          onAuthFailure?.(user);
        } else {
          onAuthFailure?.(user);
        }
      } catch {
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
};

export const googleDriveSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Gagal mendapatkan token akses Google Drive dari popup.');
  }
  cachedAccessToken = credential.accessToken;
  return { user: result.user, accessToken: cachedAccessToken };
};

export const getDriveAccessToken = (): string | null => cachedAccessToken;

export const clearCachedDriveToken = (): void => {
  cachedAccessToken = null;
};

export const googleDriveLogout = async (): Promise<void> => {
  cachedAccessToken = null;
  await auth.signOut();
};
