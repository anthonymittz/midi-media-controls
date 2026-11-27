(() => {
  if (window.__mediaMidiPageLoaded) return;
  window.__mediaMidiPageLoaded = true;

  const DEFAULT_MAPPINGS = {
    rewind: { status: 0xB0, data1: 43, data2: 127 },
    play: { status: 0xB0, data1: 41, data2: 127 },
    pause: { status: 0xB0, data1: 42, data2: 127 },
    forward: { status: 0xB0, data1: 44, data2: 127 }
  };

  let midiMappings = { ...DEFAULT_MAPPINGS };
  let midiAccess = null;
  let selectedDeviceId = "";
  let isLearning = false;

  function executeMediaAction(cmd) {
    const mediaElements = document.querySelectorAll("video, audio");
    console.log(`Executing MIDI action "${cmd}" on ${mediaElements.length} media element(s)`);
    mediaElements.forEach((media) => {
      if (cmd === "play") media.play();
      else if (cmd === "pause") media.pause();
      else if (cmd === "rewind") media.currentTime = Math.max(0, media.currentTime - 10);
      else if (cmd === "forward") media.currentTime += 10;
    });
  }

  function handleMIDIMessage(event) {
    const [status, data1, data2 = 0] = event.data;
    if (status >= 0xF8) return; // Ignore clock / active sensing

    console.log(
      `MIDI RX: status=0x${status.toString(16)} data1=${data1} data2=${data2}`,
      "Current mappings:",
      midiMappings
    );

    const typeNibble = status & 0xF0;

    if (isLearning) {
      if ((typeNibble === 0xB0 && data2 > 0) || (typeNibble === 0x90 && data2 > 0)) {
        isLearning = false;
        window.postMessage(
          {
            source: "media-midi-page",
            type: "MIDI_LEARN_CAPTURED",
            binding: { status, data1, data2 }
          },
          "*"
        );
      }
      return;
    }

    for (const [action, binding] of Object.entries(midiMappings)) {
      if (!binding || typeof binding.status !== "number") continue;

      if (typeNibble === 0x90) {
        if (status === binding.status && data1 === binding.data1 && data2 > 0) {
          executeMediaAction(action);
        }
      } else {
        if (status === binding.status && data1 === binding.data1 && data2 === binding.data2) {
          executeMediaAction(action);
        }
      }
    }
  }

  function broadcastDevices() {
    const devices = midiAccess
      ? Array.from(midiAccess.inputs.values()).map((i) => ({
        id: i.id,
        name: i.name || `MIDI Device (${i.id})`
      }))
      : [];
    window.postMessage(
      { source: "media-midi-page", type: "DEVICES_UPDATED", devices, selectedDeviceId },
      "*"
    );
  }

  function bindSelectedInput() {
    if (!midiAccess) return;
    const inputs = Array.from(midiAccess.inputs.values());

    if (selectedDeviceId !== "none" && inputs.length > 0) {
      const exists = inputs.some((i) => i.id === selectedDeviceId);
      if (!exists) {
        selectedDeviceId = inputs.at(0).id;
      }
    }

    for (const input of inputs) {
      input.onmidimessage = input.id === selectedDeviceId ? handleMIDIMessage : null;
      if (input.id === selectedDeviceId) {
        console.log(`Listening to MIDI device: ${input.name} (${input.id})`);
      }
    }
    broadcastDevices();
  }

  async function initMIDI() {
    try {
      midiAccess = await navigator.requestMIDIAccess();
      bindSelectedInput();
      midiAccess.onstatechange = bindSelectedInput;
    } catch (err) {
      console.warn("Web MIDI request failed:", err);
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.data?.source !== "media-midi-content") return;

    if (event.data.type === "GET_DEVICES") {
      if (event.data.savedDeviceId) selectedDeviceId = event.data.savedDeviceId;
      bindSelectedInput();
    } else if (event.data.type === "SET_DEVICE") {
      selectedDeviceId = event.data.deviceId;
      bindSelectedInput();
    } else if (event.data.type === "SET_MAPPINGS") {
      if (event.data.mappings && typeof event.data.mappings === "object") {
        midiMappings = event.data.mappings;
      }
    } else if (event.data.type === "START_LEARN") {
      isLearning = true;
    } else if (event.data.type === "CANCEL_LEARN") {
      isLearning = false;
    } else if (event.data.type === "REQUEST_MIDI") {
      initMIDI();
    }
  });

  initMIDI();
})();
