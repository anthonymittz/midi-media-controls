(() => {
  if (window.__mediaMidiPageLoaded) return;
  window.__mediaMidiPageLoaded = true;

  const DEFAULT_MAPPINGS = {
    rewind: { status: 0xB0, data1: 43, data2: 127 },
    play: { status: 0xB0, data1: 41, data2: 127 },
    pause: { status: 0xB0, data1: 42, data2: 127 },
    forward: { status: 0xB0, data1: 44, data2: 127 },
    loop: { status: 0xB0, data1: 45, data2: 127 }
  };

  let midiMappings = { ...DEFAULT_MAPPINGS };
  let midiAccess = null;
  let selectedDeviceId = "";
  let isLearning = false;
  let skipSeconds = 5;
  let logMidi = false;

  function getLoopState() {
    try {
      const raw = document.documentElement.dataset.mediaMidiLoop;
      if (raw) return JSON.parse(raw);
    } catch { }
    return { state: "off", a: null, b: null };
  }

  function setLoopState(loop) {
    window.__mediaMidiLoop = loop;
    document.documentElement.dataset.mediaMidiLoop = JSON.stringify(loop);
  }

  function executeMediaAction(cmd) {
    const loop = getLoopState();

    document.querySelectorAll("video, audio").forEach((media) => {
      if (!media.__midiLoopAttached) {
        media.__midiLoopAttached = true;
        media.addEventListener("timeupdate", () => {
          const current = getLoopState();
          if (current.state === "looping" && current.a !== null && current.b !== null) {
            if (media.currentTime >= current.b || media.currentTime < current.a - 0.5) {
              media.currentTime = current.a;
            }
          }
        });
      }

      if (cmd === "play") {
        media.play();
      } else if (cmd === "pause") {
        media.pause();
      } else if (cmd === "rewind") {
        media.currentTime = Math.max(0, media.currentTime - skipSeconds);
      } else if (cmd === "forward") {
        media.currentTime += skipSeconds;
      } else if (cmd === "loop") {
        if (loop.state === "off") {
          loop.a = media.currentTime;
          loop.b = null;
          loop.state = "a-set";
        } else if (loop.state === "a-set") {
          if (media.currentTime > loop.a + 0.1) {
            loop.b = media.currentTime;
            loop.state = "looping";
            media.currentTime = loop.a;
          } else {
            loop.a = null;
            loop.b = null;
            loop.state = "off";
          }
        } else {
          loop.a = null;
          loop.b = null;
          loop.state = "off";
        }
        setLoopState(loop);
      }
    });
  }

  function handleMIDIMessage(event) {
    const [status, data1, data2 = 0] = event.data;
    if (status >= 0xF8) return;

    if (logMidi) {
      const typeNibble = status & 0xF0;
      const ch = (status & 0x0F) + 1;
      const label =
        typeNibble === 0xB0
          ? `CC Ch${ch} #${data1}`
          : typeNibble === 0x90
            ? `Note Ch${ch} #${data1}`
            : `0x${status.toString(16)} #${data1}`;
      console.log(`[media-midi-controls] ${label} val=${data2}`);
    }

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
      {
        source: "media-midi-page",
        type: "DEVICES_UPDATED",
        devices,
        selectedDeviceId,
        hasMidiAccess: Boolean(midiAccess)
      },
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
    }
    broadcastDevices();
  }

  async function initMIDI() {
    try {
      midiAccess = await navigator.requestMIDIAccess();
      bindSelectedInput();
      midiAccess.onstatechange = bindSelectedInput;
    } catch (err) {
      broadcastDevices();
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
        midiMappings = { ...DEFAULT_MAPPINGS, ...event.data.mappings };
      }
    } else if (event.data.type === "SET_SKIP_SECONDS") {
      if (Number(event.data.skipSeconds) > 0) {
        skipSeconds = Number(event.data.skipSeconds);
      }
    } else if (event.data.type === "SET_LOG_MIDI") {
      logMidi = Boolean(event.data.logMidi);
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
