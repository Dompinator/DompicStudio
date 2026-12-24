#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_utils/juce_audio_utils.h>
#include <juce_dsp/juce_dsp.h>
#include <array>
#include <atomic>

class DompicWaveProcessor final : public juce::AudioProcessor
{
public:
    DompicWaveProcessor();
    ~DompicWaveProcessor() override = default;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;

    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "DompicWAVE"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 2.5; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return "Init"; }
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock& destData) override;
    void setStateInformation (const void* data, int sizeInBytes) override;

    juce::AudioProcessorValueTreeState apvts;
    juce::MidiKeyboardState keyboardState;

    static float evaluateBasicShapes (float wtPos, float phase01) noexcept;
    static juce::File getDompicWaveLibraryDir();
    static juce::File getPresetsDir();
    static juce::File getWavetablesDir();

private:
    static juce::AudioProcessorValueTreeState::ParameterLayout createParameterLayout();

    struct OscSpec
    {
        bool enabled = false;
        int pitchSemis = 0;
        float level = 0.75f;
        float pan = 0.0f;
        float wtPos = 0.5f;
        int unisonVoices = 1;
        float unisonDetune = 0.15f;
        int dest = 0; // 0=F1, 1=F2, 2=F1+2, 3=Direct
    };

    struct FilterSpec
    {
        bool enabled = false;
        int type = 0; // 0=LP12, 1=BP, 2=HP
        float cutoff = 4200.0f;
        float resonance = 0.25f;
        float drive = 0.1f;
        float mix = 1.0f;
    };

    struct LfoSpec
    {
        int shape = 0; // 0=Tri, 1=Sine, 2=SawDown, 3=SawUp, 4=Square
        float rateHz = 2.0f;
        float modCutoff = 0.0f;
        float modWt = 0.0f;
    };

    struct Voice
    {
        bool active = false;
        int midiNote = 60;
        float velocity = 1.0f;
        double baseFreq = 261.63;
        std::array<std::array<float, 8>, 3> phases {};
        std::array<float, 4> lfoPhases {};
        juce::ADSR adsr;
        juce::dsp::StateVariableTPTFilter<float> filter1L, filter1R;
        juce::dsp::StateVariableTPTFilter<float> filter2L, filter2R;
    };

    std::array<Voice, 16> voices;
    double currentSampleRate = 48000.0;

    // Master FX Chain
    using StereoIIR = juce::dsp::ProcessorDuplicator<juce::dsp::IIR::Filter<float>, juce::dsp::IIR::Coefficients<float>>;
    StereoIIR eqLowShelf, eqMidPeak, eqHighShelf;

    // Distortion (with independent Bit Crush + Downsample + Tone)
    juce::dsp::FirstOrderTPTFilter<float> distToneL, distToneR;
    float distPhase = 0.0f;
    float distHeldL = 0.0f;
    float distHeldR = 0.0f;

    // Chorus & Phaser
    juce::dsp::Chorus<float> chorus;
    juce::dsp::Phaser<float> phaser;

    // Single-band + 3-band Multiband Compressor
    juce::dsp::Compressor<float> compressor;
    juce::dsp::LinkwitzRileyFilter<float> mbLowLp, mbMidHp, mbMidLp, mbHighHp;
    std::array<juce::dsp::Compressor<float>, 3> mbComps;
    juce::AudioBuffer<float> dryCompBuffer, mbLowBuffer, mbMidBuffer, mbHighBuffer;

    juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear> delayL { 192000 };
    juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear> delayR { 192000 };
    juce::dsp::FirstOrderTPTFilter<float> delayDampL, delayDampR;
    juce::dsp::Reverb reverb;
    juce::AudioBuffer<float> dryDelayBuffer;
    juce::AudioBuffer<float> dryRevBuffer;

    static float evaluateDistortionSample (float x, int mode, float drive, float bitCrush) noexcept;
    void triggerNoteOn (int midiNote, float vel);
    void triggerNoteOff (int midiNote);
    static float evaluateLfoShape (int shape, float phase01) noexcept;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (DompicWaveProcessor)
};
