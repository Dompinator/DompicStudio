#include "VstHostEngine.h"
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
} // namespace

VstHostEngine::VstHostEngine()
{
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
    const juce::ScopedLock sl (tracksLock);
    tracks.clear();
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

bool VstHostEngine::loadPluginOnTrack (const juce::String& trackId,
                                       const juce::String& pluginPath,
                                       juce::String& errorOut)
{
    juce::VST3PluginFormat vst3Format;
    juce::OwnedArray<juce::PluginDescription> descs;
    vst3Format.findAllTypesForFile (descs, pluginPath);

    if (descs.isEmpty())
    {
        errorOut = "No VST3 plugin descriptor found at: " + pluginPath;
        return false;
    }

    auto instance = formatManager.createPluginInstance (*descs[0],
                                                        currentSampleRate.load(),
                                                        currentBlockSize.load(),
                                                        errorOut);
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

    double sr = currentSampleRate.load();
    int bs = currentBlockSize.load();
    if (auto* dev = deviceManager.getCurrentAudioDevice())
    {
        sr = dev->getCurrentSampleRate();
        bs = dev->getCurrentBufferSizeSamples();
        currentSampleRate.store (sr);
        currentBlockSize.store (bs);
    }

    instance->setNonRealtime (false);
    instance->setRateAndBufferSizeDetails (sr, bs);
    instance->prepareToPlay (sr, bs);

    const int procChannels = juce::jmax (2, juce::jmax (instance->getTotalNumInputChannels(), instance->getTotalNumOutputChannels()));
    auto slot = std::make_unique<TrackSlot>();
    slot->trackId = trackId;
    slot->instance = std::move (instance);
    slot->tempBuffer.setSize (procChannels, juce::jmax (512, bs));
    slot->tempBuffer.clear();

    const juce::ScopedLock sl (tracksLock);
    tracks[trackId] = std::move (slot);
    return true;
}

void VstHostEngine::removePluginOnTrack (const juce::String& trackId)
{
    const juce::ScopedLock sl (tracksLock);
    tracks.erase (trackId);
}

bool VstHostEngine::openEditorForTrack (const juce::String& trackId)
{
    return syncEmbeddedEditor (trackId, 200, 200, 960, 560, true);
}

bool VstHostEngine::syncEmbeddedEditor (const juce::String& trackId,
                                        int x,
                                        int y,
                                        int width,
                                        int height,
                                        bool visible)
{
    const juce::ScopedLock sl (tracksLock);
    // Hide editors for other tracks so only the active track's UI sits in the Instrument dock
    for (auto& [id, s] : tracks)
    {
        if (id != trackId && s->editorWindow != nullptr)
            s->editorWindow->setVisible (false);
    }

    auto it = tracks.find (trackId);
    if (it == tracks.end() || it->second->instance == nullptr)
        return false;

    auto& slot = *it->second;
    if (! visible)
    {
        if (slot.editorWindow != nullptr)
            slot.editorWindow->setVisible (false);
        return true;
    }

    if (slot.editorWindow == nullptr && slot.instance->hasEditor())
    {
        if (auto* rawEditor = slot.instance->createEditorIfNeeded())
        {
            std::unique_ptr<juce::AudioProcessorEditor> editor (rawEditor);
            slot.editorWindow = std::make_unique<PluginEditorWindow> (
                slot.instance->getName() + " - DompicSTUDIO",
                std::move (editor));
        }
    }

    if (slot.editorWindow == nullptr)
        return false;

    slot.editorWindow->setDockedBounds (x, y, width, height);
    slot.editorWindow->setVisible (true);
    slot.editorWindow->toFront (false);
    return true;
}

void VstHostEngine::hideAllEditors()
{
    const juce::ScopedLock sl (tracksLock);
    for (auto& [_, slot] : tracks)
    {
        if (slot->editorWindow != nullptr)
            slot->editorWindow->setVisible (false);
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

void VstHostEngine::pushMidiNote (const juce::String& trackId, int note, int velocity, bool isNoteOn, int channel)
{
    const juce::ScopedLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end())
        return;

    auto safeNote = juce::jlimit (0, 127, note);
    auto safeChan = juce::jlimit (1, 16, channel);
    auto msg = isNoteOn
                   ? juce::MidiMessage::noteOn (safeChan, safeNote, (juce::uint8) juce::jlimit (1, 127, velocity))
                   : juce::MidiMessage::noteOff (safeChan, safeNote);

    const juce::ScopedLock ml (it->second->midiLock);
    it->second->pendingMidi.addEvent (msg, 0);
}

void VstHostEngine::setTransport (bool playing, double bpm, double positionBeats)
{
    transportPlaying.store (playing);
    transportBpm.store (juce::jlimit (40.0, 240.0, bpm));
    transportBeats.store (juce::jmax (0.0, positionBeats));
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
    juce::MidiBuffer blockMidi;

    for (auto& [_, slot] : tracks)
    {
        if (slot->instance == nullptr)
            continue;

        blockMidi.clear();
        {
            const juce::ScopedTryLock ml (slot->midiLock);
            if (ml.isLocked() && ! slot->pendingMidi.isEmpty())
            {
                blockMidi.swapWith (slot->pendingMidi);
            }
        }

        const int procChannels = juce::jmax (2, juce::jmax (slot->instance->getTotalNumInputChannels(), slot->instance->getTotalNumOutputChannels()));
        if (slot->tempBuffer.getNumChannels() < procChannels || slot->tempBuffer.getNumSamples() < numSamples)
            slot->tempBuffer.setSize (procChannels, numSamples, false, false, true);

        // CRITICAL: wrap EXACTLY numSamples so processBlock never discards extra samples per block
        juce::AudioBuffer<float> blockView (slot->tempBuffer.getArrayOfWritePointers(), procChannels, numSamples);
        blockView.clear();

        slot->instance->processBlock (blockView, blockMidi);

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
}
