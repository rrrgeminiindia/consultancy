import React, { useState, useEffect } from 'react';
import {
  Candidate,
  CandidateFormStatus,
  CandidateFormTemplate,
  EmailTemplate,
  IdentityVerificationStatus,
  JobOpening,
  RecruitmentStage,
  ResumeStatus,
  Teammate,
  UserProfile
} from './types';
import { StorageService, subscribeToStore, onSyncError } from './services/storage';
import { getCandidateAlertStatus } from './utils/helpers';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { DashboardView } from './components/dashboard/DashboardView';
import { CandidateTable } from './components/candidates/CandidateTable';
import { CandidateProfileModal } from './components/candidates/CandidateProfileModal';
import { AddCandidateModal } from './components/candidates/AddCandidateModal';
import { CsvUploadModal } from './components/candidates/CsvUploadModal';
import { JobOpeningsView } from './components/jobs/JobOpeningsView';
import { FormTemplatesView } from './components/forms/FormTemplatesView';
import { TeamManagementView } from './components/team/TeamManagementView';
import { EmailTemplatesView } from './components/emails/EmailTemplatesView';
import { ReportsView } from './components/reports/ReportsView';
import { SettingsView } from './components/settings/SettingsView';
import { AuthService, Session, profileFromSession } from './services/auth';
import { ArrowLeft, Building2 } from 'lucide-react';

interface WorkspaceProps {
  session: Session;
  consultancyId: string;
  onBackToPortal?: () => void;
  onLogout: () => void;
}

/**
 * The original CandidateFlow app, bound to exactly one consultancy.
 * Parent must await StorageService.loadConsultancy(consultancyId) before
 * mounting and remount (key=consultancyId) when switching.
 */
export default function Workspace({ session, consultancyId, onBackToPortal, onLogout }: WorkspaceProps) {
  const consultancy = AuthService.getConsultancy(consultancyId);
  const sessionProfile = profileFromSession(session, consultancyId);
  // Global Store States
  const [candidates, setCandidates] = useState<Candidate[]>(StorageService.getCandidates());
  const [teammates, setTeammates] = useState<Teammate[]>(StorageService.getTeammates());
  const [jobOpenings, setJobOpenings] = useState<JobOpening[]>(StorageService.getJobOpenings());
  const [formTemplates, setFormTemplates] = useState<CandidateFormTemplate[]>(StorageService.getFormTemplates());
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>(StorageService.getEmailTemplates());
  const [activeUser, setActiveUser] = useState<UserProfile>(() => {
    StorageService.setActiveUser(sessionProfile);
    return sessionProfile;
  });

  const [syncError, setSyncError] = useState('');
  useEffect(() => onSyncError(setSyncError) as () => void, []);

  // Navigation & UI States
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [jobFilter, setJobFilter] = useState('ALL');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Modals
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [isAddCandidateOpen, setIsAddCandidateOpen] = useState(false);
  const [isCsvUploadOpen, setIsCsvUploadOpen] = useState(false);
  const [preselectedEmailCandidateId, setPreselectedEmailCandidateId] = useState<string | undefined>(undefined);

  // Subscribe to storage changes
  useEffect(() => {
    const unsubscribe = subscribeToStore(() => {
      setCandidates([...StorageService.getCandidates()]);
      setTeammates([...StorageService.getTeammates()]);
      setJobOpenings([...StorageService.getJobOpenings()]);
      setFormTemplates([...StorageService.getFormTemplates()]);
      setEmailTemplates([...StorageService.getEmailTemplates()]);
      setActiveUser(StorageService.getActiveUser());
    });
    return unsubscribe;
  }, []);

  // Update selected candidate if candidate modified in store
  useEffect(() => {
    if (selectedCandidate) {
      const fresh = candidates.find((c) => c.id === selectedCandidate.id);
      if (fresh) setSelectedCandidate(fresh);
    }
  }, [candidates]);

  // Role-scoped candidates for alert calculations
  const scopedCandidates =
    activeUser.role === 'TEAMMATE'
      ? candidates.filter((c) => c.assignedTeammateId === activeUser.id)
      : candidates;

  const overdueCount = scopedCandidates.filter(
    (c) => getCandidateAlertStatus(c).status === 'Overdue'
  ).length;

  const approachingCount = scopedCandidates.filter(
    (c) => getCandidateAlertStatus(c).status === 'Approaching'
  ).length;

  // Actions
  const handleSwitchUser = (user: UserProfile) => {
    // Teammates can never switch identity; admins may only preview their own consultancy's teammates.
    if (session.role === 'TEAMMATE') return;
    StorageService.setActiveUser(user);
    setActiveUser(user);
    if (
      selectedCandidate &&
      user.role === 'TEAMMATE' &&
      selectedCandidate.assignedTeammateId !== user.id
    ) {
      setSelectedCandidate(null);
    }
    // If teammate and on admin-only tab, revert to dashboard
    if (user.role === 'TEAMMATE' && ['jobs', 'forms', 'team', 'reports'].includes(currentTab)) {
      setCurrentTab('dashboard');
    }
  };

  const handleUpdateStage = (candidateId: string, stage: RecruitmentStage) => {
    StorageService.updateCandidate(candidateId, { stage });
  };

  const handleQuickToggleResume = (candidateId: string, status: ResumeStatus) => {
    const target = candidates.find((c) => c.id === candidateId);
    const updates: Partial<Candidate> = { resumeStatus: status };
    if (status === 'Received' && target?.candidateFormStatus === 'Received' && target.stage === 'Documents Pending') {
      updates.stage = 'Documents Received';
    }
    StorageService.updateCandidate(candidateId, updates, `Resume status set to ${status}`);
  };

  const handleQuickToggleForm = (candidateId: string, status: CandidateFormStatus) => {
    const target = candidates.find((c) => c.id === candidateId);
    const updates: Partial<Candidate> = { candidateFormStatus: status };
    if (status === 'Received' && target?.resumeStatus === 'Received' && target.stage === 'Documents Pending') {
      updates.stage = 'Documents Received';
    }
    StorageService.updateCandidate(candidateId, updates, `Candidate form status set to ${status}`);
  };

  const handleQuickToggleIdentity = (candidateId: string, status: IdentityVerificationStatus) => {
    StorageService.updateCandidate(
      candidateId,
      { identityVerificationStatus: status },
      `Identity verification status set to ${status}`
    );
  };

  const handleQuickAssignTeammate = (candidateId: string, teammateId: string) => {
    const tm = teammates.find((t) => t.id === teammateId);
    StorageService.updateCandidate(
      candidateId,
      {
        assignedTeammateId: teammateId || null,
        assignedTeammateName: tm ? tm.name : null,
        assignmentDate: teammateId ? new Date().toISOString() : null
      },
      `Assigned to ${tm ? tm.name : 'Unassigned'}`
    );
  };

  const handleOpenEmailForCandidate = (cand: Candidate) => {
    setPreselectedEmailCandidateId(cand.id);
    setSelectedCandidate(null);
    setCurrentTab('emails');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900 font-sans antialiased selection:bg-teal-100 selection:text-teal-900">
      {/* Left Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        userRole={activeUser.role}
        userName={activeUser.name}
        overdueCount={overdueCount}
        approachingCount={approachingCount}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Sticky Header */}
        <Header
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          activeUser={activeUser}
          onSwitchUser={handleSwitchUser}
          teammates={teammates}
          candidates={candidates}
          onOpenAddModal={() => setIsAddCandidateOpen(true)}
          onOpenCsvModal={() => setIsCsvUploadOpen(true)}
          onSelectCandidate={(cand) => setSelectedCandidate(cand)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenSettings={() => setCurrentTab('settings')}
          adminProfile={sessionProfile}
          canPreviewRoles={session.role !== 'TEAMMATE'}
          signedInAs={`${session.name} · ${session.email}`}
          onLogout={onLogout}
        />

        {/* Consultancy banner */}
        <div className="px-4 lg:px-8 pt-4 max-w-7xl mx-auto w-full">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <Building2 className="w-4 h-4 text-teal-600" />
              <span className="font-bold text-slate-900">{consultancy?.name}</span>
              <span className="text-slate-400">·</span>
              <span>{consultancy?.city}</span>
              {session.role === 'SUPER_ADMIN' && (
                <span className="ml-2 rounded-sm bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                  Super Admin view
                </span>
              )}
            </div>
            {syncError && (
              <span className="w-full order-last rounded-sm bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                {syncError}
              </span>
            )}
            {onBackToPortal && (
              <button
                onClick={onBackToPortal}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> All consultancies
              </button>
            )}
          </div>
        </div>

        {/* View Routing */}
        <main className="p-4 lg:p-8 flex-1 max-w-7xl mx-auto w-full">
          {currentTab === 'dashboard' && (
            <DashboardView
              candidates={candidates}
              teammates={teammates}
              userRole={activeUser.role}
              currentUserId={activeUser.id}
              onSelectCandidate={(c) => setSelectedCandidate(c)}
              onUpdateStage={handleUpdateStage}
              onQuickToggleResume={handleQuickToggleResume}
              onQuickToggleForm={handleQuickToggleForm}
              onQuickToggleIdentity={handleQuickToggleIdentity}
              onQuickAssignTeammate={handleQuickAssignTeammate}
              onNavigateToEmails={() => setCurrentTab('emails')}
              onNavigateToCandidates={() => setCurrentTab('candidates')}
              searchQuery={searchQuery}
            />
          )}

          {currentTab === 'candidates' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {activeUser.role === 'ADMIN' ? 'All Candidates Database' : 'My Assigned Candidates'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activeUser.role === 'ADMIN'
                      ? 'Comprehensive CRM table with real-time stage adjustments, document verification, and follow-up deadlines.'
                      : 'Focused recruitment pipeline showing candidates assigned specifically to you.'}
                  </p>
                </div>
                {activeUser.role === 'ADMIN' && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsCsvUploadOpen(true)}
                      className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold transition-colors"
                    >
                      Bulk CSV Upload
                    </button>
                    <button
                      onClick={() => setIsAddCandidateOpen(true)}
                      className="px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-bold transition-colors"
                    >
                      + Add Candidate
                    </button>
                  </div>
                )}
              </div>

              <CandidateTable
                candidates={candidates}
                teammates={teammates}
                userRole={activeUser.role}
                currentUserId={activeUser.id}
                onSelectCandidate={(c) => setSelectedCandidate(c)}
                onUpdateStage={handleUpdateStage}
                onQuickToggleResume={handleQuickToggleResume}
                onQuickToggleForm={handleQuickToggleForm}
                onQuickToggleIdentity={handleQuickToggleIdentity}
                onQuickAssignTeammate={handleQuickAssignTeammate}
                externalSearch={searchQuery}
                initialJobFilter={jobFilter}
              />
            </div>
          )}

          {currentTab === 'jobs' && (
            <JobOpeningsView
              jobOpenings={jobOpenings}
              candidates={candidates}
              formTemplates={formTemplates}
              userRole={activeUser.role}
              onSelectJobFilter={(jobTitle) => {
                setJobFilter(jobTitle);
                setCurrentTab('candidates');
              }}
              onJobOpeningsUpdated={setJobOpenings}
            />
          )}

          {currentTab === 'forms' && (
            <FormTemplatesView
              formTemplates={formTemplates}
              jobOpenings={jobOpenings}
              candidates={candidates}
              userRole={activeUser.role}
              onTemplatesUpdated={setFormTemplates}
            />
          )}

          {currentTab === 'team' && (
            <TeamManagementView
              teammates={teammates}
              candidates={candidates}
              userRole={activeUser.role}
              onTeammatesUpdated={setTeammates}
              onSelectCandidate={(c) => setSelectedCandidate(c)}
              onSwitchToTeammateView={(tm) => {
                handleSwitchUser({
                  id: tm.id,
                  name: tm.name,
                  email: tm.email,
                  role: 'TEAMMATE',
                  avatar: tm.avatar,
                  title: tm.title
                });
                setCurrentTab('candidates');
              }}
            />
          )}

          {currentTab === 'emails' && (
            <EmailTemplatesView
              emailTemplates={emailTemplates}
              candidates={scopedCandidates}
              userRole={activeUser.role}
              currentUserName={activeUser.name}
              onTemplatesUpdated={setEmailTemplates}
              preselectedCandidateId={preselectedEmailCandidateId}
            />
          )}

          {currentTab === 'reports' && (
            <ReportsView candidates={candidates} teammates={teammates} />
          )}

          {currentTab === 'settings' && (
            <SettingsView
              userRole={activeUser.role}
              onResetComplete={() => {
                setCandidates([...StorageService.getCandidates()]);
                setTeammates([...StorageService.getTeammates()]);
                setJobOpenings([...StorageService.getJobOpenings()]);
              }}
            />
          )}
        </main>
      </div>

      {/* Candidate Profile Modal */}
      {selectedCandidate && (
        <CandidateProfileModal
          candidate={selectedCandidate}
          isOpen={true}
          onClose={() => setSelectedCandidate(null)}
          formTemplates={formTemplates}
          emailTemplates={emailTemplates}
          jobOpenings={jobOpenings}
          teammates={teammates}
          userRole={activeUser.role}
          currentUserId={activeUser.id}
          currentUserName={activeUser.name}
          onCandidateUpdated={(updated) => setSelectedCandidate(updated)}
          onCandidateDeleted={() => setSelectedCandidate(null)}
          onOpenEmailModal={handleOpenEmailForCandidate}
        />
      )}

      {/* Add Candidate Modal */}
      <AddCandidateModal
        isOpen={isAddCandidateOpen}
        onClose={() => setIsAddCandidateOpen(false)}
        jobOpenings={jobOpenings}
        teammates={teammates}
        onCandidateAdded={(newCand) => {
          setSelectedCandidate(newCand);
        }}
      />

      {/* Bulk CSV Upload Modal */}
      <CsvUploadModal
        isOpen={isCsvUploadOpen}
        onClose={() => setIsCsvUploadOpen(false)}
        jobOpenings={jobOpenings}
        teammates={teammates}
        onImportComplete={() => {
          // Store updates automatically via subscription
        }}
      />
    </div>
  );
}
