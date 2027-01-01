// Google's measuring tag, only for people who come from one of our Google ads. It tells Google that the ad led to a visit, and whether
// the visitor got as far as /received. Nobody else ever gets it. What we promise visitors is in /what-we-keep, so change both together.
const ID = ''; // from Google Ads, 'AW-' and digits. While it is empty, nothing here happens.
const QUIET = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE GB CH CA-QC'.split(' '); // no cookies without asking first, and we do not ask
const fromAd = /[?&](gclid|gbraid|wbraid)=/.test(location.search) || /(^|; )_gcl_/.test(document.cookie);

if (ID && fromAd && !navigator.webdriver) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  const nothing = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' };
  gtag('consent', 'default', { ...nothing, ad_storage: 'granted', ad_user_data: 'granted' });
  gtag('consent', 'default', { ...nothing, region: QUIET });
  gtag('js', new Date());
  gtag('config', ID, { allow_ad_personalization_signals: false }); // it may count, but not follow people with more ads
  const tag = document.createElement('script');
  tag.async = true;
  tag.src = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
  document.head.append(tag);
}
