#include "VstHostEngine.h"
#include <algorithm>
#include <cmath>

namespace
{
inline float softLimitSample (float x) noexcept
{
    constexpr float kThreshold = 0.88f;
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
    for (int ch = 1; ch <= 16; ++ch)
    {
        slot.pendingMidi.addEvent (juce::MidiMessage::controllerEvent (ch, 64, 0), 0);  // Sustain off
        slot.pendingMidi.addEvent (juce::MidiMessage::allNotesOff (ch), 0);             // CC 123
        slot.pendingMidi.addEvent (juce::MidiMessage::allSoundOff (ch), 0);             // CC 120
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
    dueMidiScratch.reserve (256);
    formatManager.addDefaultFormats();

    auto err = deviceManager.initialiseWithDefaultDevices (0, 2);
    if (err.isNotEmpty())
    {
        juce::Logger::writeToLog ("Audio device init warning: " + err);
    }

    // Prefer clean 48kHz / 512-sample buffer on Windows to avoid WASAPI crackles & dropouts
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
        if (sizes.contains (512))
            setup.bufferSize = 512;
        else if (sizes.contains (480))
            setup.bufferSize = 480;
        else if (sizes.contains (1024))
            setup.bufferSize = 1024;

        deviceManager.setAudioDeviceSetup (setup, true);
        currentSampleRate.store (dev->getCurrentSampleRate());
        currentBlockSize.store (dev->getCurrentBufferSizeSamples());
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
    const juce::ScopedLock sl (tracksLock);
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
        const juce::ScopedLock sl (tracksLock);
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
        slot->tempBuffer.setSize (procChannels, juce::jmax (512, bs));
        slot->tempBuffer.clear();
        slot->scheduledMidi.reserve (256);

        const juce::ScopedLock sl (tracksLock);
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
    const juce::ScopedLock sl (tracksLock);
    tracks.erase (trackId);
}

void VstHostEngine::clearAllTracks()
{
    const juce::ScopedLock sl (tracksLock);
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
    const juce::ScopedLock sl (tracksLock);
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
        const juce::ScopedLock sl (tracksLock);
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
        const juce::ScopedLock sl (tracksLock);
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
    const juce::ScopedLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end())
        return;

    const juce::ScopedLock ml (it->second->midiLock);
    emitAllNotesOffLocked (*it->second);
}

void VstHostEngine::allNotesOffAll()
{
    const juce::ScopedLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        const juce::ScopedLock ml (slot->midiLock);
        emitAllNotesOffLocked (*slot);
    }
}

void VstHostEngine::setTrackVolume (const juce::String& trackId, float volume, bool muted)
{
    const juce::ScopedLock sl (tracksLock);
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
    const juce::ScopedLock sl (tracksLock);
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
    const double safeBpm = juce::jlimit (40.0, 240.0, bpm);
    const double safeBeats = juce::jmax (0.0, positionBeats);
    const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
    const int64_t samples = (int64_t) std::llround ((safeBeats * 60.0 / safeBpm) * sr);
    transportBpm.store (safeBpm);
    transportBeats.store (safeBeats);
    transportSamples.store (juce::jmax<int64_t> (0, samples));
    transportPlaying.store (playing);
}

void VstHostEngine::audioDeviceAboutToStart (juce::AudioIODevice* device)
{
    if (device == nullptr)
        return;

    const auto sr = device->getCurrentSampleRate();
    const auto bs = device->getCurrentBufferSizeSamples();
    currentSampleRate.store (sr);
    currentBlockSize.store (bs);

    const juce::ScopedLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        if (slot->instance != nullptr)
        {
            const int ch = juce::jmax (2, juce::jmax (slot->instance->getTotalNumInputChannels(), slot->instance->getTotalNumOutputChannels()));
            slot->tempBuffer.setSize (ch, juce::jmax (512, bs));
            slot->tempBuffer.clear();
            slot->instance->setRateAndBufferSizeDetails (sr, bs);
            slot->instance->prepareToPlay (sr, bs);
        }
    }
}

void VstHostEngine::audioDeviceStopped()
{
    const juce::ScopedLock sl (tracksLock);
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

    const juce::ScopedTryLock sl (tracksLock);
    if (! sl.isLocked())
        return;

    // Master headroom scalar prevents loud VST3 presets (like Vital chords) from hard-clipping
    constexpr float kMasterHeadroom = 0.72f;

    for (auto& [_, slot] : tracks)
    {
        if (slot->instance == nullptr)
            continue;

        audioBlockMidi.clear();
        {
            const juce::ScopedTryLock ml (slot->midiLock);
            if (ml.isLocked())
            {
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
                        // Process chronologically; at the exact same sample, noteOff ALWAYS precedes noteOn
                        // so touching notes cleanly release the previous voice before retriggering.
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
            }
        }

        const int procChannels = juce::jmax (2, juce::jmax (slot->instance->getTotalNumInputChannels(), slot->instance->getTotalNumOutputChannels()));
        if (slot->tempBuffer.getNumChannels() < procChannels || slot->tempBuffer.getNumSamples() < numSamples)
            slot->tempBuffer.setSize (procChannels, numSamples, false, false, true);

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
    if (transportPlaying.load())
    {
        const double sr = currentSampleRate.load() > 1000.0 ? currentSampleRate.load() : 48000.0;
        const double bpm = juce::jlimit (40.0, 240.0, transportBpm.load());
        const double deltaBeats = ((double) numSamples / sr) * (bpm / 60.0);
        transportBeats.store (transportBeats.load() + deltaBeats);
        transportSamples.store (transportSamples.load() + numSamples);
    }
}
