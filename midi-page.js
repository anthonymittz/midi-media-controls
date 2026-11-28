(() => {
  if (window.__mediaMidiPageLoaded) return;
  window.__mediaMidiPageLoaded = true;

  const DEFAULT_MAPPINGS = {
    rewind: { status: 0xB0, data1: 43, data2: 127 },
    play: { status: 0xB0, data1: 41, data2: 127 },
    pause: { status: 0xB0, data1: 42, data2: 127 },
    forward: { status: 0xB0, data1: 44, data2: 127 },
    loop: { status: 0xB0, data1: 45, data2: 127 },
    "hold-play": { status: 0xB0, data1: 46, data2: 127 },
    "metro-toggle": { status: 0xB0, data1: 47, data2: 127 },
    "metro-tap": { status: 0xB0, data1: 48, data2: 127 }
  };

  let midiMappings = { ...DEFAULT_MAPPINGS };
  let midiAccess = null;
  let selectedDeviceId = "";
  let expectedChannel = "any"; // "any" or "1".."16"
  let isLearning = false;
  let deviceDisconnected = false;
  let skipSeconds = 5;
  let logMidi = false;
  let lastLoggedDevicesSignature = "";
  let activeSeekTimer = null;
  let activeSeekDirection = null;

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
    if (cmd === "metro-toggle" || cmd === "metro-tap") {
      window.postMessage({ source: "media-midi-page", type: "METRO_ACTION", action: cmd }, "*");
      return;
    }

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

      if (cmd === "play-pause") {
        media.paused ? media.play() : media.pause();
      } else if (cmd === "play") {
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
      } else if (cmd === "hold-play-start") {
        const startPos =
          loop.state === "looping" && loop.a !== null ? loop.a : media.currentTime;
        media.__midiHoldOrigin = startPos;
        media.currentTime = startPos;
        media.play();
      } else if (cmd === "hold-play-release") {
        if (typeof media.__midiHoldOrigin === "number") {
          media.pause();
          media.currentTime = media.__midiHoldOrigin;
          media.__midiHoldOrigin = null;
        }
      }
    });
  }
  function startContinuousSeek(direction) {
    executeMediaAction(direction);

    if (activeSeekDirection === direction && activeSeekTimer) return;
    stopContinuousSeek();

    activeSeekDirection = direction;
    activeSeekTimer = setTimeout(() => {
      activeSeekTimer = setInterval(() => {
        executeMediaAction(direction);
      }, 120);
    }, 250);
  }

  function stopContinuousSeek(direction) {
    if (direction && activeSeekDirection !== direction) return;
    clearTimeout(activeSeekTimer);
    clearInterval(activeSeekTimer);
    activeSeekTimer = null;
    activeSeekDirection = null;
  }

  window.addEventListener("blur", () => stopContinuousSeek());

  function handleMIDIMessage(event) {
    const [status, data1, data2 = 0] = event.data;
    if (status >= 0xF8) return;

    const typeNibble = status & 0xF0;
    const msgChannel = String((status & 0x0F) + 1);

    if (logMidi) {
      const label =
        typeNibble === 0xB0
          ? `CC Ch${msgChannel} #${data1}`
          : typeNibble === 0x90
            ? `Note Ch${msgChannel} #${data1}`
            : `0x${status.toString(16)} #${data1}`;
      console.log(`[media-midi-controls] ${label} val=${data2}`);
    }

    if (expectedChannel !== "any" && msgChannel !== expectedChannel) {
      return;
    }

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

    const playB = midiMappings.play;
    const pauseB = midiMappings.pause;
    const playPauseShared =
      playB &&
      pauseB &&
      (playB.status & 0xF0) === (pauseB.status & 0xF0) &&
      playB.data1 === pauseB.data1 &&
      ((playB.status & 0xF0) === 0x90 || playB.data2 === pauseB.data2);

    for (const [action, binding] of Object.entries(midiMappings)) {
      if (!binding || binding.unmapped || typeof binding.status !== "number") continue;
      const bindingType = binding.status & 0xF0;

      if (playPauseShared && (action === "play" || action === "pause")) {
        if (action === "pause") continue;
        if (typeNibble === 0x90) {
          if (bindingType === 0x90 && data1 === binding.data1 && data2 > 0) {
            executeMediaAction("play-pause");
          }
        } else if (typeNibble === bindingType && data1 === binding.data1 && data2 === binding.data2) {
          executeMediaAction("play-pause");
        }
        continue;
      }

      if (action === "hold-play") {
        if (bindingType === 0x90) {
          if (typeNibble === 0x90 && data1 === binding.data1 && data2 > 0) {
            executeMediaAction("hold-play-start");
          } else if ((typeNibble === 0x80 || (typeNibble === 0x90 && data2 === 0)) && data1 === binding.data1) {
            executeMediaAction("hold-play-release");
          }
        } else if (typeNibble === bindingType && data1 === binding.data1) {
          if (data2 === binding.data2 && data2 > 0) {
            executeMediaAction("hold-play-start");
          } else if (data2 === 0) {
            executeMediaAction("hold-play-release");
          }
        }
        continue;
      }

      if (action === "rewind" || action === "forward") {
        if (bindingType === 0x90) {
          if (typeNibble === 0x90 && data1 === binding.data1 && data2 > 0) {
            startContinuousSeek(action);
          } else if ((typeNibble === 0x80 || (typeNibble === 0x90 && data2 === 0)) && data1 === binding.data1) {
            stopContinuousSeek(action);
          }
        } else if (typeNibble === bindingType && data1 === binding.data1) {
          if (data2 === binding.data2 && data2 > 0) {
            startContinuousSeek(action);
          } else if (data2 === 0) {
            stopContinuousSeek(action);
          }
        }
        continue;
      }

      if (typeNibble === 0x90) {
        if (bindingType === 0x90 && data1 === binding.data1 && data2 > 0) {
          executeMediaAction(action);
        }
      } else {
        if (typeNibble === bindingType && data1 === binding.data1 && data2 === binding.data2) {
          executeMediaAction(action);
        }
      }
    }
  }
  function logFoundDevices() {
    if (!logMidi || !midiAccess) return;
    const connectedInputs = Array.from(midiAccess.inputs.values()).filter(
      (i) => i.state === "connected"
    );

    const list = connectedInputs.map(
      (i) => `${i.name || "Unnamed Device"} (id: ${i.id})${i.id === selectedDeviceId ? " [ACTIVE]" : ""}`
    );

    const signature = JSON.stringify(list);
    if (signature === lastLoggedDevicesSignature) return;
    lastLoggedDevicesSignature = signature;

    if (connectedInputs.length === 0) {
      console.log("[media-midi-controls] Found MIDI devices: none");
    } else {
      console.log(`[media-midi-controls] Found ${connectedInputs.length} MIDI device(s):`, list);
    }
  }

  function broadcastDevices() {
    const connectedInputs = midiAccess
      ? Array.from(midiAccess.inputs.values()).filter((i) => i.state === "connected")
      : [];

    const nameCounts = {};
    const devices = connectedInputs.map((i) => {
      const baseName = i.name || `MIDI Device (${i.id})`;
      nameCounts[baseName] = (nameCounts[baseName] || 0) + 1;
      const displayName = nameCounts[baseName] > 1 ? `${baseName} #${nameCounts[baseName]}` : baseName;
      return { id: i.id, name: displayName };
    });

    window.postMessage(
      {
        source: "media-midi-page",
        type: "DEVICES_UPDATED",
        devices,
        selectedDeviceId,
        hasMidiAccess: Boolean(midiAccess),
        deviceDisconnected
      },
      "*"
    );
  }

  async function bindSelectedInput() {
    if (!midiAccess) return;
    const inputs = Array.from(midiAccess.inputs.values()).filter(
      (i) => i.state === "connected"
    );

    if (selectedDeviceId !== "none" && inputs.length > 0) {
      const exists = inputs.some((i) => i.id === selectedDeviceId);
      if (!exists) {
        selectedDeviceId = inputs.at(0).id;
      }
    }

    for (const input of inputs) {
      input.onmidimessage = null;
      if (input.id === selectedDeviceId) {
        try {
          if (input.connection !== "open") {
            await input.open();
          }
        } catch (err) {
          console.warn("[media-midi-controls] Failed to open MIDI port:", err);
        }
        input.onmidimessage = handleMIDIMessage;
      }
    }

    logFoundDevices();
    broadcastDevices();
  }

  async function initMIDI() {
    try {
      midiAccess = await navigator.requestMIDIAccess();
      deviceDisconnected = false;
      await bindSelectedInput();

      midiAccess.onstatechange = (event) => {
        if (event.port.type === "input" && event.port.state === "disconnected") {
          deviceDisconnected = true;
        }
        bindSelectedInput();
      };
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
    } else if (event.data.type === "SET_MIDI_CHANNEL") {
      expectedChannel = event.data.channel || "any";
    } else if (event.data.type === "SET_MAPPINGS") {
      if (event.data.mappings && typeof event.data.mappings === "object") {
        midiMappings = { ...event.data.mappings };
      }
    } else if (event.data.type === "SET_SKIP_SECONDS") {
      if (Number(event.data.skipSeconds) > 0) {
        skipSeconds = Number(event.data.skipSeconds);
      }
    } else if (event.data.type === "SET_LOG_MIDI") {
      logMidi = Boolean(event.data.logMidi);
      if (logMidi) {
        lastLoggedDevicesSignature = "";
        logFoundDevices();
      }
    } else if (event.data.type === "START_LEARN") {
      isLearning = true;
    } else if (event.data.type === "CANCEL_LEARN") {
      isLearning = false;
    } else if (event.data.type === "REQUEST_MIDI") {
      initMIDI();
    }
  });

  async function autoConnectIfPermitted() {
    if (!navigator.permissions || !navigator.permissions.query) {
      broadcastDevices();
      return;
    }

    try {
      const status = await navigator.permissions.query({ name: "midi" });
      if (status.state === "granted") {
        await initMIDI();
      } else {
        broadcastDevices();
      }
    } catch {
      broadcastDevices();
    }
  }

  autoConnectIfPermitted();
})();
