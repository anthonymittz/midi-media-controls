async function sendMediaCommand(command) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      func: (cmd) => {
        const mediaElements = document.querySelectorAll("video, audio");
        mediaElements.forEach((media) => {
          if (cmd === "play") media.play();
          else if (cmd === "pause") media.pause();
          else if (cmd === "play-pause") media.paused ? media.play() : media.pause();
          else if (cmd === "rewind") media.currentTime = Math.max(0, media.currentTime - 10);
          else if (cmd === "rewind-5") media.currentTime = Math.max(0, media.currentTime - 5);
          else if (cmd === "forward-5") media.currentTime += 5;
          else if (cmd === "forward") media.currentTime += 10;
          else if (cmd === "mute") media.muted = !media.muted;
        });
      },
      args: [command]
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
