import { $, $$, api, esc, state, requireAuth, setTitle, setAuth, field, showErrors, clearErrors, formAlert, busy, toast, fmtDate, isDatabaseMode, money, getMeta, confirmDialog } from '../core.js';
import { avatarHtml } from '../app.js';
import { strengthMeter } from './auth.js';

export function applyAccountSettings(settings) {
  const theme = settings.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.reducedMotion = String(settings.reducedMotion);
  try { localStorage.setItem('shoplab.theme', theme); } catch {}
}

export async function settings(el, { isCurrent }) {
  if (!requireAuth()) return;
  if (!isDatabaseMode()) { el.textContent = 'Account settings require database mode.'; return; }
  const saved = await api('/me/settings');
  if (!isCurrent()) return;
  setTitle('Settings');
  el.innerHTML = `<h2>Settings</h2><form data-testid="settings-form" class="card" style="max-width:560px">
    <div data-form-alert role="status" hidden></div>
    <h3>Notification preferences</h3>
    <p class="small muted">Preferences are saved for future notifications. Email delivery is not enabled yet.</p>
    <label class="check"><input name="orderEmails" type="checkbox" ${saved.orderEmails ? 'checked' : ''}> Order emails</label>
    <label class="check"><input name="marketingEmails" type="checkbox" ${saved.marketingEmails ? 'checked' : ''}> Offers and coupons by email</label>
    <h3 style="margin-top:24px">Appearance</h3>
    ${field({ name: 'theme', label: 'Theme', value: saved.theme, options: [['system', 'Use device setting'], ['light', 'Light'], ['dark', 'Dark']], testid: 'settings-theme' })}
    <label class="check"><input name="reducedMotion" type="checkbox" ${saved.reducedMotion ? 'checked' : ''}> Reduce motion</label>
    <button class="btn" data-testid="save-settings" style="margin-top:16px">Save settings</button></form>`;
  const form = $('form', el);
  form.onsubmit = async event => {
    event.preventDefault();
    await busy($('[data-testid=save-settings]', el), async () => {
      try {
        const data = await api('/me/settings', { method: 'PUT', body: { orderEmails: form.orderEmails.checked, marketingEmails: form.marketingEmails.checked, theme: form.theme.value, reducedMotion: form.reducedMotion.checked } });
        applyAccountSettings(data); formAlert(form, 'Settings saved.', 'success');
      } catch (error) { formAlert(form, error.message); }
    }, 'Saving…');
  };
}

export async function render(el, { params, isCurrent }) {
  if (!requireAuth()) return;
  const tab = params[0] || 'profile';
  const me = await api('/me');
  if (!isCurrent()) return;
  setAuth(state.token, me);
  setTitle('My account');
  el.innerHTML = `<div class="page-head"><div class="row">${avatarHtml(me, 'lg')}<div><h1 style="margin:0" data-testid="account-name">${esc(me.name)}</h1>
      <p class="muted small" style="margin:0">@${esc(me.username)} · member since ${fmtDate(me.createdAt).split(',')[0]}</p></div></div></div>
    <nav role="tablist" aria-label="Account sections">
      ${[...(isDatabaseMode() ? [] : [['dashboard', 'Dashboard']]), ['profile', 'Profile'], ['security', 'Password & security'], ['avatar', 'Profile photo'], ...(isDatabaseMode() ? [['settings', 'Settings']] : [['addresses', 'Addresses'], ['cards', 'Saved cards']])].map(([id, l]) => `<a role="tab" href="/account/${id}" aria-selected="${tab === id}" data-testid="account-tab-${id}">${l}</a>`).join('')}
    </nav>
    <section class="card" style="max-width:560px" id="panel" role="tabpanel"></section>`;
  const panel = $('#panel', el);
  if (tab === 'settings' && isDatabaseMode()) return settings(panel, { isCurrent });
  if (['dashboard', 'addresses', 'cards'].includes(tab)) {
    if (isDatabaseMode()) { panel.textContent = 'This section needs the in-memory practice API.'; return; }
    panel.style.maxWidth = '760px';
    return ({ dashboard, addresses, cards })[tab](panel, { isCurrent });
  }
  ({ profile, security, avatar })[tab](panel, me, el);
}

function profile(panel, me) {
  panel.innerHTML = `<h2>Profile</h2><form id="profile-form" novalidate data-testid="profile-form">
    <div data-form-alert hidden role="alert"></div>
    ${field({ name: 'name', label: 'Full name', value: me.name, testid: 'profile-name' })}
    ${field({ name: 'username', label: 'Username', value: me.username, testid: 'profile-username', attrs: 'readonly', hint: 'Usernames cannot be changed' })}
    ${field({ name: 'email', label: 'Email', type: 'email', value: me.email, testid: 'profile-email' })}
    ${field({ name: 'phone', label: 'Phone (optional)', type: 'tel', value: me.phone, testid: 'profile-phone', attrs: 'inputmode="numeric" maxlength="10"', hint: '10 digits' })}
    ${isDatabaseMode() ? field({ name: 'currentPassword', label: 'Current password (required to change email)', type: 'password', testid: 'profile-current-password', attrs: 'autocomplete="current-password"' }) : ''}
    <button class="btn" data-testid="save-profile">Save changes</button></form>`;
  const form = $('#profile-form', panel);
  form.onsubmit = async e => {
    e.preventDefault(); clearErrors(form);
    await busy($('[data-testid=save-profile]', form), async () => {
      try {
        const u = await api('/me', { method: 'PUT', body: { name: form.name.value, email: form.email.value.trim(), phone: form.phone.value.trim(), ...(isDatabaseMode() ? { currentPassword: form.currentPassword.value } : {}) } });
        setAuth(state.token, u);
        $('[data-testid=account-name]').textContent = u.name;
        toast('Profile updated');
      } catch (err) { if (err.fields) showErrors(form, err.fields); else formAlert(form, err.message); }
    }, 'Saving…');
  };
}

function security(panel) {
  panel.innerHTML = `<h2>Change password</h2><form id="pw-form" novalidate data-testid="password-form">
    <div data-form-alert hidden role="alert" data-testid="password-alert"></div>
    ${field({ name: 'currentPassword', label: 'Current password', type: 'password', testid: 'current-password', attrs: 'autocomplete="current-password"' })}
    ${field({ name: 'newPassword', label: 'New password', type: 'password', testid: 'new-password', attrs: 'autocomplete="new-password"', hint: 'At least 8 characters with upper and lower case letters and a number' })}
    <div id="meter" style="margin:-6px 0 12px"></div>
    ${field({ name: 'confirm', label: 'Confirm new password', type: 'password', testid: 'confirm-password', attrs: 'autocomplete="new-password"' })}
    <button class="btn" data-testid="change-password">Update password</button>
    <p class="small muted" style="margin:12px 0 0">Changing your password signs you out on every other device.</p></form>`;
  const form = $('#pw-form', panel);
  strengthMeter(form.newPassword, $('#meter', panel));
  form.onsubmit = async e => {
    e.preventDefault(); clearErrors(form);
    if (form.newPassword.value !== form.confirm.value) return showErrors(form, { confirm: 'Passwords do not match' });
    await busy($('[data-testid=change-password]', form), async () => {
      try {
        await api('/me/password', { method: 'PUT', body: { currentPassword: form.currentPassword.value, newPassword: form.newPassword.value } });
        form.reset(); $('#meter', panel).innerHTML = '';
        formAlert(form, 'Password updated successfully.', 'success');
        toast('Password changed');
      } catch (err) { if (err.fields) showErrors(form, err.fields); else formAlert(form, err.message); }
    }, 'Updating…');
  };
  if (isDatabaseMode()) { const host = document.createElement('section'); host.className = 'card'; host.style.marginTop = '24px'; panel.append(host); mfaSettings(host).catch(error => toast(error.message, 'error')); }
}

async function mfaSettings(host) {
  const status = await api('/me/mfa');
  let action = status.enabled ? 'disable' : 'enroll';
  host.innerHTML = `<h2>Two-step verification</h2><p data-testid="mfa-status">${status.enabled ? 'Enabled' : 'Not enabled'}</p>
    <form data-testid="mfa-settings-form"><div data-form-alert role="alert" hidden></div>
    ${field({ name: 'password', label: 'Current password for MFA', type: 'password', testid: 'mfa-password', attrs: 'autocomplete="current-password"' })}
    <div data-testid="mfa-enrollment"></div>
    <div id="mfa-code" ${status.enabled ? '' : 'hidden'}>${field({ name: 'code', label: 'Authenticator or backup code', testid: 'mfa-code', attrs: 'autocomplete="one-time-code" maxlength="24"' })}</div>
    <button class="btn" data-testid="mfa-action">${status.enabled ? 'Disable MFA' : 'Set up authenticator'}</button></form>`;
  const form = $('form', host), button = $('[data-testid=mfa-action]', host);
  form.onsubmit = async event => {
    event.preventDefault();
    await busy(button, async () => {
      try {
        const result = await api(`/me/mfa/${action}`, { method: 'POST', body: { password: form.password.value, code: form.code.value.trim() } });
        if (action === 'enroll') {
          $('[data-testid=mfa-enrollment]', host).innerHTML = `<p>Add this setup key to your authenticator app, then enter its six-digit code. Setup expires in ten minutes.</p><code data-testid="mfa-secret">${esc(result.secret)}</code>`;
          $('#mfa-code', host).hidden = false; action = 'enable';
          // busy() restores the button label after this callback.
          setTimeout(() => { button.textContent = 'Confirm MFA'; }, 0);
        } else if (action === 'enable') {
          host.innerHTML = `<h2>MFA enabled</h2><p>Save these one-use backup codes somewhere safe. They are shown once.</p><pre data-testid="mfa-backup-codes">${result.backupCodes.map(esc).join('\n')}</pre><a href="/account/security">Back to security settings</a>`;
        } else await mfaSettings(host);
      } catch (error) { formAlert(form, error.message); }
    }, 'Verifying…');
  };
}

function avatar(panel, me, el) {
  panel.innerHTML = `<h2>Profile photo</h2>
    <div class="row" style="margin-bottom:16px"><div id="preview">${avatarHtml(me, 'lg')}</div>
      <div class="small muted">PNG, JPEG, GIF or WEBP · max 1 MB.<br>Anything else is rejected by the server (415 / 413).</div></div>
    <div data-form-alert hidden role="alert" data-testid="avatar-error"></div>
    <label class="dropzone" id="drop" for="avatar-input" data-testid="avatar-dropzone" style="display:block;cursor:pointer">
      <strong>Drop an image here</strong> or click to choose a file
      <input type="file" id="avatar-input" accept="image/*" data-testid="avatar-input" class="sr-only">
    </label>
    <div class="row" style="margin-top:14px"><button class="btn secondary" id="remove" data-testid="avatar-remove" ${me.avatar ? '' : 'disabled'}>Remove photo</button></div>`;
  const alertHost = panel; // formAlert looks for [data-form-alert] inside this element
  const drop = $('#drop', panel), input = $('#avatar-input', panel);
  const upload = async file => {
    clearErrors(alertHost);
    if (!file) return;
    try {
      await api('/me/avatar', { method: 'POST', body: file });
      const u = await api('/me');
      setAuth(state.token, u);
      $('#preview', panel).innerHTML = avatarHtml(u, 'lg');
      const head = $('.page-head .avatar', el); if (head) head.outerHTML = avatarHtml(u, 'lg');
      $('#remove', panel).disabled = false;
      toast('Profile photo updated');
    } catch (err) { formAlert(alertHost, err.message); }
    input.value = '';
  };
  input.onchange = () => upload(input.files[0]);
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => upload(e.dataTransfer.files[0]));
  $('#remove', panel).onclick = async () => {
    await api('/me/avatar', { method: 'DELETE' });
    const u = await api('/me'); setAuth(state.token, u);
    $('#preview', panel).innerHTML = avatarHtml(u, 'lg');
    const head = $('.page-head .avatar', el); if (head) head.outerHTML = avatarHtml(u, 'lg');
    $('#remove', panel).disabled = true;
    toast('Profile photo removed', 'info');
  };
}





/* ================= SRS ACC-02: dashboard, addresses, saved cards (memory mode) ================= */
async function dashboard(panel, { isCurrent }) {
  const d = await api('/me/dashboard');
  if (!isCurrent()) return;
  const stat = (id, label, value) => `<div class="stat-tile" data-testid="stat-${id}"><span class="small muted">${label}</span><strong>${value}</strong></div>`;
  panel.innerHTML = `<h2>Dashboard</h2>
    ${d.user.guest ? '<p class="alert info small" data-testid="dashboard-guest">You are a guest. Create an account from your order confirmation page to keep your history.</p>' : ''}
    <div class="stat-row" data-testid="dashboard-stats">
      ${stat('orders', 'Orders', d.orders.count)}${stat('spent', 'Total spent', money(d.orders.spent))}
      ${stat('addresses', 'Saved addresses', d.addresses)}${stat('cards', 'Saved cards', d.cards)}${stat('wishlist', 'Wishlist', d.wishlist)}
    </div>
    ${Object.keys(d.orders.byStatus).length ? `<p class="small" data-testid="dashboard-status-breakdown">${Object.entries(d.orders.byStatus).map(([k, v]) => `${esc(k)}: <strong>${v}</strong>`).join(' · ')}</p>` : ''}
    <h3>Recent activity</h3>
    ${d.recentActivity.length ? `<ol class="activity" data-testid="recent-activity">${d.recentActivity.map(a => `<li data-testid="activity-item" data-type="${esc(a.type)}"><a href="${esc(a.link)}">${esc(a.text)}</a> <span class="small muted">${fmtDate(a.at)}</span></li>`).join('')}</ol>`
      : '<p class="muted" data-testid="no-activity">No activity yet. Your orders and reviews will show up here.</p>'}`;
}

async function addresses(panel, { isCurrent }) {
  const [meta, initial] = await Promise.all([getMeta(), api('/me/addresses')]);
  if (!isCurrent()) return;
  let list = initial, editing = null;
  const form = a => {
    const country = meta.countries.find(c => c.code === a.country);
    return `<form id="address-book-form" novalidate data-testid="address-book-form" class="card" style="margin-top:14px">
      <div data-form-alert hidden role="alert"></div>
      <h3>${a.id ? 'Edit address' : 'Add an address'}</h3>
      <div class="grid-2">
        ${field({ name: 'label', label: 'Label', value: a.label || 'Home', testid: 'addr-label' })}
        ${field({ name: 'fullName', label: 'Full name', value: a.fullName, testid: 'addr-fullName', attrs: 'autocomplete="name"' })}
      </div>
      ${field({ name: 'line1', label: 'Address line 1', value: a.line1, testid: 'addr-line1' })}
      ${field({ name: 'line2', label: 'Address line 2 (optional)', value: a.line2, testid: 'addr-line2' })}
      <div class="grid-2">
        ${field({ name: 'city', label: 'City', value: a.city, testid: 'addr-city' })}
        ${field({ name: 'phone', label: 'Phone', type: 'tel', value: a.phone, testid: 'addr-phone', attrs: 'inputmode="numeric" maxlength="10"' })}
        ${field({ name: 'country', label: 'Country', value: a.country, testid: 'addr-country', options: [['', 'Select a country'], ...meta.countries.map(c => [c.code, c.name])] })}
        ${field({ name: 'state', label: 'State / region', value: a.state, testid: 'addr-state', options: [['', 'Select a state'], ...(country ? country.states : [])] })}
        ${field({ name: 'zip', label: 'Postal code', value: a.zip, testid: 'addr-zip' })}
      </div>
      <label class="check" style="margin-bottom:12px"><input type="checkbox" name="isDefault" ${a.isDefault ? 'checked' : ''} data-testid="addr-default"> Use as my default address</label>
      <div class="row"><button class="btn" data-testid="save-address">Save address</button><button type="button" class="btn link" id="cancel-address" data-testid="cancel-address">Cancel</button></div>
    </form>`;
  };
  const draw = () => {
    panel.innerHTML = `<div class="spread"><h2>Addresses</h2>${editing ? '' : `<button class="btn secondary sm" id="add-address" data-testid="add-address" ${list.length >= 5 ? 'disabled' : ''}>Add address</button>`}</div>
      ${list.length ? `<ul class="address-book" data-testid="address-list">${list.map(a => `<li class="card" data-testid="address-card" data-address-id="${esc(a.id)}">
        <div class="spread"><strong data-testid="address-label">${esc(a.label)}</strong>${a.isDefault ? '<span class="badge ok" data-testid="address-default">Default</span>' : ''}</div>
        <p class="small">${esc(a.fullName)} · ${esc(a.phone)}<br>${esc(a.line1)}${a.line2 ? `, ${esc(a.line2)}` : ''}<br>${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)} · ${esc(a.country)}</p>
        <div class="row"><button class="btn link sm" data-edit aria-label="Edit ${esc(a.label)} address" data-testid="edit-address">Edit</button>
          ${a.isDefault ? '' : `<button class="btn link sm" data-default aria-label="Make ${esc(a.label)} the default address" data-testid="make-default">Make default</button>`}
          <button class="btn link sm" data-delete aria-label="Delete ${esc(a.label)} address" data-testid="delete-address">Delete</button></div>
      </li>`).join('')}</ul>` : `<p class="muted" data-testid="no-addresses">No saved addresses yet.</p>`}
      ${list.length >= 5 ? '<p class="small muted" data-testid="address-limit">You can save up to 5 addresses.</p>' : ''}
      ${editing ? form(editing) : ''}`;
    const add = $('#add-address', panel);
    if (add) add.onclick = () => { editing = { label: 'Home', fullName: state.user ? state.user.name : '', country: '' }; draw(); };
    $$('[data-testid=address-card]', panel).forEach(card => {
      const a = list.find(x => x.id === card.dataset.addressId);
      $('[data-edit]', card).onclick = () => { editing = { ...a }; draw(); };
      const def = $('[data-default]', card);
      if (def) def.onclick = async () => { await api(`/me/addresses/${a.id}`, { method: 'PUT', body: { isDefault: true } }); list = await api('/me/addresses'); toast('Default address updated'); draw(); };
      $('[data-delete]', card).onclick = async () => {
        if (!(await confirmDialog({ title: 'Delete this address?', message: `${a.label}: ${a.line1}, ${a.city}`, confirmText: 'Delete', danger: true }))) return;
        await api(`/me/addresses/${a.id}`, { method: 'DELETE' }); list = await api('/me/addresses'); toast('Address deleted'); draw();
      };
    });
    const f = $('#address-book-form', panel);
    if (!f) return;
    f.country.onchange = () => {
      const c = meta.countries.find(x => x.code === f.country.value);
      f.state.innerHTML = '<option value="">Select a state</option>' + (c ? c.states.map(st => `<option>${esc(st)}</option>`).join('') : '');
    };
    $('#cancel-address', panel).onclick = () => { editing = null; draw(); };
    f.onsubmit = async e => {
      e.preventDefault(); clearErrors(f);
      const body = Object.fromEntries(['label', 'fullName', 'line1', 'line2', 'city', 'phone', 'country', 'state', 'zip'].map(k => [k, f[k].value.trim()]));
      body.isDefault = f.isDefault.checked;
      try {
        await api(editing.id ? `/me/addresses/${editing.id}` : '/me/addresses', { method: editing.id ? 'PUT' : 'POST', body });
        toast(editing.id ? 'Address updated' : 'Address saved');
        editing = null; list = await api('/me/addresses'); draw();
      } catch (err) { if (err.fields) showErrors(f, err.fields); formAlert(f, err.message); }
    };
  };
  draw();
}

async function cards(panel, { isCurrent }) {
  let list = await api('/me/cards');
  if (!isCurrent()) return;
  const draw = () => {
    panel.innerHTML = `<h2>Saved cards</h2>
      <p class="small muted">Only the card brand, last 4 digits and expiry are stored. Card numbers and CVVs are never kept.</p>
      ${list.length ? `<ul class="saved-cards" data-testid="card-list">${list.map(c => `<li class="card spread" data-testid="saved-card" data-card-id="${esc(c.id)}">
        <span><strong data-testid="saved-card-brand">${esc(c.brand)}</strong> ending in <strong data-testid="saved-card-last4">${esc(c.last4)}</strong> · expires ${esc(c.expiry)}</span>
        <button class="btn link sm" data-remove aria-label="Remove ${esc(c.brand)} ending in ${esc(c.last4)}" data-testid="remove-card">Remove</button></li>`).join('')}</ul>`
        : '<p class="muted" data-testid="no-cards">No saved cards. Tick "Save this card" at checkout to add one.</p>'}`;
    $$('[data-testid=saved-card]', panel).forEach(row => ($('[data-remove]', row).onclick = async () => {
      await api(`/me/cards/${row.dataset.cardId}`, { method: 'DELETE' });
      list = await api('/me/cards'); toast('Card removed'); draw();
    }));
  };
  draw();
}
