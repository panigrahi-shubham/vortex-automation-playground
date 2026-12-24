import { $, $$, esc, setTitle, store } from '../core.js';
import { QUESTIONS, SITES, SITES_SOURCE, SOURCES } from '../interview-questions.js';

const KEY = 'vortex.interview';
const TOPICS = [...new Set(QUESTIONS.map(item => item.topic))];

function readDone() {
  try { return new Set(JSON.parse(store.get(KEY)) || []); } catch { return new Set(); }
}
const link = ({ href, label }) => `<a href="${esc(href)}">${esc(label)}</a>`;
const outside = (name, url) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`;

function question(item, done) {
  return `<li data-question="${item.id}" data-testid="question">
    <details><summary><span>${esc(item.q)}</span>${item.guides ? `<span class="small muted">In ${item.guides} of 4 guides</span>` : ''}</summary>
      <p>${esc(item.a)}</p>
      <pre tabindex="0" aria-label="Example code"><code>${esc(item.code)}</code></pre>
      ${item.practice ? `<p>Practise it: ${link(item.practice)}</p>` : ''}
    </details>
    <label class="check small"><input type="checkbox" ${done.has(item.id) ? 'checked' : ''}> <span>I can answer this<span class="sr-only">: ${esc(item.q)}</span></span></label></li>`;
}

export function render(el) {
  setTitle('Interview prep');
  const done = readDone();
  el.innerHTML = `<div class="interview" data-testid="interview">
    <div class="qa-page-head"><h1>Playwright interview prep</h1>
      <p>Questions for automation engineers with one to two years of experience. Answer aloud first, open the question to check yourself, then practise it on this site.</p></div>
    <div class="row qa-filters" role="group" aria-label="Filter questions">
      <label for="interview-search">Find a question</label><input id="interview-search" type="search" data-testid="interview-search">
      <label for="interview-topic">Topic</label><select id="interview-topic" data-testid="interview-topic"><option value="">All topics</option>${TOPICS.map(topic => `<option>${esc(topic)}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="interview-open" data-testid="interview-remaining"> Only what I still need to learn</label>
    </div>
    <p role="status" data-testid="interview-status"></p>
    ${TOPICS.map(topic => `<section data-topic="${esc(topic)}"><h2>${esc(topic)}</h2><ul class="interview-list">${QUESTIONS.filter(item => item.topic === topic).map(item => question(item, done)).join('')}</ul></section>`).join('')}
    <section><h2>Other sites to practise on</h2>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Practice sites"><table data-testid="practice-sites"><thead><tr><th scope="col">Site</th><th scope="col">Good for</th><th scope="col">Same skill on Vortex</th></tr></thead>
        <tbody>${SITES.map(([name, url, good, here]) => `<tr><td>${outside(name, url)}</td><td>${esc(good)}</td><td>${link(here)}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">Sites chosen from ${outside("David Mello's list", SITES_SOURCE)}, which has more. They belong to other people, so follow their rules and use made-up data.</p></section>
    <section><h2>Where the questions come from</h2>
      <p>The topics come from these four guides, read in December 2026. The answers are written for this site. Payment, 3D and coding questions have no count because they were added from other research.</p>
      <ul>${SOURCES.map(([name, url]) => `<li>${outside(name, url)}</li>`).join('')}</ul></section></div>`;

  const search = $('#interview-search', el), topic = $('#interview-topic', el), remaining = $('#interview-open', el), status = $('[data-testid=interview-status]', el);
  const items = $$('[data-question]', el).map(node => ({ node, item: QUESTIONS.find(q => q.id === node.dataset.question) }));
  const update = () => {
    const term = search.value.trim().toLowerCase();
    let shown = 0;
    for (const { node, item } of items) {
      node.hidden = !(`${item.q} ${item.a} ${item.code}`.toLowerCase().includes(term) && (!topic.value || item.topic === topic.value) && (!remaining.checked || !done.has(item.id)));
      if (!node.hidden) shown++;
    }
    for (const section of $$('[data-topic]', el)) section.hidden = !$('[data-question]:not([hidden])', section);
    status.textContent = shown ? `${shown} question${shown === 1 ? '' : 's'} shown. You can answer ${done.size} of ${QUESTIONS.length}.` : 'No questions match. Try another word or topic.';
  };
  for (const { node, item } of items) {
    $('.check input', node).onchange = event => {
      if (event.target.checked) done.add(item.id); else done.delete(item.id);
      store.set(KEY, JSON.stringify([...done]));
      update();
    };
  }
  search.oninput = topic.onchange = remaining.onchange = update;
  update();
}
