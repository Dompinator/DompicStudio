#include "VstHostEngine.h"

VstHostEngine::VstHostEngine()
{
    formatManager.addDefaultFormats();

    auto err = deviceManager.initialiseWithDefaultDevices (0, 2);
    if (err.isNotEmpty())
    {
        juce::Logger::writeToLog ("Audio device init warning: " + err);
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

    instance->enableAllBuses();
    instance->prepareToPlay (currentSampleRate.load(), currentBlockSize.load());

    auto slot = std::make_unique<TrackSlot>();
    slot->trackId = trackId;
    slot->instance = std::move (instance);
    slot->tempBuffer.setSize (2, juce::jmax (512, currentBlockSize.load()));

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
    const juce::ScopedLock sl (tracksLock);
    auto it = tracks.find (trackId);
    if (it == tracks.end() || it->second->instance == nullptr)
        return false;

    auto& slot = *it->second;
    if (slot.editorWindow != nullptr)
    {
        slot.editorWindow->setVisible (true);
        slot.editorWindow->toFront (true);
        return true;
    }

    if (slot.instance->hasEditor())
    {
        if (auto* rawEditor = slot.instance->createEditorIfNeeded())
        {
            std::unique_ptr<juce::AudioProcessorEditor> editor (rawEditor);
            slot.editorWindow = std::make_unique<PluginEditorWindow> (
                slot.instance->getName() + " - DompicSTUDIO",
                std::move (editor));
            return true;
        }
    }
    return false;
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
        slot->tempBuffer.setSize (2, juce::jmax (512, bs));
        if (slot->instance != nullptr)
            slot->instance->prepareToPlay (sr, bs);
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
    for (int ch = 0; ch < numOutputChannels; ++ch)
        juce::FloatVectorOperations::clear (outputChannelData[ch], numSamples);

    const juce::ScopedTryLock sl (tracksLock);
    if (! sl.isLocked())
        return;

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

        if (slot->tempBuffer.getNumSamples() < numSamples)
            slot->tempBuffer.setSize (2, numSamples, false, false, true);
        slot->tempBuffer.clear();

        slot->instance->processBlock (slot->tempBuffer, blockMidi);

        if (slot->muted.load())
            continue;

        const float gain = slot->volume.load();
        const int mixChannels = juce::jmin (numOutputChannels, slot->tempBuffer.getNumChannels());
        for (int ch = 0; ch < mixChannels; ++ch)
        {
            juce::FloatVectorOperations::addWithMultiply (outputChannelData[ch],
                                                          slot->tempBuffer.getReadPointer (ch),
                                                          gain,
                                                          numSamples);
        }
    }
}
