import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  Plus,
  Music2,
  Trash2,
  Pencil,
  Check,
  X,
  Clock,
  FolderOpen,
  Import,
} from 'lucide-react';
import { CloudProjectRecord } from '../services/projectService';
import { SettingsLogoMenu } from './SettingsLogoMenu';

interface ProjectsDashboardProps {
  user: User;
  projects: CloudProjectRecord[];
  loading: boolean;
  error: string | null;
  hasLocalDraft: boolean;
  onCreateProject: (name: string) => Promise<void>;
  onImportLocalDraft: () => Promise<void>;
  onOpenProject: (project: CloudProjectRecord) => void;
  onRenameProject: (projectId: string, name: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onSignOut: () => void;
  onCheckForUpdates?: () => Promise<'found' | 'up-to-date' | 'web'>;
}

function formatRelativeTime(ts?: { toMillis?: () => number } | null): string {
  const ms = ts?.toMillis?.();
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({
  user,
  projects,
  loading,
  error,
  hasLocalDraft,
  onCreateProject,
  onImportLocalDraft,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onSignOut,
  onCheckForUpdates,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreateProject(newName.trim() || 'Untitled Project');
      setNewName('');
      setCreating(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async (projectId: string) => {
    const clean = editDraft.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    await onRenameProject(projectId, clean);
    setEditingId(null);
  };

  return (
    <div className="min-h-screen w-screen bg-[#111317] text-[#ECEEF2] flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-6 bg-[#181B21] border-b border-[#2B303A] flex items-center justify-between gap-4 select-none shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <SettingsLogoMenu
            user={user}
            onSignOut={onSignOut}
            align="left"
            showAvatar={false}
            onCheckForUpdates={onCheckForUpdates}
          />
          <span className="text-[#3E4554]">/</span>
          <span className="text-xs font-medium text-[#8E96A4] truncate">Projects</span>
        </div>

        {/* User profile avatar & name live on the Dashboard */}
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="hidden sm:inline text-xs font-medium text-[#C5CBD6] truncate max-w-[180px]">
            {user.displayName || user.email}
          </span>
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Account'}
              className="w-8 h-8 rounded-full object-cover border border-[#3E4554] shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#E86BB8] to-[#A76FF0] text-white text-xs font-bold flex items-center justify-center shrink-0">
              {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
            </div>
          )}
        </div>
      </header>

      {/* Main Dashboard */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#ECEEF2]">Your Projects</h1>
            <p className="text-xs text-[#8E96A4] mt-1">
              Signed in as <span className="text-[#C5CBD6]">{user.displayName || user.email}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            {hasLocalDraft && (
              <button
                type="button"
                onClick={() => void onImportLocalDraft()}
                className="h-9 px-3.5 rounded-md border border-[#2B303A] bg-[#181B21] text-xs font-medium text-[#C5CBD6] hover:text-white hover:border-[#3E4554] flex items-center gap-1.5 transition-colors"
              >
                <Import className="w-3.5 h-3.5 text-[#E88D3F]" />
                <span>Import Local Session</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setNewName('');
                setCreating(true);
              }}
              className="h-9 px-4 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-xs font-semibold text-white hover:brightness-110 flex items-center gap-1.5 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>New Project</span>
            </button>
          </div>
        </div>

        {/* Inline New Project Form */}
        {creating && (
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="p-4 rounded-lg bg-[#181B21] border border-[#E86BB8]/50 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Project name (e.g. Midnight House)"
              maxLength={80}
              autoFocus
              className="flex-1 min-w-[200px] h-9 px-3 rounded-md bg-[#111317] border border-[#2B303A] text-sm text-[#ECEEF2] placeholder:text-[#555E6F] focus:outline-none focus:border-[#E86BB8]"
            />
            <button
              type="submit"
              disabled={submitting}
              className="h-9 px-4 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create & Open'}
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="h-9 px-3 rounded-md border border-[#2B303A] text-xs text-[#8E96A4] hover:text-[#ECEEF2]"
            >
              Cancel
            </button>
          </form>
        )}

        {error && (
          <div className="text-xs text-[#FCA5A5] bg-[#DC2626]/15 border border-[#EF4444]/40 rounded-md px-4 py-3">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-36 rounded-lg bg-[#181B21] border border-[#2B303A] animate-pulse"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2B303A] bg-[#181B21]/50 px-6 py-16 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-lg bg-[#232832] flex items-center justify-center">
              <Music2 className="w-6 h-6 text-[#E86BB8]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#ECEEF2]">No projects yet</h2>
              <p className="text-xs text-[#8E96A4]">
                Create your first project to open DompicSTUDIO and save your tracks to the cloud.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setNewName('');
                setCreating(true);
              }}
              className="h-9 px-4 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-xs font-semibold text-white hover:brightness-110 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Project</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {projects.map((proj) => {
              const isEditing = editingId === proj.id;
              const isDeleting = confirmDeleteId === proj.id;

              return (
                <div
                  key={proj.id}
                  className="rounded-lg bg-[#181B21] border border-[#2B303A] hover:border-[#3E4554] p-4 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <input
                            type="text"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            maxLength={80}
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleRenameSubmit(proj.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="flex-1 min-w-0 h-7 px-2 rounded bg-[#111317] border border-[#E86BB8] text-sm text-[#ECEEF2] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRenameSubmit(proj.id)}
                            className="w-7 h-7 flex items-center justify-center rounded text-[#7BD4B3] hover:bg-[#232832]"
                            aria-label="Save name"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:bg-[#232832]"
                            aria-label="Cancel rename"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj)}
                          className="text-left text-sm font-semibold text-[#ECEEF2] hover:text-[#E86BB8] truncate flex-1 transition-colors"
                        >
                          {proj.name}
                        </button>
                      )}

                      {!isEditing && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(proj.id);
                              setEditDraft(proj.name);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232832]"
                            title="Rename project"
                            aria-label="Rename project"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(proj.id)}
                            className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#DC2626]/20"
                            title="Delete project"
                            aria-label="Delete project"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] font-mono text-[#8E96A4]">
                      <span>{proj.bpm} BPM</span>
                      <span>·</span>
                      <span>{proj.trackCount} {proj.trackCount === 1 ? 'track' : 'tracks'}</span>
                      <span>·</span>
                      <span>{proj.noteCount} notes</span>
                    </div>
                  </div>

                  {isDeleting ? (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2B303A]">
                      <span className="text-[11px] text-[#FCA5A5]">Delete project?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-7 px-2.5 rounded border border-[#2B303A] text-[11px] text-[#C5CBD6] hover:bg-[#232832]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteProject(proj.id);
                          }}
                          className="h-7 px-2.5 rounded bg-[#DC2626] text-[11px] font-semibold text-white hover:bg-[#EF4444]"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2B303A]">
                      <span className="text-[11px] text-[#6B7382] flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{formatRelativeTime(proj.updatedAt)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj)}
                        className="h-7 px-3 rounded bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] flex items-center gap-1.5 transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#E86BB8]" />
                        <span>Open</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
