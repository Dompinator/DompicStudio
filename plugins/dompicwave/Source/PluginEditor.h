#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_utils/juce_audio_utils.h>
#include "PluginProcessor.h"

class DompicLookAndFeel final : public juce::LookAndFeel_V4
{
public:
    DompicLookAndFeel();
    void drawRotarySlider (juce::Graphics& g, int x, int y, int width, int height,
                           float sliderPos, float rotaryStartAngle, float rotaryEndAngle,
                           juce::Slider& slider) override;
};

class DompicWaveEditor final : public juce::AudioProcessorEditor,
                               private juce::Timer
{
public:
    explicit DompicWaveEditor (DompicWaveProcessor& p);
    ~DompicWaveEditor() override;

    void paint (juce::Graphics& g) override;
    void resized() override;

private:
    void timerCallback() override;
    void switchTab (bool effectsTab);
    void selectLfo (int idx);

    DompicWaveProcessor& processorRef;
    DompicLookAndFeel lookAndFeel;

    bool showingEffects = false;
    int activeLfoIdx = 0;

    // Header
    juce::TextButton voiceTabBtn { "VOICE" };
    juce::TextButton effectsTabBtn { "EFFECTS" };
    juce::Slider masterGainSlider;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> masterAtt;

    // Macros (left)
    std::array<juce::Slider, 4> macroSliders;
    std::array<std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment>, 4> macroAtts;

    // Oscillators 1..3
    struct OscUi
    {
        juce::ToggleButton onBtn { "ON" };
        juce::Slider pitch, level, pan, wtPos, unison, detune;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> onAtt;
        std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> pitchAtt, levelAtt, panAtt, wtAtt, uniAtt, detAtt;
    };
    std::array<OscUi, 3> oscUis;

    // Filters 1 & 2
    struct FilterUi
    {
        juce::ToggleButton onBtn { "FILTER" };
        juce::ComboBox typeBox;
        juce::Slider cutoff, res, drive, mix;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> onAtt;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> typeAtt;
        std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> cutAtt, resAtt, drvAtt, mixAtt;
    };
    std::array<FilterUi, 2> filterUis;

    // ENV 1
    juce::Slider envAttack, envDecay, envSustain, envRelease;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> envAtkAtt, envDecAtt, envSusAtt, envRelAtt;

    // LFO 1..4
    std::array<juce::TextButton, 4> lfoTabs {
        juce::TextButton { "LFO 1" }, juce::TextButton { "LFO 2" },
        juce::TextButton { "LFO 3" }, juce::TextButton { "LFO 4" }
    };
    struct LfoUi
    {
        juce::ComboBox shapeBox;
        juce::Slider rate, modCut, modWt;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> shapeAtt;
        std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> rateAtt, cutAtt, wtAtt;
    };
    std::array<LfoUi, 4> lfoUis;

    // Effects Tab Controls
    juce::ToggleButton eqOnBtn { "EQ" }, compOnBtn { "COMPRESSOR" }, delayOnBtn { "DELAY" }, revOnBtn { "REVERB" };
    juce::Slider eqLow, eqMid, eqHigh;
    juce::Slider compThresh, compRatio, compGain;
    juce::Slider delayTime, delayFb, delayMix;
    juce::Slider revSize, revDamp, revMix;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> eqOnAtt, compOnAtt, delayOnAtt, revOnAtt;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> eqLowAtt, eqMidAtt, eqHighAtt;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> compThreshAtt, compRatioAtt, compGainAtt;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> delayTimeAtt, delayFbAtt, delayMixAtt;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> revSizeAtt, revDampAtt, revMixAtt;

    // Bottom Playable Keyboard
    juce::MidiKeyboardComponent keyboard;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (DompicWaveEditor)
};
