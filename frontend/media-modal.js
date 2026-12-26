import { reportHandlerError } from "./app-errors-capture.js";
import { els } from "./dom.js";
import {
  decodeAccessContext,
  getDriveId,
  imageSources,
  isAppleTouchDevice,
  normalizeAccessContext,
  renderAssetImage,
  renderImage,
  toDrivePreviewUrl,
  toDriveViewUrl,
  toImageUrl,
  toYouTubeEmbedUrl,
  withAutoplayParam,
} from "./media.js";
import { forgetMediaAccess, loadPlayback, resolvePendingThumbnails } from "./media-playback.js";
import { escapeAttr, escapeHtml } from "./utils.js";

// Every opening gets its own number, so an answer that lands after the
// modal closed or opened something else is dropped (FE-1, the R2 player).
let opening = 0;
let playbackAbort = null;
let retryPlayback = null;
let fullscreenVideo = null;

// `access` is the R2 part of the media (FE-1): `videoMediaId` /
// `imageMediaId` name the objects and `accessContext` ({ type, id }) is what
// the server authorizes the row by; the addresses are fetched here, now, for
// that context, and never stored. Google Drive, YouTube and direct links
// keep the two URL arguments as before.
export function openMedia(title, imageUrl, videoUrl, access = {}) {
  if (!els.mediaModal || !els.mediaBody || !els.mediaTitle) return;
  const session = ++opening;
  stopPlayback();
  const videoMediaId = String(access.videoMediaId || "").trim();
  const imageMediaId = String(access.imageMediaId || "").trim();
  const accessContext = normalizeAccessContext(access.accessContext);
  const imagePreviewUrl = toDrivePreviewUrl(imageUrl);
  const hasImage = imageSources(imageUrl).length > 0;
  const cleanVideoUrl = String(videoUrl || "").trim();
  // An R2 video plays in the picture's own dialog on every screen, a phone
  // included; full screen only through its button (owner, 2026-10-30).
  const inline = Boolean(videoMediaId);
  const videoEmbed = inline ? renderAssetVideo(imageUrl) : videoEmbedMarkup(cleanVideoUrl, imageUrl);
  els.mediaTitle.textContent = title || "Exercise media";
  els.mediaModal.classList.toggle("is-video", Boolean(videoEmbed) && !inline);
  els.mediaModal.classList.toggle("is-inline-video", inline);
  mediaDialog()?.style.removeProperty("--media-aspect");
  els.mediaBody.innerHTML = `
    ${videoEmbed
      ? videoEmbed
      : imageMediaId
        ? renderAssetImage(imageMediaId, accessContext, "media-image-full")
        : hasImage
          ? renderImage(imageUrl, "media-image-full", "", imagePreviewUrl)
          : imagePreviewUrl
            ? `<iframe class="media-frame" src="${escapeAttr(imagePreviewUrl)}" allowfullscreen></iframe>`
            : ""}
    ${!videoEmbed && !imageMediaId && !hasImage && !imagePreviewUrl ? `<div class="empty">No media available.</div>` : ""}
  `;
  markFrameVideo();
  els.mediaModal.hidden = false;
  if (inline) {
    wireAssetPlayback(session, { context: accessContext, withPoster: Boolean(imageMediaId) });
    return;
  }
  if (imageMediaId) void resolvePendingThumbnails(els.mediaBody);
  wireVideoFallback(cleanVideoUrl, session);
  if (videoEmbed && isMobileViewport()) enterMediaFullscreen(true);
}

function videoEmbedMarkup(videoUrl, imageUrl = "") {
  const raw = String(videoUrl || "").trim();
  if (!raw) return "";
  const driveId = getDriveId(raw);
  const poster = toImageUrl(imageUrl);
  const youTubeEmbed = toYouTubeEmbedUrl(raw, { autoplay: true });
  if (youTubeEmbed) return renderVideoFrame(youTubeEmbed);
  if (driveId) {
    // Not on an iPhone or iPad: there the player would sit black until tapped (see isAppleTouchDevice).
    return renderVideoFrame(toDrivePreviewUrl(raw, { autoplay: !isAppleTouchDevice() }), { driveViewUrl: toDriveViewUrl(raw) });
  }
  if (/\.(mp4|webm|mov)(\?|#|$)/i.test(raw)) {
    return `
      <video class="media-video" controls playsinline preload="metadata"${poster ? ` poster="${escapeAttr(poster)}"` : ""}>
        <source src="${escapeAttr(raw)}">
      </video>
    `;
  }
  return renderVideoFrame(toDrivePreviewUrl(raw, { autoplay: true }));
}

// An embedded player (Google Drive, YouTube, any other link) is always shown
// and played inline (is-frame-video): iPhone Safari cannot put an iframe in
// full screen, so the player never waits behind a cover for it. Under it, in
// a bar that covers none of the player's controls: a link to the same file
// in Drive for a Drive video, for when Drive's own player fails inside the
// frame (Safari blocks Drive's cookies there), and the full-screen button,
// only where the browser can do it.
function renderVideoFrame(src, { driveViewUrl = "" } = {}) {
  const fullscreen = canFullscreenFrame()
    ? `<button class="media-fullscreen-button" data-action="enter-fullscreen" type="button" aria-label="Full screen"></button>`
    : "";
  const driveLink = driveViewUrl
    ? `<a class="media-drive-link" href="${escapeAttr(driveViewUrl)}" target="_blank" rel="noopener noreferrer">Open in Google Drive</a>`
    : "";
  const actions = `${driveLink}${fullscreen}`;
  return `
    <iframe class="media-frame media-frame-video" src="${escapeAttr(src)}" title="Exercise video" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
    ${actions ? `<div class="media-frame-actions">${actions}</div>` : ""}
  `;
}

// Some mobile browsers expose the element API even when policy disables it.
// The native WebKit video player remains independent of element full screen.
function fullscreenRequest(target) {
  if (!target) return null;
  if (document.fullscreenEnabled !== false && typeof target.requestFullscreen === "function") return target.requestFullscreen;
  if (target.tagName === "VIDEO" && typeof target.webkitEnterFullscreen === "function") return target.webkitEnterFullscreen;
  if ((document.webkitFullscreenEnabled ?? document.fullscreenEnabled) !== false
      && typeof target.webkitRequestFullscreen === "function") return target.webkitRequestFullscreen;
  if ((document.msFullscreenEnabled ?? document.fullscreenEnabled) !== false
      && typeof target.msRequestFullscreen === "function") return target.msRequestFullscreen;
  return null;
}

function canFullscreenFrame() {
  return Boolean(fullscreenRequest(document.documentElement));
}

function markFrameVideo() {
  els.mediaModal.classList.toggle("is-frame-video", Boolean(els.mediaBody.querySelector(".media-frame-video")));
}

// An R2 video: the same HTML5 player as a direct link, without an address
// until the server has issued one (wireAssetPlayback), muted so it may start
// by itself (its own controls turn the sound on). The poster is the legacy
// image when there is one; an asset image is set once resolved. The
// full-screen button sits under the player's corner, where it covers none of
// the browser's own controls, and stays off until the video's size is known
// (an iPhone's own player refuses a video without it).
function renderAssetVideo(imageUrl) {
  const poster = toImageUrl(imageUrl);
  return `
    <div class="media-asset" data-media-state="loading">
      <video class="media-video" controls playsinline muted preload="metadata"${poster ? ` poster="${escapeAttr(poster)}"` : ""}></video>
      <p class="media-status" role="status">Preparing the video...</p>
    </div>
    <div class="media-video-actions">
      <button class="media-fullscreen-button" data-action="enter-fullscreen" type="button" aria-label="Full screen" disabled></button>
    </div>
  `;
}

function setFullscreenReady(ready) {
  const actions = els.mediaBody?.querySelector(".media-video-actions");
  if (!actions) return;
  const video = els.mediaBody.querySelector(".media-asset .media-video");
  actions.hidden = !fullscreenRequest(video);
  const button = actions.querySelector('[data-action="enter-fullscreen"]');
  if (button) button.disabled = !ready || actions.hidden;
}

function mediaDialog() {
  return els.mediaModal?.querySelector(".media-dialog") || null;
}

// The inline dialog takes the video's shape (styles.css reads --media-aspect),
// bounded by the screen as the picture is; a shape that cannot be read
// leaves the dialog as it is.
function fitDialogTo(width, height) {
  const dialog = mediaDialog();
  const ratio = Number(width) / Number(height);
  if (!dialog || !Number.isFinite(ratio) || ratio <= 0) return false;
  dialog.style.setProperty("--media-aspect", Math.min(4, Math.max(0.25, ratio)).toFixed(4));
  return true;
}

// Before the video's own size is known: the poster's, but only when the
// browser already holds the picture, so the dialog never takes a shape it
// must leave again before the video's (an uncached probe asks for the same
// address the poster loads anyway, and is not waited for).
function fitDialogToKnownPoster(url) {
  if (!url) return;
  const probe = document.createElement("img");
  probe.src = url;
  if (probe.complete && probe.naturalWidth > 0) fitDialogTo(probe.naturalWidth, probe.naturalHeight);
}

// Muted, every browser lets it start by itself; a refusal anyway leaves the
// poster and the controls, without a message.
function startPlayback(video) {
  try {
    const started = video.play?.();
    if (started?.catch) started.catch(() => {});
  } catch { /* the poster and the controls stay */ }
}

const PLAYBACK_MESSAGES = {
  not_available: "This video is not available to you.",
  timeout: "The video took too long to prepare. Check your connection and try again.",
};
const PLAYBACK_FAILED = "The video can't be played right now.";

function setAssetState(state, message = "", code = "") {
  const box = els.mediaBody?.querySelector(".media-asset");
  if (!box) return;
  box.dataset.mediaState = state;
  // A new address (or none) leaves the video without its size until it loads.
  if (state !== "ready") setFullscreenReady(false);
  const status = box.querySelector(".media-status");
  if (status) status.textContent = state === "loading" ? "Preparing the video..." : "";
  box.querySelector(".media-error")?.remove();
  if (state !== "error") return;
  box.insertAdjacentHTML("beforeend", `
    <div class="media-error" role="alert">
      <p>${escapeHtml(message || PLAYBACK_FAILED)}</p>
      <button class="plain-button compact-button media-retry" type="button" data-action="media-retry">Try again</button>
      ${code ? `<details class="media-technical"><summary>Technical details</summary><code>${escapeHtml(code)}</code></details>` : ""}
    </div>
  `);
}

// Fetches the context's video address (and its image as the poster, in the
// same request), assigns it and starts it, and asks for a new one once when
// the address fails to load (expired, revoked); a second failure is the error
// state with Try again. Every step checks that this opening is still the one
// on screen. Full screen is entered only through the button, on every screen;
// leaving it (Safari's own player included) comes back to the dialog, and
// only the end of the video closes it.
function wireAssetPlayback(session, { context, withPoster }) {
  const video = els.mediaBody?.querySelector(".media-asset .media-video");
  if (!video) return;
  const live = () => session === opening && !els.mediaModal.hidden && video.isConnected;
  video.muted = true;
  closeOnEnd(video, session);
  let sized = false;
  video.addEventListener("loadedmetadata", () => {
    if (!live()) return;
    sized = fitDialogTo(video.videoWidth, video.videoHeight) || sized;
    setFullscreenReady(true);
  });
  fitDialogToKnownPoster(video.getAttribute("poster"));
  let attempts = 0;
  const onError = () => {
    if (!live()) return;
    forgetMediaAccess(context, "video");
    if (attempts < 2) {
      // A new address restarts a video that was playing or had not started
      // yet, never one the coach paused.
      void load({ start: !video.paused || !(Number(video.currentTime) > 0) });
      return;
    }
    setAssetState("error", PLAYBACK_FAILED, "media_playback_failed");
  };
  const load = async ({ start = true } = {}) => {
    if (!live()) return;
    attempts += 1;
    setAssetState("loading");
    playbackAbort?.abort();
    const controller = new AbortController();
    playbackAbort = controller;
    const resume = Number(video.currentTime) || 0;
    try {
      const { url, poster } = await loadPlayback(context, { withPoster, signal: controller.signal });
      if (!live() || controller.signal.aborted) return;
      if (poster) {
        video.poster = poster;
        if (!sized) fitDialogToKnownPoster(poster);
      }
      video.addEventListener("error", onError, { once: true });
      if (resume) {
        video.addEventListener("loadedmetadata", () => {
          try { video.currentTime = resume; } catch { /* the browser decides */ }
        }, { once: true });
      }
      video.src = url;
      setAssetState("ready");
      if (start) startPlayback(video);
    } catch (error) {
      if (!live() || controller.signal.aborted) return;
      setAssetState("error", PLAYBACK_MESSAGES[error?.code] || PLAYBACK_FAILED, error?.code || "media_access_failed");
    }
  };
  retryPlayback = () => {
    attempts = 0;
    forgetMediaAccess(context, "video");
    void load();
  };
  void load();
}

// An ended event can arrive after another opening, or after a direct
// video has already been replaced by an embedded player in this opening.
function closeOnEnd(video, session) {
  video.addEventListener("ended", () => {
    if (session === opening && els.mediaBody.contains(video)) closeMedia();
  }, { once: true });
}

function stopPlayback() {
  fullscreenVideo = null;
  playbackAbort?.abort();
  playbackAbort = null;
  retryPlayback = null;
}

// The fallback belongs to its own opening: a timer left by a direct link
// that was closed never replaces a video opened after it.
function wireVideoFallback(videoUrl, session) {
  const video = els.mediaBody?.querySelector(".media-video");
  if (!video) return;
  let settled = false;
  const fallbackSrc = video.dataset.fallbackSrc || toDrivePreviewUrl(videoUrl);
  closeOnEnd(video, session);
  const showFallback = () => {
    if (settled || session !== opening || !fallbackSrc || !els.mediaBody || els.mediaModal.hidden) return;
    settled = true;
    els.mediaBody.innerHTML = renderVideoFrame(withAutoplayParam(fallbackSrc));
    markFrameVideo();
  };
  video.addEventListener("loadedmetadata", () => {
    settled = true;
  }, { once: true });
  video.addEventListener("error", showFallback, { once: true });
  setTimeout(showFallback, 2200);
}

export function enterMediaFullscreen(silent = false) {
  const target = els.mediaBody?.querySelector(".media-frame-video, .media-video") || els.mediaModal?.querySelector(".media-dialog");
  if (!target) return;
  const request = fullscreenRequest(target);
  if (!request) return;
  // A cold WebKit video cannot enter its native player yet.
  if (silent && request === target.webkitEnterFullscreen && target.readyState === 0) return;
  const session = opening;
  const failed = (error) => {
    if (error?.name === "AbortError" && (session !== opening || !els.mediaModal.contains(target))) return;
    // Automatic full screen is optional. A denied gesture leaves inline controls.
    if (silent && error?.name === "NotAllowedError") return;
    reportHandlerError(error, "enter-fullscreen");
  };
  try {
    Promise.resolve(request.call(target)).catch(failed);
  } catch (error) {
    failed(error);
  }
}

export function handleMediaAction(action) {
  const type = action.dataset.action;
  if (type === "open-media") {
    openMedia(action.dataset.title || "Exercise media", action.dataset.image || "", action.dataset.video || "", {
      videoMediaId: action.dataset.videoMediaId || "",
      imageMediaId: action.dataset.imageMediaId || "",
      accessContext: decodeAccessContext(action.dataset.mediaAccessContext || ""),
    });
    return true;
  }
  if (type === "media-retry") {
    retryPlayback?.();
    return true;
  }
  if (type === "enter-fullscreen") {
    enterMediaFullscreen();
    return true;
  }
  if (type === "close-media") {
    closeMedia();
    return true;
  }
  return false;
}

// Only the direct video that entered full screen closes on its own exit.
// An exit from an older player or another element must leave this dialog alone.
export function handleFullscreenChange() {
  const element = document.fullscreenElement || document.webkitFullscreenElement;
  const direct = els.mediaModal?.classList.contains("is-video")
    ? els.mediaBody?.querySelector("video.media-video") : null;
  if (!element && fullscreenVideo && fullscreenVideo === direct) closeMedia();
  fullscreenVideo = element && element === direct ? direct : null;
}

function isMobileViewport() {
  return window.matchMedia?.("(max-width: 760px)").matches || window.innerWidth <= 760;
}

export function closeMedia() {
  if (!els.mediaModal || !els.mediaBody) return;
  opening += 1;
  stopPlayback();
  // The short-lived address leaves with the element.
  els.mediaBody.querySelector("video[src]")?.removeAttribute("src");
  els.mediaModal.hidden = true;
  els.mediaModal.classList.remove("is-video", "is-frame-video", "is-inline-video");
  mediaDialog()?.style.removeProperty("--media-aspect");
  els.mediaBody.innerHTML = "";
}
