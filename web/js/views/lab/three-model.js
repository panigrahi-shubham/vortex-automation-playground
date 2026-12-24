import { testId } from './support.js';

const COLOURS = ['forest', 'sand', 'slate'];

export default {
  id: 'three-model',
  title: '3D model in a modal',
  tag: 'mouse.click() · evaluate()',
  level: 3,
  task: 'Open the Three.js robot, click its parts on the canvas, turn it to reach the backpack, then close it and check focus.',
  body: challenge => `<button type="button" class="btn secondary sm"${testId(challenge, 'robot-open')}>Open 3D robot</button>
    <p class="small" role="status"${testId(challenge, 'robot-result')}>The model is closed</p>
    <dialog class="card robot-dialog" aria-labelledby="robot-heading"${testId(challenge, 'robot-dialog')}>
      <div class="spread"><h3 id="robot-heading">Robot Building Kit</h3><button type="button" class="btn link sm" data-act="close"${testId(challenge, 'robot-close')}>Close</button></div>
      <div class="robot-stage"${testId(challenge, 'robot-stage')}><p data-loading>Loading the 3D model…</p></div>
      <p role="status" data-status${testId(challenge, 'robot-status')}>Loading</p>
      <fieldset class="robot-controls" disabled><legend class="sr-only">Model controls</legend>
        <span><label for="robot-turn">Turn</label><input id="robot-turn" type="range" min="0" max="359" value="0" data-act="turn"${testId(challenge, 'robot-turn')}></span>
        <span><label for="robot-colour">Colour</label><select id="robot-colour" data-act="colour"${testId(challenge, 'robot-colour')}>${COLOURS.map(c => `<option value="${c}">${c[0].toUpperCase()}${c.slice(1)}</option>`).join('')}</select></span>
        <span><label for="robot-part">Part</label><select id="robot-part" data-act="part"${testId(challenge, 'robot-part')}><option value="">None</option></select></span>
        <div class="row"><button type="button" class="btn secondary sm" data-act="out" aria-label="Zoom out">−</button>
          <output${testId(challenge, 'robot-zoom')}>100%</output>
          <button type="button" class="btn secondary sm" data-act="in" aria-label="Zoom in">+</button>
          <button type="button" class="btn secondary sm" data-act="reset">Reset</button></div>
      </fieldset>
    </dialog>
    ${challenge ? '' : `<details class="qa-selector"><summary>How to click a part</summary><p class="small">A canvas has no elements inside it, so ask the page where the part is, then click there. The <code>vortex3d</code> helper exists only while the model is open.</p>
      <code>const head = await page.evaluate(() =&gt; window.vortex3d.locate('Head'));<br>await page.mouse.click(head.x, head.y);</code></details>`}`,
  mount(el, { challenge, signal }) {
    const find = act => el.querySelector(`[data-act=${act}]`);
    const dialog = el.querySelector('dialog');
    const stage = el.querySelector('.robot-stage');
    const loading = el.querySelector('[data-loading]');
    const status = el.querySelector('[data-status]');
    const controls = el.querySelector('fieldset');
    const trigger = el.querySelector('button');
    const result = el.querySelector('p[role=status]');
    let robot = null;
    let opening = 0;

    const changed = state => {
      stage.dataset.rotation = state.rotation;
      stage.dataset.zoom = state.zoom;
      stage.dataset.colour = state.color;
      stage.dataset.selected = state.selected ?? '';
      find('turn').value = state.rotation;
      find('colour').value = state.color;
      find('part').value = state.selected ?? '';
      el.querySelector('output').textContent = `${state.zoom}%`;
      status.textContent = state.selected ? `${state.selected} selected` : 'No part selected';
    };
    const stop = () => {
      opening++;
      robot?.destroy();
      robot = null;
      delete window.vortex3d;
      stage.dataset.ready = 'false';
      controls.disabled = true;
      loading.hidden = false;
      loading.textContent = 'Loading the 3D model…';
      status.textContent = 'Loading';
    };
    trigger.onclick = async () => {
      stop();
      const id = opening;
      dialog.showModal();
      result.textContent = 'The model is open';
      try {
        const { mountRobot, partNames } = await import('../../robot-viewer.js');
        if (id !== opening || signal.aborted) return;
        find('part').innerHTML = `<option value="">None</option>${partNames.map(name => `<option>${name}</option>`).join('')}`;
        robot = mountRobot(stage, changed);
        robot.canvas.setAttribute('role', 'img');
        robot.canvas.setAttribute('aria-label', '3D robot. Use the controls below to turn it and select parts.');
        if (!challenge) {
          robot.canvas.dataset.testid = 'robot-canvas';
          window.vortex3d = { state: robot.state, locate: robot.locate };
        }
        loading.hidden = true;
        controls.disabled = false;
        stage.dataset.ready = 'true';
      } catch {
        if (id !== opening) return;
        loading.textContent = '3D is not available in this browser.';
        status.textContent = 'The model could not be loaded';
      }
    };
    find('turn').oninput = event => robot?.set({ rotation: Number(event.target.value) });
    find('colour').onchange = event => robot?.set({ color: event.target.value });
    find('part').onchange = event => robot?.set({ selected: event.target.value || null });
    find('in').onclick = () => robot?.set({ zoom: robot.state().zoom + 10 });
    find('out').onclick = () => robot?.set({ zoom: robot.state().zoom - 10 });
    find('reset').onclick = () => robot?.reset();
    find('close').onclick = () => dialog.close();
    dialog.onclose = () => {
      const last = robot?.state().selected;
      stop();
      if (signal.aborted) return;
      result.textContent = last ? `Closed with ${last} selected` : 'Closed with nothing selected';
      trigger.focus();
    };
    signal.addEventListener('abort', stop, { once: true });
  },
};
