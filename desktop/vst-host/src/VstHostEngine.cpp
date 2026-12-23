#include "VstHostEngine.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>

namespace
{
inline float softLimitSample (float x) noexcept
{
    constexpr float kThreshold = 0.95f;
    const float absX = std::fabs (x);
    if (absX <= kThreshold)
        return x;
    const float sign = x < 0.0f ? -1.0f : 1.0f;
    const float excess = (absX - kThreshold) / (1.0f - kThreshold);
    return sign * (kThreshold + (1.0f - kThreshold) * std::tanh (excess));
}

struct KeyMidiMapping
{
    int keyCode;
    int offset;
};

// Matches DompicSTUDIO's PlayablePiano layout (Z-M lower octave, Q-P upper octave)
const std::vector<KeyMidiMapping>& getKeyMappings()
{
    static const std::vector<KeyMidiMapping> kMap = {
        // Octave 1 (Z - M)
        { 'Z', 0 },  // C
        { 'S', 1 },  // C#
        { 'X', 2 },  // D
        { 'D', 3 },  // D#
        { 'C', 4 },  // E
        { 'V', 5 },  // F
        { 'G', 6 },  // F#
        { 'B', 7 },  // G
        { 'H', 8 },  // G#
        { 'N', 9 },  // A
        { 'J', 10 }, // A#
        { 'M', 11 }, // B

        // Octave 2 (Q - P)
        { 'Q', 12 }, // C+1
        { '2', 13 }, // C#+1
        { 'W', 14 }, // D+1
        { '3', 15 }, // D#+1
        { 'E', 16 }, // E+1
        { 'R', 17 }, // F+1
        { '5', 18 }, // F#+1
        { 'T', 19 }, // G+1
        { '6', 20 }, // G#+1
        { 'Y', 21 }, // A+1
        { '7', 22 }, // A#+1
        { 'U', 23 }, // B+1
        { 'I', 24 }, // C+2
        { '9', 25 }, // C#+2
        { 'O', 26 }, // D+2
        { '0', 27 }, // D#+2
        { 'P', 28 }, // E+2
        { '[', 29 }, // F+2
        { '-', 30 }, // F#+2
        { ']', 31 }, // G+2
    };
    return kMap;
}

constexpr int kToolbarHeight = 32;

juce::String sanitizeStateSegment (const juce::String& raw)
{
    juce::String out;
    for (int i = 0; i < raw.length(); ++i)
    {
        const auto c = raw[i];
        if ((c >= 'a' && c <= 'z')
            || (c >= 'A' && c <= 'Z')
            || (c >= '0' && c <= '9')
            || c == '_'
            || c == '-')
        {
            out << c;
        }
        else
        {
            out << '_';
        }
    }
    return out.isNotEmpty() ? out.substring (0, 120) : "default";
}

juce::File getStateFileForTrack (const juce::String& projectId, const juce::String& trackId)
{
    auto baseDir = juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
                       .getChildFile ("DompicSTUDIO")
                       .getChildFile ("vst-states")
                       .getChildFile (sanitizeStateSegment (projectId));
    return baseDir.getChildFile (sanitizeStateSegment (trackId) + ".vststate");
}

bool writeInstanceStateToFile (juce::AudioPluginInstance& instance,
                               const juce::File& targetFile,
                               int& bytesWrittenOut)
{
    bytesWrittenOut = 0;
    try
    {
        juce::MemoryBlock stateBlock;
        instance.getStateInformation (stateBlock);
        if (stateBlock.getSize() == 0)
            return false;

        auto parent = targetFile.getParentDirectory();
        if (! parent.exists() && ! parent.createDirectory())
            return false;

        if (! targetFile.replaceWithData (stateBlock.getData(), stateBlock.getSize()))
            return false;

        bytesWrittenOut = (int) stateBlock.getSize();
        return true;
    }
    catch (...)
    {
        juce::Logger::writeToLog ("Failed saving VST3 state to: " + targetFile.getFullPathName());
        return false;
    }
}

bool restoreInstanceStateFromFile (juce::AudioPluginInstance& instance,
                                   const juce::File& sourceFile)
{
    if (! sourceFile.existsAsFile() || sourceFile.getSize() <= 0)
        return false;

    try
    {
        juce::MemoryBlock stateBlock;
        if (! sourceFile.loadFileAsData (stateBlock) || stateBlock.getSize() == 0)
            return false;

        instance.setStateInformation (stateBlock.getData(), (int) stateBlock.getSize());
        instance.updateHostDisplay();
        return true;
    }
    catch (...)
    {
        juce::Logger::writeToLog ("Failed restoring VST3 state from: " + sourceFile.getFullPathName());
        return false;
    }
}

void emitAllNotesOffLocked (TrackSlot& slot)
{
    slot.pendingMidi.clear();
    slot.scheduledMidi.clear();
    // Send explicit noteOff for every pitch we previously turned on (required by Vital & other synths)
    for (int key : slot.activeNotes)
    {
        const int ch = juce::jlimit (1, 16, (key >> 8) & 0xff);
        const int pitch = juce::jlimit (0, 127, key & 0xff);
        slot.pendingMidi.addEvent (juce::MidiMessage::noteOff (ch, pitch), 0);
    }
    slot.activeNotes.clear();
    for (int key : slot.activeSeqNotes)
    {
        const int ch = juce::jlimit (1, 16, (key >> 8) & 0xff);
        const int pitch = juce::jlimit (0, 127, key & 0xff);
        slot.pendingMidi.addEvent (juce::MidiMessage::noteOff (ch, pitch), 0);
    }
    slot.activeSeqNotes.clear();
    for (int ch = 1; ch <= 16; ++ch)
    {
        slot.pendingMidi.addEvent (juce::MidiMessage::controllerEvent (ch, 64, 0), 0);  // Sustain off
        slot.pendingMidi.addEvent (juce::MidiMessage::allNotesOff (ch), 0);             // CC 123
        slot.pendingMidi.addEvent (juce::MidiMessage::allSoundOff (ch), 0);             // CC 120
    }
}

void writeU16LE (uint8_t* dst, uint16_t v) noexcept
{
    dst[0] = (uint8_t) (v & 0xffu);
    dst[1] = (uint8_t) ((v >> 8) & 0xffu);
}

void writeU32LE (uint8_t* dst, uint32_t v) noexcept
{
    dst[0] = (uint8_t) (v & 0xffu);
    dst[1] = (uint8_t) ((v >> 8) & 0xffu);
    dst[2] = (uint8_t) ((v >> 16) & 0xffu);
    dst[3] = (uint8_t) ((v >> 24) & 0xffu);
}

void emitAllSeqNotesOffLocked (TrackSlot& slot, juce::MidiBuffer& outMidi, int sampleOffset)
{
    for (int key : slot.activeSeqNotes)
    {
        const int ch = juce::jlimit (1, 16, (key >> 8) & 0xff);
        const int pitch = juce::jlimit (0, 127, key & 0xff);
        outMidi.addEvent (juce::MidiMessage::noteOff (ch, pitch), sampleOffset);
    }
    slot.activeSeqNotes.clear();
}

void emitSequenceWindow (TrackSlot& slot,
                         juce::MidiBuffer& outMidi,
                         double windowStartBeat,
                         double windowEndBeat,
                         int sampleBaseOffset,
                         int windowSamples,
                         double samplesPerBeat)
{
    if (slot.sequenceEvents.empty() || windowSamples <= 0 || windowEndBeat <= windowStartBeat)
        return;

    auto it = std::lower_bound (
        slot.sequenceEvents.begin(),
        slot.sequenceEvents.end(),
        windowStartBeat,
        [] (const OfflineNoteEvent& ev, double targetBeat) {
            return ev.beat < targetBeat;
        });

    for (; it != slot.sequenceEvents.end() && it->beat < windowEndBeat; ++it)
    {
        const double relBeats = it->beat - windowStartBeat;
        const int relSample = (int) std::llround (relBeats * samplesPerBeat);
        const int offset = juce::jlimit (
            sampleBaseOffset,
            sampleBaseOffset + windowSamples - 1,
            sampleBaseOffset + juce::jmax (0, relSample));
        const int ch = juce::jlimit (1, 16, it->channel);
        const int pitch = juce::jlimit (0, 127, it->pitch);
        const int vel = juce::jlimit (1, 127, it->velocity);
        const int noteKey = (ch << 8) | pitch;

        if (it->isNoteOn)
        {
            int onPos = offset;
            if (slot.activeSeqNotes.count (noteKey) > 0)
            {
                const int offPos = juce::jmax (sampleBaseOffset, offset - 1);
                outMidi.addEvent (juce::MidiMessage::noteOff (ch, pitch), offPos);
                if (offPos == onPos && onPos + 1 < sampleBaseOffset + windowSamples)
                    onPos = onPos + 1;
            }
            slot.activeSeqNotes.insert (noteKey);
            outMidi.addEvent (juce::MidiMessage::noteOn (ch, pitch, (juce::uint8) vel), onPos);
        }
        else
        {
            slot.activeSeqNotes.erase (noteKey);
            outMidi.addEvent (juce::MidiMessage::noteOff (ch, pitch), offset);
        }
    }
}

void writeI24LE (uint8_t* dst, int32_t v) noexcept
{
    dst[0] = (uint8_t) (v & 0xff);
    dst[1] = (uint8_t) ((v >> 8) & 0xff);
    dst[2] = (uint8_t) ((v >> 16) & 0xff);
}

void writeWavPcm24 (const juce::AudioBuffer<float>& buffer, double sampleRate, juce::MemoryBlock& out)
{
    const uint32_t numChannels = 2;
    const uint32_t numFrames = (uint32_t) juce::jmax (0, buffer.getNumSamples());
    const uint32_t sr = (uint32_t) juce::jlimit (8000.0, 192000.0, sampleRate);
    const uint16_t bitsPerSample = 24;
    const uint16_t blockAlign = (uint16_t) (numChannels * (bitsPerSample / 8));
    const uint32_t dataSize = numFrames * blockAlign;
    const uint32_t totalSize = 44u + dataSize;

    out.setSize (totalSize, false);
    auto* bytes = static_cast<uint8_t*> (out.getData());

    bytes[0] = 'R'; bytes[1] = 'I'; bytes[2] = 'F'; bytes[3] = 'F';
    writeU32LE (bytes + 4, 36u + dataSize);
    bytes[8] = 'W'; bytes[9] = 'A'; bytes[10] = 'V'; bytes[11] = 'E';
    bytes[12] = 'f'; bytes[13] = 'm'; bytes[14] = 't'; bytes[15] = ' ';
    writeU32LE (bytes + 16, 16u);
    writeU16LE (bytes + 20, 1u); // Standard PCM
    writeU16LE (bytes + 22, (uint16_t) numChannels);
    writeU32LE (bytes + 24, sr);
    writeU32LE (bytes + 28, sr * blockAlign);
    writeU16LE (bytes + 32, blockAlign);
    writeU16LE (bytes + 34, bitsPerSample);
    bytes[36] = 'd'; bytes[37] = 'a'; bytes[38] = 't'; bytes[39] = 'a';
    writeU32LE (bytes + 40, dataSize);

    const float* ch0 = buffer.getNumChannels() > 0 ? buffer.getReadPointer (0) : nullptr;
    const float* ch1 = buffer.getNumChannels() > 1 ? buffer.getReadPointer (1) : ch0;

    uint8_t* dst = bytes + 44;
    for (uint32_t i = 0; i < numFrames; ++i)
    {
        const float l = juce::jlimit (-1.0f, 1.0f, softLimitSample (ch0 != nullptr ? ch0[i] : 0.0f));
        const float r = juce::jlimit (-1.0f, 1.0f, softLimitSample (ch1 != nullptr ? ch1[i] : 0.0f));
        const int32_t il = juce::jlimit (-8388608, 8388607, (int32_t) std::lrint ((double) l * 8388607.0));
        const int32_t ir = juce::jlimit (-8388608, 8388607, (int32_t) std::lrint ((double) r * 8388607.0));
        writeI24LE (dst, il);
        writeI24LE (dst + 3, ir);
        dst += 6;
    }
}
} // namespace

//==============================================================================
// Slim studio control bar rendered at the top of every floating VST3 window
//==============================================================================
class PluginEditorWindow::ToolbarComponent : public juce::Component
{
public:
    ToolbarComponent (PluginEditorWindow& ownerRef)
        : owner (ownerRef)
    {
        keysButton.setButtonText ("Keys -> MIDI");
        keysButton.setClickingTogglesState (true);
        keysButton.setToggleState (true, juce::dontSendNotification);
        keysButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff1c2029));
        keysButton.setColour (juce::TextButton::buttonOnColourId, juce::Colour (0xff4f2d4c));
        keysButton.setColour (juce::TextButton::textColourOffId, juce::Colour (0xff9aa2b1));
        keysButton.setColour (juce::TextButton::textColourOnId, juce::Colour (0xfff5d0ee));
        keysButton.setTooltip ("Play this VST directly with your computer keyboard (turn off when typing preset names)");
        keysButton.onClick = [this]() {
            owner.setKeysToMidiEnabled (keysButton.getToggleState());
        };
        addAndMakeVisible (keysButton);

        octDownButton.setButtonText ("-");
        octDownButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff1c2029));
        octDownButton.setColour (juce::TextButton::textColourOffId, juce::Colour (0xffeceef2));
        octDownButton.onClick = [this]() {
            owner.shiftOctave (-1);
            updateOctaveLabel();
        };
        addAndMakeVisible (octDownButton);

        octUpButton.setButtonText ("+");
        octUpButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff1c2029));
        octUpButton.setColour (juce::TextButton::textColourOffId, juce::Colour (0xffeceef2));
        octUpButton.onClick = [this]() {
            owner.shiftOctave (1);
            updateOctaveLabel();
        };
        addAndMakeVisible (octUpButton);

        octaveLabel.setJustificationType (juce::Justification::centred);
        octaveLabel.setColour (juce::Label::textColourId, juce::Colour (0xffeceef2));
        octaveLabel.setFont (juce::FontOptions (11.5f));
        updateOctaveLabel();
        addAndMakeVisible (octaveLabel);

        pinButton.setButtonText ("Pin");
        pinButton.setClickingTogglesState (true);
        pinButton.setToggleState (true, juce::dontSendNotification);
        pinButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff1c2029));
        pinButton.setColour (juce::TextButton::buttonOnColourId, juce::Colour (0xff273d36));
        pinButton.setColour (juce::TextButton::textColourOffId, juce::Colour (0xff9aa2b1));
        pinButton.setColour (juce::TextButton::textColourOnId, juce::Colour (0xff7fd1b0));
        pinButton.setTooltip ("Keep plugin window floating above DompicSTUDIO");
        pinButton.onClick = [this]() {
            owner.setPinnedOnTop (pinButton.getToggleState());
        };
        addAndMakeVisible (pinButton);

        panicButton.setButtonText ("Panic");
        panicButton.setColour (juce::TextButton::buttonColourId, juce::Colour (0xff1c2029));
        panicButton.setColour (juce::TextButton::textColourOffId, juce::Colour (0xfffca5a5));
        panicButton.setTooltip ("All Notes Off");
        panicButton.onClick = [this]() {
            owner.releaseHeldKeys();
            if (owner.panicCallback)
                owner.panicCallback();
        };
        addAndMakeVisible (panicButton);

        hintLabel.setText ("Z-M / Q-P plays synth", juce::dontSendNotification);
        hintLabel.setColour (juce::Label::textColourId, juce::Colour (0xff6b7382));
        hintLabel.setFont (juce::FontOptions (11.0f));
        addAndMakeVisible (hintLabel);
    }

    void updateOctaveLabel()
    {
        const int oct = owner.baseOctave.load();
        octaveLabel.setText ("C" + juce::String (oct), juce::dontSendNotification);
    }

    void paint (juce::Graphics& g) override
    {
        g.fillAll (juce::Colour (0xff14171d));
        g.setColour (juce::Colour (0xff2b303a));
        g.drawHorizontalLine (getHeight() - 1, 0.0f, (float) getWidth());
    }

    void resized() override
    {
        auto area = getLocalBounds().reduced (6, 4);
        keysButton.setBounds (area.removeFromLeft (92));
        area.removeFromLeft (8);
        octDownButton.setBounds (area.removeFromLeft (24));
        octaveLabel.setBounds (area.removeFromLeft (30));
        octUpButton.setBounds (area.removeFromLeft (24));
        area.removeFromLeft (10);

        panicButton.setBounds (area.removeFromRight (52));
        area.removeFromRight (6);
        pinButton.setBounds (area.removeFromRight (44));
        area.removeFromRight (8);

        hintLabel.setBounds (area);
    }

private:
    PluginEditorWindow& owner;
    juce::TextButton keysButton;
    juce::TextButton octDownButton;
    juce::TextButton octUpButton;
    juce::Label octaveLabel;
    juce::TextButton pinButton;
    juce::TextButton panicButton;
    juce::Label hintLabel;
};

class PluginEditorWindow::ContainerComponent : public juce::Component
{
public:
    ContainerComponent (PluginEditorWindow& owner, std::unique_ptr<juce::AudioProcessorEditor> ed)
        : toolbar (owner), editor (std::move (ed))
    {
        addAndMakeVisible (toolbar);
        addAndMakeVisible (*editor);
        const int w = juce::jmax (420, editor->getWidth());
        const int h = juce::jmax (240, editor->getHeight());
        setSize (w, h + kToolbarHeight);
    }

    void resized() override
    {
        auto bounds = getLocalBounds();
        toolbar.setBounds (bounds.removeFromTop (kToolbarHeight));
        if (editor != nullptr)
            editor->setBounds (bounds);
    }

private:
    ToolbarComponent toolbar;
    std::unique_ptr<juce::AudioProcessorEditor> editor;
};

//==============================================================================
PluginEditorWindow::PluginEditorWindow (const juce::String& title,
                                        std::unique_ptr<juce::AudioProcessorEditor> editor,
                                        MidiCallback onMidi,
                                        PanicCallback onPanic,
                                        SaveStateCallback onSaveState)
    : DocumentWindow (title,
                      juce::Colour (0xff14171d),
                      juce::DocumentWindow::allButtons),
      midiCallback (std::move (onMidi)),
      panicCallback (std::move (onPanic)),
      saveStateCallback (std::move (onSaveState))
{
    const bool pluginResizable = editor != nullptr && editor->isResizable();
    auto container = std::make_unique<ContainerComponent> (*this, std::move (editor));

    setUsingNativeTitleBar (true);
    setContentOwned (container.release(), true);
    setResizable (pluginResizable, pluginResizable);
    setAlwaysOnTop (true);
    setDropShadowEnabled (true);
    setWantsKeyboardFocus (true);

    // Reasonable initial placement centered on primary display
    centreWithSize (getWidth(), getHeight());
    if (auto* display = juce::Desktop::getInstance().getDisplays().getPrimaryDisplay())
    {
        const auto area = display->userArea;
        const int maxW = juce::jmax (480, area.getWidth() - 80);
        const int maxH = juce::jmax (320, area.getHeight() - 80);
        if (getWidth() > maxW || getHeight() > maxH)
            setSize (juce::jmin (getWidth(), maxW), juce::jmin (getHeight(), maxH));
        centreWithSize (getWidth(), getHeight());
    }

    startTimerHz (90);
}

PluginEditorWindow::~PluginEditorWindow()
{
    stopTimer();
    releaseHeldKeys();
}

void PluginEditorWindow::closeButtonPressed()
{
    releaseHeldKeys();
    if (saveStateCallback)
        saveStateCallback();
    setVisible (false);
}

void PluginEditorWindow::activeWindowStatusChanged()
{
    if (! isActiveWindow())
    {
        releaseHeldKeys();
    }
}

void PluginEditorWindow::bringEditorToFront()
{
    setVisible (true);
    if (isMinimised())
        setMinimised (false);
    toFront (true);
}

void PluginEditorWindow::releaseHeldKeys()
{
    if (heldKeyToMidi.empty())
        return;
    for (const auto& [_, midi] : heldKeyToMidi)
    {
        if (midiCallback)
            midiCallback (midi, 0, false);
    }
    heldKeyToMidi.clear();
}

void PluginEditorWindow::setKeysToMidiEnabled (bool enabled)
{
    keysToMidiEnabled.store (enabled);
    if (! enabled)
        releaseHeldKeys();
}

void PluginEditorWindow::setPinnedOnTop (bool pinned)
{
    pinnedOnTop.store (pinned);
    setAlwaysOnTop (pinned);
}

void PluginEditorWindow::shiftOctave (int delta)
{
    releaseHeldKeys();
    const int next = juce::jlimit (1, 5, baseOctave.load() + delta);
    baseOctave.store (next);
}

void PluginEditorWindow::timerCallback()
{
    const bool activeNow = isVisible()
                           && ! isMinimised()
                           && keysToMidiEnabled.load()
                           && isActiveWindow();

    if (! activeNow)
    {
        if (wasActive || ! heldKeyToMidi.empty())
            releaseHeldKeys();
        wasActive = false;
        return;
    }

    wasActive = true;

    // Never steal OS shortcuts (Ctrl+S, Alt+Tab, etc.)
    const auto mods = juce::ModifierKeys::getCurrentModifiersRealtime();
    if (mods.isCtrlDown() || mods.isAltDown() || mods.isCommandDown())
    {
        releaseHeldKeys();
        return;
    }

    const int startMidi = (baseOctave.load() + 1) * 12;
    for (const auto& m : getKeyMappings())
    {
        const bool down = juce::KeyPress::isKeyCurrentlyDown (m.keyCode);
        const auto it = heldKeyToMidi.find (m.keyCode);
        if (down && it == heldKeyToMidi.end())
        {
            const int note = juce::jlimit (0, 127, startMidi + m.offset);
            heldKeyToMidi[m.keyCode] = note;
            if (midiCallback)
                midiCallback (note, 108, true);
        }
        else if (! down && it != heldKeyToMidi.end())
        {
            const int note = it->second;
            heldKeyToMidi.erase (it);
            if (midiCallback)
                midiCallback (note, 0, false);
        }
    }
}

//==============================================================================
// VstHostEngine
//==============================================================================
VstHostEngine::VstHostEngine()
{
    dueMidiScratch.reserve (512);
    audioBlockMidi.ensureSize (4096);
    formatManager.addDefaultFormats();

   #if JUCE_WINDOWS
    // Shared-mode WASAPI coexists cleanly with Web Audio (Sampler / Sound Tracks)
    deviceManager.setCurrentAudioDeviceType ("Windows Audio", true);
   #endif

    auto err = deviceManager.initialiseWithDefaultDevices (0, 2);
    if (err.isNotEmpty())
    {
        juce::Logger::writeToLog ("Audio device init warning: " + err);
    }

    // Select clean 48kHz / 960–1440 sample buffer (~20-30ms) so heavy synths like Vital never underrun on Windows
    if (auto* dev = deviceManager.getCurrentAudioDevice())
    {
        juce::AudioDeviceManager::AudioDeviceSetup setup;
        deviceManager.getAudioDeviceSetup (setup);
        auto rates = dev->getAvailableSampleRates();
        if (rates.contains (48000.0))
            setup.sampleRate = 48000.0;
        else if (rates.contains (44100.0))
            setup.sampleRate = 44100.0;

        auto sizes = dev->getAvailableBufferSizes();
        int bestGe960 = std::numeric_limits<int>::max();
        int maxAvail = 0;
        for (int s : sizes)
        {
            maxAvail = juce::jmax (maxAvail, s);
            if (s >= 960 && s <= 2048 && s < bestGe960)
                bestGe960 = s;
        }
        if (bestGe960 <= 2048)
            setup.bufferSize = bestGe960;
        else if (maxAvail > 0)
            setup.bufferSize = juce::jmin (maxAvail, 2048);

        deviceManager.setAudioDeviceSetup (setup, true);
        if (auto* updatedDev = deviceManager.getCurrentAudioDevice())
        {
            currentSampleRate.store (updatedDev->getCurrentSampleRate());
            currentBlockSize.store (updatedDev->getCurrentBufferSizeSamples());
        }
    }

    deviceManager.addAudioCallback (this);
}

VstHostEngine::~VstHostEngine()
{
    deviceManager.removeAudioCallback (this);
    saveAllTrackStates();
    clearAllTracks();
}

juce::String VstHostEngine::getAudioDeviceName() const
{
    if (auto* dev = deviceManager.getCurrentAudioDevice())
        return dev->getName();
    return "Default Audio Output";
}

std::vector<ScannedPluginInfo> VstHostEngine::scanStandardVst3Folders()
{
    std::vector<ScannedPluginInfo> results;
    juce::StringArray searchDirs;

   #if JUCE_WINDOWS
    searchDirs.add ("C:\\Program Files\\Common Files\\VST3");
    auto localAppData = juce::SystemStats::getEnvironmentVariable ("LOCALAPPDATA", {});
    if (localAppData.isNotEmpty())
        searchDirs.add (localAppData + "\\Programs\\Common\\VST3");
   #elif JUCE_MAC
    searchDirs.add ("/Library/Audio/Plug-Ins/VST3");
    searchDirs.add ("~/Library/Audio/Plug-Ins/VST3");
   #else
    searchDirs.add ("~/.vst3");
    searchDirs.add ("/usr/lib/vst3");
   #endif

    juce::VST3PluginFormat vst3Format;
    for (const auto& dirPath : searchDirs)
    {
        juce::File dir (dirPath);
        if (! dir.isDirectory())
            continue;

        juce::Array<juce::File> foundBundles;
        dir.findChildFiles (foundBundles, juce::File::findFilesAndDirectories, true, "*.vst3");

        for (const auto& file : foundBundles)
        {
            try
            {
                juce::OwnedArray<juce::PluginDescription> descs;
                vst3Format.findAllTypesForFile (descs, file.getFullPathName());
                for (auto* desc : descs)
                {
                    if (desc != nullptr)
                    {
                        knownPlugins.addType (*desc);
                        results.push_back ({
                            desc->name,
                            desc->manufacturerName,
                            desc->fileOrIdentifier,
                            desc->category
                        });
                    }
                }
            }
            catch (...)
            {
                juce::Logger::writeToLog ("Skipped VST3 bundle during scan: " + file.getFullPathName());
            }
        }
    }

    return results;
}

std::vector<LoadedTrackInfo> VstHostEngine::getLoadedTracks() const
{
    std::vector<LoadedTrackInfo> list;
    const juce::ScopedReadLock sl (tracksLock);
    for (const auto& [id, slot] : tracks)
    {
        if (slot->instance != nullptr)
        {
            list.push_back ({
                id,
                slot->instance->getName(),
                slot->pluginPath,
                slot->editorWindow != nullptr && slot->editorWindow->isVisible()
            });
        }
    }
    return list;
}

bool VstHostEngine::loadPluginOnTrack (const juce::String& trackId,
                                       const juce::String& pluginPath,
                                       const juce::String& projectId,
                                       juce::String& pluginNameOut,
                                       bool& stateRestoredOut,
                                       juce::String& errorOut)
{
    stateRestoredOut = false;
    if (trackId.isEmpty() || pluginPath.isEmpty())
    {
        errorOut = "Missing trackId or plugin path.";
        return false;
    }

    // Reuse already-loaded identical plugin on this track for the same project
    {
        const juce::ScopedReadLock sl (tracksLock);
        auto existing = tracks.find (trackId);
        if (existing != tracks.end()
            && existing->second->instance != nullptr
            && existing->second->pluginPath.equalsIgnoreCase (pluginPath)
            && (projectId.isEmpty() || existing->second->projectId == projectId))
        {
            pluginNameOut = existing->second->instance->getName();
            return true;
        }
    }

    if (! juce::File (pluginPath).exists())
    {
        errorOut = "VST3 file not found on disk: " + pluginPath;
        return false;
    }

    try
    {
        juce::VST3PluginFormat vst3Format;
        juce::OwnedArray<juce::PluginDescription> descs;
        vst3Format.findAllTypesForFile (descs, pluginPath);

        if (descs.isEmpty())
        {
            errorOut = "No VST3 plugin descriptor found at: " + pluginPath;
            return false;
        }

        double sr = currentSampleRate.load();
        int bs = currentBlockSize.load();
        if (auto* dev = deviceManager.getCurrentAudioDevice())
        {
            sr = dev->getCurrentSampleRate();
            bs = dev->getCurrentBufferSizeSamples();
            currentSampleRate.store (sr);
            currentBlockSize.store (bs);
        }

        auto instance = formatManager.createPluginInstance (*descs[0], sr, bs, errorOut);
        if (instance == nullptr)
        {
            if (errorOut.isEmpty())
                errorOut = "Failed to instantiate VST3 plugin.";
            return false;
        }

        // Configure main stereo output bus cleanly without extraneous sidechain/aux buses
        juce::AudioProcessor::BusesLayout layout;
        layout.outputBuses.clear();
        if (instance->getBusCount (false) > 0)
            layout.outputBuses.add (juce::AudioChannelSet::stereo());
        for (int i = 1; i < instance->getBusCount (false); ++i)
            layout.outputBuses.add (juce::AudioChannelSet::disabled());
        layout.inputBuses.clear();
        for (int i = 0; i < instance->getBusCount (true); ++i)
            layout.inputBuses.add (juce::AudioChannelSet::disabled());

        if (! instance->setBusesLayout (layout))
        {
            instance->enableAllBuses();
        }

        instance->setPlayHead (&playHead);
        instance->setNonRealtime (false);
        instance->setRateAndBufferSizeDetails (sr, bs);
        instance->prepareToPlay (sr, bs);

        // Restore saved plugin preset/patch BEFORE inserting into tracks or opening editor UI
        if (projectId.isNotEmpty())
        {
            auto stateFile = getStateFileForTrack (projectId, trackId);
            stateRestoredOut = restoreInstanceStateFromFile (*instance, stateFile);
        }

        const int procChannels = juce::jmax (2, juce::jmax (instance->getTotalNumInputChannels(), instance->getTotalNumOutputChannels()));
        auto slot = std::make_unique<TrackSlot>();
        slot->trackId = trackId;
        slot->projectId = projectId;
        slot->pluginPath = pluginPath;
        pluginNameOut = instance->getName();
        slot->instance = std::move (instance);
        slot->tempBuffer.setSize (procChannels, juce::jmax (4096, bs * 2));
        slot->tempBuffer.clear();
        slot->scheduledMidi.reserve (256);
        slot->sequenceEvents.reserve (512);

        const juce::ScopedWriteLock sl (tracksLock);
        tracks[trackId] = std::move (slot);
        return true;
    }
    catch (...)
    {
        errorOut = "Unexpected error while loading VST3 plugin: " + pluginPath;
        return false;
    }
}

bool VstHostEngine::saveTrackState (const juce::String& trackId,
                                    const juce::String& projectIdOverride,
                                    int& bytesWrittenOut)
{
    bytesWrittenOut = 0;
    // Called on MessageManager where tracks map is never mutated concurrently.
    // Avoid holding tracksLock during getStateInformation / disk I/O so audio & MIDI never stall!
    auto it = tracks.find (trackId);
    if (it == tracks.end() || it->second->instance == nullptr)
        return false;

    auto& slot = *it->second;
    const juce::String pid = projectIdOverride.isNotEmpty() ? projectIdOverride : slot.projectId;
    if (pid.isEmpty())
        return false;

    slot.projectId = pid;
    return writeInstanceStateToFile (*slot.instance, getStateFileForTrack (pid, trackId), bytesWrittenOut);
}

int VstHostEngine::saveAllTrackStates (const juce::String& projectIdOverride)
{
    int savedCount = 0;
    // Called on MessageManager where tracks map is never mutated concurrently.
    // Avoid holding tracksLock during slow plugin serialization & disk I/O.
    for (auto& [trackId, slot] : tracks)
    {
        if (slot->instance == nullptr)
            continue;
        const juce::String pid = projectIdOverride.isNotEmpty() ? projectIdOverride : slot->projectId;
        if (pid.isEmpty())
            continue;
        slot->projectId = pid;
        int bytes = 0;
        if (writeInstanceStateToFile (*slot->instance, getStateFileForTrack (pid, trackId), bytes))
            ++savedCount;
    }
    return savedCount;
}

bool VstHostEngine::deleteTrackState (const juce::String& projectId, const juce::String& trackId)
{
    if (projectId.isEmpty() || trackId.isEmpty())
        return false;
    auto file = getStateFileForTrack (projectId, trackId);
    if (file.existsAsFile())
        return file.deleteFile();
    return true;
}

void VstHostEngine::removePluginOnTrack (const juce::String& trackId)
{
    const juce::ScopedWriteLock sl (tracksLock);
    tracks.erase (trackId);
}

void VstHostEngine::clearAllTracks()
{
    const juce::ScopedWriteLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        if (slot->editorWindow != nullptr)
        {
            slot->editorWindow->releaseHeldKeys();
            slot->editorWindow->setVisible (false);
        }
    }
    tracks.clear();
}

bool VstHostEngine::openEditorForTrack (const juce::String& trackId)
{
    const juce::ScopedReadLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end() || it->second->instance == nullptr)
        return false;

    auto& slot = *it->second;
    if (slot.editorWindow == nullptr && slot.instance->hasEditor())
    {
        if (auto* rawEditor = slot.instance->createEditorIfNeeded())
        {
            std::unique_ptr<juce::AudioProcessorEditor> editor (rawEditor);
            const juce::String idCopy = trackId;
            slot.editorWindow = std::make_unique<PluginEditorWindow> (
                slot.instance->getName() + " - DompicSTUDIO",
                std::move (editor),
                [this, idCopy] (int note, int velocity, bool isNoteOn) {
                    pushMidiNote (idCopy, note, velocity, isNoteOn, 1);
                },
                [this, idCopy]() {
                    allNotesOff (idCopy);
                },
                [this, idCopy]() {
                    int bytes = 0;
                    saveTrackState (idCopy, {}, bytes);
                });

            if (slot.lastWindowPos.x >= 0 && slot.lastWindowPos.y >= 0)
                slot.editorWindow->setTopLeftPosition (slot.lastWindowPos);
        }
    }

    if (slot.editorWindow == nullptr)
        return false;

    slot.editorWindow->bringEditorToFront();
    return true;
}

bool VstHostEngine::closeEditorForTrack (const juce::String& trackId)
{
    juce::AudioPluginInstance* instanceToSave = nullptr;
    juce::String pidToSave;
    {
        const juce::ScopedReadLock sl (tracksLock);
        auto it = tracks.find (trackId);
        if (it == tracks.end())
            return false;

        if (it->second->editorWindow != nullptr)
        {
            it->second->lastWindowPos = it->second->editorWindow->getPosition();
            it->second->editorWindow->releaseHeldKeys();
            it->second->editorWindow->setVisible (false);
        }
        instanceToSave = it->second->instance.get();
        pidToSave = it->second->projectId;
    }
    if (instanceToSave != nullptr && pidToSave.isNotEmpty())
    {
        int bytes = 0;
        writeInstanceStateToFile (*instanceToSave, getStateFileForTrack (pidToSave, trackId), bytes);
    }
    return true;
}

bool VstHostEngine::syncEmbeddedEditor (const juce::String& trackId,
                                        int /*x*/,
                                        int /*y*/,
                                        int /*width*/,
                                        int /*height*/,
                                        bool visible)
{
    // Legacy route kept compatible: opens/closes the movable floating plugin window
    if (visible)
        return openEditorForTrack (trackId);
    return closeEditorForTrack (trackId);
}

void VstHostEngine::hideAllEditors()
{
    struct PendingSave { juce::AudioPluginInstance* instance; juce::String projectId; juce::String trackId; };
    std::vector<PendingSave> saves;
    {
        const juce::ScopedReadLock sl (tracksLock);
        for (auto& [trackId, slot] : tracks)
        {
            if (slot->editorWindow != nullptr)
            {
                slot->lastWindowPos = slot->editorWindow->getPosition();
                slot->editorWindow->releaseHeldKeys();
                slot->editorWindow->setVisible (false);
            }
            if (slot->instance != nullptr && slot->projectId.isNotEmpty())
                saves.push_back ({ slot->instance.get(), slot->projectId, trackId });
        }
    }
    for (const auto& s : saves)
    {
        int bytes = 0;
        writeInstanceStateToFile (*s.instance, getStateFileForTrack (s.projectId, s.trackId), bytes);
    }
}

void VstHostEngine::allNotesOff (const juce::String& trackId)
{
    const juce::ScopedReadLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end())
        return;

    const juce::ScopedLock ml (it->second->midiLock);
    emitAllNotesOffLocked (*it->second);
}

void VstHostEngine::allNotesOffAll()
{
    const juce::ScopedReadLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        const juce::ScopedLock ml (slot->midiLock);
        emitAllNotesOffLocked (*slot);
    }
}

void VstHostEngine::setTrackVolume (const juce::String& trackId, float volume, bool muted)
{
    const juce::ScopedReadLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end())
        return;

    it->second->volume.store (juce::jlimit (0.0f, 1.5f, volume));
    it->second->muted.store (muted);
}

void VstHostEngine::pushMidiNote (const juce::String& trackId,
                                  int note,
                                  int velocity,
                                  bool isNoteOn,
                                  int channel,
                                  double delayMs)
{
    const juce::ScopedReadLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end())
        return;

    const int safeNote = juce::jlimit (0, 127, note);
    const int safeChan = juce::jlimit (1, 16, channel);
    const int safeVel = juce::jlimit (1, 127, velocity);
    const int noteKey = (safeChan << 8) | safeNote;

    const juce::ScopedLock ml (it->second->midiLock);
    if (delayMs > 0.5)
    {
        const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
        const int64_t countdown = (int64_t) std::llround (delayMs * 0.001 * sr);
        it->second->scheduledMidi.push_back ({
            juce::jmax<int64_t> (0, countdown),
            safeChan,
            safeNote,
            safeVel,
            isNoteOn
        });
        return;
    }

    if (isNoteOn)
    {
        // Cleanly cut any still-active voice on the exact same pitch before re-triggering
        int onSamplePos = 0;
        if (it->second->activeNotes.count (noteKey) > 0)
        {
            it->second->pendingMidi.addEvent (juce::MidiMessage::noteOff (safeChan, safeNote), 0);
            onSamplePos = 1;
        }
        it->second->activeNotes.insert (noteKey);
        it->second->pendingMidi.addEvent (
            juce::MidiMessage::noteOn (safeChan, safeNote, (juce::uint8) safeVel), onSamplePos);
    }
    else
    {
        it->second->activeNotes.erase (noteKey);
        it->second->pendingMidi.addEvent (juce::MidiMessage::noteOff (safeChan, safeNote), 0);
    }
}

void VstHostEngine::setTransport (bool playing, double bpm, double positionBeats)
{
    setTransportExtended (
        playing,
        bpm,
        positionBeats,
        transportLoopEnabled.load(),
        transportLoopStartBeat.load(),
        transportLoopEndBeat.load());
}

void VstHostEngine::setTransportExtended (bool playing,
                                          double bpm,
                                          double positionBeats,
                                          bool loopEnabled,
                                          double loopStartBeat,
                                          double loopEndBeat)
{
    const double safeBpm = juce::jlimit (40.0, 240.0, bpm);
    const double safeBeats = juce::jmax (0.0, positionBeats);
    const double safeLoopStart = juce::jmax (0.0, loopStartBeat);
    const double safeLoopEnd = juce::jmax (safeLoopStart + 0.25, loopEndBeat);
    const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
    const int64_t samples = (int64_t) std::llround ((safeBeats * 60.0 / safeBpm) * sr);

    const bool prevPlaying = transportPlaying.load();
    const double prevBeats = transportBeats.load();
    const bool jumped = std::abs (prevBeats - safeBeats) > 0.08;

    transportLoopEnabled.store (loopEnabled);
    transportLoopStartBeat.store (safeLoopStart);
    transportLoopEndBeat.store (safeLoopEnd);
    transportBpm.store (safeBpm);

    if (! playing || ! prevPlaying || jumped)
    {
        transportBeats.store (safeBeats);
        transportSamples.store (juce::jmax<int64_t> (0, samples));

        const juce::ScopedReadLock sl (tracksLock);
        for (auto& [_, slot] : tracks)
        {
            const juce::ScopedLock ml (slot->midiLock);
            slot->sequenceNeedsNoteFlush = true;
            if (! playing)
                emitAllNotesOffLocked (*slot);
        }
    }

    transportPlaying.store (playing);
}

void VstHostEngine::syncTrackSequences (const std::vector<TrackSequenceData>& sequences)
{
    const juce::ScopedReadLock sl (tracksLock);
    std::set<juce::String> providedTrackIds;

    for (const auto& seq : sequences)
    {
        providedTrackIds.insert (seq.trackId);
        auto it = tracks.find (seq.trackId);
        if (it == tracks.end())
            continue;

        std::vector<OfflineNoteEvent> sorted = seq.events;
        std::sort (sorted.begin(), sorted.end(), [] (const OfflineNoteEvent& a, const OfflineNoteEvent& b) {
            if (std::abs (a.beat - b.beat) > 1e-7)
                return a.beat < b.beat;
            if (a.isNoteOn != b.isNoteOn)
                return ! a.isNoteOn && b.isNoteOn;
            return a.pitch < b.pitch;
        });

        const juce::ScopedLock ml (it->second->midiLock);
        it->second->sequenceEvents = std::move (sorted);
        it->second->sequenceNeedsNoteFlush = true;
    }

    // Clear sequences on VST tracks not present in the sync list
    for (auto& [trackId, slot] : tracks)
    {
        if (providedTrackIds.count (trackId) == 0)
        {
            const juce::ScopedLock ml (slot->midiLock);
            if (! slot->sequenceEvents.empty() || ! slot->activeSeqNotes.empty())
            {
                slot->sequenceEvents.clear();
                slot->sequenceNeedsNoteFlush = true;
            }
        }
    }
}

bool VstHostEngine::renderTrackOffline (const juce::String& trackId,
                                        double bpm,
                                        double durationSec,
                                        const std::vector<OfflineNoteEvent>& events,
                                        juce::MemoryBlock& wavBytesOut,
                                        double& sampleRateOut,
                                        juce::String& errorOut)
{
    wavBytesOut.reset();
    sampleRateOut = 48000.0;

    // Called on MessageManager where tracks map is never mutated concurrently.
    auto it = tracks.find (trackId);
    if (it == tracks.end() || it->second->instance == nullptr)
    {
        errorOut = "No VST3 plugin is loaded on this track.";
        return false;
    }

    auto& slot = *it->second;
    auto* instance = slot.instance.get();

    const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
    const int prevBs = currentBlockSize.load() > 0 ? currentBlockSize.load() : 960;
    const int blockSize = juce::jlimit (64, 1024, prevBs);
    const double safeBpm = juce::jlimit (40.0, 240.0, bpm);
    const double safeDuration = juce::jlimit (0.5, 300.0, durationSec);
    const int totalSamples = (int) juce::jlimit<int64_t> (
        1,
        (int64_t) std::ceil (300.0 * 192000.0),
        (int64_t) std::ceil (safeDuration * sr));

    // Pause live audio callback cleanly so we have exclusive access to slot.instance
    offlineRendering.store (true, std::memory_order_release);
    for (int i = 0; i < 150 && activeAudioCallbacks.load (std::memory_order_acquire) > 0; ++i)
        juce::Thread::sleep (1);

    if (activeAudioCallbacks.load (std::memory_order_acquire) > 0)
    {
        offlineRendering.store (false, std::memory_order_release);
        errorOut = "Audio engine was busy. Please try exporting again.";
        return false;
    }

    class OfflinePlayHead : public juce::AudioPlayHead
    {
    public:
        bool playing = false;
        double bpm = 120.0;
        double sampleRate = 48000.0;
        int64_t samplePos = 0;

        juce::Optional<PositionInfo> getPosition() const override
        {
            PositionInfo info;
            const double beats = ((double) samplePos / sampleRate) * (bpm / 60.0);
            info.setIsPlaying (playing);
            info.setBpm (bpm);
            info.setPpqPosition (juce::jmax (0.0, beats));
            info.setPpqPositionOfLastBarStart (std::floor (juce::jmax (0.0, beats) / 4.0) * 4.0);
            info.setTimeInSamples (samplePos);
            info.setTimeInSeconds ((double) samplePos / sampleRate);
            info.setTimeSignature (TimeSignature { 4, 4 });
            return info;
        }
    };

    OfflinePlayHead offlinePlayHead;
    offlinePlayHead.bpm = safeBpm;
    offlinePlayHead.sampleRate = sr;
    offlinePlayHead.samplePos = 0;
    offlinePlayHead.playing = false;

    struct RenderRestoreGuard
    {
        VstHostEngine& engine;
        TrackSlot& slot;
        juce::AudioPluginInstance* inst;
        double sr;
        int prevBs;
        ~RenderRestoreGuard()
        {
            try
            {
                const juce::ScopedLock ml (slot.midiLock);
                slot.pendingMidi.clear();
                slot.scheduledMidi.clear();
                slot.activeNotes.clear();
                slot.activeSeqNotes.clear();
            }
            catch (...) {}

            if (inst != nullptr)
            {
                try
                {
                    inst->setNonRealtime (false);
                    inst->setPlayHead (&engine.playHead);
                    inst->setRateAndBufferSizeDetails (sr, prevBs);
                    inst->prepareToPlay (sr, prevBs);
                }
                catch (...) {}
            }
            engine.offlineRendering.store (false, std::memory_order_release);
        }
    } guard { *this, slot, instance, sr, prevBs };

    try
    {
        juce::ScopedNoDenormals noDenormals;

        // Notify plugin of non-realtime bounce BEFORE prepareToPlay so Vital enables highest-quality rendering
        instance->setPlayHead (&offlinePlayHead);
        instance->setNonRealtime (true);
        instance->setRateAndBufferSizeDetails (sr, blockSize);
        instance->prepareToPlay (sr, blockSize);

        const int procChannels = juce::jmax (
            2,
            juce::jmax (instance->getTotalNumInputChannels(), instance->getTotalNumOutputChannels()));
        juce::AudioBuffer<float> procBuffer (procChannels, blockSize);
        juce::AudioBuffer<float> outBuffer (2, totalSamples);
        outBuffer.clear();

        // Flush any lingering voices or reverb/delay tails from live playback
        juce::MidiBuffer midi;
        {
            const juce::ScopedLock ml (slot.midiLock);
            for (int key : slot.activeNotes)
            {
                const int ch = juce::jlimit (1, 16, (key >> 8) & 0xff);
                const int pitch = juce::jlimit (0, 127, key & 0xff);
                midi.addEvent (juce::MidiMessage::noteOff (ch, pitch), 0);
            }
            slot.activeNotes.clear();
            slot.pendingMidi.clear();
            slot.scheduledMidi.clear();
        }
        for (int ch = 1; ch <= 16; ++ch)
        {
            midi.addEvent (juce::MidiMessage::controllerEvent (ch, 64, 0), 0);
            midi.addEvent (juce::MidiMessage::allNotesOff (ch), 0);
            midi.addEvent (juce::MidiMessage::allSoundOff (ch), 0);
        }
        for (int i = 0; i < 4; ++i)
        {
            procBuffer.clear();
            instance->processBlock (procBuffer, midi);
            midi.clear();
        }
        instance->reset();

        // Build strictly sorted sample-accurate event list (noteOff before noteOn at identical sample)
        struct SampleEvent
        {
            int64_t samplePos;
            int channel;
            int pitch;
            int velocity;
            bool isNoteOn;
        };
        std::vector<SampleEvent> sorted;
        sorted.reserve (events.size());
        const double samplesPerBeat = (60.0 / safeBpm) * sr;
        for (const auto& ev : events)
        {
            const int64_t sp = juce::jmax<int64_t> (0, (int64_t) std::llround (juce::jmax (0.0, ev.beat) * samplesPerBeat));
            if (sp >= totalSamples)
                continue;
            sorted.push_back ({
                sp,
                juce::jlimit (1, 16, ev.channel),
                juce::jlimit (0, 127, ev.pitch),
                juce::jlimit (1, 127, ev.velocity),
                ev.isNoteOn
            });
        }
        std::sort (sorted.begin(), sorted.end(), [] (const SampleEvent& a, const SampleEvent& b) {
            if (a.samplePos != b.samplePos)
                return a.samplePos < b.samplePos;
            if (a.isNoteOn != b.isNoteOn)
                return ! a.isNoteOn && b.isNoteOn;
            return a.pitch < b.pitch;
        });

        offlinePlayHead.playing = true;
        std::set<int> activeOfflineNotes;
        size_t evIdx = 0;

        for (int pos = 0; pos < totalSamples; pos += blockSize)
        {
            const int thisBlock = juce::jmin (blockSize, totalSamples - pos);
            offlinePlayHead.samplePos = pos;
            midi.clear();

            while (evIdx < sorted.size() && sorted[evIdx].samplePos < (int64_t) pos + thisBlock)
            {
                const auto& ev = sorted[evIdx++];
                const int offset = juce::jlimit (0, juce::jmax (0, thisBlock - 1), (int) (ev.samplePos - pos));
                const int noteKey = (ev.channel << 8) | ev.pitch;
                if (ev.isNoteOn)
                {
                    int onPos = offset;
                    if (activeOfflineNotes.count (noteKey) > 0)
                    {
                        const int offPos = juce::jmax (0, offset - 1);
                        midi.addEvent (juce::MidiMessage::noteOff (ev.channel, ev.pitch), offPos);
                        if (offPos == onPos && onPos + 1 < thisBlock)
                            onPos = onPos + 1;
                    }
                    activeOfflineNotes.insert (noteKey);
                    midi.addEvent (juce::MidiMessage::noteOn (ev.channel, ev.pitch, (juce::uint8) ev.velocity), onPos);
                }
                else
                {
                    activeOfflineNotes.erase (noteKey);
                    midi.addEvent (juce::MidiMessage::noteOff (ev.channel, ev.pitch), offset);
                }
            }

            juce::AudioBuffer<float> blockView (procBuffer.getArrayOfWritePointers(), procChannels, thisBlock);
            blockView.clear();
            instance->processBlock (blockView, midi);

            const float* srcL = blockView.getReadPointer (0);
            const float* srcR = blockView.getNumChannels() > 1 ? blockView.getReadPointer (1) : srcL;
            outBuffer.copyFrom (0, pos, srcL, thisBlock);
            outBuffer.copyFrom (1, pos, srcR, thisBlock);
        }

        // Clean up any voices still open at the end of the bounce
        midi.clear();
        for (int key : activeOfflineNotes)
        {
            const int ch = juce::jlimit (1, 16, (key >> 8) & 0xff);
            const int pitch = juce::jlimit (0, 127, key & 0xff);
            midi.addEvent (juce::MidiMessage::noteOff (ch, pitch), 0);
        }
        for (int ch = 1; ch <= 16; ++ch)
        {
            midi.addEvent (juce::MidiMessage::controllerEvent (ch, 64, 0), 0);
            midi.addEvent (juce::MidiMessage::allNotesOff (ch), 0);
            midi.addEvent (juce::MidiMessage::allSoundOff (ch), 0);
        }
        procBuffer.clear();
        instance->processBlock (procBuffer, midi);
        instance->reset();

        writeWavPcm24 (outBuffer, sr, wavBytesOut);
        sampleRateOut = sr;
        return true;
    }
    catch (...)
    {
        errorOut = "Plugin crashed or threw an error during offline rendering.";
        return false;
    }
}

void VstHostEngine::audioDeviceAboutToStart (juce::AudioIODevice* device)
{
    if (device == nullptr)
        return;

    const auto sr = device->getCurrentSampleRate();
    const auto bs = device->getCurrentBufferSizeSamples();
    currentSampleRate.store (sr);
    currentBlockSize.store (bs);

    const juce::ScopedReadLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        if (slot->instance != nullptr)
        {
            const int ch = juce::jmax (2, juce::jmax (slot->instance->getTotalNumInputChannels(), slot->instance->getTotalNumOutputChannels()));
            slot->tempBuffer.setSize (ch, juce::jmax (4096, bs * 2));
            slot->tempBuffer.clear();
            slot->instance->setRateAndBufferSizeDetails (sr, bs);
            slot->instance->prepareToPlay (sr, bs);
        }
    }
}

void VstHostEngine::audioDeviceStopped()
{
    const juce::ScopedReadLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        if (slot->instance != nullptr)
            slot->instance->releaseResources();
    }
}

void VstHostEngine::audioDeviceIOCallbackWithContext (const float* const* /*inputChannelData*/,
                                                      int /*numInputChannels*/,
                                                      float* const* outputChannelData,
                                                      int numOutputChannels,
                                                      int numSamples,
                                                      const juce::AudioIODeviceCallbackContext& /*context*/)
{
    juce::ScopedNoDenormals noDenormals;

    for (int ch = 0; ch < numOutputChannels; ++ch)
        juce::FloatVectorOperations::clear (outputChannelData[ch], numSamples);

    if (offlineRendering.load (std::memory_order_acquire))
        return;

    struct CallbackGuard
    {
        std::atomic<int>& count;
        explicit CallbackGuard (std::atomic<int>& c) : count (c) { count.fetch_add (1, std::memory_order_acq_rel); }
        ~CallbackGuard() { count.fetch_sub (1, std::memory_order_acq_rel); }
    } cbGuard { activeAudioCallbacks };

    if (offlineRendering.load (std::memory_order_acquire))
        return;

    const juce::ScopedTryReadLock sl (tracksLock);
    if (! sl.isLocked())
        return;

    const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
    const double bpm = juce::jlimit (40.0, 240.0, transportBpm.load());
    const double samplesPerBeat = (60.0 / bpm) * sr;
    const double beatsPerSample = 1.0 / samplesPerBeat;
    const bool isNowPlaying = transportPlaying.load();
    const bool stoppedJustNow = wasPlayingInAudioCallback && ! isNowPlaying;
    wasPlayingInAudioCallback = isNowPlaying;

    const bool loopOn = transportLoopEnabled.load();
    const double loopStart = juce::jmax (0.0, transportLoopStartBeat.load());
    const double loopEnd = juce::jmax (loopStart + 0.25, transportLoopEndBeat.load());
    const double blockStartBeat = transportBeats.load();
    const double blockBeats = (double) numSamples * beatsPerSample;
    const double blockEndBeat = blockStartBeat + blockBeats;
    const bool wrapsLoop = isNowPlaying && loopOn && blockStartBeat < loopEnd && blockEndBeat >= loopEnd;
    const int preLoopSamples = wrapsLoop
        ? juce::jlimit (0, numSamples, (int) std::llround ((loopEnd - blockStartBeat) * samplesPerBeat))
        : numSamples;
    const int postLoopSamples = juce::jmax (0, numSamples - preLoopSamples);
    const double postLoopBeats = (double) postLoopSamples * beatsPerSample;

    // Master headroom scalar keeps Vital/VST3 chords punchy while avoiding harsh digital clipping
    constexpr float kMasterHeadroom = 0.85f;

    for (auto& [_, slot] : tracks)
    {
        if (slot->instance == nullptr)
            continue;

        audioBlockMidi.clear();
        {
            const juce::ScopedTryLock ml (slot->midiLock);
            if (ml.isLocked())
            {
                if (stoppedJustNow || slot->sequenceNeedsNoteFlush)
                {
                    emitAllSeqNotesOffLocked (*slot, audioBlockMidi, 0);
                    slot->sequenceNeedsNoteFlush = false;
                }

                if (! slot->pendingMidi.isEmpty())
                {
                    audioBlockMidi.swapWith (slot->pendingMidi);
                }

                if (! slot->scheduledMidi.empty())
                {
                    dueMidiScratch.clear();
                    size_t writeIdx = 0;
                    for (size_t i = 0; i < slot->scheduledMidi.size(); ++i)
                    {
                        auto& ev = slot->scheduledMidi[i];
                        if (ev.sampleCountdown < numSamples)
                        {
                            dueMidiScratch.push_back (ev);
                        }
                        else
                        {
                            ev.sampleCountdown -= numSamples;
                            slot->scheduledMidi[writeIdx++] = ev;
                        }
                    }
                    slot->scheduledMidi.resize (writeIdx);

                    if (! dueMidiScratch.empty())
                    {
                        std::sort (dueMidiScratch.begin(), dueMidiScratch.end(),
                                   [] (const TimedMidiEvent& a, const TimedMidiEvent& b) {
                                       if (a.sampleCountdown != b.sampleCountdown)
                                           return a.sampleCountdown < b.sampleCountdown;
                                       if (a.isNoteOn != b.isNoteOn)
                                           return ! a.isNoteOn && b.isNoteOn;
                                       return a.pitch < b.pitch;
                                   });

                        for (const auto& ev : dueMidiScratch)
                        {
                            const int offset = juce::jlimit (0, juce::jmax (0, numSamples - 1), (int) ev.sampleCountdown);
                            const int noteKey = (ev.channel << 8) | ev.pitch;
                            if (ev.isNoteOn)
                            {
                                int onPos = offset;
                                if (slot->activeNotes.count (noteKey) > 0)
                                {
                                    const int offPos = juce::jmax (0, offset - 1);
                                    audioBlockMidi.addEvent (juce::MidiMessage::noteOff (ev.channel, ev.pitch), offPos);
                                    if (offPos == onPos && onPos + 1 < numSamples)
                                        onPos = onPos + 1;
                                }
                                slot->activeNotes.insert (noteKey);
                                audioBlockMidi.addEvent (
                                    juce::MidiMessage::noteOn (ev.channel, ev.pitch, (juce::uint8) ev.velocity),
                                    onPos);
                            }
                            else
                            {
                                slot->activeNotes.erase (noteKey);
                                audioBlockMidi.addEvent (juce::MidiMessage::noteOff (ev.channel, ev.pitch), offset);
                            }
                        }
                    }
                }

                // Sample-accurate native C++ timeline MIDI sequencer (0ms HTTP jitter)
                if (isNowPlaying && ! slot->sequenceEvents.empty())
                {
                    if (wrapsLoop)
                    {
                        emitSequenceWindow (
                            *slot,
                            audioBlockMidi,
                            blockStartBeat,
                            loopEnd,
                            0,
                            preLoopSamples,
                            samplesPerBeat);
                        emitAllSeqNotesOffLocked (
                            *slot,
                            audioBlockMidi,
                            juce::jlimit (0, juce::jmax (0, numSamples - 1), preLoopSamples));
                        emitSequenceWindow (
                            *slot,
                            audioBlockMidi,
                            loopStart,
                            loopStart + postLoopBeats,
                            preLoopSamples,
                            postLoopSamples,
                            samplesPerBeat);
                    }
                    else
                    {
                        emitSequenceWindow (
                            *slot,
                            audioBlockMidi,
                            blockStartBeat,
                            blockEndBeat,
                            0,
                            numSamples,
                            samplesPerBeat);
                    }
                }
            }
        }

        const int procChannels = juce::jmax (2, juce::jmax (slot->instance->getTotalNumInputChannels(), slot->instance->getTotalNumOutputChannels()));
        if (slot->tempBuffer.getNumChannels() < procChannels || slot->tempBuffer.getNumSamples() < numSamples)
            slot->tempBuffer.setSize (procChannels, juce::jmax (4096, numSamples * 2), false, false, true);

        // CRITICAL: wrap EXACTLY numSamples so processBlock never discards extra samples per block
        juce::AudioBuffer<float> blockView (slot->tempBuffer.getArrayOfWritePointers(), procChannels, numSamples);
        blockView.clear();

        slot->instance->processBlock (blockView, audioBlockMidi);

        if (slot->muted.load())
            continue;

        const float gain = juce::jlimit (0.0f, 1.0f, slot->volume.load()) * kMasterHeadroom;
        const int mixChannels = juce::jmin (numOutputChannels, blockView.getNumChannels());
        for (int ch = 0; ch < mixChannels; ++ch)
        {
            juce::FloatVectorOperations::addWithMultiply (outputChannelData[ch],
                                                          blockView.getReadPointer (ch),
                                                          gain,
                                                          numSamples);
        }
    }

    // Transparent safety soft-limiter on master bus to eliminate harsh digital clipping
    for (int ch = 0; ch < numOutputChannels; ++ch)
    {
        float* out = outputChannelData[ch];
        for (int i = 0; i < numSamples; ++i)
        {
            out[i] = softLimitSample (out[i]);
        }
    }

    // Advance host playhead smoothly per block so Vital/Serum tempo-synced LFOs & delays lock to BPM
    if (isNowPlaying)
    {
        if (wrapsLoop)
        {
            const double nextBeats = loopStart + postLoopBeats;
            transportBeats.store (nextBeats);
            transportSamples.store ((int64_t) std::llround (nextBeats * samplesPerBeat));
        }
        else
        {
            transportBeats.store (blockEndBeat);
            transportSamples.store (transportSamples.load() + numSamples);
        }
    }
}
