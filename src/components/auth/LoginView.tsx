import React, { useState } from 'react';
import { Lock, Mail, LogIn, Info } from 'lucide-react';
import { AuthService, Session } from '../../services/auth';

interface LoginViewProps {
  onLoggedIn: (session: Session) => void;
}

const DEMO_ACCOUNTS = [
  { label: 'Super Admin (all consultancies)', email: 'superadmin@candidateflow.io', password: 'Super@123' },
  { label: 'Consultancy A admin', email: 'admin@a.candidateflow.io', password: 'Admin@123' },
  { label: 'Consultancy B admin', email: 'admin@b.candidateflow.io', password: 'Admin@123' },
  { label: 'Consultancy C admin', email: 'admin@c.candidateflow.io', password: 'Admin@123' },
  { label: 'Teammate in A', email: 'sarah.jenkins@a.candidateflow.io', password: 'Team@123' }
];

export const LoginView: React.FC<LoginViewProps> = ({ onLoggedIn }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const res = mode === 'signin' ? await AuthService.login(email, password) : await AuthService.signUp(email, password);
      if (res.ok === false) {
        setError(res.error);
      } else if ('needsConfirmation' in res) {
        setInfo('Account created. Check your e-mail to confirm it, then sign in.');
        setMode('signin');
      } else {
        onLoggedIn(res.session);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950 flex items-center justify-center p-4 font-sans">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <h1 className="text-3xl font-black text-white tracking-tight">
            Candidate<span className="text-teal-400">Flow</span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">Multi-consultancy recruitment platform</p>
        </div>

        <form onSubmit={submit} className="bg-white rounded-2xl shadow-2xl p-6 space-y-4">
          <h2 className="text-lg font-bold text-slate-900">{mode === 'signin' ? 'Sign in' : 'Create account (invited e-mail)'}</h2>

          <label className="block">
            <span className="text-xs font-semibold text-slate-600">Email</span>
            <div className="mt-1 flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-teal-500">
              <Mail className="w-4 h-4 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full py-2 text-sm outline-none"
                placeholder="you@consultancy.com"
                autoComplete="username"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-xs font-semibold text-slate-600">Password</span>
            <div className="mt-1 flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-teal-500">
              <Lock className="w-4 h-4 text-slate-400" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full py-2 text-sm outline-none"
                autoComplete="current-password"
              />
            </div>
          </label>

          {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
          {info && <p className="text-xs font-semibold text-teal-700">{info}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-teal-600 hover:bg-teal-700 py-2.5 text-sm font-bold text-white transition-colors"
          >
            <LogIn className="w-4 h-4" /> {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'signin' ? 'signup' : 'signin');
              setError('');
              setInfo('');
            }}
            className="w-full text-center text-xs font-semibold text-teal-700 hover:underline"
          >
            {mode === 'signin' ? 'First time here? Create your account' : 'Already have an account? Sign in'}
          </button>
        </form>

        <div className="mt-4 rounded-xl bg-white/5 border border-white/10 p-4 text-xs text-slate-300">
          <p className="flex items-center gap-1.5 font-semibold text-slate-200 mb-2">
            <Info className="w-3.5 h-3.5" /> Demo invites — click to fill, then “Create account” the first time
          </p>
          <ul className="space-y-1">
            {DEMO_ACCOUNTS.map((a) => (
              <li key={a.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(a.email);
                    setPassword(a.password);
                  }}
                  className="w-full text-left hover:text-teal-300 transition-colors"
                >
                  <span className="text-slate-400">{a.label}:</span> {a.email} / {a.password}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
