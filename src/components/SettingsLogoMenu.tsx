import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  LogOut,
  Settings,
  Trash2,
  X,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { isDesktopApp, triggerDesktopUninstall } from '../audio/vstBridge';

const DOWNLOAD_INSTALLER_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicSTUDIO-Setup.exe';

interface SettingsLogoMenuProps {
  user: User;
  onSignOut: () => void;
  align?: 'left' | 'right';
  showAvatar?: boolean;
  onCheckForUpdates?: () => Promise<'found' | 'up-to-date' | 'web'>;
}

export const SettingsLogoMenu: React.FC<SettingsLogoMenuProps> = ({
  user,
  onSignOut,
  align = 'right',
  showAvatar = false,
  onCheckForUpdates,
}) => {
  const [open, setOpen] = useState(false);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [uninstallError, setUninstallError] = useState<string | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<'idle' | 'checking' | 'found' | 'up-to-date' | 'web'>('idle');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSettingsExpanded(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setSettingsExpanded(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleConfirmUninstall = async () => {
    setUninstalling(true);
    setUninstallError(null);
    try {
      await triggerDesktopUninstall();
    } catch (err) {
      setUninstalling(false);
      setUninstallError(
        err instanceof Error
          ? err.message
          : 'Uninstall is only available inside the installed Windows app.'
      );
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative shrink-0">
        {/* Top-right DompicSTUDIO Logo / Settings Trigger */}
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            setSettingsExpanded(false);
          }}
          className={`h-8 px-2.5 rounded-md border flex items-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E86BB8] ${
            open
              ? 'bg-[#232832] border-[#E86BB8]/60'
              : 'bg-[#111317] border-[#2B303A] hover:border-[#3E4554] hover:bg-[#1E222A]'
          }`}
          title="DompicSTUDIO menu & settings"
          aria-expanded={open}
          aria-haspopup="menu"
        >
          <span className="text-[14px] font-bold tracking-tight flex items-baseline">
            <span className="text-white">DOMPIC</span>
            <span className="bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] bg-clip-text text-transparent font-semibold">
              STUDIO
            </span>
          </span>
          {showAvatar &&
            (user.photoURL ? (
              <img
                src={user.photoURL}
                alt=""
                className="w-5 h-5 rounded-full object-cover border border-[#3E4554]"
                referrerPolicy="no-referrer"
              />
            ) : (
              <Settings className="w-3.5 h-3.5 text-[#8E96A4]" />
            ))}
        </button>

        {/* Dropdown menu */}
        {open && (
          <div
            className={`absolute ${
              align === 'left' ? 'left-0' : 'right-0'
            } top-10 z-50 w-64 rounded-lg bg-[#181B21] border border-[#2B303A] shadow-2xl overflow-visible`}
            role="menu"
          >
            {/* Account info */}
            <div className="px-3.5 py-2.5 border-b border-[#2B303A]">
              <div className="text-xs font-semibold text-[#ECEEF2] truncate">
                {user.displayName || 'Producer'}
              </div>
              <div className="text-[11px] text-[#8E96A4] truncate">{user.email}</div>
            </div>

            <div className="p-1.5 space-y-1">
              {/* Settings row: hovering expands to the right to reveal Uninstall */}
              <div
                className="relative"
                onMouseEnter={() => setSettingsExpanded(true)}
                onMouseLeave={() => setSettingsExpanded(false)}
              >
                <div
                  className={`flex items-center justify-between gap-2 rounded-md transition-all duration-150 ${
                    settingsExpanded ? 'bg-[#232832]' : 'hover:bg-[#232832]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSettingsExpanded((v) => !v)}
                    className="flex-1 px-2.5 py-2 flex items-center gap-2 text-xs font-medium text-[#ECEEF2] text-left min-w-0"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#A76FF0] shrink-0" />
                    <span className="whitespace-nowrap">Settings</span>
                    {!settingsExpanded && (
                      <ChevronRight className="w-3.5 h-3.5 text-[#6B7382] ml-auto shrink-0" />
                    )}
                  </button>

                  {/* Smoothly expands to the right on hover inside the row so it never clips off-screen */}
                  <div
                    className={`overflow-hidden transition-all duration-150 flex items-center ${
                      settingsExpanded ? 'max-w-[140px] pr-1.5 opacity-100' : 'max-w-0 opacity-0'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setSettingsExpanded(false);
                        setUninstallError(null);
                        setConfirmOpen(true);
                      }}
                      className="h-7 px-2.5 rounded bg-[#DC2626]/20 border border-[#EF4444]/40 text-[11px] font-semibold text-[#FCA5A5] hover:bg-[#DC2626] hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3 h-3 shrink-0" />
                      <span>Uninstall</span>
                    </button>
                  </div>
                </div>
              </div>

              {onCheckForUpdates && (
                <button
                  type="button"
                  disabled={updateCheckStatus === 'checking'}
                  onClick={() => {
                    setUpdateCheckStatus('checking');
                    void onCheckForUpdates().then((res) => {
                      setUpdateCheckStatus(res);
                      if (res === 'found') {
                        setOpen(false);
                      }
                    });
                  }}
                  className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] disabled:opacity-60 transition-colors text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#4FA686] shrink-0 ${
                        updateCheckStatus === 'checking' ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="truncate">Check for updates</span>
                  </span>
                  {updateCheckStatus === 'up-to-date' && (
                    <span className="text-[10px] text-[#4FA686] shrink-0">Up to date</span>
                  )}
                  {updateCheckStatus === 'web' && (
                    <span className="text-[10px] text-[#8E96A4] shrink-0">App only</span>
                  )}
                </button>
              )}

              {!isDesktopApp() && (
                <a
                  href={DOWNLOAD_INSTALLER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className="w-full px-2.5 py-2 rounded-md flex items-center gap-2 text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-[#E86BB8] shrink-0" />
                  <span>Download Windows (.exe)</span>
                </a>
              )}

              <div className="h-px bg-[#2B303A] my-1" />

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSignOut();
                }}
                className="w-full px-2.5 py-2 rounded-md flex items-center gap-2 text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors text-left"
              >
                <LogOut className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Uninstall confirmation modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !uninstalling) setConfirmOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-lg bg-[#181B21] border border-[#2B303A] shadow-2xl overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uninstall-title"
          >
            <div className="px-5 py-4 border-b border-[#2B303A] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-md bg-[#DC2626]/20 border border-[#EF4444]/40 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-[#FCA5A5]" />
                </div>
                <h2 id="uninstall-title" className="text-base font-semibold text-[#ECEEF2]">
                  Are you sure?
                </h2>
              </div>
              <button
                type="button"
                disabled={uninstalling}
                onClick={() => setConfirmOpen(false)}
                className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232832]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-[#C5CBD6] leading-relaxed">
                This will uninstall <span className="font-semibold text-white">DompicSTUDIO</span> from
                your computer. Your saved projects stay safe in your Google account.
              </p>

              {!isDesktopApp() && (
                <p className="text-[11px] text-[#E88D3F] bg-[#E88D3F]/10 border border-[#E88D3F]/30 rounded-md px-3 py-2">
                  Uninstall runs inside the installed Windows desktop app. You are currently in the web preview.
                </p>
              )}

              {uninstallError && (
                <p className="text-[11px] text-[#FCA5A5] bg-[#DC2626]/15 border border-[#EF4444]/40 rounded-md px-3 py-2">
                  {uninstallError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={uninstalling}
                  onClick={() => setConfirmOpen(false)}
                  className="h-9 px-4 rounded-md border border-[#2B303A] text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={uninstalling}
                  onClick={() => void handleConfirmUninstall()}
                  className="h-9 px-4 rounded-md bg-[#DC2626] text-xs font-semibold text-white hover:bg-[#EF4444] disabled:opacity-50 flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{uninstalling ? 'Starting...' : 'Yes, Uninstall'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
