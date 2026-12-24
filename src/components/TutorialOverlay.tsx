import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  GripHorizontal,
  Play,
  Sparkles,
  X,
} from 'lucide-react';

export type TutorialTier = 'beginner' | 'producer' | 'producer-pro';
export type TutorialId = 'welcome-dompicstudio' | 'how-to-dompicwave';

export type TutorialActionId =
  | 'add-instrument'
  | 'open-midi-zone'
  | 'activate-c-minor-key'
  | 'add-starter-chords'
  | 'finish-song'
  | 'add-open-dompicwave'
  | 'open-dw-effects';

export interface TutorialStep {
  title: string;
  body: string;
  targetSelector?: string;
  fallbackSelector?: string;
  actionLabel?: string;
  actionId?: TutorialActionId;
  preferredSide?: 'top' | 'bottom' | 'left' | 'right';
}

export interface TutorialDef {
  id: TutorialId;
  tier: TutorialTier;
  title: string;
  description: string;
  steps: TutorialStep[];
}

export const TUTORIAL_TIERS: Array<{ id: TutorialTier; label: string }> = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'producer', label: 'Producer' },
  { id: 'producer-pro', label: 'Producer-Pro' },
];

export const TUTORIAL_DEFINITIONS: TutorialDef[] = [
  {
    id: 'welcome-dompicstudio',
    tier: 'beginner',
    title: 'Welcome To DompicSTUDIO',
    description: 'Add instruments, set a musical key, write MIDI notes, and finish your first complete song.',
    steps: [
      {
        title: '1. Add an Instrument First',
        body: 'Start by clicking the + button in the Tracks header and picking Instrument. This adds a playable Piano track — and later you can open the Instrument folder below to pick Grand Piano, Guitar, Strings, Synth Plucks, or Basses.',
        targetSelector: '[data-tutorial="add-track-btn"]',
        actionId: 'add-instrument',
        actionLabel: 'Add Instrument Track',
        preferredSide: 'right',
      },
      {
        title: '2. Open the MIDI Editor',
        body: 'Double-click any empty lane on your track (or click the MIDI tab here) to open the Piano Roll editor. Time goes left-to-right in bars and beats, and pitch goes bottom-to-top like a sideways piano.',
        targetSelector: '[data-tutorial="bottom-tab-midi"]',
        actionId: 'open-midi-zone',
        actionLabel: 'Create MIDI Zone',
        preferredSide: 'top',
      },
      {
        title: '3. What Keys Are & How to Set One',
        body: 'A Key (like C Minor or C Major) is a musical family of notes that naturally sound great together without clashing. Right-click this Note button to choose your Root and Scale (Minor, Major, Pentatonic, and more), then left-click it to activate Key Snap.',
        targetSelector: '[data-tutorial="midi-key-btn"]',
        fallbackSelector: '[data-tutorial="bottom-tab-midi"]',
        actionId: 'activate-c-minor-key',
        actionLabel: 'Set C Minor Key',
        preferredSide: 'top',
      },
      {
        title: '4. Draw Notes in the MIDI Editor',
        body: 'When your Key is active, out-of-key lanes turn dark black and usable notes light up brighter. Click bright lanes to place notes, drag a note’s right edge to stretch its length, drag notes up/down to snap in key, and right-click or double-click a note to delete it.',
        targetSelector: '[data-tutorial="midi-scroll"]',
        fallbackSelector: '[data-tutorial="bottom-tab-midi"]',
        actionId: 'add-starter-chords',
        actionLabel: 'Add Starter Chords',
        preferredSide: 'top',
      },
      {
        title: '5. Finish & Play Your Song!',
        body: 'To finish a full song, layer chords, a catchy melody, deep bass, and warm strings together. Click below to complete your 4-bar arrangement and press Play — you’ll have a finished DompicSTUDIO track playing right away!',
        targetSelector: '[data-tutorial="transport-play"]',
        actionId: 'finish-song',
        actionLabel: 'Build & Play Finished Song',
        preferredSide: 'bottom',
      },
    ],
  },
  {
    id: 'how-to-dompicwave',
    tier: 'producer',
    title: 'How To Use DompicWAVE',
    description: 'Add the synth, sculpt oscillators and envelopes, connect LFOs, and finish with effects.',
    steps: [
      {
        title: '1. Add DompicWAVE First',
        body: 'Click the + button in the Tracks panel and choose DompicWAVE. This creates a synthesizer track and opens the DompicWAVE wavetable synth window.',
        targetSelector: '[data-tutorial="add-track-btn"]',
        actionId: 'add-open-dompicwave',
        actionLabel: 'Add & Open DompicWAVE',
        preferredSide: 'right',
      },
      {
        title: '2. Oscillators (OSC 1–3)',
        body: 'Oscillators make the raw sound. Turn oscillators on, pick a wavetable (or draw a custom wave / drop an audio file), raise Unison & Detune for wide stereo leads, and blend octaves or semitones across multiple oscillators.',
        targetSelector: '[data-tutorial="dw-oscillators"]',
        fallbackSelector: '[data-tutorial="add-track-btn"]',
        preferredSide: 'right',
      },
      {
        title: '3. Envelopes (ENV 1–3)',
        body: 'Envelopes control how your sound moves over time from key press to release. Fast Attack + short Decay + low Sustain gives snappy plucks; slower Attack + longer Release creates lush pads. Drag ENV2 or ENV3 onto Filter Cutoff for punchy movement.',
        targetSelector: '[data-tutorial="dw-envelopes"]',
        fallbackSelector: '[data-tutorial="dw-oscillators"]',
        preferredSide: 'left',
      },
      {
        title: '4. Connect & Use LFOs',
        body: 'LFOs create repeating motion like wobble bass, shimmer, or vibrato. Pick a Shape and synced Rate, then grab the drag handle (⋮⋮) next to LFO1 and drop it onto any knob (like Filter Cutoff) to connect them! We skip Matrix here — Matrix is too advanced, and drag-and-drop LFOs cover everything you need.',
        targetSelector: '[data-tutorial="dw-lfos"]',
        fallbackSelector: '[data-tutorial="dw-envelopes"]',
        preferredSide: 'left',
      },
      {
        title: '5. Polish with Effects',
        body: 'Switch to the Effects tab to stack Distortion, Chorus, Delay, Reverb, Compression, and EQ right inside DompicWAVE. Once your sound feels huge, close the window and write a MIDI melody for it.',
        targetSelector: '[data-tutorial="dw-effects-rack"]',
        fallbackSelector: '[data-tutorial="dw-tab-effects"]',
        actionId: 'open-dw-effects',
        actionLabel: 'Open Effects Tab',
        preferredSide: 'bottom',
      },
    ],
  },
];

interface TutorialLauncherDropdownProps {
  activeTier: TutorialTier;
  onChangeTier: (tier: TutorialTier) => void;
  activeTutorialId: TutorialId | null;
  onStartTutorial: (id: TutorialId) => void;
}

export const TutorialLauncherDropdown: React.FC<TutorialLauncherDropdownProps> = ({
  activeTier,
  onChangeTier,
  activeTutorialId,
  onStartTutorial,
}) => {
  const tierTutorials = TUTORIAL_DEFINITIONS.filter((t) => t.tier === activeTier);

  return (
    <div
      className="absolute left-0 top-10 z-50 w-[332px] rounded-xl p-[1.5px] bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] shadow-2xl"
      role="dialog"
      aria-label="DompicSTUDIO Tutorials"
    >
      <div className="rounded-[10.5px] bg-[#161920] p-3 flex flex-col gap-3">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#ECEEF2]">
            <BookOpen className="w-3.5 h-3.5 text-[#E86BB8]" />
            <span>Tutorials</span>
          </div>
          <span className="text-[11px] text-[#8E96A4]">Step-by-step guides</span>
        </div>

        {/* 3 Tier Switcher Buttons */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#101217] border border-[#252A34]">
          {TUTORIAL_TIERS.map((tier) => {
            const isActive = activeTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => onChangeTier(tier.id)}
                className={`h-7 px-2 rounded-md text-[11px] font-semibold transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-gradient-to-r from-[#E86BB8]/25 to-[#A76FF0]/25 border border-[#A76FF0]/70 text-white shadow-sm'
                    : 'text-[#8E96A4] hover:text-[#ECEEF2] border border-transparent'
                }`}
              >
                {tier.label}
              </button>
            );
          })}
        </div>

        {/* Tutorials list under the selected tier */}
        <div className="flex flex-col gap-2">
          {tierTutorials.length === 0 ? (
            <div className="rounded-lg border border-[#242934] bg-[#12151B] px-3 py-4 text-center">
              <div className="text-xs font-medium text-[#C5CBD6]">No tutorials in Producer-Pro yet</div>
              <div className="text-[11px] text-[#7D8594] mt-1">
                Master Beginner &amp; Producer first — advanced guides are coming soon.
              </div>
            </div>
          ) : (
            tierTutorials.map((tut) => {
              const isRunning = activeTutorialId === tut.id;
              return (
                <button
                  key={tut.id}
                  type="button"
                  onClick={() => onStartTutorial(tut.id)}
                  className={`w-full rounded-lg border p-3 text-left transition-all group ${
                    isRunning
                      ? 'border-[#A76FF0] bg-[#1E1A2B]'
                      : 'border-[#262B36] bg-[#12151B] hover:border-[#A76FF0]/70 hover:bg-[#191C26]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#ECEEF2] group-hover:text-white truncate">
                      {tut.title}
                    </span>
                    <span className="text-[11px] font-mono text-[#E86BB8] shrink-0 flex items-center gap-1">
                      <Play className="w-3 h-3 fill-current" />
                      <span>{isRunning ? 'Active' : 'Start'}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8E96A4] leading-relaxed mt-1">
                    {tut.description}
                  </p>
                  <div className="text-[10px] text-[#6B7382] mt-1.5 font-mono">
                    {tut.steps.length} steps
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

interface TutorialCoachmarkProps {
  tutorial: TutorialDef;
  stepIndex: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onTriggerAction: (actionId: TutorialActionId) => void;
  onFinishTutorial: () => void;
}

interface TargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

function rectsEqual(a: TargetRect | null, b: TargetRect | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

export const TutorialCoachmark: React.FC<TutorialCoachmarkProps> = ({
  tutorial,
  stepIndex,
  onPrev,
  onNext,
  onClose,
  onTriggerAction,
  onFinishTutorial,
}) => {
  const step = tutorial.steps[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= tutorial.steps.length - 1;
  const cardRef = useRef<HTMLDivElement>(null);

  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: 372,
    height: 230,
  });
  const [manualPos, setManualPos] = useState<{ left: number; top: number } | null>(null);
  const [actionDoneSeq, setActionDoneSeq] = useState<number>(-1);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null>(null);

  // Reset manual card offset & done indicator when changing step
  useEffect(() => {
    setManualPos(null);
    setActionDoneSeq(-1);
  }, [tutorial.id, stepIndex]);

  // Continuously track target element bounding box so pointer line stays locked on target
  useEffect(() => {
    if (!step) return;
    let rafId = 0;

    const measure = () => {
      const primary = step.targetSelector ? document.querySelector(step.targetSelector) : null;
      const fallback =
        !primary && step.fallbackSelector ? document.querySelector(step.fallbackSelector) : null;
      const el = primary ?? fallback;

      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const next: TargetRect = {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            right: r.right,
            bottom: r.bottom,
          };
          setTargetRect((prev) => (rectsEqual(prev, next) ? prev : next));
        } else {
          setTargetRect((prev) => (prev === null ? null : null));
        }
      } else {
        setTargetRect((prev) => (prev === null ? null : null));
      }

      rafId = window.requestAnimationFrame(measure);
    };

    rafId = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(rafId);
  }, [step]);

  useLayoutEffect(() => {
    if (!cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
          ? prev
          : { width: rect.width, height: rect.height }
      );
    }
  }, [stepIndex, tutorial.id, step?.body, step?.actionLabel]);

  // Handle manual card dragging
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const left = Math.max(
        12,
        Math.min(window.innerWidth - cardSize.width - 12, d.origLeft + (e.clientX - d.startX))
      );
      const top = Math.max(
        12,
        Math.min(window.innerHeight - cardSize.height - 12, d.origTop + (e.clientY - d.startY))
      );
      setManualPos({ left, top });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [cardSize.width, cardSize.height]);

  if (!step) return null;

  // Smart auto-position next to target without covering it
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const pad = 16;
  const gap = 28;

  let autoLeft = Math.round((vw - cardSize.width) / 2);
  let autoTop = Math.round((vh - cardSize.height) / 2);

  if (targetRect) {
    const tCx = targetRect.left + targetRect.width / 2;
    const tCy = targetRect.top + targetRect.height / 2;
    const side = step.preferredSide ?? (tCy > vh * 0.55 ? 'top' : 'bottom');

    if (side === 'right' && targetRect.right + gap + cardSize.width <= vw - pad) {
      autoLeft = targetRect.right + gap;
      autoTop = tCy - cardSize.height / 2;
    } else if (side === 'left' && targetRect.left - gap - cardSize.width >= pad) {
      autoLeft = targetRect.left - gap - cardSize.width;
      autoTop = tCy - cardSize.height / 2;
    } else if (side === 'top' && targetRect.top - gap - cardSize.height >= pad) {
      autoLeft = tCx - cardSize.width / 2;
      autoTop = targetRect.top - gap - cardSize.height;
    } else if (targetRect.bottom + gap + cardSize.height <= vh - pad) {
      autoLeft = tCx - cardSize.width / 2;
      autoTop = targetRect.bottom + gap;
    } else if (targetRect.top - gap - cardSize.height >= pad) {
      autoLeft = tCx - cardSize.width / 2;
      autoTop = targetRect.top - gap - cardSize.height;
    } else if (targetRect.left - gap - cardSize.width >= pad) {
      autoLeft = targetRect.left - gap - cardSize.width;
      autoTop = tCy - cardSize.height / 2;
    } else {
      autoLeft = vw - cardSize.width - 24;
      autoTop = 72;
    }
  }

  const cardLeft = manualPos
    ? manualPos.left
    : Math.max(pad, Math.min(vw - cardSize.width - pad, autoLeft));
  const cardTop = manualPos
    ? manualPos.top
    : Math.max(pad, Math.min(vh - cardSize.height - pad, autoTop));

  // Compute pointer line endpoints from closest edge of Coachmark card -> closest edge of target rect
  let lineStart: { x: number; y: number } | null = null;
  let lineEnd: { x: number; y: number } | null = null;

  if (targetRect) {
    const cardRight = cardLeft + cardSize.width;
    const cardBottom = cardTop + cardSize.height;
    const cardCx = cardLeft + cardSize.width / 2;
    const cardCy = cardTop + cardSize.height / 2;

    const targetCx = targetRect.left + targetRect.width / 2;
    const targetCy = targetRect.top + targetRect.height / 2;

    // Closest point on target rect to card center
    const tx = Math.max(targetRect.left, Math.min(targetRect.right, cardCx));
    const ty = Math.max(targetRect.top, Math.min(targetRect.bottom, cardCy));

    // Closest point on card rect to target center
    const cx = Math.max(cardLeft, Math.min(cardRight, targetCx));
    const cy = Math.max(cardTop, Math.min(cardBottom, targetCy));

    const dist = Math.hypot(tx - cx, ty - cy);
    if (dist > 6) {
      lineStart = { x: cx, y: cy };
      lineEnd = { x: tx, y: ty };
    }
  }

  return (
    <>
      {/* Fullscreen SVG Overlay for Purple Gradient Spotlight + Pointer Line (clicks pass through!) */}
      <svg
        className="fixed inset-0 w-screen h-screen pointer-events-none z-[70]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="dompic-tutorial-purple-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#E86BB8" />
            <stop offset="100%" stopColor="#A76FF0" />
          </linearGradient>
        </defs>

        {targetRect && (
          <rect
            x={Math.max(2, targetRect.left - 4)}
            y={Math.max(2, targetRect.top - 4)}
            width={targetRect.width + 8}
            height={targetRect.height + 8}
            rx={8}
            fill="rgba(167, 111, 240, 0.08)"
            stroke="url(#dompic-tutorial-purple-grad)"
            strokeWidth={2.5}
          />
        )}

        {lineStart && lineEnd && (
          <>
            <line
              x1={lineStart.x}
              y1={lineStart.y}
              x2={lineEnd.x}
              y2={lineEnd.y}
              stroke="url(#dompic-tutorial-purple-grad)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
            <circle
              cx={lineEnd.x}
              cy={lineEnd.y}
              r={5}
              fill="#E86BB8"
              stroke="#111317"
              strokeWidth={1.5}
            />
            <circle
              cx={lineEnd.x}
              cy={lineEnd.y}
              r={9}
              fill="none"
              stroke="#A76FF0"
              strokeOpacity={0.45}
              strokeWidth={1.5}
            />
          </>
        )}
      </svg>

      {/* Tutorial Message Card with DompicSTUDIO Purple Gradient Outline */}
      <div
        ref={cardRef}
        style={{ left: cardLeft, top: cardTop }}
        className="fixed z-[75] w-[372px] max-w-[calc(100vw-24px)] p-[1.5px] rounded-xl bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] shadow-[0_16px_44px_rgba(167,111,240,0.34)] pointer-events-auto select-none"
        role="dialog"
        aria-label={step.title}
      >
        <div className="rounded-[10.5px] bg-[#15181F] p-4 flex flex-col gap-3">
          {/* Draggable Top Bar */}
          <div
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('button')) return;
              dragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origLeft: cardLeft,
                origTop: cardTop,
              };
            }}
            className="flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
            title="Drag to move tutorial card"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-3.5 h-3.5 text-[#6B7382] shrink-0" />
              <span className="text-[11px] font-semibold bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] bg-clip-text text-transparent truncate">
                {tutorial.title}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-mono tabular-nums text-[#8E96A4]">
                {stepIndex + 1}/{tutorial.steps.length}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="w-6 h-6 rounded flex items-center justify-center text-[#8E96A4] hover:text-white hover:bg-[#232834] transition-colors"
                title="Close tutorial"
                aria-label="Close tutorial"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Step Heading + Instructional Copy */}
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold text-[#F1F5F9] leading-snug">
              {step.title}
            </h3>
            <p className="text-xs text-[#C5CBD6] leading-relaxed select-text">
              {step.body}
            </p>
          </div>

          {/* Optional Interactive Quick-Action Button */}
          {step.actionId && step.actionLabel && (
            <button
              type="button"
              onClick={() => {
                onTriggerAction(step.actionId!);
                setActionDoneSeq(stepIndex);
              }}
              className="h-8 px-3 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-[#111317] text-xs font-bold hover:brightness-110 flex items-center justify-center gap-1.5 transition-all"
            >
              {actionDoneSeq === stepIndex ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{step.actionLabel}</span>
            </button>
          )}

          {/* Footer Navigation */}
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#232732]">
            <button
              type="button"
              onClick={onPrev}
              disabled={isFirst}
              className="h-7 px-2.5 rounded-md border border-[#2B303A] bg-[#1A1E26] text-xs font-medium text-[#C5CBD6] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>

            <div className="flex items-center gap-1">
              {tutorial.steps.map((_, idx) => (
                <span
                  key={idx}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === stepIndex
                      ? 'w-4 bg-gradient-to-r from-[#E86BB8] to-[#A76FF0]'
                      : idx < stepIndex
                      ? 'w-1.5 bg-[#A76FF0]/70'
                      : 'w-1.5 bg-[#2E3440]'
                  }`}
                />
              ))}
            </div>

            {isLast ? (
              <button
                type="button"
                onClick={onFinishTutorial}
                className="h-7 px-3 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-[#111317] text-xs font-bold hover:brightness-110 flex items-center gap-1 transition-all"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {tutorial.id === 'welcome-dompicstudio' ? 'Finish & Play' : 'Done'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onNext}
                className="h-7 px-3 rounded-md bg-[#232834] border border-[#394152] text-xs font-semibold text-[#ECEEF2] hover:border-[#A76FF0] hover:text-white flex items-center gap-1 transition-colors"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
