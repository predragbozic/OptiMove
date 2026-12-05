const guides = {
  safari: {
    title: "Safari on iPhone",
    steps: [
      "If Share is in the toolbar, tap it and go to step 3. Otherwise, tap the page menu (⋯).",
      "In the page menu, tap Share.",
      "Choose Add to Home Screen.",
      "Turn on Open as Web App if offered. Tap Add and open the OptiMove icon.",
    ],
  },
  chrome: {
    title: "Chrome on Android",
    steps: [
      "Tap the three dots at the top right.",
      "Choose Install and create shortcut.",
      "Choose the first option, Install page as app or Install.",
      "Confirm with Install, then open the OptiMove icon.",
    ],
  },
  samsung: {
    title: "Samsung Internet",
    steps: [
      "Tap the three dots at the far right of the bottom toolbar.",
      "Tap Add page to in the menu on the right.",
      "Tap Home screen. If asked, confirm to add the OptiMove icon.",
    ],
  },
};

export function renderPhoneInstallGuideHtml(browser) {
  const { steps } = guides[browser];
  const safari = browser === "safari";
  const list = `<ol class="phone-install-steps phone-install-steps--${browser}">${steps.map((label, index) => {
    const share = safari && index === 1;
    const position = safari ? Math.max(0, index - 1) * 50 : index / (steps.length - 1) * 100;
    return `
      <li>
        <div class="phone-install-illustration${share ? " phone-install-illustration--share" : ""}" aria-hidden="true" style="--guide-position: ${position}%">
          ${share ? `<div class="phone-install-share-menu">
            <img src="/icons/icon-192.png" alt="" width="28" height="28"> OptiMove
            <span class="phone-install-share-target"><b aria-hidden="true">↑</b> Share</span>
          </div>` : ""}
        </div>
        <span>${label}</span>
      </li>`;
  }).join("")}</ol>`;
  return safari ? `${list}<a href="https://support.apple.com/guide/iphone/bookmark-a-website-iph42ab2f3a7/ios" target="_blank" rel="noopener noreferrer">Apple’s illustrated iPhone guide</a>` : list;
}

export function renderAccountGuidesHtml() {
  return `
    <section class="panel athlete-settings-card account-install-guides">
      <h3>Guides</h3>
      <details>
        <summary>Install OptiMove on your phone</summary>
        <div class="account-install-browsers">
          ${Object.entries(guides).map(([browser, { title }]) => `
            <details name="optimove-install-browser">
              <summary>${title}</summary>
              ${renderPhoneInstallGuideHtml(browser)}
            </details>
          `).join("")}
        </div>
      </details>
    </section>
  `;
}

export function phoneInstallBrowser(userAgent) {
  if (/iPhone|iPad|iPod/i.test(userAgent) && /Safari/i.test(userAgent)
      && !/CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram/i.test(userAgent)) return "safari";
  if (!/Android/i.test(userAgent)) return null;
  if (/SamsungBrowser/i.test(userAgent)) return "samsung";
  return /Chrome/i.test(userAgent) && !/; wv|FBAN|FBAV|Instagram|EdgA|OPR/i.test(userAgent) ? "chrome" : null;
}

export function isInstalledDisplay(browserWindow = window, browserNavigator = navigator) {
  return Boolean(browserNavigator.standalone || browserWindow.matchMedia?.("(display-mode: standalone)").matches);
}
