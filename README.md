# MIDI Media Controls

A lightweight Firefox extension for controlling HTML5 `<video>` and `<audio>` playback with hardware MIDI controllers. Built for transcribing, practicing, and looping parts of songs directly in the Firefox browser.

## Features

- **Transport & A-B Looping**  
Control Play, Pause, Rewind, Forward, Mute, and A-B Loop points via MIDI or the toolbar popup.  

- **Smart Shared Play/Pause**  
Mapping Play and Pause to the same hardware button toggles playback automatically.  

- **Hold Play**  
Plays from the loop start (or current position) while held down, then pauses and returns to the starting point on release.  

- **Fine Loop Editing & Saved Loops**  
Nudge loop start (`A`) and end (`B`) boundaries with the mouse wheel (`Scroll` for +/- 0.05s, `Shift + Scroll` for +/- 1.0s), save named loops per page, and export/import backups as JSON.  

- **Polyrhythmic Metronome**  
Persistent metronome with scroll-adjustable BPM (`Scroll` +/- 1, `Shift + Scroll` +/- 10), Tap Tempo, volume fader, and `A / B` polyrhythm subdivisions.  

- **Per-Device MIDI Profiles**  
Stores separate MIDI channel filters and CC/Note mappings for each connected controller.

## First-Time Setup

1. Open a webpage with media (`https://...`) and click the extension icon in the toolbar.
2. Click **Request Page MIDI Access**, then click the confirmation button that appears in the top-right corner of the page.
3. Open the **MIDI** tab in the popup and select your controller from **MIDI Input Device**.

## Example: 4-Button MIDI Footswitch Setup

For hands-free instrument practice with a 4-switch foot controller (Switches A, B, C, and D):

| Footswitch | Mapped Action(s) | Behavior |
| :--- | :--- | :--- |
| **Switch A** | **Rewind** | Jumps back by the configured skip interval (default: 5s). |
| **Switch B** | **Play** + **Pause** | Map both actions to Switch B to toggle Play and Pause with one button. |
| **Switch C** | **Loop** | Press once to set point A, press again to set point B and loop, press a third time to clear. |
| **Switch D** | **Metronome** (or **Hold Play**) | Toggles the metronome on/off, or auditions a phrase only while the switch is held down. |

### How to Map the Footswitch

1. Open the **MIDI** tab in the extension popup.
2. Click the **Learn** button (target icon) next to **Rewind**, then press **Switch A**.
3. Click **Learn** next to **Play** and press **Switch B**. Click **Learn** next to **Pause** and press **Switch B** again so both share the same CC/Note message.
4. Click **Learn** next to **Loop** and press **Switch C**.
5. Click **Learn** next to **Metronome** (or **Hold Play**) and press **Switch D**.
6. Click **Unlearn** (`x`) on any remaining actions you do not want bound to default CC numbers.

## Project Structure

```text
.
├── manifest.json       # Extension manifest (MV3)
├── background.js       # Persistent metronome engine, toolbar icon state, tab messaging
├── midi-page.js        # MAIN-world Web MIDI listener and DOM media controller
├── midi-bridge.js      # Isolated content script relaying messages and stored profiles
├── popup.html          # Popup markup (Controls, Loops, MIDI tabs)
├── popup.css           # Popup stylesheet
├── popup.js            # Popup UI state, loop editor, and profile management
├── import.html         # Dedicated file-import page for JSON backups
├── import.js           # JSON validation and merge logic for loops and MIDI profiles
└── assets/             # Toolbar icons (SVG) and metronome samples (WAV)
```
