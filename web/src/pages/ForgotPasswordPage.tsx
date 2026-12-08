import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Alert } from '../components/ui/Alert';
import { Mail, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { friendlyAuthError } from '../lib/authErrors';

export const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const { sendResetEmail } = useAuth();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !/^\S+@\S+\.\S+$/.test(email)) {
      setError('Please enter a valid email address');
      return;
    }

    try {
      setIsLoading(true);
      await sendResetEmail(email.trim());
      setSuccess(true);
    } catch (err: any) {
      console.error(err);
      setError(friendlyAuthError(err, 'Failed to send reset email. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <h2 className="text-2xl font-bold text-slate-900">
          Reset Your Password
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          We will send secure instructions to reset your shop ledger password
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-white py-8 px-6 rounded-3xl border border-slate-100 sm:px-10">
          {success ? (
            <div className="text-center py-4">
              <div className="mx-auto w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 mb-3">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-1">Check your email</h3>
              <p className="text-sm text-slate-600 mb-4">
                If an account is registered for <strong className="text-slate-800">{email.trim()}</strong>, we&apos;ve sent a password reset link. Check your inbox and spam folder.
              </p>
              <p className="text-xs text-slate-500 mb-6">
                Haven&apos;t signed up yet?{' '}
                <Link to="/register-shop" className="font-semibold text-indigo-700 hover:underline">
                  Register your shop
                </Link>
              </p>
              <div className="space-y-2">
                <Link to="/login" className="block">
                  <Button variant="primary" className="w-full">
                    Return to Sign In
                  </Button>
                </Link>
                <button
                  type="button"
                  onClick={() => { setSuccess(false); setError(null); }}
                  className="w-full py-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
                >
                  Try another email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && <Alert type="error" message={error} />}

              <Input
                label="Registered Email Address"
                type="email"
                placeholder="e.g. owner@kanchisilks.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                leftIcon={<Mail className="w-4 h-4" />}
                required
              />

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                isLoading={isLoading}
              >
                Send Password Reset Link
              </Button>

              <div className="pt-3 text-center">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

