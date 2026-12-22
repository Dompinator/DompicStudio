# Bygga DompicSTUDIO för Windows med riktig Vital / VST3-support

DompicSTUDIO fungerar i **två lägen**:

1. **Webbläge (preview i AI Studio):** Hela DAW:en körs direkt i webbläsaren utan native VST3-host. Du har inbyggda instrument (**Piano**, **Synths**, **Basses** inkl. **DompicReese** & **Organ Bass**), MIDI-pianorulle, BPM, tracks, loopbara MIDI-zoner, samt Preview Synth + valfri Web MIDI-utgång.
2. **Windows-program (med Vital `.vst3`):** Tauri paketerar samma DAW tillsammans med den inbyggda **C++/JUCE VST3-hosten** (`desktop/vst-host/`), som skannar `C:\Program Files\Common Files\VST3` och öppnar riktiga VST3-plugins som **Vital** med plugin-fönster, MIDI och Windows-ljudkort.

## Steg för att få din Windows-installer (`.exe`)

1. **Pusha projektet till GitHub** via GitHub-knappen i AI Studio.
2. Öppna ditt repo på GitHub och gå till fliken **Actions**.
3. Workflowen **Build Windows Installer (with VST3 Host)** startar automatiskt (eller kör den manuellt via **Run workflow**).
4. När bygget är klart, klicka på körningen och ladda ner **DompicSTUDIO-Windows-Installer** (`.exe`).
5. Installera och starta **DompicSTUDIO** på Windows:
   - Tryck **+** uppe till vänster i Track-listan → **Add VST**.
   - Klicka **Scan VST3** och sök efter **Vital** (`C:\Program Files\Common Files\VST3\Vital.vst3`), lägg till den i **+**-menyn.
   - Välj **Vital** i **+**-menyn för att skapa en track och klicka **Open Plugin Window** under **Instrument**-fliken längst ner för att öppna Vitals riktiga GUI!
   - Dubbelklicka i Vitals track-rad för att skapa en **1-Bar MIDI-zon** och börja rita noter i pianorullen.

## Bra att veta

- `Vital.vst3` paketeras inte in i installern – se till att du har **Vital** installerat lokalt på Windows (`C:\Program Files\Common Files\VST3\Vital.vst3`).
- Om GitHub Actions visar ett kompileringsfel i första körningen (t.ex. CMake/JUCE/Tauri-version), kopiera felmeddelandet så fixar vi det direkt.
