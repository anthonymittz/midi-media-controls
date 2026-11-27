async function sendMediaCommand(command) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  const stored = await browser.storage.local.get("skipSeconds");
  const skipSeconds = Number(stored.skipSeconds) > 0 ? Number(stored.skipSeconds) : 5;

  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: (cmd, step) => {
        const mediaElements = document.querySelectorAll("video, audio");
        mediaElements.forEach((media) => {
          if (cmd === "play") media.play();
          else if (cmd === "pause") media.pause();
          else if (cmd === "play-pause") media.paused ? media.play() : media.pause();
          else if (cmd === "rewind") media.currentTime = Math.max(0, media.currentTime - step);
          else if (cmd === "forward") media.currentTime += step;
          else if (cmd === "mute") media.muted = !media.muted;
        });
      },
      args: [command, skipSeconds]
    });
  } catch (err) {
    console.warn("Cannot inject script into this tab:", err);
  }
}

browser.runtime.onMessage.addListener((message) => {
  if (message.command) {
    sendMediaCommand(message.command);
  }
});
