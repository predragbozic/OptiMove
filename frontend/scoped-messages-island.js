let viewHost = null;
let viewKey = "";
let version = 0;
let islands = null;

export function scopedMessagesFocus() {
  const active = document.activeElement;
  return viewHost?.contains(active) ? active : null;
}

export function syncScopedMessages(panel, view, restoreFocus) {
  const current = ++version;
  const slot = panel.querySelector("[data-scoped-messages-slot]");
  if (!slot || !view) {
    if (viewHost) islands?.unmountIsland(viewHost);
    viewHost = null;
    viewKey = "";
    return;
  }
  if (!viewHost || viewKey !== view.key) {
    if (viewHost) islands?.unmountIsland(viewHost);
    viewHost = document.createElement("div");
    viewKey = view.key;
  }
  const host = viewHost;
  slot.replaceWith(host);
  if (restoreFocus && host.contains(restoreFocus)) restoreFocus.focus({ preventScroll: true });
  void import("./react-build/islands.js").then(module => {
    islands = module;
    if (current !== version || !host.isConnected) return;
    const Component = view.start ? module.ScopedMessageStart : module.ScopedMessagesPanel;
    module.mountIsland(host, Component, view.props, { name: "scoped_messages" });
  }).catch(() => {
    if (current === version && host.isConnected) host.textContent = "The message composer is unavailable.";
  });
}
