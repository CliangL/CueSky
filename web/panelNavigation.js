// Keep the original route objects, including any in-progress edits. A link
// to an existing parent should take the user there without stacking copies.
export function pushPanel(current, type) {
  for (let page = current; page; page = page.back)
    if ((page.type || page) === type) return page;
  return { type, back: current };
}

export function panelPath(modal) {
  const pages = [];
  for (let page = modal; page; page = page.back) pages.unshift(page);
  return pages;
}

// Only isolate the adjacent desktop. Previews and city pickers can live
// outside this subtree through portals, and nested dialogs own their keys.
export function isolateDesktop(layer) {
  const parent = layer.parentElement;
  const held = new Set();
  function isolate() {
    for (const node of parent.children) {
      if (node === layer || node.inert || node.classList.contains("toast")) continue;
      node.inert = true;
      held.add(node);
    }
  }
  isolate();
  const observer = new MutationObserver(isolate);
  observer.observe(parent, { childList: true });
  return () => {
    observer.disconnect();
    for (const node of held) node.inert = false;
  };
}

export function cycleTab(event) {
  const controls = Array.from(
    event.currentTarget.querySelectorAll(
      "button, input, select, textarea, a[href], summary, [tabindex], [contenteditable=true]",
    ),
  ).filter((node) =>
    node.tabIndex >= 0 && !node.matches(":disabled") &&
    !node.closest("[hidden], [inert]") && node.getClientRects().length &&
    getComputedStyle(node).visibility === "visible",
  );
  // WebKit can skip buttons when using its default tabbing preferences.
  // Advance by DOM order even from text fields, in both directions.
  event.preventDefault();
  if (!controls.length) return;
  const index = controls.indexOf(event.target);
  const step = event.shiftKey ? -1 : 1;
  const start = index < 0 && event.shiftKey ? 0 : index;
  controls[(start + step + controls.length) % controls.length].focus();
}
