import React, { useEffect, useState } from 'react';
import { getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { Download } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { isDesktopApp } from '../audio/vstBridge';

const DOWNLOAD_INSTALLER_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicSTUDIO-Setup.exe';

function formatAuthError(err: unknown, desktop: boolean): { message: string; offerRedirect: boolean } {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/popup-closed-by-user') {
    return { message: 'Sign-in was canceled.', offerRedirect: false };
  }
  if (code === 'auth/popup-blocked') {
    return {
      message: desktop
        ? 'The desktop app blocked the Google Sign-In popup. Update to the latest Windows build or use Redirect Sign-In below.'
        : 'Popup was blocked. Please allow popups for this site and try again.',
      offerRedirect: desktop,
    };
  }
  if (code === 'auth/unauthorized-domain') {
    return {
      message:
        'This domain is not yet authorized in Firebase Auth (add tauri.localhost under Authentication → Settings → Authorized domains for the desktop app).',
      offerRedirect: false,
    };
  }
  if (code === 'auth/missing-initial-state') {
    return {
      message:
        'Desktop redirect sign-in lost its session state in WebView2. Update to the latest Windows build so popup sign-in can open natively.',
      offerRedirect: false,
    };
  }
  const base = err instanceof Error ? err.message : 'Failed to sign in with Google.';
  return {
    message: code ? `${base} (${code})` : base,
    offerRedirect: false,
  };
}

export const AuthGate: React.FC = () => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offerRedirect, setOfferRedirect] = useState(false);
  const desktop = isDesktopApp();

  useEffect(() => {
    let active = true;
    getRedirectResult(auth).catch((err) => {
      if (!active) return;
      const formatted = formatAuthError(err, desktop);
      setError(formatted.message);
      setOfferRedirect(formatted.offerRedirect);
    });
    return () => {
      active = false;
    };
  }, [desktop]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    setOfferRedirect(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const formatted = formatAuthError(err, desktop);
      setError(formatted.message);
      setOfferRedirect(formatted.offerRedirect);
    } finally {
      setSigningIn(false);
    }
  };

  const handleRedirectSignIn = async () => {
    setSigningIn(true);
    setError(null);
    setOfferRedirect(false);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      const formatted = formatAuthError(err, desktop);
      setError(formatted.message);
      setOfferRedirect(false);
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#111317] text-[#ECEEF2] flex flex-col">
      <header className="h-14 px-6 border-b border-[#2B303A] bg-[#181B21] flex items-center justify-between">
        <span className="text-[18px] font-bold tracking-tight flex items-baseline select-none">
          <span className="text-white">DOMPIC</span>
          <span className="bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] bg-clip-text text-transparent font-semibold">
            STUDIO
          </span>
        </span>
        <a
          href={DOWNLOAD_INSTALLER_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="h-8 px-3.5 rounded-md border border-[#2B303A] bg-[#111317] text-xs font-medium text-[#C5CBD6] hover:text-white hover:border-[#3E4554] flex items-center gap-1.5 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Windows .exe</span>
        </a>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl bg-[#181B21] border border-[#2B303A] p-8 space-y-6 shadow-2xl">
          <div className="space-y-2 text-center">
            <h1 className="text-3xl font-bold tracking-tight flex items-baseline justify-center">
              <span className="text-white">DOMPIC</span>
              <span className="bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] bg-clip-text text-transparent font-semibold">
                STUDIO
              </span>
            </h1>
            <p className="text-sm text-[#8E96A4] leading-relaxed">
              Sign in with Google to access your cloud projects dashboard and sync sessions across preview and Windows.
            </p>
          </div>

          {error && (
            <div className="text-xs text-[#FCA5A5] bg-[#DC2626]/15 border border-[#EF4444]/40 rounded-md px-3.5 py-2.5 leading-relaxed">
              {error}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={signingIn}
              className="w-full h-11 px-4 rounded-lg bg-white text-[#111317] text-sm font-semibold hover:bg-[#F3F4F6] active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-3 transition-all shadow-sm"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
            </button>

            {offerRedirect && (
              <button
                type="button"
                onClick={() => void handleRedirectSignIn()}
                disabled={signingIn}
                className="w-full h-9 px-4 rounded-lg border border-[#2B303A] bg-[#111317] text-xs font-medium text-[#C5CBD6] hover:text-white hover:border-[#3E4554] disabled:opacity-60 transition-colors"
              >
                Try Redirect Sign-In
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
