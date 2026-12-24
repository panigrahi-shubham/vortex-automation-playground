import { $, $$, api, esc, money, stars, productImage, toast, state, isAuthed, setTitle, fmtDate, field, showErrors, clearErrors, formAlert, busy, ApiError, isDatabaseMode } from '../core.js';
import { addToCart, toggleWishlist, productCard, bindCardActions } from './shop.js';
import { rememberProduct } from '../recent.js';
import { productFacts, deliveryEstimates, formatWindow, shortDate } from '../product-details.js';

export async function render(el, { params, isCurrent }) {
  const id = params[0];
  let p, reviews;
  try {
    [p, reviews] = await Promise.all([api(`/products/${id}`), api(`/products/${id}/reviews`)]);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      setTitle('Product not found');
      el.innerHTML = `<div class="empty" data-testid="product-not-found"><div class="big">📦</div><h1>Product not found</h1><p>It may have been removed by an admin.</p><a class="btn" href="/shop">Back to the shop</a></div>`;
      return;
    }
    throw err;
  }
  if (!isCurrent()) return;
  setTitle(p.name);
  rememberProduct(p.id);
  const db = isDatabaseMode();
  const maxQty = Math.max(1, Math.min(10, p.stock));
  const wished = state.wishlist.has(p.id);
  const facts = productFacts(p);
  const est = deliveryEstimates();
  el.innerHTML = `
    <nav class="breadcrumbs" aria-label="Breadcrumb" data-testid="breadcrumbs"><ol>
      <li><a href="/shop">Shop</a></li><li><a href="/shop?category=${encodeURIComponent(p.category)}" data-testid="crumb-category">${esc(p.category)}</a></li><li aria-current="page">${esc(p.name)}</li></ol></nav>
    <div class="pdp" data-testid="product-detail" data-product-id="${p.id}">
      <div class="gallery">
        <div class="main" id="main-img" data-testid="main-image">${productImage(p, 0)}</div>
        <div class="thumbs" role="group" aria-label="Product images">${[0, 1, 2].map(i => `<button aria-pressed="${i === 0}" aria-label="Show image ${i + 1}" data-img="${i}" data-testid="thumb-${i + 1}">${productImage(p, i)}</button>`).join('')}</div>
      </div>
      <div>
        <p class="cat muted small" style="text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px">${esc(p.category)} · <span class="mono" data-testid="product-sku">${esc(p.sku)}</span></p>
        <h1 data-testid="product-title">${esc(p.name)}</h1>
        <p class="small muted" style="margin:-4px 0 8px">by <span data-testid="product-brand">${esc(facts.brand)}</span></p>
        ${p.sellerId ? `<p class="small sold-by" data-testid="sold-by">Sold by <strong data-testid="seller-name">${esc(p.sellerId === 'vortex_retail' ? 'Vortex Retail' : 'the seller')}</strong> · <a href="/messages?new=seller&amp;product=${p.id}" data-testid="contact-seller">Message the seller</a></p>` : ''}
        <p><a href="#reviews" id="jump-reviews">${stars(p.rating, p.reviewCount)}</a></p>        <p class="price" style="font-size:26px" data-testid="product-price">${money(p.price)}${p.originalPrice ? `<s>${money(p.originalPrice)}</s> <span class="badge warn">Save ${Math.round((1 - p.price / p.originalPrice) * 100)}%</span>` : ''}</p>
        <p data-testid="stock-status">${p.stock === 0 ? '<span class="stock-out">Out of stock</span>' : p.stock <= 5 ? `<span class="stock-low" data-testid="low-stock">Hurry — only ${p.stock} left!</span>` : `<span class="badge ok">In stock</span> <span class="small muted">${p.stock} available</span>`}</p>
        <form id="buy-form" novalidate>
          ${p.variants ? `
            <fieldset class="field" data-field="size" style="border:0;padding:0;margin:0 0 14px"><legend class="label">Size</legend>
              <div class="swatches" role="radiogroup" aria-label="Size">${p.variants.size.map(s => `<input type="radio" name="size" id="size-${esc(s)}" value="${esc(s)}" data-testid="size-${esc(s)}"><label for="size-${esc(s)}">${esc(s)}</label>`).join('')}</div>
              <p class="field-error" data-testid="size-error"></p></fieldset>
            ${field({ name: 'color', label: 'Colour', testid: 'color-select', options: [['', 'Select a colour'], ...p.variants.color] })}` : ''}
          ${p.options ? `
            <fieldset class="field" data-field="option" style="border:0;padding:0;margin:0 0 14px"><legend class="label">${esc(p.options.name)}</legend>
              <div class="swatches option-values" role="radiogroup" aria-label="${esc(p.options.name)}">${p.options.values.map((v, i) => `<input type="radio" name="option" id="opt-${i}" value="${esc(v.value)}" data-price="${v.price}" data-stock="${v.stock}" ${v.stock === 0 ? 'disabled' : ''} data-testid="option-${esc(v.value.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}"><label for="opt-${i}">${esc(v.value)} · ${money(v.price)}${v.stock === 0 ? ' · sold out' : ''}</label>`).join('')}</div>
              <p class="field-error" data-testid="option-error"></p></fieldset>` : ''}
          <div class="field"><label for="qty">Quantity</label>
            <div class="qty"><button type="button" data-step="-1" aria-label="Decrease quantity" data-testid="qty-decrease" disabled>−</button><input id="qty" type="number" min="1" max="${maxQty}" value="1" data-testid="qty-input" inputmode="numeric"><button type="button" data-step="1" aria-label="Increase quantity" data-testid="qty-increase" ${maxQty <= 1 ? 'disabled' : ''}>+</button></div>
            <div class="hint">Max ${maxQty} per order</div></div>
          <div class="row">
            <button class="btn" data-testid="add-to-cart" ${p.stock === 0 ? 'disabled' : ''}>${p.stock === 0 ? 'Out of stock' : 'Add to cart'}</button>
            <button type="button" class="btn secondary" id="wish" aria-pressed="${wished}" data-testid="wishlist-toggle">${wished ? '♥ Saved' : '♡ Save to wishlist'}</button>
          </div>
        </form>
        <aside class="card pdp-delivery" data-testid="delivery-info" aria-label="Delivery and returns">
          ${p.stock === 0
            ? '<p data-testid="delivery-estimate"><strong>Currently unavailable.</strong> We do not know when this item will be back in stock.</p>'
            : `<p data-testid="delivery-estimate">Arrives by <strong data-testid="delivery-date">${shortDate(est.standard.to)}</strong> with Standard delivery <span class="small muted">(${formatWindow(est.standard)})</span></p>
          <p class="small" data-testid="delivery-express">Express: ${formatWindow(est.express)} · Next day: ${formatWindow(est.nextday)}</p>
          <p class="small muted" data-testid="delivery-cutoff">${est.cutoffPassed ? 'Ordered after 14:00 - dispatches next business day.' : 'Order before 14:00 to dispatch today.'}</p>`}
          <p class="small" data-testid="shipping-summary">Free standard delivery on orders over $100.</p>
          <p class="small" data-testid="returns-summary">Free returns within 30 days of delivery.</p>
        </aside>
      </div>
    </div>
    <section style="margin-top:36px" id="reviews">
      <div role="tablist" aria-label="Product information">
        <button role="tab" id="tab-desc" aria-controls="panel-desc" aria-selected="true" data-testid="tab-description">Description</button>
        <button role="tab" id="tab-specs" aria-controls="panel-specs" aria-selected="false" tabindex="-1" data-testid="tab-specs">Specifications</button>
        <button role="tab" id="tab-reviews" aria-controls="panel-reviews" aria-selected="false" tabindex="-1" data-testid="tab-reviews">Reviews (<span data-testid="review-total">${reviews.length}</span>)</button>
      </div>
      <div role="tabpanel" id="panel-desc" aria-labelledby="tab-desc" data-testid="panel-description"><p>${esc(p.description)}</p>
        <h3 class="pdp-sub">Highlights</h3><ul data-testid="product-highlights">${facts.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>
        <h3 class="pdp-sub">Shipping and returns</h3>
        <ul data-testid="shipping-returns">
          <li>Standard (5-7 business days): $5.99, free over $100.</li>
          <li>Express (2-3 business days): $14.99. Next day: $24.99.</li>
          <li>Returns accepted within 30 days of delivery, in original condition. Refunds go back to the original payment method.</li>
        </ul></div>
      <div role="tabpanel" id="panel-specs" aria-labelledby="tab-specs" hidden data-testid="panel-specs"><div class="table-wrap"><table style="max-width:520px"><tbody>
        <tr><th scope="row">Brand</th><td>${esc(facts.brand)}</td></tr>
        ${facts.specs.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}
        <tr><th scope="row">SKU</th><td>${esc(p.sku)}</td></tr><tr><th scope="row">Category</th><td>${esc(p.category)}</td></tr>
        <tr><th scope="row">Stock</th><td>${p.stock}</td></tr><tr><th scope="row">Listed</th><td>${fmtDate(p.createdAt)}</td></tr>
        ${p.variants ? `<tr><th scope="row">Sizes</th><td>${p.variants.size.join(', ')}</td></tr><tr><th scope="row">Colours</th><td>${p.variants.color.join(', ')}</td></tr>` : ''}
      </tbody></table></div></div>
      <div role="tabpanel" id="panel-reviews" aria-labelledby="tab-reviews" hidden data-testid="panel-reviews">
        <div class="grid-2" style="align-items:start">
          <div>
            <div class="review-summary" id="review-summary" data-testid="review-summary"></div>
            <div class="row review-controls" data-testid="review-controls">
              <label class="small">Show <select id="review-filter" data-testid="review-filter"><option value="">All ratings</option>${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${n} star${n > 1 ? 's' : ''}</option>`).join('')}</select></label>
              <label class="small">Sort <select id="review-sort" data-testid="review-sort"><option value="newest">Newest</option><option value="highest">Highest rating</option><option value="lowest">Lowest rating</option><option value="helpful">Most helpful</option></select></label>
            </div>
            <div id="review-list" data-testid="review-list"></div>
          </div>
          <div class="card" id="review-box"></div>
        </div>
      </div>
    </section>`;

  // gallery
  $$('[data-img]', el).forEach(b => (b.onclick = () => {
    $$('[data-img]', el).forEach(x => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true');
    $('#main-img', el).innerHTML = productImage(p, +b.dataset.img);
  }));
  // SRS SEL-01: the seller's name, and the price and stock of the chosen option value
  if (p.sellerId && !isDatabaseMode()) api(`/sellers/${encodeURIComponent(p.sellerId)}`, { quiet: true }).then(s => { const n = $('[data-testid=seller-name]', el); if (n) n.textContent = s.name; }).catch(() => {});
  $$('[name=option]', el).forEach(r => r.addEventListener('change', () => {
    $('[data-testid=product-price]', el).firstChild.textContent = money(+r.dataset.price);
    const left = +r.dataset.stock;
    $('[data-testid=stock-status]', el).innerHTML = left <= 5 ? `<span class="stock-low" data-testid="low-stock">Hurry — only ${left} left!</span>` : `<span class="badge ok">In stock</span> <span class="small muted">${left} available</span>`;
  }));
  // qty stepper
  const qty = $('#qty', el), dec = $('[data-step="-1"]', el), inc = $('[data-step="1"]', el);
  const setQty = v => { const n = Math.min(maxQty, Math.max(1, Math.floor(+v) || 1)); qty.value = n; dec.disabled = n <= 1; inc.disabled = n >= maxQty; };
  dec.onclick = () => setQty(+qty.value - 1); inc.onclick = () => setQty(+qty.value + 1); qty.onchange = () => setQty(qty.value);
  // buy
  const form = $('#buy-form', el);
  form.onsubmit = async e => {
    e.preventDefault(); clearErrors(form);
    const extra = { qty: +qty.value };
    if (p.variants) {
      const size = (form.querySelector('[name=size]:checked') || {}).value, color = form.color.value;
      const f = {};
      if (!size) f.size = 'Please select a size';
      if (!color) f.color = 'Please select a colour';
      if (Object.keys(f).length) return showErrors(form, f);
      extra.variant = { size, color };
    }
    if (p.options) { // SRS SEL-01
      const option = (form.querySelector('[name=option]:checked') || {}).value;
      if (!option) return showErrors(form, { option: `Please choose a ${p.options.name.toLowerCase()}` });
      extra.variant = { option };
    }
    try { await addToCart(p.id, p.name, $('[data-testid=add-to-cart]', form), extra); }
    catch (err) { if (err.fields) showErrors(form, err.fields); }
  };
  const wishBtn = $('#wish', el);
  if (wishBtn) wishBtn.onclick = async e => {
    const b = e.currentTarget;
    await toggleWishlist(p.id, p.name);
    const on = state.wishlist.has(p.id);
    b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '♥ Saved' : '♡ Save to wishlist';
  };
  // tabs (click + arrow keys)
  const tabs = $$('[role=tab]', el);
  const select = t => {
    tabs.forEach(x => { const on = x === t; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $(`#${x.getAttribute('aria-controls')}`, el).hidden = !on; });
    t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => select(t);
    t.onkeydown = e => { if (e.key === 'ArrowRight') select(tabs[(i + 1) % tabs.length]); if (e.key === 'ArrowLeft') select(tabs[(i + tabs.length - 1) % tabs.length]); };
  });
  const jump = $('#jump-reviews', el);
  if (jump) jump.onclick = e => { e.preventDefault(); select($('#tab-reviews', el)); $('#reviews', el).scrollIntoView(); };

  // reviews
  let reviewPage = 1;
  let totalReviews = p.reviewCount ?? reviews.length;

  // PDP-02: rating breakdown, star filter, sort, verified badge and helpful votes
  const filterSel = $('#review-filter', el), sortSel = $('#review-sort', el);
  const SORTERS = {
    newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
    highest: (a, b) => b.rating - a.rating || String(b.createdAt).localeCompare(String(a.createdAt)),
    lowest: (a, b) => a.rating - b.rating || String(b.createdAt).localeCompare(String(a.createdAt)),
    helpful: (a, b) => (b.helpful || 0) - (a.helpful || 0) || String(b.createdAt).localeCompare(String(a.createdAt))
  };
  const drawSummary = () => {
    const counts = [5, 4, 3, 2, 1].map(n => [n, reviews.filter(r => r.rating === n).length]);
    const avg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
    $('#review-summary', el).innerHTML = reviews.length ? `<p style="margin:0 0 6px"><strong data-testid="review-average">${avg.toFixed(1)}</strong> out of 5 · ${stars(avg)}</p>
      <ul class="review-bars">${counts.map(([n, c]) => `<li data-testid="review-bar-${n}"><span>${n} star</span><span class="bar" aria-hidden="true"><span style="width:${reviews.length ? Math.round(c / reviews.length * 100) : 0}%"></span></span><span data-testid="review-count-${n}">${c}</span></li>`).join('')}</ul>` : '';
  };
  const drawReviews = () => {
    drawSummary();
    const stars_ = +filterSel.value || 0;
    const shown = reviews.filter(r => !stars_ || r.rating === stars_).sort(SORTERS[sortSel.value] || SORTERS.newest);
    $('#review-list', el).innerHTML = shown.length ? shown.map(r => `<article class="review" data-testid="review" data-review-id="${esc(r.id)}"><div class="spread"><strong data-testid="review-title">${esc(r.title)}</strong>${stars(r.rating)}</div>
      <p style="margin:4px 0">${esc(r.body)}</p><p class="small muted" style="margin:0">by <span data-testid="review-author">${esc(r.username)}</span> · ${fmtDate(r.createdAt)}${r.verified ? ' · <span class="badge ok" data-testid="review-verified">Verified purchase</span>' : ''}</p>
      ${r.helpful !== undefined ? `<p class="small" style="margin:6px 0 0"><button type="button" class="btn link sm" data-helpful="${esc(r.id)}" data-testid="review-helpful">Helpful</button> <span class="muted" data-testid="review-helpful-count">${r.helpful} found this helpful</span></p>` : ''}</article>`).join('')
      : reviews.length ? '<p class="muted" data-testid="no-matching-reviews">No reviews with this rating.</p>' : '<p class="muted" data-testid="no-reviews">No reviews yet. Be the first!</p>';
    $('[data-testid=review-total]', el).textContent = totalReviews;
    if (db && reviews.length < totalReviews) {
      const more = document.createElement('button');
      more.className = 'btn secondary'; more.textContent = 'Load more reviews';
      more.dataset.testid = 'load-more-reviews';
      more.onclick = async () => {
        more.disabled = true;
        try {
          const page = await api(`/products/${p.id}/reviews?page=${reviewPage + 1}`);
          reviewPage++; const seen = new Set(reviews.map(r => r.id));
          reviews.push(...page.filter(r => !seen.has(r.id))); drawReviews();
        } catch (error) { toast(error.message, 'error'); more.disabled = false; }
      };
      $('#review-list', el).append(more);
    }
  };
  filterSel.onchange = drawReviews; sortSel.onchange = drawReviews;
  $('#review-list', el).addEventListener('click', async e => {
    const b = e.target.closest('[data-helpful]'); if (!b) return;
    if (!isAuthed()) return toast('Sign in to vote on reviews', 'info');
    b.disabled = true;
    try {
      const updated = await api(`/products/${p.id}/reviews/${b.dataset.helpful}/helpful`, { method: 'POST' });
      const r = reviews.find(x => String(x.id) === String(updated.id)); if (r) r.helpful = updated.helpful;
      drawReviews(); toast('Thanks for your feedback');
    } catch (err) { b.disabled = false; toast(err.message, 'error'); }
  });
  drawReviews();
  const box = $('#review-box', el);
  if (!isAuthed()) {
    box.innerHTML = `<p style="margin:0"><a href="/login?returnTo=${encodeURIComponent(location.pathname)}" data-testid="review-login">Sign in</a> to write a review.</p>`;
  } else {
    box.innerHTML = `<h3>Write a review</h3><form id="review-form" novalidate data-testid="review-form">
      <div data-form-alert hidden role="alert" data-testid="review-error"></div>
      <fieldset class="field" data-field="rating" style="border:0;padding:0;margin:0 0 12px"><legend class="label">Your rating</legend>
        <div class="star-input">${[5, 4, 3, 2, 1].map(n => `<input type="radio" name="rating" id="star-${n}" value="${n}" data-testid="star-${n}"><label for="star-${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</label>`).join('')}</div>
        <p class="field-error" data-testid="rating-error"></p></fieldset>
      ${field({ name: 'title', label: 'Title', testid: 'review-title-input', attrs: 'maxlength="60"' })}
      ${field({ name: 'body', label: 'Review', type: 'textarea', testid: 'review-body', attrs: 'rows="4" maxlength="500"', hint: '<span data-testid="review-chars">0</span>/500 characters (min 10)' })}
      <button class="btn" data-testid="submit-review">Submit review</button></form>`;
    const rf = $('#review-form', el);
    rf.body.oninput = () => ($('[data-testid=review-chars]', el).textContent = rf.body.value.length);
    rf.onsubmit = async e => {
      e.preventDefault(); clearErrors(rf);
      const rating = +((rf.querySelector('[name=rating]:checked') || {}).value || 0);
      await busy($('[data-testid=submit-review]', rf), async () => {
        try {
          const r = await api(`/products/${p.id}/reviews`, { method: 'POST', body: { rating, title: rf.title.value, body: rf.body.value } });
          reviews.unshift(r); totalReviews++; drawReviews(); rf.reset(); $('[data-testid=review-chars]', el).textContent = '0';
          toast('Thanks! Your review was posted.');
        } catch (err) { if (err.fields) showErrors(rf, err.fields); formAlert(rf, err.message); }
      }, 'Posting…');
    };
  }
  if (!db) alsoBought(el, p, isCurrent);
}





/* SRS PDP-03: "Customers also bought" row (memory mode; the PostgreSQL API has no co-purchase data) */
async function alsoBought(el, p, isCurrent) {
  let d;
  try { d = await api(`/products/${p.id}/also-bought`, { quiet: true }); } catch { return; }
  if (!isCurrent() || !d.items.length) return;
  const section = document.createElement('section');
  section.className = 'also-bought';
  section.setAttribute('aria-labelledby', 'also-bought-title');
  section.dataset.testid = 'also-bought';
  section.innerHTML = `<h2 id="also-bought-title">Customers also bought</h2><div class="products also-bought-row">${d.items.map(productCard).join('').replace(/data-testid="([^"]+)"/g, 'data-testid="also-bought-$1"')}</div>`;
  el.append(section);
  bindCardActions(section, id => d.items.find(x => x.id === id));
}
