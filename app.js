/* AtticSafe CRM — step 1: customers, jobs, stages, board, timeline. */
(function () {
  'use strict';

  const API = (window.CRM_CONFIG && window.CRM_CONFIG.API_URL) || '';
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
    showLost: false, q: '',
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
        '<a href="#/customers" class="' + (active === 'customers' ? 'on' : '') + '">Customers</a>' +
        '<a href="#/new" class="' + (active === 'new' ? 'on' : '') + '">+ New</a>' +
      '</nav>' +
      '<div class="top-right">' +
        '<form class="search-top" id="top-search" role="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
        '<input name="q" type="search" placeholder="Search name, phone, address" aria-label="Search customers" value="' + esc(S.q) + '"></form>' +
        '<button class="me" id="me" type="button" title="Signed in as ' + esc(S.user ? S.user.name : '') + ' — tap to sign out">' + esc(S.user ? S.user.name : '') + '</button>' +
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
          (c.email ? '<a class="btn" href="mailto:' + esc(c.email) + '">Email</a>' : '') +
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
        '<section class="coming"><b style="color:var(--navy)">Coming next:</b> this job’s photos and videos (from the photo app), the proposal, the service agreement and the completion report will show up right here.</section>' +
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

  /* ---------------- router ---------------- */
  function render() {
    if (!S.pin || !S.user) return renderLogin();
    const h = location.hash.replace(/^#\/?/, '');
    const p = h.split('/');
    if (p[0] === 'customers') return renderCustomers();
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
