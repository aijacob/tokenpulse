// Opening TokenPulse beside the page, in Firefox's sidebar. scripts/pack.mjs puts this file in
// place of sidepanel.js for the Firefox build; Chrome uses its side panel instead.

export const canOpenSide = () => Boolean(globalThis.browser?.sidebarAction?.open);

// Call straight from a click: Firefox only opens the sidebar in answer to the person's own action.
export async function openSide() {
  await globalThis.browser.sidebarAction.open();
}

// Firefox's toolbar button always opens the popup.
export function popupOnToolbarClick() {
  return Promise.resolve();
}
