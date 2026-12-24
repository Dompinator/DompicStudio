import React, { useRef, useState } from 'react';
import {
  Plus,
  Music2,
  Trash2,
  Pencil,
  Check,
  X,
  Clock,
  FolderOpen,
  Folder,
  FileUp,
} from 'lucide-react';
import { ProjectRecord } from '../services/projectService';
import { DompicLibraryStatus } from '../services/dompicWaveLibrary';
import { SettingsLogoMenu } from './SettingsLogoMenu';

interface ProjectsDashboardProps {
  projects: ProjectRecord[];
  loading: boolean;
  error: string | null;
  libraryStatus: DompicLibraryStatus | null;
  onConfigureFolder: () => Promise<void>;
  onCreateProject: (name: string) => Promise<void>;
  onImportDspFile: (file: File) => Promise<void>;
  onOpenProject: (project: ProjectRecord) => void;
  onRenameProject: (project: ProjectRecord, name: string) => Promise<void>;
  onDeleteProject: (project: ProjectRecord) => Promise<void>;
  onCheckForUpdates?: () => Promise<'found' | 'up-to-date' | 'web'>;
}

function formatLastEdited(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({
  projects,
  loading,
  error,
  libraryStatus,
  onConfigureFolder,
  onCreateProject,
  onImportDspFile,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onCheckForUpdates,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [configuringFolder, setConfiguringFolder] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleRenameSubmit = async (project: ProjectRecord) => {
    const clean = editDraft.trim();
    if (!clean || clean === project.name) {
      setEditingId(null);
      return;
    }
    await onRenameProject(project, clean);
    setEditingId(null);
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onImportDspFile(file);
  };

  const handleChooseFolder = async () => {
    setConfiguringFolder(true);
    try {
      await onConfigureFolder();
    } finally {
      setConfiguringFolder(false);
    }
  };

  const needsDesktopFolderSetup = Boolean(libraryStatus?.isDesktop && !libraryStatus.configured);
  const folderLabel = libraryStatus?.projectsDir
    ? libraryStatus.projectsDir
    : 'DompicStudio > Projects';

  return (
    <div className="min-h-screen w-screen bg-[#111317] text-[#ECEEF2] flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept=".dsp,application/json"
        className="hidden"
        onChange={(e) => void handleFilePicked(e)}
      />

      {/* Top Bar */}
      <header className="h-14 px-6 bg-[#181B21] border-b border-[#2B303A] flex items-center justify-between gap-4 select-none shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <SettingsLogoMenu
            align="left"
            onCheckForUpdates={onCheckForUpdates}
          />
          <span className="text-[#3E4554]">/</span>
          <span className="text-xs font-medium text-[#8E96A4] truncate">Projects</span>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="h-8 px-3 rounded-md border border-[#2B303A] bg-[#111317] text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:border-[#3E4554] flex items-center gap-1.5 transition-colors shrink-0"
          title="Open an existing .dsp project file"
        >
          <FileUp className="w-3.5 h-3.5 text-[#A76FF0]" />
          <span>Open .dsp</span>
        </button>
      </header>

      {/* Main Dashboard */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-[#ECEEF2]">Projects</h1>
            <p className="text-xs text-[#8E96A4] mt-1 flex items-center gap-1.5 truncate">
              <Folder className="w-3.5 h-3.5 text-[#A76FF0] shrink-0" />
              <span className="truncate" title={folderLabel}>{folderLabel}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {needsDesktopFolderSetup && (
              <button
                type="button"
                disabled={configuringFolder}
                onClick={() => void handleChooseFolder()}
                className="h-9 px-3.5 rounded-md border border-[#E88D3F]/50 bg-[#E88D3F]/10 text-xs font-medium text-[#F5B97F] hover:bg-[#E88D3F]/20 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
              >
                <Folder className="w-3.5 h-3.5" />
                <span>{configuringFolder ? 'Selecting...' : 'Set DompicStudio Folder'}</span>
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
                className="h-28 rounded-lg bg-[#181B21] border border-[#2B303A] animate-pulse"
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
                Create a new project or open a <span className="font-mono text-[#C5CBD6]">.dsp</span> file to save inside DompicStudio &gt; Projects.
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
                            if (e.key === 'Enter') void handleRenameSubmit(proj);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="flex-1 min-w-0 h-7 px-2 rounded bg-[#111317] border border-[#E86BB8] text-sm text-[#ECEEF2] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameSubmit(proj)}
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
                        title={proj.fileName}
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

                  {isDeleting ? (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2B303A]">
                      <span className="text-[11px] text-[#FCA5A5]">Delete .dsp file?</span>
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
                            void onDeleteProject(proj);
                          }}
                          className="h-7 px-2.5 rounded bg-[#DC2626] text-[11px] font-semibold text-white hover:bg-[#EF4444]"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#2B303A]">
                      <span className="text-[11px] text-[#8E96A4] flex items-center gap-1.5 min-w-0">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="truncate">Last edited {formatLastEdited(proj.updatedAt)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj)}
                        className="h-7 px-3 rounded bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] flex items-center gap-1.5 transition-colors shrink-0"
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
