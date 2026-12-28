// The "Featured on" badges in the footer of every page.
//
// To add a badge: copy the values from the directory's own embed code, exactly as they are
// written there, and set enabled to true. Then commit to main.
// The strip is written into the HTML during the deploy, so crawlers see it without JavaScript.
// While every badge is off, the footer shows nothing.
//
// href    the "a href" part
// rel     the "rel" part. Never add nofollow, sponsored or ugc: the directories check for a normal link.
// imgSrc  the "img src" part. If the directory gives you an SVG file, save it in assets/badges/
//         and write "/assets/badges/file-name.svg"
// width, height  the numbers from the embed code. Every badge is shown 40px high, in proportion.

export const badges = [
  {
    name: 'ScrollLaunch',
    href: 'https://www.scrolllaunch.com/products/signal-audit?ref=badge',
    rel: 'noopener',
    imgSrc: 'https://www.scrolllaunch.com/api/badge/signal-audit?variant=launched&theme=light',
    alt: 'Signal Audit - Featured on ScrollLaunch',
    width: 188,
    height: 48,
    enabled: true,
  },
  {
    name: 'Huzzler',
    href: 'https://huzzler.so/products/sJ4jrQi7nX/rehanasadi-com?utm_source=huzzler_product_website&amp;utm_medium=badge&amp;utm_campaign=free_listing',
    rel: 'noopener noreferrer',
    imgSrc: 'https://huzzler.so/assets/images/embeddable-badges/featured.png',
    alt: 'Huzzler Embed Badge',
    width: 159,
    height: 55,
    enabled: true,
  },
  {
    name: 'SumoDir',
    href: 'https://sumodir.com',
    rel: 'dofollow',
    imgSrc: 'https://sumodir.com/badge.png',
    alt: 'Featured on SumoDir',
    width: 200,
    height: 54,
    enabled: true,
  },
  {
    name: 'StartupTrusted',
    href: 'https://startuptrusted.com?ref=rehanasadi.com',
    rel: 'noopener',
    imgSrc: 'https://startuptrusted.com/api/badge?type=featured&style=light',
    alt: 'Signal Audit on StartupTrusted',
    width: 240,
    height: 54,
    enabled: true,
  },
  {
    name: 'BuiltByIndies',
    href: '',
    rel: 'noopener',
    imgSrc: '',
    alt: 'Featured on BuiltByIndies',
    width: 0,
    height: 0,
    enabled: false,
  },
  {
    name: 'Product Hunt',
    href: '',
    rel: 'noopener',
    imgSrc: '',
    alt: 'Featured on Product Hunt',
    width: 0,
    height: 0,
    enabled: false,
  },
  {
    name: 'Peerlist',
    href: '',
    rel: 'noopener',
    imgSrc: '',
    alt: 'Featured on Peerlist',
    width: 0,
    height: 0,
    enabled: false,
  },
];
