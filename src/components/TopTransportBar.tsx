import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  SkipBack,
  Repeat,
  FileDown,
  Minus,
  Plus,
  ChevronLeft,
  ChevronDown,
  Check,
  Loader2,
  AudioWaveform,
  Music,
  Undo2,
  Redo2,
  Save,
  BookOpen,
} from 'lucide-react';
import { formatBarBeat } from '../utils/music';
import { AudioExportFormat } from '../utils/audioExport';
import { SettingsLogoMenu } from './SettingsLogoMenu';
import {
  TutorialId,
  TutorialLauncherDropdown,
  TutorialTier,
} from './TutorialOverlay';

interface TopTransportBarProps {
  projectName: string;
  onRenameProject: (name: string) => void;
  saveStatus: 'saved' | 'saving' | 'error';
  onBackToProjects: () => void;
  onExportDsp: () => void;
  bpm: number;
  onChangeBpm: (bpm: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onRewind: () => void;
  playheadBeat: number;
  loopEnabled: boolean;
  onToggleLoop: () => void;
  metronomeEnabled: boolean;
  onToggleMetronome: () => void;
  snapBeats: number;
  onChangeSnapBeats: (beats: number) => void;
  onExportMidi: () => void;
  onExportAudio: (format: AudioExportFormat) => Promise<void>;
  isExportingAudio: boolean;
  hasNotes: boolean;
  hasAudioClips: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  onUndo: () => void;
  onRedo: () => void;
  onCheckForUpdates?: () => Promise<'found' | 'up-to-date' | 'web'>;
  activeTutorialId?: TutorialId | null;
  onStartTutorial?: (id: TutorialId) => void;
}

export const TopTransportBar: React.FC<TopTransportBarProps> = ({
  projectName,
  onRenameProject,
  saveStatus,
  onBackToProjects,
  onExportDsp,
  bpm,
  onChangeBpm,
  isPlaying,
  onTogglePlay,
  onStop,
  onRewind,
  playheadBeat,
  loopEnabled,
  onToggleLoop,
  metronomeEnabled,
  onToggleMetronome,
  snapBeats,
  onChangeSnapBeats,
  onExportMidi,
  onExportAudio,
  isExportingAudio,
  hasNotes,
  hasAudioClips,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  onUndo,
  onRedo,
  onCheckForUpdates,
  activeTutorialId = null,
  onStartTutorial,
}) => {
  const dragStartRef = useRef<{ y: number; bpm: number } | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const tutorialMenuRef = useRef<HTMLDivElement>(null);
  const [editingBpm, setEditingBpm] = useState(false);
  const [bpmDraft, setBpmDraft] = useState(String(bpm));
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(projectName);
  const [exportOpen, setExportOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialTier, setTutorialTier] = useState<TutorialTier>('beginner');

  useEffect(() => {
    if (!exportOpen && !tutorialOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportOpen && exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
      if (tutorialOpen && tutorialMenuRef.current && !tutorialMenuRef.current.contains(e.target as Node)) {
        setTutorialOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false);
        setTutorialOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [exportOpen, tutorialOpen]);

  const canExportAudio = hasNotes || hasAudioClips;

  const commitNameDraft = () => {
    const clean = nameDraft.trim().slice(0, 80);
    if (clean && clean !== projectName) {
      onRenameProject(clean);
    }
    setEditingName(false);
  };

  const clampBpm = (val: number) => Math.max(40, Math.min(240, Math.round(val)));

  const handleBpmPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editingBpm || (e.target as HTMLElement).closest('button, input')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { y: e.clientY, bpm };
  };

  const handleBpmPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const deltaY = dragStartRef.current.y - e.clientY;
    onChangeBpm(clampBpm(dragStartRef.current.bpm + deltaY * 0.45));
  };

  const handleBpmPointerUp = () => {
    dragStartRef.current = null;
  };

  const commitBpmDraft = () => {
    const parsed = parseInt(bpmDraft, 10);
    if (!Number.isNaN(parsed)) {
      onChangeBpm(clampBpm(parsed));
    }
    setEditingBpm(false);
  };

  return (
    <header className="h-14 shrink-0 bg-[#181B21] border-b border-[#2B303A] px-4 flex items-center justify-between gap-4 select-none">
      {/* Left: DOMPICSTUDIO Logo (no PFP) + BPM control */}
      <div className="flex items-center gap-3 min-w-0">
        <SettingsLogoMenu
          align="left"
          onCheckForUpdates={onCheckForUpdates}
        />

        <div className="h-5 w-px bg-[#2B303A] shrink-0" />

        {/* Tactile BPM Scrub Control */}
        <div
          className="flex items-center gap-1 bg-[#111317] border border-[#2B303A] rounded-md px-1.5 py-1 cursor-ns-resize shrink-0"
          title="Drag vertically or type to adjust BPM"
          onPointerDown={handleBpmPointerDown}
          onPointerMove={handleBpmPointerMove}
          onPointerUp={handleBpmPointerUp}
          onPointerCancel={handleBpmPointerUp}
        >
          <button
            type="button"
            onClick={() => onChangeBpm(clampBpm(bpm - 1))}
            className="w-6 h-6 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#1E222A] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            aria-label="Decrease BPM"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          {editingBpm ? (
            <input
              type="number"
              className="no-spin w-11 bg-transparent text-center font-mono text-sm font-medium text-[#E88D3F] tabular-nums focus:outline-none"
              value={bpmDraft}
              autoFocus
              min={40}
              max={240}
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpmDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitBpmDraft();
                if (e.key === 'Escape') setEditingBpm(false);
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setBpmDraft(String(bpm));
                setEditingBpm(true);
              }}
              className="w-11 text-center font-mono text-sm font-medium text-[#ECEEF2] tabular-nums hover:text-[#E88D3F] transition-colors"
              title="Click to enter exact BPM"
            >
              {bpm}
            </button>
          )}

          <span className="text-[11px] font-medium text-[#8E96A4] pr-0.5 whitespace-nowrap">BPM</span>

          <button
            type="button"
            onClick={() => onChangeBpm(clampBpm(bpm + 1))}
            className="w-6 h-6 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#1E222A] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            aria-label="Increase BPM"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Transport buttons */}
        <div className="flex items-center gap-1 bg-[#111317] border border-[#2B303A] rounded-md p-1 shrink-0">
          <button
            type="button"
            onClick={onRewind}
            className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#1E222A] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title="Return to Bar 1"
            aria-label="Return to start"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-tutorial="transport-play"
            onClick={onTogglePlay}
            className={`w-8 h-7 flex items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F] ${
              isPlaying
                ? 'bg-[#E88D3F] text-[#111317]'
                : 'text-[#ECEEF2] hover:bg-[#1E222A]'
            }`}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onStop}
            className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#1E222A] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title="Stop"
            aria-label="Stop"
          >
            <Square className="w-3 h-3 fill-current" />
          </button>
        </div>

        {/* Undo / Redo history buttons */}
        <div className="flex items-center gap-0.5 bg-[#111317] border border-[#2B303A] rounded-md p-1 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="w-7 h-7 flex items-center justify-center rounded text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#1E222A] disabled:opacity-30 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title={canUndo ? `Undo (Ctrl+Z) · ${undoCount} step${undoCount === 1 ? '' : 's'}` : 'Undo (Ctrl+Z)'}
            aria-label="Undo"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="w-7 h-7 flex items-center justify-center rounded text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#1E222A] disabled:opacity-30 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title={canRedo ? `Redo (Ctrl+Y) · ${redoCount} step${redoCount === 1 ? '' : 's'}` : 'Redo (Ctrl+Y)'}
            aria-label="Redo"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Position Readout */}
        <div className="hidden sm:flex items-baseline gap-2 bg-[#111317] border border-[#2B303A] rounded-md px-3 py-1.5 shrink-0">
          <span className="font-mono text-sm font-medium text-[#ECEEF2] tabular-nums tracking-tight">
            {formatBarBeat(playheadBeat)}
          </span>
          <span className="text-[11px] text-[#8E96A4]">4/4</span>
        </div>

        {/* Loop & Metronome toggles */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleLoop}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F] ${
              loopEnabled
                ? 'bg-[#E88D3F]/15 border-[#E88D3F]/60 text-[#E88D3F]'
                : 'bg-[#111317] border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2]'
            }`}
            title="Toggle Loop"
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop</span>
          </button>

          <button
            type="button"
            onClick={onToggleMetronome}
            className={`h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F] ${
              metronomeEnabled
                ? 'bg-[#E88D3F]/15 border-[#E88D3F]/60 text-[#E88D3F]'
                : 'bg-[#111317] border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2]'
            }`}
            title="Toggle Metronome Click"
          >
            Click
          </button>

          {onStartTutorial && (
            <div ref={tutorialMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setTutorialOpen((v) => !v)}
                className={`h-8 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#A76FF0] ${
                  tutorialOpen || activeTutorialId
                    ? 'bg-gradient-to-r from-[#E86BB8]/20 to-[#A76FF0]/20 border-[#A76FF0]/70 text-white'
                    : 'bg-[#111317] border-[#2B303A] text-[#C5CBD6] hover:text-[#ECEEF2] hover:border-[#A76FF0]/50'
                }`}
                title="Open guided DompicSTUDIO tutorials"
                aria-expanded={tutorialOpen}
                aria-haspopup="dialog"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#E86BB8]" />
                <span>Tutorial</span>
              </button>

              {tutorialOpen && (
                <TutorialLauncherDropdown
                  activeTier={tutorialTier}
                  onChangeTier={setTutorialTier}
                  activeTutorialId={activeTutorialId}
                  onStartTutorial={(id) => {
                    setTutorialOpen(false);
                    onStartTutorial(id);
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Snap & Export menu (.wav / .mp3 / .mid) */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden lg:flex items-center gap-1.5 mr-1">
          <span className="text-xs text-[#8E96A4] whitespace-nowrap">Snap</span>
          <select
            value={snapBeats}
            onChange={(e) => onChangeSnapBeats(Number(e.target.value))}
            className="h-8 bg-[#111317] border border-[#2B303A] rounded-md px-2 text-xs text-[#ECEEF2] focus:outline-none focus:border-[#E88D3F]"
            aria-label="Timeline grid snap"
          >
            <option value={4}>1 Bar</option>
            <option value={2}>1/2 Bar</option>
            <option value={1}>1/4 (Beat)</option>
            <option value={0.5}>1/8</option>
          </select>
        </div>

        <div ref={exportMenuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            disabled={isExportingAudio}
            className="h-8 px-3 rounded-md border border-[#2B303A] bg-[#1E222A] text-xs font-medium text-[#ECEEF2] hover:bg-[#262B35] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title="Export project as .dsp, .wav, .mp3, or .mid"
            aria-expanded={exportOpen}
            aria-haspopup="menu"
          >
            {isExportingAudio ? (
              <Loader2 className="w-3.5 h-3.5 text-[#E88D3F] animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5 text-[#E86BB8]" />
            )}
            <span>{isExportingAudio ? 'Exporting...' : 'Export'}</span>
            <ChevronDown className="w-3 h-3 text-[#8E96A4]" />
          </button>

          {exportOpen && (
            <div
              className="absolute right-0 top-10 z-50 w-56 rounded-lg bg-[#181B21] border border-[#2B303A] shadow-2xl p-1.5 space-y-0.5"
              role="menu"
            >
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportDsp();
                }}
                className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-xs font-medium text-[#ECEEF2] hover:bg-[#232832] transition-colors text-left"
                role="menuitem"
              >
                <span className="flex items-center gap-2">
                  <Save className="w-3.5 h-3.5 text-[#A76FF0]" />
                  <span>Project File</span>
                </span>
                <span className="text-[10px] font-mono text-[#8E96A4]">.dsp</span>
              </button>
              <div className="h-px bg-[#2B303A] my-1" />
              <button
                type="button"
                disabled={!canExportAudio}
                onClick={() => {
                  setExportOpen(false);
                  void onExportAudio('wav');
                }}
                className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-xs font-medium text-[#ECEEF2] hover:bg-[#232832] disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-left"
                role="menuitem"
              >
                <span className="flex items-center gap-2">
                  <AudioWaveform className="w-3.5 h-3.5 text-[#4FA686]" />
                  <span>WAV Audio</span>
                </span>
                <span className="text-[10px] font-mono text-[#8E96A4]">.wav</span>
              </button>
              <button
                type="button"
                disabled={!canExportAudio}
                onClick={() => {
                  setExportOpen(false);
                  void onExportAudio('mp3');
                }}
                className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-xs font-medium text-[#ECEEF2] hover:bg-[#232832] disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-left"
                role="menuitem"
              >
                <span className="flex items-center gap-2">
                  <AudioWaveform className="w-3.5 h-3.5 text-[#E86BB8]" />
                  <span>MP3 Audio</span>
                </span>
                <span className="text-[10px] font-mono text-[#8E96A4]">.mp3</span>
              </button>
              <div className="h-px bg-[#2B303A] my-1" />
              <button
                type="button"
                disabled={!hasNotes}
                onClick={() => {
                  setExportOpen(false);
                  onExportMidi();
                }}
                className="w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-xs font-medium text-[#C5CBD6] hover:text-[#ECEEF2] hover:bg-[#232832] disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-left"
                role="menuitem"
              >
                <span className="flex items-center gap-2">
                  <Music className="w-3.5 h-3.5 text-[#4E8CC7]" />
                  <span>MIDI File</span>
                </span>
                <span className="text-[10px] font-mono text-[#8E96A4]">.mid</span>
              </button>
            </div>
          )}
        </div>

        <div className="h-5 w-px bg-[#2B303A] shrink-0 hidden sm:block" />

        {/* Right: Editable Project Name + Save Indicator + Back to Projects */}
        <div className="flex items-center gap-1.5 bg-[#111317] border border-[#2B303A] rounded-md px-2 h-8 shrink-0 max-w-[200px]">
          {editingName ? (
            <input
              type="text"
              value={nameDraft}
              autoFocus
              maxLength={80}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitNameDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitNameDraft();
                if (e.key === 'Escape') setEditingName(false);
              }}
              className="w-28 bg-transparent text-xs font-medium text-[#E86BB8] focus:outline-none"
              aria-label="Project name"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameDraft(projectName);
                setEditingName(true);
              }}
              className="text-xs font-medium text-[#ECEEF2] hover:text-[#E86BB8] truncate max-w-[120px] transition-colors"
              title="Click to rename project"
            >
              {projectName}
            </button>
          )}
          {saveStatus === 'saving' ? (
            <Loader2 className="w-3 h-3 text-[#8E96A4] animate-spin shrink-0" />
          ) : saveStatus === 'saved' ? (
            <Check className="w-3 h-3 text-[#4FA686] shrink-0" />
          ) : null}
        </div>

        <button
          type="button"
          onClick={onBackToProjects}
          className="h-8 px-2.5 rounded-md border border-[#2B303A] bg-[#111317] text-xs font-medium text-[#C5CBD6] hover:text-white hover:border-[#3E4554] flex items-center gap-1 transition-colors shrink-0"
          title="Back to Projects dashboard"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Projects</span>
        </button>
      </div>
    </header>
  );
};
