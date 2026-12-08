import React, { useState, useEffect } from 'react';
import {
  Cloud,
  ShieldCheck,
  ArrowRight,
  KeyRound,
  Mail,
  User,
  Lock,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../services/api';
import {
  isSupabaseConfigured,
  supabase,
  requestSupabasePasswordReset,
  updateSupabasePassword,
} from '../services/supabaseClient';

const CLOUD_HERO_IMAGE = '/src/assets/images/cloud_storage_hero_1796656618690.jpg';
const CLOUD_LOGO_IMAGE = '/src/assets/images/cloud_drive_emblem_1796655295998.jpg';

function clearResetUrlParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete('resetToken');
  url.searchParams.delete('email');
  url.searchParams.delete('type');
  url.hash = '';
  window.history.replaceState({}, '', `${url.pathname}${url.search}`);
}

export function AuthPage() {
  const {
    authStatus,
    backendUnavailable,
    supabaseRecoveryMode,
    oauthError,
    clearOauthError,
    clearSupabaseRecovery,
    login,
    register,
    setupAdmin,
  } = useAuth();

  const initialSearch = new URLSearchParams(window.location.search);
  const initialToken = initialSearch.get('resetToken') || '';
  const initialEmail = initialSearch.get('email') || '';

  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(() =>
    initialToken || supabaseRecoveryMode ? 'reset' : 'login'
  );

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [resetToken, setResetToken] = useState(initialToken);
  const [generatedResetLink, setGeneratedResetLink] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [infoMsg, setInfoMsg] = useState<string | null>(() =>
    initialToken || supabaseRecoveryMode
      ? 'Reset link verified. Enter and confirm your new password below.'
      : null
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [heroImgError, setHeroImgError] = useState(false);
  const [logoImgError, setLogoImgError] = useState(false);

  const isAdminClaim = Boolean(authStatus?.needsAdminSetup);

  useEffect(() => {
    if (supabaseRecoveryMode) {
      setMode('reset');
      setError(null);
      setInfoMsg('Recovery link verified. Choose a new password for your account.');
    }
  }, [supabaseRecoveryMode]);

  useEffect(() => {
    if (oauthError) {
      setError(oauthError);
    }
  }, [oauthError]);

  const handleOpenGeneratedLink = () => {
    if (!generatedResetLink) return;
    try {
      const parsed = new URL(generatedResetLink);
      const tokenParam = parsed.searchParams.get('resetToken') || '';
      const emailParam = parsed.searchParams.get('email') || email;
      window.history.replaceState({}, '', `${parsed.pathname}${parsed.search}`);
      setResetToken(tokenParam);
      if (emailParam) setEmail(emailParam);
      setPassword('');
      setConfirmPassword('');
      setGeneratedResetLink(null);
      setError(null);
      setInfoMsg('Reset link verified. Enter and confirm your new password below.');
      setMode('reset');
    } catch {
      setError('Invalid reset link format');
    }
  };

  const handleCopyResetLink = async () => {
    if (!generatedResetLink) return;
    try {
      await navigator.clipboard.writeText(generatedResetLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setError('Unable to copy link to clipboard');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    clearOauthError();
    setInfoMsg(null);
    setSubmitting(true);

    try {
      if (isAdminClaim) {
        await setupAdmin(email, fullName, password);
        return;
      }

      if (mode === 'login') {
        await login(email, password);
      } else if (mode === 'register') {
        await register(email, fullName, password);
      } else if (mode === 'forgot') {
        if (isSupabaseConfigured) {
          await requestSupabasePasswordReset(email.trim());
          setInfoMsg(
            'If an account matches that email, a password reset link has been sent to your inbox.'
          );
          setGeneratedResetLink(null);
        } else {
          const res = await apiFetch<{
            message: string;
            resetLink?: string;
            resetToken?: string;
          }>('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          setInfoMsg(res.message);
          if (res.resetLink) {
            setGeneratedResetLink(res.resetLink);
            if (res.resetToken) setResetToken(res.resetToken);
          } else {
            setGeneratedResetLink(null);
          }
        }
      } else if (mode === 'reset') {
        if (password.length < 8) {
          setError('Password must be at least 8 characters long.');
          setSubmitting(false);
          return;
        }
        if (password !== confirmPassword) {
          setError('New password and confirmation do not match.');
          setSubmitting(false);
          return;
        }

        if (supabaseRecoveryMode) {
          await updateSupabasePassword(password);
          await supabase?.auth.signOut();
          clearSupabaseRecovery();
          clearResetUrlParams();
          setPassword('');
          setConfirmPassword('');
          setInfoMsg('Your password has been updated. Sign in with your new password.');
          setMode('login');
        } else {
          const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({ email, resetToken, newPassword: password }),
          });
          clearResetUrlParams();
          setResetToken('');
          setPassword('');
          setConfirmPassword('');
          setInfoMsg(res.message);
          setMode('login');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const resetToLogin = () => {
    setError(null);
    clearOauthError();
    setInfoMsg(null);
    setGeneratedResetLink(null);
    setResetToken('');
    setPassword('');
    setConfirmPassword('');
    clearResetUrlParams();
    if (supabaseRecoveryMode) {
      supabase?.auth.signOut().catch(() => {});
      clearSupabaseRecovery();
    }
    setMode('login');
  };

  const hasVerifiedTokenFromLink = mode === 'reset' && (Boolean(resetToken) || supabaseRecoveryMode);

  return (
    <div className="min-h-screen bg-[#F5F8FC] flex items-center justify-center p-4 sm:p-6 lg:p-10">
      <div className="w-full max-w-5xl bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Visual Showcase Column (Desktop Left / Mobile Top Banner) */}
        <div className="lg:col-span-6 bg-[#EBF3FF] flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-200/70">
          <div className="relative h-44 sm:h-56 lg:h-72 w-full overflow-hidden bg-[#E3EEFF]">
            {!heroImgError ? (
              <img
                src={CLOUD_HERO_IMAGE}
                alt="MY CLOUD DRIVE minimalist cloud storage architecture"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#E3EEFF]">
                <Cloud className="w-16 h-16 text-[#1D63DC]" />
              </div>
            )}
          </div>

          <div className="p-6 sm:p-8 lg:p-10 space-y-5 flex-1 flex flex-col justify-center">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#1D63DC] tracking-wide">
                Personal & Team Cloud Storage
              </p>
              <h2 className="font-display font-bold text-xl sm:text-2xl text-slate-900 text-balance leading-snug">
                Fast, resumable storage for all your files and folders.
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Upload large files reliably, organize nested directories, preview documents inline, and share with granular access controls.
              </p>
            </div>

            <div className="hidden sm:grid grid-cols-1 gap-2.5 pt-2 border-t border-blue-200/60 text-xs text-slate-700">
              <div className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#1D63DC] shrink-0" />
                <span>100 GB storage capacity with real-time quota management</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#1D63DC] shrink-0" />
                <span>Resumable chunked uploads with pause, resume, and folder sync</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Check className="w-4 h-4 text-[#1D63DC] shrink-0" />
                <span>Private signed previews & password-protected share links</span>
              </div>
            </div>
          </div>
        </div>

        {/* Auth Form Column */}
        <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 flex flex-col justify-center">
          {/* Brand Logo Lockup */}
          <div className="flex items-center gap-3 mb-6">
            {!logoImgError ? (
              <img
                src={CLOUD_LOGO_IMAGE}
                alt="MY CLOUD DRIVE logo"
                referrerPolicy="no-referrer"
                onError={() => setLogoImgError(true)}
                className="w-11 h-11 rounded-2xl object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-2xl bg-[#1D63DC] flex items-center justify-center text-white shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="font-display font-bold text-lg sm:text-xl tracking-tight text-slate-900 truncate">
                MY CLOUD DRIVE
              </h1>
              <p className="text-xs text-slate-500">Secure Cloud Workspace</p>
            </div>
          </div>

          {isAdminClaim ? (
            <div className="mb-5 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#1D63DC] shrink-0 mt-0.5" />
              <span>
                First-run setup: create your personal administrator account to initialize your 100 GB drive.
              </span>
            </div>
          ) : (
            (mode === 'login' || mode === 'register') && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    clearOauthError();
                    setInfoMsg(null);
                    setMode('login');
                  }}
                  className={`h-10 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-[#1D63DC] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    clearOauthError();
                    setInfoMsg(null);
                    setMode('register');
                  }}
                  className={`h-10 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white text-[#1D63DC] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )
          )}

          {(mode === 'forgot' || mode === 'reset') && !isAdminClaim && (
            <div className="mb-5">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {mode === 'forgot' ? 'Forgot your password?' : 'Set a new password'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {mode === 'forgot'
                  ? 'Enter your account email to generate a secure single-use password reset link.'
                  : 'Create a strong new password (at least 8 characters) to regain access.'}
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {backendUnavailable && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <p className="font-semibold">Backend server is not connected on this domain</p>
                <p className="leading-relaxed">
                  This static deployment needs the Node.js backend running (for example on Render or Railway) with <span className="font-mono">VITE_API_BASE_URL</span> set in your frontend environment variables, or deploy the full-stack app directly to Render.
                </p>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            {infoMsg && (
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 space-y-2.5">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#1D63DC] shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{infoMsg}</p>
                </div>
                {generatedResetLink && (
                  <div className="pt-2 border-t border-blue-200/80 space-y-2">
                    <p className="text-[11px] font-semibold text-blue-800">
                      Preview Email Reset Link (expires in 15 minutes):
                    </p>
                    <div className="p-2 rounded-lg bg-white border border-blue-200 font-mono text-[11px] text-slate-700 break-all">
                      {generatedResetLink}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleOpenGeneratedLink}
                        className="h-9 px-3 rounded-lg bg-[#1D63DC] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Reset Link</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyResetLink}
                        className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 border border-blue-200 text-blue-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {(isAdminClaim || mode === 'register') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
                  />
                </div>
              </div>
            )}

            {(isAdminClaim ||
              mode === 'login' ||
              mode === 'register' ||
              mode === 'forgot' ||
              (mode === 'reset' && !supabaseRecoveryMode)) && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="email"
                    required
                    readOnly={hasVerifiedTokenFromLink && Boolean(email)}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className={`w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none ${
                      hasVerifiedTokenFromLink && email ? 'bg-slate-50 text-slate-600' : ''
                    }`}
                  />
                </div>
              </div>
            )}

            {mode === 'reset' && !isAdminClaim && !hasVerifiedTokenFromLink && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Reset Token
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token from your email link"
                    className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm font-mono focus:border-[#1D63DC] outline-none"
                  />
                </div>
              </div>
            )}

            {(isAdminClaim || mode === 'login' || mode === 'register' || mode === 'reset') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {mode === 'reset' ? 'New Password' : 'Password'}
                  </label>
                  {!isAdminClaim && mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setInfoMsg(null);
                        setGeneratedResetLink(null);
                        setMode('forgot');
                      }}
                      className="text-xs text-[#1D63DC] hover:underline cursor-pointer py-0.5"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={isAdminClaim || mode !== 'login' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isAdminClaim || mode !== 'login'
                        ? 'Minimum 8 characters'
                        : 'Enter your password'
                    }
                    className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'reset' && !isAdminClaim && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
                  />
                </div>
                {confirmPassword.length > 0 && confirmPassword !== password && (
                  <p className="text-[11px] text-rose-600 mt-1">Passwords do not match.</p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Please wait...'
                  : isAdminClaim
                    ? 'Create Administrator Account'
                    : mode === 'login'
                      ? 'Sign In'
                      : mode === 'register'
                        ? 'Create Account'
                        : mode === 'forgot'
                          ? 'Send Reset Link'
                          : 'Save New Password'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {!isAdminClaim && (mode === 'forgot' || mode === 'reset') && (
              <div className="pt-2 text-center text-xs text-slate-500">
                <button
                  type="button"
                  onClick={resetToLogin}
                  className="text-[#1D63DC] font-semibold hover:underline cursor-pointer"
                >
                  Back to Sign In
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
