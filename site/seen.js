// Tells our own server that a page was opened, so that we can count visitors. No cookies. What is kept: /what-we-keep
if (!navigator.webdriver) {
  const label = new URLSearchParams(location.search), ad = ['gclid', 'gbraid', 'wbraid'].some(k => label.has(k)) ? 'google-ads' : null; // Google adds one of these to the links in our ads
  navigator.sendBeacon('/seen', JSON.stringify({ page: location.pathname, referrer: document.referrer.slice(0, 500), label: label.get('from') ?? label.get('utm_source') ?? ad }));
}
