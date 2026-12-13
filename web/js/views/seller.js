// SRS SEL-01 / SEL-02 / SEL-03: seller dashboard. Add and edit products (images, pricing, one option with
// variants, draft or published), delete through Trash with typed confirmation and Undo. Legacy memory mode only.
import { $, $$, api, esc, money, productImage, toast, state, requireAuth, setTitle, navigate, openModal, isDatabaseMode, getMeta, showErrors, clearErrors, busy, ApiError } from '../core.js';

const TABS = [['all', 'All'], ['published', 'Active'], ['draft', 'Draft'], ['trash', 'Trash']];
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_FILE = 5 * 1024 * 1024;
const LABELS = { name: 'Product title', description: 'Description', category: 'Category', images: 'Images', price: 'Price', compareAtPrice: 'Compare-at price', cost: 'Cost per item', sku: 'SKU', lowStockAt: 'Low-stock alert', stock: 'Stock', options: 'Variants' };
const blobs = new Map();

async function imageUrl(id) {
  if (!blobs.has(id)) {
    const res = await api(`/uploads/${encodeURIComponent(id)}`, { raw: true, quiet: true });
    if (!res.ok) return '';
    blobs.set(id, URL.createObjectURL(await res.blob()));
  }
  return blobs.get(id);
}
async function fillImages(root) {
  for (const img of $$('img[data-upload]', root)) img.src = await imageUrl(img.dataset.upload).catch(() => '');
}

export async function render(el, { params = [], query, isCurrent = () => true } = {}) {
  setTitle('Seller dashboard');
  if (isDatabaseMode()) {
    el.innerHTML = '<section class="card empty"><h1>Seller dashboard</h1><p>In PostgreSQL mode sellers list products in the B2B marketplace.</p><a class="btn" href="/marketplace/products">Open My Products</a></section>';
    return;
  }
  if (!requireAuth()) return;
  if (!state.user || state.user.role !== 'seller') {
    el.innerHTML = '<section class="card empty" data-testid="seller-required"><h1>Seller account required</h1><p>Sign in with a seller account, for example <code>seller_user</code> or <code>seller_two</code> (password <code>secret123</code>), to manage products.</p><a class="btn" href="/shop">Back to the shop</a></section>';
    return;
  }
  const [section, editId] = params; // /seller/new or /seller/products/:id
  if (section === 'new' || editId) return editor(el, editId ? +editId : null, isCurrent);
  return list(el, (query && query.get('tab')) || 'all', isCurrent);
}

/* ---------------- product list ---------------- */
async function list(el, tab, isCurrent) {
  if (!TABS.some(([id]) => id === tab)) tab = 'all';
  let q = '';
  el.innerHTML = `<div class="seller-shell" data-testid="seller-dashboard">
    <div class="page-head"><div><p class="vortex-eyebrow" data-testid="seller-store-name"></p><h1>My products</h1></div>
      <a class="btn" href="/seller/new" data-testid="add-product">+ Add product</a></div>
    <div class="spread seller-toolbar"><div class="seller-tabs" role="tablist" aria-label="Product status">${TABS.map(([id, label]) => `<button type="button" role="tab" class="chip" data-tab="${id}" aria-selected="${id === tab}" data-testid="seller-tab-${id}">${label} <span class="chip-count" data-testid="seller-count-${id}"></span></button>`).join('')}</div>
      <input type="search" class="msg-search" placeholder="Search by name or SKU" aria-label="Search my products" data-testid="seller-search"></div>
    <p class="small muted" data-testid="seller-summary" aria-live="polite"></p>
    <div class="seller-grid" data-testid="seller-products" role="tabpanel"></div>
  </div>`;
  const grid = $('[data-testid=seller-products]', el);

  async function load() {
    const data = await api(`/seller/products?status=${tab}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    if (!isCurrent()) return;
    $('[data-testid=seller-store-name]', el).textContent = data.seller.name;
    for (const [id] of TABS) $(`[data-testid=seller-count-${id}]`, el).textContent = data.counts[id];
    $('[data-testid=seller-summary]', el).textContent = tab === 'trash'
      ? 'Products in Trash are hidden from the shop and deleted for good after 30 days.'
      : `${data.counts.published} active · ${data.counts.draft} draft · ${data.counts.lowStock} low on stock`;
    grid.innerHTML = data.items.length ? data.items.map(card).join('') : `<p class="muted" data-testid="seller-empty">${tab === 'trash' ? 'Trash is empty.' : 'No products here yet.'}</p>`;
    fillImages(grid);
    $$('[data-act]', grid).forEach(b => (b.onclick = () => act(b.dataset.act, data.items.find(p => p.id === +b.dataset.id))));
  }
  const card = p => {
    const low = p.status === 'published' && p.stock <= (p.lowStockAt ?? 5);
    const badge = p.status === 'trash' ? '<span class="badge bad">In Trash</span>' : p.status === 'draft' ? '<span class="badge">Draft</span>' : low ? '<span class="badge warn">Low stock</span>' : '<span class="badge ok">Active</span>';
    return `<article class="card seller-card" data-testid="seller-product" data-product-id="${p.id}">
      <div class="seller-card-img">${p.images && p.images.length ? `<img alt="${esc(p.name)}" data-upload="${esc(p.images[0])}">` : productImage({ ...p, images: null }, 0)}<span class="seller-card-badge" data-testid="seller-product-status">${badge}</span></div>
      <h3 data-testid="seller-product-name">${esc(p.name)}</h3>
      <p class="small muted"><span class="mono">${esc(p.sku)}</span> · ${p.price ? money(p.price) : 'No price'} · ${p.stock} in stock</p>
      ${p.status === 'trash' ? `<p class="small" data-testid="trash-days-left">Deleted for good in ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'}</p>
        <div class="row"><button class="btn secondary sm" data-act="restore" data-id="${p.id}" data-testid="restore-product">Restore</button><button class="btn danger sm" data-act="delete" data-id="${p.id}" data-testid="delete-forever">Delete forever</button></div>`
      : `<div class="row"><a class="btn secondary sm" href="/seller/products/${p.id}" data-testid="edit-product">Edit</a>${p.status === 'published' ? `<a class="btn link sm" href="/product/${p.id}" data-testid="view-in-shop">View in shop</a>` : ''}<button class="btn danger sm" data-act="delete" data-id="${p.id}" data-testid="delete-product">Delete</button></div>`}
    </article>`;
  };
  async function act(kind, p) {
    if (kind === 'restore') {
      await api(`/seller/products/${p.id}/restore`, { method: 'POST' });
      toast(`"${p.name}" restored`);
      return load();
    }
    if (await deleteDialog(p)) load();
  }
  async function deleteDialog(p) {
    const forever = p.status === 'trash';
    const impact = await api(`/seller/products/${p.id}/impact`, { quiet: true });
    const notes = [
      impact.carts ? `${impact.carts} shopper${impact.carts === 1 ? ' has' : 's have'} it in their cart. It will be removed and they will get an email.` : '',
      impact.savedForLater ? `${impact.savedForLater} shopper${impact.savedForLater === 1 ? ' has' : 's have'} it saved for later.` : '',
      impact.openOrders ? `${impact.openOrders} open order${impact.openOrders === 1 ? ' is' : 's are'} still being processed. ${impact.openOrders === 1 ? 'That order is' : 'Those orders are'} not affected.` : ''
    ].filter(Boolean);
    return new Promise(resolve => {
      let done = false;
      const m = openModal(`<div class="delete-head"><span class="danger-icon" aria-hidden="true">!</span><div><h2 data-modal-title>Delete "${esc(p.name)}"?</h2>
        <p class="muted">${forever ? 'This deletes the product and its reviews for good. It cannot be undone.' : 'It will be hidden from the shop and moved to Trash for 30 days. Past orders that include it are kept.'}</p></div></div>
        ${notes.length ? `<ul class="impact-list" data-testid="delete-impact">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
        <form novalidate data-testid="delete-form">
          <div class="field" data-field="confirm"><label for="del-confirm">Type the SKU <code>${esc(p.sku)}</code> to confirm</label>
            <input id="del-confirm" name="confirm" autocomplete="off" spellcheck="false" class="mono" data-testid="delete-confirm-input"><p class="field-error" data-testid="delete-confirm-error"></p></div>
          ${forever ? '' : '<label class="check"><input type="checkbox" name="permanent" data-testid="delete-permanent"> Delete permanently now (skip Trash, cannot be undone)</label>'}
          <div class="modal-actions"><button type="button" class="btn secondary" data-testid="delete-cancel">Cancel</button>
            <button class="btn danger" data-testid="delete-confirm" disabled>${forever ? 'Delete forever' : 'Move to Trash'}</button></div>
        </form>`, { label: `Delete ${p.name}`, testid: 'delete-dialog', onClose: () => { if (!done) resolve(false); } });
      const form = $('form', m.el), go = $('[data-testid=delete-confirm]', form);
      const permanent = () => forever || (form.permanent && form.permanent.checked);
      const sync = () => { go.disabled = form.confirm.value.trim().toUpperCase() !== p.sku; go.textContent = permanent() ? 'Delete forever' : 'Move to Trash'; };
      form.confirm.oninput = sync;
      if (form.permanent) form.permanent.onchange = sync;
      form.confirm.focus();
      $('[data-testid=delete-cancel]', form).onclick = () => m.close();
      form.onsubmit = async e => {
        e.preventDefault();
        clearErrors(form);
        try {
          const r = await busy(go, () => api(`/seller/products/${p.id}`, { method: 'DELETE', body: { confirm: form.confirm.value.trim(), permanent: permanent() } }));
          done = true;
          m.close();
          resolve(true);
          if (r.status === 'trash') undoToast(p);
          else toast(`"${p.name}" deleted for good`);
        } catch (err) { showErrors(form, err.fields || { confirm: err.message }); }
      };
    });
  }
  function undoToast(p) {
    const t = toast(`"${p.name}" moved to Trash`, 'success', 8000);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn sm secondary toast-undo'; b.textContent = 'Undo'; b.dataset.testid = 'undo-delete';
    b.onclick = async () => {
      b.disabled = true;
      await api(`/seller/products/${p.id}/restore`, { method: 'POST' });
      t.remove();
      toast(`"${p.name}" restored`);
      load();
    };
    t.append(b);
  }

  $$('[data-tab]', el).forEach(b => (b.onclick = () => {
    tab = b.dataset.tab;
    $$('[data-tab]', el).forEach(x => x.setAttribute('aria-selected', String(x === b)));
    history.replaceState(null, '', tab === 'all' ? '/seller' : `/seller?tab=${tab}`);
    load();
  }));
  let timer;
  $('[data-testid=seller-search]', el).oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); load(); }, 250); };
  await load();
}

/* ---------------- add / edit ---------------- */
async function editor(el, id, isCurrent) {
  const [meta, existing] = await Promise.all([getMeta(), id ? api(`/seller/products/${id}`).catch(err => err) : null]);
  if (!isCurrent()) return;
  if (existing instanceof ApiError) {
    el.innerHTML = `<section class="card empty" data-testid="seller-edit-error"><h1>${existing.status === 403 ? 'Not your product' : 'Product not found'}</h1><p>${esc(existing.message)}</p><a class="btn" href="/seller">Back to my products</a></section>`;
    return;
  }
  if (existing && existing.status === 'trash') return navigate('/seller?tab=trash', { replace: true });
  const p = existing || { name: '', description: '', category: '', brand: '', images: [], price: '', compareAtPrice: '', cost: '', sku: '', lowStockAt: 5, stock: 0, options: null, status: 'draft' };
  const images = [...(p.images || [])];
  const imageNames = {};
  const option = p.options ? { name: p.options.name, values: p.options.values.map(v => ({ ...v })) } : { name: '', values: [] };
  setTitle(id ? `Edit ${p.name}` : 'Add product');
  const val = v => (v === null || v === undefined ? '' : esc(v));
  el.innerHTML = `<div class="seller-shell" data-testid="product-editor">
    <nav class="breadcrumbs small" aria-label="Breadcrumb"><ol><li><a href="/seller">Products</a></li><li aria-current="page">${id ? esc(p.name) : 'New product'}</li></ol></nav>
    <div class="page-head"><h1>${id ? 'Edit product' : 'Add product'}</h1>
      <div class="row"><a class="btn link" href="/seller" data-testid="editor-cancel">Cancel</a><button type="button" class="btn secondary" data-save="draft" data-testid="save-draft">Save draft</button><button type="button" class="btn" data-save="published" data-testid="publish-product">${p.status === 'published' ? 'Save and keep active' : 'Publish product'}</button></div></div>
    <div class="alert error" role="alert" data-testid="editor-errors" hidden></div>
    <form class="editor-grid" novalidate data-testid="product-form">
      <div class="editor-main">
        <section class="card"><h2>Basic information</h2>
          <div class="field" data-field="name"><label for="pe-name">Product title <span aria-hidden="true">*</span></label><input id="pe-name" name="name" maxlength="120" value="${val(p.name)}" required data-testid="product-name-input"><p class="field-error"></p></div>
          <div class="field" data-field="description"><label for="pe-desc">Description</label><textarea id="pe-desc" name="description" rows="4" maxlength="2000" data-testid="product-description-input">${val(p.description)}</textarea><p class="hint" data-testid="description-count"></p><p class="field-error"></p></div>
          <div class="grid-2">
            <div class="field" data-field="category"><label for="pe-cat">Category <span aria-hidden="true">*</span></label><select id="pe-cat" name="category" data-testid="product-category-select"><option value="">Choose a category</option>${meta.categories.map(c => `<option ${c === p.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><p class="field-error"></p></div>
            <div class="field" data-field="brand"><label for="pe-brand">Brand</label><input id="pe-brand" name="brand" maxlength="40" value="${val(p.brand)}" data-testid="product-brand-input"><p class="field-error"></p></div>
          </div>
        </section>
        <section class="card" data-field="images"><div class="spread"><h2>Images</h2><span class="small muted" data-testid="image-count"></span></div>
          <ul class="image-strip" data-testid="image-list"></ul>
          <label class="drop-zone" data-testid="image-drop"><span>+ Drop or browse</span><input type="file" accept="image/png,image/jpeg,image/webp" multiple class="sr-only" data-testid="image-input" aria-label="Add images"></label>
          <p class="field-error" data-testid="images-error"></p>
          <p class="hint">PNG, JPG or WebP up to 5 MB each, up to 8 images. The first image is the cover.</p>
        </section>
        <section class="card"><h2>Pricing</h2>
          <div class="grid-3">
            <div class="field" data-field="price"><label for="pe-price">Price <span aria-hidden="true">*</span></label><input id="pe-price" name="price" type="number" step="0.01" min="0" inputmode="decimal" value="${val(p.options ? '' : p.price)}" data-testid="product-price-input"><p class="field-error"></p></div>
            <div class="field" data-field="compareAtPrice"><label for="pe-compare">Compare-at price</label><input id="pe-compare" name="compareAtPrice" type="number" step="0.01" min="0" inputmode="decimal" value="${val(p.compareAtPrice)}" data-testid="compare-at-input"><p class="field-error"></p></div>
            <div class="field" data-field="cost"><label for="pe-cost">Cost per item</label><input id="pe-cost" name="cost" type="number" step="0.01" min="0" inputmode="decimal" value="${val(p.cost)}" data-testid="cost-input"><p class="hint" data-testid="margin"></p><p class="field-error"></p></div>
          </div>
        </section>
        <section class="card"><h2>Inventory and variants</h2>
          <div class="grid-3">
            <div class="field" data-field="sku"><label for="pe-sku">SKU <span aria-hidden="true">*</span></label><input id="pe-sku" name="sku" class="mono" maxlength="24" value="${val(/^DRAFT-/.test(p.sku || '') ? '' : p.sku)}" data-testid="sku-input"><p class="field-error"></p></div>
            <div class="field" data-field="lowStockAt"><label for="pe-low">Low-stock alert at</label><input id="pe-low" name="lowStockAt" type="number" min="0" max="999" value="${val(p.lowStockAt ?? 5)}" data-testid="low-stock-input"><p class="field-error"></p></div>
            <div class="field" data-field="stock" data-no-options><label for="pe-stock">Stock</label><input id="pe-stock" name="stock" type="number" min="0" value="${val(p.stock ?? 0)}" data-testid="stock-input"><p class="field-error"></p></div>
          </div>
          <div class="field" data-field="options">
            <label for="pe-opt-name">Option name (optional)</label>
            <input id="pe-opt-name" name="optionName" maxlength="30" placeholder="For example Size or Switch type" value="${val(option.name)}" data-testid="option-name-input">
            <div class="option-values-edit"><ul class="plain row" data-testid="option-values"></ul>
              <div class="row"><label class="sr-only" for="pe-opt-value">New value</label><input id="pe-opt-value" maxlength="30" placeholder="Add a value" data-testid="option-value-input"><button type="button" class="btn secondary sm" data-testid="add-option-value">+ Add value</button></div></div>
            <div class="table-wrap" data-testid="variant-table-wrap"></div>
            <p class="field-error" data-testid="options-error"></p>
          </div>
        </section>
      </div>
      <aside class="editor-side">
        <section class="card"><h2>Status</h2>
          <label class="status-choice"><input type="radio" name="status" value="draft" ${p.status !== 'published' ? 'checked' : ''} data-testid="status-draft"> Draft — only you can see it</label>
          <label class="status-choice"><input type="radio" name="status" value="published" ${p.status === 'published' ? 'checked' : ''} data-testid="status-published"> Active — visible in the shop</label>
        </section>
        <section class="card"><h2>Ready to publish</h2><p class="small muted" data-testid="readiness-summary"></p><div class="meter"><span data-testid="readiness-bar"></span></div><ul class="plain readiness" data-testid="readiness-list"></ul></section>
        <section class="card"><h2>Shop preview</h2><div class="preview-card" data-testid="shop-preview"></div></section>
      </aside>
    </form>
  </div>`;
  const form = $('[data-testid=product-form]', el);
  const num = v => (v === '' || v === null || v === undefined ? null : Number(v));

  function drawImages() {
    const ul = $('[data-testid=image-list]', form);
    ul.innerHTML = images.map((imgId, i) => `<li class="image-tile" data-testid="image-tile">${i === 0 ? '<span class="cover-badge">Cover</span>' : ''}<img alt="${esc(imageNames[imgId] || `Image ${i + 1}`)}" data-upload="${esc(imgId)}">
      <button type="button" class="tile-remove" data-remove="${i}" aria-label="Remove image ${i + 1}" data-testid="remove-image">✕</button>
      ${i > 0 ? `<button type="button" class="tile-cover" data-cover="${i}" data-testid="make-cover">Make cover</button>` : ''}</li>`).join('');
    $('[data-testid=image-count]', form).textContent = `${images.length} of 8`;
    $$('[data-remove]', ul).forEach(b => (b.onclick = () => { images.splice(+b.dataset.remove, 1); drawImages(); refresh(); }));
    $$('[data-cover]', ul).forEach(b => (b.onclick = () => { const [x] = images.splice(+b.dataset.cover, 1); images.unshift(x); drawImages(); refresh(); }));
    fillImages(ul);
  }
  $('[data-testid=image-input]', form).onchange = async e => {
    const errs = [];
    for (const file of [...e.target.files]) {
      if (images.length >= 8) { errs.push('Up to 8 images'); break; }
      if (!TYPES.includes(file.type) || file.size > MAX_FILE) { errs.push(`${file.name} was not added: use PNG, JPG or WebP up to 5 MB.`); continue; }
      try { const up = await api(`/uploads?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }); images.push(up.id); imageNames[up.id] = file.name; }
      catch (err) { errs.push(err.message); }
    }
    e.target.value = '';
    $('[data-testid=images-error]', form).textContent = errs.join(' ');
    drawImages(); refresh();
  };

  function drawOptions() {
    $('[data-testid=option-values]', form).innerHTML = option.values.map((v, i) => `<li class="chip" data-testid="option-value-chip">${esc(v.value)} <button type="button" class="link" data-del-value="${i}" aria-label="Remove ${esc(v.value)}">✕</button></li>`).join('');
    $$('[data-del-value]', form).forEach(b => (b.onclick = () => { option.values.splice(+b.dataset.delValue, 1); drawOptions(); refresh(); }));
    const sku = form.sku.value.trim().toUpperCase();
    $('[data-testid=variant-table-wrap]', form).innerHTML = option.values.length ? `<table class="table variant-table" data-testid="variant-table"><thead><tr><th scope="col">Variant</th><th scope="col">Price</th><th scope="col">Stock</th><th scope="col">SKU</th></tr></thead><tbody>${option.values.map((v, i) => `<tr data-testid="variant-row">
        <th scope="row">${esc(v.value)}</th>
        <td><label class="sr-only" for="vp-${i}">Price for ${esc(v.value)}</label><input id="vp-${i}" type="number" step="0.01" min="0" value="${val(v.price)}" data-variant-price="${i}" data-testid="variant-price"></td>
        <td><label class="sr-only" for="vs-${i}">Stock for ${esc(v.value)}</label><input id="vs-${i}" type="number" min="0" value="${val(v.stock)}" data-variant-stock="${i}" data-testid="variant-stock"></td>
        <td class="mono small">${esc(v.sku && !(v.sku.startsWith('-')) ? v.sku : sku ? `${sku}-${v.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)}` : '—')}</td></tr>`).join('')}</tbody></table>` : '';
    $$('[data-variant-price]', form).forEach(i => (i.oninput = () => { option.values[+i.dataset.variantPrice].price = num(i.value); refresh(); }));
    $$('[data-variant-stock]', form).forEach(i => (i.oninput = () => { option.values[+i.dataset.variantStock].stock = num(i.value); refresh(); }));
    $('[data-no-options]', form).hidden = option.values.length > 0;
  }
  const addValue = () => {
    const input = $('[data-testid=option-value-input]', form), v = input.value.trim();
    if (!v) return;
    if (option.values.some(x => x.value.toLowerCase() === v.toLowerCase())) { $('[data-testid=options-error]', form).textContent = 'Values must be different'; return; }
    option.values.push({ value: v, price: num(form.price.value), stock: 0, sku: '' });
    input.value = '';
    $('[data-testid=options-error]', form).textContent = '';
    drawOptions(); refresh();
  };
  $('[data-testid=add-option-value]', form).onclick = addValue;
  $('[data-testid=option-value-input]', form).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addValue(); } };

  function body(status) {
    const b = {
      name: form.name.value.trim(), description: form.description.value.trim(), category: form.category.value || undefined, brand: form.brand.value.trim(),
      images, price: num(form.price.value) ?? undefined, compareAtPrice: num(form.compareAtPrice.value) ?? undefined, cost: num(form.cost.value) ?? undefined,
      sku: form.sku.value.trim().toUpperCase(), lowStockAt: num(form.lowStockAt.value) ?? 5, stock: num(form.stock.value) ?? 0, status
    };
    b.options = option.values.length ? { name: form.optionName.value.trim(), values: option.values.map(v => ({ value: v.value, price: v.price, stock: v.stock })) } : null;
    if (b.options) b.price = undefined;
    return b;
  }
  function refresh() {
    const b = body('published');
    const price = b.options ? Math.min(...b.options.values.map(v => v.price || Infinity)) : b.price;
    const stock = b.options ? b.options.values.reduce((s, v) => s + (v.stock || 0), 0) : b.stock;
    const checks = [
      ['Title and description', b.name.length >= 3 && b.description.length >= 10],
      ['Category', !!b.category], ['At least one image', images.length > 0], ['Price', price > 0 && price !== Infinity],
      ['Variants with stock', stock > 0], ['SKU', /^[A-Z0-9][A-Z0-9-]{2,23}$/.test(b.sku)],
      ['Valid compare-at price', !b.compareAtPrice || b.compareAtPrice > price]
    ];
    const done = checks.filter(c => c[1]).length;
    $('[data-testid=readiness-summary]', form).textContent = `${done} of ${checks.length} done`;
    $('[data-testid=readiness-bar]', form).style.width = `${Math.round((done / checks.length) * 100)}%`;
    $('[data-testid=readiness-list]', form).innerHTML = checks.map(([label, ok]) => `<li class="${ok ? 'ok' : 'todo'}" data-testid="readiness-item" data-done="${ok}"><span aria-hidden="true">${ok ? '✓' : '○'}</span> ${label}<span class="sr-only">${ok ? ' (done)' : ' (to do)'}</span></li>`).join('');
    $('[data-testid=description-count]', form).textContent = `${b.description.length} / 2,000`;
    const cost = num(form.cost.value);
    $('[data-testid=margin]', form).textContent = cost !== null && price > 0 && price !== Infinity ? `Margin ${Math.round((1 - cost / price) * 100)}% · profit ${money(price - cost)}` : '';
    $('[data-testid=shop-preview]', form).innerHTML = `<div class="preview-img">${images[0] ? `<img alt="" data-upload="${esc(images[0])}">` : ''}</div>
      <p class="small muted" style="text-transform:uppercase;letter-spacing:.06em;margin:8px 0 0">${esc(b.category || 'Category')}</p><strong data-testid="preview-name">${esc(b.name || 'Product title')}</strong>
      <p><strong data-testid="preview-price">${price > 0 && price !== Infinity ? money(price) : '$—'}</strong>${b.compareAtPrice && price > 0 ? ` <s class="muted">${money(b.compareAtPrice)}</s>` : ''}</p>`;
    fillImages($('[data-testid=shop-preview]', form));
  }
  form.addEventListener('input', e => { if (e.target.name === 'sku') drawOptions(); refresh(); });
  form.addEventListener('change', refresh);

  async function save(status, btn) {
    clearErrors(form);
    const banner = $('[data-testid=editor-errors]', el);
    banner.hidden = true;
    $('[data-testid=images-error]', form).textContent = '';
    $('[data-testid=options-error]', form).textContent = '';
    try {
      const saved = await busy(btn, () => api(id ? `/seller/products/${id}` : '/seller/products', { method: id ? 'PATCH' : 'POST', body: body(status) }), 'Saving…');
      toast(saved.status === 'published' ? `"${saved.name}" is live in the shop` : `"${saved.name}" saved as a draft`);
      navigate(`/seller${saved.status === 'draft' ? '?tab=draft' : ''}`);
    } catch (err) {
      if (!err.fields) { banner.textContent = err.message; banner.hidden = false; return; }
      const keys = Object.keys(err.fields);
      banner.innerHTML = `<strong>${keys.length} field${keys.length === 1 ? ' needs' : 's need'} attention${status === 'published' ? ' before publishing' : ''}:</strong> ${keys.map(k => `<a href="#" data-goto="${k}">${esc(LABELS[k] || k)}</a>`).join(' ')}`;
      banner.hidden = false;
      showErrors(form, err.fields);
      if (err.fields.images) $('[data-testid=images-error]', form).textContent = err.fields.images;
      if (err.fields.options) $('[data-testid=options-error]', form).textContent = err.fields.options;
      $$('[data-goto]', banner).forEach(a => (a.onclick = e => { e.preventDefault(); const t = form.querySelector(`[data-field="${a.dataset.goto}"]`); t && t.scrollIntoView({ block: 'center' }); (t && t.querySelector('input,select,textarea') || t)?.focus?.(); }));
      banner.scrollIntoView({ block: 'nearest' });
    }
  }
  $$('[data-save]', el).forEach(b => (b.onclick = () => save(b.dataset.save, b)));
  form.onsubmit = e => { e.preventDefault(); save(form.status.value, $('[data-testid=publish-product]', el)); };
  drawImages(); drawOptions(); refresh();
}
