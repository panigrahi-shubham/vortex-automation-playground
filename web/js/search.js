// The product search in the site header. One form serves every page: the shop view takes it over for
// search-as-you-type, and everywhere else it opens the shop with the search term.
import { $, $$, api, esc, navigate } from './core.js';
import { t } from './locale.js';

const form = $('#search-form'), input = form.q, list = $('#search-suggestions');
const B2B_PAGES = /^\/(?:business|marketplace)(?:\/|$)/; // these have their own product search
let liveSearch = null, searchTimer, suggestTimer, firstSync = true;
let options = [], active = -1, seq = 0;

/** The shop view calls this once it has rendered; the router clears it on every navigation. */
export function onLiveSearch(run) { liveSearch = run; }
export const searchTerm = () => input.value.trim();
export function setSearchTerm(value) { input.value = value; }
export function focusSearch() { input.focus(); }

function submit() {
  clearTimeout(searchTimer);
  const term = searchTerm();
  if (liveSearch) liveSearch();
  else navigate(term ? `/shop?q=${encodeURIComponent(term)}` : '/shop');
}

/** Called by the router before each view loads. */
export function syncSearch(path, query) {
  clearTimeout(searchTimer);
  clearTimeout(suggestTimer);
  liveSearch = null;
  closeSuggestions();
  const hidden = B2B_PAGES.test(path);
  form.hidden = hidden;
  // Without a label the hidden field cannot be mistaken for the search on the business pages
  hidden ? input.removeAttribute('aria-label') : input.setAttribute('aria-label', t('Search products'));
  input.placeholder = t('Search products…');
  list.setAttribute('aria-label', t('Suggestions'));
  $('[data-testid=search-btn]', form).textContent = t('Search');
  // Keep what someone typed while the page was still starting up
  const typedEarly = firstSync && document.activeElement === input && searchTerm();
  if (!typedEarly) input.value = path === '/shop' ? query.get('q') || '' : '';
  firstSync = false;
}

form.addEventListener('submit', e => { e.preventDefault(); clearTimeout(suggestTimer); closeSuggestions(); submit(); });

/* ---------- SRS CAT-03: search suggestions after two characters ---------- */
function closeSuggestions() {
  seq++; // drop any answer still on its way
  list.hidden = true; list.innerHTML = '';
  input.removeAttribute('aria-activedescendant');
  active = -1; options = [];
}
function highlight(i) {
  options.forEach((o, k) => o.setAttribute('aria-selected', String(k === i)));
  active = i;
  if (options[i]) input.setAttribute('aria-activedescendant', options[i].id); else input.removeAttribute('aria-activedescendant');
}
function choose(option) {
  if (!option) return;
  const { productId, q } = option.dataset;
  clearTimeout(searchTimer);
  closeSuggestions();
  if (productId) navigate(`/product/${productId}`);
  else if (q) { input.value = q; submit(); }
}
async function fetchSuggestions() {
  const term = searchTerm();
  if (term.length < 2) return closeSuggestions();
  const mine = ++seq;
  let d;
  try { d = await api(`/search/suggest?q=${encodeURIComponent(term)}`, { quiet: true }); } catch { return closeSuggestions(); }
  if (mine !== seq || document.activeElement !== input) return;
  const rows = d.suggestions.map((p, i) => `<li role="option" id="sugg-${i}" aria-selected="false" data-testid="search-suggestion" data-product-id="${p.id}"><span>${esc(p.name)}</span><span class="small muted">${esc(p.category)}</span></li>`);
  if (!d.suggestions.length && d.didYouMean) rows.push(`<li role="option" id="sugg-dym" aria-selected="false" data-testid="suggestion-did-you-mean" data-q="${esc(d.didYouMean)}">${t('Did you mean')} <strong>${esc(d.didYouMean)}</strong>?</li>`);
  if (!rows.length) rows.push(`<li class="small muted" data-testid="no-suggestions">${t('No suggestions')}</li>`);
  list.innerHTML = rows.join('');
  options = $$('[role=option]', list);
  list.hidden = false; active = -1;
}

input.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(fetchSuggestions, 150);
  clearTimeout(searchTimer);
  if (liveSearch) searchTimer = setTimeout(() => { if (liveSearch) liveSearch(); }, 400);
});
input.addEventListener('keydown', e => {
  if (list.hidden || !options.length) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); highlight((active + 1) % options.length); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); highlight((active - 1 + options.length) % options.length); }
  else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(options[active]); }
  else if (e.key === 'Escape') closeSuggestions();
});
list.addEventListener('mousedown', e => { const o = e.target.closest('[role=option]'); if (o) { e.preventDefault(); choose(o); } });
input.addEventListener('blur', () => setTimeout(closeSuggestions, 100));
