// Klick auf das Erweiterungssymbol öffnet die App-Seite in einem Tab.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
});
