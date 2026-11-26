import React, { useEffect, useState } from 'react';
import { AuthService, Session } from './services/auth';
import { StorageService } from './services/storage';
import { LoginView } from './components/auth/LoginView';
import { SuperAdminPortal } from './components/portal/SuperAdminPortal';
import Workspace from './Workspace';

const FullScreenMessage: React.FC<{ text: string; onRetry?: () => void }> = ({ text, onRetry }) => (
  <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 font-sans text-sm text-slate-600">
    <p>{text}</p>
    {onRetry && (
      <button onClick={onRetry} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-white transition-colors">
        Back to sign in
      </button>
    )}
  </div>
);

export default function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  // Super Admin picks a consultancy; everyone else is locked to their own.
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    AuthService.restore()
      .then(setSession)
      .finally(() => setBooting(false));
  }, []);

  const consultancyId = session ? (session.role === 'SUPER_ADMIN' ? viewingId : session.consultancyId) : null;

  // Load the selected consultancy's records from Supabase before showing it.
  useEffect(() => {
    if (!session || !consultancyId) return;
    let cancelled = false;
    setLoadedId(null);
    setLoadError('');
    StorageService.loadConsultancy(consultancyId, session.role !== 'TEAMMATE')
      .then(() => !cancelled && setLoadedId(consultancyId))
      .catch((e) => !cancelled && setLoadError(e.message));
    return () => {
      cancelled = true;
    };
  }, [session, consultancyId]);

  const logout = async () => {
    await AuthService.logout();
    setSession(null);
    setViewingId(null);
    setLoadedId(null);
  };

  if (booting) return <FullScreenMessage text="Loading…" />;
  if (!session) return <LoginView onLoggedIn={setSession} />;

  if (!consultancyId) {
    return <SuperAdminPortal session={session} onOpenConsultancy={setViewingId} onLogout={logout} />;
  }
  if (loadError) return <FullScreenMessage text={`Could not load consultancy: ${loadError}`} onRetry={logout} />;
  if (loadedId !== consultancyId) return <FullScreenMessage text="Loading consultancy data…" />;

  return (
    <Workspace
      key={`${session.email}:${consultancyId}`}
      session={session}
      consultancyId={consultancyId}
      onBackToPortal={session.role === 'SUPER_ADMIN' ? () => setViewingId(null) : undefined}
      onLogout={logout}
    />
  );
}
