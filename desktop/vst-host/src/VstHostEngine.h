#pragma once

#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct ScannedPluginInfo
{
    juce::String name;
    juce::String vendor;
    juce::String path;
    juce::String category;
};

class PluginEditorWindow : public juce::DocumentWindow
{
public:
    PluginEditorWindow (const juce::String& title, std::unique_ptr<juce::AudioProcessorEditor> editor)
        : DocumentWindow (title,
                          juce::Colour (0xff181b21),
                          DocumentWindow::minimiseButton | DocumentWindow::closeButton)
    {
        setUsingNativeTitleBar (true);
        setContentOwned (editor.release(), true);
        setResizable (true, true);
        centreWithSize (getWidth(), getHeight());
        setVisible (true);
        toFront (true);
    }

    void closeButtonPressed() override
    {
        setVisible (false);
    }
};

struct TrackSlot
{
    juce::String trackId;
    std::unique_ptr<juce::AudioPluginInstance> instance;
    std::unique_ptr<PluginEditorWindow> editorWindow;
    juce::MidiBuffer pendingMidi;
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

    std::vector<ScannedPluginInfo> scanStandardVst3Folders();
    bool loadPluginOnTrack (const juce::String& trackId, const juce::String& pluginPath, juce::String& errorOut);
    void removePluginOnTrack (const juce::String& trackId);
    bool openEditorForTrack (const juce::String& trackId);
    void setTrackVolume (const juce::String& trackId, float volume, bool muted);
    void pushMidiNote (const juce::String& trackId, int note, int velocity, bool isNoteOn, int channel);
    void setTransport (bool playing, double bpm, double positionBeats);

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
    juce::AudioDeviceManager deviceManager;
    juce::AudioPluginFormatManager formatManager;
    juce::KnownPluginList knownPlugins;

    juce::CriticalSection tracksLock;
    std::map<juce::String, std::unique_ptr<TrackSlot>> tracks;

    std::atomic<double> currentSampleRate { 48000.0 };
    std::atomic<int> currentBlockSize { 512 };
    std::atomic<bool> transportPlaying { false };
    std::atomic<double> transportBpm { 120.0 };
    std::atomic<double> transportBeats { 0.0 };
};
