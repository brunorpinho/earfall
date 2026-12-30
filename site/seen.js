// Tells our own server that a page was opened, so that we can count visitors. No cookies. What is kept: /what-we-keep
if (!navigator.webdriver) {
  const label = new URLSearchParams(location.search);
  navigator.sendBeacon('/seen', JSON.stringify({ page: location.pathname, referrer: document.referrer.slice(0, 500), label: label.get('from') ?? label.get('utm_source') }));
}
