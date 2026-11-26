import {
  Candidate,
  CandidateFormTemplate,
  EmailTemplate,
  JobOpening,
  RecruitmentStage,
  Teammate,
  UserProfile,
  UserRole
} from '../types';
import {
  INITIAL_ADMIN_USER,
  createInitialCandidates,
  INITIAL_EMAIL_TEMPLATES,
  INITIAL_FORM_TEMPLATES,
  INITIAL_JOB_OPENINGS,
  INITIAL_TEAMMATES
} from '../data/initialData';
import { normalizeEmail } from '../utils/helpers';
import { teammateEmail, AuthService } from './auth';
import { supabase } from './supabase';

// ---- Consultancy (tenant) scoping ----
// Every key is namespaced by the active consultancy id, so a session bound to
// consultancy A never reads or writes consultancy B's records.
let activeConsultancyId = 'cons-a';

const K = () => {
  const p = `cf_${activeConsultancyId}_`;
  return {
    CANDIDATES: `${p}candidates_v1`,
    TEAMMATES: `${p}teammates_v1`,
    JOBS: `${p}jobs_v1`,
    FORM_TEMPLATES: `${p}form_templates_v1`,
    EMAIL_TEMPLATES: `${p}email_templates_v1`,
    ACTIVE_USER: `${p}active_user_v1`,
    FIREBASE_CONFIG: 'candidateflow_firebase_config_v1'
  };
};

/** Per-consultancy seed data so A, B and C start with different records. */
function seedTeammates(): Teammate[] {
  return INITIAL_TEAMMATES.map((t) => ({ ...t, email: teammateEmail(t.email, activeConsultancyId) }));
}

function seedCandidates(): Candidate[] {
  const all = createInitialCandidates();
  if (activeConsultancyId === 'cons-a') return all;
  if (activeConsultancyId === 'cons-b') return all.filter((_, i) => i % 2 === 0);
  if (activeConsultancyId === 'cons-c') return all.filter((_, i) => i % 2 === 1);
  return []; // newly created consultancies start empty
}

function seedAdmin(): UserProfile {
  return { ...INITIAL_ADMIN_USER, id: `admin-${activeConsultancyId}` };
}

// ---- Supabase-backed document store ----
// The existing service reads/writes whole lists by key. `store` keeps those
// lists in memory (loaded per consultancy) and syncs every change to the
// public.records table. RLS in supabase/schema.sql decides what is visible.
type Kind = 'candidate' | 'teammate' | 'job' | 'form_template' | 'email_template';
const KIND_BY_SUFFIX: Record<string, Kind> = {
  candidates_v1: 'candidate',
  teammates_v1: 'teammate',
  jobs_v1: 'job',
  form_templates_v1: 'form_template',
  email_templates_v1: 'email_template'
};
const kindOf = (key: string): Kind | null => {
  const suffix = Object.keys(KIND_BY_SUFFIX).find((s) => key.endsWith(s));
  return suffix ? KIND_BY_SUFFIX[suffix] : null;
};

const loaded: Partial<Record<Kind, any[]>> = {};
const snapshots: Partial<Record<Kind, Map<string, string>>> = {};
const localOnly = new Map<string, string>();
let canSeed = false;
let syncChain: Promise<void> = Promise.resolve();
const errorListeners = new Set<(msg: string) => void>();
export const onSyncError = (l: (msg: string) => void) => {
  errorListeners.add(l);
  return () => errorListeners.delete(l);
};

function rowFor(kind: Kind, item: any) {
  return {
    consultancy_id: activeConsultancyId,
    kind,
    id: item.id,
    data: item,
    assigned_teammate_id: kind === 'candidate' ? item.assignedTeammateId ?? null : null
  };
}

async function syncKind(cid: string, kind: Kind, list: any[]) {
  const snap = snapshots[kind] || new Map<string, string>();
  const next = new Map(list.map((i) => [i.id as string, JSON.stringify(i)]));
  const inserts = list.filter((i) => !snap.has(i.id));
  const updates = list.filter((i) => snap.has(i.id) && snap.get(i.id) !== next.get(i.id));
  const removed = [...snap.keys()].filter((id) => !next.has(id));
  snapshots[kind] = next;
  const fail = (e: { message: string } | null) => {
    if (e) errorListeners.forEach((l) => l(`Could not save ${kind}: ${e.message}`));
  };
  if (inserts.length) fail((await supabase.from('records').insert(inserts.map((i) => rowFor(kind, i)))).error);
  for (const i of updates) {
    const r = rowFor(kind, i);
    fail(
      (await supabase
        .from('records')
        .update({ data: r.data, assigned_teammate_id: r.assigned_teammate_id })
        .match({ consultancy_id: cid, kind, id: i.id })).error
    );
  }
  if (removed.length)
    fail((await supabase.from('records').delete().eq('consultancy_id', cid).eq('kind', kind).in('id', removed)).error);
}

const store = {
  getItem(key: string): string | null {
    const kind = kindOf(key);
    if (!kind) return localOnly.get(key) ?? null;
    const rows = loaded[kind];
    if (rows && rows.length) return JSON.stringify(rows);
    // Empty consultancy: admins seed sample data, teammates just see nothing.
    return canSeed ? null : '[]';
  },
  setItem(key: string, json: string) {
    const kind = kindOf(key);
    if (!kind) {
      localOnly.set(key, json);
      return;
    }
    const list = JSON.parse(json);
    loaded[kind] = list;
    const cid = activeConsultancyId;
    syncChain = syncChain.then(() => syncKind(cid, kind, list)).catch((e) => console.error(e));
  }
};

/** Summary of any consultancy the current user may read (Super Admin portal). */
export async function fetchConsultancySummary(consultancyId: string) {
  const { data, error } = await supabase
    .from('records')
    .select('kind,data')
    .eq('consultancy_id', consultancyId)
    .in('kind', ['candidate', 'teammate', 'job']);
  if (error) throw new Error(error.message);
  const of = (k: string) => (data || []).filter((r) => r.kind === k).map((r) => r.data);
  return {
    candidates: of('candidate') as Candidate[],
    teammates: of('teammate') as Teammate[],
    jobs: of('job') as JobOpening[]
  };
}

type Listener = () => void;
const listeners: Set<Listener> = new Set();

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {
      console.error('Listener callback error:', e);
    }
  });
}

export function subscribeToStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// In-memory caches backed by the Supabase store above
let candidatesCache: Candidate[] | null = null;
let teammatesCache: Teammate[] | null = null;
let jobsCache: JobOpening[] | null = null;
let formTemplatesCache: CandidateFormTemplate[] | null = null;
let emailTemplatesCache: EmailTemplate[] | null = null;
let activeUserCache: UserProfile | null = null;

export const StorageService = {
  // --- Consultancy scoping ---
  getActiveConsultancyId(): string {
    return activeConsultancyId;
  },

  /**
   * Load one consultancy's records from Supabase into memory. Must complete
   * before the workspace mounts. `seed` = current user may create sample data.
   */
  async loadConsultancy(consultancyId: string, seed: boolean) {
    await syncChain; // finish pending writes of the previous consultancy
    activeConsultancyId = consultancyId;
    canSeed = seed;
    candidatesCache = teammatesCache = jobsCache = null;
    formTemplatesCache = emailTemplatesCache = null;
    activeUserCache = null;
    (Object.keys(loaded) as Kind[]).forEach((k) => delete loaded[k]);
    (Object.keys(snapshots) as Kind[]).forEach((k) => delete snapshots[k]);
    const { data, error } = await supabase
      .from('records')
      .select('kind,id,data')
      .eq('consultancy_id', consultancyId);
    if (error) throw new Error(error.message);
    for (const r of data || []) {
      const k = r.kind as Kind;
      (loaded[k] ||= []).push(r.data);
    }
    // Newest candidates first, matching the original app.
    loaded.candidate?.sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
    (Object.keys(loaded) as Kind[]).forEach((k) => {
      snapshots[k] = new Map(loaded[k]!.map((i) => [i.id, JSON.stringify(i)]));
    });
  },

  // --- Active User & Auth ---
  getActiveUser(): UserProfile {
    if (activeUserCache) return activeUserCache;
    const stored = store.getItem(K().ACTIVE_USER);
    if (stored) {
      try {
        activeUserCache = JSON.parse(stored);
        return activeUserCache!;
      } catch (e) {
        console.error('Error parsing active user', e);
      }
    }
    activeUserCache = seedAdmin();
    return activeUserCache;
  },

  setActiveUser(user: UserProfile) {
    activeUserCache = user;
    store.setItem(K().ACTIVE_USER, JSON.stringify(user));
    notifyListeners();
  },

  // --- Candidates ---
  getCandidates(): Candidate[] {
    if (candidatesCache) return candidatesCache;
    const stored = store.getItem(K().CANDIDATES);
    if (stored) {
      try {
        candidatesCache = JSON.parse(stored);
        return candidatesCache!;
      } catch (e) {
        console.error('Error parsing candidates', e);
      }
    }
    candidatesCache = seedCandidates();
    store.setItem(K().CANDIDATES, JSON.stringify(candidatesCache));
    return candidatesCache;
  },

  saveCandidates(candidates: Candidate[]) {
    candidatesCache = candidates;
    store.setItem(K().CANDIDATES, JSON.stringify(candidates));
    notifyListeners();
  },

  addCandidate(candidateData: Omit<Candidate, 'id' | 'createdAt' | 'updatedAt' | 'stageHistory' | 'callLogs' | 'emailLogs'>): Candidate {
    const candidates = this.getCandidates();
    const nowIso = new Date().toISOString();
    
    const newCandidate: Candidate = {
      ...candidateData,
      id: `cand-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      stageHistory: [
        {
          stage: candidateData.stage,
          enteredAt: nowIso,
          updatedBy: this.getActiveUser().name,
          notes: 'Candidate created'
        }
      ],
      callLogs: [],
      emailLogs: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };

    candidates.unshift(newCandidate);
    this.saveCandidates(candidates);
    return newCandidate;
  },

  updateCandidate(id: string, updates: Partial<Candidate>, notesForHistory?: string): Candidate | null {
    const candidates = this.getCandidates();
    const index = candidates.findIndex((c) => c.id === id);
    if (index === -1) return null;

    const current = candidates[index];
    const nowIso = new Date().toISOString();

    let updatedHistory = [...(current.stageHistory || [])];
    let callPendingStartedAt = current.callPendingStartedAt;
    let stageEnteredAt = current.stageEnteredAt;
    let assignmentDate = current.assignmentDate;

    if (
      updates.assignedTeammateId !== undefined &&
      updates.assignedTeammateId !== current.assignedTeammateId &&
      updates.assignmentDate === undefined
    ) {
      assignmentDate = updates.assignedTeammateId ? nowIso : null;
    }

    // Check if stage changed
    if (updates.stage && updates.stage !== current.stage) {
      stageEnteredAt = nowIso;
      const defaultNote =
        updates.stage === 'Call Pending'
          ? 'Entered Call Pending — 24h/48h follow-up timer started'
          : ['Call Completed', 'Withdrawn', 'Closed'].includes(updates.stage) && current.stage === 'Call Pending'
          ? `Moved to ${updates.stage} — follow-up timer stopped`
          : `Moved to ${updates.stage}`;

      updatedHistory.unshift({
        stage: updates.stage,
        enteredAt: nowIso,
        updatedBy: this.getActiveUser().name,
        notes: notesForHistory || defaultNote
      });

      if (updates.stage === 'Call Pending') {
        callPendingStartedAt = nowIso;
      } else if (['Call Completed', 'Withdrawn', 'Closed'].includes(updates.stage)) {
        // Timer stops cleanly; keep null if not completed via Call Pending
        callPendingStartedAt = null;
      }
    }

    const updatedCandidate: Candidate = {
      ...current,
      ...updates,
      assignmentDate: updates.assignmentDate !== undefined ? updates.assignmentDate : assignmentDate,
      stageHistory: updatedHistory,
      callPendingStartedAt: updates.callPendingStartedAt !== undefined ? updates.callPendingStartedAt : callPendingStartedAt,
      stageEnteredAt: updates.stageEnteredAt || stageEnteredAt,
      updatedAt: nowIso
    };

    candidates[index] = updatedCandidate;
    this.saveCandidates(candidates);
    return updatedCandidate;
  },

  deleteCandidate(id: string): boolean {
    const candidates = this.getCandidates();
    const filtered = candidates.filter((c) => c.id !== id);
    if (filtered.length !== candidates.length) {
      this.saveCandidates(filtered);
      return true;
    }
    return false;
  },

  /**
   * Check for duplicate candidate by normalized email + LinkedIn job opening
   */
  checkDuplicate(email: string, jobOpening: string, excludeId?: string, jobTitle?: string): Candidate | null {
    const normalizedTargetEmail = normalizeEmail(email);
    const normalizedOpening = jobOpening.trim().toLowerCase();
    const normalizedTitle = (jobTitle || '').trim().toLowerCase();
    const candidates = this.getCandidates();
    return (
      candidates.find(
        (c) =>
          c.id !== excludeId &&
          normalizeEmail(c.email) === normalizedTargetEmail &&
          (c.linkedInJobOpening.trim().toLowerCase() === normalizedOpening ||
            c.jobTitle.trim().toLowerCase() === normalizedOpening ||
            (normalizedTitle !== '' && c.jobTitle.trim().toLowerCase() === normalizedTitle))
      ) || null
    );
  },

  // --- Teammates ---
  getTeammates(): Teammate[] {
    if (teammatesCache) return teammatesCache;
    const stored = store.getItem(K().TEAMMATES);
    if (stored) {
      try {
        teammatesCache = JSON.parse(stored);
        return teammatesCache!;
      } catch (e) {
        console.error('Error parsing teammates', e);
      }
    }
    teammatesCache = seedTeammates();
    store.setItem(K().TEAMMATES, JSON.stringify(teammatesCache));
    return teammatesCache;
  },

  saveTeammates(teammates: Teammate[]) {
    teammatesCache = teammates;
    store.setItem(K().TEAMMATES, JSON.stringify(teammates));
    notifyListeners();
  },

  addTeammate(teammate: Omit<Teammate, 'id'>): Teammate {
    const teammates = this.getTeammates();
    const newTeammate: Teammate = {
      ...teammate,
      id: `tm-${Date.now()}`
    };
    teammates.push(newTeammate);
    this.saveTeammates(teammates);
    // Give the new teammate a login scoped to this consultancy (demo password Team@123)
    void AuthService.inviteTeammate(activeConsultancyId, newTeammate.id, newTeammate.name, newTeammate.email);
    return newTeammate;
  },

  updateTeammate(id: string, updates: Partial<Teammate>): Teammate | null {
    const teammates = this.getTeammates();
    const index = teammates.findIndex((t) => t.id === id);
    if (index === -1) return null;
    teammates[index] = { ...teammates[index], ...updates };
    this.saveTeammates(teammates);
    return teammates[index];
  },

  // --- Job Openings ---
  getJobOpenings(): JobOpening[] {
    if (jobsCache) return jobsCache;
    const stored = store.getItem(K().JOBS);
    if (stored) {
      try {
        jobsCache = JSON.parse(stored);
        return jobsCache!;
      } catch (e) {
        console.error('Error parsing jobs', e);
      }
    }
    jobsCache = [...INITIAL_JOB_OPENINGS];
    store.setItem(K().JOBS, JSON.stringify(jobsCache));
    return jobsCache;
  },

  saveJobOpenings(jobs: JobOpening[]) {
    jobsCache = jobs;
    store.setItem(K().JOBS, JSON.stringify(jobs));
    notifyListeners();
  },

  addJobOpening(job: Omit<JobOpening, 'id' | 'createdAt'>): JobOpening {
    const jobs = this.getJobOpenings();
    const newJob: JobOpening = {
      ...job,
      id: `job-${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    jobs.unshift(newJob);
    this.saveJobOpenings(jobs);
    return newJob;
  },

  updateJobOpening(id: string, updates: Partial<JobOpening>): JobOpening | null {
    const jobs = this.getJobOpenings();
    const index = jobs.findIndex((j) => j.id === id);
    if (index === -1) return null;
    jobs[index] = { ...jobs[index], ...updates };
    this.saveJobOpenings(jobs);
    return jobs[index];
  },

  // --- Form Templates ---
  getFormTemplates(): CandidateFormTemplate[] {
    if (formTemplatesCache) return formTemplatesCache;
    const stored = store.getItem(K().FORM_TEMPLATES);
    if (stored) {
      try {
        formTemplatesCache = JSON.parse(stored);
        return formTemplatesCache!;
      } catch (e) {
        console.error('Error parsing form templates', e);
      }
    }
    formTemplatesCache = [...INITIAL_FORM_TEMPLATES];
    store.setItem(K().FORM_TEMPLATES, JSON.stringify(formTemplatesCache));
    return formTemplatesCache;
  },

  saveFormTemplates(templates: CandidateFormTemplate[]) {
    formTemplatesCache = templates;
    store.setItem(K().FORM_TEMPLATES, JSON.stringify(templates));
    notifyListeners();
  },

  updateFormTemplate(id: string, updates: Partial<CandidateFormTemplate>): CandidateFormTemplate | null {
    const templates = this.getFormTemplates();
    const index = templates.findIndex((t) => t.id === id);
    if (index === -1) return null;
    templates[index] = { ...templates[index], ...updates, updatedAt: new Date().toISOString() };
    this.saveFormTemplates(templates);
    return templates[index];
  },

  addFormTemplate(template: Omit<CandidateFormTemplate, 'id' | 'createdAt' | 'updatedAt'>): CandidateFormTemplate {
    const templates = this.getFormTemplates();
    const nowIso = new Date().toISOString();
    const newTpl: CandidateFormTemplate = {
      ...template,
      id: `tpl-${Date.now()}`,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    templates.push(newTpl);
    this.saveFormTemplates(templates);
    return newTpl;
  },

  // --- Email Templates ---
  getEmailTemplates(): EmailTemplate[] {
    if (emailTemplatesCache) return emailTemplatesCache;
    const stored = store.getItem(K().EMAIL_TEMPLATES);
    if (stored) {
      try {
        emailTemplatesCache = JSON.parse(stored);
        return emailTemplatesCache!;
      } catch (e) {
        console.error('Error parsing email templates', e);
      }
    }
    emailTemplatesCache = [...INITIAL_EMAIL_TEMPLATES];
    store.setItem(K().EMAIL_TEMPLATES, JSON.stringify(emailTemplatesCache));
    return emailTemplatesCache;
  },

  saveEmailTemplates(templates: EmailTemplate[]) {
    emailTemplatesCache = templates;
    store.setItem(K().EMAIL_TEMPLATES, JSON.stringify(templates));
    notifyListeners();
  },

  updateEmailTemplate(id: string, updates: Partial<EmailTemplate>): EmailTemplate | null {
    const templates = this.getEmailTemplates();
    const index = templates.findIndex((t) => t.id === id);
    if (index === -1) return null;
    templates[index] = { ...templates[index], ...updates };
    this.saveEmailTemplates(templates);
    return templates[index];
  },

  // --- Call Logging ---
  addCallLog(candidateId: string, logData: {
    callDate: string;
    callTime: string;
    durationMinutes: number;
    outcome: any;
    notes: string;
    markCompleted?: boolean;
  }) {
    const candidates = this.getCandidates();
    const cand = candidates.find((c) => c.id === candidateId);
    if (!cand) return null;

    const activeUser = this.getActiveUser();
    const nowIso = new Date().toISOString();

    const callLog = {
      id: `clog-${Date.now()}`,
      candidateId,
      teammateId: activeUser.id,
      teammateName: activeUser.name,
      callDate: logData.callDate,
      callTime: logData.callTime,
      durationMinutes: logData.durationMinutes,
      outcome: logData.outcome,
      notes: logData.notes,
      createdAt: nowIso
    };

    const newLogs = [callLog, ...(cand.callLogs || [])];
    const updates: Partial<Candidate> = {
      callLogs: newLogs,
      lastContactDate: nowIso
    };

    if (logData.markCompleted || logData.outcome === 'Completed') {
      updates.stage = 'Call Completed';
    }

    return this.updateCandidate(candidateId, updates, `Call logged: ${logData.outcome} (${logData.durationMinutes}m)`);
  },

  // --- Email Logging ---
  addEmailLog(candidateId: string, logData: {
    templateId: string;
    templateTitle: string;
    recipientEmail: string;
    subject: string;
    content: string;
    sentAt?: string;
  }) {
    const candidates = this.getCandidates();
    const cand = candidates.find((c) => c.id === candidateId);
    if (!cand) return null;

    const activeUser = this.getActiveUser();
    const nowIso = new Date().toISOString();
    const effectiveSentAt = logData.sentAt ? new Date(logData.sentAt).toISOString() : nowIso;

    const emailLog = {
      id: `elog-${Date.now()}`,
      candidateId,
      templateId: logData.templateId,
      templateTitle: logData.templateTitle,
      sentBy: activeUser.name,
      sentAt: effectiveSentAt,
      recipientEmail: logData.recipientEmail,
      subject: logData.subject,
      content: logData.content
    };

    const newLogs = [emailLog, ...(cand.emailLogs || [])];
    return this.updateCandidate(candidateId, {
      emailLogs: newLogs,
      lastContactDate: effectiveSentAt
    }, `Email recorded: ${logData.templateTitle}`);
  },

  // --- Bulk CSV Import ---
  bulkImportCandidates(newCandidates: Array<Omit<Candidate, 'id' | 'createdAt' | 'updatedAt' | 'stageHistory' | 'callLogs' | 'emailLogs'>>): {
    importedCount: number;
    candidates: Candidate[];
  } {
    const currentCandidates = this.getCandidates();
    const activeUser = this.getActiveUser();
    const nowIso = new Date().toISOString();

    const created: Candidate[] = newCandidates.map((data, idx) => ({
      ...data,
      id: `cand-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
      stageHistory: [
        {
          stage: data.stage || 'New Candidate',
          enteredAt: nowIso,
          updatedBy: `${activeUser.name} (CSV Import)`,
          notes: 'Imported via Bulk CSV Upload'
        }
      ],
      callLogs: [],
      emailLogs: [],
      createdAt: nowIso,
      updatedAt: nowIso
    }));

    const merged = [...created, ...currentCandidates];
    this.saveCandidates(merged);
    return {
      importedCount: created.length,
      candidates: merged
    };
  },

  // --- Reset to Initial Data ---
  resetToSampleData() {
    candidatesCache = seedCandidates();
    teammatesCache = seedTeammates();
    jobsCache = [...INITIAL_JOB_OPENINGS];
    formTemplatesCache = [...INITIAL_FORM_TEMPLATES];
    emailTemplatesCache = [...INITIAL_EMAIL_TEMPLATES];
    activeUserCache = seedAdmin();

    store.setItem(K().CANDIDATES, JSON.stringify(candidatesCache));
    store.setItem(K().TEAMMATES, JSON.stringify(teammatesCache));
    store.setItem(K().JOBS, JSON.stringify(jobsCache));
    store.setItem(K().FORM_TEMPLATES, JSON.stringify(formTemplatesCache));
    store.setItem(K().EMAIL_TEMPLATES, JSON.stringify(emailTemplatesCache));
    store.setItem(K().ACTIVE_USER, JSON.stringify(activeUserCache));

    notifyListeners();
  }
};
