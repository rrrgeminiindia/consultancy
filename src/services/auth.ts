/**
 * Multi-consultancy auth backed by Supabase Auth + public.profiles.
 * Roles and consultancy membership are read from `profiles`, which only the
 * database (invite trigger) can write. Isolation is enforced by RLS in
 * supabase/schema.sql — the UI checks here are convenience only.
 */
import { UserProfile } from '../types';
import { supabase } from './supabase';

export type AccountRole = 'SUPER_ADMIN' | 'CONSULTANCY_ADMIN' | 'TEAMMATE';

export interface Consultancy {
  id: string;
  name: string;
  city: string;
  color: string;
  active: boolean;
  createdAt: string;
}

export interface Session {
  userId: string;
  email: string;
  name: string;
  role: AccountRole;
  consultancyId: string | null;
  teammateId?: string;
}

export type AuthResult = { ok: true; session: Session } | { ok: false; error: string };

/** Short slug used in demo e-mails: cons-a -> a */
export const consultancySlug = (id: string) => id.replace(/^cons-/, '');

/** Teammate e-mails are unique per consultancy (e.g. sarah.jenkins@a.candidateflow.io) */
export const teammateEmail = (base: string, consultancyId: string) =>
  base.replace('@candidateflow.io', `@${consultancySlug(consultancyId)}.candidateflow.io`);

const mapConsultancy = (r: any): Consultancy => ({
  id: r.id,
  name: r.name,
  city: r.city,
  color: r.color,
  active: r.active,
  createdAt: r.created_at
});

// Consultancies visible to the current user (RLS: super sees all, others see their own).
let consultanciesCache: Consultancy[] = [];

async function loadProfile(): Promise<AuthResult> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return { ok: false, error: 'Not signed in.' };
  const { data: p, error } = await supabase.from('profiles').select('*').eq('user_id', u.user.id).maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!p) return { ok: false, error: 'This account has not been invited to any consultancy.' };

  await AuthService.refreshConsultancies();
  if (p.consultancy_id) {
    const c = AuthService.getConsultancy(p.consultancy_id);
    if (!c || !c.active) return { ok: false, error: 'Your consultancy is suspended. Contact the platform administrator.' };
  }
  return {
    ok: true,
    session: {
      userId: p.user_id,
      email: p.email,
      name: p.name,
      role: p.role,
      consultancyId: p.consultancy_id,
      teammateId: p.teammate_id ?? undefined
    }
  };
}

export const AuthService = {
  /** Restores an existing Supabase session on page load. */
  async restore(): Promise<Session | null> {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return null;
    const res = await loadProfile();
    if (res.ok === false) {
      await supabase.auth.signOut();
      return null;
    }
    return res.session;
  },

  async login(email: string, password: string): Promise<AuthResult> {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) return { ok: false, error: error.message };
    const res = await loadProfile();
    if (res.ok === false) await supabase.auth.signOut();
    return res;
  },

  /** First-time sign-up for an invited e-mail. */
  async signUp(email: string, password: string): Promise<AuthResult | { ok: true; needsConfirmation: true }> {
    const { data, error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password });
    if (error) return { ok: false, error: error.message };
    if (!data.session) return { ok: true, needsConfirmation: true };
    const res = await loadProfile();
    if (res.ok === false) await supabase.auth.signOut();
    return res;
  },

  async logout() {
    await supabase.auth.signOut();
    consultanciesCache = [];
  },

  async refreshConsultancies(): Promise<Consultancy[]> {
    const { data, error } = await supabase.from('consultancies').select('*').order('created_at');
    if (error) throw new Error(error.message);
    consultanciesCache = (data || []).map(mapConsultancy);
    return consultanciesCache;
  },

  getConsultancies(): Consultancy[] {
    return consultanciesCache;
  },

  getConsultancy(id: string | null): Consultancy | null {
    if (!id) return null;
    return consultanciesCache.find((c) => c.id === id) || null;
  },

  /** Super Admin: create a consultancy and invite its admin. */
  async addConsultancy(name: string, city: string, adminEmail: string): Promise<Consultancy> {
    const colors = ['teal', 'indigo', 'rose', 'amber', 'sky', 'violet', 'emerald'];
    const row = {
      id: `cons-${Date.now().toString(36)}`,
      name,
      city,
      color: colors[consultanciesCache.length % colors.length]
    };
    const { data, error } = await supabase.from('consultancies').insert(row).select().single();
    if (error) throw new Error(error.message);
    const { error: invErr } = await supabase.from('invites').insert({
      email: adminEmail.trim().toLowerCase(),
      name: `${name} Admin`,
      role: 'CONSULTANCY_ADMIN',
      consultancy_id: row.id
    });
    if (invErr) throw new Error(invErr.message);
    await this.refreshConsultancies();
    return mapConsultancy(data);
  },

  async setConsultancyActive(id: string, active: boolean) {
    const { error } = await supabase.from('consultancies').update({ active }).eq('id', id);
    if (error) throw new Error(error.message);
    await this.refreshConsultancies();
  },

  /** Consultancy admin: allow a new teammate to sign up (scoped to this consultancy by RLS). */
  async inviteTeammate(consultancyId: string, teammateId: string, name: string, email: string) {
    const { error } = await supabase.from('invites').upsert({
      email: email.trim().toLowerCase(),
      name,
      role: 'TEAMMATE',
      consultancy_id: consultancyId,
      teammate_id: teammateId
    });
    if (error) console.error('Invite failed:', error.message);
  }
};

/** In-app profile used by the existing CandidateFlow screens. */
export function profileFromSession(session: Session, consultancyId: string): UserProfile {
  if (session.role === 'TEAMMATE') {
    return {
      id: session.teammateId!,
      name: session.name,
      email: session.email,
      role: 'TEAMMATE',
      title: 'Teammate'
    };
  }
  const c = AuthService.getConsultancy(consultancyId);
  return {
    id: session.role === 'SUPER_ADMIN' ? 'super-admin' : `admin-${consultancyId}`,
    name: session.role === 'SUPER_ADMIN' ? 'Super Admin' : session.name,
    email: session.email,
    role: 'ADMIN',
    title: session.role === 'SUPER_ADMIN' ? `Platform Admin (viewing ${c?.name ?? ''})` : 'Consultancy Admin'
  };
}
