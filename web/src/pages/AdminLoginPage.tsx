import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Alert } from '../components/ui/Alert';
import { canUseGoogleSignIn } from '../lib/platform';
import { friendlyAuthError } from '../lib/authErrors';

const INPUT = 'w-full h-12 px-3.5 rounded-xl border border-slate-300 bg-white text-base text-slate-900 focus:border-indigo-700 focus:outline-none';

export const AdminLoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { loginAsAdmin, loginAsAdminWithGoogle, isAdmin, authRedirectError, clearAuthRedirectError } = useAuth();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (isAdmin) navigate('/admin');
  }, [isAdmin, navigate]);

  const run = async (fn: () => Promise<void>) => {
    if (isLoading) return;
    setError(null);
    clearAuthRedirectError();
    setIsLoading(true);
    try {
      await fn();
      navigate('/admin');
    } catch (err: any) {
      setError(friendlyAuthError(err, 'Sign-in failed.'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4">
      <div className="w-full max-w-md mx-auto">
        <h1 className="text-3xl font-bold text-indigo-800">YorLedger</h1>
        <p className="mt-1 text-base text-slate-600">Admin portal: shop approvals, risk review and the admin team.</p>

        <div className="mt-6 bg-white border border-slate-200 rounded-3xl p-6 space-y-5">
          <p className="text-sm text-slate-600">
            Only people added by the super admin or a trustee can sign in here. Use the same email you were invited with.
          </p>

          {(error || authRedirectError) && <Alert type="error" message={(error || authRedirectError)!} />}

          {canUseGoogleSignIn && (
            <button type="button" data-testid="admin-google-login-btn" onClick={() => run(loginAsAdminWithGoogle)} disabled={isLoading}
              className="w-full h-12 min-h-[44px] flex items-center justify-center gap-3 border border-slate-300 rounded-xl bg-white text-base font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 touch-manipulation relative z-10 cursor-pointer">
              <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z" />
                <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5.1 3.7-8.8z" />
                <path fill="#FBBC05" d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.3s.2-1.5.4-2.3L1.9 7.3C.7 9.7 0 12.3 0 15s.7 5.3 1.9 7.7l3.7-2.9z" />
                <path fill="#34A853" d="M12 23c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1.1.7-2.5 1.2-4.2 1.2-3 0-5.5-2.4-6.4-5.2l-3.7 2.9C3.7 20.4 7.5 23 12 23z" />
              </svg>
              Continue with Google
            </button>
          )}

          <form onSubmit={e => { e.preventDefault(); run(() => loginAsAdmin(email.trim(), password)); }} className="space-y-4">
            <label className="block">
              <span className="block text-sm font-semibold text-slate-700 mb-1">Email</span>
              <input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} className={INPUT} />
            </label>
            <label className="block">
              <span className="block text-sm font-semibold text-slate-700 mb-1">Password</span>
              <span className="relative block">
                <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password}
                  onChange={e => setPassword(e.target.value)} className={`${INPUT} pr-12`} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 w-12 flex items-center justify-center text-slate-500">
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </span>
            </label>
            <button type="submit" disabled={isLoading} className="w-full h-12 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-base font-bold disabled:opacity-50">
              {isLoading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className="text-xs text-slate-500">With email and password, your email must be verified. If it is not, we send you a link the first time.</p>
        </div>

        <Link to="/login" className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-800">
          <ArrowLeft className="w-4 h-4" /> Shop sign-in
        </Link>
      </div>
    </div>
  );
};
