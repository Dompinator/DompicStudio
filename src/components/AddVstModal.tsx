import React, { useEffect, useMemo, useState } from 'react';
import { X, RefreshCw, Search, FolderSearch, Check, Plus, Plug, Download } from 'lucide-react';
import { VstPluginRef } from '../types/daw';
import { HostHealthStatus, ScannedVstPlugin, isDesktopApp, vstBridge } from '../audio/vstBridge';
import { createId } from '../utils/music';

const WINDOWS_INSTALLER_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicSTUDIO-Setup.exe';

interface AddVstModalProps {
  isOpen: boolean;
  onClose: () => void;
  hostStatus: HostHealthStatus;
  onRetryHost: () => Promise<HostHealthStatus>;
  existingLibrary: VstPluginRef[];
  onAddToLibrary: (plugin: VstPluginRef) => void;
}

export const AddVstModal: React.FC<AddVstModalProps> = ({
  isOpen,
  onClose,
  hostStatus,
  onRetryHost,
  existingLibrary,
  onAddToLibrary,
}) => {
  const [scanning, setScanning] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [scannedPlugins, setScannedPlugins] = useState<ScannedVstPlugin[]>([]);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [customName, setCustomName] = useState('');
  const [customVendor, setCustomVendor] = useState('');
  const [customPath, setCustomPath] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (isDesktopApp()) {
      void onRetryHost();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, onRetryHost]);

  const isAlreadyAdded = (path: string, name: string) =>
    existingLibrary.some(
      (p) => p.path.toLowerCase() === path.toLowerCase() || p.name.toLowerCase() === name.toLowerCase()
    );

  const filteredScanned = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scannedPlugins;
    return scannedPlugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.vendor.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q)
    );
  }, [scannedPlugins, searchQuery]);

  if (!isOpen) return null;

  const handleScanDesktop = async () => {
    setScanning(true);
    setScanMessage(null);
    let connected = hostStatus.connected;
    if (!connected) {
      const checked = await onRetryHost();
      connected = checked.connected;
    }
    if (!connected) {
      setScanning(false);
      setScanMessage(
        'Could not reach the VST3 Host service (127.0.0.1:47321). If you are in the Windows app, wait a few seconds or restart DompicSTUDIO; otherwise add a plugin path manually below.'
      );
      return;
    }
    const results = await vstBridge.scanPlugins();
    setScanning(false);
    if (!results) {
      setScanMessage('Scan timed out or the VST3 Host stopped responding. Try again or add the .vst3 path manually below.');
      return;
    }
    setScannedPlugins(results);
    if (results.length === 0) {
      setScanMessage('No .vst3 plugins found in C:\\Program Files\\Common Files\\VST3.');
    }
  };

  const handleRegisterScanned = (p: ScannedVstPlugin) => {
    if (isAlreadyAdded(p.path, p.name)) return;
    onAddToLibrary({
      id: createId('vst'),
      name: p.name,
      vendor: p.vendor || 'VST3 Plugin',
      path: p.path,
      format: 'VST3',
      addedAt: Date.now(),
    });
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = customName.trim();
    const cleanPath = customPath.trim();
    if (!cleanName || !cleanPath) return;

    if (!isAlreadyAdded(cleanPath, cleanName)) {
      onAddToLibrary({
        id: createId('vst'),
        name: cleanName,
        vendor: customVendor.trim() || 'VST3 Plugin',
        path: cleanPath,
        format: 'VST3',
        addedAt: Date.now(),
      });
    }
    setCustomName('');
    setCustomVendor('');
    setCustomPath('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-lg bg-[#181B21] border border-[#2B303A] shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-vst-title"
      >
        <div className="px-5 py-4 border-b border-[#2B303A] flex items-center justify-between gap-4">
          <div>
            <h2 id="add-vst-title" className="text-base font-semibold text-[#ECEEF2]">
              Add VST3 Plugin
            </h2>
            <p className="text-xs text-[#8E96A4] mt-0.5">
              Search and add plugins so they appear in your <span className="text-[#ECEEF2] font-medium">+</span> track menu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-md text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto daw-scroll">
          {!isDesktopApp() && (
            <div className="rounded-md bg-[#111317] border border-[#2B303A] p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 text-xs text-[#C5CBD6] leading-relaxed">
                <p className="font-semibold text-[#ECEEF2]">VST3 plugins require the Windows desktop app.</p>
                <p className="text-[#8E96A4] mt-0.5">
                  Built-in instruments, DompicWAVE, DompicDrums, and all effects work right here in your browser.
                </p>
              </div>
              <a
                href={WINDOWS_INSTALLER_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .exe</span>
              </a>
            </div>
          )}

          {/* Search + Scan Toolbar */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#6B7382] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search VST3 plugins..."
                className="w-full h-9 pl-9 pr-3 rounded-md bg-[#111317] border border-[#2B303A] text-sm text-[#ECEEF2] placeholder:text-[#6B7382] focus:outline-none focus:border-[#E88D3F]"
                autoFocus
              />
            </div>

            <button
              type="button"
              onClick={() => void handleScanDesktop()}
              disabled={scanning}
              className="h-9 px-3 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] disabled:opacity-45 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              title="Scan C:\\Program Files\\Common Files\\VST3"
            >
              {scanning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <FolderSearch className="w-3.5 h-3.5" />}
              <span>{scanning ? 'Scanning...' : 'Scan VST3'}</span>
            </button>
          </div>

          {scanMessage && (
            <p className="text-xs text-[#E88D3F] bg-[#E88D3F]/10 border border-[#E88D3F]/30 rounded-md px-3 py-2">
              {scanMessage}
            </p>
          )}

          {/* Scanned Search Results */}
          <div className="space-y-1.5">
            {scannedPlugins.length === 0 ? (
              <div className="rounded-md border border-dashed border-[#2B303A] bg-[#111317]/60 px-4 py-6 text-center">
                <p className="text-xs text-[#8E96A4] leading-relaxed">
                  {hostStatus.connected ? (
                    <>
                      VST3 Host connected. Click <span className="text-[#ECEEF2] font-medium">Scan VST3</span> to list installed plugins from{' '}
                      <span className="font-mono text-[#C5CBD6]">C:\Program Files\Common Files\VST3</span>.
                    </>
                  ) : (
                    <>
                      Click <span className="text-[#ECEEF2] font-medium">Scan VST3</span> to connect to the Windows VST3 Host and search installed plugins, or add a plugin path below.
                    </>
                  )}
                </p>
              </div>
            ) : filteredScanned.length === 0 ? (
              <div className="rounded-md border border-[#2B303A] bg-[#111317] px-4 py-5 text-center text-xs text-[#8E96A4]">
                No plugins match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="border border-[#2B303A] rounded-md divide-y divide-[#2B303A] max-h-56 overflow-y-auto daw-scroll">
                {filteredScanned.map((p) => {
                  const added = isAlreadyAdded(p.path, p.name);
                  return (
                    <div
                      key={p.path}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-3 bg-[#111317] hover:bg-[#1E222A] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Plug className="w-4 h-4 text-[#4FA686] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#ECEEF2] truncate">{p.name}</div>
                          <div className="text-[11px] text-[#8E96A4] truncate font-mono">{p.path}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRegisterScanned(p)}
                        disabled={added}
                        className={`h-7 px-2.5 rounded text-xs font-medium flex items-center gap-1 shrink-0 transition-colors ${
                          added
                            ? 'text-[#7BD4B3] bg-[#4FA686]/15 cursor-default'
                            : 'bg-[#E88D3F] text-[#111317] hover:bg-[#F09B52]'
                        }`}
                      >
                        {added ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Added</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            <span>Add to +</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Register plugin by name & .vst3 path */}
          <form onSubmit={handleAddCustom} className="space-y-3 pt-3 border-t border-[#2B303A]">
            <div className="text-xs font-medium text-[#8E96A4]">Register Plugin Path Manually</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#8E96A4] mb-1">Plugin Name</label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="w-full h-9 px-3 rounded-md bg-[#111317] border border-[#2B303A] text-sm text-[#ECEEF2] placeholder:text-[#555E6F] focus:outline-none focus:border-[#E88D3F]"
                  placeholder="e.g. Vital"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8E96A4] mb-1">Vendor</label>
                <input
                  type="text"
                  value={customVendor}
                  onChange={(e) => setCustomVendor(e.target.value)}
                  className="w-full h-9 px-3 rounded-md bg-[#111317] border border-[#2B303A] text-sm text-[#ECEEF2] placeholder:text-[#555E6F] focus:outline-none focus:border-[#E88D3F]"
                  placeholder="Optional"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#8E96A4] mb-1">Windows .vst3 Path</label>
              <input
                type="text"
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                className="w-full h-9 px-3 rounded-md bg-[#111317] border border-[#2B303A] text-xs font-mono text-[#ECEEF2] placeholder:text-[#555E6F] focus:outline-none focus:border-[#E88D3F]"
                placeholder="C:\Program Files\Common Files\VST3\Vital.vst3"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-md border border-[#2B303A] text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors"
              >
                Done
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add to + Menu</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
