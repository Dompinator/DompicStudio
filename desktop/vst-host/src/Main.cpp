#include "VstHostEngine.h"
#include <atomic>
#include <cstdint>
#include <cstring>
#include <thread>

namespace
{
constexpr int kBridgePort = 47321;

juce::String resolveAllowedOrigin (const juce::String& origin)
{
    if (origin.startsWith ("http://localhost")
        || origin.startsWith ("http://127.0.0.1")
        || origin.startsWith ("http://tauri.localhost")
        || origin.startsWith ("tauri://localhost")
        || origin.startsWith ("https://"))
    {
        return origin;
    }
    return "http://tauri.localhost";
}

juce::String buildHttpResponse (int statusCode,
                                const juce::String& statusText,
                                const juce::String& jsonBody,
                                const juce::String& allowedOrigin)
{
    auto utf8 = jsonBody.toRawUTF8();
    auto byteLen = (int) std::strlen (utf8);
    juce::String resp;
    resp << "HTTP/1.1 " << statusCode << " " << statusText << "\r\n"
         << "Content-Type: application/json\r\n"
         << "Access-Control-Allow-Origin: " << allowedOrigin << "\r\n"
         << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
         << "Access-Control-Allow-Headers: Content-Type\r\n"
         << "Access-Control-Allow-Private-Network: true\r\n"
         << "Content-Length: " << byteLen << "\r\n"
         << "Connection: close\r\n\r\n"
         << jsonBody;
    return resp;
}

void writeAllBytes (juce::StreamingSocket& client, const void* data, size_t totalBytes)
{
    const auto* ptr = static_cast<const uint8_t*> (data);
    size_t sent = 0;
    int zeroRetries = 0;
    while (sent < totalBytes && client.isConnected())
    {
        const int ready = client.waitUntilReady (false, 3000);
        if (ready < 0)
            break;
        if (ready == 0)
        {
            if (++zeroRetries > 5)
                break;
            continue;
        }
        const int chunkSize = (int) juce::jmin<size_t> (65536, totalBytes - sent);
        const int written = client.write (ptr + sent, chunkSize);
        if (written < 0)
            break;
        if (written == 0)
        {
            if (++zeroRetries > 12)
                break;
            juce::Thread::sleep (5);
            continue;
        }
        zeroRetries = 0;
        sent += (size_t) written;
    }
}

void sendBinaryResponse (juce::StreamingSocket& client,
                         int statusCode,
                         const juce::String& statusText,
                         const juce::String& contentType,
                         const juce::MemoryBlock& body,
                         const juce::String& allowedOrigin)
{
    juce::String header;
    header << "HTTP/1.1 " << statusCode << " " << statusText << "\r\n"
           << "Content-Type: " << contentType << "\r\n"
           << "Access-Control-Allow-Origin: " << allowedOrigin << "\r\n"
           << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
           << "Access-Control-Allow-Headers: Content-Type\r\n"
           << "Access-Control-Allow-Private-Network: true\r\n"
           << "Content-Length: " << (juce::int64) body.getSize() << "\r\n"
           << "Connection: close\r\n\r\n";
    auto headerUtf8 = header.toRawUTF8();
    writeAllBytes (client, headerUtf8, std::strlen (headerUtf8));
    if (body.getSize() > 0)
        writeAllBytes (client, body.getData(), body.getSize());
}

juce::var makeJsonObject()
{
    return juce::var (new juce::DynamicObject());
}
} // namespace

class LocalHttpBridgeServer : public juce::Thread
{
public:
    explicit LocalHttpBridgeServer (VstHostEngine& engineRef)
        : Thread ("KlangHttpBridge"), engine (engineRef)
    {
    }

    ~LocalHttpBridgeServer() override
    {
        signalThreadShouldExit();
        listener.close();
        stopThread (1500);
        // Briefly wait for in-flight HTTP worker threads so they never touch a destroyed engine
        for (int i = 0; i < 40 && activeWorkers.load() > 0; ++i)
            juce::Thread::sleep (50);
    }

    void run() override
    {
        if (! listener.createListener (kBridgePort, "127.0.0.1"))
        {
            juce::Logger::writeToLog ("Failed to bind VST3 HTTP bridge on port " + juce::String (kBridgePort));
            return;
        }

        while (! threadShouldExit())
        {
            juce::StreamingSocket* rawClient = listener.waitForNextConnection();
            if (rawClient == nullptr || threadShouldExit())
            {
                delete rawClient;
                break;
            }

            std::shared_ptr<juce::StreamingSocket> client (rawClient);
            activeWorkers.fetch_add (1);
            std::thread ([this, client]() {
                struct WorkerGuard
                {
                    std::atomic<int>& counter;
                    ~WorkerGuard() { counter.fetch_sub (1); }
                } guard { activeWorkers };
                handleClient (*client);
            }).detach();
        }
    }

private:
    void handleClient (juce::StreamingSocket& client)
    {
        juce::MemoryBlock raw;
        char chunk[4096];
        int contentLength = 0;
        int headerEnd = -1;
        juce::String requestOrigin;

        auto findHeaderEnd = [] (const juce::MemoryBlock& buf) -> int {
            const auto* bytes = static_cast<const char*> (buf.getData());
            const int len = (int) buf.getSize();
            for (int i = 0; i + 3 < len; ++i)
            {
                if (bytes[i] == '\r' && bytes[i + 1] == '\n' && bytes[i + 2] == '\r' && bytes[i + 3] == '\n')
                    return i;
            }
            return -1;
        };

        while (client.isConnected() && client.waitUntilReady (true, 2000) > 0)
        {
            int n = client.read (chunk, sizeof (chunk), false);
            if (n <= 0)
                break;
            raw.append (chunk, (size_t) n);

            if (headerEnd < 0)
            {
                headerEnd = findHeaderEnd (raw);
                if (headerEnd >= 0)
                {
                    auto headers = juce::String::fromUTF8 (static_cast<const char*> (raw.getData()), headerEnd);
                    for (auto line : juce::StringArray::fromLines (headers))
                    {
                        if (line.startsWithIgnoreCase ("Content-Length:"))
                            contentLength = juce::jmax (0, line.fromFirstOccurrenceOf (":", false, false).trim().getIntValue());
                        else if (line.startsWithIgnoreCase ("Origin:"))
                            requestOrigin = line.fromFirstOccurrenceOf (":", false, false).trim();
                    }
                }
            }
            if (headerEnd >= 0 && (int) raw.getSize() >= headerEnd + 4 + contentLength)
                break;
        }

        if (headerEnd < 0)
            return;

        auto allowedOrigin = resolveAllowedOrigin (requestOrigin);
        auto headerText = juce::String::fromUTF8 (static_cast<const char*> (raw.getData()), headerEnd);
        auto requestLine = headerText.upToFirstOccurrenceOf ("\r\n", false, false);
        auto method = requestLine.upToFirstOccurrenceOf (" ", false, false).trim();
        auto path = requestLine.fromFirstOccurrenceOf (" ", false, false).upToFirstOccurrenceOf (" ", false, false).trim().upToFirstOccurrenceOf ("?", false, false);
        const int bodyOffset = headerEnd + 4;
        const int availBodyBytes = juce::jmax (0, (int) raw.getSize() - bodyOffset);
        const int bodyBytes = contentLength > 0 ? juce::jmin (contentLength, availBodyBytes) : availBodyBytes;
        auto bodyStr = bodyBytes > 0
            ? juce::String::fromUTF8 (static_cast<const char*> (raw.getData()) + bodyOffset, bodyBytes)
            : juce::String();

        if (method == "OPTIONS")
        {
            auto resp = buildHttpResponse (200, "OK", "{}", allowedOrigin);
            writeAllBytes (client, resp.toRawUTF8(), std::strlen (resp.toRawUTF8()));
            return;
        }

        auto bodyJson = juce::JSON::parse (bodyStr);

        if (method == "POST" && path == "/api/track/render")
        {
            struct RenderState
            {
                bool ok = false;
                double sampleRate = 48000.0;
                juce::MemoryBlock wav;
                juce::String error;
                juce::WaitableEvent done;
            };

            auto st = std::make_shared<RenderState>();
            auto trackId = bodyJson.getProperty ("trackId", "").toString();
            double bpm = double (bodyJson.getProperty ("bpm", 120.0));
            double durationSec = double (bodyJson.getProperty ("durationSec", 4.0));
            std::vector<OfflineNoteEvent> events;
            if (auto* arr = bodyJson.getProperty ("events", juce::var()).getArray())
            {
                events.reserve ((size_t) arr->size());
                for (const auto& ev : *arr)
                {
                    events.push_back ({
                        double (ev.getProperty ("beat", 0.0)),
                        int (ev.getProperty ("channel", 1)),
                        int (ev.getProperty ("pitch", 60)),
                        int (ev.getProperty ("velocity", 100)),
                        bool (ev.getProperty ("isNoteOn", true))
                    });
                }
            }

            juce::MessageManager::callAsync ([this, st, trackId, bpm, durationSec, events = std::move (events)]() {
                st->ok = engine.renderTrackOffline (trackId, bpm, durationSec, events, st->wav, st->sampleRate, st->error);
                st->done.signal();
            });
            st->done.wait (180000);

            if (st->ok && st->wav.getSize() > 0)
            {
                sendBinaryResponse (client, 200, "OK", "audio/wav", st->wav, allowedOrigin);
            }
            else
            {
                auto errObj = makeJsonObject();
                errObj.getDynamicObject()->setProperty ("ok", false);
                errObj.getDynamicObject()->setProperty (
                    "error",
                    st->error.isNotEmpty() ? st->error : "Offline VST3 render timed out.");
                auto resp = buildHttpResponse (500, "Internal Server Error", juce::JSON::toString (errObj), allowedOrigin);
                writeAllBytes (client, resp.toRawUTF8(), std::strlen (resp.toRawUTF8()));
            }
            return;
        }

        auto responseJson = dispatch (method, path, bodyJson);
        auto resp = buildHttpResponse (200, "OK", juce::JSON::toString (responseJson), allowedOrigin);
        writeAllBytes (client, resp.toRawUTF8(), std::strlen (resp.toRawUTF8()));
    }

    juce::var dispatch (const juce::String& method, const juce::String& path, const juce::var& body)
    {
        auto obj = makeJsonObject();
        auto* d = obj.getDynamicObject();

        if (method == "GET" && path == "/api/health")
        {
            d->setProperty ("ok", true);
            d->setProperty ("version", "0.2.0");
            d->setProperty ("apiLevel", 2);
            d->setProperty ("platform", juce::SystemStats::getOperatingSystemName());
            d->setProperty ("sampleRate", engine.getSampleRate());
            d->setProperty ("bufferSize", engine.getBufferSize());
            d->setProperty ("audioDevice", engine.getAudioDeviceName());
            return obj;
        }

        if (method == "POST" && path == "/api/plugins/scan")
        {
            std::vector<ScannedPluginInfo> list;
            juce::WaitableEvent done;
            juce::MessageManager::callAsync ([&]() {
                list = engine.scanStandardVst3Folders();
                done.signal();
            });
            done.wait (40000);

            juce::Array<juce::var> arr;
            for (const auto& p : list)
            {
                auto item = makeJsonObject();
                item.getDynamicObject()->setProperty ("name", p.name);
                item.getDynamicObject()->setProperty ("vendor", p.vendor);
                item.getDynamicObject()->setProperty ("path", p.path);
                item.getDynamicObject()->setProperty ("category", p.category);
                arr.add (item);
            }
            d->setProperty ("plugins", arr);
            return obj;
        }

        if (method == "GET" && path == "/api/tracks")
        {
            juce::Array<juce::var> arr;
            for (const auto& info : engine.getLoadedTracks())
            {
                auto item = makeJsonObject();
                item.getDynamicObject()->setProperty ("trackId", info.trackId);
                item.getDynamicObject()->setProperty ("name", info.name);
                item.getDynamicObject()->setProperty ("path", info.path);
                item.getDynamicObject()->setProperty ("editorOpen", info.editorOpen);
                arr.add (item);
            }
            d->setProperty ("tracks", arr);
            return obj;
        }

        if (method == "POST" && path == "/api/track/load-plugin")
        {
            struct LoadState
            {
                bool ok = false;
                bool stateRestored = false;
                juce::String pluginName;
                juce::String errMsg;
                juce::WaitableEvent done;
            };
            auto st = std::make_shared<LoadState>();
            auto trackId = body.getProperty ("trackId", "").toString();
            auto pluginPath = body.getProperty ("path", "").toString();
            auto projectId = body.getProperty ("projectId", "").toString();

            juce::MessageManager::callAsync ([this, st, trackId, pluginPath, projectId]() {
                st->ok = engine.loadPluginOnTrack (trackId, pluginPath, projectId, st->pluginName, st->stateRestored, st->errMsg);
                st->done.signal();
            });
            st->done.wait (20000);

            d->setProperty ("ok", st->ok);
            if (st->ok)
            {
                d->setProperty ("pluginName", st->pluginName);
                d->setProperty ("stateRestored", st->stateRestored);
            }
            else
            {
                d->setProperty ("error", st->errMsg.isNotEmpty() ? st->errMsg : "Timed out loading VST3 plugin.");
            }
            return obj;
        }

        if (method == "POST" && path == "/api/track/save-state")
        {
            struct SaveState { bool ok = false; int bytes = 0; juce::WaitableEvent done; };
            auto st = std::make_shared<SaveState>();
            auto trackId = body.getProperty ("trackId", "").toString();
            auto projectId = body.getProperty ("projectId", "").toString();

            juce::MessageManager::callAsync ([this, st, trackId, projectId]() {
                st->ok = engine.saveTrackState (trackId, projectId, st->bytes);
                st->done.signal();
            });
            st->done.wait (10000);

            d->setProperty ("ok", st->ok);
            d->setProperty ("bytes", st->bytes);
            return obj;
        }

        if (method == "POST" && path == "/api/tracks/save-states")
        {
            struct SaveAllState { int savedCount = 0; juce::WaitableEvent done; };
            auto st = std::make_shared<SaveAllState>();
            auto projectId = body.getProperty ("projectId", "").toString();

            juce::MessageManager::callAsync ([this, st, projectId]() {
                st->savedCount = engine.saveAllTrackStates (projectId);
                st->done.signal();
            });
            st->done.wait (15000);

            d->setProperty ("ok", true);
            d->setProperty ("savedCount", st->savedCount);
            return obj;
        }

        if (method == "POST" && path == "/api/track/delete-state")
        {
            auto projectId = body.getProperty ("projectId", "").toString();
            auto trackId = body.getProperty ("trackId", "").toString();
            bool ok = engine.deleteTrackState (projectId, trackId);
            d->setProperty ("ok", ok);
            return obj;
        }

        if (method == "POST" && path == "/api/track/remove-plugin")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            juce::MessageManager::callAsync ([this, trackId]() {
                engine.removePluginOnTrack (trackId);
            });
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/tracks/clear")
        {
            juce::WaitableEvent done;
            juce::MessageManager::callAsync ([&]() {
                engine.clearAllTracks();
                done.signal();
            });
            done.wait (3000);
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/track/open-editor")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            bool ok = false;
            juce::WaitableEvent done;
            juce::MessageManager::callAsync ([&]() {
                ok = engine.openEditorForTrack (trackId);
                done.signal();
            });
            done.wait (5000);
            d->setProperty ("ok", ok);
            return obj;
        }

        if (method == "POST" && path == "/api/track/close-editor")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            bool ok = false;
            juce::WaitableEvent done;
            juce::MessageManager::callAsync ([&]() {
                ok = engine.closeEditorForTrack (trackId);
                done.signal();
            });
            done.wait (3000);
            d->setProperty ("ok", ok);
            return obj;
        }

        if (method == "POST" && path == "/api/track/embed-editor")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            int x = int (body.getProperty ("x", 0));
            int y = int (body.getProperty ("y", 0));
            int w = int (body.getProperty ("width", 0));
            int h = int (body.getProperty ("height", 0));
            bool visible = bool (body.getProperty ("visible", false));
            bool ok = false;
            juce::WaitableEvent done;
            juce::MessageManager::callAsync ([&]() {
                ok = engine.syncEmbeddedEditor (trackId, x, y, w, h, visible);
                done.signal();
            });
            done.wait (5000);
            d->setProperty ("ok", ok);
            return obj;
        }

        if (method == "POST" && path == "/api/track/hide-editors")
        {
            juce::MessageManager::callAsync ([this]() {
                engine.hideAllEditors();
            });
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/track/panic")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            if (trackId.isNotEmpty())
                engine.allNotesOff (trackId);
            else
                engine.allNotesOffAll();
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/track/volume")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            float vol = (float) double (body.getProperty ("volume", 0.8));
            bool muted = bool (body.getProperty ("muted", false));
            engine.setTrackVolume (trackId, vol, muted);
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/track/midi")
        {
            auto trackId = body.getProperty ("trackId", "").toString();
            int note = int (body.getProperty ("note", 60));
            int vel = int (body.getProperty ("velocity", 100));
            bool isOn = bool (body.getProperty ("isNoteOn", true));
            int ch = int (body.getProperty ("channel", 1));
            double delayMs = double (body.getProperty ("delayMs", 0.0));
            engine.pushMidiNote (trackId, note, vel, isOn, ch, delayMs);
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/track/midi-batch")
        {
            auto eventsVar = body.getProperty ("events", juce::var());
            if (auto* arr = eventsVar.getArray())
            {
                for (const auto& ev : *arr)
                {
                    auto type = ev.getProperty ("type", "note").toString();
                    auto trackId = ev.getProperty ("trackId", "").toString();
                    if (type == "panic")
                    {
                        if (trackId.isNotEmpty())
                            engine.allNotesOff (trackId);
                        else
                            engine.allNotesOffAll();
                    }
                    else
                    {
                        int note = int (ev.getProperty ("note", 60));
                        int vel = int (ev.getProperty ("velocity", 100));
                        bool isOn = bool (ev.getProperty ("isNoteOn", true));
                        int ch = int (ev.getProperty ("channel", 1));
                        double delayMs = double (ev.getProperty ("delayMs", 0.0));
                        engine.pushMidiNote (trackId, note, vel, isOn, ch, delayMs);
                    }
                }
            }
            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/sequence/sync")
        {
            std::vector<TrackSequenceData> sequences;
            if (auto* tracksArr = body.getProperty ("tracks", juce::var()).getArray())
            {
                sequences.reserve ((size_t) tracksArr->size());
                for (const auto& trVar : *tracksArr)
                {
                    TrackSequenceData td;
                    td.trackId = trVar.getProperty ("trackId", "").toString();
                    if (td.trackId.isEmpty())
                        continue;
                    if (auto* evArr = trVar.getProperty ("events", juce::var()).getArray())
                    {
                        td.events.reserve ((size_t) evArr->size());
                        for (const auto& ev : *evArr)
                        {
                            td.events.push_back ({
                                double (ev.getProperty ("beat", 0.0)),
                                int (ev.getProperty ("channel", 1)),
                                int (ev.getProperty ("pitch", 60)),
                                int (ev.getProperty ("velocity", 100)),
                                bool (ev.getProperty ("isNoteOn", true))
                            });
                        }
                    }
                    sequences.push_back (std::move (td));
                }
            }
            engine.syncTrackSequences (sequences);

            auto transportVar = body.getProperty ("transport", juce::var());
            if (transportVar.isObject())
            {
                bool playing = bool (transportVar.getProperty ("playing", false));
                double bpm = double (transportVar.getProperty ("bpm", 120.0));
                double pos = double (transportVar.getProperty ("positionBeats", 0.0));
                bool loopEnabled = bool (transportVar.getProperty ("loopEnabled", false));
                double loopStartBeat = double (transportVar.getProperty ("loopStartBeat", 0.0));
                double loopEndBeat = double (transportVar.getProperty ("loopEndBeat", 16.0));
                engine.setTransportExtended (playing, bpm, pos, loopEnabled, loopStartBeat, loopEndBeat);
            }

            d->setProperty ("ok", true);
            return obj;
        }

        if (method == "POST" && path == "/api/transport")
        {
            bool playing = bool (body.getProperty ("playing", false));
            double bpm = double (body.getProperty ("bpm", 120.0));
            double pos = double (body.getProperty ("positionBeats", 0.0));
            if (body.hasProperty ("loopEnabled"))
            {
                bool loopEnabled = bool (body.getProperty ("loopEnabled", false));
                double loopStartBeat = double (body.getProperty ("loopStartBeat", 0.0));
                double loopEndBeat = double (body.getProperty ("loopEndBeat", 16.0));
                engine.setTransportExtended (playing, bpm, pos, loopEnabled, loopStartBeat, loopEndBeat);
            }
            else
            {
                engine.setTransport (playing, bpm, pos);
            }
            d->setProperty ("ok", true);
            return obj;
        }

        d->setProperty ("ok", false);
        d->setProperty ("error", "Unknown route: " + path);
        return obj;
    }

    VstHostEngine& engine;
    juce::StreamingSocket listener;
    std::atomic<int> activeWorkers { 0 };
};

class KlangVstHostApp : public juce::JUCEApplication
{
public:
    const juce::String getApplicationName() override { return "DompicSTUDIO VST3 Host"; }
    const juce::String getApplicationVersion() override { return "0.1.0"; }
    bool moreThanOneInstanceAllowed() override { return false; }

    void initialise (const juce::String&) override
    {
        engine = std::make_unique<VstHostEngine>();
        server = std::make_unique<LocalHttpBridgeServer> (*engine);
        server->startThread();
    }

    void shutdown() override
    {
        server.reset();
        engine.reset();
    }

private:
    std::unique_ptr<VstHostEngine> engine;
    std::unique_ptr<LocalHttpBridgeServer> server;
};

START_JUCE_APPLICATION (KlangVstHostApp)
