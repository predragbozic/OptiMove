const guides = {
  safari: {
    title: "Safari on iPhone",
    steps: [
      "Tap Share, or open the page menu and tap Share.",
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
  return `<ol class="phone-install-steps phone-install-steps--${browser}">${steps.map((label, index) => `
    <li>
      <div class="phone-install-illustration" aria-hidden="true" style="--guide-position: ${index / (steps.length - 1) * 100}%"></div>
      <span>${label}</span>
    </li>
  `).join("")}</ol>`;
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
