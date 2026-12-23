#include "PluginEditor.h"

DompicLookAndFeel::DompicLookAndFeel()
{
    setColour (juce::Slider::textBoxTextColourId, juce::Colour (0xfff1f5f9));
    setColour (juce::Slider::textBoxOutlineColourId, juce::Colours::transparentBlack);
    setColour (juce::ComboBox::backgroundColourId, juce::Colour (0xff0c1424));
    setColour (juce::ComboBox::outlineColourId, juce::Colour (0xff243552));
    setColour (juce::ComboBox::textColourId, juce::Colour (0xfff1f5f9));
    setColour (juce::PopupMenu::backgroundColourId, juce::Colour (0xff0f172a));
    setColour (juce::PopupMenu::textColourId, juce::Colour (0xfff1f5f9));
}

void DompicLookAndFeel::drawRotarySlider (juce::Graphics& g, int x, int y, int width, int height,
                                          float sliderPos, float rotaryStartAngle, float rotaryEndAngle,
                                          juce::Slider& slider)
{
    const auto bounds = juce::Rectangle<float> ((float) x, (float) y, (float) width, (float) height).reduced (3.0f);
    const auto radius = juce::jmin (bounds.getWidth(), bounds.getHeight()) * 0.5f;
    const auto centre = bounds.getCentre();
    const auto angle = rotaryStartAngle + sliderPos * (rotaryEndAngle - rotaryStartAngle);

    g.setColour (juce::Colour (0xff0c1424));
    g.fillEllipse (centre.x - radius + 3.0f, centre.y - radius + 3.0f, (radius - 3.0f) * 2.0f, (radius - 3.0f) * 2.0f);

    juce::Path bgArc;
    bgArc.addCentredArc (centre.x, centre.y, radius, radius, 0.0f, rotaryStartAngle, rotaryEndAngle, true);
    g.setColour (juce::Colour (0xff243552));
    g.strokePath (bgArc, juce::PathStrokeType (2.4f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));

    const auto accent = slider.findColour (juce::Slider::rotarySliderFillColourId);
    if (sliderPos > 0.005f)
    {
        juce::Path valArc;
        valArc.addCentredArc (centre.x, centre.y, radius, radius, 0.0f, rotaryStartAngle, angle, true);
        g.setColour (accent);
        g.strokePath (valArc, juce::PathStrokeType (2.6f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    }

    juce::Path pointer;
    const float pLen = radius * 0.72f;
    pointer.addRectangle (-1.2f, -pLen, 2.4f, pLen * 0.6f);
    pointer.applyTransform (juce::AffineTransform::rotation (angle).translated (centre.x, centre.y));
    g.setColour (juce::Colour (0xfff1f5f9));
    g.fillPath (pointer);
}

DompicWaveEditor::DompicWaveEditor (DompicWaveProcessor& p)
    : AudioProcessorEditor (&p),
      processorRef (p),
      keyboard (p.keyboardState, juce::MidiKeyboardComponent::horizontalKeyboard)
{
    setLookAndFeel (&lookAndFeel);
    setSize (1040, 640);

    const auto mainRed = juce::Colour (0xffef4444);
    const auto lightRed = juce::Colour (0xfff87171);
    const auto yellow1 = juce::Colour (0xfffacc15);
    const auto yellow2 = juce::Colour (0xffeab308);

    auto setupKnob = [] (juce::Slider& s, juce::Colour accent) {
        s.setSliderStyle (juce::Slider::RotaryHorizontalVerticalDrag);
        s.setTextBoxStyle (juce::Slider::TextBoxBelow, false, 48, 13);
        s.setColour (juce::Slider::rotarySliderFillColourId, accent);
    };

    // Header
    addAndMakeVisible (voiceTabBtn);
    addAndMakeVisible (effectsTabBtn);
    voiceTabBtn.onClick = [this] { switchTab (false); };
    effectsTabBtn.onClick = [this] { switchTab (true); };

    masterGainSlider.setSliderStyle (juce::Slider::LinearHorizontal);
    masterGainSlider.setTextBoxStyle (juce::Slider::NoTextBox, false, 0, 0);
    masterGainSlider.setColour (juce::Slider::thumbColourId, mainRed);
    addAndMakeVisible (masterGainSlider);
    masterAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "master_gain", masterGainSlider);

    // Macros (RED)
    for (int i = 0; i < 4; ++i)
    {
        setupKnob (macroSliders[(size_t) i], mainRed);
        addAndMakeVisible (macroSliders[(size_t) i]);
        macroAtts[(size_t) i] = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (
            p.apvts, "macro" + juce::String (i + 1), macroSliders[(size_t) i]);
    }

    // Oscillators 1..3 (RED)
    for (int i = 0; i < 3; ++i)
    {
        auto& ui = oscUis[(size_t) i];
        juce::String pre = "osc" + juce::String (i + 1) + "_";
        ui.onBtn.setButtonText ("OSC " + juce::String (i + 1));
        addAndMakeVisible (ui.onBtn);
        ui.onAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, pre + "on", ui.onBtn);

        for (auto* sl : { &ui.pitch, &ui.level, &ui.pan, &ui.wtPos, &ui.unison, &ui.detune })
        {
            setupKnob (*sl, mainRed);
            addAndMakeVisible (*sl);
        }
        ui.pitchAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "pitch", ui.pitch);
        ui.levelAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "level", ui.level);
        ui.panAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "pan", ui.pan);
        ui.wtAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "wt", ui.wtPos);
        ui.uniAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "unison", ui.unison);
        ui.detAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "detune", ui.detune);
    }

    // Filters 1 & 2 (YELLOW)
    for (int i = 0; i < 2; ++i)
    {
        auto& f = filterUis[(size_t) i];
        juce::String pre = "filt" + juce::String (i + 1) + "_";
        const auto col = i == 0 ? yellow1 : yellow2;
        f.onBtn.setButtonText ("FILTER " + juce::String (i + 1));
        addAndMakeVisible (f.onBtn);
        f.onAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, pre + "on", f.onBtn);

        f.typeBox.addItem ("Analog LP", 1);
        f.typeBox.addItem ("Bandpass", 2);
        f.typeBox.addItem ("Highpass", 3);
        addAndMakeVisible (f.typeBox);
        f.typeAtt = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment> (p.apvts, pre + "type", f.typeBox);

        for (auto* sl : { &f.cutoff, &f.res, &f.drive, &f.mix })
        {
            setupKnob (*sl, col);
            addAndMakeVisible (*sl);
        }
        f.cutAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "cutoff", f.cutoff);
        f.resAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "res", f.res);
        f.drvAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "drive", f.drive);
        f.mixAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "mix", f.mix);
    }

    // ENV 1 (RED)
    for (auto* sl : { &envAttack, &envDecay, &envSustain, &envRelease })
    {
        setupKnob (*sl, mainRed);
        addAndMakeVisible (*sl);
    }
    envAtkAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "env_attack", envAttack);
    envDecAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "env_decay", envDecay);
    envSusAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "env_sustain", envSustain);
    envRelAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "env_release", envRelease);

    // LFO 1..4 (RED)
    for (int i = 0; i < 4; ++i)
    {
        addAndMakeVisible (lfoTabs[(size_t) i]);
        lfoTabs[(size_t) i].onClick = [this, i] { selectLfo (i); };

        auto& l = lfoUis[(size_t) i];
        juce::String pre = "lfo" + juce::String (i + 1) + "_";
        l.shapeBox.addItem ("Triangle", 1);
        l.shapeBox.addItem ("Sine", 2);
        l.shapeBox.addItem ("Saw Down", 3);
        l.shapeBox.addItem ("Saw Up", 4);
        l.shapeBox.addItem ("Square", 5);
        addAndMakeVisible (l.shapeBox);
        l.shapeAtt = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment> (p.apvts, pre + "shape", l.shapeBox);

        for (auto* sl : { &l.rate, &l.modCut, &l.modWt })
        {
            setupKnob (*sl, lightRed);
            addAndMakeVisible (*sl);
        }
        l.rateAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "rate", l.rate);
        l.cutAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "mod_cut", l.modCut);
        l.wtAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, pre + "mod_wt", l.modWt);
    }

    // Effects (RED)
    for (auto* btn : { &eqOnBtn, &compOnBtn, &delayOnBtn, &revOnBtn })
        addAndMakeVisible (*btn);
    eqOnAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, "fx_eq_on", eqOnBtn);
    compOnAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, "fx_comp_on", compOnBtn);
    delayOnAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, "fx_delay_on", delayOnBtn);
    revOnAtt = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, "fx_rev_on", revOnBtn);

    for (auto* sl : { &eqLow, &eqMid, &eqHigh }) { setupKnob (*sl, mainRed); addAndMakeVisible (*sl); }
    for (auto* sl : { &compThresh, &compRatio, &compGain }) { setupKnob (*sl, mainRed); addAndMakeVisible (*sl); }
    for (auto* sl : { &delayTime, &delayFb, &delayMix }) { setupKnob (*sl, mainRed); addAndMakeVisible (*sl); }
    for (auto* sl : { &revSize, &revDamp, &revMix }) { setupKnob (*sl, mainRed); addAndMakeVisible (*sl); }

    eqLowAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_eq_low", eqLow);
    eqMidAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_eq_mid", eqMid);
    eqHighAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_eq_high", eqHigh);
    compThreshAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_comp_thresh", compThresh);
    compRatioAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_comp_ratio", compRatio);
    compGainAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_comp_gain", compGain);
    delayTimeAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_delay_time", delayTime);
    delayFbAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_delay_fb", delayFb);
    delayMixAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_delay_mix", delayMix);
    revSizeAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_rev_size", revSize);
    revDampAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_rev_damp", revDamp);
    revMixAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, "fx_rev_mix", revMix);

    addAndMakeVisible (keyboard);
    keyboard.setKeyWidth (16.0f);
    keyboard.setAvailableRange (36, 96);

    switchTab (false);
    selectLfo (0);
    startTimerHz (24);
}

DompicWaveEditor::~DompicWaveEditor()
{
    stopTimer();
    setLookAndFeel (nullptr);
}

void DompicWaveEditor::timerCallback()
{
    repaint();
}

void DompicWaveEditor::switchTab (bool effectsTab)
{
    showingEffects = effectsTab;
    voiceTabBtn.setColour (juce::TextButton::textColourOffId, effectsTab ? juce::Colour (0xff94a3b8) : juce::Colour (0xffef4444));
    effectsTabBtn.setColour (juce::TextButton::textColourOffId, effectsTab ? juce::Colour (0xffef4444) : juce::Colour (0xff94a3b8));

    for (auto& o : oscUis)
    {
        for (auto* c : std::initializer_list<juce::Component*> { &o.onBtn, &o.pitch, &o.level, &o.pan, &o.wtPos, &o.unison, &o.detune })
            c->setVisible (! effectsTab);
    }
    for (auto& f : filterUis)
    {
        for (auto* c : std::initializer_list<juce::Component*> { &f.onBtn, &f.typeBox, &f.cutoff, &f.res, &f.drive, &f.mix })
            c->setVisible (! effectsTab);
    }
    for (auto* c : std::initializer_list<juce::Component*> { &envAttack, &envDecay, &envSustain, &envRelease })
        c->setVisible (! effectsTab);
    for (int i = 0; i < 4; ++i)
    {
        lfoTabs[(size_t) i].setVisible (! effectsTab);
        const bool showThis = ! effectsTab && i == activeLfoIdx;
        auto& l = lfoUis[(size_t) i];
        l.shapeBox.setVisible (showThis);
        l.rate.setVisible (showThis);
        l.modCut.setVisible (showThis);
        l.modWt.setVisible (showThis);
    }

    for (auto* c : std::initializer_list<juce::Component*> {
             &eqOnBtn, &compOnBtn, &delayOnBtn, &revOnBtn,
             &eqLow, &eqMid, &eqHigh, &compThresh, &compRatio, &compGain,
             &delayTime, &delayFb, &delayMix, &revSize, &revDamp, &revMix })
    {
        c->setVisible (effectsTab);
    }
    repaint();
}

void DompicWaveEditor::selectLfo (int idx)
{
    activeLfoIdx = juce::jlimit (0, 3, idx);
    for (int i = 0; i < 4; ++i)
    {
        lfoTabs[(size_t) i].setColour (juce::TextButton::textColourOffId,
            i == activeLfoIdx ? juce::Colour (0xffef4444) : juce::Colour (0xff94a3b8));
        const bool showThis = ! showingEffects && i == activeLfoIdx;
        auto& l = lfoUis[(size_t) i];
        l.shapeBox.setVisible (showThis);
        l.rate.setVisible (showThis);
        l.modCut.setVisible (showThis);
        l.modWt.setVisible (showThis);
    }
}

void DompicWaveEditor::paint (juce::Graphics& g)
{
    // Deep blueish navy background
    g.fillAll (juce::Colour (0xff0f172a));

    // Top bar
    g.setColour (juce::Colour (0xff0b1220));
    g.fillRect (0, 0, getWidth(), 42);
    g.setColour (juce::Colour (0xff1e2d45));
    g.drawLine (0.0f, 42.0f, (float) getWidth(), 42.0f);

    g.setColour (juce::Colour (0xfff1f5f9));
    g.setFont (juce::FontOptions (15.0f, juce::Font::bold));
    g.drawText ("DompicWAVE", 14, 0, 120, 42, juce::Justification::centredLeft);

    // Left Macros Column
    g.setColour (juce::Colour (0xff10192b));
    g.fillRect (0, 42, 86, getHeight() - 84);
    g.setColour (juce::Colour (0xff1e2d45));
    g.drawLine (86.0f, 42.0f, 86.0f, (float) (getHeight() - 42));

    if (! showingEffects)
    {
        // Draw 3 Oscillator Cards + Live Basic Shapes Wavetable Graphs (RED curve)
        for (int i = 0; i < 3; ++i)
        {
            const int cardY = 50 + i * 126;
            const juce::Rectangle<int> card (96, cardY, 540, 118);
            g.setColour (juce::Colour (0xff152036));
            g.fillRoundedRectangle (card.toFloat(), 6.0f);
            g.setColour (juce::Colour (0xff243552));
            g.drawRoundedRectangle (card.toFloat(), 6.0f, 1.0f);

            const juce::Rectangle<int> wtBox (280, cardY + 12, 165, 92);
            g.setColour (juce::Colour (0xff0c1424));
            g.fillRoundedRectangle (wtBox.toFloat(), 4.0f);
            g.setColour (juce::Colour (0xff1e2d45));
            g.drawRoundedRectangle (wtBox.toFloat(), 4.0f, 1.0f);

            const float wtPos = processorRef.apvts.getRawParameterValue ("osc" + juce::String (i + 1) + "_wt")->load();
            juce::Path wavePath;
            const float midY = wtBox.getCentreY();
            for (int px = 0; px <= 64; ++px)
            {
                const float frac = px / 64.0f;
                const float s = DompicWaveProcessor::evaluateBasicShapes (wtPos, frac);
                const float vx = wtBox.getX() + 4.0f + frac * (wtBox.getWidth() - 8.0f);
                const float vy = midY - s * (wtBox.getHeight() * 0.36f);
                if (px == 0) wavePath.startNewSubPath (vx, vy);
                else wavePath.lineTo (vx, vy);
            }
            g.setColour (juce::Colour (0xfff87171));
            g.strokePath (wavePath, juce::PathStrokeType (1.8f));
        }

        // Filter 1 & 2 Cards
        for (int i = 0; i < 2; ++i)
        {
            const int fx = 96 + i * 274;
            const juce::Rectangle<int> fCard (fx, 430, 266, 158);
            g.setColour (juce::Colour (0xff152036));
            g.fillRoundedRectangle (fCard.toFloat(), 6.0f);
            g.setColour (juce::Colour (0xff243552));
            g.drawRoundedRectangle (fCard.toFloat(), 6.0f, 1.0f);
        }

        // Right ENV 1 (RED) & LFO Cards
        const juce::Rectangle<int> envCard (646, 50, 384, 180);
        g.setColour (juce::Colour (0xff152036));
        g.fillRoundedRectangle (envCard.toFloat(), 6.0f);
        g.setColour (juce::Colour (0xff243552));
        g.drawRoundedRectangle (envCard.toFloat(), 6.0f, 1.0f);
        g.setColour (juce::Colour (0xffef4444));
        g.setFont (juce::FontOptions (11.0f, juce::Font::bold));
        g.drawText ("ENV 1", 656, 56, 80, 18, juce::Justification::centredLeft);

        const juce::Rectangle<int> lfoCard (646, 238, 384, 350);
        g.setColour (juce::Colour (0xff152036));
        g.fillRoundedRectangle (lfoCard.toFloat(), 6.0f);
        g.setColour (juce::Colour (0xff243552));
        g.drawRoundedRectangle (lfoCard.toFloat(), 6.0f, 1.0f);
    }
    else
    {
        for (int row = 0; row < 2; ++row)
        {
            for (int col = 0; col < 2; ++col)
            {
                const juce::Rectangle<int> box (96 + col * 470, 52 + row * 268, 458, 256);
                g.setColour (juce::Colour (0xff152036));
                g.fillRoundedRectangle (box.toFloat(), 6.0f);
                g.setColour (juce::Colour (0xff243552));
                g.drawRoundedRectangle (box.toFloat(), 6.0f, 1.0f);
            }
        }
    }
}

void DompicWaveEditor::resized()
{
    voiceTabBtn.setBounds (150, 7, 74, 28);
    effectsTabBtn.setBounds (230, 7, 84, 28);
    masterGainSlider.setBounds (getWidth() - 150, 9, 134, 24);

    for (int i = 0; i < 4; ++i)
        macroSliders[(size_t) i].setBounds (14, 52 + i * 116, 58, 72);

    // Oscillators 1..3
    for (int i = 0; i < 3; ++i)
    {
        const int y = 50 + i * 126;
        auto& o = oscUis[(size_t) i];
        o.onBtn.setBounds (102, y + 6, 76, 22);
        o.pitch.setBounds (102, y + 36, 54, 68);
        o.level.setBounds (160, y + 36, 54, 68);
        o.pan.setBounds (218, y + 36, 54, 68);
        o.wtPos.setBounds (452, y + 32, 56, 74);
        o.unison.setBounds (514, y + 32, 56, 74);
        o.detune.setBounds (574, y + 32, 56, 74);
    }

    // Filters 1 & 2
    for (int i = 0; i < 2; ++i)
    {
        const int x = 96 + i * 274;
        auto& f = filterUis[(size_t) i];
        f.onBtn.setBounds (x + 8, 436, 90, 22);
        f.typeBox.setBounds (x + 114, 436, 142, 22);
        f.cutoff.setBounds (x + 10, 480, 58, 78);
        f.res.setBounds (x + 74, 480, 58, 78);
        f.drive.setBounds (x + 138, 480, 58, 78);
        f.mix.setBounds (x + 202, 480, 58, 78);
    }

    // ENV 1
    envAttack.setBounds (656, 96, 86, 96);
    envDecay.setBounds (748, 96, 86, 96);
    envSustain.setBounds (840, 96, 86, 96);
    envRelease.setBounds (932, 96, 86, 96);

    // LFO 1..4
    for (int i = 0; i < 4; ++i)
    {
        lfoTabs[(size_t) i].setBounds (654, 250 + i * 42, 64, 34);
        auto& l = lfoUis[(size_t) i];
        l.shapeBox.setBounds (734, 252, 280, 28);
        l.rate.setBounds (734, 310, 88, 100);
        l.modCut.setBounds (830, 310, 88, 100);
        l.modWt.setBounds (926, 310, 88, 100);
    }

    // Effects Tab
    eqOnBtn.setBounds (112, 62, 120, 24);
    eqLow.setBounds (118, 128, 120, 120);
    eqMid.setBounds (262, 128, 120, 120);
    eqHigh.setBounds (406, 128, 120, 120);

    compOnBtn.setBounds (582, 62, 160, 24);
    compThresh.setBounds (588, 128, 120, 120);
    compRatio.setBounds (732, 128, 120, 120);
    compGain.setBounds (876, 128, 120, 120);

    delayOnBtn.setBounds (112, 330, 120, 24);
    delayTime.setBounds (118, 396, 120, 120);
    delayFb.setBounds (262, 396, 120, 120);
    delayMix.setBounds (406, 396, 120, 120);

    revOnBtn.setBounds (582, 330, 120, 24);
    revSize.setBounds (588, 396, 120, 120);
    revDamp.setBounds (732, 396, 120, 120);
    revMix.setBounds (876, 396, 120, 120);

    // Compact Mini Keyboard (42px tall)
    keyboard.setBounds (0, getHeight() - 42, getWidth(), 42);
}
