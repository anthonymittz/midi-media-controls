if (!window.__mediaMidiContentLoaded) {
  window.__mediaMidiContentLoaded = true;

  const script = document.createElement("script");
  script.src = browser.runtime.getURL("midi-page.js");
  (document.head || document.documentElement).appendChild(script);
  script.onload = () => script.remove();

  let latestDevices = [];
  let currentSelectedId = "";
  let currentSelectedName = "";
  let cachedProfiles = {};
  let hasMidiAccess = false;
  let deviceDisconnected = false;
  let storedSnapshot = null;

  function applyStoredProfileForName(name) {
    const profile = cachedProfiles[name] || cachedProfiles["__default__"];
    if (!profile) return;

    window.postMessage(
      { source: "media-midi-content", type: "SET_MIDI_CHANNEL", channel: profile.channel || "any" },
      "*"
    );
    if (profile.mappings) {
      window.postMessage(
        { source: "media-midi-content", type: "SET_MAPPINGS", mappings: profile.mappings },
        "*"
      );
    }
  }

  function pushStoredSettingsToPage() {
    if (!storedSnapshot) return;
    const stored = storedSnapshot;

    if (stored.deviceProfiles && typeof stored.deviceProfiles === "object") {
      cachedProfiles = stored.deviceProfiles;
    }
    if (stored.selectedDeviceName) {
      currentSelectedName = stored.selectedDeviceName;
    }
    if (stored.selectedDeviceId) {
      currentSelectedId = stored.selectedDeviceId;
      window.postMessage(
        { source: "media-midi-content", type: "GET_DEVICES", savedDeviceId: currentSelectedId },
        "*"
      );
    }

    if (cachedProfiles[currentSelectedName] || cachedProfiles["__default__"]) {
      applyStoredProfileForName(currentSelectedName);
    } else {
      if (stored.midiMappings) {
        window.postMessage(
          { source: "media-midi-content", type: "SET_MAPPINGS", mappings: stored.midiMappings },
          "*"
        );
      }
      window.postMessage(
        { source: "media-midi-content", type: "SET_MIDI_CHANNEL", channel: stored.midiChannel || "any" },
        "*"
      );
    }

    if (stored.skipSeconds) {
      window.postMessage(
        { source: "media-midi-content", type: "SET_SKIP_SECONDS", skipSeconds: Number(stored.skipSeconds) },
        "*"
      );
    }

    window.postMessage(
      { source: "media-midi-content", type: "SET_LOG_MIDI", logMidi: Boolean(stored.logMidi) },
      "*"
    );
  }

  browser.storage.local
    .get([
      "selectedDeviceId",
      "selectedDeviceName",
      "deviceProfiles",
      "midiMappings",
      "skipSeconds",
      "logMidi",
      "midiChannel"
    ])
    .then((stored) => {
      storedSnapshot = stored;
      pushStoredSettingsToPage();
    });

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== "media-midi-page") return;

    if (event.data.type === "MIDI_PAGE_READY") {
      pushStoredSettingsToPage();
    } else if (event.data.type === "DEVICES_UPDATED") {
      latestDevices = event.data.devices;
      currentSelectedId = event.data.selectedDeviceId;
      hasMidiAccess = Boolean(event.data.hasMidiAccess);
      deviceDisconnected = Boolean(event.data.deviceDisconnected);

      const activeDev = latestDevices.find((d) => d.id === currentSelectedId);
      if (activeDev && activeDev.name !== currentSelectedName) {
        currentSelectedName = activeDev.name;
        applyStoredProfileForName(currentSelectedName);
      }
      browser.storage.local.set({
        selectedDeviceId: currentSelectedId,
        selectedDeviceName: currentSelectedName
      });
    } else if (event.data.type === "MIDI_LEARN_CAPTURED") {
      browser.runtime.sendMessage({
        type: "MIDI_LEARN_CAPTURED",
        binding: event.data.binding
      }).catch(() => { });
    } else if (event.data.type === "METRO_ACTION") {
      if (document.hidden) return;
      browser.runtime.sendMessage({
        type: "MIDI_METRO_ACTION",
        action: event.data.action
      }).catch(() => { });
    }
  });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "GET_MIDI_DEVICES") {
      window.postMessage(
        { source: "media-midi-content", type: "GET_DEVICES", savedDeviceId: currentSelectedId },
        "*"
      );
      sendResponse({
        devices: latestDevices,
        selectedDeviceId: currentSelectedId,
        hasMidiAccess,
        deviceDisconnected
      });
      return true;
    } else if (message.type === "SET_MIDI_DEVICE") {
      currentSelectedId = message.deviceId;
      if (typeof message.deviceName === "string") {
        currentSelectedName = message.deviceName;
      }
      browser.storage.local.set({
        selectedDeviceId: currentSelectedId,
        selectedDeviceName: currentSelectedName
      });
      window.postMessage(
        { source: "media-midi-content", type: "SET_DEVICE", deviceId: currentSelectedId },
        "*"
      );
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "SET_MIDI_CHANNEL") {
      window.postMessage(
        { source: "media-midi-content", type: "SET_MIDI_CHANNEL", channel: message.channel },
        "*"
      );
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "SET_MIDI_MAPPINGS") {
      window.postMessage(
        { source: "media-midi-content", type: "SET_MAPPINGS", mappings: message.mappings },
        "*"
      );
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "SET_SKIP_SECONDS") {
      window.postMessage(
        { source: "media-midi-content", type: "SET_SKIP_SECONDS", skipSeconds: message.skipSeconds },
        "*"
      );
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "SET_LOG_MIDI") {
      window.postMessage(
        { source: "media-midi-content", type: "SET_LOG_MIDI", logMidi: message.logMidi },
        "*"
      );
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "START_MIDI_LEARN") {
      window.postMessage({ source: "media-midi-content", type: "START_LEARN" }, "*");
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "CANCEL_MIDI_LEARN") {
      window.postMessage({ source: "media-midi-content", type: "CANCEL_LEARN" }, "*");
      sendResponse({ ok: true });
      return true;
    } else if (message.type === "SHOW_MIDI_PROMPT_BUTTON") {
      if (document.getElementById("midi-enable-overlay")) return;

      const btn = document.createElement("button");
      btn.id = "midi-enable-overlay";
      btn.textContent = "Click here to allow Web MIDI on this site";
      Object.assign(btn.style, {
        position: "fixed",
        top: "16px",
        right: "16px",
        zIndex: "999999",
        padding: "12px 18px",
        background: "#1e1e1e",
        color: "#ffffff",
        border: "1px solid #666666",
        borderRadius: "3px",
        fontSize: "13px",
        fontWeight: "600",
        cursor: "pointer",
        boxShadow: "0 4px 12px rgba(0,0,0,0.4)"
      });

      btn.addEventListener("click", () => {
        window.postMessage({ source: "media-midi-content", type: "REQUEST_MIDI" }, "*");
        btn.remove();
      });

      document.body.appendChild(btn);
      sendResponse({ ok: true });
      return true;
    }
  });
}
