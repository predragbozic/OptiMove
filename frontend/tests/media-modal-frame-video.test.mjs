import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// The media modal on a phone with an embedded player (Google Drive, YouTube,
// any other link): the player is shown and played inline, never behind the
// black cover that waits for full screen - iPhone Safari cannot put an iframe
// in full screen, so before this change a Drive video there could never be
// seen or tapped. A Drive video also gets a real link to the file in Drive.
// An R2 video opens in the picture's dialog on a phone too (owner, 2026-10-30;
// media-modal-r2.test.mjs).

const dom = new JSDOM(`<!doctype html><html><body>
  <div class="media-modal" id="mediaModal" hidden>
    <div class="media-backdrop" data-action="close-media"></div>
    <div class="media-dialog" role="dialog" aria-modal="true" aria-label="Exercise media">
      <div class="media-header"><h3 id="mediaTitle">Exercise media</h3><button class="plain-button" data-action="close-media">Close</button></div>
      <div class="media-body" id="mediaBody"></div>
    </div>
  </div>
</body></html>`, { pretendToBeVisual: true });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.HTMLImageElement = dom.window.HTMLImageElement;

const { els } = await import("../dom.js");
const modal = await import("../media-modal.js");
const media = await import("../media.js");

const body = () => els.mediaBody;
const DRIVE_VIDEO = "https://drive.google.com/file/d/FILE_1/view?usp=sharing";
const css = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8").replace(/\r\n/g, "\n");

// A phone viewport, and what the browser offers for full screen: an iPhone
// (no element full screen at all) or Android Chrome (full screen of any
// element, here answered by `answer`).
function phone({ fullscreen = false, answer = () => Promise.resolve() } = {}) {
  window.matchMedia = (query) => ({ matches: query === "(max-width: 760px)" });
  const requests = [];
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => fullscreen });
  if (fullscreen) {
    dom.window.Element.prototype.requestFullscreen = function requestFullscreen() {
      requests.push(this);
      return answer();
    };
  } else {
    delete dom.window.Element.prototype.requestFullscreen;
  }
  return requests;
}

function phoneBlockOf(selector, query) {
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `${selector} must exist in styles.css`);
  const blockStart = css.lastIndexOf("\n@media", at) + 1;
  assert.equal(css.slice(blockStart, css.indexOf("{", blockStart)).trim(), query, `${selector} lives in ${query}`);
  return css.slice(blockStart, css.indexOf("\n}\n", at));
}

function ruleOf(source, selector) {
  const at = source.indexOf(`${selector} {`);
  assert.ok(at >= 0, `rule ${selector} must exist`);
  return source.slice(at, source.indexOf("}", at));
}

test("1. a Drive video on an iPhone: the player is in the dialog with the Drive link under it, no full-screen note and no button that could do nothing", () => {
  const requests = phone({ fullscreen: false });
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  assert.equal(els.mediaModal.hidden, false);
  assert.ok(els.mediaModal.classList.contains("is-video"));
  assert.ok(els.mediaModal.classList.contains("is-frame-video"), "the inline-player layout, not the black box");
  const frame = body().querySelector("iframe.media-frame-video");
  assert.equal(frame.getAttribute("src"), "https://drive.google.com/file/d/FILE_1/preview?autoplay=1");
  assert.equal(frame.hasAttribute("hidden"), false);
  assert.equal(frame.getAttribute("title"), "Exercise video");
  assert.equal(requests.length, 0);
  const link = body().querySelector(".media-frame-actions a.media-drive-link");
  assert.ok(link, "a real link under the player");
  assert.equal(link.textContent.trim(), "Open in Google Drive");
  assert.equal(link.getAttribute("href"), "https://drive.google.com/file/d/FILE_1/view");
  assert.equal(link.getAttribute("target"), "_blank");
  assert.deepEqual(link.getAttribute("rel").split(/\s+/).sort(), ["noopener", "noreferrer"]);
  assert.equal(body().querySelector(".media-fullscreen-note"), null, "full screen is not entered, so it is not announced");
  assert.equal(body().querySelector('[data-action="enter-fullscreen"]'), null, "iPhone Safari cannot put a frame in full screen");
  assert.equal(body().innerHTML.includes("export=download"), false, "never the old download address");
  modal.closeMedia();
  assert.equal(els.mediaModal.classList.contains("is-frame-video"), false);
  assert.equal(els.mediaModal.classList.contains("is-video"), false);
});

test("2. a Drive video on Android: full screen is still asked for on open and the button stays, but the inline player is there whether the request succeeds or fails", async () => {
  let requests = phone({ fullscreen: true });
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  const frame = body().querySelector("iframe.media-frame-video");
  assert.deepEqual(requests, [frame], "the frame itself is asked for full screen");
  assert.ok(body().querySelector('.media-frame-actions [data-action="enter-fullscreen"]'), "the button sits beside the Drive link");
  assert.equal(body().querySelector(".media-fullscreen-note"), null);
  modal.closeMedia();
  requests = phone({ fullscreen: true, answer: () => Promise.reject(new Error("denied")) });
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 1);
  assert.ok(els.mediaModal.classList.contains("is-frame-video"));
  assert.ok(body().querySelector("iframe.media-frame-video"), "a refused full screen leaves the player in place");
  assert.ok(body().querySelector("a.media-drive-link"));
  modal.closeMedia();
});

test("3. YouTube and any other embedded link use the same inline layout, without a Drive link; the full-screen button sits in the bar under the player, never over it", () => {
  phone({ fullscreen: false });
  modal.openMedia("Tube", "", "https://youtu.be/dQw4w9WgXcQ");
  assert.ok(els.mediaModal.classList.contains("is-frame-video"));
  assert.equal(body().querySelector("iframe.media-frame-video").getAttribute("src"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1");
  assert.equal(body().querySelector(".media-drive-link"), null);
  assert.equal(body().querySelector(".media-fullscreen-note"), null);
  assert.equal(body().querySelector(".media-frame-actions"), null, "nothing for the bar on an iPhone");
  modal.closeMedia();
  phone({ fullscreen: true });
  modal.openMedia("Other", "", "https://player.example/embed/42");
  assert.ok(els.mediaModal.classList.contains("is-frame-video"));
  assert.equal(body().querySelector(".media-drive-link"), null);
  assert.ok(body().querySelector('.media-frame-actions [data-action="enter-fullscreen"]'));
  assert.equal(body().querySelector(':scope > [data-action="enter-fullscreen"]'), null, "no button floating over the player");
  modal.closeMedia();
});

test("3b. a browser that reports full screen but cannot request it for an element gets no button", () => {
  phone({ fullscreen: false });
  Object.defineProperty(document, "webkitFullscreenEnabled", { configurable: true, get: () => true });
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  assert.equal(body().querySelector('[data-action="enter-fullscreen"]'), null);
  assert.ok(body().querySelector("a.media-drive-link"));
  modal.closeMedia();
  delete document.webkitFullscreenEnabled;
});

test("4. a direct link that falls back to a frame takes the inline layout too; an R2 video opens in the picture's dialog on a phone too, with its button and no note", () => {
  phone({ fullscreen: false });
  modal.openMedia("Clip", "", "https://cdn.example/clip.mp4");
  assert.equal(els.mediaModal.classList.contains("is-frame-video"), false, "a <video> is not a frame");
  body().querySelector("video.media-video").dispatchEvent(new dom.window.Event("error"));
  assert.ok(body().querySelector("iframe.media-frame-video"));
  assert.ok(els.mediaModal.classList.contains("is-frame-video"));
  modal.closeMedia();
  globalThis.fetch = () => new Promise(() => {});
  modal.openMedia("Dead Bug", "", "", { videoMediaId: "vid-1", accessContext: { type: "exercise", id: "e1" } });
  assert.ok(els.mediaModal.classList.contains("is-inline-video"), "the picture's dialog (owner, 2026-10-30)");
  assert.equal(els.mediaModal.classList.contains("is-video"), false, "never the black box");
  assert.equal(els.mediaModal.classList.contains("is-frame-video"), false);
  assert.ok(body().querySelector(".media-asset video.media-video"));
  assert.equal(body().querySelector(".media-fullscreen-note"), null, "full screen is not asked for by itself");
  assert.ok(body().querySelector('.media-video-actions [data-action="enter-fullscreen"]'));
  modal.closeMedia();
});

test("4b. leaving full screen keeps an embedded player and its Drive link on screen, and an R2 video's dialog on a phone too", () => {
  phone({ fullscreen: true });
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  modal.handleFullscreenChange();
  assert.equal(els.mediaModal.hidden, false, "back from full screen to the inline player");
  assert.ok(body().querySelector("iframe.media-frame-video"));
  assert.ok(body().querySelector("a.media-drive-link"));
  modal.closeMedia();
  globalThis.fetch = () => new Promise(() => {});
  modal.openMedia("Dead Bug", "", "", { videoMediaId: "vid-1", accessContext: { type: "exercise", id: "e1" } });
  modal.handleFullscreenChange();
  assert.equal(els.mediaModal.hidden, false, "back from full screen to the R2 video's dialog");
  modal.closeMedia();
  delete document.fullscreenElement;
});

test("4c. closing a direct link and opening a Drive video at once: the direct link's late fallback never replaces the Drive player; left open, it still falls back", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  phone({ fullscreen: false });
  modal.openMedia("Clip", "", "https://cdn.example/clip.mp4");
  modal.closeMedia();
  modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
  t.mock.timers.tick(2300);
  assert.equal(body().querySelector("iframe.media-frame-video").getAttribute("src"), "https://drive.google.com/file/d/FILE_1/preview?autoplay=1");
  assert.ok(body().querySelector("a.media-drive-link"), "the Drive link is still there");
  modal.closeMedia();
  modal.openMedia("Clip", "", "https://cdn.example/clip.mp4");
  t.mock.timers.tick(2300);
  assert.equal(body().querySelector("iframe.media-frame-video").getAttribute("src"), "https://cdn.example/clip.mp4?autoplay=1");
  assert.ok(els.mediaModal.classList.contains("is-frame-video"));
  modal.closeMedia();
});

test("a late end or full-screen exit cannot close a different direct video", () => {
  phone({ fullscreen: true });
  let current = null;
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => current });
  try {
    modal.openMedia("First", "", "https://cdn.example/a.mp4");
    const first = current = body().querySelector("video");
    modal.handleFullscreenChange();
    modal.openMedia("Next", "", "https://cdn.example/b.mp4");
    const next = body().querySelector("video");
    first.dispatchEvent(new dom.window.Event("ended"));
    assert.equal(els.mediaModal.hidden, false, "old end");
    current = null;
    modal.handleFullscreenChange();
    assert.equal(els.mediaModal.hidden, false, "old exit");
    current = next;
    modal.handleFullscreenChange();
    current = null;
    modal.handleFullscreenChange();
    assert.equal(els.mediaModal.hidden, true, "exit from this direct video still closes it");
  } finally {
    delete document.fullscreenElement;
    modal.closeMedia();
  }
});

test("a direct video's late ended event cannot close its fallback frame", () => {
  phone();
  modal.openMedia("Clip", "", "https://cdn.example/clip.mp4");
  const video = body().querySelector("video");
  video.dispatchEvent(new dom.window.Event("error"));
  video.dispatchEvent(new dom.window.Event("ended"));
  assert.ok(body().querySelector(".media-frame-video"));
  modal.closeMedia();
});

test("automatic WebKit video full screen skips a cold video without blocking manual or standard requests", async (t) => {
  phone();
  const capture = await import("../app-errors-capture.js");
  const proto = dom.window.HTMLVideoElement.prototype;
  const reports = [];
  const native = [];
  t.mock.method(console, "error", () => {});
  capture.setReporterForTests(capture.createReporter({ isSignedIn: () => true, dedupeMs: 0, send: b => reports.push(b) }));
  proto.webkitEnterFullscreen = function () {
    native.push(this);
    if (!this.readyState) throw new dom.window.DOMException("test", "InvalidStateError");
  };
  try {
    modal.openMedia("Cold", "", "https://cdn.example/cold.mp4");
    const video = body().querySelector("video");
    assert.equal(video.readyState, 0);
    assert.equal(native.length, 0);
    assert.deepEqual(reports, []);
    assert.ok(video.controls);
    modal.enterMediaFullscreen();
    assert.deepEqual(native, [video], "the manual request is still made");
    assert.deepEqual(reports.map(r => [r.action, r.reason]), [["enter-fullscreen", "invalidstateerror"]]);
    Object.defineProperty(video, "readyState", { value: 1 });
    modal.enterMediaFullscreen(true);
    assert.equal(native.length, 2, "the native player is eligible once metadata is known");
    const standard = phone({ fullscreen: true });
    modal.openMedia("Standard", "", "https://cdn.example/other.mp4");
    assert.deepEqual(standard, [body().querySelector("video")], "standard full screen still runs on open");
    assert.equal(native.length, 2);
    assert.equal(reports.length, 1);
  } finally {
    delete proto.webkitEnterFullscreen;
    capture.setReporterForTests(null);
    modal.closeMedia();
  }
});

test("WebKit full screen supports void, throws and delayed rejection, including after replacement", async (t) => {
  phone();
  const capture = await import("../app-errors-capture.js");
  const reports = [];
  const proto = dom.window.HTMLVideoElement.prototype;
  const abort = () => new dom.window.DOMException("test", "AbortError");
  const tick = () => new Promise(resolve => setImmediate(resolve));
  t.mock.method(console, "error", () => {});
  capture.setReporterForTests(capture.createReporter({ isSignedIn: () => true, dedupeMs: 0, send: b => reports.push(b) }));
  try {
    let reject;
    proto.webkitEnterFullscreen = () => new Promise((_, fail) => { reject = fail; });
    const openReadyVideo = (title) => {
      modal.openMedia(title, "", "https://cdn.example/clip.mp4");
      Object.defineProperty(body().querySelector("video"), "readyState", { value: 1 });
      modal.enterMediaFullscreen(true);
    };
    openReadyVideo("First");
    const rejectFirst = reject;
    openReadyVideo("Next");
    rejectFirst(abort());
    await tick();
    assert.deepEqual(reports, [], "an interrupted old request is expected");
    reject(abort());
    await tick();
    assert.equal(els.mediaModal.hidden, false);
    assert.ok(body().querySelector("video[controls]"));
    proto.webkitEnterFullscreen = () => {};
    modal.enterMediaFullscreen();
    proto.webkitEnterFullscreen = () => { throw new dom.window.DOMException("test", "InvalidStateError"); };
    modal.enterMediaFullscreen();
    assert.deepEqual(reports.map(r => [r.action, r.code, r.reason]), [
      ["enter-fullscreen", "handler_error", "aborterror"],
      ["enter-fullscreen", "handler_error", "invalidstateerror"],
    ]);
  } finally {
    delete proto.webkitEnterFullscreen;
    capture.setReporterForTests(null);
    modal.closeMedia();
  }
});

test("5. toDriveViewUrl: the file's view page for every Drive link form, nothing for anything else", () => {
  assert.equal(media.toDriveViewUrl("https://drive.google.com/file/d/FILE_1/view?usp=sharing"), "https://drive.google.com/file/d/FILE_1/view");
  assert.equal(media.toDriveViewUrl("https://drive.google.com/open?id=FILE_2"), "https://drive.google.com/file/d/FILE_2/view");
  assert.equal(media.toDriveViewUrl("https://drive.google.com/uc?export=download&id=FILE_3"), "https://drive.google.com/file/d/FILE_3/view");
  assert.equal(media.toDriveViewUrl("https://youtu.be/dQw4w9WgXcQ"), "");
  assert.equal(media.toDriveViewUrl(""), "");
});

test("6. phone video controls stay uncovered even when full screen is refused", () => {
  assert.doesNotMatch(css, /\.media-modal\.is-video[^{]*\.media-body::after/);
  const block = phoneBlockOf(".media-modal.is-video .media-dialog {\n    display: flex;", "@media (max-width: 640px), (max-height: 500px)");
  const dialog = ruleOf(block, ".media-modal.is-video .media-dialog");
  assert.match(dialog, /width: 100%;/);
  assert.match(dialog, /height: 100%;/);
  assert.match(dialog, /max-height: 100%;/);
  assert.match(ruleOf(block, ".media-modal.is-video .media-header"), /position: relative;/);
  assert.match(ruleOf(block, ".media-modal.is-video .media-header .plain-button"), /min-height: 44px;/);
  const padding = ruleOf(block, ".media-modal.is-video");
  for (const side of ["top", "right", "bottom", "left"]) assert.match(padding, new RegExp(`env\\(safe-area-inset-${side}, 0px\\)`));
  assert.match(ruleOf(css, ".media-drive-link"), /min-height: 44px;/);
  assert.match(ruleOf(css, ".media-modal.is-frame-video .media-frame-video"), /flex: 1 1 0;/);
});

test("7. a Drive video on an iPhone or iPad is not asked to start by itself (its player would sit black until tapped); everywhere else it still is", () => {
  const nav = dom.window.navigator;
  const set = (props) => { for (const [key, value] of Object.entries(props)) Object.defineProperty(nav, key, { configurable: true, get: () => value }); };
  const frameSrc = () => body().querySelector("iframe.media-frame-video").getAttribute("src");
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: nav });
  phone();
  try {
    for (const [device, props] of [
      ["iPhone Safari", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", platform: "iPhone", maxTouchPoints: 5 }],
      ["Chrome on iPhone (WebKit too)", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1", platform: "iPhone", maxTouchPoints: 5 }],
      ["iPad (reports a Mac with touch)", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 5 }],
    ]) {
      set(props);
      assert.equal(media.isAppleTouchDevice(nav), true, device);
      modal.openMedia("Drive", "", DRIVE_VIDEO);
      assert.equal(frameSrc(), "https://drive.google.com/file/d/FILE_1/preview", `${device}: no autoplay`);
      assert.ok(body().querySelector("a.media-drive-link"), `${device}: the Drive link stays`);
      modal.closeMedia();
    }
    for (const [device, props] of [
      ["Android Chrome", { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36", platform: "Linux armv8l", maxTouchPoints: 5 }],
      ["a Mac without touch", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 0 }],
      ["Windows Edge", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0", platform: "Win32", maxTouchPoints: 0 }],
    ]) {
      set(props);
      assert.equal(media.isAppleTouchDevice(nav), false, device);
      modal.openMedia("Drive", "", DRIVE_VIDEO);
      assert.equal(frameSrc(), "https://drive.google.com/file/d/FILE_1/preview?autoplay=1", `${device}: autoplay as before`);
      modal.closeMedia();
    }
    assert.equal(media.isAppleTouchDevice(null), false, "no navigator: as before");
  } finally {
    for (const key of ["userAgent", "platform", "maxTouchPoints"]) delete nav[key];
    if (original) Object.defineProperty(globalThis, "navigator", original); else delete globalThis.navigator;
  }
});

test("8. the Full screen button on a browser that refuses the request: the refusal is caught and said in the console, never left as an unhandled rejection; asked silently on open it says nothing", async () => {
  const refusal = new dom.window.DOMException("Fullscreen request denied", "NotAllowedError");
  const requests = phone({ fullscreen: true, answer: () => Promise.reject(refusal) });
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const originalWarn = console.warn;
  const originalError = console.error;
  const warned = [];
  console.warn = (...args) => warned.push(args[0]);
  console.error = () => {};
  const capture = await import("../app-errors-capture.js");
  const reported = [];
  capture.setReporterForTests(capture.createReporter({ send: (b) => { reported.push(b); }, isSignedIn: () => true, dedupeMs: 0 }));
  try {
    modal.openMedia("Dead Bug", "", DRIVE_VIDEO);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(requests.length, 1, "asked once on open");
    assert.deepEqual([warned, reported], [[], []], "the request made on open is silent");
    const button = body().querySelector('[data-action="enter-fullscreen"]');
    assert.ok(button);
    assert.equal(modal.handleMediaAction(button), true);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(requests.length, 2, "the button asks again");
    assert.deepEqual(reported.map((b) => [b.code, b.reason, b.action]), [["handler_error", "notallowederror", "enter-fullscreen"]], "the person's own request is reported, with what failed");
    assert.deepEqual(unhandled, [], "no rejection is left unhandled");
    assert.ok(body().querySelector(".media-frame-video"), "the inline player stays");
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
    capture.setReporterForTests(null);
    process.off("unhandledRejection", onUnhandled);
    modal.closeMedia();
  }
});

test("a policy-disabled iframe cannot trigger automatic or manual full screen", () => {
  phone();
  const proto = dom.window.Element.prototype;
  let requests = 0;
  proto.requestFullscreen = () => { requests++; };
  try {
    modal.openMedia("Drive", "", DRIVE_VIDEO);
    assert.equal(body().querySelector("[data-action=enter-fullscreen]"), null);
    modal.enterMediaFullscreen();
    assert.equal(requests, 0);
  } finally { modal.closeMedia(); delete proto.requestFullscreen; }
});
