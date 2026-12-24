import { $, api, esc, money, icon, productImage, setTitle, getMeta, errorState } from '../core.js';
import { productCard, bindCardActions } from './shop.js';
import { recentIds } from '../recent.js';
import { t } from '../locale.js';

const ROW = 4;

/** A small picture, name and price in one line: used where a full card would be too heavy. */
function productLine(p, testid) {
  return `<li><a class="product-line" href="/product/${p.id}" data-testid="${testid}" data-product-id="${p.id}">
    <span class="product-line-img" aria-hidden="true">${productImage(p)}</span>
    <span class="product-line-text"><span class="product-line-name">${esc(p.name)}</span><span class="muted">${esc(p.category)}</span></span>
    <span class="price">${money(p.price)}</span></a></li>`;
}

function section(id, title, body, link = '') {
  return `<section class="home-section" aria-labelledby="${id}-title" data-testid="${id}">
    <div class="home-section-head"><h2 id="${id}-title">${title}</h2>${link}</div>${body}</section>`;
}
const skeletons = `<div class="products products-row">${'<div class="skeleton" data-testid="skeleton"></div>'.repeat(ROW)}</div>`;

export async function render(el, { isCurrent }) {
  setTitle(t('Home'));
  el.innerHTML = `<div class="home" data-testid="home">
    <section class="home-hero" aria-labelledby="home-hero-title" data-testid="vortex-store-hero">
      <div class="home-hero-inner">
        <div class="home-hero-copy">
          <h1 id="home-hero-title">${t('Made to be left out on the shelf.')}</h1>
          <p>${t('Speakers, headphones and homeware that look as good as they work.')}</p>
          <div class="home-hero-actions"><a class="btn" href="/shop?category=Electronics">${t('Shop electronics')}</a><a class="btn home-hero-second" href="/shop?category=Home">${t('Shop home')}</a></div>
        </div>
        <img src="/assets/products/vortex-hero.webp" width="1200" height="800" alt="${t('Headphones and a compact speaker on sculptural studio plinths')}" fetchpriority="high">
      </div>
    </section>
    <ul class="home-facts" data-testid="home-facts">
      <li id="home-delivery" data-testid="home-delivery" hidden></li>
      <li>${icon('return')}<span>${t('Free returns within 30 days of delivery')}</span></li>
      <li>${icon('tag')}<span>${t('10% off with code')} <strong>SAVE10</strong></span></li>
    </ul>
    <div class="home-body" id="home-body"></div></div>`;

  const body = $('#home-body', el);
  const known = new Map(); // every product on the page, for the card buttons
  bindCardActions(body, id => known.get(id));
  const quiet = path => api(path, { quiet: true });

  const load = async () => {
    body.innerHTML = section('home-deals', t('On sale now'), skeletons);
    const recent = recentIds();
    const results = await Promise.allSettled([
      quiet('/categories'), api('/products?onSale=true&inStock=true&limit=12'), quiet('/products?minRating=4&inStock=true&limit=48'),
      quiet('/products?sort=newest&limit=6'), Promise.allSettled(recent.map(id => quiet(`/products/${id}`)))
    ]);
    if (!isCurrent()) return;
    if (results.slice(0, 4).every(r => r.status === 'rejected')) return errorState(body, results[1].reason, load);
    const [cats, saleItems, ratedItems, newest, viewed] = results.map(r => (r.status === 'fulfilled' ? r.value : null));
    // The PostgreSQL API has no sale flag yet, so check it here instead of trusting the filter
    const deals = (saleItems?.items || []).filter(p => p.onSale).slice(0, ROW);
    // One review says little, so prefer products that several people rated
    const rated = (ratedItems?.items || []).filter(p => !deals.some(d => d.id === p.id))
      .sort((a, b) => (b.reviewCount > 1) - (a.reviewCount > 1) || b.rating - a.rating || b.reviewCount - a.reviewCount || a.id - b.id).slice(0, ROW);
    const seen = (viewed || []).filter(r => r.status === 'fulfilled').map(r => r.value);
    for (const p of [...deals, ...rated]) known.set(p.id, p);

    const cards = items => `<div class="products products-row">${items.map(productCard).join('')}</div>`;
    const lines = (items, testid) => `<ul class="product-lines">${items.map(p => productLine(p, testid)).join('')}</ul>`;
    body.innerHTML = [
      cats?.length ? section('home-categories', t('Shop by category'), `<ul class="home-categories">${cats.map(c => `<li><a href="/shop?category=${encodeURIComponent(c.name)}">${icon(`cat-${c.name.toLowerCase()}`)}<strong>${esc(c.name)}</strong><span class="muted">${t('{count} products', { count: c.count })}</span></a></li>`).join('')}</ul>`) : '',
      deals.length ? section('home-deals', t('On sale now'), cards(deals), `<a href="/shop?onSale=true">${t('See all deals')}</a>`) : '',
      seen.length ? section('home-recent', t('Recently viewed'), lines(seen, 'recent-product')) : '',
      rated.length ? section('home-rated', t('Rated four stars and up'), cards(rated), `<a href="/shop?minRating=4">${t('See all top rated')}</a>`) : '',
      newest?.items.length ? section('home-new', t('Just added'), lines(newest.items, 'new-product'), `<a href="/shop?sort=newest">${t('See everything new')}</a>`) : ''
    ].join('');
  };
  load(); // the hero is ready to use while the shelves load

  getMeta().then(meta => {
    const free = meta.shipping?.find(s => s.id === 'standard')?.freeOver, item = $('#home-delivery', el);
    if (!free || !item) return;
    item.innerHTML = `${icon('truck')}<span>${t('Free standard delivery over {amount}', { amount: `$${free}` })}</span>`;
    item.hidden = false;
  }).catch(() => { /* leave the line out */ });
}
