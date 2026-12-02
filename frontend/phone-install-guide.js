export function phoneInstallSteps(userAgent, standalone) {
  if (standalone) return null;
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return "Open OptiMove in Safari. Tap Share, then Add to Home Screen. If offered, turn on Open as Web App, then tap Add. Open OptiMove from its new icon to enable alerts.";
  }
  if (!/Android/i.test(userAgent)) return null;
  if (/SamsungBrowser/i.test(userAgent)) {
    return "Open the Samsung Internet menu, tap Add page to, then Home screen.";
  }
  if (/Chrome/i.test(userAgent) && !/; wv|FBAN|FBAV|Instagram|EdgA|OPR/i.test(userAgent)) {
    return "Open the Chrome menu, tap Add to Home screen, then Install if offered.";
  }
  return "Open OptiMove in Chrome, then use the browser menu to add it to your Home screen.";
}

export function renderAccountGuidesHtml() {
  return `
    <section class="panel athlete-settings-card">
      <h3>Guides</h3>
      <details>
        <summary>Install OptiMove on your phone</summary>
        <ul>
          <li><strong>iPhone and iPad.</strong> ${phoneInstallSteps("iPhone", false)}</li>
          <li><strong>Android with Chrome.</strong> ${phoneInstallSteps("Android Chrome", false)}</li>
          <li><strong>Samsung Internet.</strong> ${phoneInstallSteps("Android SamsungBrowser", false)}</li>
        </ul>
      </details>
    </section>
  `;
}
