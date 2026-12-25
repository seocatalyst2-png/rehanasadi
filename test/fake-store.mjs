// A small pretend shop. It sends events in every way real pixels do, so the scanner can be tested offline.
import http from 'node:http';
const T = 'https://www.facebook.com/tr/';
const fd = (ev) => `(()=>{const f=new FormData();f.append('id','111');f.append('ev','${ev}');f.append('cd[content_ids]','["A1"]');return f})()`;
const pages = {
  '/transports': `<title>T</title><script>
    const w=new Worker('/w.js');
    fetch('${T}',{method:'POST',mode:'no-cors',body:${fd('FormFetch')}});
    navigator.sendBeacon('${T}',${fd('FormBeacon')});
    navigator.sendBeacon('${T}',new URLSearchParams({id:'111',ev:'ParamBeacon'}));
    navigator.sendBeacon('${T}',new Blob(['id=111&ev=BlobBeacon'],{type:'application/x-www-form-urlencoded'}));
    const x=new XMLHttpRequest();x.open('POST','${T}');x.send(${fd('FormXhr')});
    new Image().src='${T}?id=111&ev=Image';
    </script>
    <iframe src="http://other.example/frame"></iframe>
    <iframe sandbox="allow-scripts" srcdoc="<script>new Image().src='${T}?id=111&ev=SandboxImage';fetch('${T}',{method:'POST',mode:'no-cors',body:new URLSearchParams({id:'111',ev:'SandboxFetch'})})</script>"></iframe>
    <iframe name="sink" hidden></iframe><form id="f" method="post" action="${T}" target="sink" enctype="multipart/form-data"><input name="id" value="111"><input name="ev" value="FormSubmit"></form><script>f.submit()</script>`,
  '/frame': `<script>new Image().src='${T}?id=111&ev=FrameImage';fetch('${T}',{method:'POST',mode:'no-cors',body:new Blob(['id=111&ev=FrameBlob'])});new Worker('/w2.js')</script>`,
};
// Shop: a size must be chosen, and the cart is only filled if it was. GA4 misses view_item although the site pushes it.
const ga = (ev, x = '') => `fetch('https://www.google-analytics.com/g/collect?v=2&tid=G-TEST1&gcs=G111&gcd=13l3l3l3l1&en=${ev}${x}',{method:'POST',mode:'no-cors'});`;
const px = (ev, x = '') => `(()=>{const f=new FormData();f.append('id','111');f.append('ev','${ev}');${x}fetch('${T}',{method:'POST',mode:'no-cors',body:f})})();`;
const full = `f.append('cd[content_ids]','["A1"]');f.append('cd[value]','10');f.append('cd[currency]','USD');f.append('eid','e1');`;
const ads = (ev) => `new Image().src='https://pagead2.googlesyndication.com/ccm/collect?tid=AW-222&en=${ev}&gcs=G111';`;
const tt = (ev) => `fetch('https://analytics.tiktok.com/api/v2/shopify_pixel',{method:'POST',mode:'no-cors',body:JSON.stringify({event:'${ev}',event_id:'t1',context:{pixel:{code:'TT1'}},properties:{content_id:'A1',value:10,currency:'USD'}})});`;
const dl = (ev) => `dataLayer.push({event:'${ev}',ecommerce:{value:10,currency:'USD',items:[{item_id:'A1'}]}});`;
const head = '<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}</script>';
const all = (g, m) => ga(g, '&pr1=idA1&cu=USD&epn.value=10') + px(m, full) + ads(g) + tt(m === 'PageView' ? 'Pageview' : m) + dl(g);
Object.assign(pages, {
  '/': `${head}<title>Shop</title><script>gtag('consent','default',{ad_storage:'granted',analytics_storage:'granted',ad_user_data:'granted',ad_personalization:'granted'});${all('page_view', 'PageView')}</script><a href="/products/hat">Hat</a><a href="/cart">Cart</a>`,
  '/products/hat': `${head}<title>Hat</title><main><fieldset>Size<input type="radio" name="size" id="s" value="s"><label for="s">S</label></fieldset><button onclick="add()">Add to cart</button></main><script>${dl('view_item')}${px('ViewContent', full)}${ads('view_item')}${tt('ViewContent')}
    function add(){if(!s.checked)return;fetch('/cart/add.js',{method:'POST'});setTimeout(()=>{${all('add_to_cart', 'AddToCart')}},1500)}</script>`,
  '/checkout': `${head}<title>Checkout</title><script>setTimeout(()=>{${all('begin_checkout', 'InitiateCheckout')}},3500)</script>`,
  '/broken': `${head}<title>Shop</title><a href="/products/broken">Hat</a><a href="/cart">Cart</a><script>${px('PageView')}</script>`,
  '/products/broken': `${head}<title>Hat</title><button>Add to cart</button><script>${px('ViewContent', full)}</script>`,
});
const lead = {
  '/': `${head}<title>Agency</title><p>We fix WooCommerce and Magento_ tracking.</p><a href="tel:+1555">Call</a> <a href="mailto:a@b.example">Mail</a> <a href="/contact">Contact</a><script>${ga('page_view')}document.querySelector('a[href^=tel]').addEventListener('click',()=>{${ga('phone_click')}})</script>`,
  '/contact': `${head}<title>Contact</title><form><input type="email"><textarea></textarea></form><script>${ga('page_view')}</script>`,
};
let cart = 0;
const w = (n) => `fetch('${T}',{method:'POST',mode:'no-cors',keepalive:true,body:new URLSearchParams({id:'111',ev:'${n}Params'})});fetch('${T}?id=111&ev=${n}Query');fetch('${T}',{method:'POST',mode:'no-cors',body:new Blob(['id=111&ev=${n}Blob'])});`;
export const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname;
  if (p === '/w.js' || p === '/w2.js') { r.setHeader('content-type', 'text/javascript'); return r.end(w(p === '/w.js' ? 'Worker' : 'FrameWorker')); }
  if (q.headers.host?.startsWith('lead.')) { r.setHeader('content-type', 'text/html'); r.statusCode = lead[p] ? 200 : 404; return r.end('<!doctype html>' + (lead[p] || '')); }
  if (p === '/cart/add.js') { cart++; return r.end('{}'); }
  if (p === '/cart.js') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ item_count: cart })); }
  if (pages[p]) { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html>' + pages[p]); }
  r.statusCode = 404; r.end('no');
});
if (process.argv[1].endsWith('fake-store.mjs')) server.listen(80);
