#pragma once

#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

struct ScannedPluginInfo
{
    juce::String name;
    juce::String vendor;
    juce::String path;
    juce::String category;
};

struct LoadedTrackInfo
{
    juce::String trackId;
    juce::String name;
    juce::String path;
    bool editorOpen = false;
};

class PluginEditorWindow : public juce::DocumentWindow,
                           private juce::Timer
{
public:
    using MidiCallback = std::function<void (int note, int velocity, bool isNoteOn)>;
    using PanicCallback = std::function<void ()>;
    using SaveStateCallback = std::function<void ()>;

    PluginEditorWindow (const juce::String& title,
                        std::unique_ptr<juce::AudioProcessorEditor> editor,
                        MidiCallback onMidi,
                        PanicCallback onPanic,
                        SaveStateCallback onSaveState = {});
    ~PluginEditorWindow() override;

    void closeButtonPressed() override;
    void activeWindowStatusChanged() override;
    void bringEditorToFront();
    void setEmbeddedBounds (int x, int y, int width, int height);
    void releaseHeldKeys();

private:
    class ToolbarComponent;
    class ContainerComponent;

    bool embeddedMode = false;

    void timerCallback() override;
    void setKeysToMidiEnabled (bool enabled);
    void setPinnedOnTop (bool pinned);
    void shiftOctave (int delta);

    MidiCallback midiCallback;
    PanicCallback panicCallback;
    SaveStateCallback saveStateCallback;

    std::atomic<bool> keysToMidiEnabled { true };
    std::atomic<bool> pinnedOnTop { true };
    std::atomic<int> baseOctave { 3 }; // C3 = MIDI 48

    std::map<int, int> heldKeyToMidi;
    bool wasActive = false;
};

struct TimedMidiEvent
{
    int64_t sampleCountdown = 0;
    int channel = 1;
    int pitch = 60;
    int velocity = 0;
    bool isNoteOn = false;
};

struct OfflineNoteEvent
{
    double beat = 0.0;
    int channel = 1;
    int pitch = 60;
    int velocity = 0;
    bool isNoteOn = false;
};

struct TrackSequenceData
{
    juce::String trackId;
    std::vector<OfflineNoteEvent> events;
};

struct TrackSlot
{
    juce::String trackId;
    juce::String projectId;
    juce::String pluginPath;
    std::unique_ptr<juce::AudioPluginInstance> instance;
    std::unique_ptr<PluginEditorWindow> editorWindow;
    juce::Point<int> lastWindowPos { -1, -1 };
    juce::MidiBuffer pendingMidi;
    std::vector<TimedMidiEvent> scheduledMidi; // guarded by midiLock (used for live audition / legacy clients)
    std::vector<OfflineNoteEvent> sequenceEvents; // sorted chronologically, guarded by midiLock
    std::set<int> activeNotes; // live/manual notes: (channel << 8) | pitch, guarded by midiLock
    std::set<int> activeSeqNotes; // sequencer notes currently sounding, guarded by midiLock
    bool sequenceNeedsNoteFlush = false; // guarded by midiLock
    juce::CriticalSection midiLock;
    std::atomic<float> volume { 0.8f };
    std::atomic<bool> muted { false };
    juce::AudioBuffer<float> tempBuffer;
};

class VstHostEngine : public juce::AudioIODeviceCallback
{
public:
    VstHostEngine();
    ~VstHostEngine() override;

    juce::String getAudioDeviceName() const;
    double getSampleRate() const { return currentSampleRate.load(); }
    int getBufferSize() const { return currentBlockSize.load(); }

    std::vector<ScannedPluginInfo> scanStandardVst3Folders();
    std::vector<LoadedTrackInfo> getLoadedTracks() const;
    bool loadPluginOnTrack (const juce::String& trackId,
                            const juce::String& pluginPath,
                            const juce::String& projectId,
                            juce::String& pluginNameOut,
                            bool& stateRestoredOut,
                            juce::String& errorOut);
    bool saveTrackState (const juce::String& trackId,
                         const juce::String& projectIdOverride,
                         int& bytesWrittenOut);
    int saveAllTrackStates (const juce::String& projectIdOverride = {});
    bool deleteTrackState (const juce::String& projectId, const juce::String& trackId);
    void removePluginOnTrack (const juce::String& trackId);
    void clearAllTracks();
    bool openEditorForTrack (const juce::String& trackId);
    bool closeEditorForTrack (const juce::String& trackId);
    bool syncEmbeddedEditor (const juce::String& trackId, int x, int y, int width, int height, bool visible);
    void hideAllEditors();
    void allNotesOff (const juce::String& trackId);
    void allNotesOffAll();
    void setTrackVolume (const juce::String& trackId, float volume, bool muted);
    void pushMidiNote (const juce::String& trackId, int note, int velocity, bool isNoteOn, int channel, double delayMs = 0.0);
    void setTransport (bool playing, double bpm, double positionBeats);
    void setTransportExtended (bool playing,
                               double bpm,
                               double positionBeats,
                               bool loopEnabled,
                               double loopStartBeat,
                               double loopEndBeat);
    void syncTrackSequences (const std::vector<TrackSequenceData>& sequences);
    bool renderTrackOffline (const juce::String& trackId,
                             double bpm,
                             double durationSec,
                             const std::vector<OfflineNoteEvent>& events,
                             juce::MemoryBlock& wavBytesOut,
                             double& sampleRateOut,
                             juce::String& errorOut);

    // AudioIODeviceCallback
    void audioDeviceIOCallbackWithContext (const float* const* inputChannelData,
                                           int numInputChannels,
                                           float* const* outputChannelData,
                                           int numOutputChannels,
                                           int numSamples,
                                           const juce::AudioIODeviceCallbackContext& context) override;
    void audioDeviceAboutToStart (juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;

private:
    class HostPlayHead : public juce::AudioPlayHead
    {
    public:
        explicit HostPlayHead (VstHostEngine& ownerRef) : owner (ownerRef) {}

        juce::Optional<PositionInfo> getPosition() const override
        {
            PositionInfo info;
            const bool playing = owner.transportPlaying.load();
            const bool looping = owner.transportLoopEnabled.load();
            const double bpm = juce::jlimit (40.0, 240.0, owner.transportBpm.load());
            const double beats = juce::jmax (0.0, owner.transportBeats.load());
            const double loopStart = juce::jmax (0.0, owner.transportLoopStartBeat.load());
            const double loopEnd = juce::jmax (loopStart + 0.25, owner.transportLoopEndBeat.load());
            const double sr = owner.currentSampleRate.load() > 1000.0 ? owner.currentSampleRate.load() : 48000.0;
            const int64_t samples = owner.transportSamples.load();

            info.setIsPlaying (playing);
            info.setIsLooping (looping);
            info.setBpm (bpm);
            info.setPpqPosition (beats);
            info.setPpqPositionOfLastBarStart (std::floor (beats / 4.0) * 4.0);
            info.setLoopPoints (LoopPoints { loopStart, loopEnd });
            info.setTimeInSamples (samples);
            info.setTimeInSeconds ((double) samples / sr);
            info.setTimeSignature (TimeSignature { 4, 4 });
            return info;
        }

    private:
        VstHostEngine& owner;
    };

    HostPlayHead playHead { *this };

    juce::AudioDeviceManager deviceManager;
    juce::AudioPluginFormatManager formatManager;
    juce::KnownPluginList knownPlugins;

    mutable juce::ReadWriteLock tracksLock;
    std::map<juce::String, std::unique_ptr<TrackSlot>> tracks;

    juce::MidiBuffer audioBlockMidi;
    std::vector<TimedMidiEvent> dueMidiScratch;
    std::atomic<double> currentSampleRate { 48000.0 };
    std::atomic<int> currentBlockSize { 960 };
    std::atomic<bool> transportPlaying { false };
    std::atomic<bool> transportLoopEnabled { false };
    std::atomic<double> transportLoopStartBeat { 0.0 };
    std::atomic<double> transportLoopEndBeat { 16.0 };
    std::atomic<double> transportBpm { 120.0 };
    std::atomic<double> transportBeats { 0.0 };
    std::atomic<int64_t> transportSamples { 0 };
    bool wasPlayingInAudioCallback = false;
    std::atomic<bool> offlineRendering { false };
    std::atomic<int> activeAudioCallbacks { 0 };
};
