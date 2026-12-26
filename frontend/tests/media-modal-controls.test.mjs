import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

// Exercise both delegation roots in the real shell. No signed-in bootstrap or network.
test("Weekly player controls outside #content retry, enter full screen and close once", async (t) => {
  const dom = new JSDOM(readFileSync(new URL("../athlete.html", import.meta.url), "utf8"),
    { url: "https://example.test/athlete", pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const originals = new Map();
  const replace = (key, value) => {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  t.after(() => {
    window.close();
    for (const [key, previous] of originals) {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  });
  for (const key of [
    "window", "document", "location", "localStorage", "sessionStorage", "HTMLElement", "HTMLImageElement",
    "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "HTMLInputElement", "HTMLSelectElement",
    "HTMLTextAreaElement", "Node", "Element",
  ]) replace(key, window[key]);
  window.matchMedia = () => ({ matches: false });
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  let attempts = 0;
  const requests = [];
  window.Element.prototype.requestFullscreen = function () { requests.push(this); return Promise.resolve(); };
  replace("fetch", async (url) => {
    if (url !== "/api/media/access") return new Promise(() => {});
    attempts++;
    return attempts === 1
      ? { ok: false, status: 403, json: async () => ({ error: "denied" }) }
      : { ok: true, json: async () => ({ video: { mediaId: "demo", url: "https://example.test/demo.mp4" } }) };
  });
  await import("../app.js");
  const { renderExerciseListHtml } = await import("../exercise-view.js");
  const content = document.querySelector("#content");
  const modal = document.querySelector("#mediaModal");
  const settle = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(content.contains(modal), false);
  content.innerHTML = renderExerciseListHtml([{ title: "Demo", item_type: "exercise",
    media: { video: { source: "asset", mediaId: "demo" }, accessContext: { type: "exercise", id: "demo" } } }], ["demo"], "vertical");
  content.querySelector('[data-action="open-media"]').click();
  await settle();
  assert.equal(attempts, 1);
  modal.querySelector('[data-action="media-retry"]').click();
  await settle();
  assert.equal(attempts, 2);
  const video = modal.querySelector("video");
  video.dispatchEvent(new window.Event("loadedmetadata"));
  modal.querySelector('[data-action="enter-fullscreen"]').click();
  await settle();
  assert.deepEqual(requests, [video]);
  modal.querySelector('button[data-action="close-media"]').click();
  await settle();
  assert.equal(modal.hidden, true);
  assert.equal(video.isConnected, false);
});
