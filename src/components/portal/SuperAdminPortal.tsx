import React, { useEffect, useState } from 'react';
import { Building2, Users, Briefcase, AlertTriangle, LogOut, Plus, ArrowRight, PauseCircle, PlayCircle } from 'lucide-react';
import { AuthService, Consultancy, Session } from '../../services/auth';
import { fetchConsultancySummary } from '../../services/storage';
import { getCandidateAlertStatus } from '../../utils/helpers';

interface Props {
  session: Session;
  onOpenConsultancy: (id: string) => void;
  onLogout: () => void;
}

const ACCENT: Record<string, string> = {
  teal: 'from-teal-500 to-teal-700',
  indigo: 'from-indigo-500 to-indigo-700',
  rose: 'from-rose-500 to-rose-700',
  amber: 'from-amber-500 to-amber-700',
  sky: 'from-sky-500 to-sky-700',
  violet: 'from-violet-500 to-violet-700',
  emerald: 'from-emerald-500 to-emerald-700'
};

export const SuperAdminPortal: React.FC<Props> = ({ session, onOpenConsultancy, onLogout }) => {
  const [consultancies, setConsultancies] = useState<Consultancy[]>(AuthService.getConsultancies());
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', city: '', adminEmail: '' });
  const [formError, setFormError] = useState('');

  type Stat = { c: Consultancy; candidates: number; completed: number; teammates: number; jobs: number; overdue: number; approaching: number };
  const [stats, setStats] = useState<Stat[]>([]);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    AuthService.refreshConsultancies().then(setConsultancies).catch((e) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    Promise.all(
      consultancies.map(async (c) => {
        const { candidates, teammates, jobs } = await fetchConsultancySummary(c.id);
        const alerts = candidates.map((x) => getCandidateAlertStatus(x).status);
        return {
          c,
          candidates: candidates.length,
          completed: candidates.filter((x) => x.stage === 'Call Completed').length,
          teammates: teammates.filter((t) => t.active).length,
          jobs: jobs.filter((j) => j.active).length,
          overdue: alerts.filter((s) => s === 'Overdue').length,
          approaching: alerts.filter((s) => s === 'Approaching').length
        };
      })
    )
      .then(setStats)
      .catch((e) => setLoadError(e.message));
  }, [consultancies]);

  const totals = stats.reduce(
    (a, s) => ({ candidates: a.candidates + s.candidates, teammates: a.teammates + s.teammates, overdue: a.overdue + s.overdue }),
    { candidates: 0, teammates: 0, overdue: 0 }
  );

  const addConsultancy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await AuthService.addConsultancy(form.name.trim(), form.city.trim(), form.adminEmail);
      setConsultancies(AuthService.getConsultancies());
      setForm({ name: '', city: '', adminEmail: '' });
      setFormError('');
      setShowAdd(false);
    } catch (err: any) {
      setFormError(err.message);
    }
  };

  const toggleActive = async (c: Consultancy) => {
    try {
      await AuthService.setConsultancyActive(c.id, !c.active);
      setConsultancies(AuthService.getConsultancies());
    } catch (err: any) {
      setLoadError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-black">
              Candidate<span className="text-teal-400">Flow</span>{' '}
              <span className="ml-2 rounded-sm bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-900">Super Admin</span>
            </h1>
            <p className="text-xs text-slate-400">{session.email}</p>
          </div>
          <button onClick={onLogout} className="flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold hover:bg-white/10 transition-colors">
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 lg:px-8 py-8 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          {[
            { label: 'Consultancies', value: consultancies.length, icon: Building2 },
            { label: 'Candidates (all)', value: totals.candidates, icon: Users },
            { label: 'Active teammates', value: totals.teammates, icon: Briefcase },
            { label: 'Overdue follow-ups', value: totals.overdue, icon: AlertTriangle }
          ].map((k) => (
            <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <k.icon className="w-4 h-4 text-teal-600" />
              <p className="mt-2 text-2xl font-black">{k.value}</p>
              <p className="text-xs text-slate-500">{k.label}</p>
            </div>
          ))}
        </div>

        {loadError && <p className="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-700">{loadError}</p>}

        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Consultancies</h2>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-bold text-white hover:bg-teal-700 transition-colors"
          >
            <Plus className="w-4 h-4" /> Add consultancy
          </button>
        </div>

        {showAdd && (
          <form onSubmit={addConsultancy} className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            {(
              [
                ['name', 'Consultancy name', 'text'],
                ['city', 'City', 'text'],
                ['adminEmail', 'Admin email (they sign up with it)', 'email']
              ] as const
            ).map(([key, label, type]) => (
              <input
                key={key}
                required
                type={type}
                placeholder={label}
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            ))}
            <button type="submit" className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white">
              Create
            </button>
            {formError && <p className="md:col-span-4 text-xs font-semibold text-rose-600">{formError}</p>}
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {stats.map(({ c, candidates, completed, teammates, jobs, overdue, approaching }) => (
            <div key={c.id} className={`rounded-2xl border border-slate-200 bg-white overflow-hidden ${c.active ? '' : 'opacity-60'}`}>
              <div className={`bg-gradient-to-r ${ACCENT[c.color] || ACCENT.teal} p-4 text-white`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-black">{c.name}</h3>
                  {!c.active && <span className="rounded-sm bg-black/30 px-1.5 py-0.5 text-[10px] font-bold uppercase">Suspended</span>}
                </div>
                <p className="text-xs opacity-80">{c.city}</p>
              </div>
              <div className="grid grid-cols-3 gap-2 p-4 text-center">
                <Stat label="Candidates" value={candidates} />
                <Stat label="Teammates" value={teammates} />
                <Stat label="Open jobs" value={jobs} />
                <Stat label="Completed" value={completed} />
                <Stat label="Due <48h" value={approaching} tone="amber" />
                <Stat label="Overdue" value={overdue} tone="rose" />
              </div>
              <div className="flex gap-2 border-t border-slate-100 p-3">
                <button
                  onClick={() => onOpenConsultancy(c.id)}
                  className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 py-2 text-xs font-bold text-white hover:bg-slate-800 transition-colors"
                >
                  Open dashboard <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => toggleActive(c)}
                  title={c.active ? 'Suspend (blocks its users from signing in)' : 'Reactivate'}
                  className="rounded-lg border border-slate-300 px-2.5 text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  {c.active ? <PauseCircle className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
                </button>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: number; tone?: 'amber' | 'rose' }> = ({ label, value, tone }) => (
  <div className="rounded-lg bg-slate-50 py-2">
    <p className={`text-lg font-black ${tone === 'rose' ? 'text-rose-600' : tone === 'amber' ? 'text-amber-600' : 'text-slate-900'}`}>{value}</p>
    <p className="text-[10px] text-slate-500">{label}</p>
  </div>
);
