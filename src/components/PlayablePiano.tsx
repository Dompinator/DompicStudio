import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { COMPUTER_KEY_LABELS, COMPUTER_KEY_OFFSETS, isBlackKey, midiToNoteName } from '../utils/music';

interface PlayablePianoProps {
  baseOctave: number;
  octaveCount?: number;
  onChangeOctave?: (nextOctave: number) => void;
  onNoteOn: (pitch: number, velocity: number) => void;
  onNoteOff: (pitch: number) => void;
  compact?: boolean;
  size?: 'normal' | 'compact' | 'mini';
  accent?: 'orange' | 'red';
}

export const PlayablePiano: React.FC<PlayablePianoProps> = ({
  baseOctave,
  octaveCount = 2,
  onChangeOctave,
  onNoteOn,
  onNoteOff,
  compact = false,
  size,
  accent = 'orange',
}) => {
  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [sustain, setSustain] = useState(false);

  const effectiveSize = size ?? (compact ? 'compact' : 'normal');
  const isMini = effectiveSize === 'mini';
  const isRed = accent === 'red';

  const pointerNotesRef = useRef<Map<number, number>>(new Map());
  const keyboardHeldRef = useRef<Map<string, number>>(new Map());
  const sustainedNotesRef = useRef<Set<number>>(new Set());
  const sustainRef = useRef(sustain);
  sustainRef.current = sustain;

  const onNoteOnRef = useRef(onNoteOn);
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOnRef.current = onNoteOn;
  onNoteOffRef.current = onNoteOff;

  const startMidi = (baseOctave + 1) * 12;
  const endMidi = startMidi + octaveCount * 12;

  const keys = useMemo(() => {
    const whites: number[] = [];
    const blacks: { midi: number; whiteIndexBefore: number }[] = [];
    let whiteCount = 0;

    for (let m = startMidi; m <= endMidi; m++) {
      if (isBlackKey(m)) {
        blacks.push({ midi: m, whiteIndexBefore: whiteCount });
      } else {
        whites.push(m);
        whiteCount++;
      }
    }
    return { whites, blacks };
  }, [startMidi, endMidi]);

  const triggerOn = (pitch: number, velocity = 104) => {
    setActiveNotes((prev) => {
      if (prev.has(pitch)) return prev;
      const next = new Set(prev);
      next.add(pitch);
      return next;
    });
    onNoteOnRef.current(pitch, velocity);
  };

  const triggerOff = (pitch: number, force = false) => {
    if (!force && sustainRef.current) {
      sustainedNotesRef.current.add(pitch);
      return;
    }
    sustainedNotesRef.current.delete(pitch);
    setActiveNotes((prev) => {
      if (!prev.has(pitch)) return prev;
      const next = new Set(prev);
      next.delete(pitch);
      return next;
    });
    onNoteOffRef.current(pitch);
  };

  const releaseSustainedNotes = () => {
    const toRelease = Array.from(sustainedNotesRef.current);
    sustainedNotesRef.current.clear();
    toRelease.forEach((pitch) => {
      const heldByKeyboard = Array.from(keyboardHeldRef.current.values()).includes(pitch);
      const heldByPointer = Array.from(pointerNotesRef.current.values()).includes(pitch);
      if (!heldByKeyboard && !heldByPointer) {
        triggerOff(pitch, true);
      }
    });
  };

  const toggleSustain = () => {
    setSustain((prev) => {
      const next = !prev;
      sustainRef.current = next;
      if (!next) {
        releaseSustainedNotes();
      }
      return next;
    });
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const offset = COMPUTER_KEY_OFFSETS[e.code];
      if (offset === undefined) return;
      const pitch = startMidi + offset;
      if (pitch > 127) return;
      keyboardHeldRef.current.set(e.code, pitch);
      triggerOn(pitch, 106);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const pitch = keyboardHeldRef.current.get(e.code);
      if (pitch === undefined) return;
      keyboardHeldRef.current.delete(e.code);
      triggerOff(pitch);
    };

    const handleBlur = () => {
      keyboardHeldRef.current.forEach((pitch) => triggerOff(pitch, true));
      keyboardHeldRef.current.clear();
      pointerNotesRef.current.forEach((pitch) => triggerOff(pitch, true));
      pointerNotesRef.current.clear();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startMidi]);

  useEffect(() => {
    const handlePointerRelease = (e: PointerEvent) => {
      const pitch = pointerNotesRef.current.get(e.pointerId);
      if (pitch !== undefined) {
        pointerNotesRef.current.delete(e.pointerId);
        const stillHeld = Array.from(pointerNotesRef.current.values()).includes(pitch);
        if (!stillHeld) {
          triggerOff(pitch);
        }
      }
    };

    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);
    return () => {
      window.removeEventListener('pointerup', handlePointerRelease);
      window.removeEventListener('pointercancel', handlePointerRelease);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const computeVelocity = (e: React.PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0.2, Math.min(1, (e.clientY - rect.top) / rect.height));
    return Math.round(54 + ratio * 72);
  };

  const handleKeyPointerDown = (e: React.PointerEvent<HTMLButtonElement>, midi: number) => {
    e.preventDefault();
    e.stopPropagation();

    if (sustainRef.current && sustainedNotesRef.current.has(midi)) {
      triggerOff(midi, true);
      return;
    }

    const vel = computeVelocity(e);
    pointerNotesRef.current.set(e.pointerId, midi);
    triggerOn(midi, vel);
  };

  const handleKeyPointerEnter = (e: React.PointerEvent<HTMLButtonElement>, midi: number) => {
    if (e.buttons !== 1) return;
    const prevPitch = pointerNotesRef.current.get(e.pointerId);
    if (prevPitch !== undefined && prevPitch !== midi) {
      triggerOff(prevPitch);
      pointerNotesRef.current.set(e.pointerId, midi);
      triggerOn(midi, 100);
    }
  };

  const handleKeyPointerUp = (e: React.PointerEvent<HTMLButtonElement>, midi: number) => {
    e.stopPropagation();
    const heldPitch = pointerNotesRef.current.get(e.pointerId);
    if (heldPitch !== undefined) {
      pointerNotesRef.current.delete(e.pointerId);
      const stillHeld = Array.from(pointerNotesRef.current.values()).includes(heldPitch);
      if (!stillHeld) {
        triggerOff(heldPitch);
      }
    } else if (activeNotes.has(midi) && !sustainRef.current) {
      triggerOff(midi);
    }
  };

  const whiteWidthPct = 100 / keys.whites.length;
  const heightClass = isMini ? 'h-10' : effectiveSize === 'compact' ? 'h-24' : 'h-40';

  const activeWhiteClass = isRed
    ? 'bg-[#EF4444] text-white'
    : 'bg-[#E88D3F] text-[#111317]';
  const activeBlackClass = isRed
    ? 'bg-[#DC2626] text-white'
    : 'bg-[#D9772B] text-[#111317]';

  if (isMini) {
    // Ultra-compact inline footer bar: controls on left + slim keybed on right
    return (
      <div className="flex items-center gap-2 select-none w-full">
        <div className="flex items-center gap-1 shrink-0 text-[10px] text-[#94A3B8]">
          {onChangeOctave && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onChangeOctave(Math.max(1, baseOctave - 1))}
                className="w-5 h-5 rounded border border-[#243552] bg-[#0C1424] hover:text-white flex items-center justify-center"
                aria-label="Octave down"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
              <span className="font-mono text-[#E2E8F0] w-12 text-center tabular-nums text-[9px]">
                {midiToNoteName(startMidi)}–{midiToNoteName(endMidi)}
              </span>
              <button
                type="button"
                onClick={() => onChangeOctave(Math.min(5, baseOctave + 1))}
                className="w-5 h-5 rounded border border-[#243552] bg-[#0C1424] hover:text-white flex items-center justify-center"
                aria-label="Octave up"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={toggleSustain}
            className={`h-5 px-1.5 rounded border text-[9px] font-semibold transition-colors whitespace-nowrap ${
              sustain
                ? isRed
                  ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#FCA5A5]'
                  : 'bg-[#E88D3F]/20 border-[#E88D3F]/70 text-[#E88D3F]'
                : 'bg-[#0C1424] border-[#243552] text-[#94A3B8] hover:text-white'
            }`}
            title="Hold multiple notes with mouse clicks"
          >
            SUS
          </button>
        </div>

        <div className="relative flex-1 h-9 bg-[#090F1D] rounded p-0.5 border border-[#1E2D45] overflow-hidden touch-none">
          <div className="flex h-full w-full gap-[1px]">
            {keys.whites.map((midi) => {
              const isActive = activeNotes.has(midi);
              const isC = midi % 12 === 0;
              return (
                <button
                  key={midi}
                  type="button"
                  onPointerDown={(e) => handleKeyPointerDown(e, midi)}
                  onPointerEnter={(e) => handleKeyPointerEnter(e, midi)}
                  onPointerUp={(e) => handleKeyPointerUp(e, midi)}
                  className={`relative flex-1 h-full rounded-b-[3px] flex flex-col justify-end items-center pb-0.5 transition-colors focus-visible:outline-none ${
                    isActive
                      ? activeWhiteClass
                      : 'bg-[#E2E8F0] hover:bg-[#CBD5E1] text-[#475569]'
                  }`}
                  aria-label={midiToNoteName(midi)}
                >
                  {isC && (
                    <span className={`font-mono text-[8px] font-bold leading-none ${isActive ? 'text-white' : 'text-[#334155]'}`}>
                      {midiToNoteName(midi)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {keys.blacks.map(({ midi, whiteIndexBefore }) => {
            const isActive = activeNotes.has(midi);
            const blackWidthPct = whiteWidthPct * 0.6;
            const leftPct = whiteIndexBefore * whiteWidthPct - blackWidthPct / 2;
            return (
              <button
                key={midi}
                type="button"
                onPointerDown={(e) => handleKeyPointerDown(e, midi)}
                onPointerEnter={(e) => handleKeyPointerEnter(e, midi)}
                onPointerUp={(e) => handleKeyPointerUp(e, midi)}
                style={{ left: `${leftPct}%`, width: `${blackWidthPct}%` }}
                className={`absolute top-0.5 h-[56%] z-10 rounded-b-[3px] border border-[#070B14] transition-colors focus-visible:outline-none ${
                  isActive
                    ? activeBlackClass
                    : 'bg-[#121D33] hover:bg-[#1D2C4A]'
                }`}
                aria-label={midiToNoteName(midi)}
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 select-none w-full">
      <div className="flex items-center justify-between text-xs text-[#8E96A4] gap-2">
        <div className="flex items-center gap-2">
          {onChangeOctave && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onChangeOctave(Math.max(1, baseOctave - 1))}
                className="w-6 h-6 rounded border border-[#2B303A] bg-[#111317] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
                aria-label="Octave down"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[#ECEEF2] w-16 text-center tabular-nums">
                {midiToNoteName(startMidi)}–{midiToNoteName(endMidi)}
              </span>
              <button
                type="button"
                onClick={() => onChangeOctave(Math.min(5, baseOctave + 1))}
                className="w-6 h-6 rounded border border-[#2B303A] bg-[#111317] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
                aria-label="Octave up"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={toggleSustain}
            className={`h-6 px-2.5 rounded border text-[11px] font-medium transition-colors whitespace-nowrap ${
              sustain
                ? isRed
                  ? 'bg-[#EF4444]/20 border-[#EF4444] text-[#FCA5A5]'
                  : 'bg-[#E88D3F]/20 border-[#E88D3F]/70 text-[#E88D3F]'
                : 'bg-[#111317] border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2]'
            }`}
            title="Hold multiple notes with mouse clicks to play chords"
          >
            Sustain
          </button>
        </div>

        <span className="hidden sm:inline text-[11px] text-[#6B7382]">
          Z–M (1st oct) · Q–P, Å, ¨ (2nd oct) · Sustain for mouse chords
        </span>
      </div>

      {/* Piano Keybed */}
      <div
        className={`relative w-full ${heightClass} ${
          isRed ? 'bg-[#090F1D] border-[#1E2D45]' : 'bg-[#0D0F12] border-[#2B303A]'
        } rounded-md p-1 border overflow-hidden touch-none`}
      >
        <div className="flex h-full w-full gap-[2px]">
          {keys.whites.map((midi) => {
            const isActive = activeNotes.has(midi);
            const relOffset = midi - startMidi;
            const keyHint = COMPUTER_KEY_LABELS[relOffset];
            const isC = midi % 12 === 0;
            return (
              <button
                key={midi}
                type="button"
                onPointerDown={(e) => handleKeyPointerDown(e, midi)}
                onPointerEnter={(e) => handleKeyPointerEnter(e, midi)}
                onPointerUp={(e) => handleKeyPointerUp(e, midi)}
                className={`relative flex-1 h-full rounded-b-[4px] flex flex-col justify-end items-center pb-1.5 transition-colors focus-visible:outline-none ${
                  isActive
                    ? activeWhiteClass
                    : 'bg-[#ECEEF2] hover:bg-[#DFE3EB] text-[#4C5464]'
                }`}
                aria-label={midiToNoteName(midi)}
              >
                {keyHint && (
                  <span className={`font-mono text-[10px] leading-none mb-0.5 ${isActive ? 'text-white' : 'text-[#8E96A4]'}`}>
                    {keyHint}
                  </span>
                )}
                {isC && (
                  <span className={`font-mono text-[10px] font-semibold leading-none ${isActive ? 'text-white' : 'text-[#39414E]'}`}>
                    {midiToNoteName(midi)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {keys.blacks.map(({ midi, whiteIndexBefore }) => {
          const isActive = activeNotes.has(midi);
          const relOffset = midi - startMidi;
          const keyHint = COMPUTER_KEY_LABELS[relOffset];
          const blackWidthPct = whiteWidthPct * 0.62;
          const leftPct = whiteIndexBefore * whiteWidthPct - blackWidthPct / 2;

          return (
            <button
              key={midi}
              type="button"
              onPointerDown={(e) => handleKeyPointerDown(e, midi)}
              onPointerEnter={(e) => handleKeyPointerEnter(e, midi)}
              onPointerUp={(e) => handleKeyPointerUp(e, midi)}
              style={{ left: `${leftPct}%`, width: `${blackWidthPct}%` }}
              className={`absolute top-1 h-[58%] z-10 rounded-b-[4px] border border-[#0B0D10] flex flex-col justify-end items-center pb-1.5 transition-colors focus-visible:outline-none ${
                isActive
                  ? activeBlackClass
                  : isRed
                  ? 'bg-[#121D33] hover:bg-[#1E2E4E] text-[#94A3B8]'
                  : 'bg-[#1A1D24] hover:bg-[#252A34] text-[#8E96A4]'
              }`}
              aria-label={midiToNoteName(midi)}
            >
              {keyHint && (
                <span className="font-mono text-[9px] leading-none">{keyHint}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
