/* AtticSafe CRM — step 1: customers, jobs, stages, board, timeline. */
(function () {
  'use strict';

  const API = (window.CRM_CONFIG && window.CRM_CONFIG.API_URL) || '';
  const APP_VERSION = '1.3.0';
  const STAGES = [
    { id: 'lead', name: 'Lead' },
    { id: 'inspection', name: 'Inspection' },
    { id: 'proposal', name: 'Proposal sent' },
    { id: 'signed', name: 'Signed' },
    { id: 'scheduled', name: 'Scheduled' },
    { id: 'completed', name: 'Completed' },
    { id: 'paid', name: 'Paid' },
  ];
  const STAGE_NAME = { lost: 'Lost' };
  STAGES.forEach((s) => { STAGE_NAME[s.id] = s.name; });
  const SOURCES = ['Facebook ad', 'Google', 'Website', 'Referral', 'Repeat customer', 'Yelp', 'Nextdoor', 'Other'];

  const S = {
    pin: localStorage.getItem('crm.pin') || '',
    user: null, users: [], customers: [], jobs: [],
    loadedAt: 0, activity: {},
    who: localStorage.getItem('crm.who') || 'all',
    showLost: false, q: '', emails: {}, photos: {},
    calMode: localStorage.getItem('crm.calMode') || 'month', calDate: '', calDay: '', calShow: 'both',
  };
  const app = document.getElementById('app');

  /* ---------------- helpers ---------------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const money = (v) => (v === '' || v == null || isNaN(Number(v)) ? '' : '$' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }));
  const userName = (id) => { const u = S.users.find((x) => x.id === id); return u ? u.name : ''; };
  const custById = (id) => S.customers.find((c) => c.id === id);
  const jobsOf = (cid) => S.jobs.filter((j) => j.customerId === cid).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  function parseLocal(s) { // "2026-12-17" or "2026-12-17T10:00" → local Date
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  }
  function fmtDate(s) {
    const d = parseLocal(s); if (!d) return '';
    const t = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return s === todayStr() ? 'Today, ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : t;
  }
  function fmtDateTime(s) {
    const d = parseLocal(s); if (!d) return '';
    const day = s.slice(0, 10) === todayStr() ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return day + ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function ago(iso) {
    if (!iso) return '';
    const ms = Date.now() - new Date(iso).getTime();
    const m = Math.round(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' h ago';
    const d = Math.round(h / 24);
    if (d === 1) return 'yesterday';
    if (d < 7) return d + ' days ago';
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined });
  }
  const daysSince = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : 0);
  function cityOf(addr) {
    if (!addr) return '';
    const parts = addr.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) return parts[1].replace(/\b(TX|Texas)\b.*$/i, '').trim() || parts[1];
    const zip = /\b(\d{5})\b/.exec(addr);
    return zip ? zip[1] : '';
  }
  const mapUrl = (addr) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  const telUrl = (p) => 'tel:' + String(p).replace(/[^\d+]/g, '');
  const firstPhone = (p) => { const m = /(\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})/.exec(p || ''); return m ? m[1] : ''; };
  function prettyPhone(p) {
    const d = String(p || '').replace(/\D/g, '');
    if (d.length === 10) return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
    if (d.length === 11 && d[0] === '1') return '(' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7);
    return p || '';
  }

  let toastTimer;
  function toast(msg, opts) {
    opts = opts || {};
    const t = document.getElementById('toast');
    t.className = 'toast' + (opts.bad ? ' bad' : '');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (opts.undo ? '<button type="button" id="toast-undo">Undo</button>' : '');
    t.hidden = false;
    if (opts.undo) $('#toast-undo').onclick = () => { t.hidden = true; opts.undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, opts.undo ? 7000 : 3500);
  }

  async function api(action, data) {
    if (!API) throw new Error('The CRM address is not set yet (config.js).');
    const body = JSON.stringify(Object.assign({ action, pin: S.pin }, data || {}));
    let res;
    try {
      res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow' });
    } catch (e) {
      throw new Error('No connection. Check the signal and try again.');
    }
    let out;
    try { out = await res.json(); } catch (e) { throw new Error('Google did not answer properly. Try again.'); }
    if (!out.ok) {
      if (out.error === 'bad_pin') { logout(true); throw new Error('Please sign in again.'); }
      if (out.error === 'not_found') throw new Error('That was deleted or changed by someone else. Refreshing…');
      throw new Error(out.message || out.error || 'Something went wrong.');
    }
    return out;
  }

  function saveCache() {
    try { localStorage.setItem('crm.cache', JSON.stringify({ user: S.user, users: S.users, customers: S.customers, jobs: S.jobs, at: S.loadedAt })); } catch (e) { /* full */ }
  }
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem('crm.cache') || 'null');
      if (c && c.user) Object.assign(S, { user: c.user, users: c.users, customers: c.customers, jobs: c.jobs, loadedAt: 0 });
      return !!(c && c.user);
    } catch (e) { return false; }
  }
  async function refresh(quiet) {
    const out = await api('bootstrap');
    S.user = out.user; S.users = out.users; S.customers = out.customers; S.jobs = out.jobs; S.loadedAt = Date.now();
    saveCache();
    if (!quiet || !isEditing()) render();
  }
  function isEditing() { // don't re-draw under someone's fingers
    const a = document.activeElement;
    return !!(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || !!$('form[data-dirty="1"]');
  }
  function logout(silent) {
    S.pin = ''; S.user = null;
    localStorage.removeItem('crm.pin'); localStorage.removeItem('crm.cache');
    if (!silent) location.hash = '#/board';
    render();
  }

  /* ---------------- shell ---------------- */
  function shell(active, inner) {
    return '<header class="top">' +
      '<a class="brand" href="#/board"><span class="brand-logo"><img src="brand/logo.png" alt=""></span><span class="brand-name">AtticSafe CRM</span></a>' +
      '<nav class="nav" aria-label="Main">' +
        '<a href="#/board" class="' + (active === 'board' ? 'on' : '') + '">Board</a>' +
        '<a href="#/calendar" class="' + (active === 'calendar' ? 'on' : '') + '">Calendar</a>' +
        '<a href="#/customers" class="' + (active === 'customers' ? 'on' : '') + '">Customers</a>' +
        '<a href="#/new" class="' + (active === 'new' ? 'on' : '') + '">+ New</a>' +
      '</nav>' +
      '<div class="top-right">' +
        '<form class="search-top" id="top-search" role="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
        '<input name="q" type="search" placeholder="Search name, phone, address" aria-label="Search customers" value="' + esc(S.q) + '"></form>' +
        '<button class="me" id="me" type="button" title="Signed in as ' + esc(S.user ? S.user.name : '') + ' — tap to sign out (CRM version ' + APP_VERSION + ')">' + esc(S.user ? S.user.name : '') + '</button>' +
      '</div></header><main class="page">' + inner + '</main>';
  }

  function bindShell() {
    const f = $('#top-search');
    if (f) f.addEventListener('submit', (e) => { e.preventDefault(); S.q = f.q.value.trim(); location.hash = '#/customers'; render(); });
    const me = $('#me');
    if (me) me.onclick = () => { if (confirm('Sign out of the CRM on this device?')) logout(); };
  }

  /* ---------------- login ---------------- */
  function renderLogin(msg) {
    app.innerHTML = '<div class="login"><form class="box" id="login">' +
      '<img src="brand/logo.png" alt="Attic Safe"><h1>AtticSafe CRM</h1><p class="muted small" style="margin:0 0 18px">Enter your PIN</p>' +
      '<label class="f"><span class="sr" hidden>PIN</span><input class="pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8" required aria-label="PIN"></label>' +
      '<p class="err" id="lerr">' + esc(msg || '') + '</p>' +
      '<button class="btn primary" style="width:100%;height:50px;margin-top:8px;font-size:16px">Sign in</button></form></div>';
    const form = $('#login');
    form.pin.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true; btn.textContent = 'Checking…';
      S.pin = form.pin.value.trim();
      try {
        await api('login');
        localStorage.setItem('crm.pin', S.pin);
        await refresh();
      } catch (err) {
        S.pin = '';
        renderLogin(err.message === 'Please sign in again.' ? 'Wrong PIN.' : err.message);
      }
    });
  }

  /* ---------------- board ---------------- */
  function jobInfo(j) {
    switch (j.stage) {
      case 'lead': { const c = custById(j.customerId); return (c && c.source ? c.source + ' · ' : '') + ago(j.stageAt || j.createdAt); }
      case 'inspection': return j.inspectionAt ? fmtDateTime(j.inspectionAt) : 'No inspection time yet';
      case 'proposal': return [money(j.price), 'sent ' + ago(j.stageAt)].filter(Boolean).join(' · ');
      case 'signed': return j.jobDate ? 'Job ' + fmtDate(j.jobDate) : 'Signed ' + ago(j.stageAt) + ' · pick a date';
      case 'scheduled': return j.jobDate ? fmtDate(j.jobDate) : 'No date yet';
      case 'completed': return [money(j.price), j.endDate ? 'done ' + fmtDate(j.endDate) : ''].filter(Boolean).join(' · ') || 'Done';
      case 'paid': return money(j.price) || 'Paid';
      case 'lost': return 'Lost ' + ago(j.stageAt);
      default: return '';
    }
  }
  function followUp(j) {
    const d = daysSince(j.stageAt || j.createdAt);
    if (j.stage === 'lead' && d >= 2) return 'Lead for ' + Math.floor(d) + ' days — call back';
    if (j.stage === 'proposal' && d >= 3) return 'No answer for ' + Math.floor(d) + ' days — follow up';
    if (j.stage === 'inspection' && j.inspectionAt && j.inspectionAt.slice(0, 10) < todayStr()) return 'Inspection done? Send the proposal';
    if (j.stage === 'scheduled' && j.jobDate && (j.endDate || j.jobDate) < todayStr()) return 'Job date passed — mark completed';
    if (j.stage === 'completed' && d >= 3) return 'Not marked paid yet';
    return '';
  }
  function sortKey(j) {
    if (j.stage === 'inspection') return j.inspectionAt || '9999';
    if (j.stage === 'scheduled' || j.stage === 'signed') return j.jobDate || '9999';
    return String(9e15 - new Date(j.stageAt || j.createdAt).getTime()).padStart(16, '0');
  }

  function renderBoard() {
    const mine = (j) => S.who === 'all' || j.owner === S.who;
    const jobs = S.jobs.filter(mine);
    const now = todayStr();
    const in7 = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); })();
    const stat = {
      insp: jobs.filter((j) => j.stage === 'inspection' && j.inspectionAt && j.inspectionAt.slice(0, 10) >= now && j.inspectionAt.slice(0, 10) <= in7).length,
      prop: jobs.filter((j) => j.stage === 'proposal').length,
      sched: jobs.filter((j) => j.stage === 'scheduled' || j.stage === 'signed').length,
      follow: jobs.filter((j) => followUp(j)).length,
    };
    const cols = STAGES.concat(S.showLost ? [{ id: 'lost', name: 'Lost' }] : []);
    const multi = {};
    S.jobs.forEach((j) => { multi[j.customerId] = (multi[j.customerId] || 0) + 1; });
    const lostCount = jobs.filter((j) => j.stage === 'lost').length;

    const html =
      '<div class="page-head"><div><h1>All jobs by stage</h1><p class="muted small" style="margin:6px 0 0"><span class="desk">Drag a card to another column, or open it to change the stage.</span><span class="phone">Swipe sideways for more stages. Tap a card to open it.</span></p></div>' +
      '<div class="pills" role="group" aria-label="Whose jobs">' +
      [['all', 'Everyone']].concat(S.users.map((u) => [u.id, u.name + '’s jobs'])).map(([id, label]) =>
        '<button type="button" class="pill' + (S.who === id ? ' on' : '') + '" data-who="' + esc(id) + '" aria-pressed="' + (S.who === id) + '">' + esc(label) + '</button>').join('') +
      '</div></div>' +
      '<div class="stats">' +
        '<div class="stat"><div class="small muted">Inspections (7 days)</div><div class="n">' + stat.insp + '</div></div>' +
        '<div class="stat"><div class="small muted">Proposals waiting</div><div class="n">' + stat.prop + '</div></div>' +
        '<div class="stat"><div class="small muted">Signed / scheduled</div><div class="n">' + stat.sched + '</div></div>' +
        '<div class="stat"><div class="small muted">Follow-ups</div><div class="n' + (stat.follow ? ' warn' : '') + '">' + stat.follow + '</div></div>' +
      '</div>' +
      '<div class="board-wrap"><div class="board">' +
      cols.map((col) => {
        const list = jobs.filter((j) => j.stage === col.id).sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
        const total = list.reduce((s, j) => s + (Number(j.price) || 0), 0);
        return '<section class="col" data-stage="' + col.id + '" aria-label="' + esc(col.name) + '">' +
          '<div class="col-head"><h2>' + esc(col.name) + '</h2><span class="count">' + list.length + '</span></div>' +
          (total && ['proposal', 'signed', 'scheduled', 'completed'].indexOf(col.id) >= 0 ? '<div class="col-sum">' + money(total) + '</div>' : '') +
          '<div class="cards">' +
          (list.length ? list.map((j) => {
            const c = custById(j.customerId) || { name: '(deleted)' };
            const f = followUp(j);
            return '<a class="jc" draggable="true" data-job="' + esc(j.id) + '" href="#/c/' + esc(j.customerId) + '/j/' + esc(j.id) + '">' +
              '<div class="nm">' + esc(c.name) + (S.who === 'all' && j.owner ? '<span class="who">' + esc(userName(j.owner).charAt(0)) + '</span>' : '') + '</div>' +
              '<div class="sub">' + esc([multi[j.customerId] > 1 ? j.title : '', cityOf(c.address)].filter(Boolean).join(' · ')) + '</div>' +
              '<div class="info">' + esc(jobInfo(j)) + '</div>' +
              (f ? '<div class="flag">' + esc(f) + '</div>' : '') + '</a>';
          }).join('') : '<div class="empty-col">Nothing here</div>') +
          '</div></section>';
      }).join('') +
      '</div></div>' +
      '<div class="row" style="margin-top:12px"><button type="button" class="btn link" id="toggle-lost">' + (S.showLost ? 'Hide lost jobs' : 'Show lost jobs (' + lostCount + ')') + '</button>' +
      '<span class="spacer"></span><a class="btn primary" href="#/new">+ New customer</a></div>';
    app.innerHTML = shell('board', html);
    bindShell();
    $$('[data-who]').forEach((b) => { b.onclick = () => { S.who = b.dataset.who; localStorage.setItem('crm.who', S.who); renderBoard(); }; });
    $('#toggle-lost').onclick = () => { S.showLost = !S.showLost; renderBoard(); };

    // Drag & drop (computer). On a phone, open the card and tap the stage instead.
    let dragId = null;
    $$('.jc').forEach((el) => {
      el.addEventListener('dragstart', (e) => { dragId = el.dataset.job; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.col').forEach((c) => c.classList.remove('drop')); });
    });
    $$('.col').forEach((col) => {
      col.addEventListener('dragover', (e) => { if (dragId) { e.preventDefault(); col.classList.add('drop'); } });
      col.addEventListener('dragleave', () => col.classList.remove('drop'));
      col.addEventListener('drop', (e) => {
        e.preventDefault(); col.classList.remove('drop');
        const id = dragId; dragId = null;
        if (id) setStage(id, col.dataset.stage);
      });
    });
  }

  async function setStage(jobId, stage, opts) {
    const j = S.jobs.find((x) => x.id === jobId);
    if (!j || j.stage === stage) return;
    const before = { stage: j.stage, stageAt: j.stageAt };
    j.stage = stage; j.stageAt = new Date().toISOString();
    render();
    try {
      const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, stage } });
      Object.assign(j, out.job); saveCache();
      delete S.activity[j.customerId];
      ensurePhotoLink(j).catch(() => {});
      if (!(opts && opts.quiet)) toast((custById(j.customerId) || {}).name + ' → ' + STAGE_NAME[stage], { undo: () => setStage(jobId, before.stage, { quiet: true }) });
      render();
    } catch (err) {
      Object.assign(j, before); render();
      toast(err.message, { bad: true });
    }
  }

  /* ---------------- customers list ---------------- */
  function renderCustomers() {
    const q = S.q.toLowerCase();
    const digits = q.replace(/\D/g, '');
    const match = (c) => !q || [c.name, c.email, c.address, (c.contacts || []).map((x) => x.name + ' ' + x.email).join(' ')].join(' ').toLowerCase().includes(q) ||
      (digits.length >= 3 && [c.phone].concat((c.contacts || []).map((x) => x.phone)).join(' ').replace(/\D/g, '').includes(digits));
    const list = S.customers.filter(match).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const html = '<div class="page-head"><h1>Customers <span class="muted" style="font-size:16px;font-weight:600">' + S.customers.length + '</span></h1>' +
      '<a class="btn primary" href="#/new">+ New customer</a></div>' +
      '<div class="row" style="margin-bottom:14px"><label class="searchbox"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#55636f" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
      '<input id="q" type="search" placeholder="Search name, phone, email or address" aria-label="Search customers" value="' + esc(S.q) + '"></label></div>' +
      '<div class="list" id="clist">' + (list.length ? list.map((c) => {
        const js = jobsOf(c.id);
        return '<a class="cl" href="#/c/' + esc(c.id) + '"><span class="nm">' + esc(c.name) + '</span><span class="ad">' + esc(c.address) + '</span>' +
          '<span class="ph">' + esc(prettyPhone(firstPhone(c.phone) || c.phone)) + '</span>' +
          '<span class="row">' + js.map((j) => '<span class="chip s-' + esc(j.stage) + '">' + esc(STAGE_NAME[j.stage] || j.stage) + '</span>').join('') + '</span></a>';
      }).join('') : '<div class="coming">' + (S.customers.length ? 'No customer matches “' + esc(S.q) + '”.' : 'No customers yet. Add your first one with + New customer.') + '</div>') + '</div>';
    app.innerHTML = shell('customers', html);
    bindShell();
    const qi = $('#q');
    qi.addEventListener('input', () => {
      S.q = qi.value.trim();
      const pos = qi.selectionStart;
      renderCustomers();
      const n = $('#q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ok */ }
    });
  }

  /* ---------------- customer form ---------------- */
  function contactRow(x, i) {
    x = x || {};
    return '<div class="contact-row" data-i="' + i + '">' +
      '<label class="f">Name<input name="cn" value="' + esc(x.name) + '" autocomplete="off"></label>' +
      '<label class="f">Who<input name="cr" value="' + esc(x.role) + '" placeholder="Wife, tenant…" autocomplete="off"></label>' +
      '<label class="f">Phone<input name="cp" type="tel" value="' + esc(x.phone) + '" autocomplete="off"></label>' +
      '<label class="f">Email<input name="ce" type="email" value="' + esc(x.email) + '" autocomplete="off"></label>' +
      '<button type="button" class="x" data-rm="' + i + '" aria-label="Remove this contact">×</button></div>';
  }

  function renderCustomerForm(cid) {
    const c = cid ? custById(cid) : null;
    if (cid && !c) return renderMissing();
    const isNew = !c;
    const v = c || { owner: S.user.id, contacts: [] };
    const html =
      '<a class="back" href="' + (isNew ? '#/board' : '#/c/' + esc(c.id)) + '">← ' + (isNew ? 'Back' : esc(c.name)) + '</a>' +
      '<h1 style="margin:10px 0 16px">' + (isNew ? 'New customer' : 'Edit customer') + '</h1>' +
      '<form id="cform" class="card" style="max-width:900px" novalidate>' +
      '<div class="grid g2">' +
        '<label class="f span2">Name *<input name="name" required value="' + esc(v.name) + '" autocomplete="off" placeholder="First and last name, or company"></label>' +
        '<label class="f">Phone<input name="phone" type="tel" value="' + esc(v.phone) + '" autocomplete="off"></label>' +
        '<label class="f">Email<input name="email" type="email" value="' + esc(v.email) + '" autocomplete="off"></label>' +
        '<label class="f span2">Address<input name="address" value="' + esc(v.address) + '" autocomplete="off" placeholder="Street, City, TX ZIP"></label>' +
        '<label class="f">Came from<select name="source"><option value="">—</option>' + SOURCES.concat(v.source && SOURCES.indexOf(v.source) < 0 ? [v.source] : []).map((s) => '<option' + (v.source === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></label>' +
        '<label class="f">Handled by<select name="owner">' + S.users.map((u) => '<option value="' + esc(u.id) + '"' + (v.owner === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label>' +
      '</div>' +
      (isNew ? '<h2 style="margin:22px 0 10px">First job</h2><div class="grid g3">' +
        '<label class="f">What is it<input name="jtitle" value="Attic inspection" autocomplete="off"></label>' +
        '<label class="f">Stage<select name="jstage"><option value="lead">Lead (no inspection booked yet)</option><option value="inspection">Inspection booked</option></select></label>' +
        '<label class="f">Inspection date &amp; time<input name="jinsp" type="datetime-local"></label></div>' : '') +
      '<h2 style="margin:22px 0 4px">Other contacts</h2><p class="muted small" style="margin:0 0 10px">Spouse, tenant, property manager…</p>' +
      '<div id="contacts" class="grid">' + (v.contacts || []).map(contactRow).join('') + '</div>' +
      '<button type="button" class="btn" id="add-contact" style="margin-top:10px">+ Add contact</button>' +
      '<label class="f" style="margin-top:20px">Notes<textarea name="notes" placeholder="Gate code, dogs, best time to call…">' + esc(v.notes) + '</textarea></label>' +
      '<p class="err" id="ferr"></p>' +
      '<div class="row" style="margin-top:8px"><button class="btn primary" id="csave">' + (isNew ? 'Save customer' : 'Save changes') + '</button>' +
      '<a class="btn" href="' + (isNew ? '#/board' : '#/c/' + esc(c.id)) + '">Cancel</a><span class="spacer"></span>' +
      (isNew ? '' : '<button type="button" class="btn danger" id="cdel">Delete customer</button>') + '</div></form>';
    app.innerHTML = shell(isNew ? 'new' : 'customers', html);
    bindShell();
    const form = $('#cform');
    form.addEventListener('input', () => { form.dataset.dirty = '1'; });
    if (isNew) form.name.focus();
    let n = (v.contacts || []).length;
    $('#add-contact').onclick = () => { $('#contacts').insertAdjacentHTML('beforeend', contactRow({}, n++)); form.dataset.dirty = '1'; };
    $('#contacts').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { b.parentElement.remove(); form.dataset.dirty = '1'; } });
    if (form.jstage) form.jinsp.addEventListener('change', () => { if (form.jinsp.value) form.jstage.value = 'inspection'; });
    if (!isNew) $('#cdel').onclick = async () => {
      const js = jobsOf(c.id);
      if (!confirm('Delete ' + c.name + (js.length ? ' and ' + js.length + ' job' + (js.length > 1 ? 's' : '') : '') + ' and their notes?\n\nThis cannot be undone. (Photos and signed agreements in Drive are not touched.)')) return;
      try {
        await api('deleteCustomer', { id: c.id });
        S.customers = S.customers.filter((x) => x.id !== c.id); S.jobs = S.jobs.filter((x) => x.customerId !== c.id); saveCache();
        form.dataset.dirty = '';
        toast(c.name + ' deleted');
        location.hash = '#/customers';
      } catch (err) { toast(err.message, { bad: true }); }
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#ferr'); err.textContent = '';
      if (!form.name.value.trim()) { err.textContent = 'Please enter a name.'; form.name.focus(); return; }
      if (form.email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.value.trim())) { err.textContent = 'That email address doesn’t look right.'; form.email.focus(); return; }
      const contacts = $$('.contact-row', form).map((r) => ({ name: $('[name=cn]', r).value, role: $('[name=cr]', r).value, phone: $('[name=cp]', r).value, email: $('[name=ce]', r).value }));
      const customer = { id: c ? c.id : '', name: form.name.value, phone: form.phone.value, email: form.email.value.trim(), address: form.address.value, source: form.source.value, owner: form.owner.value, notes: form.notes.value, contacts };
      const payload = { customer };
      if (isNew) payload.firstJob = { title: form.jtitle.value || 'Attic inspection', stage: form.jstage.value, inspectionAt: form.jinsp.value, owner: form.owner.value };
      const btn = $('#csave'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const out = await api('saveCustomer', payload);
        const i = S.customers.findIndex((x) => x.id === out.customer.id);
        if (i >= 0) S.customers[i] = out.customer; else S.customers.push(out.customer);
        (out.jobs || []).forEach((j) => S.jobs.push(j));
        delete S.activity[out.customer.id];
        saveCache();
        form.dataset.dirty = '';
        toast(isNew ? 'Customer added' : 'Saved');
        location.hash = '#/c/' + out.customer.id;
      } catch (e2) {
        btn.disabled = false; btn.textContent = isNew ? 'Save customer' : 'Save changes';
        err.textContent = e2.message;
      }
    });
  }

  /* ---------------- customer page ---------------- */
  function renderMissing() {
    app.innerHTML = shell('customers', '<div class="coming" style="margin-top:20px">This customer isn’t here anymore (deleted, or not loaded yet). <a href="#/customers">Back to customers</a></div>');
    bindShell();
  }

  function jobForm(j) {
    const bal = j.price !== '' && j.price != null ? (Number(j.price) || 0) - (Number(j.deposit) || 0) : '';
    return '<form id="jform" data-job="' + esc(j.id) + '" novalidate>' +
      '<div class="grid g3" style="margin-top:18px">' +
        '<label class="f span2">Job name<input name="title" value="' + esc(j.title) + '" autocomplete="off"></label>' +
        '<label class="f">Job #<input name="jobNo" value="' + esc(j.jobNo) + '" autocomplete="off"></label>' +
        '<label class="f">Inspection date &amp; time<input name="inspectionAt" type="datetime-local" value="' + esc(j.inspectionAt) + '"></label>' +
        '<label class="f">Job date<input name="jobDate" type="date" value="' + esc(j.jobDate) + '"></label>' +
        '<label class="f">Finish date<input name="endDate" type="date" value="' + esc(j.endDate) + '"></label>' +
        '<label class="f">Price<input name="price" inputmode="decimal" value="' + esc(j.price ? money(j.price) : '') + '" placeholder="$0" autocomplete="off"></label>' +
        '<label class="f">Deposit<input name="deposit" inputmode="decimal" value="' + esc(j.deposit ? money(j.deposit) : '') + '" placeholder="$0" autocomplete="off"></label>' +
        '<div class="f"><span>Balance due</span><div class="balance" id="bal">' + (bal === '' ? '—' : money(bal)) + '</div></div>' +
        '<label class="f span3">Scope of work<textarea name="scope" placeholder="What we’re doing on this job — goes into the agreement later">' + esc(j.scope) + '</textarea></label>' +
        '<label class="f">Handled by<select name="owner">' + S.users.map((u) => '<option value="' + esc(u.id) + '"' + (j.owner === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label>' +
      '</div>' +
      '<div class="row" style="margin-top:14px"><button class="btn primary" id="jsave" disabled>Save job</button><span class="muted small" id="jstate"></span><span class="spacer"></span>' +
      (j.inspectionAt ? '<button type="button" class="btn" id="jconfirm">Email inspection confirmation</button>' : '') +
      '<button type="button" class="btn link" id="jdel">Delete this job</button></div></form>';
  }

  function renderCustomer(cid, jid) {
    const c = custById(cid);
    if (!c) return renderMissing();
    const js = jobsOf(cid);
    const cur = js.find((j) => j.id === jid) || js.filter((j) => j.stage !== 'lost' && j.stage !== 'paid').slice(-1)[0] || js[js.length - 1];
    const phone = firstPhone(c.phone) || c.phone;
    const curIdx = cur ? STAGES.findIndex((s) => s.id === cur.stage) : -1;

    const html =
      '<a class="back" href="#/board">← Board</a>' +
      '<section class="card cust-head">' +
        '<div style="min-width:240px;flex:1 1 320px"><h1>' + esc(c.name) + '</h1>' +
          '<div class="meta">' + (c.address ? esc(c.address) + ' · <a href="' + esc(mapUrl(c.address)) + '" target="_blank" rel="noopener">Map</a>' : '<span>No address yet</span>') + '</div>' +
          '<div class="meta">' + [c.phone ? esc(c.phone.length > 20 ? c.phone : prettyPhone(c.phone)) : '', c.email ? esc(c.email) : '', c.source ? 'Came from: ' + esc(c.source) : '', c.owner ? 'Handled by: ' + esc(userName(c.owner)) : ''].filter(Boolean).join(' · ') + '</div>' +
          ((c.contacts || []).length ? '<div class="contacts">' + c.contacts.map((x) => '<span class="chip">' + esc([x.name, x.role ? '(' + x.role + ')' : '', x.phone ? prettyPhone(x.phone) : '', x.email].filter(Boolean).join(' ')) + '</span>').join('') + '</div>' : '') +
          (c.notes ? '<div class="meta" style="white-space:pre-wrap;color:var(--text);margin-top:10px">' + esc(c.notes) + '</div>' : '') +
        '</div>' +
        '<div class="row">' +
          (phone ? '<a class="btn" href="' + esc(telUrl(phone)) + '">Call</a><a class="btn" href="sms:' + esc(String(phone).replace(/[^\d+]/g, '')) + '">Text</a>' : '') +
          '<button type="button" class="btn" id="cemail">Email</button>' +
          '<a class="btn navy" href="#/c/' + esc(c.id) + '/edit">Edit</a>' +
        '</div>' +
      '</section>' +
      '<div class="two"><div class="main">' +
        '<section class="card">' +
          '<div class="tabs"><h2 style="margin-right:8px">Jobs</h2>' +
            js.map((j) => '<button type="button" class="tab' + (cur && j.id === cur.id ? ' on' : '') + '" data-tab="' + esc(j.id) + '" aria-pressed="' + !!(cur && j.id === cur.id) + '">' + esc(j.title) + (j.stage === 'lost' ? ' (lost)' : '') + '</button>').join('') +
            '<button type="button" class="tab add" id="newjob">+ New job</button></div>' +
          (cur ? '<ol class="stepper" aria-label="Stage">' + STAGES.map((s, i) =>
              '<li><button type="button" data-stage="' + s.id + '" class="' + (cur.stage === 'lost' ? '' : i < curIdx ? 'done' : i === curIdx ? 'now' : '') + '" aria-current="' + (i === curIdx ? 'step' : 'false') + '">' + (i < curIdx && cur.stage !== 'lost' ? '✓ ' : '') + esc(s.name) + '</button></li>').join('') + '</ol>' +
            (cur.stage === 'lost' ? '<div class="lostbar">This job is marked lost. <button type="button" class="btn link" data-stage="lead">Reopen as lead</button></div>'
              : '<div class="row" style="margin-top:8px"><span class="muted small">Tap a stage to move this job. ' + (cur.stageAt ? 'In this stage since ' + esc(ago(cur.stageAt)) + '.' : '') + '</span><span class="spacer"></span><button type="button" class="btn link" data-stage="lost">Mark as lost</button></div>') +
            jobForm(cur)
            : '<p class="muted">No jobs yet. Tap + New job.</p>') +
        '</section>' +
        (cur ? photoSectionHtml(cur) : '') +
        '<section class="card"><div class="row"><h2>Emails</h2><span class="muted small">with this customer, from atticsafe@gmail.com</span><span class="spacer"></span><button type="button" class="btn" id="cemail2">Write email</button></div>' +
          '<div id="emails" style="margin-top:12px"><div class="muted small">Loading…</div></div></section>' +
        '<section class="coming"><b style="color:var(--navy)">Coming next:</b> the proposal, the service agreement and the completion report will show up right here.</section>' +
      '</div>' +
      '<aside class="side card"><h2>Timeline</h2><p class="muted small" style="margin:2px 0 12px">Notes and changes, newest first.</p>' +
        '<form id="nform"><label class="f"><span>Add a note</span><textarea name="text" rows="3" style="min-height:70px" placeholder="Called — wants to start after the holidays…"></textarea></label>' +
        '<div class="row" style="margin-top:8px"><button class="btn primary" id="nsave">Add note</button></div></form>' +
        '<div id="tl" style="margin-top:14px"><div class="muted small">Loading…</div></div>' +
      '</aside></div>';
    app.innerHTML = shell('customers', html);
    bindShell();

    $$('[data-tab]').forEach((b) => { b.onclick = () => { if (guardDirty()) location.hash = '#/c/' + c.id + '/j/' + b.dataset.tab; }; });
    $('#newjob').onclick = async () => {
      const title = prompt('What is the new job? (e.g. "2nd stage", "Rodent exclusion")', js.length ? 'Job ' + (js.length + 1) : 'Attic inspection');
      if (title === null) return;
      try {
        const out = await api('saveJob', { job: { customerId: c.id, title: title || 'Attic job', stage: 'lead', owner: c.owner || S.user.id } });
        S.jobs.push(out.job); delete S.activity[c.id]; saveCache();
        toast('Job added');
        location.hash = '#/c/' + c.id + '/j/' + out.job.id;
      } catch (err) { toast(err.message, { bad: true }); }
    };
    $$('[data-stage]').forEach((b) => { b.onclick = () => { if (cur && guardDirty()) setStage(cur.id, b.dataset.stage); }; });

    const jf = $('#jform');
    if (jf) {
      const markDirty = () => { jf.dataset.dirty = '1'; $('#jsave').disabled = false; $('#jstate').textContent = 'Not saved yet'; };
      jf.addEventListener('input', markDirty);
      jf.addEventListener('change', markDirty);
      const upd = () => {
        const p = Number(String(jf.price.value).replace(/[$,\s]/g, '')), d = Number(String(jf.deposit.value).replace(/[$,\s]/g, ''));
        $('#bal').textContent = jf.price.value.trim() ? money((p || 0) - (d || 0)) : '—';
      };
      jf.price.addEventListener('input', upd); jf.deposit.addEventListener('input', upd);
      jf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const job = { id: cur.id, customerId: c.id, title: jf.title.value, jobNo: jf.jobNo.value, inspectionAt: jf.inspectionAt.value, jobDate: jf.jobDate.value, endDate: jf.endDate.value, price: jf.price.value, deposit: jf.deposit.value, scope: jf.scope.value, owner: jf.owner.value };
        const btn = $('#jsave'); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          const out = await api('saveJob', { job });
          Object.assign(cur, out.job); saveCache(); delete S.activity[c.id];
          jf.dataset.dirty = '';
          toast('Job saved');
          renderCustomer(c.id, cur.id);
        } catch (err) { btn.disabled = false; btn.textContent = 'Save job'; toast(err.message, { bad: true }); }
      });
      $('#jdel').onclick = async () => {
        if (!confirm('Delete the job “' + cur.title + '”?\n\nThe customer stays. This cannot be undone.')) return;
        try {
          await api('deleteJob', { id: cur.id });
          S.jobs = S.jobs.filter((x) => x.id !== cur.id); saveCache(); delete S.activity[c.id];
          jf.dataset.dirty = '';
          toast('Job deleted');
          location.hash = '#/c/' + c.id;
          renderCustomer(c.id);
        } catch (err) { toast(err.message, { bad: true }); }
      };
    }

    const nf = $('#nform');
    nf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = nf.text.value.trim();
      if (!text) { nf.text.focus(); return; }
      const btn = $('#nsave'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const out = await api('addNote', { customerId: c.id, jobId: cur ? cur.id : '', text });
        (S.activity[c.id] = S.activity[c.id] || []).unshift(out.entry);
        nf.text.value = '';
        drawTimeline(c.id);
      } catch (err) { toast(err.message, { bad: true }); }
      btn.disabled = false; btn.textContent = 'Add note';
    });
    loadTimeline(c.id);
    loadEmails(c);
    if (cur) loadPhotos(c, cur);
    $('#cemail').onclick = () => openCompose(c, cur);
    $('#cemail2').onclick = () => openCompose(c, cur);
    const jc = $('#jconfirm');
    if (jc) jc.onclick = () => {
      if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the email has the right time.', { bad: true }); return; }
      openCompose(c, cur, { template: 'insp' });
    };
  }

  function guardDirty() {
    const f = $('form[data-dirty="1"]');
    return !f || confirm('You have changes that are not saved. Leave without saving?');
  }

  async function loadTimeline(cid) {
    if (S.activity[cid]) drawTimeline(cid);
    try {
      const out = await api('activity', { customerId: cid });
      S.activity[cid] = out.activity;
      drawTimeline(cid);
    } catch (err) {
      const tl = $('#tl'); if (tl && !S.activity[cid]) tl.innerHTML = '<div class="err">' + esc(err.message) + '</div>';
    }
  }
  function drawTimeline(cid) {
    const tl = $('#tl');
    if (!tl) return;
    const items = S.activity[cid] || [];
    const jobTitle = (id) => { const j = S.jobs.find((x) => x.id === id); return j ? j.title : ''; };
    tl.innerHTML = items.length ? items.map((a) =>
      '<div class="tl-item"><span class="tl-dot ' + esc(a.type) + '"></span><div style="min-width:0;flex:1">' +
      '<div class="tl-text">' + esc(a.text) + '</div>' +
      '<div class="tl-when">' + esc([ago(a.at), userName(a.by), a.type === 'note' && a.jobId && jobsOf(cid).length > 1 ? jobTitle(a.jobId) : ''].filter(Boolean).join(' · ')) + '</div></div>' +
      (a.type === 'note' ? '<button type="button" class="tl-del" data-note="' + esc(a.id) + '" aria-label="Delete this note">×</button>' : '') + '</div>').join('')
      : '<div class="muted small">Nothing yet.</div>';
    $$('[data-note]', tl).forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Delete this note?')) return;
        try {
          await api('deleteNote', { id: b.dataset.note });
          S.activity[cid] = (S.activity[cid] || []).filter((x) => x.id !== b.dataset.note);
          drawTimeline(cid);
        } catch (err) { toast(err.message, { bad: true }); }
      };
    });
  }

  /* ---------------- dialogs ---------------- */
  function openModal(title, bodyHtml, opts) {
    closeModal();
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">' + esc(title) + '</h2>' +
      '<button type="button" class="x" data-close aria-label="Close">×</button></div><div class="modal-body">' + bodyHtml + '</div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('noscroll');
    wrap.sticky = !!(opts && opts.sticky);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && !wrap.sticky) closeModal(); });
    $$('[data-close]', wrap).forEach((b) => { b.onclick = () => closeModal(); });
    const first = $('input:not([type=checkbox]):not([disabled]), textarea, select', wrap);
    if (first) setTimeout(() => first.focus(), 30);
    return wrap;
  }
  document.addEventListener('keydown', (e) => {
    const m = $('.modal-wrap');
    if (e.key !== 'Escape' || !m) return;
    if (m.sticky && m.dataset.changed === '1' && !confirm('Close without sending? What you wrote will be lost.')) return;
    closeModal();
  });
  function closeModal() {
    const m = $('.modal-wrap');
    if (m) { m.remove(); document.body.classList.remove('noscroll'); }
  }

  /* ---------------- email ---------------- */
  const firstName = (c) => String(c.name || '').trim().split(/\s+/)[0] || 'there';
  function longDate(s) { const d = parseLocal(s); return d ? d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : ''; }
  function timeOf(s) { const d = parseLocal(s); return d && s.length > 10 ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''; }
  const PHONE = '(512) 766-9089';
  const TEMPLATES = {
    blank: { name: 'Blank', make: (c) => ({ subject: '', body: 'Hi ' + firstName(c) + ',\n\n' }) },
    insp: {
      name: 'Inspection confirmation',
      make: (c, j) => ({
        subject: 'Your attic inspection – ' + (j && j.inspectionAt ? longDate(j.inspectionAt) + ' at ' + timeOf(j.inspectionAt) : '[date]'),
        body: 'Hi ' + firstName(c) + ',\n\nThank you for choosing Attic Safe! This email confirms your attic inspection:\n\n' +
          'Date: ' + (j && j.inspectionAt ? longDate(j.inspectionAt) : '[date]') + '\nTime: ' + (j && j.inspectionAt ? timeOf(j.inspectionAt) : '[time]') +
          '\nAddress: ' + (c.address || '[address]') + '\n\n' +
          'Please make sure we can get to the attic opening (for example, clear the closet or the spot in the garage under it), and keep pets away from that area while we work.\n\n' +
          'If you need to change the time, just reply to this email or call us at ' + PHONE + '.\n\nSee you soon!',
      }),
    },
    photos: {
      name: 'Photos of your attic',
      make: (c, j, o) => ({
        subject: 'Photos of your attic',
        body: 'Hi ' + firstName(c) + ',\n\nHere are the photos of your attic' + (c.address ? ' at ' + c.address : '') + ':\n\n' + ((o && o.link) || '[photo link]') + '\n\n' +
          'You can open the link on your phone or computer and swipe through the photos. Let me know if you have any questions.',
      }),
    },
    followup: {
      name: 'Proposal follow-up',
      make: (c) => ({
        subject: 'Following up on your attic proposal',
        body: 'Hi ' + firstName(c) + ',\n\nI wanted to follow up on the proposal I sent' + (c.address ? ' for ' + c.address : '') + '. Do you have any questions I can answer, or would you like to go ahead and schedule the work?\n\n' +
          'Just reply to this email or call me at ' + PHONE + '.',
      }),
    },
  };

  function knownEmails(c) {
    const list = [];
    if (c.email) list.push({ email: c.email, label: c.name });
    (c.contacts || []).forEach((x) => { if (x.email && !list.some((y) => y.email.toLowerCase() === x.email.toLowerCase())) list.push({ email: x.email, label: x.name + (x.role ? ' (' + x.role + ')' : '') }); });
    return list;
  }

  function openCompose(c, job, opts) {
    opts = opts || {};
    const emails = knownEmails(c);
    const tpl = TEMPLATES[opts.template || 'blank'];
    const start = opts.reply ? { subject: 'Re: ' + opts.reply.subject.replace(/^re:\s*/i, ''), body: 'Hi ' + firstName(c) + ',\n\n' } : tpl.make(c, job, opts);
    const html = '<form id="mform" novalidate>' +
      '<div class="f"><span>To</span><div class="tolist">' +
        (emails.length ? emails.map((e, i) => '<label class="check"><input type="checkbox" name="to" value="' + esc(e.email) + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(e.label) + ' <span class="muted">' + esc(e.email) + '</span></label>').join('') : '<span class="muted small">No email saved for this customer — type one below.</span>') +
        '<input name="extra" type="email" placeholder="Another email address (optional)" autocomplete="off" aria-label="Another email address"></div></div>' +
      (opts.reply ? '<p class="muted small" style="margin:10px 0 0">Replying in the same conversation: <b>' + esc(opts.reply.subject) + '</b></p>'
        : '<label class="f" style="margin-top:12px">Template<select name="tpl">' + Object.keys(TEMPLATES).map((k) => '<option value="' + k + '"' + ((opts.template || 'blank') === k ? ' selected' : '') + '>' + esc(TEMPLATES[k].name) + '</option>').join('') + '</select></label>' +
          '<label class="f" style="margin-top:12px">Subject<input name="subject" value="' + esc(start.subject) + '" autocomplete="off"></label>') +
      '<label class="f" style="margin-top:12px">Message<textarea name="body" rows="12" style="min-height:240px">' + esc(start.body) + '</textarea></label>' +
      '<p class="muted small" style="margin:8px 0 0">Sent from <b>atticsafe@gmail.com</b>. Your signature is added at the end: “Best regards, ' + esc(S.user.display || S.user.name) + ' · Attic Safe · ' + PHONE + '”.</p>' +
      '<p class="err" id="merr"></p>' +
      '<div class="row"><button class="btn primary" id="msend">Send email</button><button type="button" class="btn" data-close>Cancel</button></div></form>';
    const m = openModal(opts.reply ? 'Reply to ' + c.name : 'Email ' + c.name, html, { sticky: true });
    const f = $('#mform', m);
    let touched = false;
    f.body.addEventListener('input', () => { touched = true; m.dataset.changed = '1'; });
    if (f.tpl) f.tpl.addEventListener('change', () => {
      if (touched && !confirm('Replace what you wrote with the template?')) { return; }
      const t = TEMPLATES[f.tpl.value].make(c, job, opts);
      f.subject.value = t.subject; f.body.value = t.body; touched = false;
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#merr', m); err.textContent = '';
      const to = $$('input[name=to]:checked', f).map((x) => x.value);
      if (f.extra.value.trim()) to.push(f.extra.value.trim());
      if (!to.length) { err.textContent = 'Pick or type at least one email address.'; return; }
      const subject = f.subject ? f.subject.value.trim() : opts.reply.subject;
      if (!subject) { err.textContent = 'Add a subject.'; f.subject.focus(); return; }
      if (/\[(date|time|address|photo link)\]/.test(f.body.value + subject)) { err.textContent = 'Fill in the [date]/[time]/[address] parts first (save the inspection time on the job).'; return; }
      const btn = $('#msend', m); btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const out = await api('sendEmail', { customerId: c.id, jobId: job ? job.id : '', to, subject, body: f.body.value, threadId: opts.reply ? opts.reply.id : '' });
        closeModal();
        toast('Email sent to ' + to.join(', '));
        if (out.entry) { (S.activity[c.id] = S.activity[c.id] || []).unshift(out.entry); drawTimeline(c.id); }
        delete S.emails[c.id];
        setTimeout(() => loadEmails(c), 2500); // Gmail needs a moment to show the new message
        if (opts.onSent) opts.onSent();
      } catch (e2) {
        btn.disabled = false; btn.textContent = 'Send email';
        err.textContent = /too many times|quota/i.test(e2.message) ? 'Gmail’s daily sending limit is reached. Try again tomorrow, or send this one from Gmail.' : e2.message;
      }
    });
  }

  async function loadEmails(c) {
    const box = $('#emails');
    if (!box) return;
    if (!knownEmails(c).length) { box.innerHTML = '<div class="muted small">Add an email address to this customer to see your emails with them here.</div>'; return; }
    if (S.emails[c.id]) drawEmails(c);
    try {
      const out = await api('emails', { customerId: c.id });
      S.emails[c.id] = out.threads;
      drawEmails(c);
    } catch (err) {
      if ($('#emails') && !S.emails[c.id]) $('#emails').innerHTML = '<div class="err">' + esc(err.message) + '</div>';
    }
  }
  function drawEmails(c) {
    const box = $('#emails');
    if (!box) return;
    const list = S.emails[c.id] || [];
    box.innerHTML = list.length ? list.map((t, i) =>
      '<div class="em' + (t.waiting ? ' waiting' : '') + '"><div style="min-width:0;flex:1">' +
        '<div class="em-subj">' + esc(t.subject) + (t.count > 1 ? ' <span class="muted">(' + t.count + ')</span>' : '') + (t.waiting ? ' <span class="chip s-proposal">Customer wrote last</span>' : '') + '</div>' +
        '<div class="em-snip">' + esc(t.snippet) + '</div>' +
        '<div class="tl-when">' + esc(ago(t.lastAt)) + ' · ' + esc(t.lastFrom === 'us' ? 'from Attic Safe' : 'from ' + t.lastFrom.replace(/<.*>/, '').trim()) + '</div></div>' +
        '<div class="em-act"><button type="button" class="btn" data-reply="' + i + '">Reply</button><a class="btn" href="' + esc(t.link) + '" target="_blank" rel="noopener">Open in Gmail</a></div></div>').join('')
      : '<div class="muted small">No emails with ' + esc(knownEmails(c).map((x) => x.email).join(', ')) + ' yet.</div>';
    $$('[data-reply]', box).forEach((b) => {
      b.onclick = () => {
        const js = jobsOf(c.id);
        openCompose(c, js[js.length - 1], { reply: list[Number(b.dataset.reply)] });
      };
    });
  }

  /* ---------------- calendar ---------------- */
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  function calEvents(from, to) {
    const out = [];
    S.jobs.forEach((j) => {
      if (j.stage === 'lost') return;
      if (S.who !== 'all' && j.owner !== S.who) return;
      const c = custById(j.customerId); if (!c) return;
      if (S.calShow !== 'job' && j.inspectionAt) {
        const d = j.inspectionAt.slice(0, 10);
        if (d >= from && d <= to) out.push({ kind: 'insp', date: d, sort: j.inspectionAt, time: timeOf(j.inspectionAt), job: j, cust: c });
      }
      if (S.calShow !== 'insp' && j.jobDate) {
        const end = j.endDate && j.endDate >= j.jobDate ? j.endDate : j.jobDate;
        let d = parseLocal(j.jobDate), n = 0;
        const total = Math.round((parseLocal(end) - d) / 86400000) + 1;
        while (ymd(d) <= end && n < 60) {
          const s = ymd(d);
          if (s >= from && s <= to) out.push({ kind: 'job', date: s, sort: s + 'T00:00', time: total > 1 ? 'Day ' + (n + 1) + ' of ' + total : 'Job', job: j, cust: c });
          d = addDays(d, 1); n++;
        }
      }
    });
    return out.sort((a, b) => (a.sort < b.sort ? -1 : 1));
  }
  function evHtml(e, compact) {
    const multi = jobsOf(e.cust.id).length > 1;
    return '<a class="ev ' + e.kind + '" href="#/c/' + esc(e.cust.id) + '/j/' + esc(e.job.id) + '" title="' + esc(e.cust.name + ' — ' + (e.kind === 'insp' ? 'inspection' : e.job.title)) + '">' +
      '<span class="ev-t">' + esc(e.time) + '</span> <span class="ev-n">' + esc(compact ? e.cust.name.split(' ')[0] + (e.cust.name.split(' ')[1] ? ' ' + e.cust.name.split(' ')[1][0] + '.' : '') : e.cust.name) + '</span>' +
      (compact ? '' : '<span class="ev-s">' + esc(e.kind === 'insp' ? 'Inspection · ' + cityOf(e.cust.address) : (multi ? e.job.title + ' · ' : '') + cityOf(e.cust.address)) + '</span>') + '</a>';
  }

  function renderCalendar() {
    const anchor = parseLocal(S.calDate) || new Date();
    const mode = S.calMode;
    let from, to, heading, days = [];
    if (mode === 'week') {
      const start = addDays(anchor, -anchor.getDay());
      for (let i = 0; i < 7; i++) days.push(addDays(start, i));
      from = ymd(days[0]); to = ymd(days[6]);
      const sameMonth = days[0].getMonth() === days[6].getMonth();
      heading = days[0].toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) + ' – ' + days[6].toLocaleDateString('en-US', sameMonth ? { day: 'numeric' } : { month: 'long', day: 'numeric' }) + ', ' + days[6].getFullYear();
    } else {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const start = addDays(first, -first.getDay());
      for (let i = 0; i < 42; i++) days.push(addDays(start, i));
      from = ymd(days[0]); to = ymd(days[41]);
      heading = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    const evs = calEvents(from, to);
    const by = {};
    evs.forEach((e) => { (by[e.date] = by[e.date] || []).push(e); });
    const today = todayStr();
    const month = anchor.getMonth();
    const sel = S.calDay && S.calDay >= from && S.calDay <= to ? S.calDay : (today >= from && today <= to ? today : from);

    let grid;
    if (mode === 'week') {
      grid = '<div class="cal-week">' + days.map((d) => {
        const s = ymd(d), list = by[s] || [];
        return '<div class="wday' + (s === today ? ' today' : '') + '" data-day="' + s + '"><div class="wday-h"><span>' + d.toLocaleDateString('en-US', { weekday: 'short' }) + '</span><b>' + d.getDate() + '</b>' +
          '<button type="button" class="addbtn" data-book="' + s + '" aria-label="Book an inspection on ' + esc(d.toDateString()) + '">+</button></div>' +
          '<div class="evs">' + (list.length ? list.map((e) => evHtml(e, false)).join('') : '<div class="none">—</div>') + '</div></div>';
      }).join('') + '</div>';
    } else {
      grid = '<div class="cal-month"><div class="dow">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((n) => '<span>' + n + '</span>').join('') + '</div><div class="mgrid">' +
        days.map((d) => {
          const s = ymd(d), list = by[s] || [];
          return '<button type="button" class="mday' + (d.getMonth() !== month ? ' other' : '') + (s === today ? ' today' : '') + (s === sel ? ' sel' : '') + '" data-pick="' + s + '" aria-label="' + esc(d.toDateString() + ', ' + list.length + ' item' + (list.length === 1 ? '' : 's')) + '">' +
            '<span class="mnum">' + d.getDate() + '</span>' +
            '<span class="mchips">' + list.slice(0, 3).map((e) => '<span class="mchip ' + e.kind + '">' + esc((e.kind === 'insp' ? e.time.replace(':00', '').replace(' ', '').toLowerCase() + ' ' : '') + e.cust.name.split(' ')[0]) + '</span>').join('') +
            (list.length > 3 ? '<span class="more">+' + (list.length - 3) + ' more</span>' : '') + '</span>' +
            '<span class="mdots">' + list.slice(0, 5).map((e) => '<i class="' + e.kind + '"></i>').join('') + '</span></button>';
        }).join('') + '</div></div>' +
        '<section class="card dayview"><div class="row"><h2>' + esc(longDate(sel)) + '</h2><span class="spacer"></span><button type="button" class="btn" data-book="' + sel + '">+ Book inspection this day</button></div>' +
        '<div class="evs" style="margin-top:10px">' + ((by[sel] || []).length ? by[sel].map((e) => evHtml(e, false)).join('') : '<div class="muted small">Nothing booked.</div>') + '</div></section>';
    }

    const noDate = S.jobs.filter((j) => (S.who === 'all' || j.owner === S.who) && ((j.stage === 'inspection' && !j.inspectionAt) || ((j.stage === 'signed' || j.stage === 'scheduled') && !j.jobDate)));
    const html = '<div class="page-head"><div><h1>' + esc(heading) + '</h1><p class="muted small" style="margin:6px 0 0">Only in the CRM — nothing goes to your personal calendar.</p></div>' +
      '<div class="row"><div class="seg" role="group" aria-label="View">' +
        '<button type="button" data-mode="week" class="' + (mode === 'week' ? 'on' : '') + '" aria-pressed="' + (mode === 'week') + '">Week</button>' +
        '<button type="button" data-mode="month" class="' + (mode === 'month' ? 'on' : '') + '" aria-pressed="' + (mode === 'month') + '">Month</button></div>' +
        '<button type="button" class="btn" data-nav="-1" aria-label="Previous">‹</button><button type="button" class="btn" data-nav="0">Today</button><button type="button" class="btn" data-nav="1" aria-label="Next">›</button>' +
        '<button type="button" class="btn primary" data-book="">+ Book inspection</button></div></div>' +
      '<div class="row" style="margin-bottom:12px">' +
        [['both', 'Everything'], ['insp', 'Inspections'], ['job', 'Jobs']].map(([id, l]) => '<button type="button" class="pill' + (S.calShow === id ? ' on' : '') + '" data-show="' + id + '" aria-pressed="' + (S.calShow === id) + '">' + l + '</button>').join('') +
        '<span style="width:10px"></span>' +
        [['all', 'Everyone']].concat(S.users.map((u) => [u.id, u.name])).map(([id, l]) => '<button type="button" class="pill' + (S.who === id ? ' on' : '') + '" data-who="' + esc(id) + '" aria-pressed="' + (S.who === id) + '">' + esc(l) + '</button>').join('') +
        '<span class="legend"><i class="insp"></i>Inspection <i class="job"></i>Job</span></div>' +
      grid +
      (noDate.length ? '<section class="card" style="margin-top:16px"><h2>Needs a date</h2><div class="nodate">' + noDate.map((j) => {
        const c = custById(j.customerId) || { name: '?' };
        return '<a class="chip" href="#/c/' + esc(j.customerId) + '/j/' + esc(j.id) + '">' + esc(c.name) + ' · ' + esc(j.stage === 'inspection' ? 'inspection time' : 'job date') + '</a>';
      }).join('') + '</div></section>' : '');
    app.innerHTML = shell('calendar', html);
    bindShell();
    $$('[data-mode]').forEach((b) => { b.onclick = () => { S.calMode = b.dataset.mode; localStorage.setItem('crm.calMode', S.calMode); renderCalendar(); }; });
    $$('[data-show]').forEach((b) => { b.onclick = () => { S.calShow = b.dataset.show; renderCalendar(); }; });
    $$('[data-who]').forEach((b) => { b.onclick = () => { S.who = b.dataset.who; localStorage.setItem('crm.who', S.who); renderCalendar(); }; });
    $$('[data-nav]').forEach((b) => {
      b.onclick = () => {
        const n = Number(b.dataset.nav);
        if (!n) { S.calDate = today; S.calDay = today; }
        else if (mode === 'week') S.calDate = ymd(addDays(anchor, 7 * n));
        else { S.calDate = ymd(new Date(anchor.getFullYear(), anchor.getMonth() + n, 1)); S.calDay = ''; }
        renderCalendar();
      };
    });
    $$('[data-pick]').forEach((b) => { b.onclick = () => { S.calDay = b.dataset.pick; renderCalendar(); }; });
    $$('[data-book]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openBook(b.dataset.book); }; });
  }

  function openBook(day, preset) {
    const when = (day || todayStr()) + 'T09:00';
    const html = '<form id="bform" novalidate>' +
      '<label class="f">Customer<input name="q" placeholder="Type a name, phone or address" autocomplete="off"' + (preset ? ' value="' + esc(preset.name) + '"' : '') + '></label>' +
      '<div id="bres" class="bres"></div>' +
      '<p class="muted small" style="margin:6px 0 0">New customer? <a href="#/new" id="bnew">Add them first</a> — you can book the inspection on the same screen.</p>' +
      '<div id="bjobs"></div>' +
      '<label class="f" style="margin-top:12px">Inspection date &amp; time<input name="when" type="datetime-local" value="' + esc(when) + '" required></label>' +
      '<label class="check" style="margin-top:12px"><input type="checkbox" name="confirm" checked> <span id="bconf">Email the customer a confirmation</span></label>' +
      '<p class="err" id="berr"></p>' +
      '<div class="row"><button class="btn primary" id="bsave">Book inspection</button><button type="button" class="btn" data-close>Cancel</button></div></form>';
    const m = openModal('Book an inspection', html);
    const f = $('#bform', m);
    let picked = preset || null, userUnticked = false;
    $('#bnew', m).onclick = () => closeModal();
    f.confirm.addEventListener('change', () => { userUnticked = !f.confirm.checked; });
    const draw = () => {
      const q = f.q.value.trim().toLowerCase(), dg = q.replace(/\D/g, '');
      const hits = picked ? [] : S.customers.filter((c) => q && (c.name.toLowerCase().includes(q) || (c.address || '').toLowerCase().includes(q) || (dg.length >= 3 && String(c.phone).replace(/\D/g, '').includes(dg)))).slice(0, 6);
      $('#bres', m).innerHTML = hits.map((c) => '<button type="button" class="bhit" data-c="' + esc(c.id) + '"><b>' + esc(c.name) + '</b> <span class="muted">' + esc(c.address || c.phone || '') + '</span></button>').join('');
      $$('[data-c]', m).forEach((b) => { b.onclick = () => { picked = custById(b.dataset.c); f.q.value = picked.name; draw(); }; });
      const js = picked ? jobsOf(picked.id).filter((j) => j.stage !== 'lost' && j.stage !== 'paid' && j.stage !== 'completed') : [];
      $('#bjobs', m).innerHTML = picked ? '<div class="f" style="margin-top:12px"><span>For which job?</span>' +
        js.map((j, i) => '<label class="check"><input type="radio" name="job" value="' + esc(j.id) + '"' + (i === js.length - 1 ? ' checked' : '') + '> ' + esc(j.title) + ' <span class="muted">(' + esc(STAGE_NAME[j.stage]) + ')</span></label>').join('') +
        '<label class="check"><input type="radio" name="job" value=""' + (js.length ? '' : ' checked') + '> A new job: “Attic inspection”</label></div>' : '';
      const em = picked ? knownEmails(picked)[0] : null;
      f.confirm.disabled = !em;
      f.confirm.checked = !!em && !userUnticked;
      $('#bconf', m).textContent = em ? 'Email ' + em.email + ' a confirmation' : (picked ? 'No email saved — no confirmation will be sent' : 'Email the customer a confirmation');
    };
    f.q.addEventListener('input', () => { if (picked && f.q.value !== picked.name) picked = null; draw(); });
    draw();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#berr', m); err.textContent = '';
      if (!picked) { err.textContent = 'Pick a customer from the list.'; f.q.focus(); return; }
      if (!f.when.value) { err.textContent = 'Pick the date and time.'; return; }
      const jobId = ($('input[name=job]:checked', f) || {}).value || '';
      const old = S.jobs.find((x) => x.id === jobId);
      const btn = $('#bsave', m); btn.disabled = true; btn.textContent = 'Booking…';
      try {
        const job = old ? { id: old.id, customerId: picked.id, inspectionAt: f.when.value, stage: old.stage === 'lead' ? 'inspection' : old.stage }
          : { customerId: picked.id, title: 'Attic inspection', stage: 'inspection', inspectionAt: f.when.value, owner: picked.owner || S.user.id };
        const out = await api('saveJob', { job });
        if (old) Object.assign(old, out.job); else S.jobs.push(out.job);
        ensurePhotoLink(old || out.job).catch(() => {});
        saveCache(); delete S.activity[picked.id];
        const sendIt = f.confirm.checked;
        closeModal();
        S.calDay = f.when.value.slice(0, 10); S.calDate = S.calDay;
        render();
        toast('Inspection booked: ' + picked.name + ', ' + fmtDateTime(out.job.inspectionAt));
        if (sendIt) openCompose(picked, out.job, { template: 'insp' });
      } catch (e2) { btn.disabled = false; btn.textContent = 'Book inspection'; err.textContent = e2.message; }
    });
  }

  /* ---------------- photos (uses the photo app's own backend, so Issac's app and the CRM share the same folders) ---------------- */
  const PCFG = window.CRM_CONFIG || {};
  const PHOTO_API = PCFG.PHOTOS_API_URL || '';
  const LINK_BASE = PCFG.CUSTOMER_LINK_BASE || 'https://photos.atticsafe.com/v';
  const PSTAGES = [['before', 'Before'], ['during', 'During'], ['after', 'After']];
  const PSTAGE_NAME = { before: 'Before', during: 'During', after: 'After', '': 'Other' };
  const customerUrl = (t) => LINK_BASE + '#' + t;
  const thumbsCache = new Map();
  const linking = new Map();

  async function papi(action, data, timeout) {
    if (!PHOTO_API) throw new Error('The photo app address is not set (config.js).');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || 45000);
    let res;
    try {
      res = await fetch(PHOTO_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action, pin: S.pin }, data || {})), signal: ctrl.signal });
    } catch (e) {
      throw Object.assign(new Error(e.name === 'AbortError' ? 'Google Drive is slow right now. Try again.' : 'No connection. Check the signal and try again.'), { code: 'network' });
    } finally { clearTimeout(timer); }
    let out;
    try { out = await res.json(); } catch (e) { throw new Error('The photo app did not answer properly. Try again.'); }
    if (!out.ok) {
      if (out.error === 'bad_pin') throw new Error('Your PIN is not set up in the photo app.');
      if (out.error === 'not_allowed') throw new Error('Only owners can do that.');
      throw new Error(out.message || out.error || 'Something went wrong.');
    }
    return out;
  }

  const PHOTO_STAGES = ['inspection', 'proposal', 'signed', 'scheduled', 'completed', 'paid'];
  // Make (or find) the customer's photo folder and remember it on the job. The photo app finds an existing
  // folder with the same name + address, so customers already in the photo app are linked, not duplicated.
  function ensurePhotoLink(job, force) {
    if (!job || job.photoJobId || !PHOTO_API) return Promise.resolve(job && job.photoJobId);
    if (!force && PHOTO_STAGES.indexOf(job.stage) < 0) return Promise.resolve('');
    if (linking.has(job.id)) return linking.get(job.id);
    const c = custById(job.customerId);
    if (!c) return Promise.resolve('');
    const sibling = jobsOf(c.id).find((x) => x.photoJobId);
    const p = (async () => {
      const pid = sibling ? sibling.photoJobId : (await papi('createJob', { customer: c.name, address: c.address || '' }, 30000)).job.id;
      const out = await api('saveJob', { job: { id: job.id, customerId: job.customerId, photoJobId: pid }, quiet: true });
      Object.assign(job, out.job); saveCache();
      return pid;
    })().finally(() => linking.delete(job.id));
    linking.set(job.id, p);
    return p;
  }

  function defaultUploadStage(job) {
    const saved = localStorage.getItem('crm.pstage.' + job.id);
    if (saved) return saved;
    if (job.stage === 'scheduled' || job.stage === 'signed') return 'during';
    if (job.stage === 'completed' || job.stage === 'paid') return 'after';
    return 'before';
  }

  function photoSectionHtml(job) {
    return '<section class="card" id="photos-card"><div class="row"><h2>Photos &amp; videos</h2><span class="muted small" id="ph-sum"></span><span class="spacer"></span>' +
      '<a class="btn" id="ph-drive" target="_blank" rel="noopener" hidden>Open in Drive</a></div>' +
      '<div id="ph-body" style="margin-top:12px"><div class="muted small">Loading…</div></div></section>';
  }

  async function loadPhotos(c, job, opts) {
    const body = $('#ph-body');
    if (!body || !job) return;
    if (!job.photoJobId) {
      if (PHOTO_STAGES.indexOf(job.stage) < 0) {
        body.innerHTML = '<div class="muted small">A photo folder is made by itself when an inspection is booked, and Issac sees this customer in his photo app.</div>' +
          '<button type="button" class="btn" id="ph-setup" style="margin-top:10px">Set up photos now</button>';
        $('#ph-setup').onclick = () => { body.innerHTML = '<div class="muted small">Setting up…</div>'; ensurePhotoLink(job, true).then(() => loadPhotos(c, job)).catch((e) => { body.innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }); };
        return;
      }
      body.innerHTML = '<div class="muted small">Setting up the photo folder…</div>';
      try { await ensurePhotoLink(job); } catch (e) { body.innerHTML = '<div class="err">' + esc(e.message) + '</div><button type="button" class="btn" id="ph-retry">Try again</button>'; $('#ph-retry').onclick = () => loadPhotos(c, job); return; }
    }
    const pid = job.photoJobId;
    let st = S.photos[pid];
    if (st) drawPhotos(c, job);
    if (!st || (opts && opts.fresh) || Date.now() - st.at > 60000) {
      try {
        const r = await papi('jobPhotos', { jobId: pid }, 60000);
        S.photos[pid] = { list: r.job.photos || [], token: r.job.shareToken || '', url: r.job.url, at: Date.now(), filter: st ? st.filter : 'all' };
        drawPhotos(c, job);
      } catch (e) {
        if (!st && $('#ph-body')) $('#ph-body').innerHTML = '<div class="err">' + esc(/deleted in Drive|not inside/i.test(e.message) ? 'This customer’s photo folder was deleted in Drive.' : e.message) + '</div>';
      }
    }
  }

  function drawPhotos(c, job) {
    const body = $('#ph-body');
    const st = S.photos[job.photoJobId];
    if (!body || !st) return;
    const list = st.list;
    const n = (k) => list.filter((p) => (p.stage || '') === k).length;
    const vids = list.filter((p) => p.isVideo).length;
    $('#ph-sum').textContent = list.length ? (list.length - vids) + ' photo' + (list.length - vids === 1 ? '' : 's') + (vids ? ' · ' + vids + ' video' + (vids === 1 ? '' : 's') : '') : '';
    const drive = $('#ph-drive'); if (drive && st.url) { drive.href = st.url; drive.hidden = false; }
    const filt = st.filter || 'all';
    const shown = list.filter((p) => filt === 'all' || (p.stage || '') === filt);
    const ustage = defaultUploadStage(job);
    const upHtml = '<div class="ph-up"><span class="small muted">New photos go to:</span><div class="seg" role="group" aria-label="Stage for new photos">' +
      PSTAGES.map(([k, l]) => '<button type="button" data-ust="' + k + '" class="' + (ustage === k ? 'on' : '') + '" aria-pressed="' + (ustage === k) + '">' + l + '</button>').join('') + '</div>' +
      '<label class="btn primary ph-add"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg> Take / add photos &amp; videos' +
      '<input type="file" id="ph-input" accept="image/*,video/*" multiple hidden></label></div>' +
      '<div id="ph-progress" class="ph-progress" hidden></div>';
    const tabs = list.length ? '<div class="pills" style="margin:14px 0 10px">' + [['all', 'All', list.length]].concat(PSTAGES.map(([k, l]) => [k, l, n(k)])).concat(n('') ? [['', 'Other', n('')]] : []).map(([k, l, cnt]) =>
      '<button type="button" class="pill' + (filt === k ? ' on' : '') + '" data-pf="' + k + '">' + l + ' ' + cnt + '</button>').join('') + '</div>' : '';
    const grid = list.length ? '<div class="ph-grid">' + shown.slice(0, 200).map((p) =>
      '<button type="button" class="ph-tile' + (p.isVideo ? ' video' : '') + '" data-pid="' + esc(p.id) + '" aria-label="' + esc((p.isVideo ? 'Video' : 'Photo') + ' ' + p.date + ' ' + p.time + ' ' + PSTAGE_NAME[p.stage || '']) + '">' +
      '<img alt="" data-tid="' + esc(p.id) + '"' + (thumbsCache.get(p.id) ? ' src="' + thumbsCache.get(p.id) + '"' : '') + '>' + (p.isVideo ? '<span class="play">▶</span>' : '') +
      (p.shown ? '<span class="eye">Customer sees</span>' : '') + '</button>').join('') + '</div>' +
      (shown.length > 200 ? '<p class="muted small">Showing the newest 200. Open in Drive to see all.</p>' : '')
      : '<div class="muted small" style="margin-top:12px">No photos yet. Issac’s uploads from the photo app show up here too.</div>';
    const shownCount = list.filter((p) => p.shown).length;
    const link = '<div class="ph-link">' + (st.token
      ? '<div class="small"><b>Customer photo link</b> · ' + shownCount + ' of ' + list.length + ' visible. Open a photo and tick “Customer sees this”.</div>' +
        '<div class="row" style="margin-top:6px"><input class="linkbox" readonly value="' + esc(customerUrl(st.token)) + '" aria-label="Customer photo link">' +
        '<button type="button" class="btn" id="ph-copy">Copy</button><button type="button" class="btn" id="ph-mail">Email it</button><button type="button" class="btn link" id="ph-off">Turn off link</button></div>'
      : '<div class="row"><span class="small muted">Share chosen photos with the customer on photos.atticsafe.com.</span><span class="spacer"></span><button type="button" class="btn" id="ph-share">Create customer link</button></div>') + '</div>';
    body.innerHTML = upHtml + tabs + grid + link;
    drawUploadProgress();
    $$('[data-ust]', body).forEach((b) => { b.onclick = () => { localStorage.setItem('crm.pstage.' + job.id, b.dataset.ust); drawPhotos(c, job); }; });
    $$('[data-pf]', body).forEach((b) => { b.onclick = () => { st.filter = b.dataset.pf; drawPhotos(c, job); }; });
    $('#ph-input').addEventListener('change', (e) => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) queueUploads(c, job, files, defaultUploadStage(job)); });
    $$('.ph-tile', body).forEach((t) => { t.onclick = () => openViewer(c, job, shown, shown.findIndex((p) => p.id === t.dataset.pid)); });
    if ($('#ph-share')) $('#ph-share').onclick = async () => {
      const b = $('#ph-share'); b.disabled = true; b.textContent = 'Creating…';
      try { const r = await papi('share', { jobId: job.photoJobId }); st.token = r.token; drawPhotos(c, job); toast(shownCount ? 'Link created' : 'Link created — now open photos and tick “Customer sees this”'); }
      catch (e) { b.disabled = false; b.textContent = 'Create customer link'; toast(e.message, { bad: true }); }
    };
    if ($('#ph-copy')) $('#ph-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(customerUrl(st.token)); toast('Link copied'); } catch (e) { $('.linkbox').select(); toast('Press and hold the link to copy it'); }
    };
    if ($('#ph-mail')) $('#ph-mail').onclick = () => openCompose(c, job, { template: 'photos', link: customerUrl(st.token) });
    if ($('#ph-off')) $('#ph-off').onclick = async () => {
      if (!confirm('Turn off the customer photo link? Anyone who has it will no longer see the photos. You can make a new link later.')) return;
      try { await papi('unshare', { jobId: job.photoJobId }); st.token = ''; drawPhotos(c, job); toast('Link turned off'); } catch (e) { toast(e.message, { bad: true }); }
    };
    loadThumbs(shown.slice(0, 200).map((p) => p.id).filter((id) => !thumbsCache.has(id)));
  }

  let thumbQueue = [], thumbBusy = 0;
  function loadThumbs(ids) {
    ids.forEach((id) => { if (thumbQueue.indexOf(id) < 0) thumbQueue.push(id); });
    while (thumbBusy < 2 && thumbQueue.length) pumpThumbs();
  }
  async function pumpThumbs() {
    const batch = thumbQueue.splice(0, 12);
    if (!batch.length) return;
    thumbBusy++;
    try {
      const r = await papi('thumbs', { ids: batch }, 60000);
      Object.keys(r.thumbs || {}).forEach((id) => {
        if (r.thumbs[id]) { thumbsCache.set(id, r.thumbs[id]); $$('img[data-tid="' + id + '"]').forEach((img) => { img.src = r.thumbs[id]; }); }
      });
    } catch (e) { /* tiles stay grey; next visit tries again */ }
    thumbBusy--;
    if (thumbQueue.length) pumpThumbs();
  }

  function openViewer(c, job, list, i) {
    if (i < 0 || !list[i]) return;
    const p = list[i];
    const st = S.photos[job.photoJobId];
    const html = '<div class="viewer"><div class="vimg">' +
      (thumbsCache.get(p.id) ? '<img id="v-img" src="' + thumbsCache.get(p.id) + '" alt="">' : '<img id="v-img" alt="">') +
      (p.isVideo ? '<a class="btn primary vplay" href="' + esc(p.url) + '" target="_blank" rel="noopener">▶ Play video in Drive</a>' : '<div class="vload" id="v-load">Loading full photo…</div>') +
      (i > 0 ? '<button type="button" class="vnav prev" id="v-prev" aria-label="Previous">‹</button>' : '') +
      (i < list.length - 1 ? '<button type="button" class="vnav next" id="v-next" aria-label="Next">›</button>' : '') + '</div>' +
      '<div class="vinfo"><div class="small muted">' + esc([p.date, p.time, p.worker ? 'by ' + p.worker : '', (i + 1) + ' of ' + list.length].filter(Boolean).join(' · ')) + '</div>' +
      (p.note ? '<div class="small" style="margin-top:4px">' + esc(p.note) + '</div>' : '') +
      '<div class="row" style="margin-top:10px"><label class="check"><input type="checkbox" id="v-shown"' + (p.shown ? ' checked' : '') + '> Customer sees this' + (st && !st.token ? ' <span class="muted small">(make a customer link first)</span>' : '') + '</label>' +
      '<span class="spacer"></span><label class="f" style="flex-direction:row;align-items:center;gap:8px">Stage<select id="v-stage" style="width:auto">' + [['before', 'Before'], ['during', 'During'], ['after', 'After'], ['', 'Other']].map(([k, l]) => '<option value="' + k + '"' + ((p.stage || '') === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
      '<a class="btn" href="' + esc(p.url) + '" target="_blank" rel="noopener">Open in Drive</a></div></div></div>';
    const m = openModal((p.isVideo ? 'Video' : 'Photo') + ' · ' + PSTAGE_NAME[p.stage || ''], html);
    m.querySelector('.modal').classList.add('wide');
    if ($('#v-prev', m)) $('#v-prev', m).onclick = () => openViewer(c, job, list, i - 1);
    if ($('#v-next', m)) $('#v-next', m).onclick = () => openViewer(c, job, list, i + 1);
    m.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' && i > 0) openViewer(c, job, list, i - 1); if (e.key === 'ArrowRight' && i < list.length - 1) openViewer(c, job, list, i + 1); });
    if (!p.isVideo) {
      papi('image', { id: p.id }, 90000).then((r) => { const img = $('#v-img', m); if (img && document.body.contains(img)) { img.src = r.image; const l = $('#v-load', m); if (l) l.remove(); } })
        .catch(() => { const l = $('#v-load', m); if (l) l.textContent = 'Could not load the full photo.'; });
    }
    const save = async (change) => {
      const old = { shown: p.shown, stage: p.stage };
      Object.assign(p, change);
      try {
        const r = await papi('setPhoto', Object.assign({ id: p.id }, change), 30000);
        Object.assign(p, { shown: r.photo.shown, stage: r.photo.stage });
        if (st) { const o = st.list.find((x) => x.id === p.id); if (o) Object.assign(o, { shown: p.shown, stage: p.stage }); }
        toast('shown' in change ? (p.shown ? 'The customer can see this' : 'Hidden from the customer') : 'Moved to ' + PSTAGE_NAME[p.stage || '']);
        drawPhotos(c, job);
      } catch (e) { Object.assign(p, old); toast(e.message, { bad: true }); if ($('#v-shown', m)) $('#v-shown', m).checked = !!p.shown; }
    };
    $('#v-shown', m).onchange = (e) => save({ shown: e.target.checked });
    $('#v-stage', m).onchange = (e) => save({ stage: e.target.value });
  }

  /* uploads: same sizes and Drive folders as the photo app (1600 px photo + screen copy + small preview) */
  const upQ = [];
  let upRunning = 0;
  function upStats() {
    const mine = upQ.filter((u) => !u.cleared);
    return { total: mine.length, done: mine.filter((u) => u.status === 'done').length, failed: mine.filter((u) => u.status === 'error').length, active: mine.filter((u) => u.status === 'uploading' || u.status === 'pending') };
  }
  function drawUploadProgress() {
    const el = $('#ph-progress');
    if (!el) return;
    const s = upStats();
    if (!s.total) { el.hidden = true; return; }
    el.hidden = false;
    const vid = s.active.find((u) => u.kind === 'video' && u.status === 'uploading');
    el.innerHTML = (s.active.length ? 'Uploading ' + (s.done + s.failed + 1) + ' of ' + s.total + (vid ? ' — video ' + Math.floor((vid.progress || 0) * 100) + '%' : '') + '… keep the CRM open'
      : '✓ ' + s.done + ' uploaded' + (s.failed ? ' · ' + s.failed + ' failed' : '')) +
      (s.failed && !s.active.length ? ' <button type="button" class="btn link" id="ph-retryup">Try the failed ones again</button>' : '') +
      '<div class="bar"><i style="width:' + Math.round(100 * (s.done + s.failed + (vid ? vid.progress || 0 : 0)) / s.total) + '%"></i></div>';
    const rb = $('#ph-retryup');
    if (rb) rb.onclick = () => { upQ.forEach((u) => { if (u.status === 'error') { u.status = 'pending'; u.attempts = 0; } }); pumpUploads(); drawUploadProgress(); };
  }
  function queueUploads(c, job, files, stage) {
    if (!upStats().active.length) upQ.forEach((u) => { u.cleared = true; });
    files.forEach((f) => upQ.push({ id: 'crm' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), file: f, c, job, stage, status: 'pending', kind: isVideoFile(f) ? 'video' : 'photo', attempts: 0 }));
    drawUploadProgress();
    pumpUploads();
  }
  function pumpUploads() {
    while (upRunning < 2) {
      const next = upQ.find((u) => u.status === 'pending' && (u.kind === 'photo' || !upQ.some((x) => x.kind === 'video' && x.status === 'uploading')));
      if (!next) break;
      next.status = 'uploading'; upRunning++;
      uploadOne(next).then(() => { next.status = 'done'; }).catch((e) => { next.status = 'error'; next.error = e.message; })
        .finally(() => {
          upRunning--; drawUploadProgress();
          if (!upStats().active.length) {
            const s = upStats();
            toast(s.failed ? s.failed + ' could not upload — tap “Try the failed ones again”' : s.done + ' uploaded to ' + next.c.name + '’s folder', s.failed ? { bad: true } : {});
            const cur = $('#photos-card') && location.hash.indexOf('/c/' + next.c.id) >= 0;
            if (cur) loadPhotos(next.c, next.job, { fresh: true });
            else delete S.photos[next.job.photoJobId];
          }
          pumpUploads();
        });
    }
    drawUploadProgress();
  }
  const isVideoFile = (f) => /^video\//.test(f.type) || /\.(mov|mp4|m4v|3gp|webm)$/i.test(f.name || '');
  const videoMime = (f) => (f.type && /^video\//.test(f.type) ? f.type : (/\.mov$/i.test(f.name || '') ? 'video/quicktime' : 'video/mp4'));
  function canvasToBlob(canvas, type, q) { return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error('Could not read the photo'))), type, q)); }
  function drawScaled(src, w, h, max) {
    const k = Math.min(1, max / Math.max(w, h));
    const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }
  async function makePreviews(cv) {
    const mid = drawScaled(cv, cv.width, cv.height, 1080);
    const view = await canvasToBlob(mid, 'image/jpeg', 0.74);
    const small = drawScaled(mid, mid.width, mid.height, 360);
    const thumb = await canvasToBlob(small, 'image/jpeg', 0.62);
    mid.width = mid.height = 0; small.width = small.height = 0;
    return { view, thumb };
  }
  function blobToBase64(blob) {
    return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
  }
  async function loadImage(file) {
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); return { img, url }; } catch (e) { URL.revokeObjectURL(url); throw e; }
  }
  function videoPoster(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      let done = false;
      const finish = (val) => { if (done) return; done = true; clearTimeout(t); v.removeAttribute('src'); try { v.load(); } catch (e) { /* */ } URL.revokeObjectURL(url); resolve(val); };
      const t = setTimeout(() => finish(null), 12000);
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.onerror = () => finish(null);
      v.onloadedmetadata = () => { try { v.currentTime = Math.min(0.6, (v.duration || 1) / 2); } catch (e) { finish(null); } };
      v.onseeked = async () => { try { if (!v.videoWidth) return finish(null); const cv = drawScaled(v, v.videoWidth, v.videoHeight, 1600); const pv = await makePreviews(cv); cv.width = cv.height = 0; finish(pv); } catch (e) { finish(null); } };
      v.src = url;
    });
  }
  async function uploadOne(u) {
    const f = u.file;
    const pid = u.job.photoJobId || await ensurePhotoLink(u.job, true);
    const takenAt = f.lastModified && f.lastModified < Date.now() + 60000 ? f.lastModified : Date.now();
    if (u.kind === 'video') return uploadVideo(u, pid, takenAt);
    let blob, thumb = '', view = '', mime = 'image/jpeg';
    try {
      const { img, url } = await loadImage(f);
      const big = drawScaled(img, img.naturalWidth, img.naturalHeight, 1600);
      URL.revokeObjectURL(url);
      blob = await canvasToBlob(big, 'image/jpeg', 0.8);
      const pv = await makePreviews(big);
      big.width = big.height = 0;
      thumb = await blobToBase64(pv.thumb); view = await blobToBase64(pv.view);
    } catch (e) { // a format this phone can't open (e.g. HEIC): send the original
      if (f.size > 12 * 1024 * 1024) throw new Error('Photo too large');
      blob = f; mime = f.type || 'image/jpeg';
    }
    const data = await blobToBase64(blob);
    let lastErr;
    for (let a = 0; a < 3; a++) {
      try { await papi('upload', { jobId: pid, clientId: u.id, takenAt, mime, note: '', stage: u.stage, retry: a > 0, data, thumb, view }, 120000); return; }
      catch (e) { lastErr = e; if (e.code !== 'network') break; await new Promise((r) => setTimeout(r, 3000 * (a + 1))); }
    }
    throw lastErr;
  }
  const CHUNK = 8 * 1024 * 1024;
  function putChunk(url, blob, start, end, total, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url, true);
      x.timeout = 10 * 60 * 1000;
      x.setRequestHeader('Content-Range', blob ? 'bytes ' + start + '-' + (end - 1) + '/' + total : 'bytes */' + total);
      if (blob && x.upload) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(start + e.loaded); };
      x.onload = () => { let range = null; try { if (/^range:/im.test(x.getAllResponseHeaders())) range = x.getResponseHeader('Range'); } catch (e) { /* */ } resolve({ status: x.status, range, text: x.responseText }); };
      x.onerror = () => reject(Object.assign(new Error('No connection'), { code: 'network' }));
      x.ontimeout = () => reject(Object.assign(new Error('Timed out'), { code: 'network' }));
      x.send(blob || null);
    });
  }
  async function uploadVideo(u, pid, takenAt) {
    const f = u.file;
    if (f.size > 4 * 1073741824) throw new Error('Video too large (max 4 GB)');
    const pv = await videoPoster(f);
    const r = await papi('startVideo', { jobId: pid, clientId: u.id, takenAt, mime: videoMime(f), size: f.size, name: f.name, note: '', stage: u.stage, retry: false, origin: location.origin }, 60000);
    let fileId = r.done ? r.fileId : null, offset = 0, unsure = false, fails = 0;
    while (!fileId) {
      if (unsure) {
        const s = await putChunk(r.uploadUrl, null, 0, 0, f.size);
        if (s.status === 200 || s.status === 201) { fileId = JSON.parse(s.text).id; break; }
        if (s.status === 308) { const m = /bytes=0-(\d+)/.exec(s.range || ''); offset = m ? Number(m[1]) + 1 : 0; }
        unsure = false;
      }
      const end = Math.min(offset + CHUNK, f.size);
      let res;
      try { res = await putChunk(r.uploadUrl, f.slice(offset, end), offset, end, f.size, (sent) => { u.progress = sent / f.size; drawUploadProgress(); }); }
      catch (e) { if (++fails > 5) throw e; unsure = true; await new Promise((ok) => setTimeout(ok, 3000)); continue; }
      if (res.status === 200 || res.status === 201) { fileId = JSON.parse(res.text).id; break; }
      if (res.status === 308) { const m = /bytes=0-(\d+)/.exec(res.range || ''); offset = m ? Number(m[1]) + 1 : end; u.progress = offset / f.size; drawUploadProgress(); continue; }
      throw new Error('Drive did not accept the video (' + res.status + ')');
    }
    await papi('finishVideo', { fileId, thumb: pv ? await blobToBase64(pv.thumb) : '', view: pv ? await blobToBase64(pv.view) : '' }, 90000);
  }
  window.addEventListener('beforeunload', (e) => { if (upStats().active.length) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------------- router ---------------- */
  function render() {
    if (!S.pin || !S.user) return renderLogin();
    const h = location.hash.replace(/^#\/?/, '');
    const p = h.split('/');
    if (p[0] === 'customers') return renderCustomers();
    if (p[0] === 'calendar') return renderCalendar();
    if (p[0] === 'new') return renderCustomerForm('');
    if (p[0] === 'c' && p[1]) {
      if (p[2] === 'edit') return renderCustomerForm(p[1]);
      return renderCustomer(p[1], p[2] === 'j' ? p[3] : '');
    }
    return renderBoard();
  }

  let lastHash = location.hash;
  window.addEventListener('hashchange', () => {
    const leavingForm = $('form[data-dirty="1"]');
    if (leavingForm && !confirm('You have changes that are not saved. Leave without saving?')) {
      history.replaceState(null, '', lastHash || '#/board');
      return;
    }
    lastHash = location.hash;
    closeModal();
    window.scrollTo(0, 0);
    render();
  });
  window.addEventListener('beforeunload', (e) => { if ($('form[data-dirty="1"]')) { e.preventDefault(); e.returnValue = ''; } });

  // Pick up changes the other person made: when the app comes back to the screen, and every 2 minutes.
  async function maybeRefresh() {
    if (!S.pin || !S.user || document.hidden) return;
    if (Date.now() - S.loadedAt < 30000) return;
    try { await refresh(true); } catch (e) { /* stay on cached data */ }
  }
  document.addEventListener('visibilitychange', maybeRefresh);

  // Pick up new versions of the app by itself (phones keep a saved copy to open fast).
  let updating = false;
  async function checkForUpdate() {
    if (updating || document.hidden) return;
    try {
      const v = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json());
      if (v && v.version && v.version !== APP_VERSION) {
        updating = true;
        if ('serviceWorker' in navigator) { const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update().catch(() => {}); }
        if (isEditing() || $('.modal-wrap')) { toast('A new version of the CRM is ready — it loads when you finish.'); updating = false; return; }
        location.reload();
      }
    } catch (e) { /* offline */ }
  }
  document.addEventListener('visibilitychange', checkForUpdate);
  setInterval(checkForUpdate, 300000);
  setTimeout(checkForUpdate, 1500);
  setInterval(maybeRefresh, 120000);

  /* ---------------- start ---------------- */
  (async function start() {
    if (!S.pin) return renderLogin();
    const cached = loadCache();
    if (cached) render(); else app.innerHTML = '<div class="loading">Loading…</div>';
    try { await refresh(cached); } catch (err) {
      if (!S.pin) return;
      if (cached) toast('Showing saved data — ' + err.message, { bad: true });
      else app.innerHTML = '<div class="loading">' + esc(err.message) + '<br><br><button class="btn" onclick="location.reload()">Try again</button></div>';
    }
  })();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
