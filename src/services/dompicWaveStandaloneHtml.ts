import { DompicWaveParams, DompicWaveTheme } from '../types/dompicWave';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildDompicWaveStandaloneHtml(
  params: DompicWaveParams,
  theme: DompicWaveTheme
): string {
  const safeName = escapeHtml(params.presetName || 'DompicWAVE Synth');
  const safeJson = JSON.stringify({ params, theme }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeName} — DompicWAVE Standalone</title>
  <style>
    :root {
      --bg: ${theme.bgPrimary};
      --deep: ${theme.bgDeep};
      --surface: ${theme.bgSurface};
      --border: ${theme.borderColor};
      --accent: ${theme.buttonAccent};
      --env: ${theme.envLfoColor};
      --filter: ${theme.filterColor};
      --mod: ${theme.modColor};
    }
    * { box-sizing: border-box; user-select: none; }
    body {
      margin: 0;
      min-height: 100vh;
      background: radial-gradient(circle at 20% 0%, #172542 0%, var(--bg) 55%, var(--deep) 100%);
      color: #f1f5f9;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .shell {
      width: min(980px, 100%);
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(0,0,0,0.65);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 18px;
      background: var(--deep);
      border-bottom: 1px solid var(--border);
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 15px; }
    .badge { font-size: 11px; padding: 3px 8px; border-radius: 6px; background: var(--surface); border: 1px solid var(--border); color: #94a3b8; }
    .controls { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .btn {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 7px;
      padding: 7px 12px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn.secondary { background: var(--surface); border: 1px solid var(--border); color: #e2e8f0; }
    .body { padding: 16px; display: grid; gap: 14px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
    }
    .card h4 { margin: 0 0 8px 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #94a3b8; }
    .macro-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 11px; }
    .macro-row input { flex: 1; accent-color: var(--accent); }
    canvas.scope { width: 100%; height: 96px; background: var(--deep); border: 1px solid var(--border); border-radius: 10px; display: block; }
    .piano {
      position: relative;
      height: 118px;
      background: var(--deep);
      border-top: 1px solid var(--border);
      display: flex;
      padding: 8px 12px 12px;
      gap: 2px;
    }
    .key-white {
      flex: 1;
      background: linear-gradient(180deg, #f8fafc 0%, #cbd5e1 100%);
      border-radius: 0 0 6px 6px;
      border: 1px solid #475569;
      position: relative;
      cursor: pointer;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding-bottom: 6px;
      font-size: 10px;
      font-weight: 700;
      color: #475569;
    }
    .key-white.active { background: var(--accent); color: #fff; }
    .key-black {
      position: absolute;
      top: 8px;
      width: 22px;
      height: 66px;
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 0 0 5px 5px;
      z-index: 2;
      cursor: pointer;
      transform: translateX(-50%);
    }
    .key-black.active { background: var(--accent); border-color: #fff; }
    .status { font-size: 11px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <div class="brand">
        <span style="color: var(--accent)">DompicWAVE</span>
        <span class="badge">Standalone Synth</span>
        <span class="badge" id="presetLabel">${safeName}</span>
      </div>
      <div class="controls">
        <span class="status" id="midiStatus">Keys: Z-M / Q-U · MIDI Ready</span>
        <label style="font-size:11px;color:#94a3b8;display:flex;align-items:center;gap:6px;">
          VOL <input id="masterVol" type="range" min="0.05" max="1" step="0.01" style="width:90px;accent-color:var(--accent);" />
        </label>
        <button class="btn secondary" id="octaveDown">Oct -</button>
        <button class="btn secondary" id="octaveUp">Oct +</button>
        <button class="btn" id="downloadPatchBtn">Save .dompicwave</button>
      </div>
    </header>

    <div class="body">
      <canvas class="scope" id="scope" width="940" height="96"></canvas>

      <div class="grid">
        <div class="card">
          <h4>Macros</h4>
          <div id="macrosWrap"></div>
        </div>
        <div class="card">
          <h4 style="color: var(--filter)">Filters &amp; Shape</h4>
          <div class="macro-row"><span>Filter 1 Hz</span><input id="f1Cut" type="range" min="40" max="18000" /></div>
          <div class="macro-row"><span>Filter 1 Res</span><input id="f1Res" type="range" min="0" max="0.95" step="0.01" /></div>
          <div class="macro-row"><span>OSC 1 WT</span><input id="o1Wt" type="range" min="0" max="1" step="0.01" /></div>
          <div class="macro-row"><span>OSC 1 Warp</span><input id="o1Warp" type="range" min="0" max="1" step="0.01" /></div>
        </div>
        <div class="card">
          <h4 style="color: var(--env)">Envelope 1 &amp; FX</h4>
          <div class="macro-row"><span>Attack</span><input id="eAttack" type="range" min="0.002" max="2" step="0.005" /></div>
          <div class="macro-row"><span>Decay</span><input id="eDecay" type="range" min="0.02" max="3" step="0.01" /></div>
          <div class="macro-row"><span>Sustain</span><input id="eSustain" type="range" min="0" max="1" step="0.01" /></div>
          <div class="macro-row"><span>Release</span><input id="eRelease" type="range" min="0.02" max="3" step="0.01" /></div>
        </div>
      </div>
    </div>

    <div class="piano" id="piano"></div>
  </div>

  <script>
    const BOOT = ${safeJson};
    const P = BOOT.params;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx = null;
    let masterGain = null;
    let analyser = null;
    let fxOut = null;
    let octave = 3;
    const activeNotes = new Map();

    function evalBasicShapes(wtPos, ph) {
      const p = ph - Math.floor(ph);
      const w = Math.max(0, Math.min(1, wtPos));
      const sine = Math.sin(p * Math.PI * 2);
      const tri = p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
      const saw = p < 0.5 ? p * 2 : p * 2 - 2;
      const sq = p < 0.5 ? 1 : -1;
      const pulse = p < 0.22 ? 1 : -1;
      if (w < 0.25) return sine + (tri - sine) * (w / 0.25);
      if (w < 0.50) return tri + (saw - tri) * ((w - 0.25) / 0.25);
      if (w < 0.75) return saw + (sq - saw) * ((w - 0.50) / 0.25);
      return sq + (pulse - sq) * ((w - 0.75) / 0.25);
    }

    function applyWarp(mode, amount, ph) {
      const p = ph - Math.floor(ph);
      const a = Math.max(0, Math.min(1, amount));
      if (!a || mode === 'none') return p;
      if (mode === 'sync') { const s = p * (1 + a * 4.5); return s - Math.floor(s); }
      if (mode === 'bend') return Math.pow(p, 0.35 + a * 2.4);
      if (mode === 'pwm') { const split = Math.max(0.06, Math.min(0.94, 0.5 + (a - 0.5) * 0.85)); return p < split ? (p / split) * 0.5 : 0.5 + ((p - split) / (1 - split)) * 0.5; }
      return p;
    }

    function buildWave(osc) {
      const N = 256;
      const real = new Float32Array(N);
      const imag = new Float32Array(N);
      const samples = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const ph = applyWarp(osc.warpMode, osc.warpAmount, i / N);
        if (osc.customWave && osc.customWave.length > 8) {
          const idx = Math.floor(ph * osc.customWave.length) % osc.customWave.length;
          samples[i] = osc.customWave[idx] || 0;
        } else {
          samples[i] = evalBasicShapes(osc.wtPos, ph);
        }
      }
      for (let k = 1; k < 48; k++) {
        let re = 0, im = 0;
        for (let n = 0; n < N; n++) {
          const a = (2 * Math.PI * k * n) / N;
          re += samples[n] * Math.cos(a);
          im -= samples[n] * Math.sin(a);
        }
        real[k] = (2 / N) * re;
        imag[k] = (2 / N) * im;
      }
      return ctx.createPeriodicWave(real, imag);
    }

    function ensureAudio() {
      if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = P.masterGain ?? 0.78;
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;

      let tail = masterGain;
      // FX Chain (Distortion -> Chorus -> Delay -> Reverb -> Master -> Analyser -> Destination)
      const dist = P.fx?.distortion;
      let inputNode = masterGain;
      if (dist?.enabled) {
        const shaper = ctx.createWaveShaper();
        const amt = 1 + dist.drive * 40;
        const curve = new Float32Array(512);
        for (let i = 0; i < 512; i++) {
          const x = (i * 2) / 512 - 1;
          curve[i] = Math.tanh(x * amt);
        }
        shaper.curve = curve;
        shaper.connect(masterGain);
        inputNode = shaper;
      }
      const delayFx = P.fx?.delay;
      if (delayFx?.enabled) {
        const dNode = ctx.createDelay(2.0);
        dNode.delayTime.value = 0.35;
        const fb = ctx.createGain();
        fb.gain.value = Math.min(0.82, delayFx.feedback || 0.3);
        const wet = ctx.createGain();
        wet.gain.value = delayFx.mix || 0.25;
        inputNode.connect(dNode);
        dNode.connect(fb);
        fb.connect(dNode);
        dNode.connect(wet);
        wet.connect(masterGain);
      }
      const rev = P.fx?.reverb;
      if (rev?.enabled) {
        const conv = ctx.createConvolver();
        const len = Math.floor(ctx.sampleRate * Math.min(3, rev.decaySec || 1.8));
        const ir = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = ir.getChannelData(ch);
          for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
        }
        conv.buffer = ir;
        const rWet = ctx.createGain();
        rWet.gain.value = rev.mix || 0.25;
        inputNode.connect(conv);
        conv.connect(rWet);
        rWet.connect(masterGain);
      }
      fxOut = inputNode;
      tail.connect(analyser);
      analyser.connect(ctx.destination);
    }

    function noteOn(midi, vel = 0.85) {
      ensureAudio();
      if (activeNotes.has(midi)) noteOff(midi);
      const now = ctx.currentTime;
      const env = P.env1 || { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.3 };
      const vGain = ctx.createGain();
      const peak = Math.max(0.08, vel) * 0.35;
      vGain.gain.setValueAtTime(0.0001, now);
      vGain.gain.linearRampToValueAtTime(peak, now + Math.max(0.002, env.attack));
      vGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak * env.sustain), now + Math.max(0.002, env.attack) + Math.max(0.01, env.decay));

      const f1 = P.filters?.[0];
      const filt = ctx.createBiquadFilter();
      filt.type = f1?.type === 'highpass' ? 'highpass' : f1?.type === 'bandpass' ? 'bandpass' : 'lowpass';
      const cutShift = (P.macros?.[0]?.value || 0) * 6000;
      filt.frequency.value = f1?.enabled ? Math.min(19500, Math.max(40, f1.cutoffHz + cutShift)) : 19000;
      filt.Q.value = f1?.enabled ? 0.7 + (f1.resonance || 0) * 14 : 0.7;

      filt.connect(vGain);
      vGain.connect(fxOut);

      const oscs = [];
      const baseHz = 440 * Math.pow(2, (midi - 69) / 12);
      for (const o of P.oscillators || []) {
        if (!o.enabled || o.level <= 0.005) continue;
        const wave = buildWave(o);
        const uv = Math.max(1, Math.min(16, o.unisonVoices || 1));
        for (let u = 0; u < uv; u++) {
          const osc = ctx.createOscillator();
          osc.setPeriodicWave(wave);
          const spread = uv === 1 ? 0 : (u / (uv - 1)) * 2 - 1;
          osc.frequency.value = baseHz * Math.pow(2, (o.pitchSemis || 0) / 12 + (spread * (o.unisonDetune || 0) * 0.45) / 12);
          const og = ctx.createGain();
          og.gain.value = (o.level / Math.sqrt(uv)) * 0.8;
          osc.connect(og);
          og.connect(filt);
          osc.start(now);
          oscs.push(osc);
        }
      }
      activeNotes.set(midi, { oscs, vGain, filt });
      highlightKey(midi, true);
    }

    function noteOff(midi) {
      const voice = activeNotes.get(midi);
      if (!voice || !ctx) return;
      activeNotes.delete(midi);
      const now = ctx.currentTime;
      const rel = Math.max(0.02, P.env1?.release ?? 0.25);
      voice.vGain.gain.cancelScheduledValues(now);
      voice.vGain.gain.setValueAtTime(Math.max(0.0001, voice.vGain.gain.value), now);
      voice.vGain.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      for (const o of voice.oscs) { try { o.stop(now + rel + 0.04); } catch {} }
      highlightKey(midi, false);
    }

    function highlightKey(midi, on) {
      const el = document.querySelector('[data-midi="' + midi + '"]');
      if (el) el.classList.toggle('active', on);
    }

    function renderPiano() {
      const wrap = document.getElementById('piano');
      wrap.innerHTML = '';
      const base = (octave + 1) * 12;
      const whiteOffsets = [0, 2, 4, 5, 7, 9, 11];
      const names = ['C','D','E','F','G','A','B'];
      const totalWhites = 21;
      let wIdx = 0;
      for (let oct = 0; oct < 3; oct++) {
        for (let i = 0; i < 7; i++) {
          const midi = base + oct * 12 + whiteOffsets[i];
          const k = document.createElement('div');
          k.className = 'key-white';
          k.dataset.midi = String(midi);
          k.textContent = names[i] + (octave + oct);
          k.onpointerdown = () => noteOn(midi, 0.85);
          k.onpointerup = () => noteOff(midi);
          k.onpointerleave = () => { if (activeNotes.has(midi)) noteOff(midi); };
          wrap.appendChild(k);
          if ([0,1,3,4,5].includes(i)) {
            const bk = document.createElement('div');
            bk.className = 'key-black';
            bk.dataset.midi = String(midi + 1);
            bk.style.left = 'calc(' + (((wIdx + 1) / totalWhites) * 100) + '% )';
            bk.onpointerdown = (e) => { e.stopPropagation(); noteOn(midi + 1, 0.9); };
            bk.onpointerup = (e) => { e.stopPropagation(); noteOff(midi + 1); };
            bk.onpointerleave = () => { if (activeNotes.has(midi + 1)) noteOff(midi + 1); };
            wrap.appendChild(bk);
          }
          wIdx++;
        }
      }
    }

    // Bind controls
    const volEl = document.getElementById('masterVol');
    volEl.value = P.masterGain ?? 0.78;
    volEl.oninput = () => { P.masterGain = Number(volEl.value); if (masterGain) masterGain.gain.value = P.masterGain; };

    const macrosWrap = document.getElementById('macrosWrap');
    (P.macros || []).forEach((m, idx) => {
      const row = document.createElement('div');
      row.className = 'macro-row';
      row.innerHTML = '<span style="width:74px;overflow:hidden;text-overflow:ellipsis;">' + m.name + '</span>';
      const inp = document.createElement('input');
      inp.type = 'range'; inp.min = '0'; inp.max = '1'; inp.step = '0.01'; inp.value = String(m.value);
      inp.oninput = () => { P.macros[idx].value = Number(inp.value); };
      row.appendChild(inp);
      macrosWrap.appendChild(row);
    });

    const bind = (id, get, set) => {
      const el = document.getElementById(id);
      el.value = String(get());
      el.oninput = () => set(Number(el.value));
    };
    bind('f1Cut', () => P.filters[0].cutoffHz, v => { P.filters[0].cutoffHz = v; P.filters[0].enabled = true; });
    bind('f1Res', () => P.filters[0].resonance, v => { P.filters[0].resonance = v; });
    bind('o1Wt', () => P.oscillators[0].wtPos, v => { P.oscillators[0].wtPos = v; });
    bind('o1Warp', () => P.oscillators[0].warpAmount, v => { P.oscillators[0].warpAmount = v; if (P.oscillators[0].warpMode === 'none') P.oscillators[0].warpMode = 'fm'; });
    bind('eAttack', () => P.env1.attack, v => { P.env1.attack = v; });
    bind('eDecay', () => P.env1.decay, v => { P.env1.decay = v; });
    bind('eSustain', () => P.env1.sustain, v => { P.env1.sustain = v; });
    bind('eRelease', () => P.env1.release, v => { P.env1.release = v; });

    document.getElementById('octaveDown').onclick = () => { octave = Math.max(1, octave - 1); renderPiano(); };
    document.getElementById('octaveUp').onclick = () => { octave = Math.min(6, octave + 1); renderPiano(); };
    document.getElementById('downloadPatchBtn').onclick = () => {
      const blob = new Blob([JSON.stringify(P, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (P.presetName || 'DompicWAVE') + '.dompicwave';
      a.click();
    };

    const KEYMAP = { z:0,s:1,x:2,d:3,c:4,v:5,g:6,b:7,h:8,n:9,j:10,m:11,q:12,'2':13,w:14,'3':15,e:16,r:17,'5':18,t:19,'6':20,y:21,'7':22,u:23 };
    const heldKeys = new Set();
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const off = KEYMAP[e.key.toLowerCase()];
      if (off !== undefined) {
        const midi = (octave + 1) * 12 + off;
        heldKeys.add(e.key.toLowerCase());
        noteOn(midi, 0.85);
      }
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (heldKeys.has(k)) {
        heldKeys.delete(k);
        noteOff((octave + 1) * 12 + KEYMAP[k]);
      }
    });

    if (navigator.requestMIDIAccess) {
      navigator.requestMIDIAccess().then((midi) => {
        let count = 0;
        for (const input of midi.inputs.values()) {
          count++;
          input.onmidimessage = (msg) => {
            const [st, d1, d2] = msg.data;
            const cmd = st & 0xf0;
            if (cmd === 0x90 && d2 > 0) noteOn(d1, d2 / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) noteOff(d1);
          };
        }
        if (count > 0) document.getElementById('midiStatus').textContent = count + ' MIDI device(s) connected';
      }).catch(() => {});
    }

    const scope = document.getElementById('scope');
    const sctx = scope.getContext('2d');
    const buf = new Float32Array(2048);
    function drawScope() {
      sctx.clearRect(0, 0, scope.width, scope.height);
      sctx.strokeStyle = BOOT.theme.borderColor;
      sctx.beginPath(); sctx.moveTo(0, scope.height / 2); sctx.lineTo(scope.width, scope.height / 2); sctx.stroke();
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        sctx.strokeStyle = BOOT.theme.accent || BOOT.theme.buttonAccent;
        sctx.lineWidth = 2;
        sctx.beginPath();
        for (let i = 0; i < 420; i++) {
          const x = (i / 419) * scope.width;
          const y = scope.height / 2 - Math.max(-1, Math.min(1, buf[i] * 2.2)) * (scope.height * 0.42);
          if (i === 0) sctx.moveTo(x, y); else sctx.lineTo(x, y);
        }
        sctx.stroke();
      }
      requestAnimationFrame(drawScope);
    }
    renderPiano();
    drawScope();
  </script>
</body>
</html>`;
}
