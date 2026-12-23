#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <cmath>

DompicWaveProcessor::DompicWaveProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      apvts (*this, nullptr, "DompicWAVEState", createParameterLayout())
{
    getPresetsDir().createDirectory();
    getWavetablesDir().createDirectory();
    getDompicWaveLibraryDir().getChildFile ("Standalone").createDirectory();
}

juce::File DompicWaveProcessor::getDompicWaveLibraryDir()
{
    auto appData = juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory);
    for (const auto& id : { juce::String ("com.dompicstudio.daw"), juce::String ("DompicSTUDIO") })
    {
        auto cfg = appData.getChildFile (id).getChildFile ("dompic_studio_root.txt");
        if (cfg.existsAsFile())
        {
            auto savedPath = cfg.loadFileAsString().trim();
            if (savedPath.isNotEmpty())
            {
                juce::File savedRoot (savedPath);
                if (savedRoot.isDirectory())
                    return savedRoot.getChildFile ("DompicWave");
            }
        }
    }

    auto docsRoot = juce::File::getSpecialLocation (juce::File::userDocumentsDirectory).getChildFile ("DompicStudio");
    return docsRoot.getChildFile ("DompicWave");
}

juce::File DompicWaveProcessor::getPresetsDir()
{
    return getDompicWaveLibraryDir().getChildFile ("Presets");
}

juce::File DompicWaveProcessor::getWavetablesDir()
{
    return getDompicWaveLibraryDir().getChildFile ("Wavetables");
}

juce::AudioProcessorValueTreeState::ParameterLayout DompicWaveProcessor::createParameterLayout()
{
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;

    auto addBool = [&p] (const juce::String& id, const juce::String& name, bool def) {
        p.push_back (std::make_unique<juce::AudioParameterBool> (juce::ParameterID { id, 1 }, name, def));
    };
    auto addFloat = [&p] (const juce::String& id, const juce::String& name, float minV, float maxV, float def, float skew = 1.0f) {
        juce::NormalisableRange<float> range (minV, maxV, 0.0f, skew);
        p.push_back (std::make_unique<juce::AudioParameterFloat> (juce::ParameterID { id, 1 }, name, range, def));
    };
    auto addInt = [&p] (const juce::String& id, const juce::String& name, int minV, int maxV, int def) {
        p.push_back (std::make_unique<juce::AudioParameterInt> (juce::ParameterID { id, 1 }, name, minV, maxV, def));
    };

    // Macros
    addFloat ("macro1", "Macro 1", 0.0f, 1.0f, 0.0f);
    addFloat ("macro2", "Macro 2", 0.0f, 1.0f, 0.0f);
    addFloat ("macro3", "Macro 3", 0.0f, 1.0f, 0.0f);
    addFloat ("macro4", "Macro 4", 0.0f, 1.0f, 0.0f);
    addFloat ("master_gain", "Master Gain", 0.05f, 1.0f, 0.78f);

    // Oscillators 1..3 (Init: only OSC 1 on, 1 voice)
    for (int i = 1; i <= 3; ++i)
    {
        juce::String pre = "osc" + juce::String (i) + "_";
        addBool (pre + "on", "Osc " + juce::String (i) + " On", i == 1);
        addInt (pre + "pitch", "Osc " + juce::String (i) + " Pitch", -24, 24, i == 3 ? -12 : 0);
        addFloat (pre + "level", "Osc " + juce::String (i) + " Level", 0.0f, 1.0f, i == 1 ? 0.78f : (i == 2 ? 0.65f : 0.50f));
        addFloat (pre + "pan", "Osc " + juce::String (i) + " Pan", -1.0f, 1.0f, 0.0f);
        addFloat (pre + "wt", "Osc " + juce::String (i) + " Basic Shapes", 0.0f, 1.0f, i == 3 ? 0.75f : 0.50f);
        addInt (pre + "unison", "Osc " + juce::String (i) + " Unison Voices", 1, 8, 1);
        addFloat (pre + "detune", "Osc " + juce::String (i) + " Detune", 0.0f, 1.0f, 0.0f);
        addInt (pre + "dest", "Osc " + juce::String (i) + " Dest", 0, 3, i == 3 ? 3 : 0);
    }

    // Filters 1 & 2 (Init: off until enabled)
    for (int i = 1; i <= 2; ++i)
    {
        juce::String pre = "filt" + juce::String (i) + "_";
        addBool (pre + "on", "Filter " + juce::String (i) + " On", false);
        addInt (pre + "type", "Filter " + juce::String (i) + " Type", 0, 2, 0);
        addFloat (pre + "cutoff", "Filter " + juce::String (i) + " Cutoff", 20.0f, 20000.0f, i == 1 ? 12000.0f : 1800.0f, 0.25f);
        addFloat (pre + "res", "Filter " + juce::String (i) + " Res", 0.0f, 1.0f, 0.12f);
        addFloat (pre + "drive", "Filter " + juce::String (i) + " Drive", 0.0f, 1.0f, 0.0f);
        addFloat (pre + "mix", "Filter " + juce::String (i) + " Mix", 0.0f, 1.0f, 1.0f);
    }

    // ENV 1
    addFloat ("env_attack", "Attack", 0.002f, 3.0f, 0.005f, 0.35f);
    addFloat ("env_decay", "Decay", 0.01f, 4.0f, 0.35f, 0.35f);
    addFloat ("env_sustain", "Sustain", 0.0f, 1.0f, 0.85f);
    addFloat ("env_release", "Release", 0.01f, 4.0f, 0.25f, 0.35f);

    // LFO 1..4
    for (int i = 1; i <= 4; ++i)
    {
        juce::String pre = "lfo" + juce::String (i) + "_";
        addInt (pre + "shape", "LFO " + juce::String (i) + " Shape", 0, 4, (i - 1) % 5);
        addFloat (pre + "rate", "LFO " + juce::String (i) + " Rate", 0.1f, 20.0f, i == 1 ? 1.0f : 2.0f, 0.4f);
        addFloat (pre + "mod_cut", "LFO " + juce::String (i) + " Cutoff Mod", -1.0f, 1.0f, 0.0f);
        addFloat (pre + "mod_wt", "LFO " + juce::String (i) + " WT Mod", -1.0f, 1.0f, 0.0f);
    }

    // Effects: off by default on Init
    addBool ("fx_eq_on", "EQ On", false);
    addFloat ("fx_eq_low", "EQ Low dB", -18.0f, 18.0f, 0.0f);
    addFloat ("fx_eq_mid", "EQ Mid dB", -18.0f, 18.0f, 0.0f);
    addFloat ("fx_eq_high", "EQ High dB", -18.0f, 18.0f, 0.0f);

    addBool ("fx_comp_on", "Comp On", false);
    addFloat ("fx_comp_thresh", "Comp Threshold", -48.0f, 0.0f, -16.0f);
    addFloat ("fx_comp_ratio", "Comp Ratio", 1.0f, 20.0f, 3.2f);
    addFloat ("fx_comp_gain", "Comp Makeup", -12.0f, 24.0f, 2.5f);

    addBool ("fx_delay_on", "Delay On", false);
    addFloat ("fx_delay_time", "Delay Time", 0.04f, 1.2f, 0.25f);
    addFloat ("fx_delay_fb", "Delay Feedback", 0.0f, 0.85f, 0.32f);
    addFloat ("fx_delay_mix", "Delay Mix", 0.0f, 1.0f, 0.22f);

    addBool ("fx_rev_on", "Reverb On", false);
    addFloat ("fx_rev_size", "Reverb Size", 0.1f, 1.0f, 0.58f);
    addFloat ("fx_rev_damp", "Reverb Damp", 0.0f, 1.0f, 0.45f);
    addFloat ("fx_rev_mix", "Reverb Mix", 0.0f, 1.0f, 0.24f);

    return { p.begin(), p.end() };
}

float DompicWaveProcessor::evaluateBasicShapes (float wtPos, float phase01) noexcept
{
    const float p = phase01 - std::floor (phase01);
    const float w = juce::jlimit (0.0f, 1.0f, wtPos);
    const float sine = std::sin (p * juce::MathConstants<float>::twoPi);
    const float tri = p < 0.25f ? p * 4.0f : (p < 0.75f ? 2.0f - p * 4.0f : p * 4.0f - 4.0f);
    const float saw = p < 0.5f ? p * 2.0f : p * 2.0f - 2.0f;
    const float sq = p < 0.5f ? 1.0f : -1.0f;
    const float pulse = p < 0.22f ? 1.0f : -1.0f;

    if (w < 0.25f) return juce::jmap (w / 0.25f, sine, tri);
    if (w < 0.50f) return juce::jmap ((w - 0.25f) / 0.25f, tri, saw);
    if (w < 0.75f) return juce::jmap ((w - 0.50f) / 0.25f, saw, sq);
    return juce::jmap ((w - 0.75f) / 0.25f, sq, pulse);
}

float DompicWaveProcessor::evaluateLfoShape (int shape, float phase01) noexcept
{
    const float p = phase01 - std::floor (phase01);
    switch (shape)
    {
        case 1: return 0.5f + 0.5f * std::sin (p * juce::MathConstants<float>::twoPi); // Sine
        case 2: return 1.0f - p; // Saw Down
        case 3: return p; // Saw Up
        case 4: return p < 0.5f ? 1.0f : 0.0f; // Square
        case 0:
        default: return p < 0.5f ? p * 2.0f : 2.0f - p * 2.0f; // Triangle
    }
}

void DompicWaveProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    currentSampleRate = juce::jmax (22050.0, sampleRate);
    juce::dsp::ProcessSpec spec { currentSampleRate, (juce::uint32) juce::jmax (1, samplesPerBlock), 2 };
    juce::dsp::ProcessSpec monoSpec { currentSampleRate, (juce::uint32) juce::jmax (1, samplesPerBlock), 1 };

    for (auto& v : voices)
    {
        v.active = false;
        v.adsr.setSampleRate (currentSampleRate);
        v.filter1L.prepare (monoSpec);
        v.filter1R.prepare (monoSpec);
        v.filter2L.prepare (monoSpec);
        v.filter2R.prepare (monoSpec);
    }

    eqLowShelf.prepare (spec);
    eqMidPeak.prepare (spec);
    eqHighShelf.prepare (spec);
    compressor.prepare (spec);
    delayL.prepare (monoSpec);
    delayR.prepare (monoSpec);
    delayDampL.prepare (monoSpec);
    delayDampR.prepare (monoSpec);
    delayDampL.setType (juce::dsp::FirstOrderTPTFilterType::lowpass);
    delayDampR.setType (juce::dsp::FirstOrderTPTFilterType::lowpass);
    delayDampL.setCutoffFrequency (3800.0f);
    delayDampR.setCutoffFrequency (3800.0f);
    reverb.prepare (spec);

    dryDelayBuffer.setSize (2, samplesPerBlock);
    dryRevBuffer.setSize (2, samplesPerBlock);
}

void DompicWaveProcessor::releaseResources()
{
    for (auto& v : voices)
        v.active = false;
}

bool DompicWaveProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    return layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
}

void DompicWaveProcessor::triggerNoteOn (int midiNote, float vel)
{
    Voice* target = nullptr;
    for (auto& v : voices)
    {
        if (! v.active)
        {
            target = &v;
            break;
        }
    }
    if (target == nullptr)
        target = &voices[0];

    target->active = true;
    target->midiNote = midiNote;
    target->velocity = vel;
    target->baseFreq = juce::MidiMessage::getMidiNoteInHertz (midiNote);
    for (auto& oscPh : target->phases)
        oscPh.fill (0.0f);
    target->lfoPhases.fill (0.0f);
    target->filter1L.reset();
    target->filter1R.reset();
    target->filter2L.reset();
    target->filter2R.reset();
    target->adsr.reset();
    target->adsr.noteOn();
}

void DompicWaveProcessor::triggerNoteOff (int midiNote)
{
    for (auto& v : voices)
    {
        if (v.active && v.midiNote == midiNote)
            v.adsr.noteOff();
    }
}

void DompicWaveProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    juce::ScopedNoDenormals noDenormals;
    buffer.clear();
    keyboardState.processNextMidiBuffer (midiMessages, 0, buffer.getNumSamples(), true);

    const float macro1 = apvts.getRawParameterValue ("macro1")->load();
    const float macro2 = apvts.getRawParameterValue ("macro2")->load();
    const float masterGain = apvts.getRawParameterValue ("master_gain")->load();

    std::array<OscSpec, 3> oscs;
    for (int i = 0; i < 3; ++i)
    {
        juce::String pre = "osc" + juce::String (i + 1) + "_";
        oscs[(size_t) i].enabled = apvts.getRawParameterValue (pre + "on")->load() > 0.5f;
        oscs[(size_t) i].pitchSemis = (int) std::round (apvts.getRawParameterValue (pre + "pitch")->load());
        oscs[(size_t) i].level = apvts.getRawParameterValue (pre + "level")->load();
        oscs[(size_t) i].pan = apvts.getRawParameterValue (pre + "pan")->load();
        oscs[(size_t) i].wtPos = apvts.getRawParameterValue (pre + "wt")->load() + (i == 0 ? (macro2 - 0.5f) * 0.35f : 0.0f);
        oscs[(size_t) i].unisonVoices = juce::jlimit (1, 8, (int) std::round (apvts.getRawParameterValue (pre + "unison")->load()));
        oscs[(size_t) i].unisonDetune = apvts.getRawParameterValue (pre + "detune")->load();
        oscs[(size_t) i].dest = (int) std::round (apvts.getRawParameterValue (pre + "dest")->load());
    }

    std::array<FilterSpec, 2> filts;
    for (int i = 0; i < 2; ++i)
    {
        juce::String pre = "filt" + juce::String (i + 1) + "_";
        filts[(size_t) i].enabled = apvts.getRawParameterValue (pre + "on")->load() > 0.5f;
        filts[(size_t) i].type = (int) std::round (apvts.getRawParameterValue (pre + "type")->load());
        filts[(size_t) i].cutoff = apvts.getRawParameterValue (pre + "cutoff")->load();
        filts[(size_t) i].resonance = apvts.getRawParameterValue (pre + "res")->load();
        filts[(size_t) i].drive = apvts.getRawParameterValue (pre + "drive")->load();
        filts[(size_t) i].mix = apvts.getRawParameterValue (pre + "mix")->load();
    }

    juce::ADSR::Parameters adsrParams;
    adsrParams.attack = apvts.getRawParameterValue ("env_attack")->load();
    adsrParams.decay = apvts.getRawParameterValue ("env_decay")->load();
    adsrParams.sustain = apvts.getRawParameterValue ("env_sustain")->load();
    adsrParams.release = apvts.getRawParameterValue ("env_release")->load();

    std::array<LfoSpec, 4> lfos;
    for (int i = 0; i < 4; ++i)
    {
        juce::String pre = "lfo" + juce::String (i + 1) + "_";
        lfos[(size_t) i].shape = (int) std::round (apvts.getRawParameterValue (pre + "shape")->load());
        lfos[(size_t) i].rateHz = apvts.getRawParameterValue (pre + "rate")->load();
        lfos[(size_t) i].modCutoff = apvts.getRawParameterValue (pre + "mod_cut")->load();
        lfos[(size_t) i].modWt = apvts.getRawParameterValue (pre + "mod_wt")->load();
    }

    auto setFilterMode = [] (juce::dsp::StateVariableTPTFilter<float>& f, int typeIdx) {
        if (typeIdx == 1) f.setType (juce::dsp::StateVariableTPTFilterType::bandpass);
        else if (typeIdx == 2) f.setType (juce::dsp::StateVariableTPTFilterType::highpass);
        else f.setType (juce::dsp::StateVariableTPTFilterType::lowpass);
    };

    const int numSamples = buffer.getNumSamples();
    auto midiIt = midiMessages.cbegin();

    auto* outL = buffer.getWritePointer (0);
    auto* outR = buffer.getNumChannels() > 1 ? buffer.getWritePointer (1) : outL;

    for (int s = 0; s < numSamples; ++s)
    {
        while (midiIt != midiMessages.cend() && (*midiIt).samplePosition <= s)
        {
            const auto msg = (*midiIt).getMessage();
            if (msg.isNoteOn())
                triggerNoteOn (msg.getNoteNumber(), msg.getFloatVelocity());
            else if (msg.isNoteOff())
                triggerNoteOff (msg.getNoteNumber());
            else if (msg.isAllNotesOff() || msg.isAllSoundOff())
                for (auto& v : voices) v.adsr.noteOff();
            ++midiIt;
        }

        float mixL = 0.0f;
        float mixR = 0.0f;

        for (auto& v : voices)
        {
            if (! v.active) continue;
            v.adsr.setParameters (adsrParams);
            const float envVal = v.adsr.getNextSample();
            if (! v.adsr.isActive())
            {
                v.active = false;
                continue;
            }

            float lfoCutoffMod = 0.0f;
            float lfoWtMod = 0.0f;
            for (int l = 0; l < 4; ++l)
            {
                v.lfoPhases[(size_t) l] += float (lfos[(size_t) l].rateHz / currentSampleRate);
                if (v.lfoPhases[(size_t) l] >= 1.0f) v.lfoPhases[(size_t) l] -= 1.0f;
                const float val = evaluateLfoShape (lfos[(size_t) l].shape, v.lfoPhases[(size_t) l]);
                lfoCutoffMod += (val - 0.5f) * 2.0f * lfos[(size_t) l].modCutoff;
                lfoWtMod += (val - 0.5f) * 2.0f * lfos[(size_t) l].modWt;
            }

            float f1InL = 0.0f, f1InR = 0.0f;
            float f2InL = 0.0f, f2InR = 0.0f;
            float directL = 0.0f, directR = 0.0f;

            for (int o = 0; o < 3; ++o)
            {
                const auto& osc = oscs[(size_t) o];
                if (! osc.enabled || osc.level <= 0.001f) continue;

                const float oscFreq = float (v.baseFreq * std::pow (2.0, osc.pitchSemis / 12.0));
                const int uv = osc.unisonVoices;
                const float normGain = osc.level / std::sqrt (float (uv));
                const float wt = juce::jlimit (0.0f, 1.0f, osc.wtPos + lfoWtMod * 0.45f);

                float oscL = 0.0f;
                float oscR = 0.0f;

                for (int u = 0; u < uv; ++u)
                {
                    const float spreadIdx = uv == 1 ? 0.0f : (float (u) / float (uv - 1)) * 2.0f - 1.0f;
                    const float cents = spreadIdx * osc.unisonDetune * 45.0f;
                    const float uFreq = oscFreq * std::pow (2.0f, cents / 1200.0f);
                    auto& ph = v.phases[(size_t) o][(size_t) u];
                    ph += uFreq / float (currentSampleRate);
                    if (ph >= 1.0f) ph -= 1.0f;

                    const float samp = evaluateBasicShapes (wt, ph);
                    const float pan = juce::jlimit (-1.0f, 1.0f, osc.pan + spreadIdx * 0.65f);
                    const float gL = std::cos ((pan + 1.0f) * juce::MathConstants<float>::pi * 0.25f);
                    const float gR = std::sin ((pan + 1.0f) * juce::MathConstants<float>::pi * 0.25f);
                    oscL += samp * gL * normGain;
                    oscR += samp * gR * normGain;
                }

                if (osc.dest == 0 || osc.dest == 2) { f1InL += oscL; f1InR += oscR; }
                if (osc.dest == 1 || osc.dest == 2) { f2InL += oscL; f2InR += oscR; }
                if (osc.dest == 3 || (! filts[0].enabled && ! filts[1].enabled)) { directL += oscL; directR += oscR; }
            }

            float vOutL = directL;
            float vOutR = directR;

            if (filts[0].enabled)
            {
                const float cut = juce::jlimit (25.0f, 19500.0f, filts[0].cutoff * std::pow (2.0f, (macro1 * 2.0f + lfoCutoffMod * 3.0f)));
                const float q = 0.6f + filts[0].resonance * 9.0f;
                setFilterMode (v.filter1L, filts[0].type);
                setFilterMode (v.filter1R, filts[0].type);
                v.filter1L.setCutoffFrequency (cut);
                v.filter1R.setCutoffFrequency (cut);
                v.filter1L.setResonance (q);
                v.filter1R.setResonance (q);

                const float drv = 1.0f + filts[0].drive * 6.0f;
                const float wetL = v.filter1L.processSample (0, std::tanh (f1InL * drv));
                const float wetR = v.filter1R.processSample (0, std::tanh (f1InR * drv));
                vOutL += juce::jmap (filts[0].mix, f1InL, wetL);
                vOutR += juce::jmap (filts[0].mix, f1InR, wetR);
            }
            if (filts[1].enabled)
            {
                const float cut = juce::jlimit (25.0f, 19500.0f, filts[1].cutoff * std::pow (2.0f, lfoCutoffMod * 2.5f));
                const float q = 0.6f + filts[1].resonance * 9.0f;
                setFilterMode (v.filter2L, filts[1].type);
                setFilterMode (v.filter2R, filts[1].type);
                v.filter2L.setCutoffFrequency (cut);
                v.filter2R.setCutoffFrequency (cut);
                v.filter2L.setResonance (q);
                v.filter2R.setResonance (q);

                const float drv = 1.0f + filts[1].drive * 6.0f;
                const float wetL = v.filter2L.processSample (0, std::tanh (f2InL * drv));
                const float wetR = v.filter2R.processSample (0, std::tanh (f2InR * drv));
                vOutL += juce::jmap (filts[1].mix, f2InL, wetL);
                vOutR += juce::jmap (filts[1].mix, f2InR, wetR);
            }

            const float amp = envVal * v.velocity * 0.28f;
            mixL += vOutL * amp;
            mixR += vOutR * amp;
        }

        outL[s] = mixL;
        if (buffer.getNumChannels() > 1)
            outR[s] = mixR;
    }

    // Master FX Chain: 1. EQ -> 2. Compressor -> 3. Delay -> 4. Reverb
    juce::dsp::AudioBlock<float> block (buffer);
    juce::dsp::ProcessContextReplacing<float> ctx (block);

    if (apvts.getRawParameterValue ("fx_eq_on")->load() > 0.5f)
    {
        const float lowDb = apvts.getRawParameterValue ("fx_eq_low")->load();
        const float midDb = apvts.getRawParameterValue ("fx_eq_mid")->load();
        const float hiDb = apvts.getRawParameterValue ("fx_eq_high")->load();
        *eqLowShelf.state = *juce::dsp::IIR::Coefficients<float>::makeLowShelf (currentSampleRate, 110.0f, 0.707f, juce::Decibels::decibelsToGain (lowDb));
        *eqMidPeak.state = *juce::dsp::IIR::Coefficients<float>::makePeakFilter (currentSampleRate, 1400.0f, 1.1f, juce::Decibels::decibelsToGain (midDb));
        *eqHighShelf.state = *juce::dsp::IIR::Coefficients<float>::makeHighShelf (currentSampleRate, 6500.0f, 0.707f, juce::Decibels::decibelsToGain (hiDb));
        eqLowShelf.process (ctx);
        eqMidPeak.process (ctx);
        eqHighShelf.process (ctx);
    }

    if (apvts.getRawParameterValue ("fx_comp_on")->load() > 0.5f)
    {
        compressor.setThreshold (apvts.getRawParameterValue ("fx_comp_thresh")->load());
        compressor.setRatio (apvts.getRawParameterValue ("fx_comp_ratio")->load());
        compressor.setAttack (12.0f);
        compressor.setRelease (140.0f);
        compressor.process (ctx);
        buffer.applyGain (juce::Decibels::decibelsToGain (apvts.getRawParameterValue ("fx_comp_gain")->load()));
    }

    if (apvts.getRawParameterValue ("fx_delay_on")->load() > 0.5f)
    {
        const float delayTime = apvts.getRawParameterValue ("fx_delay_time")->load();
        const float fb = juce::jlimit (0.0f, 0.85f, apvts.getRawParameterValue ("fx_delay_fb")->load());
        const float dMix = apvts.getRawParameterValue ("fx_delay_mix")->load();
        const float dSamplesL = float (delayTime * currentSampleRate);
        const float dSamplesR = float (delayTime * 1.5f * currentSampleRate);

        for (int s = 0; s < numSamples; ++s)
        {
            const float inL = outL[s];
            const float inR = buffer.getNumChannels() > 1 ? outR[s] : inL;
            const float tapL = delayDampL.processSample (0, delayL.popSample (0, dSamplesL));
            const float tapR = delayDampR.processSample (0, delayR.popSample (0, dSamplesR));
            delayL.pushSample (0, inL + tapR * fb);
            delayR.pushSample (0, inR + tapL * fb);
            outL[s] = inL * (1.0f - dMix * 0.35f) + tapL * dMix;
            if (buffer.getNumChannels() > 1)
                outR[s] = inR * (1.0f - dMix * 0.35f) + tapR * dMix;
        }
    }

    if (apvts.getRawParameterValue ("fx_rev_on")->load() > 0.5f)
    {
        juce::dsp::Reverb::Parameters rp;
        rp.roomSize = apvts.getRawParameterValue ("fx_rev_size")->load();
        rp.damping = apvts.getRawParameterValue ("fx_rev_damp")->load();
        rp.wetLevel = apvts.getRawParameterValue ("fx_rev_mix")->load();
        rp.dryLevel = 1.0f - rp.wetLevel * 0.35f;
        rp.width = 1.0f;
        reverb.setParameters (rp);
        reverb.process (ctx);
    }

    buffer.applyGain (masterGain);
}

juce::AudioProcessorEditor* DompicWaveProcessor::createEditor()
{
    return new DompicWaveEditor (*this);
}

void DompicWaveProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    auto state = apvts.copyState();
    std::unique_ptr<juce::XmlElement> xml (state.createXml());
    copyXmlToBinary (*xml, destData);
}

void DompicWaveProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    std::unique_ptr<juce::XmlElement> xmlState (getXmlFromBinary (data, sizeInBytes));
    if (xmlState && xmlState->hasTagName (apvts.state.getType()))
        apvts.replaceState (juce::ValueTree::fromXml (*xmlState));
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new DompicWaveProcessor();
}
