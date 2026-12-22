// Opening TokenPulse beside the page, in Chrome's side panel. The Firefox build swaps this file
// for sidepanel.firefox.js, which uses Firefox's sidebar (scripts/pack.mjs).

export const canOpenSide = () => Boolean(chrome.sidePanel?.open);

// Call straight from a click: the browser only opens it in answer to the person's own action.
export async function openSide() {
  const win = await chrome.windows.getCurrent();
  await chrome.sidePanel.open({ windowId: win.id });
}

// The toolbar button opens the popup, not the side panel.
export function popupOnToolbarClick() {
  return chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false })?.catch(() => {});
}
