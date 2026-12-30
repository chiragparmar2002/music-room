import { codeFromUrl } from '../shared/invite';
import { PANEL_PORT, type Command } from '../shared/types';
import { App } from './app';

// Chrome wakes this file up for events, so every listener is added straight away.
const app = new App();

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PANEL_PORT) app.addPanel(port);
});

chrome.runtime.onMessage.addListener((command: Command, _sender, respond) => {
  void app.run(command).then(respond);
  return true; // the answer comes later
});

// An invite link looks like a YouTube address. Show our own page instead.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  const code = change.url && codeFromUrl(change.url);
  if (code) void chrome.tabs.update(tabId, { url: chrome.runtime.getURL(`join.html#${code}`) });
});
