/* AtticSafe CRM — step 1: customers, jobs, stages, board, timeline. */
(function () {
  'use strict';

  const API = (window.CRM_CONFIG && window.CRM_CONFIG.API_URL) || '';
  const APP_VERSION = '3.2.3';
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
  const SOURCES = ['Facebook ad', 'Instagram ad', 'Google', 'Website', 'Referral', 'Repeat customer', 'Yelp', 'Nextdoor', 'Other'];

  const S = {
    pin: localStorage.getItem('crm.pin') || '',
    user: null, users: [], customers: [], jobs: [],
    loadedAt: 0, activity: {},
    who: localStorage.getItem('crm.who') || 'all',
    showLost: false, q: '', emails: {}, photos: {}, proposals: {}, settings: null, fetchedAt: {},
    calMode: localStorage.getItem('crm.calMode') || 'month', calDate: '', calDay: '', calShow: 'both',
    texting: { on: false }, // the CallRail texting number (on once it is set up on the server)
  };
  const app = document.getElementById('app');

  /* ---------------- helpers ---------------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  // Whole dollars show as "$9,143"; cents always show two digits ("$914.30", not "$914.3").
  const money = (v) => (v === '' || v == null || isNaN(Number(v)) ? '' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: Math.round(Number(v) * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 }));
  const plusMoney = (v) => { const n = Number(v) || 0; return (n < 0 ? '-' : '+') + money(Math.abs(n)); };
  // Change orders: extra work found after the job started. Only signed ones count toward the total.
  function coList(j) { return j && Array.isArray(j.changeOrders) ? j.changeOrders : []; }
  function coAdded(j) { return coList(j).filter((o) => o.signedAt).reduce((t, o) => t + (Number(o.price) || 0), 0); }
  // Discounts: a promotion or reason, as a percent of the original contract price or a dollar amount.
  // Change orders are added at full price (a percent discount does not apply to them).
  function discList(j) { return j && Array.isArray(j.discounts) ? j.discounts : []; }
  const rnd2 = (n) => Math.round(n * 100) / 100;
  function discAmount(j, o) { const v = Number(o && o.value) || 0; return rnd2(o && o.kind === 'pct' ? Math.max(0, Number(j.price) || 0) * v / 100 : v); }
  function discTotal(j) { return rnd2(discList(j).reduce((t, o) => t + discAmount(j, o), 0)); }
  const discLabel = (o) => (o.name || 'Discount') + (o.kind === 'pct' ? ' (' + Number(o.value) + '%)' : '');
  const minusMoney = (v) => '-' + money(Math.abs(Number(v) || 0));
  function totalOf(j) {
    const has = j.price !== '' && j.price != null;
    if (!has && !coAdded(j)) return '';
    return rnd2((has ? Number(j.price) || 0 : 0) + coAdded(j) - discTotal(j));
  }
  function finalBalance(j) { const t = totalOf(j); return t === '' ? '' : t - (Number(j.deposit) || 0); }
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
  /* Inspection arrival window: inspectionAt is the start ("2026-12-21T10:00"), inspectionEnd the end ("12:00", same day).
     No end = one set time, like before. */
  function hm12(t) { const p = String(t || '').split(':').map(Number); return ((p[0] % 12) || 12) + ':' + String(p[1] || 0).padStart(2, '0') + ' ' + (p[0] < 12 ? 'AM' : 'PM'); }
  function inspStartOf(j) { return j && j.inspectionAt && j.inspectionAt.length > 10 ? j.inspectionAt.slice(11, 16) : ''; }
  function inspEndOf(j) { const s = inspStartOf(j); return s && j.inspectionEnd && j.inspectionEnd > s ? j.inspectionEnd : ''; }
  // "10:00 AM – 12:00 PM" (or "10:00 AM")
  function inspTimeText(j) { const s = inspStartOf(j), e = inspEndOf(j); return s ? hm12(s) + (e ? ' – ' + hm12(e) : '') : ''; }
  // "between 10:00 AM and 12:00 PM" (or "at 10:00 AM") — for emails and texts
  function inspAtText(j) { const s = inspStartOf(j), e = inspEndOf(j); return s ? (e ? 'between ' + hm12(s) + ' and ' + hm12(e) : 'at ' + hm12(s)) : ''; }
  // Short, for calendar chips: "10–12 PM", "9:30–11 AM", "11 AM–1 PM"
  function inspShort(j) {
    const s = inspStartOf(j), e = inspEndOf(j);
    if (!s) return '';
    const p = (t) => { const [h, m] = t.split(':').map(Number); return { t: ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : ''), ap: h < 12 ? 'AM' : 'PM' }; };
    if (!e) return hm12(s);
    const a = p(s), b = p(e);
    return a.ap === b.ap ? a.t + '–' + b.t + ' ' + b.ap : a.t + ' ' + a.ap + '–' + b.t + ' ' + b.ap;
  }
  function fmtInsp(j) { const t = fmtDateTime(j.inspectionAt); return t && inspEndOf(j) ? t + ' – ' + hm12(inspEndOf(j)) : t; }
  // "09:00" + 2 hours → "11:00" (never past 23:45)
  function plusHours(t, n) { const [h, m] = String(t).split(':').map(Number); const x = Math.min(h * 60 + m + n * 60, 23 * 60 + 45); return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); }
  const minsOf = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  // A short list of times every 30 minutes (6:00 AM – 10:00 PM) instead of the phone's minute-by-minute clock.
  // A saved time that isn't on the half hour stays in the list so it isn't lost.
  function timeSelect(name, value, o) {
    o = o || {};
    const list = [];
    for (let m = 6 * 60; m <= 22 * 60; m += 30) list.push(String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
    const v = String(value || '').slice(0, 5);
    if (v && list.indexOf(v) < 0) { list.push(v); list.sort(); }
    return '<select name="' + name + '" aria-label="' + esc(o.label || 'Time') + '"' + (o.required ? ' required' : '') + '>' +
      (o.blank !== undefined ? '<option value="">' + esc(o.blank) + '</option>' : '') +
      list.map((t) => '<option value="' + t + '"' + (t === v ? ' selected' : '') + '>' + hm12(t) + '</option>').join('') + '</select>';
  }
  // When the start time changes, the end moves with it and keeps the same length of window.
  function linkWindow(from, to, def) {
    let len = from.value && to.value && to.value > from.value ? minsOf(to.value) - minsOf(from.value) : (def || 120);
    from.addEventListener('change', () => { if (!from.value) return; if (to.value || from.dataset.auto === '1') to.value = plusHours(from.value, len / 60); });
    to.addEventListener('change', () => { if (from.value && to.value && to.value > from.value) len = minsOf(to.value) - minsOf(from.value); });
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
  // Zillow's own address search: goes straight to the house page when Zillow knows the address.
  const zillowUrl = (addr) => 'https://www.zillow.com/homes/' + encodeURIComponent(String(addr).trim().replace(/\s+/g, '-')).replace(/%2C/g, ',') + '_rb/';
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
      throw Object.assign(new Error('No connection. Check the signal and try again.'), { code: 'network' });
    }
    let out;
    try { out = await res.json(); } catch (e) { throw new Error('Google did not answer properly. Try again.'); }
    if (!out.ok) {
      if (out.error === 'bad_pin') { logout(true); throw new Error('Please sign in again.'); }
      if (out.error === 'not_found') throw new Error('That was deleted or changed by someone else. Refreshing…');
      throw new Error(out.message || out.error || 'Something went wrong.');
    }
    // When the server wrote a timeline entry, add it here too, so the timeline doesn't have to be reloaded.
    const cid = data && (data.customerId || (data.job && data.job.customerId));
    if (out.entry && cid && S.activity[cid] && !S.activity[cid].some((a) => a.id === out.entry.id)) S.activity[cid].unshift(out.entry);
    return out;
  }
  // Adds a timeline line once (api() may already have added it).
  function addEntry(cid, entry) {
    if (!entry) return;
    const list = S.activity[cid] = S.activity[cid] || [];
    if (!list.some((a) => a.id === entry.id)) list.unshift(entry);
  }
  // Runs fn on each item, a few at a time (much faster than one by one, without flooding Google).
  async function pool(items, n, fn) {
    const out = new Array(items.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
    return out;
  }
  // Adds a timeline note in the background (the screen doesn't wait for it).
  function noteLater(cid, jobId, type, text) {
    api('addNote', { customerId: cid, jobId, type, text }).then(() => { if ($('#tl') && location.hash.indexOf('/c/' + cid) >= 0) drawTimeline(cid); }).catch(() => {});
  }

  function saveCache() {
    try { localStorage.setItem('crm.cache', JSON.stringify({ user: S.user, users: S.users, customers: S.customers, jobs: S.jobs, settings: S.settings, texting: S.texting, at: S.loadedAt })); } catch (e) { /* full */ }
  }
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem('crm.cache') || 'null');
      if (c && c.user) Object.assign(S, { user: c.user, users: c.users, customers: c.customers, jobs: c.jobs, settings: c.settings || null, texting: c.texting || { on: false }, loadedAt: 0 });
      return !!(c && c.user);
    } catch (e) { return false; }
  }
  // The background reload updates the records already on screen (the open job card keeps pointing at the same object),
  // and never puts back an older copy over one saved here after the list was read.
  function mergeList(oldList, fresh) {
    const byId = new Map((oldList || []).map((x) => [x.id, x]));
    return (fresh || []).map((n) => {
      const o = byId.get(n.id);
      if (!o) return n;
      if (o.updatedAt && n.updatedAt && String(n.updatedAt) < String(o.updatedAt)) return o;
      return Object.assign(o, n);
    });
  }
  async function refresh(quiet) {
    const out = await api('bootstrap');
    S.user = out.user; S.users = out.users; S.customers = mergeList(S.customers, out.customers); S.jobs = mergeList(S.jobs, out.jobs); S.settings = out.settings || S.settings; if (out.mySignature !== undefined) S.mySig = out.mySignature; S.texting = out.texting || { on: false }; S.loadedAt = Date.now();
    saveCache();
    if (!quiet || !isEditing()) render();
    if (!S.leadsAt || Date.now() - S.leadsAt > 120000) loadLeads().catch(() => {}); // the "Leads" count in the menu
    syncSigned().then(() => { if (!isEditing() && /^#?\/?(board)?$/.test(location.hash.replace(/^#\/?/, '')) ) render(); });
  }
  function isEditing() { // don't re-draw under someone's fingers
    const a = document.activeElement;
    return !!(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || !!$('form[data-dirty="1"]') || (!!S.inspecting && /^#\/inspect\//.test(location.hash));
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
        '<a href="#/leads" class="' + (active === 'leads' ? 'on' : '') + '">Leads<span class="nav-badge" id="leads-badge"' + (newLeadCount() ? '' : ' hidden') + '>' + newLeadCount() + '</span></a>' +
        (crOn() ? '<a href="#/texts" class="' + (active === 'texts' ? 'on' : '') + '">Texts<span class="nav-badge" id="texts-badge"' + (S.texting.unread ? '' : ' hidden') + '>' + (S.texting.unread || 0) + '</span></a>' : '') +
        '<a href="#/inspect">Inspect</a>' +
        '<a href="#/new" class="nav-new' + (active === 'new' ? ' on' : '') + '" aria-label="New customer">+<span class="nav-new-t"> New</span></a>' +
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
    if (me) me.onclick = () => {
      const m = openModal('Signed in as ' + S.user.name, '<p class="muted small" style="margin:0 0 14px">Customers see your name as <b>' + esc(S.user.display) + '</b>. CRM version ' + APP_VERSION + '.</p>' +
        '<div class="row"><a class="btn" href="#/settings">Settings</a><span class="spacer"></span><button type="button" class="btn danger" id="signout">Sign out</button></div>');
      $('#signout', m).onclick = () => { if (confirm('Sign out of the CRM on this device?')) { closeModal(); logout(); } };
    };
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
      case 'inspection': return j.inspectionAt ? fmtInsp(j) : 'No inspection time yet';
      case 'proposal': { const ag = j.agreementId && S.signRecs && S.signRecs[j.agreementId]; return [money(totalOf(j)), 'sent ' + ago(j.stageAt), ag && ag.opens ? 'opened ' + ag.opens + '×' : ''].filter(Boolean).join(' · '); }
      case 'signed': { const n = nextWorkDay(j); return n ? 'Work ' + wdShort(n) : 'Signed ' + ago(j.stageAt) + ' · pick work days'; }
      case 'scheduled': { const n = nextWorkDay(j), l = wdList(j); return n ? 'Next: ' + wdShort(n) + (n.time ? ' · ' + hhmm(n.time) : '') + (l.length > 1 ? ' (' + l.length + ' days)' : '') : (l.length ? 'Work days done' : 'No work days yet'); }
      case 'completed': return [money(totalOf(j)), j.endDate ? 'done ' + fmtDate(j.endDate) : ''].filter(Boolean).join(' · ') || 'Done';
      case 'paid': return money(totalOf(j)) || 'Paid';
      case 'lost': return 'Lost ' + ago(j.stageAt);
      default: return '';
    }
  }
  function followUp(j) { const t = todosFor(j); return t.length ? t[0].text : ''; }
  function sortKey(j) {
    if (j.stage === 'inspection') return j.inspectionAt || '9999';
    if (j.stage === 'scheduled' || j.stage === 'signed') { const n = nextWorkDay(j); return n ? n.date + (n.time || '') : '9999'; }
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
      followupsHtml(jobs) +
      '<div class="board-wrap"><div class="board">' +
      cols.map((col) => {
        const list = jobs.filter((j) => j.stage === col.id).sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
        const total = list.reduce((s, j) => s + (Number(totalOf(j)) || 0), 0);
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
    bindTodos(jobs);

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
    // A change that arrives in the background (a customer signed) never redraws the screen under someone's fingers.
    const quietDraw = () => { if (!(opts && opts.quiet && (isEditing() || $('.modal-wrap')))) render(); };
    quietDraw();
    try {
      const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, stage } });
      Object.assign(j, out.job); saveCache(); // the timeline line comes back with the answer (see api())
      ensurePhotoLink(j).catch(() => {});
      if (!(opts && opts.quiet)) toast((custById(j.customerId) || {}).name + ' → ' + STAGE_NAME[stage], { undo: () => setStage(jobId, before.stage, { quiet: true }) });
      quietDraw();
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

  // Address suggestions while you type (Google Maps, through the CRM's server). Tap one — or ignore them and type the whole address yourself.
  function attachAddrSuggest(inp) {
    if (!inp) return;
    const wrap = inp.parentElement;
    wrap.classList.add('addr-wrap');
    const box = document.createElement('div');
    box.className = 'addr-sug'; box.hidden = true; box.setAttribute('role', 'listbox');
    wrap.appendChild(box);
    inp.setAttribute('autocomplete', 'off');
    let timer = null, seq = 0, picked = '';
    const close = () => { box.hidden = true; box.innerHTML = ''; };
    const show = (list) => {
      if (!list.length) { close(); return; }
      box.innerHTML = list.map((x, i) => '<button type="button" class="addr-opt" role="option" data-i="' + i + '"><span class="addr-pin" aria-hidden="true">📍</span>' + esc(x.address) + '</button>').join('') +
        '<div class="addr-foot">Not in the list? Just keep typing the full address.</div>';
      box.hidden = false;
      $$('.addr-opt', box).forEach((b) => {
        b.onmousedown = (e) => e.preventDefault(); // keep the keyboard / focus on the address box
        b.onclick = (e) => { e.preventDefault(); inp.value = list[Number(b.dataset.i)].address; picked = inp.value; close(); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus(); };
      });
    };
    inp.addEventListener('input', () => {
      clearTimeout(timer);
      const q = inp.value.trim();
      if (q === picked || q.length < 6) { close(); return; }
      timer = setTimeout(async () => {
        const my = ++seq;
        try { const r = await api('addrSuggest', { q }); if (my === seq && inp.value.trim() === q && document.activeElement === inp) show(r.list || []); }
        catch (e) { close(); } // no suggestions — typing still works
      }, 450);
    });
    inp.addEventListener('blur', () => setTimeout(close, 150));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }

  function renderCustomerForm(cid) {
    const c = cid ? custById(cid) : null;
    if (cid && !c) return renderMissing();
    const isNew = !c;
    // "Add to CRM" from the Leads list: the form starts filled in (you add the address and the inspection time).
    const lead = isNew && S.leadPrefill ? S.leadPrefill : null;
    const v = c || (lead ? { owner: S.user.id, contacts: [], name: lead.name, phone: lead.phone, email: lead.email, source: lead.source, notes: leadNotes(lead) } : { owner: S.user.id, contacts: [] });
    const html =
      '<a class="back" href="' + (isNew ? (lead ? '#/leads' : '#/board') : '#/c/' + esc(c.id)) + '">← ' + (isNew ? (lead ? 'Leads' : 'Back') : esc(c.name)) + '</a>' +
      '<h1 style="margin:10px 0 16px">' + (isNew ? 'New customer' : 'Edit customer') + '</h1>' +
      (lead ? '<div class="lead-from">From a lead · <b>' + esc(lead.from) + '</b> · ' + esc(leadWhen(lead.at)) + (lead.zip ? ' · Zip <b>' + esc(lead.zip) + '</b>' : '') +
        '<span class="muted small"> — add the address they give you, and the inspection time if it’s booked.</span></div>' : '') +
      '<form id="cform" class="card" style="max-width:900px" novalidate>' +
      '<div class="grid g2">' +
        '<label class="f span2">Name *<input name="name" required value="' + esc(v.name) + '" autocomplete="off" placeholder="First and last name, or company"></label>' +
        '<label class="f">Phone<input name="phone" type="tel" value="' + esc(v.phone) + '" autocomplete="off"></label>' +
        '<label class="f">Email<input name="email" type="email" value="' + esc(v.email) + '" autocomplete="off"></label>' +
        '<label class="f span2">Address<input name="address" value="' + esc(v.address) + '" autocomplete="off" placeholder="Street, City, TX ' + (lead && lead.zip ? esc(lead.zip) : 'ZIP') + '"></label>' +
        '<label class="f">Came from<select name="source"><option value="">—</option>' + SOURCES.concat(v.source && SOURCES.indexOf(v.source) < 0 ? [v.source] : []).map((s) => '<option' + (v.source === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></label>' +
        '<label class="f">Handled by<select name="owner">' + S.users.map((u) => '<option value="' + esc(u.id) + '"' + (v.owner === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label>' +
      '</div>' +
      (isNew ? '<h2 style="margin:22px 0 10px">First job</h2><div class="grid g3">' +
        '<label class="f">What is it<input name="jtitle" value="Attic inspection" autocomplete="off"></label>' +
        '<label class="f">Stage<select name="jstage"><option value="lead">Lead (no inspection booked yet)</option><option value="inspection">Inspection booked</option></select></label>' +
        '<div class="f insp-f"><span>Inspection date &amp; arrival window</span><div class="insp3">' +
          '<input name="jinspDate" type="date" aria-label="Inspection date">' +
          timeSelect('jinspTime', '', { label: 'Arrival window from', blank: 'Time' }) + '<span class="to" aria-hidden="true">to</span>' +
          timeSelect('jinspEnd', '', { label: 'Arrival window to', blank: '—' }) + '</div></div></div>' : '') +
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
    attachAddrSuggest(form.address);
    if (isNew) form.name.focus();
    let n = (v.contacts || []).length;
    $('#add-contact').onclick = () => { $('#contacts').insertAdjacentHTML('beforeend', contactRow({}, n++)); form.dataset.dirty = '1'; };
    $('#contacts').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { b.parentElement.remove(); form.dataset.dirty = '1'; } });
    if (form.jstage) {
      // Picking a date books the inspection: 9:00–11:00 AM to start with, change either time from the lists.
      form.jinspDate.addEventListener('change', () => {
        if (!form.jinspDate.value) return;
        form.jstage.value = 'inspection';
        if (!form.jinspTime.value) { form.jinspTime.value = '09:00'; form.jinspEnd.value = '11:00'; }
      });
      form.jinspTime.dataset.auto = '1';
      linkWindow(form.jinspTime, form.jinspEnd);
      form.jinspTime.addEventListener('change', () => { if (form.jinspTime.value && form.jinspDate.value) form.jstage.value = 'inspection'; });
    }
    if (!isNew) $('#cdel').onclick = () => deleteCustomerFlow(c, () => { form.dataset.dirty = ''; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#ferr'); err.textContent = '';
      if (!form.name.value.trim()) { err.textContent = 'Please enter a name.'; form.name.focus(); return; }
      if (form.email.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.value.trim())) { err.textContent = 'That email address doesn’t look right.'; form.email.focus(); return; }
      const contacts = $$('.contact-row', form).map((r) => ({ name: $('[name=cn]', r).value, role: $('[name=cr]', r).value, phone: $('[name=cp]', r).value, email: $('[name=ce]', r).value }));
      const customer = { id: c ? c.id : '', name: form.name.value, phone: form.phone.value, email: form.email.value.trim(), address: form.address.value, source: form.source.value, owner: form.owner.value, notes: form.notes.value, contacts };
      const payload = { customer };
      if (isNew) {
        const day = form.jinspDate.value, st = day ? (form.jinspTime.value || '09:00') : '', en = day ? form.jinspEnd.value : '';
        if (en && en <= st) { err.textContent = 'The arrival window must end after it starts (or pick “—” for one set time).'; form.jinspEnd.focus(); return; }
        payload.firstJob = { title: form.jtitle.value || 'Attic inspection', stage: form.jstage.value, inspectionAt: day ? day + 'T' + st : '', inspectionEnd: en, owner: form.owner.value };
      }
      const btn = $('#csave'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const out = await api('saveCustomer', payload);
        const i = S.customers.findIndex((x) => x.id === out.customer.id);
        if (i >= 0) S.customers[i] = out.customer; else S.customers.push(out.customer);
        (out.jobs || []).forEach((j) => S.jobs.push(j));
        delete S.activity[out.customer.id];
        saveCache();
        form.dataset.dirty = '';
        if (lead) { // the lead leaves the "new" list
          S.leadPrefill = null;
          const newCid = out.customer.id;
          // The lead's notes go onto the customer's timeline on the server: reload the timeline once that's saved
          // (the customer page opens right away and would otherwise show the timeline without them).
          markLead(lead, 'booked', newCid).then(() => {
            delete S.activity[newCid]; S.fetchedAt['tl:' + newCid] = 0;
            if (location.hash.indexOf('#/c/' + newCid) === 0) loadTimeline(newCid);
          }).catch(() => toast('Customer added — but the lead is still in the Leads list. Tap “Done” there.', { bad: true }));
        }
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

  // Big, easy-to-see inspection line at the top of the job (upcoming ones always; past ones while still before signing).
  function inspBannerHtml(j) {
    const d = parseLocal(j.inspectionAt);
    if (!d || j.stage === 'lost') return '';
    const past = d.getTime() < Date.now() - 2 * 3600000;
    if (past && ['lead', 'inspection', 'proposal'].indexOf(j.stage) < 0) return '';
    const day = j.inspectionAt.slice(0, 10), tmr = ymd(addDays(new Date(), 1));
    const when = (day === todayStr() ? 'Today, ' : day === tmr ? 'Tomorrow, ' : '') + d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) + ' · ' + inspTimeText(j);
    return '<div class="insp-banner' + (past ? ' past' : '') + '" id="inspbanner"><span class="ib-ic" aria-hidden="true">🔍</span><span>' + (past ? 'Inspection was ' : 'Inspection: ') + '<b>' + esc(when) + '</b></span></div>';
  }

  function jobForm(j) {
    const bal = finalBalance(j);
    const cos = coList(j), waiting = cos.filter((o) => !o.signedAt).length;
    const coNote = cos.length ? '<div class="f span3 co-note" id="conote">' + (coAdded(j) || cos.some((o) => o.signedAt) ? 'Change orders ' + esc(plusMoney(coAdded(j))) + ' · new total <b>' + esc(money(totalOf(j))) + '</b> · the balance includes them' : 'No signed change orders yet') +
      (waiting ? ' · ' + waiting + ' waiting for signature (not counted)' : '') + '</div>' : '';
    return '<form id="jform" data-job="' + esc(j.id) + '" novalidate>' +
      '<div class="grid g3" style="margin-top:18px">' +
        '<label class="f span2">Job name<input name="title" value="' + esc(j.title) + '" autocomplete="off"></label>' +
        '<label class="f">Job #<input name="jobNo" value="' + esc(j.jobNo) + '" autocomplete="off"></label>' +
        // Date and time in two boxes, so the time always shows (one combined box got cut off on phones with bigger text).
        // Date, then the arrival window "from – to" (leave "to" empty for one set time).
        '<div class="f insp-f"><span>Inspection date &amp; arrival window</span><div class="insp3">' +
          '<input name="inspDate" type="date" aria-label="Inspection date" value="' + esc(String(j.inspectionAt || '').slice(0, 10)) + '">' +
          timeSelect('inspTime', inspStartOf(j), { label: 'Arrival window from', blank: 'Time' }) +
          '<span class="to" aria-hidden="true">to</span>' +
          timeSelect('inspEnd', inspEndOf(j), { label: 'Arrival window to', blank: '—' }) + '</div></div>' +
        '<label class="f">Expected start <span class="hint">on the agreement</span><input name="jobDate" type="date" value="' + esc(j.jobDate) + '"></label>' +
        '<label class="f">Expected completion <span class="hint">on the agreement</span><input name="endDate" type="date" value="' + esc(j.endDate) + '"></label>' +
        '<label class="f">' + (cos.length || discList(j).length ? 'Original price' : 'Price') + '<input name="price" inputmode="decimal" value="' + esc(j.price ? money(j.price) : '') + '" placeholder="$0" autocomplete="off"></label>' +
        '<label class="f">Deposit<input name="deposit" inputmode="decimal" value="' + esc(j.deposit ? money(j.deposit) : '') + '" placeholder="$0" autocomplete="off"></label>' +
        '<div class="f"><span>Balance due</span><div class="balance" id="bal">' + (bal === '' ? '—' : money(bal)) + '</div></div>' + coNote +
        '<div class="f span3 disc-box" id="discbox">' + discHtml(j) + '</div>' +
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
          '<div class="meta">' + (c.address ? esc(c.address) + ' · <a href="' + esc(mapUrl(c.address)) + '" target="_blank" rel="noopener">Map</a> · <a href="' + esc(zillowUrl(c.address)) + '" target="_blank" rel="noopener" id="zillow">Zillow</a>' +
            (c.driveMin ? ' · <span class="drive" title="From home, without traffic">🚗 ' + esc(driveLabel(c.driveMin)) + (c.driveMi ? ' · ' + esc(c.driveMi) + ' mi' : '') + '</span>' : ' · <button type="button" class="btn link" id="getdrive">Get drive time</button>')
            : '<span>No address yet</span>') + '</div>' +
          '<div class="meta">' + [c.phone ? esc(c.phone.length > 20 ? c.phone : prettyPhone(c.phone)) : '', c.email ? esc(c.email) : '', c.source ? 'Came from: ' + esc(c.source) : '', c.owner ? 'Handled by: ' + esc(userName(c.owner)) : ''].filter(Boolean).join(' · ') + '</div>' +
          ((c.contacts || []).length ? '<div class="contacts">' + c.contacts.map((x) => '<span class="chip">' + esc([x.name, x.role ? '(' + x.role + ')' : '', x.phone ? prettyPhone(x.phone) : '', x.email].filter(Boolean).join(' ')) + '</span>').join('') + '</div>' : '') +
          (c.notes ? '<div class="meta" style="white-space:pre-wrap;color:var(--text);margin-top:10px">' + esc(c.notes) + '</div>' : '') +
        '</div>' +
        '<div class="row">' +
          (phone ? '<a class="btn" href="' + esc(telUrl(phone)) + '">Call</a><button type="button" class="btn" id="ctext">Text</button>' : '') +
          '<button type="button" class="btn" id="cemail">Email</button>' +
          '<button type="button" class="btn primary" id="cbook">Book inspection</button>' +
          (cur ? '<a class="btn" href="#/inspect/' + esc(cur.id) + '">Start inspection</a>' : '') +
          '<a class="btn navy" href="#/c/' + esc(c.id) + '/edit">Edit</a>' +
          '<button type="button" class="btn link danger-link" id="cdelete">Delete customer</button>' +
        '</div>' +
      '</section>' +
      '<div class="two"><div class="main">' +
        '<section class="card">' +
          '<div class="tabs"><h2 style="margin-right:8px">Jobs</h2>' +
            js.map((j) => '<button type="button" class="tab' + (cur && j.id === cur.id ? ' on' : '') + '" data-tab="' + esc(j.id) + '" aria-pressed="' + !!(cur && j.id === cur.id) + '">' + esc(j.title) + (j.stage === 'lost' ? ' (lost)' : '') + '</button>').join('') +
            '<button type="button" class="tab add" id="newjob">+ New job</button></div>' +
          (cur ? inspBannerHtml(cur) : '') +
          (cur ? '<ol class="stepper" aria-label="Stage">' + STAGES.map((s, i) =>
              '<li><button type="button" data-stage="' + s.id + '" class="' + (cur.stage === 'lost' ? '' : i < curIdx ? 'done' : i === curIdx ? 'now' : '') + '" aria-current="' + (i === curIdx ? 'step' : 'false') + '">' + (i < curIdx && cur.stage !== 'lost' ? '✓ ' : '') + esc(s.name) + '</button></li>').join('') + '</ol>' +
            (cur.stage === 'lost' ? '<div class="lostbar">This job is marked lost. <button type="button" class="btn link" data-stage="lead">Reopen as lead</button></div>'
              : '<div class="row" style="margin-top:8px"><span class="muted small">Tap a stage to move this job. ' + (cur.stageAt ? 'In this stage since ' + esc(ago(cur.stageAt)) + '.' : '') + '</span><span class="spacer"></span><button type="button" class="btn link" data-stage="lost">Mark as lost</button></div>') +
            jobForm(cur)
            : '<p class="muted">No jobs yet. Tap + New job.</p>') +
        '</section>' +
        (cur && cur.stage !== 'lost' ? workDaysHtml(cur) : '') +
        (cur ? docsSectionHtml() : '') +
        (cur && cur.stage !== 'lost' ? '<section class="card" id="pay-card"><div class="row"><h2>Payments</h2><span class="spacer"></span><span id="pay-mode"></span></div><div id="pay-body" style="margin-top:10px"><div class="muted small">Loading…</div></div></section>' : '') +
        (cur && cur.stage !== 'lost' ? '<section class="card" id="plan-card"><div class="row"><h2>Payment plan</h2><span class="muted small">0% in-house · post-dated checks</span></div><div id="plan-body" style="margin-top:10px"></div></section>' : '') +
        (cur ? photoSectionHtml(cur) : '') +
        '<section class="card"><div class="row"><h2>Emails</h2><span class="muted small">with this customer, from atticsafe@gmail.com</span><span class="spacer"></span><button type="button" class="btn" id="cemail2">Write email</button></div>' +
          '<div id="emails" style="margin-top:12px"><div class="muted small">Loading…</div></div></section>' +
        '<div id="texts-slot"></div>' +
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
        const live = Object.assign({}, cur, { price: jf.price.value.trim() ? (p || 0) : '' });
        $('#bal').textContent = jf.price.value.trim() || coAdded(cur) ? money(totalOf(live) - (d || 0)) : '—';
        $$('[data-discamt]', jf).forEach((el) => { const o = discList(cur)[Number(el.dataset.discamt)]; if (o) el.textContent = minusMoney(discAmount(live, o)); });
      };
      jf.price.addEventListener('input', upd); jf.deposit.addEventListener('input', upd);
      bindDiscounts(c, cur);
      if (!cur.inspectionAt) jf.inspTime.dataset.auto = '1'; // first time booked here: start with a 2-hour window
      linkWindow(jf.inspTime, jf.inspEnd);
      jf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const st = String(jf.inspTime.value || '').slice(0, 5) || '09:00', en = jf.inspDate.value ? String(jf.inspEnd.value || '').slice(0, 5) : '';
        if (en && en <= st) { toast('The arrival window must end after it starts (or leave the second time empty).', { bad: true }); jf.inspEnd.focus(); return; }
        const job = { id: cur.id, customerId: c.id, title: jf.title.value, jobNo: jf.jobNo.value, inspectionAt: jf.inspDate.value ? jf.inspDate.value + 'T' + st : '', inspectionEnd: en, jobDate: jf.jobDate.value, endDate: jf.endDate.value, price: jf.price.value, deposit: jf.deposit.value, scope: jf.scope.value, owner: jf.owner.value };
        const btn = $('#jsave'); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          const out = await api('saveJob', { job });
          Object.assign(cur, out.job);
          // The list may have been reloaded in the background while typing: put the saved job into the list on screen too.
          const live = (S.jobs || []).find((x) => x.id === cur.id);
          if (live && live !== cur) Object.assign(live, out.job); else if (!live) S.jobs.push(cur);
          saveCache();
          syncSchedule(cur);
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
        addEntry(c.id, out.entry);
        nf.text.value = '';
        drawTimeline(c.id);
      } catch (err) { toast(err.message, { bad: true }); }
      btn.disabled = false; btn.textContent = 'Add note';
    });
    loadTimeline(c.id);
    loadEmails(c);
    if (cur) loadPhotos(c, cur);
    if (cur) loadDocs(c, cur);
    if (cur && cur.stage !== 'lost') loadPays(c, cur);
    if (cur && cur.stage !== 'lost') drawWorkDays(c, cur);
    loadTexts(c);
    $('#cdelete').onclick = () => deleteCustomerFlow(c);
    $('#cbook').onclick = () => {
      if (!guardDirty()) return;
      // Start from the inspection time already saved on this job, if there is one.
      const day = cur && cur.inspectionAt ? cur.inspectionAt.slice(0, 10) : '';
      openBook(day, c, cur);
    };
    const ct = $('#ctext'); if (ct) ct.onclick = () => openTexter(c, cur);
    const gd = $('#getdrive');
    if (gd) gd.onclick = async () => {
      gd.disabled = true; gd.textContent = 'Checking Google Maps…';
      try {
        const out = await api('driveTime', { customerId: c.id });
        Object.assign(c, out.customer); saveCache(); delete S.activity[c.id];
        renderCustomer(c.id, cur ? cur.id : '');
      } catch (err) { toast(err.message, { bad: true }); gd.disabled = false; gd.textContent = 'Get drive time'; }
    };
    $('#cemail').onclick = () => openCompose(c, cur);
    $('#cemail2').onclick = () => openCompose(c, cur);
    const jc = $('#jconfirm');
    if (jc) jc.onclick = () => {
      if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the email has the right time.', { bad: true }); return; }
      openCompose(c, cur, { template: 'insp' });
    };
  }

  /* ---------------- discounts on a job ---------------- */
  function discHtml(j) {
    const l = discList(j);
    return '<div class="disc-head"><span>Discounts</span><span class="spacer"></span><button type="button" class="btn small-btn" id="disc-add">+ Add discount</button></div>' +
      (l.length ? '<ul class="disc-list">' + l.map((o, i) => '<li><span class="disc-name">' + esc(discLabel(o)) + '</span><span class="spacer"></span><b class="disc-amt" data-discamt="' + i + '">' + esc(minusMoney(discAmount(j, o))) + '</b>' +
        '<button type="button" class="btn link" data-discedit="' + i + '">Edit</button><button type="button" class="btn link danger-link" data-discrm="' + i + '">Remove</button></li>').join('') + '</ul>' +
        '<div class="muted small">Taken off the total and the balance due, and shown on the proposal, the service agreement and the completion report.</div>'
        : '<div class="muted small">A promotion or a reason (e.g. Veteran discount), by percent or by amount.</div>');
  }
  function bindDiscounts(c, j) {
    const box = $('#discbox'); if (!box) return;
    $('#disc-add', box).onclick = () => openDiscount(c, j, -1);
    $$('[data-discedit]', box).forEach((b) => { b.onclick = () => openDiscount(c, j, Number(b.dataset.discedit)); });
    $$('[data-discrm]', box).forEach((b) => {
      b.onclick = () => {
        const jj = freshJob(j), o = discList(jj)[Number(b.dataset.discrm)]; if (!o) return;
        if (!confirm('Remove the discount “' + discLabel(o) + '”?')) return;
        saveDiscounts(c, jj, discList(jj).filter((x) => x.id !== o.id), 'Discount removed: ' + discLabel(o));
      };
    });
  }
  const freshJob = (j) => (S.jobs || []).find((x) => x.id === j.id) || j; // the list can be reloaded in the background
  async function saveDiscounts(c, j, list, note) {
    j = freshJob(j);
    const box = $('#discbox'); if (box) $$('button', box).forEach((b) => { b.disabled = true; });
    try {
      const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, discounts: list }, quiet: true });
      Object.assign(j, out.job); saveCache();
      api('addNote', { customerId: j.customerId, jobId: j.id, type: 'note', text: note + ' · new total ' + (money(totalOf(j)) || '$0') }).then(() => loadTimeline(c.id)).catch(() => {});
      toast(note);
      const jf = $('#jform');
      if (jf && jf.dataset.dirty === '1') { // keep what they are typing on the job card: only redraw the discounts and the balance
        if (box) { box.innerHTML = discHtml(j); bindDiscounts(c, j); }
        jf.price.dispatchEvent(new Event('input'));
      } else renderCustomer(c.id, j.id);
      // An agreement still waiting for a signature shows the old price: offer to update it behind the same link.
      const ag = j.agreementId && S.signRecs[j.agreementId];
      if (ag && ag.status === 'sent' && !(ag.expiresAt && Date.now() > ag.expiresAt) && !(jf && jf.dataset.dirty === '1')) {
        setTimeout(() => {
          if (confirm('The service agreement waiting for ' + c.name + ' still shows the old price.\n\nUpdate it now to ' + money(agreementTotal(j)) + '? The link stays the same, so the link in the emails already sent opens the new version. No new email is sent.')) updateAgreement(c, j, null, true);
        }, 300);
      }
      return true;
    } catch (e) {
      toast(e.message, { bad: true });
      if (box) $$('button', box).forEach((b) => { b.disabled = false; });
      return false;
    }
  }
  function openDiscount(c, j, idx) {
    j = freshJob(j);
    const o = idx >= 0 ? discList(j)[idx] : null;
    let kind = o ? o.kind : 'pct';
    const jf = $('#jform');
    const priceNow = () => (jf && moneyNum(jf.price.value)) || Number(j.price) || 0;
    const html = '<form id="dform" novalidate>' +
      '<label class="f">Promotion or reason<input name="name" maxlength="120" value="' + esc(o ? o.name : '') + '" placeholder="e.g. Veteran discount, Winter promo, Referral" autocomplete="off"></label>' +
      '<div class="f" style="margin-top:12px"><span>Discount by</span><div class="seg" role="group" aria-label="Discount by">' +
        '<button type="button" data-dk="pct">Percent %</button><button type="button" data-dk="amt">Amount $</button></div></div>' +
      '<label class="f" style="margin-top:12px"><span id="dval-lbl"></span><input name="value" inputmode="decimal" value="' + esc(o ? String(o.value) : '') + '" autocomplete="off"></label>' +
      '<p class="co-note" id="dprev" style="margin:12px 0 0"></p>' +
      '<div class="row" style="margin-top:14px"><button class="btn primary" id="dsave">' + (o ? 'Save discount' : 'Add discount') + '</button><button type="button" class="btn" data-close>Cancel</button></div></form>';
    const m = openModal(o ? 'Edit discount' : 'Add a discount', html);
    const f = $('#dform', m);
    const val = () => Math.abs(moneyNum(String(f.value.value).replace('%', '')));
    const draft = () => ({ id: o ? o.id : 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: f.name.value.trim(), kind, value: val(), createdAt: o ? o.createdAt : '', by: o ? o.by : S.user.id });
    const preview = () => {
      $('#dval-lbl', m).textContent = kind === 'pct' ? 'Percent off the original price' : 'Amount off';
      f.value.placeholder = kind === 'pct' ? 'e.g. 10' : 'e.g. $250';
      $$('[data-dk]', m).forEach((b) => b.classList.toggle('on', b.dataset.dk === kind));
      const jj = Object.assign({}, j, { price: priceNow() });
      const d = draft();
      const list = discList(j).filter((x) => !o || x.id !== o.id).concat(val() ? [d] : []);
      const total = totalOf(Object.assign({}, jj, { discounts: list }));
      $('#dprev', m).innerHTML = !priceNow() && kind === 'pct' ? 'Add the price on the job first — a percent is taken off the original price.' :
        val() ? '<b>' + esc(minusMoney(discAmount(jj, d))) + '</b> off' + (kind === 'pct' ? ' (' + val() + '% of ' + esc(money(priceNow())) + ')' : '') + ' · new total <b>' + esc(money(total) || '$0') + '</b> · balance due <b>' + esc(money(rnd2(total - (Number(j.deposit) || 0)))) + '</b>' :
        'Type the ' + (kind === 'pct' ? 'percent' : 'amount') + ' to see the new total.';
    };
    $$('[data-dk]', m).forEach((b) => { b.onclick = () => { kind = b.dataset.dk; preview(); f.value.focus(); }; });
    f.addEventListener('input', preview);
    preview();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = draft();
      if (!d.name) { toast('Type the promotion or the reason', { bad: true }); f.name.focus(); return; }
      if (!d.value) { toast('Type the ' + (kind === 'pct' ? 'percent' : 'amount'), { bad: true }); f.value.focus(); return; }
      if (kind === 'pct' && d.value > 100) { toast('A percent can’t be more than 100', { bad: true }); f.value.focus(); return; }
      const list = o ? discList(j).map((x) => (x.id === o.id ? d : x)) : discList(j).concat([d]);
      if ((Number(j.price) || 0) + coAdded(j) - discTotal(Object.assign({}, j, { discounts: list })) < 0) { toast('The discounts are more than the total', { bad: true }); return; }
      const btn = $('#dsave', m); btn.disabled = true;
      const ok = await saveDiscounts(c, j, list, (o ? 'Discount changed: ' : 'Discount added: ') + discLabel(d) + ' ' + minusMoney(discAmount(j, d)));
      if (ok) closeModal(); else btn.disabled = false;
    });
  }

  function guardDirty() {
    const f = $('form[data-dirty="1"]');
    return !f || confirm('You have changes that are not saved. Leave without saving?');
  }

  const FRESH_MS = 120000; // what was loaded in the last 2 minutes is reused when the page redraws
  const isFresh = (key) => Date.now() - (S.fetchedAt[key] || 0) < FRESH_MS;
  async function loadTimeline(cid) {
    if (S.activity[cid]) drawTimeline(cid);
    if (S.activity[cid] && isFresh('tl:' + cid)) return;
    try {
      const out = await api('activity', { customerId: cid });
      S.activity[cid] = out.activity; S.fetchedAt['tl:' + cid] = Date.now();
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
  // "today" / "tomorrow" / "on Monday, December 21"
  function dayWord(s) { const day = String(s).slice(0, 10); return day === todayStr() ? 'today' : day === ymd(addDays(new Date(), 1)) ? 'tomorrow' : 'on ' + longDate(s); }
  const PHONE = '(512) 766-9089';
  const TEMPLATES = {
    blank: { name: 'Blank', make: (c) => ({ subject: '', body: 'Hi ' + firstName(c) + ',\n\n' }) },
    insp: {
      name: 'Inspection confirmation',
      make: (c, j) => ({
        subject: 'Your attic inspection – ' + (j && inspStartOf(j) ? longDate(j.inspectionAt) + ', ' + inspTimeText(j) : '[date]'),
        body: 'Hi ' + firstName(c) + ',\n\nThank you for choosing Attic Safe! This email confirms your attic inspection:\n\n' +
          'Date: ' + (j && j.inspectionAt ? longDate(j.inspectionAt) : '[date]') + '\n' +
          (j && inspEndOf(j) ? 'Arrival window: ' + inspAtText(j) : 'Time: ' + (j && inspStartOf(j) ? hm12(inspStartOf(j)) : '[time]')) +
          '\nAddress: ' + (c.address || '[address]') + '\n\n' +
          'Please make sure we can get to the attic opening (for example, clear the closet or the spot in the garage under it), and keep pets away from that area while we work.\n\n' +
          'Want to get to know us before we arrive? Here is what our customers say:\n[Google reviews]\n\n' +
          'If you need to change the time, just reply to this email or call us at ' + PHONE + '.\n\n' + (j && inspStartOf(j) ? 'We’ll see you ' + dayWord(j.inspectionAt) + ' ' + inspAtText(j) + '!' : 'See you soon!'),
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
    review: {
      name: 'Review request',
      make: (c) => ({
        subject: 'How did we do? – Attic Safe',
        body: 'Hi ' + firstName(c) + ',\n\nThank you for choosing Attic Safe! It was a pleasure working on your attic.\n\n' +
          'If you have a minute, a short Google review would mean a lot to our small family business:\n\n' + reviewLink() + '\n\nThank you!',
      }),
    },
  };
  TEMPLATES.schedule = {
    name: 'Work schedule',
    make: (c, j) => ({
      subject: 'Your work schedule – Attic Safe',
      body: 'Hi ' + firstName(c) + ',\n\nHere is the schedule for the work' + (c.address ? ' at ' + c.address : '') + ':\n\n' + (wdList(j).length ? scheduleLines(j) : '[work days]') + '\n\n' +
        'Please make sure we can get to the attic opening, and keep pets away from the work area. If anything changes, just reply to this email or call us at ' + PHONE + '.\n\nSee you soon!',
    }),
  };
  function reviewLink() { const st = S.settings || {}; return st.reviewRequestUrl || st.reviewsUrl || 'https://www.google.com/search?q=Attic+Safe+Reviews'; }
  async function markReviewAsked(job) {
    if (!job || job.reviewAt) return;
    try { const out = await api('saveJob', { job: { id: job.id, customerId: job.customerId, reviewAt: true }, quiet: true }); Object.assign(job, out.job); saveCache(); } catch (e) { /* try again next time */ }
  }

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
      '<p class="muted small" style="margin:8px 0 0">[Google reviews] turns into a “★★★★★ Read our Google reviews” link. Delete that line to leave it out.</p>' +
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
      if (/\[(date|time|address|photo link|work days)\]/.test(f.body.value + subject)) { err.textContent = /\[work days\]/.test(f.body.value) ? 'Add the work days on the job first.' : 'Fill in the [date]/[time]/[address] parts first (save the inspection time on the job).'; return; }
      const btn = $('#msend', m); btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const out = await api('sendEmail', { customerId: c.id, jobId: job ? job.id : '', to, subject, body: f.body.value, threadId: opts.reply ? opts.reply.id : '' });
        closeModal();
        toast('Email sent to ' + to.join(', '));
        if (out.entry) { addEntry(c.id, out.entry); drawTimeline(c.id); }
        delete S.emails[c.id];
        setTimeout(() => loadEmails(c, true), 2500); // Gmail needs a moment to show the new message
        if (f.tpl && f.tpl.value === 'review' && job) await markReviewAsked(job);
        if (opts.onSent) opts.onSent();
      } catch (e2) {
        btn.disabled = false; btn.textContent = 'Send email';
        err.textContent = /too many times|quota/i.test(e2.message) ? 'Gmail’s daily sending limit is reached. Try again tomorrow, or send this one from Gmail.' : e2.message;
      }
    });
  }

  async function loadEmails(c, force) {
    const box = $('#emails');
    if (!box) return;
    if (!knownEmails(c).length) { box.innerHTML = '<div class="muted small">Add an email address to this customer to see your emails with them here.</div>'; return; }
    if (S.emails[c.id]) drawEmails(c);
    if (S.emails[c.id] && !force && isFresh('em:' + c.id)) return; // searching Gmail is slow, so it isn't repeated on every redraw
    try {
      const out = await api('emails', { customerId: c.id });
      S.emails[c.id] = out.threads; S.fetchedAt['em:' + c.id] = Date.now();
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
        if (d >= from && d <= to) out.push({ kind: 'insp', date: d, sort: j.inspectionAt, time: inspShort(j), job: j, cust: c });
      }
      // Only the work days block the calendar (the agreement's expected start/completion don't).
      if (S.calShow !== 'insp') {
        const l = wdList(j);
        l.forEach((wd, i) => {
          if (wd.date >= from && wd.date <= to) out.push({ kind: 'job', date: wd.date, sort: wd.date + 'T' + (wd.time || '00:00'), time: (wd.time ? hhmm(wd.time) + ' · ' : '') + (l.length > 1 ? wdLabel(l, i) : 'Job'), note: wd.note, job: j, cust: c });
        });
      }
    });
    return out.sort((a, b) => (a.sort < b.sort ? -1 : 1));
  }
  function evHtml(e, compact) {
    const multi = jobsOf(e.cust.id).length > 1;
    return '<a class="ev ' + e.kind + '" href="#/c/' + esc(e.cust.id) + '/j/' + esc(e.job.id) + '" title="' + esc(e.cust.name + ' — ' + (e.kind === 'insp' ? 'inspection' : e.job.title)) + '">' +
      '<span class="ev-t">' + esc(e.time) + '</span> <span class="ev-n">' + esc(compact ? e.cust.name.split(' ')[0] + (e.cust.name.split(' ')[1] ? ' ' + e.cust.name.split(' ')[1][0] + '.' : '') : e.cust.name) + '</span>' +
      (compact ? '' : '<span class="ev-s">' + esc(e.kind === 'insp' ? 'Inspection · ' + cityOf(e.cust.address) : (multi ? e.job.title + ' · ' : '') + (e.note ? e.note + ' · ' : '') + cityOf(e.cust.address)) + '</span>') + '</a>';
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
          // The day is tappable (shows that day below); each name is its own link straight to the customer's page.
          return '<div role="button" tabindex="0" class="mday' + (d.getMonth() !== month ? ' other' : '') + (s === today ? ' today' : '') + (s === sel ? ' sel' : '') + '" data-pick="' + s + '" aria-label="' + esc(d.toDateString() + ', ' + list.length + ' item' + (list.length === 1 ? '' : 's')) + '">' +
            '<span class="mnum">' + d.getDate() + '</span>' +
            '<span class="mchips">' + list.slice(0, 3).map((e) => '<a class="mchip ' + e.kind + '" href="#/c/' + esc(e.cust.id) + '/j/' + esc(e.job.id) + '" title="' + esc(e.cust.name + ' — open customer') + '">' + (e.kind === 'insp' ? '<span class="mt">' + esc(e.time) + '</span>' : '') + '<span class="mn">' + esc(e.cust.name.split(' ')[0]) + '</span><span class="mn2">' + esc(e.cust.name.split(' ').slice(1).join(' ') ? ' ' + e.cust.name.split(' ').slice(1).join(' ') : '') + '</span></a>').join('') +
            (list.length > 3 ? '<span class="more">+' + (list.length - 3) + ' more</span>' : '') + '</span>' +
            '<span class="mdots">' + list.slice(0, 5).map((e) => '<i class="' + e.kind + '"></i>').join('') + '</span></div>';
        }).join('') + '</div></div>' +
        '<section class="card dayview"><div class="row"><h2>' + esc(longDate(sel)) + '</h2><span class="spacer"></span><button type="button" class="btn" data-book="' + sel + '">+ Book inspection this day</button></div>' +
        '<div class="evs" style="margin-top:10px">' + ((by[sel] || []).length ? by[sel].map((e) => evHtml(e, false)).join('') : '<div class="muted small">Nothing booked.</div>') + '</div></section>';
    }

    const noDate = S.jobs.filter((j) => (S.who === 'all' || j.owner === S.who) && ((j.stage === 'inspection' && !j.inspectionAt) || ((j.stage === 'signed' || j.stage === 'scheduled') && !wdList(j).length)));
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
        return '<a class="chip" href="#/c/' + esc(j.customerId) + '/j/' + esc(j.id) + '">' + esc(c.name) + ' · ' + esc(j.stage === 'inspection' ? 'inspection time' : 'work days') + '</a>';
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
    $$('[data-pick]').forEach((b) => {
      b.onclick = (e) => { if (e.target.closest('a')) return; S.calDay = b.dataset.pick; renderCalendar(); };
      b.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === b) { e.preventDefault(); S.calDay = b.dataset.pick; renderCalendar(); } };
    });
    $$('[data-book]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openBook(b.dataset.book); }; });
  }

  function openBook(day, preset, presetJob) {
    const when = presetJob && presetJob.inspectionAt && presetJob.inspectionAt.length > 10 ? presetJob.inspectionAt.slice(0, 16) : (day || todayStr()) + 'T09:00';
    // The arrival window: keeps the saved one, otherwise 2 hours from the start (change either time as you like).
    const until = presetJob && presetJob.inspectionAt && presetJob.inspectionAt.length > 10 ? inspEndOf(presetJob) : plusHours(when.slice(11, 16), 2);
    const html = '<form id="bform" novalidate>' +
      '<label class="f">Customer<input name="q" placeholder="Type a name, phone or address" autocomplete="off"' + (preset ? ' value="' + esc(preset.name) + '"' : '') + '></label>' +
      '<div id="bres" class="bres"></div>' +
      '<p class="muted small" style="margin:6px 0 0">New customer? <a href="#/new" id="bnew">Add them first</a> — you can book the inspection on the same screen.</p>' +
      '<div id="bjobs"></div>' +
      '<div class="f insp-f" style="margin-top:12px"><span>Inspection date &amp; arrival window</span><div class="insp3">' +
        '<input name="bdate" type="date" aria-label="Inspection date" value="' + esc(when.slice(0, 10)) + '" required>' +
        timeSelect('bfrom', when.slice(11, 16), { label: 'Arrival window from', required: true }) +
        '<span class="to" aria-hidden="true">to</span>' +
        timeSelect('bto', until, { label: 'Arrival window to', blank: '—' }) + '</div>' +
        '<span class="hint" style="font-weight:400">Pick “—” as the second time for one set time.</span></div>' +
      '<label class="check" style="margin-top:12px"><input type="checkbox" name="confirm" checked> <span id="bconf">Email the customer a confirmation</span></label>' +
      '<p class="err" id="berr"></p>' +
      '<div class="row"><button class="btn primary" id="bsave">Book inspection</button><button type="button" class="btn" data-close>Cancel</button></div></form>';
    const m = openModal('Book an inspection', html);
    const f = $('#bform', m);
    let picked = preset || null, userUnticked = false;
    $('#bnew', m).onclick = () => closeModal();
    f.confirm.addEventListener('change', () => { userUnticked = !f.confirm.checked; });
    linkWindow(f.bfrom, f.bto);
    const draw = () => {
      const q = f.q.value.trim().toLowerCase(), dg = q.replace(/\D/g, '');
      const hits = picked ? [] : S.customers.filter((c) => q && (c.name.toLowerCase().includes(q) || (c.address || '').toLowerCase().includes(q) || (dg.length >= 3 && String(c.phone).replace(/\D/g, '').includes(dg)))).slice(0, 6);
      $('#bres', m).innerHTML = hits.map((c) => '<button type="button" class="bhit" data-c="' + esc(c.id) + '"><b>' + esc(c.name) + '</b> <span class="muted">' + esc(c.address || c.phone || '') + '</span></button>').join('');
      $$('[data-c]', m).forEach((b) => { b.onclick = () => { picked = custById(b.dataset.c); f.q.value = picked.name; draw(); }; });
      const js = picked ? jobsOf(picked.id).filter((j) => j.stage !== 'lost' && j.stage !== 'paid' && j.stage !== 'completed') : [];
      $('#bjobs', m).innerHTML = picked ? '<div class="f" style="margin-top:12px"><span>For which job?</span>' +
        js.map((j, i) => '<label class="check"><input type="radio" name="job" value="' + esc(j.id) + '"' + ((presetJob && js.some((x) => x.id === presetJob.id) ? j.id === presetJob.id : i === js.length - 1) ? ' checked' : '') + '> ' + esc(j.title) + ' <span class="muted">(' + esc(STAGE_NAME[j.stage]) + ')</span></label>').join('') +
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
      if (!f.bdate.value || !f.bfrom.value) { err.textContent = 'Pick the date and the time.'; return; }
      const at = f.bdate.value + 'T' + f.bfrom.value.slice(0, 5), end = String(f.bto.value || '').slice(0, 5);
      if (end && end <= f.bfrom.value.slice(0, 5)) { err.textContent = 'The arrival window must end after it starts (or leave the second time empty).'; f.bto.focus(); return; }
      const jobId = ($('input[name=job]:checked', f) || {}).value || '';
      const old = S.jobs.find((x) => x.id === jobId);
      const btn = $('#bsave', m); btn.disabled = true; btn.textContent = 'Booking…';
      try {
        const job = old ? { id: old.id, customerId: picked.id, inspectionAt: at, inspectionEnd: end, stage: old.stage === 'lead' ? 'inspection' : old.stage }
          : { customerId: picked.id, title: 'Attic inspection', stage: 'inspection', inspectionAt: at, inspectionEnd: end, owner: picked.owner || S.user.id };
        const out = await api('saveJob', { job });
        if (old) Object.assign(old, out.job); else S.jobs.push(out.job);
        ensurePhotoLink(old || out.job).catch(() => {});
        saveCache(); delete S.activity[picked.id];
        const sendIt = f.confirm.checked;
        closeModal();
        S.calDay = at.slice(0, 10); S.calDate = S.calDay;
        render();
        toast('Inspection booked: ' + picked.name + ', ' + fmtInsp(out.job));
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
  // Review page: photos.atticsafe.com/r#… (same site as the customer photo pages)
  const REVIEW_BASE = PCFG.REVIEW_LINK_BASE || (/\/v\/?$/.test(LINK_BASE) ? LINK_BASE.replace(/\/v\/?$/, '/r') : 'https://photos.atticsafe.com/r');
  const reviewUrl = (t) => REVIEW_BASE + '#' + t;
  // The workers' photo app: a link with #job=<folder> opens that job right away.
  const WORKER_APP = PCFG.WORKER_APP_URL || 'https://ayalshlomo-droid.github.io/atticsafe-photos/';
  const workerUrl = (pid) => WORKER_APP + '#job=' + encodeURIComponent(pid);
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
    if (!st || (opts && opts.fresh) || Date.now() - st.at > FRESH_MS) {
      try {
        const r = await papi('jobPhotos', { jobId: pid, fresh: !!(opts && opts.fresh) }, 60000);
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
      // "capture" makes the phone open its camera directly; those shots go to Drive and are not kept in the phone's gallery.
      '<div class="ph-btns">' +
        '<label class="btn primary ph-add"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg> Take photo' +
          '<input type="file" class="ph-in" id="ph-cam" accept="image/*" capture="environment" hidden></label>' +
        '<label class="btn primary ph-add"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="7" width="12" height="10" rx="2"/><path d="M15 11l6-3v8l-6-3z"/></svg> Record video' +
          '<input type="file" class="ph-in" id="ph-vid" accept="video/*" capture="environment" hidden></label>' +
        '<label class="btn ph-add">Upload from phone' +
          '<input type="file" class="ph-in" id="ph-input" accept="image/*,video/*" multiple hidden></label>' +
      '</div></div>' +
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
    const revBtn = list.some((p) => !p.isVideo) ? '<button type="button" class="btn" id="ph-review">⭐ Send review request</button>' : '';
    const worker = '<div class="ph-link"><div class="row"><span class="small muted"><b>For the crew:</b> a link that opens this job in the photo app, so photos go to the right customer.</span><span class="spacer"></span><button type="button" class="btn" id="ph-worker">📲 Send photo link to worker</button></div></div>';
    const link = worker + '<div class="ph-link">' + (st.token
      ? '<div class="small"><b>Customer photo link</b> · ' + shownCount + ' of ' + list.length + ' visible. Open a photo and tick “Customer sees this”.</div>' +
        '<div class="row" style="margin-top:6px"><input class="linkbox" readonly value="' + esc(customerUrl(st.token)) + '" aria-label="Customer photo link">' +
        '<button type="button" class="btn" id="ph-copy">Copy</button><button type="button" class="btn" id="ph-mail">Email it</button><button type="button" class="btn link" id="ph-off">Turn off link</button></div>' +
        (revBtn ? '<div class="row" style="margin-top:8px"><span class="small muted">Photos + your Google review link in one text.</span><span class="spacer"></span>' + revBtn + '</div>' : '')
      : '<div class="row"><span class="small muted">Share chosen photos with the customer on photos.atticsafe.com.</span><span class="spacer"></span><button type="button" class="btn" id="ph-share">Create customer link</button>' + revBtn + '</div>') + '</div>';
    body.innerHTML = upHtml + tabs + grid + link;
    drawUploadProgress();
    $$('[data-ust]', body).forEach((b) => { b.onclick = () => { localStorage.setItem('crm.pstage.' + job.id, b.dataset.ust); drawPhotos(c, job); }; });
    $$('[data-pf]', body).forEach((b) => { b.onclick = () => { st.filter = b.dataset.pf; drawPhotos(c, job); }; });
    $$('.ph-in', body).forEach((inp) => inp.addEventListener('change', (e) => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) queueUploads(c, job, files, defaultUploadStage(job)); }));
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
    if ($('#ph-review')) $('#ph-review').onclick = () => openReviewRequest(c, job);
    if ($('#ph-worker')) $('#ph-worker').onclick = () => openWorkerLink(c, job);
    if ($('#ph-off')) $('#ph-off').onclick = async () => {
      if (!confirm('Turn off the customer photo link? Anyone who has it will no longer see the photos. You can make a new link later.')) return;
      try { await papi('unshare', { jobId: job.photoJobId }); st.token = ''; drawPhotos(c, job); toast('Link turned off'); } catch (e) { toast(e.message, { bad: true }); }
    };
    loadThumbs(shown.slice(0, 200).map((p) => p.id).filter((id) => !thumbsCache.has(id)));
  }

  // Pick photos already in the customer's photo folder (taken in the photo app). They never touch the phone's camera roll.
  // Resolves with the picked photos (in the folder's order), or null when the window is closed.
  function pickJobPhotos(j, o) {
    o = o || {};
    return new Promise((resolve) => {
      const m = openModal(o.title || 'Choose from this job’s photos',
        '<p class="muted small" style="margin:0 0 10px">' + (o.note || 'These are in the customer’s photo folder (from the photo app). Nothing is saved to this phone.') + '</p>' +
        '<div id="jp-body"><div class="muted small">Loading the photos…</div></div>' +
        '<form id="jpform"><div class="row"><button class="btn primary" id="jp-ok" disabled>Attach</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
      let done = false, list = [];
      const sel = new Set(o.pre || []);
      const ob = new MutationObserver(() => { if (!document.body.contains(m)) finish(null); });
      const finish = (v) => { if (done) return; done = true; ob.disconnect(); resolve(v); };
      ob.observe(document.body, { childList: true });
      const okBtn = $('#jp-ok', m);
      const label = () => {
        const n = list.filter((p) => sel.has(p.id)).length;
        okBtn.textContent = o.okText ? o.okText(n) : (n ? 'Attach ' + n + ' photo' + (n === 1 ? '' : 's') : 'Pick photos above');
        okBtn.disabled = !list.length || (!n && !o.allowNone);
      };
      $('#jpform', m).onsubmit = (e) => { e.preventDefault(); const out = list.filter((p) => sel.has(p.id)); finish(out); closeModal(); };
      (async () => {
        const body = $('#jp-body', m);
        try {
          const pid = j.photoJobId || await ensurePhotoLink(j, true);
          if (!pid) throw new Error('This customer doesn’t have a photo folder yet.');
          const r = await papi('jobPhotos', { jobId: pid, fresh: true }, 60000);
          const old = S.photos[pid];
          S.photos[pid] = { list: r.job.photos || [], token: r.job.shareToken || '', url: r.job.url, at: Date.now(), filter: old ? old.filter : 'all' };
          list = S.photos[pid].list.filter((p) => !p.isVideo);
          if (!document.body.contains(body)) return;
          if (!list.length) { body.innerHTML = '<div class="muted">No photos in this customer’s folder yet. Photos taken in the photo app show here once they finish uploading.</div>'; label(); return; }
          body.innerHTML = '<div class="small muted" style="margin-bottom:8px">' + list.length + ' photo' + (list.length === 1 ? '' : 's') + ' · tap to pick</div><div class="ph-grid jp-grid">' + list.slice(0, 300).map((p) =>
            '<button type="button" class="ph-tile jp" data-jp="' + esc(p.id) + '" aria-pressed="' + sel.has(p.id) + '" aria-label="' + esc('Photo ' + p.date + ' ' + p.time + (p.note ? ' ' + p.note : '')) + '">' +
            '<img alt="" data-tid="' + esc(p.id) + '"' + (thumbsCache.get(p.id) ? ' src="' + thumbsCache.get(p.id) + '"' : '') + '>' +
            '<span class="jp-check" aria-hidden="true">✓</span>' + (p.shown ? '<span class="eye">Customer sees</span>' : '') + '</button>').join('') + '</div>';
          $$('[data-jp]', body).forEach((t) => { t.onclick = () => { const id = t.dataset.jp; if (sel.has(id)) sel.delete(id); else sel.add(id); t.setAttribute('aria-pressed', sel.has(id)); label(); }; });
          loadThumbs(list.slice(0, 300).map((p) => p.id).filter((id) => !thumbsCache.has(id)));
          label();
        } catch (e) {
          if (!document.body.contains(body)) return;
          body.innerHTML = '<div class="err">' + esc(e.code === 'network' || /No connection|signal|Failed to fetch/i.test(e.message || '') ? 'No signal right now. The photos from the photo app show here when you’re back online.' : e.message) + '</div>';
        }
      })();
    });
  }

  // Review request: pick 2-3 photos → a page where the customer saves them to their phone, then writes the Google review.
  async function openReviewRequest(c, j) {
    const st = j.photoJobId && S.photos[j.photoJobId];
    let pre = [];
    if (st) {
      const ph = st.list.filter((p) => !p.isVideo);
      pre = ph.filter((p) => p.stage === 'after').slice(0, 2).concat(ph.filter((p) => p.stage === 'before').slice(0, 1));
      if (pre.length < 2) pre = ph.slice(0, 3);
      pre = pre.map((p) => p.id);
    }
    const picked = await pickJobPhotos(j, {
      title: 'Review request · pick 2–3 photos',
      note: 'The customer sees only these photos. They can save them to their phone with one tap, then write your Google review and add them.',
      okText: (n) => (n ? 'Next · ' + n + ' photo' + (n === 1 ? '' : 's') : 'Pick photos above'),
      pre,
    });
    if (!picked || !picked.length) return;
    if (picked.length > 6) toast('Using the first 6 photos you picked.');
    const ids = picked.slice(0, 6).map((p) => p.id);
    const first = firstName(c) === 'there' ? '' : firstName(c);
    const m = openModal('Review request · ' + c.name, '<div id="rr-body"><div class="muted">Making the link…</div></div>', { sticky: true });
    const body = $('#rr-body', m);
    let link;
    try {
      const r = await papi('reviewLink', { jobId: j.photoJobId, ids, first }, 45000);
      link = reviewUrl(r.token);
    } catch (e) {
      body.innerHTML = '<p class="err">' + esc(e.message) + '</p><div class="row"><button type="button" class="btn" data-close>Close</button></div>';
      $$('[data-close]', body).forEach((b) => { b.onclick = () => closeModal(); });
      return;
    }
    try { localStorage.setItem('crm.revreq.' + j.id, String(Date.now())); } catch (e) { /* fine */ }
    noteLater(c.id, j.id, 'doc', 'Review request with ' + ids.length + ' photo' + (ids.length === 1 ? '' : 's') + ' — link ready to text');
    markReviewAsked(j).then(() => { if ($('#docs-body')) drawDocs(c, j); });
    const nPh = ids.length === 1 ? 'a photo' : ids.length + ' photos';
    const msg = 'Hi ' + (first || 'there') + ', thank you for choosing Attic Safe! Would you leave us a quick Google review? It takes about a minute, and we picked ' + nPh + ' of your job you can add to it: ' + link + ' — ' + (myFirst() || 'Eli') + ', Attic Safe';
    const canText = crOn() && !!smsNumber(c);
    body.innerHTML = '<p style="margin:0 0 10px">✓ Ready. ' + (canText ? 'Send it as a text, or copy the message.' : 'Copy the message and paste it into a text to ' + esc(c.name) + '.') + '</p>' +
      '<label class="f">Message<textarea id="rr-msg" rows="5">' + esc(msg) + '</textarea></label>' +
      '<div class="paylink" style="margin-top:8px"><input readonly value="' + esc(link) + '" aria-label="Review page link"></div>' +
      '<div class="row" style="margin-top:10px">' + (canText ? '<button type="button" class="btn primary" id="rr-text">💬 Send as a text</button>' : '') +
      '<button type="button" class="btn' + (canText ? '' : ' primary') + '" id="rr-copy">Copy message</button><button type="button" class="btn" id="rr-copylink">Copy link only</button>' +
      '<a class="btn link" href="' + esc(link) + '" target="_blank" rel="noopener">See the page</a><span class="spacer"></span><button type="button" class="btn" data-close>Done</button></div>';
    const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(what + ' copied'); } catch (e2) { prompt('Copy this:', text); } };
    $('#rr-copy', m).onclick = () => copy($('#rr-msg', m).value, 'Message');
    $('#rr-copylink', m).onclick = () => copy(link, 'Link');
    if (canText) $('#rr-text', m).onclick = () => { const t = $('#rr-msg', m).value; closeModal(); openTexter(c, j, '', { text: t, label: 'Review request with photos' }); };
    $$('[data-close]', body).forEach((b) => { b.onclick = () => closeModal(); });
  }
  // A text for the crew: tapping the link opens this job in the photo app (they still sign in with their own PIN).
  function openWorkerLink(c, j) {
    if (!j.photoJobId) { toast('The photo folder is still being set up. Try again in a moment.', { bad: true }); return; }
    const link = workerUrl(j.photoJobId);
    const addr = String(c.address || '').trim();
    const msg = 'Photos for ' + (addr || c.name) + (addr ? ' (' + c.name + ')' : '') + ': ' + link;
    const m = openModal('Photo link for the crew', '<p style="margin:0 0 10px">Send this to the worker. The link opens <b>' + esc(addr || c.name) + '</b> in the photo app, so the photos go to this customer.</p>' +
      '<label class="f">Message<textarea id="wl-msg" rows="3">' + esc(msg) + '</textarea></label>' +
      '<div class="paylink" style="margin-top:8px"><input readonly value="' + esc(link) + '" aria-label="Photo app link"></div>' +
      '<div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="wl-copy">Copy message</button><button type="button" class="btn" id="wl-copylink">Copy link only</button>' +
      '<span class="spacer"></span><button type="button" class="btn" data-close>Done</button></div>' +
      '<p class="small muted" style="margin:10px 0 0">It only works after they sign in with their own PIN, so a forwarded link shows nothing to anyone else.</p>');
    const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(what + ' copied'); } catch (e2) { prompt('Copy this:', text); } };
    $('#wl-copy', m).onclick = () => copy($('#wl-msg', m).value, 'Message');
    $('#wl-copylink', m).onclick = () => copy(link, 'Link');
    $$('[data-close]', m).forEach((b) => { b.onclick = () => closeModal(); });
  }
  // After the completion report: a nudge to send the review request (once per job).
  function promptReviewRequest(c, j) {
    let sent = null; try { sent = localStorage.getItem('crm.revreq.' + j.id); } catch (e) { /* fine */ }
    if (sent || !j.photoJobId) return;
    const m = openModal('Job complete ✓', '<p style="margin:0 0 12px">The completion report is sent. Send ' + esc(firstName(c)) + ' a review request with photos of the job now?</p>' +
      '<div class="row"><button type="button" class="btn primary" id="rr-go">⭐ Send review request</button><span class="spacer"></span><button type="button" class="btn" data-close>Later</button></div>');
    $('#rr-go', m).onclick = () => { closeModal(); openReviewRequest(c, j); };
    $$('[data-close]', m).forEach((b) => { b.onclick = () => closeModal(); });
  }

  let thumbQueue = [], thumbBusy = 0;
  function loadThumbs(ids) {
    ids.forEach((id) => { if (thumbQueue.indexOf(id) < 0) thumbQueue.push(id); });
    while (thumbBusy < 4 && thumbQueue.length) pumpThumbs(); // small batches, a few at once: the first pictures show sooner
  }
  async function pumpThumbs() {
    const batch = thumbQueue.splice(0, 6);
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
      '<a class="btn" href="' + esc(p.url) + '" target="_blank" rel="noopener">Open in Drive</a>' +
      '<button type="button" class="btn link danger-link" id="v-del">🗑 Delete</button></div></div></div>';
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
    // Delete: the photo / video goes to Google Drive's Trash (30 days to restore), and off the customer's page.
    $('#v-del', m).onclick = async (e) => {
      const what = p.isVideo ? 'video' : 'photo';
      if (!confirm('Delete this ' + what + '?\n\nIt is removed from ' + c.name + '’s photos' + (p.shown ? ' and from the customer’s page' : '') +
        ', and goes to Google Drive’s Trash. You can restore it from the Trash for 30 days.')) return;
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Deleting…';
      try {
        await papi('deletePhoto', { id: p.id }, 45000);
        thumbsCache.delete(p.id);
        if (st) st.list = st.list.filter((x) => x.id !== p.id);
        list.splice(i, 1);
        toast((p.isVideo ? 'Video' : 'Photo') + ' deleted · in Google Drive’s Trash for 30 days');
        drawPhotos(c, job);
        if (list.length) openViewer(c, job, list, Math.min(i, list.length - 1)); else closeModal();
      } catch (err) { b.disabled = false; b.textContent = '🗑 Delete'; toast(err.code === 'network' ? 'No signal — nothing was deleted. Try again.' : 'Could not delete: ' + err.message, { bad: true }); }
    };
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

  /* ---------------- documents: service agreement + completion report (signed on sign.atticsafe.com) ---------------- */
  const SIGN_API = PCFG.SIGN_API_URL || '';
  const SIGN_BASE = PCFG.SIGN_LINK_BASE || 'https://sign.atticsafe.com/';
  const signLinkOf = (id) => SIGN_BASE + '#' + id;
  S.signRecs = S.signRecs || {};
  S.signAt = 0;

  async function sapi(action, data, timeout) {
    if (!SIGN_API) throw new Error('The signing app address is not set (config.js).');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || 60000);
    let res;
    try {
      res = await fetch(SIGN_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action, pin: S.pin }, data || {})), signal: ctrl.signal });
    } catch (e) {
      throw Object.assign(new Error(e.name === 'AbortError' ? 'The signing app is slow right now. Try again.' : 'No connection. Check the signal and try again.'), { code: 'network' });
    } finally { clearTimeout(timer); }
    let out;
    try { out = await res.json(); } catch (e) { throw new Error('The signing app did not answer properly. Try again.'); }
    if (!out.ok) {
      if (out.error === 'bad_pin') throw new Error('Your PIN is not set up in the signing app.');
      throw new Error(out.message || out.error || 'Something went wrong.');
    }
    return out;
  }

  // Watch the signing app: when a customer signs, the job moves forward by itself.
  let syncing = null;
  function syncSigned(force) {
    if (!SIGN_API || !S.user) return Promise.resolve();
    if (syncing) return syncing;
    if (!force && Date.now() - S.signAt < 45000) return Promise.resolve();
    syncing = (async () => {
      const r = await sapi('list', {}, 45000);
      S.signAt = Date.now();
      const map = {};
      r.agreements.forEach((a) => { map[a.id] = a; });
      S.signRecs = map;
      for (const j of S.jobs) {
        const ag = j.agreementId && map[j.agreementId];
        if (ag && ag.status === 'signed' && ['lead', 'inspection', 'proposal'].indexOf(j.stage) >= 0) {
          await setStage(j.id, 'signed', { quiet: true });
          await api('addNote', { customerId: j.customerId, jobId: j.id, type: 'signed', text: 'Customer signed the service agreement' + (ag.signedName ? ' as “' + ag.signedName + '”' : '') + ' on ' + new Date(ag.signedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }).catch(() => {});
          delete S.activity[j.customerId];
          toast((custById(j.customerId) || {}).name + ' signed the agreement ✓');
        }
        // The payment plan agreement.
        const pl = planOf(j), pr = pl && pl.signId && map[pl.signId];
        if (pr && pr.status === 'signed' && !pl.signedAt && !pl._marking) {
          pl._marking = true; // two checks at once must not add the note twice
          const np = Object.assign({}, pl, { signedAt: new Date(pr.signedAt || Date.now()).toISOString(), signedName: pr.signedName || '' });
          delete np._marking;
          try {
            const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, plan: np }, quiet: true });
            Object.assign(j, out.job); saveCache();
            delete S.activity[j.customerId]; // the server wrote the "signed" note
            if ($('#tl') && location.hash.indexOf(j.customerId) >= 0) loadTimeline(j.customerId);
            toast((custById(j.customerId) || {}).name + ' signed the payment plan ✓');
            if ($('#plan-body') && location.hash.indexOf(j.customerId) >= 0) drawPlan(custById(j.customerId), j);
          } catch (e) { delete pl._marking; /* tried again next time */ }
        }
        const cos = coList(j), newly = [];
        cos.forEach((o) => { const r = map[o.id]; if (r && r.status === 'signed' && !o.signedAt) { o.signedAt = new Date(r.signedAt || Date.now()).toISOString(); o.signedName = r.signedName || ''; newly.push(o); } });
        if (newly.length) {
          try {
            const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, changeOrders: cos }, quiet: true });
            Object.assign(j, out.job); saveCache();
            for (const o of newly) {
              await api('addNote', { customerId: j.customerId, jobId: j.id, type: 'signed', text: 'Customer signed change order #' + o.no + ' (' + plusMoney(o.price) + ') · new total ' + money(totalOf(j)) }).catch(() => {});
              toast((custById(j.customerId) || {}).name + ' signed change order #' + o.no + ' ✓');
            }
            delete S.activity[j.customerId];
          } catch (e) { newly.forEach((o) => { o.signedAt = ''; }); }
        }
        const rp = j.reportId && map[j.reportId];
        if (rp && rp.status === 'signed' && ['lead', 'inspection', 'proposal', 'signed', 'scheduled'].indexOf(j.stage) >= 0) {
          await setStage(j.id, 'completed', { quiet: true });
          await api('addNote', { customerId: j.customerId, jobId: j.id, type: 'signed', text: 'Customer signed the completion report' + (rp.signedName ? ' as “' + rp.signedName + '”' : '') }).catch(() => {});
          delete S.activity[j.customerId];
          toast((custById(j.customerId) || {}).name + ' signed the completion report ✓');
        }
      }
    })().catch(() => {}).finally(() => { syncing = null; });
    return syncing;
  }

  /* PDF making (pdf-lib, the same library the signing app uses) */
  let pdfLibP = null;
  function pdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibP) pdfLibP = new Promise((ok, bad) => {
      const s = document.createElement('script'); s.src = 'lib/pdf-lib.min.js';
      s.onload = () => ok(window.PDFLib); s.onerror = () => { pdfLibP = null; bad(new Error('Could not load the PDF maker. Check the signal.')); };
      document.head.appendChild(s);
    });
    return pdfLibP;
  }
  // PDF fonts can't print emojis or unusual characters (that's what turned into "Ø=Ü" before), so they're cleaned out.
  const pdfText = (s) => String(s == null ? '' : s).replace(/\r/g, '').replace(/[‐-―]/g, '-').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"')
    .replace(/…/g, '...').replace(/[   ]/g, ' ').replace(/•/g, '-').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '');

  async function pdfWriter(footerLine) {
    const L = await pdfLib();
    const pdf = await L.PDFDocument.create();
    const F = { reg: await pdf.embedFont(L.StandardFonts.Helvetica), bold: await pdf.embedFont(L.StandardFonts.HelveticaBold), ital: await pdf.embedFont(L.StandardFonts.HelveticaOblique) };
    let logo = null;
    try { logo = await pdf.embedPng(await fetch('brand/logo.png').then((r) => r.arrayBuffer())); } catch (e) { /* no logo */ }
    let mySig = null; // the sender's own drawn signature (Settings → Your signature)
    if (S.mySig) { try { mySig = await pdf.embedPng(Uint8Array.from(atob(S.mySig.split(',')[1]), (ch) => ch.charCodeAt(0))); } catch (e) { mySig = null; } }
    const W = 612, H = 792, M = 54, BOTTOM = 84;
    const navy = L.rgb(0, 0.243, 0.376), green = L.rgb(0.47, 0.74, 0.38), ink = L.rgb(0.08, 0.13, 0.17), gray = L.rgb(0.4, 0.43, 0.46);
    const w = { L, pdf, F, W, H, M, navy, green, ink, gray, pages: [], page: null, y: 0 };
    w.newPage = () => { w.page = pdf.addPage([W, H]); w.pages.push(w.page); w.y = H - M; return w.page; };
    w.ensure = (h) => { if (w.y - h < BOTTOM) w.newPage(); };
    w.lines = (text, font, size, maxW) => {
      const out = [];
      pdfText(text).split('\n').forEach((para) => {
        const words = para.split(/(\s+)/); let cur = '';
        words.forEach((wd) => {
          const t = cur + wd;
          if (font.widthOfTextAtSize(t, size) > maxW && cur.trim()) { out.push(cur.trim()); cur = wd.trim(); } else cur = t;
          while (font.widthOfTextAtSize(cur, size) > maxW) { let n = cur.length; while (n > 1 && font.widthOfTextAtSize(cur.slice(0, n), size) > maxW) n--; out.push(cur.slice(0, n)); cur = cur.slice(n); }
        });
        out.push(cur.trim());
      });
      return out;
    };
    w.text = (text, o) => {
      o = o || {};
      const font = o.font || F.reg, size = o.size || 10, lh = o.lh || size * 1.35, x = o.x == null ? M : o.x, maxW = o.maxW || (W - M - x);
      w.lines(text, font, size, maxW).forEach((ln) => { w.ensure(lh); w.y -= lh; if (ln) w.page.drawText(ln, { x, y: w.y + size * 0.25, size, font, color: o.color || ink }); });
      if (o.after) w.y -= o.after;
    };
    w.heading = (t, size) => { w.ensure((size || 11) * 2.4); w.y -= 6; w.text(t, { font: F.bold, size: size || 11, color: navy, after: 2 }); };
    w.rule = () => { w.ensure(10); w.y -= 6; w.page.drawRectangle({ x: M, y: w.y, width: W - 2 * M, height: 2.2, color: green }); w.y -= 6; };
    w.header = (title) => {
      w.newPage();
      if (logo) { const h = 40, lw = logo.width * h / logo.height; w.page.drawImage(logo, { x: M, y: w.y - h, width: lw, height: h }); }
      w.page.drawText(pdfText(title), { x: W - M - F.bold.widthOfTextAtSize(pdfText(title), 15), y: w.y - 26, size: 15, font: F.bold, color: navy });
      w.y -= 52; w.rule();
    };
    w.rows = (pairs, x, colW) => { // "Label: value" rows
      pairs.forEach(([k, v]) => {
        const lab = pdfText(k) + ': ';
        const lw = F.bold.widthOfTextAtSize(lab, 10);
        const lines = w.lines(v || '-', F.reg, 10, colW - lw);
        lines.forEach((ln, i) => { w.ensure(13.5); w.y -= 13.5; if (i === 0) w.page.drawText(lab, { x, y: w.y + 2.5, size: 10, font: F.bold, color: navy }); w.page.drawText(ln, { x: x + lw, y: w.y + 2.5, size: 10, font: F.reg, color: ink }); });
      });
    };
    w.finePrint = (text) => {
      String(text || '').replace(/\r/g, '').split(/\n\s*\n/).forEach((p) => {
        const t = p.trim(); if (!t) return;
        const nl = t.indexOf('\n');
        if (nl > 0 && nl < 90) { w.ensure(30); w.y -= 4; w.text(t.slice(0, nl), { font: F.bold, size: 9.5, color: navy }); w.text(t.slice(nl + 1), { size: 9, lh: 12, after: 3 }); }
        else { w.y -= 4; w.text(t, { size: 9, lh: 12, after: 3 }); }
      });
    };
    // Signature block. Returns the customer's spots for the signing app (PDF units, from the bottom-left).
    w.signatures = (signer) => {
      w.ensure(170);
      w.heading('SIGNATURES');
      const top = w.y - 10, x0 = M, lx = M + 112, x1 = 340;
      const pi = w.pages.length - 1, pg = w.page;
      const line = (x, y, len) => pg.drawLine({ start: { x, y }, end: { x: x + len, y }, thickness: 0.6, color: gray });
      pg.drawText('Customer Signature', { x: x0, y: top - 26, size: 10, font: F.bold, color: navy });
      line(lx, top - 30, 190);
      pg.drawText('Customer Name', { x: x0, y: top - 62, size: 10, font: F.bold, color: navy });
      line(lx, top - 66, 190);
      pg.drawText('Date', { x: x0, y: top - 92, size: 10, font: F.bold, color: navy });
      line(lx, top - 96, 120);
      pg.drawText('Contractor', { x: x1, y: top - 26, size: 10, font: F.bold, color: navy });
      if (mySig) {
        const r = Math.min(150 / mySig.width, 40 / mySig.height), sw = mySig.width * r, sh = mySig.height * r;
        pg.drawImage(mySig, { x: x1 + 70, y: top - 29, width: sw, height: sh });
        pg.drawText(pdfText(signer.display + ', Attic Safe'), { x: x1 + 70, y: top - 40, size: 7.5, font: F.reg, color: gray });
      } else {
        pg.drawText(pdfText(signer.display + ', Attic Safe'), { x: x1 + 70, y: top - 26, size: 13, font: F.ital, color: ink });
      }
      line(x1 + 68, top - 30, 150);
      pg.drawText('Date', { x: x1, y: top - 62, size: 10, font: F.bold, color: navy });
      pg.drawText(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), { x: x1 + 70, y: top - 62, size: 11, font: F.reg, color: ink });
      line(x1 + 68, top - 66, 150);
      w.y = top - 110;
      return {
        sig: { page: pi, x: lx + 2, y: top - 29, w: 186, h: 36 },
        name: { page: pi, x: lx + 2, y: top - 63, w: 186, h: 12, size: 11 },
        date: { page: pi, x: lx + 2, y: top - 93, w: 116, h: 12, size: 11 },
      };
    };
    w.finish = async (customerFields) => {
      const n = w.pages.length;
      w.pages.forEach((pg, i) => {
        pg.drawText(pdfText(footerLine || ''), { x: M, y: 30, size: 7.5, font: F.reg, color: gray });
        pg.drawText('Page ' + (i + 1) + ' of ' + n, { x: M, y: 42, size: 7.5, font: F.reg, color: gray });
      });
      const initials = w.pages.map((pg, i) => ({ page: i, x: W - 34 - 84, y: 22, w: 84, h: 30 }));
      pdf.setTitle('Attic Safe'); pdf.setProducer('AtticSafe CRM'); pdf.setCreator('AtticSafe CRM');
      return { bytes: await pdf.save(), pages: n, fields: { customer: customerFields, initials } };
    };
    return w;
  }

  const fmtD = (s) => { const d = parseLocal(s); return d ? d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' }) : 'To be scheduled'; };
  // The price the service agreement quotes: the job price minus its discounts (change orders come later, on their own papers).
  const agreementTotal = (j) => (j.price !== '' && j.price != null ? rnd2(Math.max(0, (Number(j.price) || 0) - discTotal(j))) : '');

  // Service agreement deadlines: the price is good for `days` days, the dates are held for `hours` hours (0 = none).
  function makeDeadlines(days, hours, remind) {
    const now = Date.now(); days = Number(days) || 0; hours = Number(hours) || 0;
    return { sentAt: new Date(now).toISOString(), priceUntil: days > 0 ? new Date(now + days * 864e5).toISOString() : '', holdUntil: hours > 0 ? new Date(now + hours * 36e5).toISOString() : '', remind: remind !== false };
  }
  const DL_DAYS = 14, DL_HOURS = 24;
  const CT = { timeZone: 'America/Chicago' };
  const dlDay = (t) => new Date(t).toLocaleDateString('en-US', Object.assign({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }, CT));
  const dlWhen = (t) => new Date(t).toLocaleString('en-US', Object.assign({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, CT));

  async function buildAgreement(c, j, dl) {
    const st = S.settings || {};
    const w = await pdfWriter(st.footerLine);
    w.header('SERVICE AGREEMENT');
    const colW = (w.W - 2 * w.M - 20) / 2, yStart = w.y;
    w.rows([['Owner', c.name], ['Property Address', c.address], ['Phone', c.phone], ['Email', c.email]], w.M, colW);
    const yLeft = w.y; w.y = yStart;
    w.rows([['Contract / Job #', j.jobNo], ['Expected Start Date', fmtD(j.jobDate)], ['Expected Completion Date', fmtD(j.endDate || j.jobDate)], ['Contractor', st.companyLine]], w.M + colW + 20, colW);
    w.y = Math.min(yLeft, w.y) - 6;
    w.heading('SCOPE OF WORK');
    w.text(j.scope || '-', { size: 10, lh: 13.5, after: 4 });
    // Discounts: the regular price and each discount first, then the boxes with the price after the discounts.
    const ds = discList(j).filter((o) => discAmount(j, o) > 0);
    if (ds.length) {
      w.heading('PRICE');
      w.rows([['Contract Price', money(j.price) || '-']].concat(ds.map((o) => ['Discount - ' + discLabel(o), minusMoney(discAmount(j, o))])), w.M, w.W - 2 * w.M);
    }
    const agTotal = agreementTotal(j);
    w.ensure(56); w.y -= 8;
    const boxes = [[ds.length ? 'Total Price After Discount' : 'Total Contract Price', money(agTotal) || '-'], ['Deposit', money(j.deposit) || '$0'], ['Balance Due Upon Completion', agTotal === '' ? '-' : money(rnd2(agTotal - (Number(j.deposit) || 0))) || '-']];
    const bw = (w.W - 2 * w.M - 16) / 3;
    boxes.forEach(([k, v], i) => {
      const x = w.M + i * (bw + 8);
      w.page.drawRectangle({ x, y: w.y - 40, width: bw, height: 40, borderColor: w.L.rgb(0.8, 0.84, 0.87), borderWidth: 0.8 });
      w.page.drawText(k, { x: x + 8, y: w.y - 15, size: 8.5, font: w.F.reg, color: w.gray });
      w.page.drawText(pdfText(v), { x: x + 8, y: w.y - 32, size: 13, font: w.F.bold, color: w.ink });
    });
    w.y -= 52;
    if (dl && (dl.priceUntil || dl.holdUntil)) {
      const t = [];
      if (dl.priceUntil) t.push('This price is valid if this agreement is signed by ' + dlDay(dl.priceUntil) + '.');
      if (dl.holdUntil && Date.parse(dl.holdUntil) > Date.now()) t.push('The expected dates above are reserved until ' + dlWhen(dl.holdUntil) + ' (Central). After that, they may be given to another customer and new dates scheduled' + (dl.priceUntil ? '; the price stays valid until the date above' : '') + '.');
      w.text(t.join(' '), { font: w.F.bold, size: 9.5, lh: 12.5, after: 6 });
    }
    w.finePrint(st.agreementFinePrint);
    const fields = w.signatures(S.user);
    return w.finish(fields);
  }

  async function buildReport(c, j, workText, photoLink) {
    const st = S.settings || {};
    const w = await pdfWriter(st.footerLine);
    w.header('COMPLETION REPORT');
    w.text('FINAL WORK COMPLETION & CUSTOMER ACCEPTANCE', { font: w.F.bold, size: 12, color: w.navy, after: 6 });
    w.rows([['Contract / Job #', j.jobNo], ['Customer Name(s)', c.name], ['Property Address', c.address], ['Project Manager', S.user.display + ', Attic Safe'], ['Project Manager Phone', PHONE],
      // The report uses the real work days when there are any (the agreement keeps the expected dates).
      ['Project Start Date', fmtD(wdList(j).length ? wdList(j)[0].date : j.jobDate)], ['Project Completion Date', fmtD(wdList(j).length ? lastWorkDay(j).date : (j.endDate || j.jobDate))]], w.M, w.W - 2 * w.M);
    w.heading('WORK PERFORMED');
    w.text(workText || '-', { size: 10, lh: 13.5, after: 4 });
    // Photos: a link to the customer's photo page (all Before, During and After) instead of pictures in the PDF.
    if (photoLink) {
      w.heading('PROJECT PHOTOS');
      w.text('See all the before, during and after photos of your project here:', { size: 10, lh: 13.5 });
      const url = photoLink === 'preview' ? 'Your personal photo link is added when the report is sent.' : photoLink;
      const size = 10.5, font = photoLink === 'preview' ? w.F.ital : w.F.bold;
      w.ensure(18); w.y -= 15;
      const tw = Math.min(font.widthOfTextAtSize(pdfText(url), size), w.W - 2 * w.M);
      w.page.drawText(pdfText(url), { x: w.M, y: w.y + 3, size, font, color: photoLink === 'preview' ? w.gray : w.L.rgb(0.05, 0.35, 0.7), maxWidth: w.W - 2 * w.M });
      if (photoLink !== 'preview') {
        w.page.drawLine({ start: { x: w.M, y: w.y + 1.5 }, end: { x: w.M + tw, y: w.y + 1.5 }, thickness: 0.6, color: w.L.rgb(0.05, 0.35, 0.7) });
        // A real, tappable link in the PDF.
        const annot = w.pdf.context.register(w.pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [w.M, w.y - 1, w.M + tw, w.y + 13], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: w.L.PDFString.of(photoLink) } }));
        const annots = w.page.node.lookup(w.L.PDFName.of('Annots'));
        if (annots) annots.push(annot); else w.page.node.set(w.L.PDFName.of('Annots'), w.pdf.context.obj([annot]));
      }
      w.y -= 6;
    }
    const cos = coList(j).filter((o) => o.signedAt).sort((a, b) => a.no - b.no);
    if (cos.length) {
      w.heading('CHANGE ORDERS');
      cos.forEach((o) => {
        w.ensure(30);
        w.text('Change Order #' + o.no + ' - signed ' + new Date(o.signedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ': ' + plusMoney(o.price), { font: w.F.bold, size: 10, lh: 14 });
        w.text(o.work || '-', { size: 9.5, lh: 12.5, x: w.M + 12, after: 4 });
      });
    }
    w.heading('FINAL PAYMENT SUMMARY');
    const dl = discList(j);
    w.rows((cos.length || dl.length ? [['Original Contract Price', money(j.price) || '$0']] : [])
      .concat(cos.length ? [['Change Orders', plusMoney(coAdded(j))]] : [])
      .concat(dl.map((o) => ['Discount - ' + discLabel(o), minusMoney(discAmount(j, o))]))
      .concat(planOf(j) ? (() => { // On a payment plan: the down payment, then the post-dated checks instead of "paid today".
        const p = planOf(j), rest = r2(totalOf(j) - moneyNum(p.down));
        return [['Total Project Cost', money(totalOf(j)) || '-'], ['Down Payment', money(p.down) || '$0'],
          ['Remaining on Payment Plan (0%)', money(rest) + ' in ' + p.checks.length + ' post-dated check' + (p.checks.length > 1 ? 's' : '') + ': ' + p.checks.map((x) => money(x.amount) + (x.date ? ' on ' + fmtD(x.date) : '')).join(', ')]];
      })() : [['Total Project Cost', money(totalOf(j)) || '-'], ['Deposit Previously Paid', money(j.deposit) || '$0'], ['Balance Paid Today', money(finalBalance(j)) || '-']]), w.M, w.W - 2 * w.M);
    w.y -= 6;
    w.finePrint(st.reportFinePrint);
    const fields = w.signatures(S.user);
    return w.finish(fields);
  }

  // Change order PDF: what we found, the extra work, and Current total + this change = New total.
  async function buildChangeOrder(c, j, co) {
    const st = S.settings || {};
    const w = await pdfWriter(st.footerLine);
    w.header('CHANGE ORDER #' + co.no);
    const colW = (w.W - 2 * w.M - 20) / 2, yStart = w.y;
    w.rows([['Owner', c.name], ['Property Address', c.address], ['Phone', c.phone], ['Email', c.email]], w.M, colW);
    const yLeft = w.y; w.y = yStart;
    const ag = j.agreementId && S.signRecs[j.agreementId];
    const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    w.rows([['Contract / Job #', j.jobNo], ['Original Agreement', ag && ag.signedAt ? 'signed ' + day(ag.signedAt) : '-'], ['Change Order Date', day(Date.now())], ['Contractor', st.companyLine]], w.M + colW + 20, colW);
    w.y = Math.min(yLeft, w.y) - 6;
    if (String(co.found || '').trim()) { w.heading('WHAT WE FOUND'); w.text(co.found, { size: 10, lh: 13.5, after: 4 }); }
    w.heading('ADDITIONAL WORK');
    w.text(co.work || '-', { size: 10, lh: 13.5, after: 4 });
    w.ensure(56); w.y -= 8;
    const before = totalOf(j) === '' ? 0 : totalOf(j), add = Number(co.price) || 0;
    const boxes = [['Current Contract Total', money(before) || '$0'], ['This Change Order', plusMoney(add)], ['New Contract Total', money(before + add)]];
    const bw = (w.W - 2 * w.M - 16) / 3;
    boxes.forEach(([k, v], i) => {
      const x = w.M + i * (bw + 8);
      w.page.drawRectangle({ x, y: w.y - 40, width: bw, height: 40, borderColor: w.L.rgb(0.8, 0.84, 0.87), borderWidth: 0.8 });
      w.page.drawText(k, { x: x + 8, y: w.y - 15, size: 8.5, font: w.F.reg, color: w.gray });
      w.page.drawText(pdfText(v), { x: x + 8, y: w.y - 32, size: 13, font: w.F.bold, color: i === 2 ? w.navy : w.ink });
    });
    w.y -= 52;
    w.text('The amount of this change order is added to the balance due upon completion. All other terms of the original Service Agreement stay the same. ' +
      'By signing, the customer approves the additional work and price above.', { size: 9.5, lh: 12.5, after: 6 });
    const fields = w.signatures(S.user);
    return w.finish(fields);
  }

  function bytesToB64(bytes) {
    let s = ''; const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function openPdf(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener';
    if (/Android|iPhone|iPad/i.test(navigator.userAgent)) a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // The job date for the customer's "thank you" email after signing, like "Monday, January 12, 2027".
  // Work days first (the real schedule), otherwise the Expected start date.
  function scheduleText(j) {
    const fmt = (s) => { const d = new Date(String(s).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? '' : d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); };
    const days = (Array.isArray(j.workDays) ? j.workDays : []).map((d) => d && d.date).filter(Boolean).sort();
    if (days.length) return fmt(days[0]) + (days.length > 1 ? ' through ' + fmt(days[days.length - 1]) : '');
    // Expected start, and the expected completion too when the job runs more than one day.
    return j.jobDate ? fmt(j.jobDate) + (j.endDate && j.endDate > j.jobDate ? ' through ' + fmt(j.endDate) : '') : '';
  }
  // If the agreement is still waiting for a signature, keep its job date in step with the job.
  function syncSchedule(j) {
    const r = j && j.agreementId && S.signRecs[j.agreementId];
    if (!r || r.status !== 'sent') return;
    const t = scheduleText(j);
    if ((r.scheduled || '') === t) return;
    sapi('schedule', { id: r.id, scheduled: t }).then((o) => { if (o && o.agreement) S.signRecs[r.id] = o.agreement; }).catch(() => {});
  }

  // Makes the PDF, gives it to the signing app, and remembers it on the job. kind: 'agreement' | 'report'
  async function createSignDoc(c, j, kind, built, opts) {
    const title = kind === 'report' ? 'Completion Report' : 'Service Agreement';
    const old = kind === 'report' ? j.reportId : j.agreementId;
    // The old link is turned off at the same time as the new one is made (turning off a signed one changes nothing).
    const offP = old && (!S.signRecs[old] || S.signRecs[old].status === 'sent') ? sapi('turnOff', { id: old }).then((o) => { if (o.agreement) S.signRecs[old] = o.agreement; }).catch(() => {}) : Promise.resolve();
    const dl = kind === 'agreement' && opts && opts.dl ? opts.dl : null; // deadlines (sent agreements only)
    const r = await sapi('create', { customer: c.name, email: c.email || '', phone: firstPhone(c.phone) || c.phone || '', address: c.address || '', title, scheduled: kind === 'report' ? '' : scheduleText(j), reviewUrl: (opts && opts.reviewUrl) || '', pdf: bytesToB64(built.bytes), pages: built.pages, fields: built.fields,
      expiresAt: dl && dl.priceUntil ? Date.parse(dl.priceUntil) : 0, holdUntil: dl && dl.holdUntil ? Date.parse(dl.holdUntil) : 0 }, 90000);
    const ag = r.agreement;
    S.signRecs[ag.id] = ag;
    const upd = { id: j.id, customerId: c.id };
    upd[kind === 'report' ? 'reportId' : 'agreementId'] = ag.id;
    upd[kind === 'report' ? 'reportPay' : 'agreementPay'] = opts && opts.payAfter === false ? 'off' : ''; // Pay Now after signing
    if (kind === 'agreement') { // the hourly timer reads these: reminders + expiry
      Object.assign(upd, { agreementSent: dl ? dl.sentAt : '', agreementExpires: dl ? dl.priceUntil : '', agreementHold: dl ? dl.holdUntil : '', agreementRemind: dl && dl.remind ? '' : 'off', agreementReminders: '', agreementState: '' });
    }
    const out = await api('saveJob', { job: upd, quiet: true });
    Object.assign(j, out.job); saveCache();
    await offP;
    return ag;
  }

  let lastDocs = null; // the documents section on screen (redrawn when the customer's texts arrive)
  // Was the signing link texted to the customer? (an outgoing text that has the link in it)
  const linkTexted = (c, id) => !!(c && id && (S.texts[c.id] || []).some((t) => t.dir === 'out' && String(t.text || t.body || '').indexOf(id) >= 0));
  function docStatus(id, c) {
    const r = id && S.signRecs[id];
    if (!id) return { state: 'none', text: 'Not sent yet' };
    if (!r) return { state: S.signAt ? 'missing' : 'loading', text: S.signAt ? 'Not found in the signing app (deleted there?)' : 'Checking…' };
    const d = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (r.status === 'signed') return { state: 'signed', text: '✓ Signed by ' + (r.signedName || r.customer) + ' · ' + d(r.signedAt), rec: r };
    if (r.status === 'off') return { state: 'off', text: (r.offReason === 'expired' ? 'Expired unsigned' : 'Canceled') + ' · link turned off ' + (r.offAt ? d(r.offAt) : ''), rec: r };
    if (r.expiresAt && Date.now() > r.expiresAt) return { state: 'off', text: 'Expired unsigned · the price was good until ' + d(r.expiresAt), rec: r };
    const dl = (r.holdUntil ? (Date.now() < r.holdUntil ? ' · dates held until ' + d(r.holdUntil) : ' · date hold ended') : '') +
      (r.expiresAt ? ' · price good until ' + new Date(r.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
    const texted = linkTexted(c, r.id);
    // Made but never emailed or texted (e.g. no email saved): say so, instead of "Sent".
    if (!r.emailedAt && !texted && !r.opens) return { state: 'sent', unsent: true, text: 'Ready to sign · made ' + d(r.createdAt) + ' · not sent to the customer yet — text, email or copy the link' + dl, rec: r };
    return { state: 'sent', text: 'Sent ' + d(r.createdAt) + [r.emailedAt ? ' · emailed' : '', texted ? ' · texted' : ''].join('') + ' · ' + (r.opens ? 'opened ' + r.opens + '× (last ' + ago(new Date(r.lastOpenedAt || r.openedAt).toISOString()) + ')' : 'not opened yet') + dl, rec: r };
  }

  function docsSectionHtml() {
    return '<section class="card" id="docs-card"><div class="row"><h2>Proposal &amp; documents</h2><span class="spacer"></span><button type="button" class="btn link" id="docs-refresh">Refresh</button></div><div id="docs-body" style="margin-top:10px"><div class="muted small">Loading…</div></div></section>';
  }

  async function loadDocs(c, j, force) {
    drawDocs(c, j);
    const props = S.proposals[c.id] && !force && isFresh('pr:' + c.id) ? Promise.resolve()
      : api('proposals', { customerId: c.id }).then((r) => { S.proposals[c.id] = r.proposals; S.fetchedAt['pr:' + c.id] = Date.now(); }).catch(() => {});
    await Promise.all([props, syncSigned(force)]);
    if (location.hash.indexOf('/c/' + c.id) >= 0) drawDocs(c, j);
  }

  function drawDocs(c, j) {
    const box = $('#docs-body'); if (!box || !j) return;
    const props = (S.proposals[c.id] || []).filter((p) => p.jobId === j.id);
    const last = props[0];
    lastDocs = { c, j };
    const ag = docStatus(j.agreementId, c), rp = docStatus(j.reportId, c);
    const row = (title, status, btns) => '<div class="docrow"><div style="min-width:0;flex:1 1 220px"><div class="doc-t">' + title + '</div><div class="doc-s' + (status.state === 'signed' ? ' ok' : '') + '">' + esc(status.text) + '</div></div><div class="doc-b">' + btns + '</div></div>';
    const signBtns = (st, kind) => {
      if (st.state === 'signed') return '<a class="btn" href="' + esc(st.rec.signedUrl) + '" target="_blank" rel="noopener">View signed PDF</a>';
      if (st.state === 'sent') return '<button type="button" class="btn" data-doc="open" data-kind="' + kind + '">Sign on this phone</button>' +
        (smsNumber(c) ? '<button type="button" class="btn' + (st.unsent ? ' primary' : '') + '" data-doc="text" data-kind="' + kind + '">Text link</button>' : '') +
        '<button type="button" class="btn" data-doc="copy" data-kind="' + kind + '">Copy link</button>' +
        (c.email ? '<button type="button" class="btn" data-doc="email" data-kind="' + kind + '">Email link</button>' : '') +
        (kind === 'agreement' ? '<button type="button" class="btn" data-doc="update" data-kind="agreement" title="Rebuilds it from the job (price, discounts, scope, dates). Same link, no new email.">Update it (same link)</button>' : '') +
        '<button type="button" class="btn link" data-doc="new" data-kind="' + kind + '">Make a new one</button>' +
        '<button type="button" class="btn link danger-link" data-doc="cancel" data-kind="' + kind + '">Cancel</button>';
      if (st.state === 'loading') return '';
      return '<button type="button" class="btn" data-doc="preview" data-kind="' + kind + '">Preview PDF</button><button type="button" class="btn primary" data-doc="new" data-kind="' + kind + '">' + (kind === 'report' ? 'Prepare & send' : 'Send to sign') + '</button>';
    };
    box.innerHTML =
      row('Proposal', { text: last ? 'Sent ' + new Date(last.sentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' by ' + userName(last.by) + (last.price ? ' · ' + money(last.price) : '') + (props.length > 1 ? ' · ' + props.length + ' sent' : '') : 'Not sent yet' },
        (last ? '<button type="button" class="btn" data-doc="viewprop">View</button>' : '') + '<a class="btn' + (last ? '' : ' primary') + '" href="#/c/' + esc(c.id) + '/j/' + esc(j.id) + '/proposal">' + (last ? 'Write a new one' : 'Write proposal') + '</a>') +
      row('Service agreement', ag, signBtns(ag, 'agreement')) +
      coRowsHtml(c, j, ag, row) +
      row('Completion report', rp, signBtns(rp, 'report')) +
      (j.stage === 'completed' || j.stage === 'paid' ? row('Review request', { state: j.reviewAt ? 'signed' : 'none', text: j.reviewAt ? '✓ Asked ' + new Date(j.reviewAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Not asked yet' },
        (PHOTO_API ? '<button type="button" class="btn primary" data-doc="revphotos">⭐ With photos</button>' : '') +
        (smsNumber(c) ? '<button type="button" class="btn" data-doc="revtext">Text</button>' : '') + (knownEmails(c).length ? '<button type="button" class="btn" data-doc="revmail">Email</button>' : '')) : '');
    $$('[data-doc]', box).forEach((b) => { b.onclick = () => docAction(c, j, b.dataset.doc, b.dataset.kind, b); });
    const rf = $('#docs-refresh'); if (rf) rf.onclick = () => loadDocs(c, j, true);
  }

  // "Change orders" row (once the job is signed) plus one row per change order.
  function coRowsHtml(c, j, ag, row) {
    const cos = coList(j).slice().sort((a, b) => a.no - b.no);
    const canMake = ag.state === 'signed' || ['signed', 'scheduled', 'completed', 'paid'].indexOf(j.stage) >= 0;
    if (!canMake && !cos.length) return '';
    const day = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const head = row('Change orders', { state: coAdded(j) ? 'signed' : 'none', text: cos.some((o) => o.signedAt) ? 'Signed changes ' + plusMoney(coAdded(j)) + ' · new total ' + money(totalOf(j)) : cos.length ? 'Waiting for the customer to sign' : 'Found extra work? Make a change order for the customer to sign.' },
      canMake ? '<button type="button" class="btn' + (cos.length ? '' : ' primary') + '" data-doc="new" data-kind="co">New change order</button>' : '');
    return head + cos.map((o) => {
      const r = S.signRecs[o.id];
      const st = o.signedAt ? { state: 'signed', text: '✓ Signed by ' + (o.signedName || c.name) + ' · ' + day(o.signedAt), rec: r } : docStatus(o.id);
      const a = ' data-kind="co" data-co="' + esc(o.id) + '"';
      let btns = '';
      if (st.state === 'signed') btns = r && r.signedUrl ? '<a class="btn" href="' + esc(r.signedUrl) + '" target="_blank" rel="noopener">View signed PDF</a>' : '';
      else if (st.state === 'sent') btns = '<button type="button" class="btn" data-doc="open"' + a + '>Sign on this phone</button><button type="button" class="btn" data-doc="copy"' + a + '>Copy link</button>' +
        (c.email ? '<button type="button" class="btn" data-doc="email"' + a + '>Email again</button>' : '') + '<button type="button" class="btn link danger-link" data-doc="cocancel"' + a + '>Cancel</button>';
      else if (st.state !== 'loading') btns = '<button type="button" class="btn link danger-link" data-doc="cocancel"' + a + '>Remove</button>';
      return '<div class="co-sub">' + row('Change order #' + o.no + ' · ' + esc(plusMoney(o.price)), st, btns) + '</div>';
    }).join('');
  }

  async function docAction(c, j, what, kind, btn) {
    const id = kind === 'report' ? j.reportId : kind === 'co' ? btn.dataset.co : j.agreementId;
    if (kind === 'co' && what === 'new') return openChangeOrder(c, j);
    // Pull back a sent service agreement / completion report: its signing link stops working and the
    // waiting deposit / balance payment link (if any) is canceled with it.
    if ((kind === 'agreement' || kind === 'report') && what === 'cancel') {
      const name = kind === 'report' ? 'completion report' : 'service agreement';
      if (!S.pays[c.id]) { try { S.pays[c.id] = (await api('checkPayments', { customerId: c.id })).payments || []; } catch (e) { /* cancel the link anyway */ } }
      const open = jobPays(c, j).filter((p) => p.status === 'open' && p.kind === (kind === 'report' ? 'balance' : 'deposit'));
      if (!confirm('Cancel the ' + name + '?\n\nIts signing link will stop working' + (open.length ? ', and the waiting payment link (' + money(open[0].amount) + ') will be canceled too' : '') + '. You can send a new one any time.')) return;
      btn.disabled = true;
      try {
        const x = await sapi('turnOff', { id });
        if (x.agreement) S.signRecs[id] = x.agreement;
        if (x.agreement && x.agreement.status === 'signed') { toast('Already signed — nothing to cancel', { bad: true }); drawDocs(c, j); return; }
        let payOff = 0;
        for (const p of open) { try { const r = await api('voidPayment', { id: p.id }); Object.assign(p, r.payment); payOff++; } catch (e) { toast('The payment link couldn’t be canceled: ' + e.message, { bad: true }); } }
        noteLater(c.id, j.id, 'doc', (kind === 'report' ? 'Completion report' : 'Service agreement') + ' canceled — signing link turned off' + (payOff ? ', payment link canceled' : ''));
        toast((kind === 'report' ? 'Completion report' : 'Service agreement') + ' canceled' + (payOff ? ' · payment link canceled' : ''));
        renderCustomer(c.id, j.id);
      } catch (e) { btn.disabled = false; toast(e.message, { bad: true }); }
      return;
    }
    if (kind === 'co' && what === 'cocancel') {
      const o = coList(j).find((x) => x.id === id); if (!o) return;
      if (!confirm('Cancel change order #' + o.no + '? Its signing link will stop working.')) return;
      try {
        const [, out] = await Promise.all([ // turning the link off and saving the job happen at the same time
          S.signRecs[id] && S.signRecs[id].status === 'sent' ? sapi('turnOff', { id }).then((x) => { if (x.agreement) S.signRecs[id] = x.agreement; }).catch(() => {}) : null,
          api('saveJob', { job: { id: j.id, customerId: c.id, changeOrders: coList(j).filter((x) => x.id !== id) }, quiet: true }),
        ]);
        Object.assign(j, out.job); saveCache();
        noteLater(c.id, j.id, 'doc', 'Change order #' + o.no + ' canceled');
        toast('Change order #' + o.no + ' canceled');
        renderCustomer(c.id, j.id);
      } catch (e) { toast(e.message, { bad: true }); }
      return;
    }
    if (kind === 'co' && what === 'email') {
      const o = coList(j).find((x) => x.id === id); if (!o) return;
      if (!confirm('Email change order #' + o.no + ' to ' + c.email + ' again?')) return;
      try { await api('sendChangeOrder', { customerId: c.id, jobId: j.id, coId: id, to: [c.email], signLink: signLinkOf(id) }); toast('Change order emailed to ' + c.email); delete S.activity[c.id]; loadTimeline(c.id); } catch (e) { toast(e.message, { bad: true }); }
      return;
    }
    if (what === 'viewprop') {
      const p = (S.proposals[c.id] || []).find((x) => x.jobId === j.id);
      if (p) openModal(p.title, '<p class="muted small" style="margin:0 0 10px">Sent ' + esc(new Date(p.sentAt).toLocaleString('en-US')) + ' by ' + esc(userName(p.by)) + ' to ' + esc(p.to) + (p.price ? ' · ' + esc(money(p.price)) : '') + '</p><div class="propview">' + esc(p.body) + '</div>');
      return;
    }
    if (what === 'revphotos') return openReviewRequest(c, j);
    if (what === 'revtext') return openTexter(c, j, 'review');
    if (what === 'revmail') return openCompose(c, j, { template: 'review', onSent: () => drawDocs(c, j) });
    if (what === 'copy') { const l = signLinkOf(id); try { await navigator.clipboard.writeText(l); toast('Link copied'); } catch (e) { prompt('Copy this link:', l); } return; }
    if (what === 'open') { window.open(signLinkOf(id), '_blank', 'noopener'); return; }
    if (what === 'text') return textSignLink(c, j, kind, id);
    if (what === 'email') {
      if (!confirm('Email the signing link to ' + c.email + ' again?')) return;
      try { const em = await sapi('emailLink', { id }); if (em.agreement) S.signRecs[id] = em.agreement; toast('Signing link emailed to ' + c.email); drawDocs(c, j); } catch (e) { toast(e.message, { bad: true }); }
      return;
    }
    if (kind === 'report') return openReport(c, j, what === 'preview');
    if (what === 'update') return updateAgreement(c, j, btn);
    // agreement
    if (!j.price) { toast('Add the price on the job first (and save it).', { bad: true }); return; }
    if (!String(j.scope || '').trim()) { toast('Add the scope of work on the job first (and save it).', { bad: true }); return; }
    const jf = $('#jform'); if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the agreement has the right details.', { bad: true }); return; }
    if (what !== 'preview' && !(await ensureMySig())) return;
    const oldSent = id && S.signRecs[id] && S.signRecs[id].status === 'sent';
    let choice = null;
    if (what !== 'preview' && c.email) { choice = await askSendAgreement(c, j, oldSent ? 'The agreement sent before will stop working.' : ''); if (!choice) return; }
    else if (what !== 'preview' && oldSent && !confirm('Make a new agreement? The old signing link will stop working.')) return;
    const label = btn.textContent; btn.disabled = true; btn.textContent = 'Making the PDF…';
    try {
      const built = await buildAgreement(c, j, what === 'preview' ? makeDeadlines(DL_DAYS, DL_HOURS) : choice && choice.dl);
      if (what === 'preview') { openPdf(built.bytes, 'Service Agreement - ' + c.name + '.pdf'); return; }
      btn.textContent = 'Sending…';
      const ag = await createSignDoc(c, j, 'agreement', built, { payAfter: !choice || choice.after, dl: choice && choice.dl });
      noteLater(c.id, j.id, 'doc', 'Service agreement sent to sign' + (c.email ? ' (emailed to ' + c.email + (choice && choice.pay ? ', with the deposit payment link' : '') + ')' : '') + (choice && !choice.after ? ' · no Pay Now after signing' : ''));
      if (c.email) { await emailAgreement(c, j, ag.id, choice && choice.pay); toast('Agreement emailed to ' + c.email + (choice && choice.pay ? ' with the deposit link' : '')); if ($('#pay-body')) drawPays(c, j); }
      else if (smsNumber(c)) { toast('Agreement ready — no email saved, so text the link.'); drawDocs(c, j); textSignLink(c, j, 'agreement', ag.id); return; }
      else toast('Agreement ready — no email or phone saved, so copy the link or tap “Sign on this phone”.');
      drawDocs(c, j); // the new agreement is already known, so there's no need to reload every agreement
    } catch (e) { toast(e.message, { bad: true }); }
    finally { btn.disabled = false; btn.textContent = label; }
  }

  // Text the signing link (service agreement or completion report): the message opens ready to change, then send.
  function textSignLink(c, j, kind, id) {
    const what = kind === 'report' ? 'completion report' : 'service agreement';
    const text = 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Here is the link to review and sign your ' + what + ' on your phone: ' + signLinkOf(id);
    return openTexter(c, j, '', { label: kind === 'report' ? 'Completion report signing link' : 'Agreement signing link', text,
      onSent: () => { setTimeout(() => { delete S.fetchedAt['tx:' + c.id]; loadTexts(c, true); if ($('#docs-body')) drawDocs(c, j); }, 1200); } });
  }

  // A service agreement still waiting for a signature: rebuild it from the job as it is now and put it behind the SAME link,
  // so the link in the emails already sent opens the new version. No new email; the deadlines stay as they were.
  async function updateAgreement(c, j, btn, asked) {
    j = freshJob(j);
    const r = j.agreementId && S.signRecs[j.agreementId];
    if (!r || r.status !== 'sent') { toast('There is no service agreement waiting for a signature.', { bad: true }); return false; }
    if (r.expiresAt && Date.now() > r.expiresAt) { toast('This agreement already expired. Tap “Make a new one”.', { bad: true }); return false; }
    if (!j.price) { toast('Add the price on the job first (and save it).', { bad: true }); return false; }
    if (!String(j.scope || '').trim()) { toast('Add the scope of work on the job first (and save it).', { bad: true }); return false; }
    const jf = $('#jform'); if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the agreement has the right details.', { bad: true }); return false; }
    if (!asked && !confirm('Update the service agreement waiting for ' + c.name + '?\n\nIt is rebuilt from the job as it is now (price, discounts, scope, dates): total ' + money(agreementTotal(j)) + '.\n\nThe link stays the same, so the link in the emails already sent opens the new version. No new email is sent.')) return false;
    if (!(await ensureMySig())) return false;
    const label = btn ? btn.textContent : ''; if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
    try {
      const dl = { sentAt: j.agreementSent || '', priceUntil: r.expiresAt ? new Date(r.expiresAt).toISOString() : '', holdUntil: r.holdUntil ? new Date(r.holdUntil).toISOString() : '' };
      const built = await buildAgreement(c, j, dl);
      const x = await sapi('replace', { id: r.id, pdf: bytesToB64(built.bytes), pages: built.pages, fields: built.fields, reason: 'updated from the CRM' }, 90000);
      if (x.agreement) S.signRecs[r.id] = x.agreement;
      const ds = discList(j).filter((o) => discAmount(j, o) > 0);
      noteLater(c.id, j.id, 'doc', 'Service agreement updated (same link, no new email) · total ' + money(agreementTotal(j)) + (ds.length ? ' after ' + ds.map(discLabel).join(', ') : ''));
      toast('Agreement updated — the same link now shows ' + money(agreementTotal(j)));
      if ($('#docs-body')) drawDocs(c, j);
      return true;
    } catch (e) { toast(e.message, { bad: true }); return false; }
    finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
  }

  async function openReport(c, j, previewOnly) {
    const jf = $('#jform'); if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the report has the right details.', { bad: true }); return; }
    if (!previewOnly && !(await ensureMySig())) return;
    // The report links to the customer's photo page instead of carrying pictures.
    let st = j.photoJobId && S.photos[j.photoJobId];
    if (j.photoJobId && !st) {
      try { const r = await papi('jobPhotos', { jobId: j.photoJobId }, 60000); st = S.photos[j.photoJobId] = { list: r.job.photos || [], token: r.job.shareToken || '', url: r.job.url, at: Date.now(), filter: 'all' }; } catch (e) { st = null; }
    }
    const all = st ? st.list : [];
    const nPh = all.filter((p) => !p.isVideo).length, nVid = all.length - nPh;
    const html = '<form id="rform">' +
      '<label class="f">Work performed<textarea name="work" rows="6">' + esc(j.scope || '') + '</textarea></label>' +
      (all.length ? '<label class="check" style="margin-top:12px"><input type="checkbox" name="plink" checked><span>Add the link to all the photos (Before, During and After) — ' + nPh + ' photo' + (nPh === 1 ? '' : 's') + (nVid ? ' and ' + nVid + ' video' + (nVid === 1 ? '' : 's') : '') +
          '<br><span class="muted small">When you send, every photo and video of this customer becomes visible on their photo page.</span></span></label>'
        : '<p class="muted small" style="margin:12px 0 0">No photos for this customer yet, so the report has no photo link.</p>') +
      '<div class="grid g3" style="margin-top:12px"><div class="f"><span>Total</span><div class="balance">' + esc(money(totalOf(j)) || '—') + '</div></div><div class="f"><span>Deposit paid</span><div class="balance">' + esc(money(j.deposit) || '$0') + '</div></div><div class="f"><span>Balance paid today</span><div class="balance">' + esc(money(finalBalance(j)) || '—') + '</div></div></div>' +
      (coList(j).some((o) => o.signedAt) ? '<p class="small" style="margin:8px 0 0">Includes ' + coList(j).filter((o) => o.signedAt).map((o) => 'change order #' + o.no + ' (' + esc(plusMoney(o.price)) + ')').join(', ') + ' — listed in the report.</p>' : '') +
      (discList(j).length ? '<p class="small" style="margin:8px 0 0">Includes ' + discList(j).map((o) => esc(discLabel(o)) + ' (' + esc(minusMoney(discAmount(j, o))) + ')').join(', ') + ' — listed in the report.</p>' : '') +
      (coList(j).some((o) => !o.signedAt) ? '<p class="small warn-text" style="margin:8px 0 0">' + coList(j).filter((o) => !o.signedAt).map((o) => 'Change order #' + o.no).join(', ') + ' is not signed yet, so it is not in the total.</p>' : '') +
      '<p class="muted small">Prices come from the job. Change them on the job card if needed.</p>' +
      (balDue(c, j) > 0 ? '<label class="check"><input type="checkbox" name="payafter" checked><span>Show <b>Pay Now</b> after they sign (' + esc(money(balDue(c, j))) + ' balance)<br><span class="muted small">On the thank-you page right after they submit</span></span></label>' : '') +
      (c.email && balDue(c, j) > 0 ? '<label class="check" style="margin-top:4px"><input type="checkbox" name="paynow"><span>Add the <b>Pay now</b> button for the balance (' + esc(money(balDue(c, j))) + ') — card, Zelle or check<br><span class="muted small">Only in the emailed report.</span></span></label>' : '') +
      '<fieldset class="askrev" id="askrev"><legend>Ask the customer for a Google review?</legend>' +
        '<label class="check"><input type="radio" name="rev" value="yes"><span>Yes — add the review link</span></label>' +
        '<label class="check"><input type="radio" name="rev" value="no"><span>No — leave it out</span></label>' +
        '<div class="muted small">Goes in the report email and in the email with their signed copy.</div></fieldset>' +
      '<p class="err" id="rerr"></p>' +
      '<div class="row"><button type="button" class="btn" id="rprev">Preview PDF</button><span class="spacer"></span>' +
      '<button type="button" class="btn" id="rnow">Sign now on this phone</button>' + (c.email ? '<button type="button" class="btn primary" id="rmail">Email to ' + esc(c.email) + '</button>' : '') + '</div></form>';
    const m = openModal('Completion report · ' + c.name, html, { sticky: true });
    m.querySelector('.modal').classList.add('wide');
    const f = $('#rform', m);
    const build = async (preview) => {
      let link = '';
      if (f.plink && f.plink.checked) {
        if (preview) link = st.token ? customerUrl(st.token) : 'preview';
        else {
          // Show everything (Before, During, After) on the customer's photo page — at the same time as making the link.
          const hidden = st.list.filter((p) => !p.shown);
          await Promise.all([
            st.token ? null : papi('share', { jobId: j.photoJobId }).then((r) => { st.token = r.token; }),
            pool(hidden, 6, (p) => papi('setPhoto', { id: p.id, shown: true }).then(() => { p.shown = true; })),
          ]);
          link = customerUrl(st.token);
        }
      }
      reportLink = link;
      return buildReport(c, j, f.work.value, link);
    };
    let reportLink = '';
    const run = async (btn, mode) => {
      $('#rerr', m).textContent = '';
      const rv = ($('input[name=rev]:checked', f) || {}).value;
      if (mode !== 'preview' && !rv) { $('#rerr', m).textContent = 'Choose Yes or No for the Google review link first.'; $('#askrev', m).classList.add('need'); return; }
      const askReview = rv === 'yes';
      const label = btn.textContent; $$('button', f).forEach((b) => { b.disabled = true; }); btn.textContent = 'Making the PDF…';
      try {
        const built = await build(mode === 'preview');
        if (mode === 'preview') { openPdf(built.bytes, 'Completion Report - ' + c.name + '.pdf'); return; }
        if ($('#ph-body')) drawPhotos(c, j); // the photos now show "Customer sees"
        btn.textContent = 'Sending…';
        const ag = await createSignDoc(c, j, 'report', built, { reviewUrl: askReview ? ((S.settings || {}).reviewRequestUrl || '') : '', payAfter: !f.payafter || f.payafter.checked });
        noteLater(c.id, j.id, 'doc', 'Completion report sent to sign' + (mode === 'email' ? ' (emailed to ' + c.email + ')' : ' (signed on our phone)') + (askReview ? ' · with the Google review link' : ' · no review link'));
        if (askReview && mode === 'now' && !j.reviewAt) api('saveJob', { job: { id: j.id, customerId: c.id, reviewAt: true }, quiet: true }).then((o) => { Object.assign(j, o.job); saveCache(); }).catch(() => {});
        // The CRM sends this email itself, so the photo link is a real "click here" link (links inside the PDF can't be tapped on the signing page).
        if (mode === 'email') {
          let pay = {};
          if (f.paynow && f.paynow.checked) {
            const amt = balDue(c, j);
            const pr = await api('requestPayment', { customerId: c.id, jobId: j.id, kind: 'balance', amount: amt, payBase: payUrlBase(), log: false });
            pay = { payLink: payLinkOf(pr.payment), payAmount: amt, payWhat: 'Balance due' };
            if (pr.squareError) toast('The card option isn’t on this one (' + pr.squareError + '). Zelle and check still are.', { bad: true });
            const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((x) => x.id === pr.payment.id)) l.push(pr.payment);
          }
          const sr = await api('sendReport', Object.assign({ customerId: c.id, jobId: j.id, to: [c.email], signLink: signLinkOf(ag.id), photosLink: reportLink && reportLink !== 'preview' ? reportLink : '', askReview }, pay));
          if ($('#pay-body')) drawPays(c, j);
          if (sr.job) { Object.assign(j, sr.job); saveCache(); } // the email also asks for a review
          toast('Completion report emailed to ' + c.email);
        }
        closeModal();
        if (mode === 'now') window.open(signLinkOf(ag.id), '_blank', 'noopener');
        drawDocs(c, j); loadTimeline(c.id);
        setTimeout(() => promptReviewRequest(c, j), 400);
      } catch (e) { $('#rerr', m).textContent = e.message; }
      finally { if (document.body.contains(btn)) { $$('button', f).forEach((b) => { b.disabled = false; }); btn.textContent = label; } }
    };
    $('#rprev', m).onclick = (e) => run(e.currentTarget, 'preview');
    $('#rnow', m).onclick = (e) => run(e.currentTarget, 'now');
    if ($('#rmail', m)) $('#rmail', m).onclick = (e) => run(e.currentTarget, 'email');
    if (previewOnly) run($('#rprev', m), 'preview');
  }

  // New change order: what we found, the extra work and the added price → a PDF the customer signs in the signing app.
  async function openChangeOrder(c, j) {
    const jf = $('#jform'); if (jf && jf.dataset.dirty === '1') { toast('Save the job first, so the change order has the right details.', { bad: true }); return; }
    let st = j.photoJobId && S.photos[j.photoJobId];
    if (j.photoJobId && !st) {
      try { const r = await papi('jobPhotos', { jobId: j.photoJobId }, 60000); st = S.photos[j.photoJobId] = { list: r.job.photos || [], token: r.job.shareToken || '', url: r.job.url, at: Date.now(), filter: 'all' }; } catch (e) { st = null; }
    }
    const nAll = st ? st.list.length : 0;
    const no = coList(j).reduce((m, o) => Math.max(m, o.no || 0), 0) + 1;
    const before = Number(totalOf(j)) || 0;
    const html = '<form id="coform">' +
      '<label class="f">What we found <span class="hint">optional</span><textarea name="found" rows="3" placeholder="e.g. Rotted roof decking above the garage, about 40 sq ft"></textarea></label>' +
      '<label class="f" style="margin-top:10px">Additional work<textarea name="work" rows="4" placeholder="e.g. Replace damaged decking and seal the area"></textarea></label>' +
      '<div class="grid g3" style="margin-top:10px"><label class="f">Added price <span class="hint">use a minus for a credit</span><input name="price" inputmode="decimal" placeholder="$0" autocomplete="off"></label>' +
        '<div class="f"><span>Current total</span><div class="balance">' + esc(money(before) || '$0') + '</div></div>' +
        '<div class="f"><span>New total</span><div class="balance" id="conew">' + esc(money(before) || '$0') + '</div></div></div>' +
      '<p class="muted small" style="margin:6px 0 0">The added price goes onto the balance due at completion. It counts only after the customer signs.</p>' +
      (nAll ? '<label class="check" style="margin-top:12px"><input type="checkbox" name="plink"><span>Email the link to the photos too<br><span class="muted small">Every photo and video of this customer becomes visible on their photo page.</span></span></label>' : '') +
      '<p class="err" id="coerr"></p>' +
      '<div class="row"><button type="button" class="btn" id="coprev">Preview PDF</button><span class="spacer"></span>' +
      '<button type="button" class="btn" id="conow">Sign now on this phone</button><button type="button" class="btn" id="colink">Copy link to text</button>' + (c.email ? '<button type="button" class="btn primary" id="comail">Email to ' + esc(c.email) + '</button>' : '') + '</div></form>';
    const m = openModal('Change order #' + no + ' · ' + c.name, html, { sticky: true });
    m.querySelector('.modal').classList.add('wide');
    const f = $('#coform', m);
    const amount = () => { const s = String(f.price.value).replace(/[$,\s]/g, ''); return s === '' || s === '-' ? NaN : Number(s); };
    f.price.addEventListener('input', () => { const a = amount(); $('#conew', m).textContent = money(before + (isNaN(a) ? 0 : a)) || '$0'; });
    const run = async (btn, mode) => {
      const err = $('#coerr', m); err.textContent = '';
      const co = { no, found: f.found.value.trim(), work: f.work.value.trim(), price: amount() };
      if (!co.work) { err.textContent = 'Write the additional work.'; f.work.focus(); return; }
      if (isNaN(co.price) || co.price === 0) { err.textContent = 'Enter the added price (a minus for a credit).'; f.price.focus(); return; }
      if (mode !== 'preview' && !(await ensureMySig())) return;
      const label = btn.textContent; $$('button', f).forEach((b) => { b.disabled = true; }); btn.textContent = 'Making the PDF…';
      try {
        const built = await buildChangeOrder(c, j, co);
        if (mode === 'preview') { openPdf(built.bytes, 'Change Order ' + no + ' - ' + c.name + '.pdf'); return; }
        btn.textContent = 'Sending…';
        // The photo link is prepared at the same time as the change order is made.
        const photoP = mode === 'email' && f.plink && f.plink.checked && st ? (async () => {
          const hidden = st.list.filter((p) => !p.shown);
          await Promise.all([
            st.token ? null : papi('share', { jobId: j.photoJobId }).then((x) => { st.token = x.token; }),
            pool(hidden, 6, (p) => papi('setPhoto', { id: p.id, shown: true }).then(() => { p.shown = true; })),
          ]);
          if ($('#ph-body')) drawPhotos(c, j);
          return customerUrl(st.token);
        })() : Promise.resolve('');
        photoP.catch(() => {}); // a problem here is reported below, when the email needs the link
        const r = await sapi('create', { customer: c.name, email: c.email || '', phone: firstPhone(c.phone) || c.phone || '', address: c.address || '', title: 'Change Order #' + no, scheduled: '', pdf: bytesToB64(built.bytes), pages: built.pages, fields: built.fields }, 90000);
        const ag = r.agreement; S.signRecs[ag.id] = ag;
        const list = coList(j).concat([{ id: ag.id, no, found: co.found, work: co.work, price: co.price, createdAt: new Date().toISOString(), by: S.user.id, signedAt: '', signedName: '' }]);
        const out = await api('saveJob', { job: { id: j.id, customerId: c.id, changeOrders: list }, quiet: true });
        Object.assign(j, out.job); saveCache();
        noteLater(c.id, j.id, 'doc', 'Change order #' + no + ' (' + plusMoney(co.price) + ') sent to sign' + (mode === 'email' ? ' (emailed to ' + c.email + ')' : mode === 'link' ? ' (link copied to text)' : ' (signed on our phone)'));
        if (mode === 'email') {
          await api('sendChangeOrder', { customerId: c.id, jobId: j.id, coId: ag.id, to: [c.email], signLink: signLinkOf(ag.id), photosLink: await photoP });
          toast('Change order #' + no + ' emailed to ' + c.email);
        }
        if (mode === 'link') {
          // Show the signing link with a ready message to paste into a text (copying needs a fresh tap).
          const link = signLinkOf(ag.id);
          const msg = 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Here is change order #' + no + ' (' + plusMoney(co.price) + ') for the extra work. Please review and sign here: ' + link;
          renderCustomer(c.id, j.id);
          const canText = crOn() && !!smsNumber(c);
          f.innerHTML = '<p style="margin:0 0 10px">✓ Change order #' + no + ' is ready to sign. ' + (canText ? 'Send it as a text, or copy the message.' : 'Copy the message and paste it into a text to ' + esc(c.name) + '.') + '</p>' +
            '<label class="f">Message<textarea id="comsg" rows="4">' + esc(msg) + '</textarea></label>' +
            '<div class="paylink" style="margin-top:8px"><input readonly value="' + esc(link) + '" aria-label="Signing link"></div>' +
            '<div class="row" style="margin-top:10px">' + (canText ? '<button type="button" class="btn primary" id="cotext">💬 Send as a text</button>' : '') +
            '<button type="button" class="btn' + (canText ? '' : ' primary') + '" id="cocopymsg">Copy message</button><button type="button" class="btn" id="cocopylink">Copy link only</button>' +
            '<span class="spacer"></span><button type="button" class="btn" data-close>Done</button></div>';
          const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(what + ' copied'); } catch (e3) { prompt('Copy this:', text); } };
          $('#cocopymsg', m).onclick = () => copy($('#comsg', m).value, 'Message');
          $('#cocopylink', m).onclick = () => copy(link, 'Link');
          if (canText) $('#cotext', m).onclick = () => { const t = $('#comsg', m).value; closeModal(); openTexter(c, j, '', { text: t, label: 'Change order #' + no }); };
          $$('[data-close]', f).forEach((b) => { b.onclick = () => closeModal(); });
          return;
        }
        closeModal();
        if (mode === 'now') window.open(signLinkOf(ag.id), '_blank', 'noopener');
        renderCustomer(c.id, j.id);
      } catch (e) { err.textContent = e.message; }
      finally { if (document.body.contains(btn)) { $$('button', f).forEach((b) => { b.disabled = false; }); btn.textContent = label; } }
    };
    $('#coprev', m).onclick = (e) => run(e.currentTarget, 'preview');
    $('#conow', m).onclick = (e) => run(e.currentTarget, 'now');
    $('#colink', m).onclick = (e) => run(e.currentTarget, 'link');
    if ($('#comail', m)) $('#comail', m).onclick = (e) => run(e.currentTarget, 'email');
    setTimeout(() => f.found.focus(), 50);
  }

  /* ---------------- proposal screen ---------------- */
  function propHeadingHtml(p) { return '<h3 class="pv-h">' + esc(p.trim()) + '</h3>'; }
  const isHeadingPara = (t) => { t = String(t).trim(); return t.indexOf('\n') < 0 && t.length > 0 && t.length <= 70 && !/[.:,;!?]$/.test(t) && !/^https?:/.test(t); };
  function proposalBodyHtml(body) {
    return String(body || '').replace(/\r/g, '').split(/\n\s*\n/).filter((p) => p.trim()).map((p) => isHeadingPara(p) ? propHeadingHtml(p) : '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>').join('');
  }

  // Makes a photo small enough to put inside an email (returns plain base64 JPEG).
  function shrinkJpeg(dataUrl, max) {
    return new Promise((ok, bad) => {
      const im = new Image();
      im.onload = () => {
        const sc = Math.min(1, max / Math.max(im.width, im.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(im.width * sc); cv.height = Math.round(im.height * sc);
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        ok(cv.toDataURL('image/jpeg', 0.82).split(',')[1]);
      };
      im.onerror = () => bad(new Error('A photo could not be added. Try again, or untick the photos.'));
      im.src = dataUrl;
    });
  }

  function renderProposal(cid, jid) {
    const c = custById(cid), j = S.jobs.find((x) => x.id === jid);
    if (!c || !j) return renderMissing();
    const st = S.settings || {};
    const draftKey = 'crm.draft.' + j.id;
    let draft = {};
    try { draft = JSON.parse(localStorage.getItem(draftKey) || '{}'); } catch (e) { draft = {}; }
    const emails = knownEmails(c);
    const first = firstName(c);
    const html =
      '<a class="back" href="#/c/' + esc(c.id) + '/j/' + esc(j.id) + '">← ' + esc(c.name) + '</a>' +
      '<h1 style="margin:10px 0 4px">New proposal</h1><p class="muted small" style="margin:0 0 16px">You write the middle. The top and the bottom are added for you, signed <b>' + esc(S.user.display) + '</b>.</p>' +
      '<form id="pform" class="two" style="margin-top:0" novalidate>' +
      '<aside class="side card" style="display:flex;flex-direction:column;gap:12px">' +
        '<div class="f"><span>To</span><div class="tolist">' + (emails.length ? emails.map((e, i) => '<label class="check"><input type="checkbox" name="to" value="' + esc(e.email) + '"' + (i === 0 ? ' checked' : '') + '><span style="min-width:0;overflow-wrap:anywhere">' + esc(e.label) + '<br><span class="muted small">' + esc(e.email) + '</span></span></label>').join('') : '<span class="muted small">No email saved for this customer.</span>') +
          '<input name="extra" type="email" placeholder="Another email address" autocomplete="off" aria-label="Another email address"></div></div>' +
        '<label class="f">Subject<input name="subject" value="' + esc(draft.subject || 'Your Attic Restoration Proposal – Attic Safe') + '" autocomplete="off"></label>' +
        '<div class="grid g2"><label class="f">Price<input name="price" inputmode="decimal" value="' + esc(draft.price != null ? draft.price : (j.price ? money(j.price) : '')) + '" placeholder="$0" autocomplete="off"></label>' +
          '<label class="f">Deposit<input name="deposit" inputmode="decimal" value="' + esc(draft.deposit != null ? draft.deposit : (j.deposit ? money(j.deposit) : '')) + '" placeholder="$0" autocomplete="off"></label></div>' +
        '<label class="f">Scope for the agreement<textarea name="scope" rows="5" placeholder="Short list of the work — goes into the service agreement">' + esc(draft.scope != null ? draft.scope : j.scope) + '</textarea></label>' +
        '<label class="check"><input type="checkbox" name="sign"' + (draft.sign === false ? '' : ' checked') + '><span>Add the <b>Approve &amp; Sign</b> button (makes the service agreement)</span></label>' +
        // "Pay now" for the deposit: card (Square), Zelle or check on the customer's payment page.
        '<label class="check"><input type="checkbox" name="paynow"' + (draft.paynow ? ' checked' : '') + '><span>Add the <b>Pay now</b> button for the deposit (card, Zelle or check)</span></label>' +
        '<label class="check"><input type="checkbox" name="payafter"' + (draft.payafter === false ? '' : ' checked') + '><span>Show <b>Pay Now</b> after they sign the agreement<br><span class="muted small">On the thank-you page right after they submit</span></span></label>' +
        '<label class="check"><input type="checkbox" name="fin"' + (draft.fin === false ? '' : ' checked') + '><span>Include the financing link</span></label>' +
        '<div id="pphotos-row" hidden><label class="check"><input type="checkbox" name="photos"' + (draft.photos === false ? '' : ' checked') + '><span id="pphotos-lbl">Include the inspection photos</span></label>' +
          '<button type="button" class="btn small" id="pphotos-pick" style="margin:4px 0 0 30px">Choose photos</button></div>' +
        '<div class="row"><button type="button" class="btn" id="pagree">Preview agreement</button><span class="spacer"></span><button class="btn primary" id="psend">Send proposal</button></div>' +
        '<p class="err" id="perr"></p><p class="muted small" id="pdraft"></p>' +
      '</aside>' +
      '<section class="main"><div class="card" style="padding:0;overflow:hidden"><div class="pv-bar">PREVIEW — what ' + esc(first) + ' receives</div><div class="pv">' +
        '<div class="pv-auto"><span class="pv-tag">Added automatically</span><img src="brand/logo.png" alt="" width="130">' +
          '<textarea name="title" class="pv-title" rows="1" aria-label="Proposal title">' + esc(draft.title || 'Attic Insulation Removal & Restoration Proposal') + '</textarea>' +
          '<div>Prepared for: <b>' + esc(c.name) + '</b>' + (c.address ? '<br>Project Address: ' + esc(c.address) : '') + '<br>Prepared by: Attic Safe<br>Date: ' + esc(new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })) + '</div></div>' +
        '<div class="row pv-yours" style="margin:14px 0 4px"><b class="small" style="color:var(--green-text)">YOUR PART — write it your way</b><span class="spacer"></span>' +
          '<button type="button" class="btn small" id="pwrite" title="Writes the letter from what you saved at the inspection">✎ Write it for me</button><select id="pstart" aria-label="Start from an earlier proposal"><option value="">Start from an earlier proposal…</option></select></div>' +
        '<textarea name="body" class="pv-body" rows="18" placeholder="Hi ' + esc(first) + ',\n\nThank you for giving us the opportunity to inspect your attic…">' + esc(draft.body || ('Hi ' + first + ',\n\n')) + '</textarea>' +
        '<div class="muted small" style="margin-top:4px">Tip: a short line on its own (like “Inspection Findings”) becomes a heading. Leave an empty line between paragraphs.</div>' +
        '<div class="pv-auto" id="pfoot"></div>' +
      '</div></div></section></form>';
    app.innerHTML = shell('customers', html);
    bindShell();
    const f = $('#pform');
    let allPics = [], inspPics = []; // all of this job's photos / the ones going in this proposal
    const withPhotos = () => f.photos.checked && inspPics.length > 0;
    const photosLabel = () => {
      const l = $('#pphotos-lbl'); if (!l) return;
      l.innerHTML = inspPics.length ? 'Include <b>' + inspPics.length + ' photo' + (inspPics.length === 1 ? '' : 's') + '</b> <span class="muted small">— the customer can see them on their photo link</span>' : 'No photos chosen';
    };
    const foot = () => {
      const pr = Number(String(f.price.value).replace(/[$,\s]/g, '')) || 0, dp = Number(String(f.deposit.value).replace(/[$,\s]/g, '')) || 0;
      $('#pfoot').innerHTML = '<span class="pv-tag">Added automatically</span>' +
        (withPhotos() ? '<div class="pv-photos"><h3 class="pv-h" style="margin-top:0">Photos from your inspection</h3><div class="pv-pgrid">' +
          inspPics.slice(0, 6).map((p) => '<img alt="" data-tid="' + esc(p.id) + '"' + (thumbsCache.get(p.id) ? ' src="' + thumbsCache.get(p.id) + '"' : '') + '>').join('') + '</div>' +
          '<span class="pv-btn navy">See all your photos</span>' +
          '<p class="small muted" style="margin:6px 0 0">This is your personal photo page. We use the same link to add photos during the work and after it is finished, so you can follow every step.' + (inspPics.length > 6 ? ' (The email shows 6 photos; the link has all ' + inspPics.length + '.)' : '') + '</p></div>' : '') +
        (pr > 0 ? (() => { // the job's discounts, taken off the price typed here (like the email does)
          const jj = Object.assign({}, j, { price: pr }), ds = discList(jj).filter((o) => discAmount(jj, o) > 0), tot = agreementTotal(jj);
          return '<div class="pv-price">' + (ds.length ? '<div class="row small muted"><span>Project Price</span><span class="spacer"></span><s>' + esc(money(pr)) + '</s></div>' +
            ds.map((o) => '<div class="row small pv-disc"><b>' + esc(discLabel(o)) + '</b><span class="spacer"></span><b>' + esc(minusMoney(discAmount(jj, o))) + '</b></div>').join('') : '') +
            '<div class="row"><b>' + (ds.length ? 'Your Price' : 'Total Project Price') + '</b><span class="spacer"></span><b class="pv-total">' + esc(money(tot)) + '</b></div>' +
            (dp > 0 ? '<div class="row small muted"><span>Deposit</span><span class="spacer"></span><span>' + esc(money(dp)) + '</span></div><div class="row small muted"><span>Balance due upon completion</span><span class="spacer"></span><span>' + esc(money(rnd2(tot - dp))) + '</span></div>' : '') + '</div>';
        })()
          : '<div class="pv-price muted small">Add the price on the left and it shows here, above the Approve &amp; Sign button.</div>') +
        (f.sign.checked ? '<div class="pv-sign"><b>Ready to move forward?</b><div class="small muted">Tap below to review your service agreement, initial each page and sign on your phone.</div><span class="pv-btn">APPROVE &amp; SIGN</span></div>' : '') +
        (f.paynow.checked ? (dp > 0 ? '<div class="pv-pay"><b>Deposit: ' + esc(money(dp)) + '</b><div class="small muted">Pay by card, or by Zelle or check with no card fee.</div><span class="pv-btn navy">PAY NOW</span></div>'
          : '<div class="pv-price muted small">Add the deposit on the left for the Pay now button.</div>') : '') +
        '<h3 class="pv-h">Why Choose Attic Safe?</h3><p>' + esc(st.whyText) + '</p><p><a href="' + esc(st.reviewsUrl) + '" target="_blank" rel="noopener">Read our customer reviews and see why homeowners trust us</a><br><a href="' + esc(st.processUrl) + '" target="_blank" rel="noopener">See our work process and how we approach attic restoration projects</a></p>' +
        (f.fin.checked ? '<h3 class="pv-h">Financing Available</h3><p>' + esc(st.financingText) + '<br><a href="' + esc(st.financingUrl) + '" target="_blank" rel="noopener">Complete our financing application</a></p>' : '') +
        (st.closingText ? '<p>' + esc(String(st.closingText).replace(/\{first\}/g, first)) + '</p>' : '') +
        '<p>Best regards,<br><b>' + esc(S.user.display) + '</b><br>Attic Safe — Austin’s Trusted Attic &amp; Home Efficiency Experts<br>' + PHONE + ' · atticsafe.com</p>';
    };
    foot();
    // Find the photos taken at the inspection (Before), to put in the proposal.
    (async () => {
      try {
        if (!j.photoJobId) await ensurePhotoLink(j).catch(() => {});
        if (!j.photoJobId || !PHOTO_API) return;
        let ps = S.photos[j.photoJobId];
        if (!ps || Date.now() - ps.at > 60000) {
          const r = await papi('jobPhotos', { jobId: j.photoJobId }, 60000);
          ps = S.photos[j.photoJobId] = { list: r.job.photos || [], token: r.job.shareToken || '', url: r.job.url, at: Date.now(), filter: ps ? ps.filter : 'all' };
        }
        allPics = ps.list.filter((p) => !p.isVideo);
        // Which photos: the ones you chose here before, else the ones attached to findings at the inspection
        // (picked from the photo app, or taken in Inspection mode), else all the Before photos.
        const have = new Set(allPics.map((p) => p.id));
        const insp = j.inspection && typeof j.inspection === 'object' ? j.inspection : {};
        const picked = new Set([].concat.apply([], Object.values(insp.picked || {})).filter((id) => have.has(id)));
        const labels = new Set(inspLists(true).findings.map((x) => x.label).concat(INSP_FINDINGS.map((x) => x.label), INSP_NOTES.map((x) => x.label)));
        const fromInsp = allPics.filter((p) => picked.has(p.id) || (p.stage === 'before' && p.note && labels.has(p.note)));
        if (Array.isArray(draft.photoIds)) { const ids = new Set(draft.photoIds); inspPics = allPics.filter((p) => ids.has(p.id)); }
        else inspPics = fromInsp.length ? fromInsp : allPics.filter((p) => p.stage === 'before');
        if (!allPics.length || !$('#pphotos-row')) return;
        $('#pphotos-row').hidden = false;
        photosLabel();
        foot();
        loadThumbs(inspPics.slice(0, 6).map((p) => p.id).filter((id) => !thumbsCache.has(id)));
      } catch (e) { /* photos are optional — the proposal still works */ }
    })();
    $('#pphotos-pick').onclick = async () => {
      const got = await pickJobPhotos(j, { title: 'Photos for this proposal', pre: inspPics.map((p) => p.id), allowNone: true,
        note: 'Tick the photos that show what you found. They go in the email (the first 6) and the customer can see them on their photo link. Photos you don’t tick stay private.',
        okText: (n) => n ? 'Use these ' + n + ' photo' + (n === 1 ? '' : 's') : 'Send without photos' });
      if (!got) return;
      inspPics = got; f.photos.checked = got.length > 0; photosLabel(); foot(); saveDraft(true);
      loadThumbs(inspPics.slice(0, 6).map((p) => p.id).filter((id) => !thumbsCache.has(id)));
    };
    let picksChanged = false;
    const saveDraft = (picks) => {
      if (f.dataset.sent === '1') return;
      if (picks === true) picksChanged = true;
      const d = { subject: f.subject.value, title: f.title.value, body: f.body.value, price: f.price.value, deposit: f.deposit.value, scope: f.scope.value, sign: f.sign.checked, fin: f.fin.checked, photos: f.photos.checked, paynow: f.paynow.checked, payafter: f.payafter.checked };
      if (picksChanged || Array.isArray(draft.photoIds)) d.photoIds = inspPics.map((p) => p.id);
      try { localStorage.setItem(draftKey, JSON.stringify(d)); $('#pdraft').textContent = 'Draft saved on this device'; } catch (e) { /* full */ }
    };
    // "Write it for me": the letter from the inspection (findings, why it matters, recommendations). You edit it after.
    const insp = j.inspection && typeof j.inspection === 'object' ? j.inspection : null;
    const bare = () => { const t = f.body.value.trim(); return !t || t === ('Hi ' + first + ',').trim(); };
    const putLetter = (ask) => {
      const txt = insp ? inspLetter(c, insp) : '';
      if (!txt) { toast('Nothing to write from yet: tick what you found in Inspection mode first.', { bad: true }); return false; }
      if (ask && !bare() && !confirm('Replace what you wrote with the letter from the inspection?')) return false;
      f.body.value = txt; f.dataset.dirty = '1'; saveDraft();
      return true;
    };
    $('#pwrite').onclick = () => { if (putLetter(true)) toast('Written from the inspection. Read it over and change anything you like.'); };
    if (S.autoLetter === j.id) { S.autoLetter = null; if (bare() && insp && inspLetter(c, insp)) putLetter(false); }
    let dt; f.addEventListener('input', (e) => { f.dataset.dirty = '1'; if (e.target === f.price || e.target === f.deposit) foot(); clearTimeout(dt); dt = setTimeout(saveDraft, 600); });
    f.addEventListener('change', (e) => { if (['sign', 'fin', 'photos', 'paynow'].indexOf(e.target.name) >= 0) { foot(); if (e.target.name === 'photos') loadThumbs(inspPics.slice(0, 6).map((p) => p.id).filter((id) => !thumbsCache.has(id))); } saveDraft(); });
    api('proposals', {}).then((r) => {
      const sel = $('#pstart'); if (!sel) return;
      r.proposals.forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = (custById(p.customerId) || { name: '?' }).name + ' — ' + p.title + ' (' + new Date(p.sentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ')'; sel.appendChild(o); });
      sel.onchange = () => {
        const p = r.proposals[Number(sel.value)]; sel.value = ''; if (!p) return;
        if (f.body.value.trim().length > 20 && !confirm('Replace what you wrote with that proposal’s text?')) return;
        const otherFirst = ((custById(p.customerId) || {}).name || '').split(' ')[0];
        f.body.value = otherFirst ? p.body.split(otherFirst).join(first) : p.body;
        f.title.value = p.title; f.dataset.dirty = '1'; saveDraft();
        toast('Copied — check names, findings and price before sending');
      };
    }).catch(() => {});
    const formJob = () => Object.assign({}, j, { price: String(f.price.value).replace(/[$,\s]/g, ''), deposit: String(f.deposit.value).replace(/[$,\s]/g, ''), scope: f.scope.value });
    $('#pagree').onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Making the PDF…';
      try { const built = await buildAgreement(c, formJob()); openPdf(built.bytes, 'Service Agreement - ' + c.name + '.pdf'); }
      catch (err) { toast(err.message, { bad: true }); }
      finally { b.disabled = false; b.textContent = 'Preview agreement'; }
    };
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#perr'); err.textContent = '';
      const to = $$('input[name=to]:checked', f).map((x) => x.value);
      if (f.extra.value.trim()) to.push(f.extra.value.trim());
      if (!to.length) { err.textContent = 'Pick or type the customer’s email.'; return; }
      if (f.body.value.trim().length < 30) { err.textContent = 'Write the proposal first.'; f.body.focus(); return; }
      if (f.sign.checked && !String(f.price.value).replace(/[$,\s]/g, '')) { err.textContent = 'Add the price — it goes into the agreement.'; f.price.focus(); return; }
      if (f.sign.checked && !f.scope.value.trim()) { err.textContent = 'Add a short scope of work — it goes into the agreement.'; f.scope.focus(); return; }
      const depAmt = Number(String(f.deposit.value).replace(/[$,\s]/g, '')) || 0;
      if (f.paynow.checked && !(depAmt > 0)) { err.textContent = 'Add the deposit — the Pay now button asks for it.'; f.deposit.focus(); return; }
      if (f.sign.checked && !(await ensureMySig())) return;
      if (!confirm('Send this proposal to ' + to.join(', ') + '?')) return;
      const btn = $('#psend'); btn.disabled = true;
      try {
        btn.textContent = 'Saving the job…';
        const js = await api('saveJob', { job: { id: j.id, customerId: c.id, price: f.price.value, deposit: f.deposit.value, scope: f.scope.value }, quiet: true });
        Object.assign(j, js.job);
        // The agreement and the photos are prepared at the same time (each used to wait for the one before it).
        btn.textContent = 'Preparing…';
        const pdl = f.sign.checked ? makeDeadlines(DL_DAYS, DL_HOURS, true) : null; // the attached agreement gets the usual deadlines + reminders
        const agP = f.sign.checked ? buildAgreement(c, j, pdl).then((built) => createSignDoc(c, j, 'agreement', built, { payAfter: f.payafter.checked, dl: pdl })) : Promise.resolve(null);
        const phP = withPhotos() ? (async () => {
          const ps = S.photos[j.photoJobId];
          // The customer's photo page shows only photos marked "Customer sees", so the inspection photos get marked.
          const hidden = inspPics.filter((p) => !p.shown);
          const [, , pics] = await Promise.all([
            ps.token ? null : papi('share', { jobId: j.photoJobId }).then((r) => { ps.token = r.token; }),
            pool(hidden, 6, (p) => papi('setPhoto', { id: p.id, shown: true }).then(() => { p.shown = true; })),
            pool(inspPics.slice(0, 6), 6, async (p) => shrinkJpeg((await papi('image', { id: p.id }, 90000)).image, 640)),
          ]);
          return { link: customerUrl(ps.token), pics };
        })() : Promise.resolve(null);
        // The deposit's payment page (with its own Square card link) is made at the same time.
        const payP = f.paynow.checked ? api('requestPayment', { customerId: c.id, jobId: j.id, kind: 'deposit', amount: depAmt, payBase: payUrlBase(), log: false }) : Promise.resolve(null);
        const [ag, ph, pr] = await Promise.all([agP, phP, payP]);
        const agreementId = ag ? ag.id : undefined, signLink = ag ? signLinkOf(ag.id) : '';
        const photos = ph ? ph.pics : [], photosLink = ph ? ph.link : '';
        const pay = pr && pr.payment ? { payLink: payLinkOf(pr.payment), payAmount: depAmt, payWhat: 'Deposit' } : {};
        if (pr && pr.squareError) toast('The card option isn’t on this one (' + pr.squareError + '). Zelle and check still are.', { bad: true });
        btn.textContent = 'Sending…';
        const out = await api('sendProposal', Object.assign({ customerId: c.id, jobId: j.id, to, subject: f.subject.value, title: f.title.value, body: f.body.value, financing: f.fin.checked, signLink, agreementId, photos, photosLink }, pay));
        if (pr && pr.payment) { const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((x) => x.id === pr.payment.id)) l.push(pr.payment); }
        Object.assign(j, out.job); saveCache();
        (S.proposals[c.id] = S.proposals[c.id] || []).unshift(out.proposal);
        delete S.activity[c.id]; // sending can add more than one timeline line, so the timeline reloads
        clearTimeout(dt); f.dataset.sent = '1'; // a draft save still waiting must not bring the draft back
        localStorage.removeItem(draftKey); f.dataset.dirty = '';
        toast('Proposal sent to ' + to.join(', '));
        location.hash = '#/c/' + c.id + '/j/' + j.id;
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Send proposal'; }
    });
  }

  /* ================= Payments: Square card links, check / Zelle / cash =================
     The customer's payment page is pay.html#<id>: card (Square), Zelle (copy buttons + QR) or check.
     Square's keys stay in the backend (Script Properties); Settings → Payments picks test or real money. */
  S.pays = S.pays || {}; // customerId → that customer's payments
  const PAY_HOW = { square: 'card (Square)', card: 'card', check: 'check', zelle: 'Zelle', cash: 'cash' };
  const KIND_NAME = { deposit: 'Deposit', balance: 'Balance', other: 'Payment' };
  const payUrlBase = () => location.origin + location.pathname.replace(/[^/]*$/, '') + 'pay.html';
  const payLinkOf = (p) => payUrlBase() + '#' + p.id;
  const moneyNum = (v) => Number(String(v == null ? '' : v).replace(/[$,\s]/g, '')) || 0;
  const r2 = (n) => Math.round(n * 100) / 100;
  const jobPays = (c, j) => (S.pays[c.id] || []).filter((p) => p.jobId === j.id && p.status !== 'void');
  const paidSum = (c, j) => r2(jobPays(c, j).filter((p) => p.status === 'paid').reduce((a, p) => a + moneyNum(p.amount), 0));
  // What's still owed: the total minus what's been recorded here (before anything is recorded: total minus the deposit, like the report).
  function balDue(c, j) {
    const paid = jobPays(c, j).some((p) => p.status === 'paid') ? paidSum(c, j) : moneyNum(j.deposit);
    return Math.max(0, r2(totalOf(j) - paid));
  }
  async function squareStatus(force) {
    if (!force && S.sqStatus && Date.now() - S.sqStatus.at < 600000) return S.sqStatus;
    try { const s = await api('squareStatus'); s.at = Date.now(); S.sqStatus = s; } catch (e) { /* shown as unknown */ }
    return S.sqStatus;
  }
  async function loadPays(c, j) {
    drawPays(c, j); drawPlan(c, j);
    try {
      const r = await api('checkPayments', { customerId: c.id }); // asks Square about open card links, then lists this customer's payments
      S.pays[c.id] = r.payments || [];
      if (r.changed && r.changed.length) {
        (r.jobs || []).forEach((n) => { const o = S.jobs.find((x) => x.id === n.id); if (o) Object.assign(o, n); });
        saveCache(); delete S.activity[c.id]; loadTimeline(c.id);
        r.changed.forEach((p) => toast('✓ ' + (KIND_NAME[p.kind] || 'Payment') + ' ' + money(p.amount) + ' paid by card'));
      }
    } catch (e) { if (!S.pays[c.id]) S.pays[c.id] = []; }
    if (location.hash.indexOf('/c/' + c.id) >= 0) { drawPays(c, j); drawPlan(c, j); }
    squareStatus().then(() => { if (location.hash.indexOf('/c/' + c.id) >= 0) drawPays(c, j); });
  }
  function drawPays(c, j) {
    const box = $('#pay-body'); if (!box) return;
    const sq = S.sqStatus;
    const mode = $('#pay-mode');
    if (mode) mode.innerHTML = !sq ? '' : sq.connected ? (sq.live ? '<span class="paychip live">Square: real payments</span>' : '<span class="paychip test">Square: TEST mode</span>') : '<span class="paychip off">Square not connected</span>';
    if (!S.pays[c.id]) { box.innerHTML = '<div class="muted small">Loading…</div>'; return; }
    const list = jobPays(c, j).sort((a, b) => ((a.paidAt || a.createdAt) < (b.paidAt || b.createdAt) ? 1 : -1));
    const total = totalOf(j), paid = paidSum(c, j), left = r2(total - paid);
    const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const hasMail = knownEmails(c).length > 0;
    const rows = list.map((p) => {
      const name = (KIND_NAME[p.kind] || 'Payment') + ' · ' + money(p.amount);
      const a = ' data-id="' + esc(p.id) + '"';
      if (p.status === 'paid') {
        return '<div class="docrow"><div style="min-width:0;flex:1 1 220px"><div class="doc-t">' + esc(name) + '</div><div class="doc-s ok">✓ Paid by ' + esc(p.method === 'check' ? 'check #' + p.ref : PAY_HOW[p.method] || p.method) + ' · ' + day(p.paidAt) + (p.receiptSentAt ? ' · receipt emailed' : '') + '</div>' +
          (p.forText && p.forText !== KIND_NAME[p.kind] ? '<div class="doc-s">For: ' + esc(p.forText) + '</div>' : '') + '</div><div class="doc-b">' +
          (p.receiptUrl ? '<a class="btn" href="' + esc(p.receiptUrl) + '" target="_blank" rel="noopener">Square receipt</a>' : '') +
          (hasMail && p.method !== 'square' ? '<button type="button" class="btn" data-pay="receipt"' + a + '>' + (p.receiptSentAt ? 'Email receipt again' : 'Email receipt') + '</button>' : '') +
          '<button type="button" class="btn link danger-link" data-pay="void"' + a + '>Undo</button></div></div>';
      }
      return '<div class="docrow"><div style="min-width:0;flex:1 1 220px"><div class="doc-t">' + esc(name) + '</div><div class="doc-s">Payment link sent ' + day(p.createdAt) + ' · not paid yet' + (p.squareUrl ? '' : ' · Zelle / check only') + '</div></div><div class="doc-b">' +
        (crOn() && smsNumber(c) ? '<button type="button" class="btn" data-pay="text"' + a + '>Text link</button>' : '') +
        '<button type="button" class="btn" data-pay="copy"' + a + '>Copy link</button>' +
        '<button type="button" class="btn primary" data-pay="record"' + a + '>Mark paid</button>' +
        '<button type="button" class="btn link danger-link" data-pay="cancel"' + a + '>Cancel</button></div></div>';
    }).join('');
    box.innerHTML = (total ? '<div class="paysum"><span>Total <b>' + money(total) + '</b></span><span>Paid <b>' + money(paid) + '</b></span>' +
        (left > 0.004 ? '<span>Balance <b>' + money(left) + '</b></span>' : '<span class="ok">✓ Paid in full</span>') + '</div>' : '<div class="muted small">Add the price on the job to see what’s paid and what’s left.</div>') +
      (rows || '<div class="muted small" style="margin-top:8px">No payments yet.</div>') +
      '<div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="pay-rec">Record payment</button><span class="muted small">Check, Zelle or cash — marks it paid and emails the receipt.</span></div>';
    $('#pay-rec').onclick = () => openRecordPay(c, j, null);
    $$('[data-pay]', box).forEach((b) => {
      const p = list.find((x) => x.id === b.dataset.id);
      b.onclick = async () => {
        const what = b.dataset.pay;
        if (what === 'copy') { const l = payLinkOf(p); try { await navigator.clipboard.writeText(l); toast('Payment link copied'); } catch (e) { prompt('Copy this link:', l); } return; }
        if (what === 'text') {
          const kind = String(KIND_NAME[p.kind] || 'payment').toLowerCase();
          return openTexter(c, j, '', { label: 'Payment link', text: 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Here is the link to pay the ' + kind + ' (' + money(p.amount) + ') online: ' + payLinkOf(p) });
        }
        if (what === 'record') return openRecordPay(c, j, p);
        if (what === 'receipt') return openSendReceipt(c, j, p);
        if (what === 'cancel' || what === 'void') {
          if (!confirm(what === 'cancel' ? 'Cancel this payment link? The customer won’t be able to pay with it anymore.' : 'Take back this payment (entered by mistake)?' + (p.squarePaymentId ? '\n\nIt stays in Square — remove it there too if needed.' : ''))) return;
          try { const r = await api('voidPayment', { id: p.id }); Object.assign(p, r.payment); toast(what === 'cancel' ? 'Payment link cancelled' : 'Payment taken back'); delete S.activity[c.id]; loadTimeline(c.id); drawPays(c, j); } catch (e) { toast(e.message, { bad: true }); }
        }
      };
    });
  }
  /* ---------------- Payment plan: 0% in-house, down payment + post-dated checks, backup card on file in Square ----------------
     job.plan (saved with saveJob): down, coOwner, idChecked, checks [{ no, date, amount, status, at, returnedAt, payId, note }],
     signId / sentAt / signedAt / signedName (the agreement in the signing app), card (set by the server when the customer saves it). */
  function planOf(j) { return j && j.plan && !Array.isArray(j.plan) && Array.isArray(j.plan.checks) ? j.plan : null; }
  function planOpen(j) { const p = planOf(j); return !!p && p.checks.some((x) => x.status !== 'cleared' && x.status !== 'charged'); }
  const planDay = (s) => { const d = parseLocal(String(s || '').slice(0, 10)); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
  const isoDay = (iso) => (iso ? ymd(new Date(iso)) : '');
  // A returned check must be replaced within 5 calendar days of the notice (marked returned = notice day).
  function cureBy(x) { if (!x.returnedAt) return ''; const d = new Date(x.returnedAt); d.setDate(d.getDate() + 5); return ymd(d); }
  function planSplit(total, down, n) {
    const rest = r2(total - down), each = Math.floor((rest / n) * 100) / 100;
    const out = Array(n).fill(each); out[n - 1] = r2(rest - each * (n - 1));
    return out;
  }
  const planCopy = async (t, what) => { try { await navigator.clipboard.writeText(t); toast(what + ' copied'); } catch (e) { prompt('Copy this:', t); } };
  function planTodosFor(j, today) {
    const p = planOf(j); if (!p) return [];
    const out = [];
    p.checks.forEach((x, i) => {
      const lab = 'check ' + (x.no ? '#' + x.no : (i + 1) + ' of ' + p.checks.length) + ' (' + money(x.amount) + ')';
      if (x.status === 'waiting' && x.date && x.date <= today) out.push({ kind: 'plan', text: 'Payment plan: deposit ' + lab + (x.date < today ? ' — it was due ' + planDay(x.date) : ' today') });
      if (x.status === 'deposited' && x.at && daysSince(x.at) >= 7) out.push({ kind: 'plan', text: 'Payment plan: did ' + lab + ' clear? Mark it cleared or returned' });
      if (x.status === 'returned') {
        const by = cureBy(x);
        out.push({ kind: 'plan', text: by && by < today ? 'Payment plan: returned ' + lab + ' not replaced' + (p.card ? ' — charge the backup card' : '') : 'Payment plan: ' + lab + ' was returned — new check due by ' + planDay(by) });
      }
    });
    return out;
  }

  // Set up / change the plan: down payment, how many checks, and each check's number, date and amount (dates picked by hand).
  function openPlan(c, j) {
    const old = planOf(j);
    const total = r2(totalOf(j));
    if (!(total > 0)) { toast('Add the price on the job first.', { bad: true }); return; }
    const down0 = old ? moneyNum(old.down) : (moneyNum(j.deposit) || r2(total / 2));
    let checks = old ? old.checks.map((x) => Object.assign({}, x)) : planSplit(total, down0, 3).map((a) => ({ no: '', date: '', amount: String(a), status: 'waiting' }));
    const html = '<form id="plform" novalidate>' +
      (old && old.signedAt ? '<div class="warn-box">This plan is already signed. Changes here don’t change the signed agreement — send a new one if the terms change.</div>'
        : old && old.signId ? '<div class="warn-box">The agreement was already sent. If you change the plan, tap “Send a new version” so the customer signs the new terms.</div>' : '') +
      '<div class="grid g3"><div class="f"><span>Total contract price</span><div class="balance">' + esc(money(total)) + '</div></div>' +
        '<label class="f">Down payment <span class="hint">any amount</span><input name="down" inputmode="decimal" value="' + esc(money(down0)) + '" autocomplete="off"></label>' +
        '<label class="f">Number of checks<select name="n">' + [1, 2, 3, 4, 5, 6].map((n) => '<option' + (n === checks.length ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label></div>' +
      '<p class="muted small" id="plrest" style="margin:8px 0 10px"></p>' +
      '<div id="plrows"></div>' +
      '<p class="muted small" style="margin:6px 0 0">Pick each check’s deposit date. The check numbers can be added later, when you get the checks.</p>' +
      '<div class="grid g2" style="margin-top:12px"><label class="f">Co-owner <span class="hint">optional</span><input name="coOwner" value="' + esc(old ? old.coOwner : '') + '" autocomplete="off"></label>' +
        '<label class="check" style="align-self:end"><input type="checkbox" name="idChecked"' + (old && old.idChecked ? ' checked' : '') + '><span>Photo ID checked in person</span></label></div>' +
      '<p class="err" id="plerr"></p><div class="row" style="margin-top:8px"><button class="btn primary" id="plsave">Save plan</button><button type="button" class="btn" data-close>Cancel</button>' +
        (old ? '<span class="spacer"></span><button type="button" class="btn link danger-link" id="pldel">Remove plan</button>' : '') + '</div></form>';
    const m = openModal((old ? 'Payment plan · ' : 'New payment plan · ') + c.name, html, { sticky: true });
    m.querySelector('.modal').classList.add('wide');
    const f = $('#plform', m);
    const rest = () => r2(total - moneyNum(f.down.value));
    const sum = () => {
      const s = r2(checks.reduce((a, x) => a + moneyNum(x.amount), 0)), r = rest();
      $('#plrest', m).innerHTML = 'Down payment = <b>' + Math.round((moneyNum(f.down.value) / total) * 1000) / 10 + '%</b> of the total · remaining: <b>' + esc(money(r)) + '</b> · the checks add up to <b' + (Math.abs(s - r) > 0.004 ? ' class="bad"' : '') + '>' + esc(money(s)) + '</b>';
    };
    const drawRows = () => {
      const dis = (x) => (x.status !== 'waiting' ? ' disabled' : '');
      $('#plrows', m).innerHTML = '<div class="plan-rows"><div class="plan-rh"><span>#</span><span>Check number</span><span>Deposit date</span><span>Amount</span></div>' + checks.map((x, i) =>
        '<div class="plan-r"><span class="muted">' + (i + 1) + '</span>' +
        '<input data-k="no" data-i="' + i + '" value="' + esc(x.no) + '" placeholder="later is fine" autocomplete="off" aria-label="Check ' + (i + 1) + ' number"' + dis(x) + '>' +
        '<input type="date" data-k="date" data-i="' + i + '" value="' + esc(x.date) + '" aria-label="Check ' + (i + 1) + ' deposit date"' + dis(x) + '>' +
        '<input inputmode="decimal" data-k="amount" data-i="' + i + '" value="' + esc(x.amount ? money(x.amount) : '') + '" autocomplete="off" aria-label="Check ' + (i + 1) + ' amount"' + dis(x) + '></div>').join('') + '</div>';
      $$('[data-k]', m).forEach((inp) => { inp.oninput = () => { const x = checks[Number(inp.dataset.i)]; x[inp.dataset.k] = inp.dataset.k === 'amount' ? String(moneyNum(inp.value)) : inp.value.trim(); sum(); }; });
      sum();
    };
    // A new down payment or number of checks splits the rest evenly again (checks already deposited keep their amount).
    const resplit = () => {
      const n = Number(f.n.value), amts = planSplit(total, moneyNum(f.down.value), n);
      const keep = checks.slice(0, n);
      while (keep.length < n) keep.push({ no: '', date: '', amount: '', status: 'waiting' });
      checks = keep.map((x, i) => (x.status === 'waiting' ? Object.assign(x, { amount: String(amts[i]) }) : x));
      drawRows();
    };
    f.down.addEventListener('change', resplit);
    f.down.addEventListener('input', sum);
    f.n.addEventListener('change', resplit);
    drawRows();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#plerr', m); err.textContent = '';
      const down = moneyNum(f.down.value);
      if (down < 0 || down >= total) { err.textContent = 'The down payment must be less than the total.'; return; }
      if (checks.some((x) => !(moneyNum(x.amount) > 0))) { err.textContent = 'Every check needs an amount.'; return; }
      const s = r2(checks.reduce((a, x) => a + moneyNum(x.amount), 0));
      if (Math.abs(s - rest()) > 0.004) { err.textContent = 'The checks add up to ' + money(s) + ', but the remaining balance is ' + money(rest()) + '.'; return; }
      const ds = checks.map((x) => x.date).filter(Boolean);
      if (ds.some((d, i) => i && d < ds[i - 1])) { err.textContent = 'The deposit dates should go in order.'; return; }
      const plan = Object.assign({}, old || {}, { down: String(down), coOwner: f.coOwner.value.trim(), idChecked: f.idChecked.checked, checks, by: (old && old.by) || S.user.id });
      const btn = $('#plsave', m); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const out = await api('saveJob', { job: { id: j.id, customerId: c.id, plan }, quiet: true });
        Object.assign(j, out.job); saveCache();
        closeModal(); toast('Payment plan saved');
        noteLater(c.id, j.id, 'note', (old ? 'Payment plan changed: ' : 'Payment plan set up: ') + money(down) + ' down + ' + checks.length + ' check' + (checks.length > 1 ? 's' : '') + ' (' + checks.map((x) => money(x.amount) + (x.date ? ' on ' + planDay(x.date) : '')).join(', ') + ')');
        drawPlan(c, j);
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Save plan'; }
    };
    const del = $('#pldel', m);
    if (del) del.onclick = async () => {
      if (!confirm('Remove the payment plan from this job?' + (old.signedAt ? '\n\nThe signed agreement stays in Google Drive.' : ''))) return;
      try {
        if (old.signId && !old.signedAt) { try { await sapi('turnOff', { id: old.signId }); } catch (e3) { /* already off */ } }
        const out = await api('saveJob', { job: { id: j.id, customerId: c.id, plan: { off: true } }, quiet: true });
        Object.assign(j, out.job); saveCache(); closeModal(); toast('Payment plan removed');
        noteLater(c.id, j.id, 'note', 'Payment plan removed');
        drawPlan(c, j);
      } catch (e2) { toast(e2.message, { bad: true }); }
    };
  }

  function drawPlan(c, j) {
    const box = $('#plan-body'); if (!box) return;
    let p = planOf(j);
    if (!p) {
      box.innerHTML = '<div class="row"><span class="muted small" style="flex:1 1 260px">No payment plan. Use it when the customer pays part now and the rest with post-dated checks (0% interest).</span><button type="button" class="btn" id="plnew">Set up payment plan</button></div>';
      $('#plnew').onclick = () => openPlan(c, j);
      return;
    }
    const total = r2(totalOf(j)), down = moneyNum(p.down), rest = r2(total - down), today = todayStr();
    const rec = p.signId && S.signRecs[p.signId];
    // Signed = saved on the plan, or already signed in the signing app (the plan catches up on the next check).
    const recSigned = rec && rec.status === 'signed';
    const ag = p.signedAt || recSigned ? 'signed' : p.signId ? 'sent' : 'none';
    if (!p.signedAt && recSigned) p = Object.assign({}, p, { signedAt: new Date(rec.signedAt || Date.now()).toISOString(), signedName: rec.signedName || '' });
    const noDates = p.checks.some((x) => !x.date);
    const canText = crOn() && !!smsNumber(c);
    const row = (title, sub, btns, ok) => '<div class="docrow"><div style="min-width:0;flex:1 1 220px"><div class="doc-t">' + title + '</div><div class="doc-s' + (ok ? ' ok' : '') + '">' + sub + '</div></div><div class="doc-b">' + (btns || '') + '</div></div>';
    const agRow = row('Installment payment agreement',
      ag === 'signed' ? '✓ Signed' + (p.signedName ? ' by ' + esc(p.signedName) : '') + ' · ' + esc(planDay(isoDay(p.signedAt)))
        : ag === 'sent' ? 'Sent ' + esc(planDay(isoDay(p.sentAt))) + ' · waiting for the signature' + (rec && rec.opens ? ' · opened ' + rec.opens + '×' : '')
        : noDates ? 'Pick the deposit date of every check first (Edit plan)' : 'Not sent yet',
      ag === 'signed' ? (rec && rec.signedUrl ? '<a class="btn" href="' + esc(rec.signedUrl) + '" target="_blank" rel="noopener">Signed PDF</a>' : '')
        : ag === 'sent' ? '<button type="button" class="btn" data-pl="open">Sign on this phone</button>' + (canText ? '<button type="button" class="btn" data-pl="text">Text link</button>' : '') +
          '<button type="button" class="btn" data-pl="copy">Copy link</button>' + (c.email ? '<button type="button" class="btn" data-pl="email">Email link</button>' : '') + '<button type="button" class="btn link" data-pl="send">Send a new version</button>'
        : '<button type="button" class="btn" data-pl="preview">Preview PDF</button><button type="button" class="btn primary" data-pl="send"' + (noDates ? ' disabled' : '') + '>Make it ready to sign</button>',
      ag === 'signed');
    const cardRow = row('Backup card (Square)',
      p.card ? '✓ ' + esc(p.card.brand + ' ending ' + p.card.last4) + (p.card.exp ? ' · exp ' + esc(p.card.exp) : '') + ' · saved ' + esc(planDay(isoDay(p.card.savedAt))) + (p.card.env && p.card.env !== 'production' ? ' · TEST' : '')
        : 'Not saved yet — the customer enters it on Square’s secure page',
      p.card ? '' : '<button type="button" class="btn" data-pl="cardopen">Open on this phone</button>' + (canText ? '<button type="button" class="btn" data-pl="cardtext">Text link</button>' : '') + '<button type="button" class="btn" data-pl="cardcopy">Copy link</button>',
      !!p.card);
    const checkRows = p.checks.map((x, i) => {
      const a = ' data-i="' + i + '"';
      let s = '', b = '';
      if (x.status === 'waiting') {
        s = x.date ? (x.date <= today ? '<b>Deposit ' + (x.date < today ? 'now — it was due ' + esc(planDay(x.date)) : 'today') + '</b>' : 'Deposit on ' + esc(planDay(x.date))) : 'No deposit date yet';
        b = '<button type="button" class="btn" data-plc="deposited"' + a + '>Deposited</button><button type="button" class="btn" data-plc="cleared"' + a + '>Cleared</button><button type="button" class="btn link danger-link" data-plc="returned"' + a + '>Returned</button>';
      } else if (x.status === 'deposited') {
        s = 'Deposited ' + esc(planDay(isoDay(x.at))) + ' · waiting to clear';
        b = '<button type="button" class="btn primary" data-plc="cleared"' + a + '>Cleared</button><button type="button" class="btn link danger-link" data-plc="returned"' + a + '>Returned</button>';
      } else if (x.status === 'returned') {
        const by = cureBy(x);
        s = '<span class="bad">Returned ' + esc(planDay(isoDay(x.returnedAt))) + '</span> · new check due by ' + esc(planDay(by)) + (by < today ? ' (passed)' : '');
        b = (smsNumber(c) ? '<button type="button" class="btn" data-plc="notice"' + a + '>Text notice</button>' : '') + '<button type="button" class="btn" data-plc="replaced"' + a + '>Got a new check</button>' +
          (p.card ? '<button type="button" class="btn primary" data-plc="charge"' + a + '>Charge backup card</button>' : '');
      } else if (x.status === 'cleared') s = '<span class="ok">✓ Cleared ' + esc(planDay(isoDay(x.at))) + ' · payment recorded</span>';
      else if (x.status === 'charged') s = '<span class="ok">✓ Charged to the backup card ' + esc(planDay(isoDay(x.at))) + '</span>';
      return '<div class="docrow"><div style="min-width:0;flex:1 1 220px"><div class="doc-t">Check ' + (i + 1) + (x.no ? ' · #' + esc(x.no) : '') + ' · ' + esc(money(x.amount)) + '</div><div class="doc-s">' + s + '</div>' +
        (x.note ? '<div class="doc-s">' + esc(x.note) + '</div>' : '') + '</div><div class="doc-b">' + b + '</div></div>';
    }).join('');
    const got = r2(p.checks.filter((x) => x.status === 'cleared' || x.status === 'charged').reduce((t, x) => t + moneyNum(x.amount), 0));
    box.innerHTML = '<div class="paysum"><span>Total <b>' + esc(money(total)) + '</b></span><span>Down <b>' + esc(money(down)) + '</b></span><span>' + p.checks.length + ' check' + (p.checks.length > 1 ? 's' : '') + ' <b>' + esc(money(rest)) + '</b></span>' +
        (got >= rest - 0.004 ? '<span class="ok">✓ All checks collected</span>' : '<span>Collected <b>' + esc(money(got)) + '</b></span>') + '</div>' +
      agRow + cardRow + checkRows +
      '<div class="row" style="margin-top:10px"><button type="button" class="btn" id="pledit">Edit plan</button><span class="muted small">' + [p.coOwner ? 'Co-owner: ' + esc(p.coOwner) : '', p.idChecked ? 'Photo ID checked' : ''].filter(Boolean).join(' · ') + '</span></div>';
    $('#pledit').onclick = () => openPlan(c, j);
    $$('[data-pl]', box).forEach((b) => { b.onclick = () => planAction(c, j, b.dataset.pl, b); });
    $$('[data-plc]', box).forEach((b) => { b.onclick = () => planCheckAction(c, j, Number(b.dataset.i), b.dataset.plc, b); });
  }

  async function planAction(c, j, what, b) {
    const p = planOf(j); if (!p) return;
    if (what === 'preview' || what === 'send') {
      if (what === 'send' && !(await ensureMySig())) return;
      const label = b.textContent; b.disabled = true; b.textContent = 'Making the PDF…';
      try {
        const built = await buildPlanAgreement(c, j, p);
        if (what === 'preview') { openPdf(built.bytes, 'Installment Agreement - ' + c.name + '.pdf'); return; }
        b.textContent = 'Sending…';
        if (p.signId && !p.signedAt) { try { await sapi('turnOff', { id: p.signId }); } catch (e) { /* already off */ } }
        const r = await sapi('create', { customer: c.name, email: c.email || '', phone: firstPhone(c.phone) || c.phone || '', address: c.address || '', title: 'Installment Payment Agreement', scheduled: '', pdf: bytesToB64(built.bytes), pages: built.pages, fields: built.fields }, 90000);
        const ag = r.agreement; S.signRecs[ag.id] = ag;
        const out = await api('saveJob', { job: { id: j.id, customerId: c.id, plan: Object.assign({}, p, { signId: ag.id, sentAt: new Date().toISOString(), signedAt: '', signedName: '' }) }, quiet: true });
        Object.assign(j, out.job); saveCache();
        noteLater(c.id, j.id, 'doc', 'Installment payment agreement ready to sign (' + money(p.down) + ' down + ' + p.checks.length + ' checks)');
        toast('Ready to sign — sign on this phone, or text or email the link');
        drawPlan(c, j);
      } catch (e) { toast(e.message, { bad: true }); }
      finally { if (document.body.contains(b)) { b.disabled = false; b.textContent = label; } }
      return;
    }
    if (what === 'open') { window.open(signLinkOf(p.signId), '_blank', 'noopener'); return; }
    if (what === 'copy') return planCopy(signLinkOf(p.signId), 'Signing link');
    if (what === 'text') return openTexter(c, j, '', { label: 'Payment plan agreement', text: 'Hi ' + firstName(c) + ', here is your Attic Safe payment plan agreement to review and sign: ' + signLinkOf(p.signId) });
    if (what === 'email') {
      b.disabled = true;
      try { await sapi('emailLink', { id: p.signId }); toast('Emailed to ' + c.email); noteLater(c.id, j.id, 'doc', 'Installment payment agreement emailed to ' + c.email); }
      catch (e) { toast(e.message, { bad: true }); }
      b.disabled = false; return;
    }
    if (what.indexOf('card') === 0) {
      b.disabled = true;
      try {
        const r = await api('planCardLink', { jobId: j.id });
        if (r.job) { Object.assign(j, r.job); saveCache(); }
        if (what === 'cardopen') window.open(r.url, '_blank', 'noopener');
        if (what === 'cardcopy') planCopy(r.url, 'Card link');
        if (what === 'cardtext') openTexter(c, j, '', { label: 'Backup card link', text: 'Hi ' + firstName(c) + ', add the backup card for your Attic Safe payment plan here: ' + r.url });
      } catch (e) { toast(e.message, { bad: true }); }
      if (document.body.contains(b)) b.disabled = false;
    }
  }

  async function planCheckAction(c, j, i, what, b) {
    const p = planOf(j), x = p && p.checks[i]; if (!x) return;
    const lab = 'check ' + (i + 1) + ' of ' + p.checks.length + (x.no ? ' (#' + x.no + ')' : '');
    if (what === 'notice') return openTexter(c, j, '', { label: 'Returned check notice', text: 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Your check' + (x.no ? ' #' + x.no : '') + ' for ' + money(x.amount) + ' was returned. Please replace it by ' + planDay(cureBy(x)) + '. Thank you!' });
    if (what === 'charge') return openPlanCharge(c, j, i);
    const save = async (nx, note) => {
      const checks = p.checks.map((y, k) => (k === i ? Object.assign({}, y, nx) : y));
      const out = await api('saveJob', { job: { id: j.id, customerId: c.id, plan: Object.assign({}, planOf(j) || p, { checks }) }, quiet: true });
      Object.assign(j, out.job); saveCache();
      if (note) noteLater(c.id, j.id, 'note', note);
      drawPlan(c, j);
    };
    b.disabled = true;
    try {
      if (what === 'deposited') await save({ status: 'deposited', at: new Date().toISOString() }, 'Payment plan: deposited ' + lab + ' ' + money(x.amount));
      if (what === 'returned') {
        if (!confirm('Mark ' + lab + ' as returned (bounced)?\n\nThe customer has 5 days from your notice to replace it.')) { b.disabled = false; return; }
        await save({ status: 'returned', returnedAt: new Date().toISOString() }, 'Payment plan: ' + lab + ' ' + money(x.amount) + ' was returned');
      }
      if (what === 'replaced') {
        const no = prompt('Number of the new check? (you can leave it empty)', '');
        if (no === null) { b.disabled = false; return; }
        await save({ status: 'waiting', no: no.trim(), date: todayStr(), returnedAt: '', note: 'Replaces returned check' + (x.no ? ' #' + x.no : '') },
          'Payment plan: got a new check' + (no.trim() ? ' #' + no.trim() : '') + ' for ' + lab);
      }
      if (what === 'cleared') {
        const ref = String(x.no || prompt('Check number? (for the payment record)', '') || '').trim();
        if (!ref) { toast('The check number is needed to record the payment.', { bad: true }); b.disabled = false; return; }
        const pr = await api('recordPayment', { customerId: c.id, jobId: j.id, kind: 'balance', method: 'check', ref, amount: String(x.amount),
          forText: 'Installment ' + (i + 1) + ' of ' + p.checks.length + ' (payment plan)', clientId: 'pl' + p.id + 'c' + i + (x.note ? 'r' : ''), sendReceipt: false });
        if (pr.payment) { const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((y) => y.id === pr.payment.id)) l.push(pr.payment); }
        if (pr.job) Object.assign(j, pr.job);
        await save({ status: 'cleared', no: ref, at: new Date().toISOString(), payId: pr.payment ? pr.payment.id : '' });
        delete S.activity[c.id]; loadTimeline(c.id); drawPays(c, j);
        toast('✓ Check cleared — payment recorded');
      }
    } catch (e) { toast(e.message, { bad: true }); }
    if (document.body.contains(b)) b.disabled = false;
  }

  function openPlanCharge(c, j, i) {
    const p = planOf(j), x = p.checks[i], by = cureBy(x), early = !!by && by >= todayStr();
    const m = openModal('Charge the backup card · ' + c.name, '<form id="pcform">' +
      '<p style="margin:0 0 10px">' + esc(p.card.brand + ' ending ' + p.card.last4) + ' · check ' + (i + 1) + ' of ' + p.checks.length + ': <b>' + esc(money(x.amount)) + '</b></p>' +
      (early ? '<div class="warn-box">The 5 days to replace the check end ' + esc(planDay(by)) + '. The agreement allows charging the card only after that.</div>' : '') +
      '<label class="f">Returned-check fee <span class="hint">optional · Texas allows up to $30</span><input name="fee" inputmode="decimal" placeholder="$0" autocomplete="off"></label>' +
      '<p class="muted small" id="pctot" style="margin:8px 0 0">Total charge: <b>' + esc(money(x.amount)) + '</b></p>' +
      '<p class="err" id="pcerr"></p><div class="row" style="margin-top:8px"><button class="btn primary" id="pcgo"' + (early ? ' disabled' : '') + '>Charge ' + esc(money(x.amount)) + '</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#pcform', m);
    const tot = () => r2(moneyNum(x.amount) + moneyNum(f.fee.value));
    f.fee.oninput = () => { $('#pctot', m).innerHTML = 'Total charge: <b>' + esc(money(tot())) + '</b>'; $('#pcgo', m).textContent = 'Charge ' + money(tot()); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#pcerr', m); err.textContent = '';
      if (moneyNum(f.fee.value) > 30) { err.textContent = 'The returned-check fee can be at most $30.'; return; }
      if (!confirm('Charge ' + money(tot()) + ' to ' + p.card.brand + ' ending ' + p.card.last4 + ' now?')) return;
      const btn = $('#pcgo', m); btn.disabled = true; btn.textContent = 'Charging…';
      try {
        const r = await api('planCharge', { jobId: j.id, idx: i, fee: String(moneyNum(f.fee.value)) });
        Object.assign(j, r.job); saveCache();
        const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((y) => y.id === r.payment.id)) l.push(r.payment);
        closeModal(); toast('✓ Charged ' + money(r.payment.amount) + ' to the backup card');
        delete S.activity[c.id]; loadTimeline(c.id); drawPays(c, j); drawPlan(c, j);
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Charge ' + money(tot()); }
    };
  }

  // The agreement PDF (from the owner's paper form AS-IPA-001), signed in the signing app like the service agreement.
  const PLAN_TERMS = [
    'The remaining balance shall be paid according to the payment schedule above.',
    'This is a 0% interest courtesy payment plan offered directly by Attic Safe.',
    'Each post-dated check may be deposited on or after its scheduled date.',
    'Returned payments must be replaced within five (5) calendar days after notice.',
    'Returned checks may incur the maximum fee permitted by law.',
    'Failure to cure a missed payment constitutes default.',
    'Upon default, the entire unpaid balance may become immediately due.',
    'Customer agrees to reasonable collection costs and attorneys\' fees where permitted by law.',
    'Completion of contracted work does not waive payment obligations.',
    'This Agreement is governed by Texas law.',
    'If any provision is unenforceable, the remainder shall remain in effect.',
    'This Agreement and the signed Service Agreement constitute the complete agreement.',
  ];
  const PLAN_ACK = ['I voluntarily requested this installment payment plan.', 'I understand my payment obligations.', 'I have provided the listed post-dated checks.',
    'I authorize Attic Safe to deposit each check on or after its scheduled date.', 'I received a copy of this Agreement.'];
  async function buildPlanAgreement(c, j, p) {
    const st = S.settings || {};
    const w = await pdfWriter(st.footerLine);
    w.header('INSTALLMENT PAYMENT AGREEMENT');
    w.text('0% Courtesy Financing Program', { font: w.F.bold, size: 12, color: w.navy, after: 4 });
    const total = r2(totalOf(j)), down = moneyNum(p.down), rest = r2(total - down), n = p.checks.length;
    const amts = p.checks.map((x) => moneyNum(x.amount)), same = amts.every((a) => Math.abs(a - amts[0]) < 0.005);
    const colW = (w.W - 2 * w.M - 20) / 2, y0 = w.y;
    w.rows([['Contractor', 'Attic Safe'], ['Address', '2511 Stenson Drive, Cedar Park, TX 78613'], ['Phone', PHONE], ['Email', 'atticsafe@gmail.com']], w.M, colW);
    const yl = w.y; w.y = y0;
    w.rows([['Agreement No.', (j.jobNo ? j.jobNo + '-' : '') + 'P'], ['Job No.', j.jobNo || '-'], ['Date', new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })]], w.M + colW + 20, colW);
    w.y = Math.min(yl, w.y) - 4;
    w.heading('CUSTOMER INFORMATION');
    w.rows([['Customer Name', c.name], ['Co-Owner', p.coOwner || '-'], ['Service Address', c.address || '-'], ['Phone', firstPhone(c.phone) ? prettyPhone(firstPhone(c.phone)) : (c.phone || '-')],
      ['Email', c.email || '-'], ['Photo ID', p.idChecked ? 'Checked in person by Attic Safe' : '-']], w.M, w.W - 2 * w.M);
    w.heading('PAYMENT PLAN SUMMARY');
    w.rows([['Total Contract Price', money(total)], ['Down Payment', money(down)], ['Remaining Balance', money(rest)], ['Interest', '0.00%'], ['Installments', String(n)],
      ['Amount per Installment', same ? money(amts[0]) : 'See the check schedule below'], ['First Payment Due', p.checks[0] && p.checks[0].date ? fmtD(p.checks[0].date) : '-']], w.M, w.W - 2 * w.M);
    w.heading('POST-DATED CHECK SCHEDULE');
    const cx = [w.M, w.M + 50, w.M + 190, w.M + 350];
    const line = w.L.rgb(0.85, 0.88, 0.9);
    const trow = (cells, bold) => {
      w.ensure(18); w.y -= 16;
      cells.forEach((t, k) => w.page.drawText(pdfText(t), { x: cx[k], y: w.y + 3, size: 10, font: bold ? w.F.bold : w.F.reg, color: bold ? w.navy : w.ink }));
      w.page.drawLine({ start: { x: w.M, y: w.y - 2 }, end: { x: w.W - w.M, y: w.y - 2 }, thickness: 0.5, color: line });
    };
    trow(['#', 'Check #', 'Deposit Date', 'Amount'], true);
    p.checks.forEach((x, i) => trow([String(i + 1), x.no || '______________', x.date ? fmtD(x.date) : '-', money(x.amount)]));
    w.y -= 8;
    w.heading('BACKUP PAYMENT METHOD');
    w.text('Backup card on file with Square: ' + (p.card ? p.card.brand + ' ending in ' + p.card.last4 : 'card ending in ________') + '. The Customer enters the card on Square\'s secure page; Attic Safe does not keep the full card number.', { size: 10, lh: 13.5, after: 4 });
    w.text('AUTHORIZATION: The above payment method will only be used if a scheduled post-dated check is returned unpaid and is not replaced within five (5) calendar days after written or verbal notice from Attic Safe. By signing below, the Customer authorizes Attic Safe to charge only the unpaid installment together with any returned-check fee permitted by applicable Texas law.', { size: 9.5, lh: 12.5, after: 4 });
    w.heading('TERMS & CONDITIONS');
    PLAN_TERMS.forEach((t, k) => w.text((k + 1) + '. ' + t, { size: 9.5, lh: 12.5, after: 1 }));
    w.heading('CUSTOMER ACKNOWLEDGEMENT');
    w.text('By signing below, the Customer confirms:', { size: 9.5, lh: 12.5 });
    PLAN_ACK.forEach((t) => w.text('-  ' + t, { size: 9.5, lh: 12.5, x: w.M + 8 }));
    if (p.coOwner) w.text('Co-Owner: ' + p.coOwner, { size: 9.5, lh: 12.5, after: 2 });
    const fields = w.signatures(S.user);
    return w.finish(fields);
  }

  // "Email receipt (again)": change what it's for, then send (a PDF receipt is attached).
  function openSendReceipt(c, j, p) {
    const m = openModal('Email the receipt · ' + (KIND_NAME[p.kind] || 'Payment') + ' ' + money(p.amount),
      '<form id="srform"><p style="margin:0 0 12px">To <b>' + esc(c.email) + '</b> — with a PDF receipt attached' + (p.receiptNo ? ' (receipt # ' + esc(p.receiptNo) + ')' : '') + '.</p>' +
      '<label class="f"><span>What it’s for <span class="hint">shown on the receipt</span></span><input name="forText" maxlength="200" value="' + esc(p.forText || KIND_NAME[p.kind] || 'Payment') + '" autocomplete="off"></label>' +
      '<p class="err" id="srerr"></p><div class="row" style="margin-top:6px"><button class="btn primary" id="srsend">Email receipt</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#srform', m);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#srsend', m); btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await api('sendReceipt', { id: p.id, to: [c.email], forText: f.forText.value.trim() });
        Object.assign(p, r.payment || { receiptSentAt: new Date().toISOString() });
        closeModal(); toast('Receipt emailed to ' + r.to); delete S.activity[c.id]; loadTimeline(c.id); drawPays(c, j);
      } catch (e2) { $('#srerr', m).textContent = e2.message; btn.disabled = false; btn.textContent = 'Email receipt'; }
    };
  }
  // Before the service agreement is emailed: confirm, and choose whether the email gets a "Pay now" link for the deposit (off unless ticked).
  // Resolves { pay: true/false }, or null when cancelled.
  function askSendAgreement(c, j, warn) {
    return new Promise((resolve) => {
      const dep = moneyNum(j.deposit);
      const m = openModal('Send the service agreement',
        '<form id="saform"><p style="margin:0 0 12px">Email it to <b>' + esc(c.email) + '</b> to sign on their phone.</p>' +
        (warn ? '<p class="warn-text small" style="margin:0 0 10px">' + esc(warn) + '</p>' : '') +
        '<fieldset class="payfs dlfs"><legend>Deadlines</legend>' +
          '<div class="dl-row"><label for="dl-days">Price good for</label><input id="dl-days" name="dldays" type="number" min="0" max="60" step="1" inputmode="numeric" value="' + DL_DAYS + '"><span>days</span><span class="muted small dl-when" id="dl-days-t"></span></div>' +
          '<div class="dl-row"><label for="dl-hours">Dates held for</label><input id="dl-hours" name="dlhours" type="number" min="0" max="336" step="1" inputmode="numeric" value="' + DL_HOURS + '"><span>hours</span><span class="muted small dl-when" id="dl-hours-t"></span></div>' +
          '<label class="check" style="margin-top:6px"><input type="checkbox" name="remind" checked><span>Email reminders until they sign<br><span class="muted small">5 in all: before the date hold ends, day 3, day 7, 2 days before the price expires, and the last day</span></span></label>' +
          '<p class="muted small" style="margin:6px 0 0">After the price date, the agreement and its deposit link are canceled automatically. The customer sees these dates in the email, on the signing page and in the agreement.</p>' +
        '</fieldset>' +
        (dep > 0 ? '<label class="check"><input type="checkbox" name="pay"><span>Include a link to pay the deposit (' + esc(money(dep)) + ') in the email<br><span class="muted small">Card, Zelle or check</span></span></label>' +
          '<label class="check"><input type="checkbox" name="payafter" checked><span>Show <b>Pay Now</b> after they sign (' + esc(money(dep)) + ' deposit)<br><span class="muted small">On the thank-you page right after they submit</span></span></label>'
          : '<p class="muted small" style="margin:0">No deposit on this job, so no payment link.</p>') +
        '<div class="row" style="margin-top:14px"><button class="btn primary" id="sasend">Send</button><button type="button" class="btn" id="sacancel">Cancel</button></div></form>');
      const f = $('#saform', m);
      $('#sacancel', m).onclick = () => { closeModal(); resolve(null); };
      const dlShow = () => {
        const dd = Math.max(0, Math.min(60, Math.round(Number(f.dldays.value) || 0))), hh = Math.max(0, Math.min(336, Math.round(Number(f.dlhours.value) || 0)));
        const x = makeDeadlines(dd, hh);
        $('#dl-days-t', m).textContent = x.priceUntil ? 'until ' + new Date(x.priceUntil).toLocaleDateString('en-US', Object.assign({ weekday: 'short', month: 'short', day: 'numeric' }, CT)) : 'no deadline';
        $('#dl-hours-t', m).textContent = x.holdUntil ? 'until ' + dlWhen(x.holdUntil) : 'not held';
        f.remind.disabled = !dd && !hh; if (f.remind.disabled) f.remind.checked = false;
        return { dd, hh };
      };
      f.dldays.oninput = dlShow; f.dlhours.oninput = dlShow; dlShow();
      f.onsubmit = (e) => { e.preventDefault(); const pay = !!(f.pay && f.pay.checked); const after = !f.payafter || f.payafter.checked; const v = dlShow(); const dl = makeDeadlines(v.dd, v.hh, f.remind.checked); closeModal(); resolve({ pay, after, dl }); };
    });
  }
  // Emails the signing link; with pay, the email also gets the deposit's "Pay now" box.
  async function emailAgreement(c, j, agId, pay) {
    let payArg;
    if (pay) {
      const dep = moneyNum(j.deposit);
      const pr = await api('requestPayment', { customerId: c.id, jobId: j.id, kind: 'deposit', amount: dep, payBase: payUrlBase(), log: false });
      const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((x) => x.id === pr.payment.id)) l.push(pr.payment);
      if (pr.squareError) toast('The card option isn’t on this one (' + pr.squareError + '). Zelle and check still are.', { bad: true });
      payArg = { link: payLinkOf(pr.payment), amount: dep, what: 'Deposit' };
    }
    const em = await sapi('emailLink', payArg ? { id: agId, pay: payArg } : { id: agId });
    if (em.agreement) S.signRecs[agId] = em.agreement;
    return em;
  }
  // The "what for / how much" part shared by both payment windows.
  function payWhatHtml(c, j, sel, amt) {
    const dep = moneyNum(j.deposit), bal = balDue(c, j);
    const opt = (v, label) => '<label class="check"><input type="radio" name="kind" value="' + v + '"' + (sel === v ? ' checked' : '') + '><span>' + label + '</span></label>';
    return '<fieldset class="payfs"><legend>What for</legend>' + opt('deposit', 'Deposit' + (dep ? ' (' + money(dep) + ')' : '')) + opt('balance', 'Balance' + (bal ? ' (' + money(bal) + ')' : '')) + opt('other', 'Other amount') + '</fieldset>' +
      '<label class="f" style="margin-top:10px">Amount<input name="amount" inputmode="decimal" value="' + esc(amt ? money(amt) : '') + '" placeholder="$0" autocomplete="off"></label>';
  }
  function bindPayWhat(f, c, j) {
    $$('input[name=kind]', f).forEach((r) => { r.onchange = () => { const v = r.value === 'deposit' ? moneyNum(j.deposit) : r.value === 'balance' ? balDue(c, j) : 0; f.amount.value = v ? money(v) : ''; if (!v) f.amount.focus(); }; });
  }
  function openRecordPay(c, j, req) {
    const sq = S.sqStatus;
    const firstPaid = !jobPays(c, j).some((p) => p.status === 'paid');
    const kind = req ? req.kind : firstPaid && moneyNum(j.deposit) ? 'deposit' : 'balance';
    const amt = req ? moneyNum(req.amount) : kind === 'deposit' ? moneyNum(j.deposit) : balDue(c, j);
    const meth = (v, label) => '<label class="paymeth"><input type="radio" name="method" value="' + v + '"><span>' + label + '</span></label>';
    const m = openModal('Record payment · ' + c.name,
      '<form id="rpform">' + payWhatHtml(c, j, kind, amt) +
      '<fieldset class="payfs" style="margin-top:12px"><legend>How they paid</legend><div class="paymeths">' + meth('check', 'Check') + meth('zelle', 'Zelle') + meth('cash', 'Cash') + meth('card', 'Card in Square app') + '</div></fieldset>' +
      '<label class="f" id="rp-ref-row" style="margin-top:10px" hidden><span id="rp-ref-lbl">Check number</span><input name="ref" inputmode="numeric" autocomplete="off"></label>' +
      '<label class="f" style="margin-top:10px"><span>What it’s for <span class="hint">shown on the receipt</span></span><input name="forText" maxlength="200" value="' + esc((req && req.forText) || KIND_NAME[kind]) + '" placeholder="e.g. Deposit – attic insulation removal and R-49 blown insulation" autocomplete="off"></label>' +
      (c.email ? '<label class="check" style="margin-top:12px"><input type="checkbox" name="receipt" checked><span>Email a receipt to ' + esc(c.email) + '</span></label>' : '<p class="muted small">No email saved, so no receipt email.</p>') +
      '<p class="muted small" id="rp-sq" style="margin:8px 0 0">' + (sq && sq.connected ? 'Also recorded in Square' + (sq.live ? '' : ' (TEST mode)') + ' — no money is charged.' : 'Square isn’t connected, so it’s recorded in the CRM only.') + '</p>' +
      '<p class="err" id="rperr"></p><div class="row" style="margin-top:6px"><button class="btn primary" id="rpsave">Mark as paid</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#rpform', m);
    bindPayWhat(f, c, j);
    // "What it's for" follows Deposit / Balance / Payment until it's typed in.
    let forTyped = !!(req && req.forText);
    f.forText.addEventListener('input', () => { forTyped = true; });
    $$('input[name=kind]', f).forEach((r) => r.addEventListener('change', () => { if (!forTyped) f.forText.value = KIND_NAME[r.value] || 'Payment'; }));
    const clientId = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    f.addEventListener('input', () => { $('#rperr', m).textContent = ''; });
    $$('input[name=method]', f).forEach((r) => {
      r.onchange = () => {
        const v = r.value;
        $('#rp-ref-row', m).hidden = !(v === 'check' || v === 'zelle');
        $('#rp-ref-lbl', m).textContent = v === 'check' ? 'Check number' : 'Zelle confirmation # (optional)';
        f.ref.setAttribute('inputmode', v === 'check' ? 'numeric' : 'text');
        $('#rp-sq', m).textContent = v === 'card' ? 'A card paid in the Square app is already in Square — this only marks it paid here.' : sq && sq.connected ? 'Also recorded in Square' + (sq.live ? '' : ' (TEST mode)') + ' — no money is charged.' : 'Square isn’t connected, so it’s recorded in the CRM only.';
        if (v === 'check') setTimeout(() => f.ref.focus(), 50);
      };
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#rperr', m); err.textContent = '';
      const kindV = ($('input[name=kind]:checked', f) || {}).value, method = ($('input[name=method]:checked', f) || {}).value, amount = moneyNum(f.amount.value);
      if (!kindV) { err.textContent = 'Pick what the payment is for.'; return; }
      if (!(amount > 0)) { err.textContent = 'Enter the amount.'; f.amount.focus(); return; }
      if (!method) { err.textContent = 'Pick how they paid.'; return; }
      if (method === 'check' && !f.ref.value.trim()) { err.textContent = 'Enter the check number.'; f.ref.focus(); return; }
      const btn = $('#rpsave', m); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const r = await api('recordPayment', { customerId: c.id, jobId: j.id, paymentId: req ? req.id : '', kind: kindV, amount, method, ref: f.ref.value.trim(), forText: f.forText.value.trim(), sendReceipt: !!(f.receipt && f.receipt.checked), to: c.email ? [c.email] : [], clientId });
        const l = S.pays[c.id] || (S.pays[c.id] = []);
        const i = l.findIndex((x) => x.id === r.payment.id); if (i >= 0) l[i] = r.payment; else l.push(r.payment);
        if (r.job) { Object.assign(j, r.job); saveCache(); }
        closeModal();
        toast('✓ ' + KIND_NAME[kindV] + ' ' + money(amount) + ' marked paid' + (r.receiptTo ? ' · receipt emailed' : ''));
        if (r.squareError) toast('Not recorded in Square: ' + r.squareError, { bad: true });
        if (r.receiptError) toast('Receipt not sent: ' + r.receiptError, { bad: true });
        delete S.activity[c.id];
        if (r.job && r.job.stage === 'paid' && !isEditing()) renderCustomer(c.id, j.id); else { drawPays(c, j); loadTimeline(c.id); }
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Mark as paid'; }
    };
  }
  function openRequestPay(c, j) {
    const firstPaid = !jobPays(c, j).some((p) => p.status === 'paid');
    const kind = firstPaid && moneyNum(j.deposit) && ['lead', 'inspection', 'proposal', 'signed'].indexOf(j.stage) >= 0 ? 'deposit' : 'balance';
    const amt = kind === 'deposit' ? moneyNum(j.deposit) : balDue(c, j);
    const m = openModal('Request payment · ' + c.name,
      '<form id="rqform"><p class="muted small" style="margin:0 0 10px">Makes a payment page for the customer: card (Square), Zelle or check.</p>' + payWhatHtml(c, j, kind, amt) +
      (c.email ? '<label class="check" style="margin-top:12px"><input type="checkbox" name="send" checked><span>Email it to ' + esc(c.email) + '</span></label>' : '') +
      '<p class="err" id="rqerr"></p><div class="row" style="margin-top:6px"><button class="btn primary" id="rqsave">Make payment link</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#rqform', m);
    bindPayWhat(f, c, j);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#rqerr', m); err.textContent = '';
      const kindV = ($('input[name=kind]:checked', f) || {}).value, amount = moneyNum(f.amount.value);
      if (!kindV) { err.textContent = 'Pick what the payment is for.'; return; }
      if (!(amount > 0)) { err.textContent = 'Enter the amount.'; f.amount.focus(); return; }
      const send = !!(f.send && f.send.checked);
      if (send && !confirm('Email the ' + KIND_NAME[kindV].toLowerCase() + ' request (' + money(amount) + ') to ' + c.email + '?')) return;
      const btn = $('#rqsave', m); btn.disabled = true; btn.textContent = 'Making the link…';
      try {
        const r = await api('requestPayment', { customerId: c.id, jobId: j.id, kind: kindV, amount, payBase: payUrlBase(), send, to: c.email ? [c.email] : [] });
        const l = S.pays[c.id] || (S.pays[c.id] = []); if (!l.some((x) => x.id === r.payment.id)) l.push(r.payment);
        delete S.activity[c.id]; loadTimeline(c.id); drawPays(c, j);
        const link = payLinkOf(r.payment);
        const msg = 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Here is the link for your ' + KIND_NAME[kindV].toLowerCase() + ' (' + money(amount) + ') — card, Zelle or check: ' + link;
        f.innerHTML = '<p style="margin:0 0 10px">' + (r.emailed ? '✓ Emailed to <b>' + esc(r.emailed) + '</b>.' : 'The payment page is ready.') + (r.squareError ? '<br><span class="warn-text small">The card option isn’t on it (' + esc(r.squareError) + '). Zelle and check are.</span>' : '') + '</p>' +
          '<div class="paylink"><input readonly value="' + esc(link) + '" aria-label="Payment link"></div>' +
          '<div class="row" style="margin-top:10px"><button type="button" class="btn" id="rqcopy">Copy link</button>' + (smsNumber(c) ? '<a class="btn" href="' + esc(smsHref(c, msg)) + '">Text it</a>' : '') +
          '<a class="btn" href="' + esc(link) + '" target="_blank" rel="noopener">Open the page</a><span class="spacer"></span><button type="button" class="btn primary" data-close>Done</button></div>';
        $$('[data-close]', f).forEach((b) => { b.onclick = () => closeModal(); });
        $('#rqcopy', m).onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (e3) { prompt('Copy this link:', link); } };
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Make payment link'; }
    };
  }

  /* ---------------- settings ---------------- */
  function renderSettings() {
    const st = S.settings || {};
    const fld = (k, label, rows, hint) => '<label class="f" style="margin-top:12px">' + label + (hint ? ' <span class="hint">' + hint + '</span>' : '') +
      (rows ? '<textarea name="' + k + '" rows="' + rows + '">' + esc(st[k]) + '</textarea>' : '<input name="' + k + '" value="' + esc(st[k]) + '" autocomplete="off">') + '</label>';
    const html = '<h1 style="margin:0 0 4px">Settings</h1><p class="muted small" style="margin:0 0 16px">Shared by you and Oren.</p>' +
      '<section class="card" style="max-width:900px;margin-bottom:18px"><h2>Your signature</h2><p class="muted small" style="margin:4px 0 12px">Goes on the contractor line of the agreements and completion reports <b>you</b> send, as ' + esc(S.user.display) + '. Oren draws his own when he signs in.</p>' +
        '<div class="row">' + (S.mySig ? '<img class="mysig" src="' + esc(S.mySig) + '" alt="Your saved signature">' : '<span class="muted">No signature yet.</span>') +
        '<span class="spacer"></span><button type="button" class="btn' + (S.mySig ? '' : ' primary') + '" id="drawsig">' + (S.mySig ? 'Draw it again' : 'Draw my signature') + '</button></div></section>' +
      '<section class="card" style="max-width:900px;margin-bottom:18px"><div class="row"><div style="flex:1 1 260px"><h2>Inspection services</h2><p class="muted small" style="margin:4px 0 0">Pictures and wording for Inspection mode: replace a picture, edit wording, add your own services.</p></div>' +
        '<a class="btn primary" href="#/settings/inspection">Open</a></div></section>' +
      '<form id="sform" class="card" style="max-width:900px" novalidate>' +
      '<h2>Service agreement</h2>' + fld('agreementFinePrint', 'Fine print', 18, 'Empty line between sections. A section’s first line is its title.') +
      '<h2 style="margin-top:22px">Completion report</h2>' + fld('reportFinePrint', 'Acceptance text', 6) +
      '<h2 style="margin-top:22px">On every proposal</h2>' + fld('whyText', 'Why choose Attic Safe', 3) + fld('reviewsUrl', 'Reviews link') + fld('reviewRequestUrl', 'Review request link', 0, 'Sent when you ask a customer for a review') + fld('processUrl', 'Our process link') +
      fld('financingText', 'Financing text', 2) + fld('financingUrl', 'Financing application link') + fld('closingText', 'Closing line', 3, '{first} = the customer’s first name') +
      '<h2 style="margin-top:22px" id="leadset">Lead messages</h2><p class="muted small" style="margin:4px 0 0">Copied with <b>📋 Copy message</b> on the Leads screen, to paste in Google Voice. {first} = their first name, {service} = what they asked about, {me} = your name (Eli / Owen).</p>' +
        fld('leadMsg1', 'Message 1 — first contact', 5) + fld('leadMsg2', 'Message 2', 3) + fld('leadMsg3', 'Message 3', 3) + fld('leadMsg4', 'Message 4 — last one', 4) +
        fld('leadGaps', 'Days until the next follow-up', 0, 'After messages 1, 2, 3 and 4, separated by commas — e.g. 1,2,3,7') +
      '<h2 style="margin-top:22px">Company lines on documents</h2>' + fld('companyLine', 'Contractor (on the agreement)') + fld('footerLine', 'Footer on every page') +
      '<h2 style="margin-top:22px">Drive time</h2>' + fld('homeAddress', 'Start address', 0, 'Drive times to customers are measured from here') +
      // Payments: Square test / real money, and what the customer's payment page shows for Zelle and checks.
      '<h2 style="margin-top:22px" id="payset">Payments</h2>' +
      '<div class="row" style="margin-top:6px"><span id="sq-state" class="muted small">Checking Square…</span><span class="spacer"></span><button type="button" class="btn" id="sq-check">Check Square connection</button></div>' +
      '<label class="f" style="margin-top:12px">Square mode <span class="hint">Test mode charges no real money</span><select name="squareMode">' +
        '<option value="test"' + (st.squareMode !== 'live' ? ' selected' : '') + '>Test mode (Square Sandbox — fake money)</option>' +
        '<option value="live"' + (st.squareMode === 'live' ? ' selected' : '') + '>Real payments</option></select></label>' +
      fld('zelleTag', 'Zelle tag', 0, 'Shown on the payment page with a Copy button') + fld('zelleName', 'Zelle account name', 0, 'Customers check this name before they send') +
      fld('checkPayable', 'Checks payable to') +
      '<p class="err" id="serr"></p><div class="row" style="margin-top:12px"><button class="btn primary" id="ssave" disabled>Save settings</button><span class="muted small">Version ' + APP_VERSION + '</span></div></form>';
    app.innerHTML = shell('settings', html);
    bindShell();
    const f = $('#sform');
    $('#drawsig').onclick = () => openSigPad(() => { if (f.dataset.dirty !== '1') renderSettings(); });
    f.addEventListener('input', () => { f.dataset.dirty = '1'; $('#ssave').disabled = false; });
    f.addEventListener('change', () => { f.dataset.dirty = '1'; $('#ssave').disabled = false; });
    const showSq = (s) => {
      const el = $('#sq-state'); if (!el) return;
      el.className = 'small ' + (s && s.connected ? 'ok-text' : 'warn-text');
      el.textContent = !s ? 'Couldn’t check Square right now.' : s.connected ? '✓ Square connected — ' + (s.live ? 'REAL payments' : 'TEST mode') + (s.location ? ' · ' + s.location : '')
        : 'Square not connected' + (s.error ? ': ' + s.error : '') + '.';
    };
    squareStatus(true).then(showSq);
    $('#sq-check').onclick = async (e) => { const b = e.currentTarget; b.disabled = true; showSq(await squareStatus(true)); b.disabled = false; };
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const changes = {};
      Object.keys(st).forEach((k) => { if (f[k] && f[k].value !== st[k]) changes[k] = f[k].value; });
      if (changes.squareMode === 'live' && !confirm('Switch Square to REAL payments?\n\nNew payment links will charge real cards.')) return;
      const b = $('#ssave'); b.disabled = true; b.textContent = 'Saving…';
      try { const out = await api('saveSettings', { settings: changes }); S.settings = out.settings; saveCache(); f.dataset.dirty = ''; toast('Settings saved'); b.textContent = 'Save settings'; if ('squareMode' in changes) squareStatus(true).then(showSq); }
      catch (err) { $('#serr').textContent = err.message; b.disabled = false; b.textContent = 'Save settings'; }
    });
  }

  /* ---------------- delete a customer (from their page or the Edit screen) ---------------- */
  async function deleteCustomerFlow(c, before) {
    const js = jobsOf(c.id);
    if (!confirm('Delete ' + c.name + (js.length ? ' and ' + js.length + ' job' + (js.length > 1 ? 's' : '') : '') + ' and their notes from the CRM?\n\nThis cannot be undone. Photos and signed agreements in Google Drive are kept.')) return;
    try {
      await api('deleteCustomer', { id: c.id });
      S.customers = S.customers.filter((x) => x.id !== c.id); S.jobs = S.jobs.filter((x) => x.customerId !== c.id); saveCache();
      delete S.activity[c.id];
      if (before) before();
      toast(c.name + ' deleted');
      location.hash = '#/customers';
    } catch (err) { toast(err.message, { bad: true }); }
  }

  /* ---------------- your own signature (drawn once, used on every agreement and report you send) ---------------- */
  function openSigPad(onSaved) {
    const html = '<p class="muted small" style="margin:0 0 10px">Sign with your finger (or the mouse) as <b>' + esc(S.user.display) + '</b>. It goes on the contractor line of every agreement and completion report you send. Customers never see it anywhere else.</p>' +
      '<div class="sigpad"><canvas width="1200" height="400" aria-label="Signature pad"></canvas><span class="sigline">Sign above the line</span></div>' +
      '<p class="err" id="sgerr"></p><div class="row"><button type="button" class="btn" id="sgclear">Clear</button><span class="spacer"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="sgsave">Save my signature</button></div>';
    const m = openModal('Your signature', html, { sticky: true });
    const cv = $('canvas', m), cx = cv.getContext('2d');
    cx.lineWidth = 6; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#0b2a4a';
    let drawing = false, last = null, inked = false;
    const pt = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); drawing = true; last = pt(e); cx.beginPath(); cx.arc(last.x, last.y, 3, 0, 7); cx.fillStyle = cx.strokeStyle; cx.fill(); inked = true; m.dataset.changed = '1'; });
    cv.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pt(e); cx.beginPath(); cx.moveTo(last.x, last.y); cx.lineTo(p.x, p.y); cx.stroke(); last = p; });
    const stop = () => { drawing = false; };
    cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
    $('#sgclear', m).onclick = () => { cx.clearRect(0, 0, cv.width, cv.height); inked = false; };
    $('#sgsave', m).onclick = async (e) => {
      if (!inked) { $('#sgerr', m).textContent = 'Draw your signature first.'; return; }
      // Trim the empty space around the signature and make it small enough to store.
      const d = cx.getImageData(0, 0, cv.width, cv.height).data;
      let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
      for (let y = 0; y < cv.height; y += 2) for (let x = 0; x < cv.width; x += 2) if (d[(y * cv.width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const pad = 8; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(cv.width, x1 + pad); y1 = Math.min(cv.height, y1 + pad);
      const w = x1 - x0, h = y1 - y0, sc = Math.min(1, 480 / w, 160 / h);
      const out = document.createElement('canvas'); out.width = Math.max(1, Math.round(w * sc)); out.height = Math.max(1, Math.round(h * sc));
      out.getContext('2d').drawImage(cv, x0, y0, w, h, 0, 0, out.width, out.height);
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Saving…';
      try {
        const r = await api('saveSignature', { image: out.toDataURL('image/png') });
        S.mySig = r.mySignature; m.dataset.changed = ''; closeModal(); toast('Signature saved');
        if (onSaved) onSaved();
      } catch (err) { $('#sgerr', m).textContent = err.message; b.disabled = false; b.textContent = 'Save my signature'; }
    };
  }
  // Before sending a document: make sure the sender has a signature on file.
  function ensureMySig() {
    if (S.mySig) return Promise.resolve(true);
    return new Promise((ok) => {
      if (!confirm('Before sending, draw your signature once. It goes on the contractor line of this and every future document you send.')) { ok(false); return; }
      openSigPad(() => ok(true));
    });
  }

  /* ---------------- work days: the days the crew is really there (only these block the calendar) ---------------- */
  const wdList = (j) => (j && Array.isArray(j.workDays) ? j.workDays : []);
  const dayDiff = (a, b) => Math.round((parseLocal(b) - parseLocal(a)) / 86400000);
  function wdLabel(list, i) {
    const ret = i > 0 && dayDiff(list[i - 1].date, list[i].date) > 1;
    return (ret ? 'Return visit · ' : 'Day ') + (i + 1) + ' of ' + list.length;
  }
  const hhmm = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'); };
  const wdShort = (d) => parseLocal(d.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const wdLong = (d) => parseLocal(d.date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const nextWorkDay = (j) => wdList(j).find((d) => d.date >= todayStr());
  const lastWorkDay = (j) => { const l = wdList(j); return l.length ? l[l.length - 1] : null; };
  function scheduleLines(j) {
    const l = wdList(j);
    return l.map((d, i) => '• ' + wdLong(d) + (d.time ? ' at ' + hhmm(d.time) : '') + (i > 0 && dayDiff(l[i - 1].date, d.date) > 1 ? ' (we come back to finish)' : '')).join('\n');
  }

  function workDaysHtml(j) {
    return '<section class="card" id="wd-card"><div class="row"><h2>Work days</h2><span class="muted small">Only these days block your calendar. The expected start and completion above stay on the agreement.</span></div><div id="wd-body" style="margin-top:10px"></div></section>';
  }
  function drawWorkDays(c, j) {
    const box = $('#wd-body'); if (!box) return;
    const l = wdList(j);
    const last = lastWorkDay(j);
    const nextDate = last ? ymd(addDays(parseLocal(last.date), 1)) : (j.jobDate && j.jobDate >= todayStr() ? j.jobDate : todayStr());
    const out = l.filter((d) => (j.jobDate && d.date < j.jobDate) || ((j.endDate || j.jobDate) && d.date > (j.endDate || j.jobDate)));
    box.innerHTML =
      (l.length ? '<div class="wd-list">' + l.map((d, i) => '<div class="wd-row"><div style="min-width:0;flex:1 1 200px"><b>' + esc(wdShort(d)) + '</b>' + (d.time ? ' · ' + esc(hhmm(d.time)) : '') +
        ' <span class="muted small">' + esc(wdLabel(l, i)) + '</span>' + (d.note ? '<div class="small">' + esc(d.note) + '</div>' : '') + '</div>' +
        '<button type="button" class="btn link" data-wdrm="' + i + '" aria-label="Remove ' + esc(wdShort(d)) + '">Remove</button></div>').join('') + '</div>'
        : '<p class="muted small" style="margin:0 0 8px">No work days yet. Add the days the crew will be there — for example two days in a row, and a return visit a week later.</p>') +
      (out.length ? '<p class="warn small">⚠ ' + out.map(wdShort).join(', ') + (out.length > 1 ? ' are' : ' is') + ' outside the expected start/completion on the agreement.</p>' : '') +
      '<form class="wd-add" id="wd-form" novalidate><label class="f">Day<input name="date" type="date" value="' + esc(nextDate) + '" required></label>' +
        '<label class="f">Start time<input name="time" type="time" value="' + esc((last && last.time) || '08:00') + '"></label>' +
        '<label class="f wd-note">Note <span class="hint">optional</span><input name="note" maxlength="80" placeholder="e.g. Removal, Install, Final cleanup" autocomplete="off"></label>' +
        '<button class="btn primary" id="wd-addbtn">Add day</button></form>' +
      (l.length ? '<div class="row" style="margin-top:12px"><span class="muted small">Send the customer the schedule:</span><span class="spacer"></span>' +
        (smsNumber(c) ? '<button type="button" class="btn" id="wd-text">Text schedule</button>' : '') + (knownEmails(c).length ? '<button type="button" class="btn" id="wd-mail">Email schedule</button>' : '') + '</div>' : '');
    const save = async (list, msg) => {
      const upd = { id: j.id, customerId: j.customerId, workDays: list };
      const moveStage = list.length && j.stage === 'signed';
      if (moveStage) upd.stage = 'scheduled';
      $$('button', box).forEach((b) => { b.disabled = true; });
      try {
        const out2 = await api('saveJob', { job: upd });
        Object.assign(j, out2.job); saveCache();
        syncSchedule(j);
        toast(msg + (moveStage ? ' · job moved to Scheduled' : ''));
        const jf = $('#jform');
        if (moveStage && !(jf && jf.dataset.dirty === '1')) renderCustomer(c.id, j.id); else { drawWorkDays(c, j); loadTimeline(c.id); }
      } catch (e) { toast(e.message, { bad: true }); drawWorkDays(c, j); }
    };
    $('#wd-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      if (!f.date.value) { toast('Pick the day', { bad: true }); return; }
      if (l.some((d) => d.date === f.date.value)) { toast('That day is already on the list', { bad: true }); return; }
      save(l.concat([{ date: f.date.value, time: f.time.value, note: f.note.value.trim() }]).sort((a, b) => (a.date < b.date ? -1 : 1)), 'Work day added: ' + wdShort({ date: f.date.value }));
    });
    $$('[data-wdrm]', box).forEach((b) => { b.onclick = () => { const d = l[Number(b.dataset.wdrm)]; save(l.filter((x) => x !== d), 'Removed ' + wdShort(d)); }; });
    if ($('#wd-text')) $('#wd-text').onclick = () => openTexter(c, j, 'schedule');
    if ($('#wd-mail')) $('#wd-mail').onclick = () => openCompose(c, j, { template: 'schedule' });
  }

  /* ---------------- step 5: texts, follow-ups, review requests, drive time ---------------- */
  const driveLabel = (min) => { min = Number(min) || 0; return min >= 60 ? Math.floor(min / 60) + ' h ' + (min % 60) + ' min' : min + ' min'; };
  const myFirst = () => String((S.user && (S.user.display || S.user.name)) || '').split(' ')[0];
  const smsNumber = (c) => { const p = firstPhone(c.phone) || c.phone || ''; const d = String(p).replace(/\D/g, ''); return d.length === 10 ? '+1' + d : d.length === 11 && d[0] === '1' ? '+' + d : d; };
  const smsHref = (c, body) => 'sms:' + smsNumber(c) + '?body=' + encodeURIComponent(body);

  const TEXTS = {
    blank: { name: 'Blank', make: (c) => 'Hi ' + firstName(c) + ', ' },
    reminder: { name: 'Inspection reminder', make: (c, j) => 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Just a reminder about your attic inspection ' +
      (j && inspStartOf(j) ? dayWord(j.inspectionAt) + ' ' + inspAtText(j) : 'soon') + '. Please make sure we can get to the attic opening. See you then!' },
    onway: { name: 'On our way', make: (c) => 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. We are on our way and should be there in about ' + (c.driveMin ? driveLabel(c.driveMin) : '30 minutes') + '.' },
    followup: { name: 'Proposal follow-up', make: (c) => 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Just checking in on the proposal I emailed you. Any questions I can answer?' },
    sign: { name: 'Agreement signing link', make: (c, j) => 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Here is the link to review and sign your service agreement on your phone: ' + (j && j.agreementId ? signLinkOf(j.agreementId) : '[link]') },
    schedule: { name: 'Work schedule', make: (c, j) => 'Hi ' + firstName(c) + ', this is ' + myFirst() + ' with Attic Safe. Your work schedule: ' +
      (wdList(j).length ? wdList(j).map((d, i, l) => wdShort(d) + (d.time ? ' at ' + hhmm(d.time) : '') + (i > 0 && dayDiff(l[i - 1].date, d.date) > 1 ? ' (to finish)' : '')).join(', ') : '[work days]') + '. See you then!' },
    review: { name: 'Review request', make: (c) => 'Hi ' + firstName(c) + ', thank you for choosing Attic Safe! If you have a minute, a quick Google review would mean a lot to us: ' + reviewLink() },
  };

  /* Texting. Once the CallRail texting number is set up (S.texting.on), texts go out from the CRM:
     the message always shows first, so it can be changed before Send. Without it, the phone's texting app opens. */
  function crOn() { return !!(S.texting && S.texting.on); }
  const CARD_LINK = 'crm.atticsafe.com/as.vcf'; // a contact card: Attic Safe, the logo and the texting number
  const CARD_LINE = 'Save our number: ' + CARD_LINK;
  const TEXT_PART = 140, TEXT_MAX_PARTS = 6;
  // How many texts a message goes out as (cut between words, like the server does).
  function textParts(t) {
    let rest = String(t || '').trim(), n = 0;
    while (rest.length > TEXT_PART) {
      let cut = Math.max(rest.lastIndexOf(' ', TEXT_PART), rest.lastIndexOf('\n', TEXT_PART));
      if (cut < TEXT_PART / 2) cut = TEXT_PART;
      n++; rest = rest.slice(cut).trim();
    }
    return n + (rest ? 1 : 0);
  }
  // Every number saved on the customer and their contacts.
  function phoneChoices(c) {
    const out = [];
    const add = (p, label) => (String(p || '').match(/\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) || []).forEach((x) => { const d = digits10(x); if (d && !out.some((o) => o.d === d)) out.push({ d, label }); });
    add(c.phone, c.name);
    (c.contacts || []).forEach((x) => add(x.phone, x.name + (x.role ? ' (' + x.role + ')' : '')));
    return out;
  }
  const linkify = (h) => h.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  const txtWhen = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  function bubbleHtml(t) {
    const out = t.dir === 'out';
    const who = out ? (userName(t.by) || t.by || 'Attic Safe') : (t.src === 'gv' ? 'Google Voice' : '');
    return '<div class="txt' + (out ? ' out' : '') + '"><div class="txt-b">' + linkify(esc(t.text)) +
      (t.media || []).map((u) => '<a class="txt-media" href="' + esc(u) + '" target="_blank" rel="noopener">📎 Picture</a>').join('') + '</div>' +
      '<div class="muted small">' + esc([txtWhen(t.at), who].filter(Boolean).join(' · ')) + '</div></div>';
  }
  // Message box with the count of texts under it, used by the Text window and the conversation page.
  function bindTextCount(ta, out, extra) {
    const upd = () => {
      const t = ta.value.trim() + (extra && extra() ? '\n' + extra() : '');
      const n = ta.value.trim() ? textParts(t) : 0;
      out.className = 'tx-count small' + (n > TEXT_MAX_PARTS ? ' bad' : ' muted');
      out.textContent = !n ? '' : t.length + ' characters · ' + (n > TEXT_MAX_PARTS ? 'too long for a text — make it shorter' : n === 1 ? '1 text' : n + ' texts (a text holds 140 characters; they arrive one after the other)');
      return n;
    };
    ta.addEventListener('input', upd);
    upd();
    return upd;
  }
  async function crSend(to, text, cid, jid) {
    const out = await api('sendText', { to, text, customerId: cid || '', jobId: jid || '' });
    if (cid) {
      addEntry(cid, out.entry);
      if ($('#tl')) drawTimeline(cid);
      S.texts[cid] = (out.sent || []).slice().reverse().concat(S.texts[cid] || []);
    }
    toast(out.parts > 1 ? 'Text sent (' + out.parts + ' parts)' : 'Text sent');
    return out;
  }

  // The Text window. x.text = a ready message (change order link, review request…); x.onSent runs after it goes out.
  function openTexter(c, j, key, x) {
    x = x || {};
    if (!smsNumber(c)) { toast('No phone number saved for ' + c.name, { bad: true }); return; }
    const custom = x.text != null;
    const tpls = Object.assign(custom ? { custom: { name: x.label || 'This message', make: () => x.text } } : {}, TEXTS);
    key = custom ? 'custom' : key || (j && j.stage === 'inspection' && j.inspectionAt && j.inspectionAt.slice(0, 10) >= todayStr() ? 'reminder' : 'blank');
    const via = crOn();
    const nums = phoneChoices(c);
    if (!nums.length) nums.push({ d: digits10(smsNumber(c)), label: c.name });
    const html = '<form id="tform" novalidate>' +
      (via ? '<p class="muted small" style="margin:0 0 10px">From the Attic Safe texting number <b>' + esc(prettyPhone(S.texting.number)) + '</b>' + (nums.length > 1 ? '' : ' to <b>' + esc(prettyPhone(nums[0].d)) + '</b>') + '. Check the message and change anything you like, then send.</p>' +
          (nums.length > 1 ? '<label class="f" style="margin-bottom:12px">To<select name="to">' + nums.map((n) => '<option value="' + n.d + '">' + esc(prettyPhone(n.d) + ' · ' + n.label) + '</option>').join('') + '</select></label>' : '')
        : '<p class="muted small" style="margin:0 0 10px">To <b>' + esc(prettyPhone(firstPhone(c.phone) || c.phone)) + '</b>. This opens your texting app with the message ready — you press send there.</p>') +
      '<label class="f">Message<select name="tpl">' + Object.keys(tpls).filter((k) => (k !== 'sign' || (j && j.agreementId)) && (k !== 'schedule' || wdList(j).length)).map((k) => '<option value="' + k + '"' + (k === key ? ' selected' : '') + '>' + esc(tpls[k].name) + '</option>').join('') + '</select></label>' +
      '<label class="f" style="margin-top:12px"><span class="sr-only">Text</span><textarea name="body" rows="6" style="min-height:140px">' + esc(tpls[key].make(c, j)) + '</textarea></label>' +
      (via ? '<div id="tcount"></div><label class="check" style="margin-top:8px"><input type="checkbox" name="card"> Add “' + esc(CARD_LINE) + '” <span class="muted small">— one tap saves Attic Safe in their contacts</span></label>' : '') +
      '<p class="err" id="terr"></p>' +
      '<div class="row" style="margin-top:8px">' + (via ? '<button class="btn primary" id="tsend">Send text</button>' : '<a class="btn primary" id="tgo" href="#">Open in my texting app</a>') +
        '<button type="button" class="btn" data-close>Cancel</button>' + (via ? '<span class="spacer"></span><a class="btn link" id="tgo" href="#">Use my phone’s texting app</a>' : '') + '</div></form>';
    const m = openModal('Text ' + c.name, html, { sticky: via });
    const f = $('#tform', m), go = $('#tgo', m);
    const toNum = () => (f.to ? f.to.value : nums[0].d);
    const full = () => f.body.value.trim() + (f.card && f.card.checked ? '\n' + CARD_LINE : '');
    const upd = () => { go.href = 'sms:+1' + toNum() + '?body=' + encodeURIComponent(via ? full() : f.body.value); };
    const count = via ? bindTextCount(f.body, $('#tcount', m), () => (f.card.checked ? CARD_LINE : '')) : () => 0;
    upd();
    f.body.addEventListener('input', () => { upd(); m.dataset.changed = '1'; });
    if (f.to) f.to.addEventListener('change', upd);
    if (f.card) f.card.addEventListener('change', () => { count(); upd(); });
    f.tpl.addEventListener('change', () => { f.body.value = tpls[f.tpl.value].make(c, j); count(); upd(); });
    // What follows sending (either way): the to-do item goes away, the review is marked as asked.
    const followUps = (tpl) => {
      if (tpl === 'review' && j) markReviewAsked(j).then(() => { if ($('#docs-body')) drawDocs(c, j); });
      const onBoard = !!$('#todo');
      const after = () => setTimeout(() => { if (onBoard && $('#todo') && !$('.modal-wrap')) render(); }, 400);
      if (j && ['followup', 'reminder'].indexOf(tpl) >= 0) snoozeJob(j, tpl === 'reminder' && j.inspectionAt ? dayAfter(j.inspectionAt.slice(0, 10)) : inDays(3), true).then(after);
      else if (j && tpl === 'schedule' && nextWorkDay(j) && nextWorkDay(j).date <= inDays(1)) snoozeJob(j, dayAfter(nextWorkDay(j).date), true).then(after);
      else if (tpl === 'review') setTimeout(after, 1500);
    };
    go.addEventListener('click', () => {
      const tpl = f.tpl.value, body = via ? full() : f.body.value;
      setTimeout(closeModal, 300);
      if (c.id) api('addNote', { customerId: c.id, jobId: j ? j.id : '', type: 'text', text: 'Text to ' + prettyPhone(toNum()) + ' (opened in the texting app):\n' + body })
        .then((out) => { addEntry(c.id, out.entry); if ($('#tl')) drawTimeline(c.id); }).catch(() => {});
      followUps(tpl);
      if (x.onSent) x.onSent(body);
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!via) return;
      const err = $('#terr', m); err.textContent = '';
      if (!f.body.value.trim()) { err.textContent = 'Write the text first.'; f.body.focus(); return; }
      if (/\[(link|work days)\]/.test(f.body.value)) { err.textContent = 'Fill in the [link] / [work days] part first.'; return; }
      if (count() > TEXT_MAX_PARTS) { err.textContent = 'That is too long for a text. Make it shorter, or send it by email.'; return; }
      const btn = $('#tsend', m); btn.disabled = true; btn.textContent = 'Sending…';
      const tpl = f.tpl.value, body = full();
      try {
        await crSend(toNum(), body, c.id, j ? j.id : '');
        closeModal();
        if (c.id && $('#texts-slot')) loadTexts(c, true);
        followUps(tpl);
        if (x.onSent) x.onSent(body);
      } catch (e2) { err.textContent = e2.message; btn.disabled = false; btn.textContent = 'Send text'; }
    });
  }

  S.texts = S.texts || {};
  async function loadTexts(c, force) {
    const slot = $('#texts-slot'); if (!slot) return;
    if (!smsNumber(c)) { slot.innerHTML = ''; return; }
    const draw = (list) => {
      const el = $('#texts-slot'); if (!el) return;
      list = list || [];
      const on = crOn();
      if (!list.length && !on) { el.innerHTML = ''; return; }
      const gv = list.some((t) => t.src === 'gv');
      el.innerHTML = '<section class="card"><div class="row"><h2>Texts</h2><span class="muted small">' + (on ? 'with the Attic Safe texting number' + (gv ? ' (and Google Voice)' : '') : 'from Google Voice') + '</span><span class="spacer"></span>' +
        '<button type="button" class="btn" id="treply">' + (on ? 'Text' : 'Text back') + '</button></div>' +
        (list.length ? '<div class="texts">' + list.slice(0, 30).reverse().map(bubbleHtml).join('') + '</div>' : '<div class="muted small" style="margin-top:10px">No texts yet.</div>') + '</section>';
      $('#treply').onclick = () => openTexter(c, jobsOf(c.id).slice(-1)[0]);
    };
    if (S.texts[c.id]) draw(S.texts[c.id]);
    if (S.texts[c.id] && !force && isFresh('tx:' + c.id)) return;
    try {
      const r = await api('texts', { customerId: c.id }); S.texts[c.id] = r.texts; S.fetchedAt['tx:' + c.id] = Date.now(); draw(r.texts);
      if (lastDocs && lastDocs.c.id === c.id && $('#docs-body')) drawDocs(lastDocs.c, lastDocs.j); // "texted" on the signing rows
    } catch (e) { if (!S.texts[c.id]) draw([]); }
  }

  /* ---------------- Texts page: every conversation with the texting number ---------------- */
  function drawTextsBadge() {
    const b = $('#texts-badge'); if (!b) return;
    const n = (S.texting && S.texting.unread) || 0; b.textContent = n; b.hidden = !n;
  }
  // A number that isn't a customer: maybe a lead (from the leads list).
  function textWho(t) {
    if (t.name) return { name: t.name, sub: prettyPhone(t.phone) };
    const l = allLeads().find((x) => digits10(x.phone) === t.phone);
    return l ? { name: l.name, sub: prettyPhone(t.phone) + ' · lead', lead: l } : { name: prettyPhone(t.phone), sub: 'Not in the CRM' };
  }
  function renderTexts() {
    if (!crOn()) { app.innerHTML = shell('texts', '<h1>Texts</h1><p class="muted">Texting from the CRM isn’t set up yet.</p>'); bindShell(); return; }
    const st = S.textInbox;
    const rows = (st && st.threads) || [];
    const html = '<div class="row" style="margin:4px 0 6px"><h1 style="margin:0">Texts</h1><span class="spacer"></span><button type="button" class="btn" id="txrefresh">↻ Check now</button><button type="button" class="btn primary" id="txnew">+ New text</button></div>' +
      '<p class="muted small" style="margin:0 0 14px">Your texting number: <b>' + esc(prettyPhone(S.texting.number)) + '</b>. New texts show up here a few minutes after CallRail emails atticsafe@gmail.com about them — tap Check now to look right away.' +
        (st && st.apiCalls != null ? ' CallRail API use this month: ' + st.apiCalls + ' of ' + st.apiFree + ' free (the CRM stops by itself before it would cost anything).' : '') + '</p>' +
      (st && st.pollError ? '<div class="warn-box">' + (/free CallRail/.test(st.pollError) ? '' : 'Couldn’t check CallRail just now: ') + esc(st.pollError) + '</div>' : '') +
      (st ? (rows.length ? '<div class="card tx-list">' + rows.map((t) => {
        const w = textWho(t);
        return '<a class="tx-row' + (t.unread ? ' unread' : '') + '" href="#/texts/' + esc(t.phone) + '"><div style="min-width:0;flex:1"><div class="tx-name">' + esc(w.name) + (t.unread ? ' <span class="nav-badge">' + t.unread + '</span>' : '') + '</div>' +
          '<div class="tx-last">' + (t.lastDir === 'out' ? 'You: ' : '') + esc(t.lastText) + '</div><div class="muted small">' + esc(w.sub) + '</div></div><div class="muted small tx-when">' + esc(ago(t.lastAt)) + '</div></a>';
      }).join('') + '</div>' : '<div class="card muted">No texts yet.</div>') : '<div class="card muted" id="txloading">Loading…</div>');
    app.innerHTML = shell('texts', html);
    bindShell();
    const load = async (btn) => {
      if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
      try {
        const r = await api('textInbox', btn ? { fresh: true } : {});
        S.textInbox = r; S.textInboxAt = Date.now();
        S.texting.unread = r.threads.reduce((n, t) => n + (t.unread || 0), 0); saveCache();
        if (location.hash === '#/texts' && !isEditing()) renderTexts();
      } catch (e) { if (btn) { btn.disabled = false; btn.textContent = '↻ Check now'; } toast(e.message, { bad: true }); }
    };
    $('#txrefresh').onclick = (e) => load(e.currentTarget);
    $('#txnew').onclick = () => openNewText();
    if (!S.leads) loadLeads().then(() => { if (location.hash === '#/texts' && !isEditing()) renderTexts(); }).catch(() => {});
    if (!st || Date.now() - (S.textInboxAt || 0) > 20000) load();
  }
  // Text a number that isn't open anywhere else (a new lead who called, a contact…).
  function openNewText() {
    const m = openModal('New text', '<form id="ntform"><label class="f">Phone number<input name="to" type="tel" autocomplete="off" placeholder="(512) 555-0123"></label>' +
      '<p class="err" id="nterr"></p><div class="row" style="margin-top:8px"><button class="btn primary">Next</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#ntform', m);
    f.onsubmit = (e) => {
      e.preventDefault();
      const d = digits10(f.to.value);
      if (!d) { $('#nterr', m).textContent = 'Type a 10-digit phone number.'; return; }
      closeModal();
      location.hash = '#/texts/' + d;
    };
  }
  function renderTextThread(phone, noLoad) {
    const p = digits10(phone);
    if (!crOn() || !p) { location.hash = '#/texts'; return; }
    S.threads = S.threads || {};
    const th = S.threads[p];
    const inboxRow = ((S.textInbox && S.textInbox.threads) || []).find((t) => t.phone === p) || { phone: p, name: th ? th.name : '' };
    const c = th && th.customerId ? custById(th.customerId) : null;
    const w = textWho(Object.assign({}, inboxRow, { name: c ? c.name : inboxRow.name }));
    const html = '<a class="back" href="#/texts">← Texts</a>' +
      '<section class="card tx-thread"><div class="row" style="gap:8px;flex-wrap:wrap"><div style="min-width:0;flex:1"><h1 style="margin:0">' + esc(w.name) + '</h1><div class="muted small">' + esc(w.sub) + '</div></div>' +
        '<button type="button" class="btn" id="txcheck" aria-label="Check for new texts" title="Check for new texts">↻</button><a class="btn" href="' + esc(telUrl('+1' + p)) + '">Call</a>' +
        (c ? '<a class="btn" href="#/c/' + esc(c.id) + '">Open customer</a>' : w.lead ? '<a class="btn" href="#/leads">Open leads</a>' : '<button type="button" class="btn" id="txlead">+ Add as a lead</button>') + '</div>' +
        '<div class="texts" id="txmsgs">' + (th ? (th.texts.length ? th.texts.map(bubbleHtml).join('') : '<div class="muted small">No texts with this number yet.</div>') : '<div class="muted small">Loading…</div>') + '</div>' +
        '<form id="txform" class="tx-compose" novalidate><label class="f"><span class="sr-only">Message</span><textarea name="body" rows="3" placeholder="Write a text…"></textarea></label><div id="txcount"></div>' +
          '<p class="err" id="txerr"></p><div class="row"><button class="btn primary" id="txsend">Send text</button><span class="muted small">From ' + esc(prettyPhone(S.texting.number)) + '</span></div></form></section>';
    app.innerHTML = shell('texts', html);
    bindShell();
    const box = $('#txmsgs');
    const toBottom = () => { box.scrollTop = box.scrollHeight; };
    toBottom();
    const f = $('#txform');
    const count = bindTextCount(f.body, $('#txcount'));
    const lb = $('#txlead');
    if (lb) lb.onclick = () => openNewLead(() => { location.hash = '#/leads'; }, { phone: prettyPhone(p) });
    const draw = () => {
      const t = S.threads[p]; if (!t || !$('#txmsgs')) return;
      $('#txmsgs').innerHTML = t.texts.length ? t.texts.map(bubbleHtml).join('') : '<div class="muted small">No texts with this number yet.</div>';
      toBottom();
    };
    const load = async (fresh) => {
      try {
        const r = await api('textThread', fresh ? { phone: p, fresh: true } : { phone: p });
        const had = S.threads[p];
        S.threads[p] = r;
        const row = ((S.textInbox && S.textInbox.threads) || []).find((t) => t.phone === p);
        if (row && row.unread) { S.texting.unread = Math.max(0, (S.texting.unread || 0) - row.unread); row.unread = 0; drawTextsBadge(); }
        if (!had && location.hash === '#/texts/' + p && !f.body.value) renderTextThread(p, true); else draw();
      } catch (e) { if (!S.threads[p] && $('#txmsgs')) $('#txmsgs').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#txerr'); err.textContent = '';
      const text = f.body.value.trim();
      if (!text) { f.body.focus(); return; }
      if (count() > TEXT_MAX_PARTS) { err.textContent = 'That is too long for a text. Make it shorter.'; return; }
      const btn = $('#txsend'); btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const out = await crSend(p, text, c ? c.id : '', '');
        const t = S.threads[p] = S.threads[p] || { texts: [] };
        t.texts = t.texts.concat(out.sent || []);
        f.body.value = ''; count(); draw();
        if (S.textInbox) S.textInboxAt = 0;
      } catch (e2) { err.textContent = e2.message; }
      btn.disabled = false; btn.textContent = 'Send text';
    };
    $('#txcheck').onclick = async (e) => { const b = e.currentTarget; b.disabled = true; await load(true); if (document.body.contains(b)) b.disabled = false; };
    if (!noLoad) load();
    // While this conversation is open, look for new texts every 30 seconds.
    clearInterval(S.threadTimer);
    S.threadTimer = setInterval(() => { if (location.hash !== '#/texts/' + p || !$('#txmsgs')) { clearInterval(S.threadTimer); return; } if (!document.hidden) load(); }, 30000);
  }

  /* follow-ups: what needs doing, worked out from the jobs (nothing is sent by itself) */
  const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
  const dayAfter = (s) => { const d = parseLocal(s); d.setDate(d.getDate() + 1); return ymd(d); };
  function todosFor(j) {
    if (j.stage === 'lost') return [];
    const today = todayStr();
    // Payment plan checks come first and aren't hidden by "Done / In 3 days" (it's money).
    const planTodos = planTodosFor(j, today);
    if (j.snoozeAt && j.snoozeAt > today) return planTodos;
    const d = daysSince(j.stageAt || j.createdAt), out = planTodos.slice();
    const insDay = j.inspectionAt ? j.inspectionAt.slice(0, 10) : '';
    if (j.stage === 'lead' && d >= 2) out.push({ kind: 'call', text: 'Lead for ' + Math.floor(d) + ' days — call back' });
    // An inspection whose time has passed (even earlier today) needs a proposal, not a reminder.
    const insAt = j.inspectionAt ? parseLocal(j.inspectionAt) : null;
    const insPassed = !!insDay && (insDay < today || (insDay === today && j.inspectionAt.length > 10 && insAt && insAt.getTime() < Date.now()));
    if (j.stage === 'inspection' && insDay && !insPassed && (insDay === today || insDay === inDays(1))) out.push({ kind: 'reminder', text: 'Inspection ' + (insDay === today ? 'today' : 'tomorrow') + ' ' + inspAtText(j) + ' — send a reminder' });
    if (j.stage === 'inspection' && insPassed) out.push({ kind: 'proposal', text: 'Inspection done? Send the proposal' });
    if (j.stage === 'proposal') {
      const ag = j.agreementId && S.signRecs && S.signRecs[j.agreementId];
      if (ag && ag.status === 'sent' && ag.opens && d >= 2) out.push({ kind: 'followup', text: 'Opened the agreement ' + ag.opens + '× but hasn’t signed — follow up' });
      else if (d >= 3) out.push({ kind: 'followup', text: 'No answer for ' + Math.floor(d) + ' days — follow up' });
    }
    const wl = wdList(j), lastWd = lastWorkDay(j), nextWd = nextWorkDay(j);
    if ((j.stage === 'signed' || j.stage === 'scheduled') && !wl.length) out.push({ kind: 'open', text: 'Pick the work days' });
    if ((j.stage === 'signed' || j.stage === 'scheduled') && nextWd && (nextWd.date === today || nextWd.date === inDays(1)) && !(nextWd.date === today && nextWd.time && parseLocal(nextWd.date + 'T' + nextWd.time) < new Date()))
      out.push({ kind: 'workrem', until: dayAfter(nextWd.date), text: 'Work ' + (nextWd.date === today ? 'today' : 'tomorrow') + (nextWd.time ? ' at ' + hhmm(nextWd.time) : '') + ' — send a reminder' });
    if (j.stage === 'scheduled' && lastWd && lastWd.date < today) out.push({ kind: 'open', text: 'Last work day passed — mark completed' });
    if ((j.stage === 'completed' || j.stage === 'paid') && !j.reviewAt && d >= 2 && d < 60) out.push({ kind: 'review', text: 'Ask for a review' });
    if (j.stage === 'completed' && d >= 3 && !planOpen(j)) out.push({ kind: 'open', text: 'Not marked paid yet' });
    return out;
  }
  async function snoozeJob(j, until, quiet) {
    try { const out = await api('saveJob', { job: { id: j.id, customerId: j.customerId, snoozeAt: until }, quiet: true }); Object.assign(j, out.job); saveCache(); if (!quiet) toast('Hidden until ' + fmtDate(until)); }
    catch (e) { if (!quiet) toast(e.message, { bad: true }); }
  }
  function followupsHtml(jobs) {
    const items = [];
    jobs.forEach((j) => todosFor(j).forEach((t) => items.push(Object.assign({ j }, t))));
    if (!items.length) return '';
    const order = { plan: 0, reminder: 0, workrem: 0, followup: 1, call: 2, proposal: 3, review: 4, open: 5 };
    items.sort((a, b) => order[a.kind] - order[b.kind]);
    return '<section class="card todo" id="todo"><div class="row"><h2>To do</h2><span class="count">' + items.length + '</span><span class="muted small">Nothing is sent by itself — tap to text or email.</span></div>' +
      items.slice(0, 12).map((t, i) => {
        const c = custById(t.j.customerId) || { name: '?' };
        const hasPhone = !!smsNumber(c), hasMail = knownEmails(c).length > 0;
        let btns = '';
        if (t.kind === 'reminder') btns = (hasPhone ? '<button type="button" class="btn" data-todo="text" data-tpl="reminder" data-i="' + i + '">Text reminder</button>' : '') + '<button type="button" class="btn" data-todo="done" data-i="' + i + '">Done</button>';
        else if (t.kind === 'workrem') btns = (hasPhone ? '<button type="button" class="btn" data-todo="text" data-tpl="schedule" data-i="' + i + '">Text schedule</button>' : '') + (hasMail ? '<button type="button" class="btn" data-todo="email" data-tpl="schedule" data-i="' + i + '">Email</button>' : '') + '<button type="button" class="btn" data-todo="done" data-i="' + i + '">Done</button>';
        else if (t.kind === 'followup') btns = (hasPhone ? '<button type="button" class="btn" data-todo="text" data-tpl="followup" data-i="' + i + '">Text</button>' : '') + (hasMail ? '<button type="button" class="btn" data-todo="email" data-tpl="followup" data-i="' + i + '">Email</button>' : '') + '<button type="button" class="btn link" data-todo="later" data-i="' + i + '">In 3 days</button>';
        else if (t.kind === 'review') btns = (hasPhone ? '<button type="button" class="btn" data-todo="text" data-tpl="review" data-i="' + i + '">Text</button>' : '') + (hasMail ? '<button type="button" class="btn" data-todo="email" data-tpl="review" data-i="' + i + '">Email</button>' : '') + '<button type="button" class="btn link" data-todo="noreview" data-i="' + i + '">Skip</button>';
        else if (t.kind === 'call') btns = (hasPhone ? '<a class="btn" href="' + esc(telUrl(firstPhone(c.phone) || c.phone)) + '">Call</a>' : '') + '<button type="button" class="btn link" data-todo="later" data-i="' + i + '">In 3 days</button>';
        else if (t.kind === 'proposal') btns = '<a class="btn" href="#/c/' + esc(c.id) + '/j/' + esc(t.j.id) + '/proposal">Write proposal</a>';
        else btns = '<a class="btn" href="#/c/' + esc(c.id) + '/j/' + esc(t.j.id) + '">Open</a>';
        return '<div class="todo-row"><div style="min-width:0;flex:1 1 220px"><a class="todo-n" href="#/c/' + esc(c.id) + '/j/' + esc(t.j.id) + '">' + esc(c.name) + '</a> <span class="muted small">' + esc(cityOf(c.address)) + '</span><div class="todo-t">' + esc(t.text) + '</div></div><div class="doc-b">' + btns + '</div></div>';
      }).join('') + (items.length > 12 ? '<div class="muted small" style="margin-top:8px">+' + (items.length - 12) + ' more on the cards below</div>' : '') + '</section>';
    // (handlers are bound in bindTodos)
  }
  function bindTodos(jobs) {
    const items = [];
    jobs.forEach((j) => todosFor(j).forEach((t) => items.push(Object.assign({ j }, t))));
    const order = { plan: 0, reminder: 0, workrem: 0, followup: 1, call: 2, proposal: 3, review: 4, open: 5 };
    items.sort((a, b) => order[a.kind] - order[b.kind]);
    $$('[data-todo]').forEach((b) => {
      b.onclick = async () => {
        const t = items[Number(b.dataset.i)]; if (!t) return;
        const c = custById(t.j.customerId);
        const what = b.dataset.todo;
        if (what === 'text') return openTexter(c, t.j, b.dataset.tpl);
        if (what === 'email') return openCompose(c, t.j, { template: b.dataset.tpl, onSent: () => { if (b.dataset.tpl === 'followup') snoozeJob(t.j, inDays(3), true).then(render); else render(); } });
        b.disabled = true;
        if (what === 'later') await snoozeJob(t.j, inDays(3));
        if (what === 'done') await snoozeJob(t.j, t.until || (t.j.inspectionAt ? dayAfter(t.j.inspectionAt.slice(0, 10)) : inDays(1)));
        if (what === 'noreview') await markReviewAsked(t.j);
        render();
      };
    });
  }

  /* ---------------- router ---------------- */
  /* ================= Inspection mode =================
     Used at the customer's house, in front of the customer: findings → services → scope & price.
     Everything is saved on the phone as you go; saves and photos wait on the phone when there's no signal
     and go up by themselves later. Wording, pictures and own services: Settings → Inspection services. */
  const INSP_R = ['R-38', 'R-49', 'R-60'];
  const INSP_SERVICES = [
    { id: 'excl', icon: 'paw', name: 'Wildlife exclusion', line: 'We make sure the animal is out, then seal the opening so it can’t come back.',
      opts: [{ k: 'animal', label: 'Animal (pick all that apply)', multi: true, c: ['Raccoon', 'Squirrel', 'Opossum', 'Ringtail', 'Rats/Mice', 'Other'] }, { k: 'method', label: 'Method', c: ['Door + cameras', 'Seal only'] }],
      scope: 'Wildlife exclusion{animal}: install one-way exclusion door(s) and monitor with cameras; once the animal is no longer inside, seal the entry point(s). Attic work begins after the animal is out.',
      scope2: 'Wildlife exclusion{animal}: seal the entry point(s) once the animal is confirmed out.',
      rec: 'Wildlife exclusion{animal}: we install one-way doors so the animals can leave but can’t get back in, watch with cameras until they are gone, then seal the entry points for good.',
      rec2: 'Wildlife exclusion{animal}: once the animals are confirmed out, we seal the entry points so they can’t come back.' },
    { id: 'remove', icon: 'remove', name: 'Insulation removal', line: 'Old, dirty or contaminated insulation comes out completely so the attic can be cleaned and re-insulated.',
      opts: [{ k: 'type', label: 'Type (pick all that are there)', multi: true, c: ['Blown fiberglass', 'Batt', 'Rockwool', 'Cellulose', 'Other'] }],
      scope: 'Remove and dispose of the existing {type}insulation from the attic{size}.',
      rec: 'Insulation removal: we remove all of the old {type}insulation and haul it away, so we start with a clean attic.' },
    { id: 'clean', icon: 'clean', name: 'Attic cleaning', line: 'A clean attic, free of debris and pest waste.', scope: 'Clean the attic of debris, droppings and nesting material.',
      rec: 'Attic cleaning: we clean out the droppings, nesting material and debris.' },
    { id: 'sanit', icon: 'shield', name: 'Sanitizing', line: 'Kills bacteria and odors left behind by pests.', scope: 'Sanitize and deodorize the attic.',
      rec: 'Sanitizing: we sanitize and deodorize the attic to kill bacteria and remove odors.' },
    { id: 'rodent', icon: 'lock', name: 'Rodent proof', line: 'Closes the openings rodents use to get in.', scope: 'Seal obvious and accessible rodent entry points observed from within the attic.',
      rec: 'Rodent proofing: we seal the openings rodents use to get in, so the problem doesn’t come back.' },
    { id: 'air', icon: 'wind', name: 'Air seal', line: 'Stops conditioned air leaking into the attic: more comfort, lower bills.', scope: 'Air seal attic penetrations and gaps (top plates, wiring and plumbing openings).',
      rec: 'Air sealing: we seal the gaps around the top plates, pipes and wires, so your cooled and heated air stays in your home.' },
    { id: 'baffle', icon: 'wind', name: 'Baffle install', line: 'Keeps insulation away from the vents so the attic can breathe.', scope: 'Install rafter baffles at the eaves to keep soffit vents open.',
      rec: 'Baffles: we install baffles at the eaves to keep the soffit vents open so the attic can breathe.' },
    { id: 'top', icon: 'layers', name: 'Insulation top-off', line: 'Your insulation is in good shape, just too thin: we add more on top to reach today’s recommended level.',
      opts: [{ k: 'type', label: 'Type', c: ['Blown fiberglass', 'Blown cellulose', 'Other'] }, { k: 'r', label: 'R-value', c: INSP_R }],
      scope: 'Top off the existing insulation with blown-in {type} to {r}{size} (no removal).',
      rec: 'Insulation top-off: we add blown-in {type} on top of your existing insulation to bring it up to {r}.' },
    { id: 'fg', icon: 'layers', name: 'Install blown fiberglass', line: 'Brings the attic up to modern insulation levels.', opts: [{ k: 'r', label: 'R-value', c: INSP_R }], scope: 'Install blown-in fiberglass insulation to {r}{size}.',
      rec: 'New insulation: we install new blown-in fiberglass insulation to {r}, so your attic keeps the heat out.' },
    { id: 'cel', icon: 'layers', name: 'Install blown cellulose', line: 'Dense insulation that also helps block air movement.', opts: [{ k: 'r', label: 'R-value', c: INSP_R }], scope: 'Install blown-in cellulose insulation to {r}{size}.',
      rec: 'New insulation: we install new blown-in cellulose insulation to {r}, which also helps block air movement.' },
    { id: 'batt', icon: 'layers', name: 'Install batt fiberglass', line: 'Insulation rolls fitted between the framing.', opts: [{ k: 'r', label: 'R-value', c: ['R-15', 'R-22'].concat(INSP_R) }], scope: 'Install fiberglass batt insulation to {r}{size}.',
      rec: 'New insulation: we install fiberglass batt insulation to {r}.' },
    { id: 'duct', icon: 'pipe', name: 'Duct replacing or fixing', line: 'Leaky or damaged ducts waste the air you pay to cool and heat.', opts: [{ k: 'act', label: 'Work', c: ['Replace', 'Repair'] }, { k: 'n', label: 'How many ducts', num: true }], scope: '{act} and seal {ducts}.',
      rec: 'Ducts: we {act} and seal {ducts}, so the air you pay for reaches your rooms.' },
    { id: 'dclean', icon: 'pipe', name: 'Duct cleaning', line: 'Removes dust and debris from the air you breathe.', opts: [{ k: 'n', label: 'How many ducts', num: true }], scope: 'Clean the HVAC duct system{ductcount}.',
      rec: 'Duct cleaning: we clean the duct system{ductcount}, so cleaner air comes out of your vents.' },
    { id: 'solar', icon: 'sun', name: 'Solar fan install', line: 'Pulls hot air out of the attic using free solar power.', opts: [{ k: 'qty', label: 'How many', c: ['1', '2', '3', '4'] }], scope: 'Install {qty} solar-powered attic fan(s).',
      rec: 'Solar attic fans: we install {qty} solar-powered fan(s) that pull hot air out of the attic using free power from the sun.' },
  ];
  // letter / energy / health: the proposal letter ("Write it for me"). {animal} fills in from Wildlife exclusion.
  const INSP_FINDINGS = [
    { id: 'low', label: 'Insulation too low / below recommended level', s: ['top'],
      letter: 'Your attic insulation is well below the level recommended for homes today.',
      energy: 'With too little insulation, attic heat pours into the rooms below in the summer and your heat escapes in the winter, so your AC and heater run longer and your energy bills go up.' },
    { id: 'cont', label: 'Insulation contaminated (droppings, urine-soaked, clumped)', s: ['remove', 'clean', 'sanit', 'rodent', 'fg'],
      letter: 'Much of the insulation is contaminated with droppings and urine, and in places it is soaked and clumped. Insulation in this condition can’t be cleaned; it has to be removed.',
      energy: 'Soiled, clumped insulation has lost much of its ability to insulate.',
      health: 'Droppings and urine can carry bacteria and viruses, and the dust and odor from contaminated insulation can be drawn into your living space through gaps in the ceiling and through the air ducts.' },
    { id: 'wild', label: 'Wildlife in the attic (raccoon, squirrel, opossum)', s: ['excl', 'remove', 'clean', 'sanit'],
      letter: 'There are signs of wildlife living in your attic{animal}. Animals tear up the insulation and ducts and leave droppings and urine behind.',
      health: 'Wild animals can carry parasites and disease, and their waste is a health risk, so the first step is getting them out safely and making sure they can’t come back.' },
    { id: 'ducts', label: 'Torn, crushed or disconnected ducts', s: ['duct'],
      letter: 'Some of the air ducts are torn, crushed or disconnected.',
      energy: 'Damaged ducts blow the air you pay to cool and heat into the attic instead of your rooms, and they can pull hot, dusty attic air into the system.' },
    { id: 'rodents', label: 'Rodent activity (droppings, nests, tunnels in insulation)', s: ['clean', 'sanit', 'rodent'],
      letter: 'There is rodent activity in the attic: droppings, nests and tunnels through the insulation.',
      health: 'Rodents leave droppings and urine that can spread bacteria and viruses, and they often chew on wiring.' },
    { id: 'entry', label: 'Rodent entry points (eaves, gable vents, pipe and roof openings)', s: ['rodent'],
      letter: 'I found openings where rodents can get into the attic, around the eaves, gable vents, and pipe and roof openings. Until these are sealed, rodents will keep coming back, even after a cleanup.' },
    { id: 'odor', label: 'Strong urine / ammonia smell', s: ['sanit'],
      letter: 'There is a strong urine (ammonia) smell in the attic.',
      health: 'That smell comes from built-up urine, and it can make its way into your home and affect the air you breathe.' },
    { id: 'comp', label: 'Compressed, settled or walked-on insulation', s: ['top'],
      letter: 'In many areas the insulation is compressed and settled, from age and from being walked on.',
      energy: 'Compressed insulation loses much of its R-value, so it no longer keeps the heat out the way it should.' },
    { id: 'bare', label: 'Bare spots / uneven or missing insulation', s: ['top'],
      letter: 'There are bare spots and areas where the insulation is thin, uneven or missing.',
      energy: 'Bare spots let heat move straight through the ceiling, which makes some rooms hotter or colder than others and makes your system work harder.' },
    { id: 'vents', label: 'Insulation blocking the soffit vents', s: ['baffle'],
      letter: 'Insulation is blocking the soffit vents along the eaves.',
      energy: 'Blocked vents stop the attic from breathing, which traps heat and moisture up there.' },
    { id: 'hot', label: 'Attic overheating / poor ventilation', s: ['solar', 'baffle'],
      letter: 'The attic is running very hot and isn’t ventilating well.',
      energy: 'A hot attic pushes heat into your home all summer and puts extra strain on your AC.' },
    { id: 'leaks', label: 'Air leaks (top plates, pipes, wires, can lights, dirty streaks)', s: ['air'],
      letter: 'I found air leaks into the attic around the top plates, pipes, wires and light fixtures. The dark streaks in the insulation show where air is moving through.',
      energy: 'Air leaks let your cooled and heated air escape into the attic and pull dusty attic air into your home.' },
    { id: 'hatch', label: 'Attic hatch or pull-down stairs not sealed or insulated', s: ['air'],
      letter: 'The attic hatch (or pull-down stairs) isn’t sealed or insulated.',
      energy: 'An unsealed attic entrance works like an opening in your ceiling, letting conditioned air escape.' },
    { id: 'dirty', label: 'Dirty / dusty ducts or return', s: ['dclean'],
      letter: 'The ducts and the return are dirty and dusty.',
      health: 'Dirty ducts blow dust and debris through your home every time the system runs.' },
    { id: 'dead', label: 'Dead animal / heavy debris', s: ['clean', 'sanit'],
      letter: 'There is a dead animal and heavy debris in the attic.',
      health: 'A dead animal and debris bring odor, bacteria and insects, so they need to be removed and the area sanitized.' },
  ];
  const INSP_NOTES = [
    { id: 'n_roof', label: 'Roof leak / water stains', letter: 'I noticed signs of a roof leak (water stains). I recommend having a roofer take a look, because moisture can damage the wood and new insulation.' },
    { id: 'n_mold', label: 'Mold or microbial growth', letter: 'I noticed what looks like mold or microbial growth. I recommend having it checked by a mold specialist.' },
    { id: 'n_wire', label: 'Chewed or damaged wiring', letter: 'I noticed chewed or damaged wiring. Damaged wiring can be a fire risk, so I recommend having an electrician check it.' },
    { id: 'n_verm', label: 'Suspected vermiculite or asbestos', letter: 'I noticed insulation that may be vermiculite, which can contain asbestos. It should be tested before anyone disturbs it.' },
    { id: 'n_struct', label: 'Structural damage', letter: 'I noticed possible structural damage. I recommend having it checked by a qualified contractor.' },
    { id: 'n_pest', label: 'Insects or pests needing pest control', letter: 'I noticed insects or pests that should be handled by a pest control company.' },
  ];
  const INSP_ICONS = {
    paw: '<circle cx="6.5" cy="9" r="1.8"/><circle cx="10" cy="5.5" r="1.8"/><circle cx="14" cy="5.5" r="1.8"/><circle cx="17.5" cy="9" r="1.8"/><path d="M12 11c-3 0-5.5 3.5-5.5 6 0 1.5 1.2 2.5 2.7 2.5 1.2 0 1.8-.6 2.8-.6s1.6.6 2.8.6c1.5 0 2.7-1 2.7-2.5 0-2.5-2.5-6-5.5-6z"/>',
    remove: '<path d="M3 17h18M3 21h18"/><path d="M12 13V3M8 7l4-4 4 4"/>',
    clean: '<path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z"/><path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
    shield: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    wind: '<path d="M3 8h11a3 3 0 10-3-3M3 12h16a3 3 0 11-3 3M3 16h8"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5M3 16l9 5 9-5"/>',
    pipe: '<path d="M3 9h10a4 4 0 014 4v8M3 15h7a1 1 0 011 1v5"/><path d="M3 7v10"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };
  const inspIcon = (k, size) => '<svg width="' + (size || 30) + '" height="' + (size || 30) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (INSP_ICONS[k] || INSP_ICONS.plus) + '</svg>';
  const CAM_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const CHECK_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';

  // The service list with your own wording, pictures and services (Settings → Inspection services) applied.
  function inspCatalog() {
    let c = {};
    try { c = JSON.parse((S.settings && S.settings.inspCatalog) || '{}') || {}; } catch (e) { c = {}; }
    c.items = c.items || {}; c.custom = Array.isArray(c.custom) ? c.custom : []; c.hidden = Array.isArray(c.hidden) ? c.hidden : []; c.pics = c.pics || {};
    return c;
  }
  function inspLists(includeHidden) {
    const cat = inspCatalog();
    const over = (x) => Object.assign({}, x, cat.items[x.id] || {}, { pic: cat.pics[x.id] || '', hidden: cat.hidden.indexOf(x.id) >= 0 });
    const services = INSP_SERVICES.map(over).concat(cat.custom.map((x) => Object.assign({ icon: 'plus', own: true }, x, { pic: cat.pics[x.id] || '', hidden: cat.hidden.indexOf(x.id) >= 0 })));
    const findings = INSP_FINDINGS.map(over);
    const notes = INSP_NOTES.map(over);
    return { services: includeHidden ? services : services.filter((x) => !x.hidden), findings: includeHidden ? findings : findings.filter((x) => !x.hidden), notes, cat };
  }

  // "Write it for me": the proposal letter (Your part) from what was saved at the inspection —
  // what I found, why it matters (energy, health), other things noticed, and what we recommend. Plain text you can edit.
  function inspLetter(c, insp) {
    insp = insp && typeof insp === 'object' ? insp : {};
    const L = inspLists(true);
    const found = insp.found || {}, noted = insp.notes || {}, on = insp.on || {}, sel = insp.sel || {};
    const first = firstName(c) || 'there';
    const list = (a) => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || '';
    const animals = list([].concat((sel.excl || {}).animal || []).filter((x) => x && x !== 'Other').map((x) => x.toLowerCase()));
    // "-" means the line was left empty on purpose in Settings.
    const sentence = (t) => { t = String(t || '').trim().replace(/\s+/g, ' '); if (!t || t === '-') return ''; t = t.charAt(0).toUpperCase() + t.slice(1); return /[.!?]$/.test(t) ? t : t + '.'; };
    const fill = (t, s) => {
      s = s || {};
      const types = [].concat(s.type || []).filter(Boolean).map((x) => x.toLowerCase());
      return String(t || '').replace(/\{animal\}/g, animals ? ' (' + animals + ')' : '').replace(/\{size\}/g, '')
        .replace(/\{type\}/g, (m, i, all) => (/\{type\}insulation/.test(all) ? (types.length ? list(types) + ' ' : '') : (list(types) || 'fiberglass').replace(/^blown /, '')))
        .replace(/\{r\}/g, s.r || 'R-49').replace(/\{qty\}/g, s.qty || '1').replace(/\{act\}/g, (s.act || 'Repair').toLowerCase()).replace(/\{ducts\}/g, ductsText(s.n)).replace(/\{ductcount\}/g, ductCount(s.n));
    };
    const fs = L.findings.filter((x) => found[x.id]);
    const ns = L.notes.filter((x) => noted[x.id]);
    const extra = sentence(insp.extra);
    const recs = L.services.concat((insp.custom || []).map((x) => Object.assign({ own: true }, x))).filter((v) => on[v.id]).map((v) => {
      const s = sel[v.id] || {};
      const tpl = v.id === 'excl' && s.method === 'Seal only' ? (v.rec2 || v.rec) : v.rec;
      if (tpl) return sentence(fill(tpl, s));
      const sc = String(fill(v.scope || '', s)).trim();
      return sentence(v.name + (sc && sc !== v.name ? ': ' + sc.charAt(0).toLowerCase() + sc.slice(1) : ''));
    });
    if (!fs.length && !ns.length && !extra && !recs.length) return '';
    const out = ['Hi ' + first + ',', 'Thank you for letting me inspect your attic. Here is what I found, why it matters, and what I recommend to fix it.'];
    if (fs.length || extra) { out.push('What I Found'); fs.forEach((x) => out.push(sentence(fill(x.letter || x.label)))); if (extra) out.push(extra); }
    const en = fs.map((x) => sentence(x.energy)).filter(Boolean), he = fs.map((x) => sentence(x.health)).filter(Boolean);
    if (en.length || he.length) {
      out.push('Why It Matters');
      if (en.length) out.push('Energy and comfort: ' + en.join(' '));
      if (he.length) out.push('Health and safety: ' + he.join(' '));
    }
    if (ns.length) { out.push('Other Things I Noticed'); ns.forEach((x) => out.push(sentence(x.letter || x.label))); }
    if (recs.length) {
      out.push('My Recommendation');
      out.push('Here is what I recommend:\n' + recs.map((t, i) => (i + 1) + '. ' + t).join('\n'));
      out.push('Once this work is done, your attic will be in good shape again, helping keep your home healthy, comfortable and energy efficient. You will find the price below.');
    }
    return out.join('\n\n');
  }

  // On-phone storage (IndexedDB): the waiting saves and photos, and copies of the service pictures.
  const idb = (() => {
    let p;
    const open = () => p || (p = new Promise((ok, bad) => {
      const r = indexedDB.open('atticsafe-crm', 1);
      r.onupgradeneeded = () => { const db = r.result; ['queue', 'pics'].forEach((n) => { if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'id' }); }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
    }));
    const tx = async (store, mode, fn) => { const db = await open(); return new Promise((ok, bad) => { const t = db.transaction(store, mode); const req = fn(t.objectStore(store)); t.oncomplete = () => ok(req ? req.result : undefined); t.onerror = () => bad(t.error); }); };
    return { put: (st, v) => tx(st, 'readwrite', (s) => s.put(v)), del: (st, k) => tx(st, 'readwrite', (s) => s.delete(k)), get: (st, k) => tx(st, 'readonly', (s) => s.get(k)), all: (st) => tx(st, 'readonly', (s) => s.getAll()) };
  })();

  /* ---- the waiting line: saves and photos go up when there's signal ---- */
  S.net = { online: navigator.onLine, waiting: 0, busy: false, failed: '' };
  async function queueCount() { try { S.net.waiting = (await idb.all('queue')).length; } catch (e) { S.net.waiting = 0; } drawNet(); return S.net.waiting; }
  function drawNet() {
    const el = $('#insp-net'); if (!el) return;
    const n = S.net.waiting;
    const off = !S.net.online;
    el.className = 'insp-net ' + (off ? 'off' : n ? 'busy' : 'on');
    el.textContent = off ? 'Offline' + (n ? ' · ' + n + ' waiting' : '') : n ? (S.net.busy ? 'Sending ' + n + '…' : n + ' waiting') : 'Online';
    el.title = off ? 'No signal: everything is saved on this phone and goes up by itself later.' : '';
  }
  async function enqueue(item) { await idb.put('queue', Object.assign({ createdAt: Date.now(), tries: 0 }, item)); await queueCount(); pumpQueue(); }
  let pumping = null;
  function pumpQueue() {
    if (pumping) return pumping;
    pumping = (async () => {
      S.net.busy = true; drawNet();
      try {
        const items = (await idb.all('queue')).sort((a, b) => (a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === 'save' ? -1 : 1));
        for (const it of items) {
          try {
            if (it.kind === 'save') {
              const out = await api('saveInspection', it.data);
              const j = S.jobs.find((x) => x.id === it.data.jobId); if (j && out.job) { Object.assign(j, out.job); saveCache(); }
            } else if (it.kind === 'photo') {
              const j = S.jobs.find((x) => x.id === it.jobId);
              if (!j) { await idb.del('queue', it.id); continue; }
              const pid = j.photoJobId || await ensurePhotoLink(j, true);
              await papi('upload', { jobId: pid, clientId: it.id, takenAt: it.takenAt, mime: 'image/jpeg', note: it.note || '', stage: 'before', retry: it.tries > 0, data: it.data, thumb: it.thumb, view: it.view }, 120000);
              delete S.photos[pid];
            }
            await idb.del('queue', it.id);
            S.net.online = true;
          } catch (e) {
            if (e.code === 'network' || /No connection|slow right now/.test(e.message || '')) { S.net.online = false; break; } // no signal: try again later
            it.tries = (it.tries || 0) + 1; it.error = e.message; await idb.put('queue', it);
            if (it.tries >= 3 && !S.net.failed) { S.net.failed = e.message; toast('Could not send something from the inspection: ' + e.message, { bad: true }); }
          }
          await queueCount();
        }
      } catch (e) { /* storage not available */ }
      S.net.busy = false; await queueCount();
      pumping = null;
    })();
    return pumping;
  }
  window.addEventListener('online', () => { S.net.online = true; drawNet(); pumpQueue(); });
  window.addEventListener('offline', () => { S.net.online = false; drawNet(); });
  setInterval(() => { if (S.net.waiting && !pumping) { S.net.online = navigator.onLine; pumpQueue(); } }, 30000);
  setTimeout(() => { queueCount().then((n) => { if (n && S.pin) pumpQueue(); }); }, 2500);

  /* ---- service pictures: kept on the phone so they show with no signal ---- */
  S.picMem = S.picMem || {};
  async function loadPics(ids) {
    ids = ids.filter((id) => id && !S.picMem[id]);
    if (!ids.length) return;
    const missing = [];
    for (const id of ids) { try { const r = await idb.get('pics', id); if (r && r.data) S.picMem[id] = r.data; else missing.push(id); } catch (e) { missing.push(id); } }
    if (missing.length && navigator.onLine) {
      try {
        for (let i = 0; i < missing.length; i += 10) {
          const out = await api('inspPictures', { ids: missing.slice(i, i + 10) });
          for (const id of Object.keys(out.pictures || {})) { S.picMem[id] = out.pictures[id]; idb.put('pics', { id, data: out.pictures[id] }).catch(() => {}); }
        }
      } catch (e) { /* show the drawings */ }
    }
    $$('img[data-pic]').forEach((img) => { const d = S.picMem[img.dataset.pic]; if (d && !img.src) { img.src = d; img.hidden = false; } });
  }
  const picHtml = (item, size) => '<div class="ip-pic" style="width:' + size + 'px;height:' + size + 'px">' + inspIcon(item.icon || 'plus', Math.round(size * 0.54)) +
    (item.pic ? '<img data-pic="' + esc(item.pic) + '" alt=""' + (S.picMem[item.pic] ? ' src="' + S.picMem[item.pic] + '"' : ' hidden') + '>' : '') + '</div>';

  /* ---- the inspection itself (kept on the phone as you go) ---- */
  const draftKey = (jid) => 'crm.insp.' + jid;
  function loadDraft(j) {
    try { const d = JSON.parse(localStorage.getItem(draftKey(j.id)) || 'null'); if (d) return d; } catch (e) { /* new */ }
    const prev = j.inspection && typeof j.inspection === 'object' ? j.inspection : {};
    return { jobId: j.id, customerId: j.customerId, step: 1, found: prev.found || {}, notes: prev.notes || {}, on: prev.on || {}, sel: prev.sel || {},
      sqft: prev.sqft || '', custom: prev.custom || [], scope: j.scope || '', scopeEdited: !!j.scope, genScope: '', price: j.price ? String(j.price) : '',
      pct: prev.pct != null ? String(prev.pct) : '10', priv: '', photos: prev.photos || {}, picked: prev.picked || {}, extra: prev.extra || '', jobDate: j.jobDate || '', endDate: j.endDate || '', startedAt: Date.now() };
  }
  const saveDraft = (d) => { try { localStorage.setItem(draftKey(d.jobId), JSON.stringify(d)); } catch (e) { /* phone storage full */ } };
  const numOf = (v) => Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || 0;
  // {ducts}: "6 damaged ducts", "1 damaged duct", or "damaged ductwork" when no number was typed.
  const ductsText = (n) => { n = Math.round(numOf(n)); return n > 0 ? n + ' damaged duct' + (n === 1 ? '' : 's') : 'damaged ductwork'; };
  // {ductcount}: " (8 ducts)" for duct cleaning, or nothing when no number was typed.
  const ductCount = (n) => { n = Math.round(numOf(n)); return n > 0 ? ' (' + n + ' duct' + (n === 1 ? '' : 's') + ')' : ''; };
  function inspScopeText(d, services) {
    const size = numOf(d.sqft) ? ' (approx. ' + numOf(d.sqft).toLocaleString('en-US') + ' sq ft)' : '';
    const lines = [];
    services.concat(d.custom.map((x) => Object.assign({ own: true }, x))).forEach((v) => {
      if (!d.on[v.id]) return;
      const sel = d.sel[v.id] || {};
      const types = [].concat(sel.type || []).filter(Boolean).map((x) => x.toLowerCase());
      const typeList = types.length > 1 ? types.slice(0, -1).join(', ') + ' and ' + types[types.length - 1] : types[0] || '';
      // Animals: several can be picked (older inspections saved just one).
      const animals = [].concat(sel.animal || []).filter(Boolean).map((x) => x.toLowerCase());
      const animalList = animals.length > 1 ? animals.slice(0, -1).join(', ') + ' and ' + animals[animals.length - 1] : animals[0] || '';
      let tpl = v.id === 'excl' && sel.method === 'Seal only' ? (v.scope2 || v.scope) : v.scope;
      const typeTxt = v.id === 'remove' ? (typeList ? typeList + ' ' : '') : (typeList || 'fiberglass').replace(/^blown /, '');
      tpl = String(tpl || v.name || '')
        .replace(/\{type\}/g, typeTxt).replace(/\{r\}/g, sel.r || 'R-49').replace(/\{size\}/g, size).replace(/\{qty\}/g, sel.qty || '1')
        .replace(/\{act\}/g, sel.act || 'Repair').replace(/\{animal\}/g, animalList ? ' (' + animalList + ')' : '').replace(/\{ducts\}/g, ductsText(sel.n)).replace(/\{ductcount\}/g, ductCount(sel.n));
      lines.push(tpl);
    });
    return lines.map((t, i) => (i + 1) + '. ' + t).join('\n');
  }

  function renderInspectList() {
    S.inspecting = false;
    const today = todayStr();
    const open = (j) => ['lead', 'inspection', 'proposal'].indexOf(j.stage) >= 0;
    const todays = S.jobs.filter((j) => (j.inspectionAt || '').slice(0, 10) === today && j.stage !== 'lost').sort((a, b) => (a.inspectionAt < b.inspectionAt ? -1 : 1));
    const q = (S.inspQ || '').toLowerCase();
    const others = S.jobs.filter((j) => open(j) && todays.indexOf(j) < 0).map((j) => ({ j, c: custById(j.customerId) })).filter((x) => x.c && (!q || (x.c.name + ' ' + (x.c.address || '') + ' ' + (x.c.phone || '')).toLowerCase().indexOf(q) >= 0))
      .sort((a, b) => ((b.j.inspectionAt || b.j.updatedAt || '') > (a.j.inspectionAt || a.j.updatedAt || '') ? 1 : -1)).slice(0, 30);
    const row = (j, c, time) => '<a class="ip-cust" href="#/inspect/' + esc(j.id) + '"><span class="ip-time">' + esc(time) + '</span><span class="ip-cust-txt"><b>' + esc(c.name) + '</b><span>' + esc(c.address || '') + '</span>' +
      (localStorage.getItem(draftKey(j.id)) ? '<span class="ip-resume">In progress — tap to continue</span>' : '') + '</span></a>';
    app.innerHTML = inspHeader({ title: 'Inspection', label: 'AtticSafe', back: '#/board', backLabel: 'CRM' }) +
      '<main class="ip-body">' +
      '<h2 class="ip-h">Today’s inspections</h2>' +
      (todays.length ? todays.map((j) => { const c = custById(j.customerId); return c ? row(j, c, inspShort(j) || 'Today') : ''; }).join('') : '<p class="muted">No inspections booked for today.</p>') +
      '<h2 class="ip-h" style="margin-top:22px">Other open customers</h2>' +
      '<input class="ip-search" id="ip-q" type="search" placeholder="Search name, address, phone" aria-label="Search customers" value="' + esc(S.inspQ || '') + '">' +
      '<div id="ip-others">' + others.map((x) => row(x.j, x.c, x.j.inspectionAt ? new Date(parseLocal(x.j.inspectionAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—')).join('') + '</div>' +
      '</main>';
    bindInspHeader();
    const qi = $('#ip-q');
    qi.oninput = () => { S.inspQ = qi.value; const pos = qi.selectionStart; renderInspectList(); const n = $('#ip-q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } };
  }

  function inspHeader(o) {
    return '<header class="ip-top">' +
      '<div class="ip-top-row">' +
        (o.backAction ? '<button type="button" class="ip-back" id="ip-back" aria-label="Back">' : '<a class="ip-back" href="' + esc(o.back || '#/inspect') + '" aria-label="' + esc(o.backLabel || 'Back') + '">') +
          '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>' +
        (o.backAction ? '</button>' : '</a>') +
        '<div class="ip-titles"><div class="ip-label">' + esc(o.label || '') + '</div><h1>' + esc(o.title) + '</h1></div>' +
        '<span class="insp-net" id="insp-net"></span>' +
      '</div>' +
      (o.cust ? '<div class="ip-cust-line">' + esc(o.cust.name) + (o.cust.address ? ' · ' + esc(o.cust.address) : '') + '</div>' : '') +
      (o.step ? '<div class="ip-steps">' + [1, 2, 3].map((n) => '<span class="' + (n <= o.step ? 'on' : '') + '"></span>').join('') + '</div>' : '') +
      '</header>';
  }
  function bindInspHeader() { drawNet(); queueCount(); }

  function renderInspect(jid) {
    const j = S.jobs.find((x) => x.id === jid);
    const c = j && custById(j.customerId);
    if (!j || !c) { location.hash = '#/inspect'; return; }
    S.inspecting = true;
    const d = loadDraft(j);
    const L = inspLists(false);
    const keepY = S.inspKeepY; S.inspKeepY = null;
    // Every change starts from the latest saved copy (a photo can finish in the background while you keep tapping).
    const set = (fn, opts) => {
      const cur = loadDraft(j); fn(cur); saveDraft(cur);
      if (location.hash !== '#/inspect/' + jid) return; // you left this screen meanwhile
      S.inspKeepY = opts && opts.top ? null : window.scrollY; renderInspect(jid);
    };
    const titles = { 1: 'What we found', 2: 'Recommended services', 3: 'Scope & price' };
    let body = '', foot = '';

    if (d.step === 1) {
      const findRow = (f, kind) => {
        const on = kind === 'note' ? !!d.notes[f.id] : !!d.found[f.id];
        const n = (d.photos[f.id] || 0) + ((d.picked || {})[f.id] || []).length;
        return '<div class="ip-find' + (on ? ' on' : '') + '">' +
          '<button type="button" class="ip-find-main" data-' + kind + '="' + esc(f.id) + '" aria-pressed="' + on + '"><span class="ip-box">' + (on ? CHECK_ICON : '') + '</span>' +
            (f.pic ? picHtml(f, 40) : '') + '<span class="ip-find-txt">' + esc(f.label) + (n ? '<span class="ip-photos">' + n + ' photo' + (n > 1 ? 's' : '') + '</span>' : '') + '</span></button>' +
          // No "capture": the phone asks Camera or Photos each time, and several photos can be picked at once.
          '<button type="button" class="ip-cam" data-cam="' + esc(f.id) + '" aria-label="Add photos: ' + esc(f.label) + '">' + CAM_ICON + '</button>' +
          '<input type="file" accept="image/*" multiple data-photo="' + esc(f.id) + '" data-label="' + esc(f.label) + '" hidden>' +
        '</div>';
      };
      body = '<p class="ip-intro">Tap what you see. The matching services get checked for you on the next screen. Photos are saved as <b>Before</b> photos.</p>' +
        L.findings.map((f) => findRow(f, 'find')).join('') +
        '<h2 class="ip-h" style="margin-top:20px">Note only <span class="muted small">(goes on record, never in the scope)</span></h2>' +
        L.notes.map((f) => findRow(f, 'note')).join('') +
        '<label class="f ip-extra"><span>Anything else you noticed <span class="hint">goes into the proposal letter the way you write it</span></span>' +
          '<textarea id="ip-extra" rows="3" placeholder="e.g. The insulation is very old and already turning into dust.">' + esc(d.extra || '') + '</textarea></label>';
      foot = '<button type="button" class="ip-next" id="ip-next">Next: services</button>';
    } else if (d.step === 2) {
      const all = L.services.concat(d.custom.map((x) => Object.assign({ icon: 'plus', own: true, line: '' }, x)));
      body = '<label class="ip-size"><span>Attic size</span><input id="ip-sqft" inputmode="numeric" placeholder="1,800" value="' + esc(d.sqft) + '" autocomplete="off"><span class="muted">sq ft</span></label>' +
        all.map((v) => {
          const on = !!d.on[v.id];
          const sel = d.sel[v.id] || {};
          return '<div class="ip-svc' + (on ? ' on' : '') + '">' +
            '<button type="button" class="ip-svc-main" data-svc="' + esc(v.id) + '" aria-pressed="' + on + '">' + picHtml(v, 64) +
              '<span class="ip-svc-txt"><b>' + esc(v.name) + '</b>' + (v.line ? '<span>' + esc(v.line) + '</span>' : '') + '</span><span class="ip-box big">' + (on ? CHECK_ICON : '') + '</span></button>' +
            (on && v.opts ? '<div class="ip-opts">' + v.opts.map((o) => o.num
              ? '<div class="ip-opt"><label class="ip-opt-l" for="ipn-' + esc(v.id + '-' + o.k) + '">' + esc(o.label) + '</label><input class="ip-num" id="ipn-' + esc(v.id + '-' + o.k) + '" type="number" inputmode="numeric" min="1" max="999" step="1" placeholder="e.g. 6" data-num="' + esc(v.id + '|' + o.k) + '" value="' + esc(sel[o.k] || '') + '" autocomplete="off"></div>'
              : '<div class="ip-opt"><div class="ip-opt-l">' + esc(o.label) + '</div><div class="ip-chips">' +
              o.c.map((ch) => { const cur = sel[o.k]; const picked = o.multi ? [].concat(cur || []).indexOf(ch) >= 0 : cur === ch;
                return '<button type="button" class="ip-chip' + (picked ? ' on' : '') + '" aria-pressed="' + picked + '" data-opt="' + esc(v.id + '|' + o.k + '|' + ch + '|' + (o.multi ? 1 : 0)) + '">' + esc(ch) + '</button>'; }).join('') +
              '</div></div>').join('') + '</div>' : '') +
          '</div>';
        }).join('') +
        '<button type="button" class="ip-add" id="ip-add">+ Add my own service</button>';
      foot = '<button type="button" class="ip-next" id="ip-next">Next: scope &amp; price</button>';
    } else {
      const gen = inspScopeText(d, L.services);
      if (!d.scopeEdited || !d.scope) { d.scope = gen; d.scopeEdited = false; }
      d.genScope = gen; saveDraft(d);
      const noted = INSP_NOTES.filter((n) => d.notes[n.id]).map((n) => n.label);
      body = '<section class="ip-card"><div class="row"><h2 class="ip-h" style="margin:0">Scope of work</h2><span class="spacer"></span>' +
          (d.scopeEdited && d.scope !== gen ? '<button type="button" class="btn link" id="ip-regen">Rebuild from services</button>' : '') + '</div>' +
          '<textarea id="ip-scope" rows="' + Math.max(5, d.scope.split('\n').length + 2) + '" aria-label="Scope of work">' + esc(d.scope) + '</textarea>' +
          '<div class="muted small">You can change this text. It goes into the job, the proposal and the service agreement.</div></section>' +
        (noted.length ? '<div class="ip-noted">Noted conditions (not in the scope): ' + esc(noted.join(', ')) + '</div>' : '') +
        '<section class="ip-card">' +
          '<label class="ip-money"><span class="big">Total price</span><input id="ip-price" inputmode="decimal" placeholder="$0" value="' + esc(d.price) + '" autocomplete="off"></label>' +
          '<label class="ip-money"><span>Deposit</span><input id="ip-pct" class="pct" inputmode="decimal" value="' + esc(d.pct) + '" autocomplete="off" aria-label="Deposit percent"><span class="muted">%</span><b id="ip-dep"></b></label>' +
          '<div class="ip-money total"><span>Balance at completion</span><b id="ip-bal"></b></div>' +
        '</section>' +
        // Expected start / completion: they go on the service agreement (so it doesn't say "not scheduled yet").
        '<section class="ip-card"><h2 class="ip-h" style="margin:0">Schedule <span class="muted small" style="font-weight:400">— goes on the service agreement</span></h2>' +
          '<div class="ip-dates">' +
            '<label class="f">Expected start<input id="ip-start" type="date" value="' + esc(d.jobDate == null ? (j.jobDate || '') : d.jobDate) + '"></label>' +
            '<label class="f">Expected completion<input id="ip-finish" type="date" value="' + esc(d.endDate == null ? (j.endDate || '') : d.endDate) + '"></label>' +
          '</div></section>' +
        '<label class="f"><span>Private note <span class="hint">only you see it — goes on the timeline</span></span><textarea id="ip-priv" rows="2" placeholder="e.g. Dog in the backyard, needs the 12 ft ladder">' + esc(d.priv) + '</textarea></label>';
      foot = '<button type="button" class="ip-next" id="ip-sign">Sign now on this phone</button>' +
        '<div class="ip-foot2"><button type="button" class="btn navy-outline" id="ip-sendag">Send agreement to sign</button><button type="button" class="btn navy-outline" id="ip-prop">Send proposal</button></div>' +
        '<button type="button" class="ip-save-link" id="ip-save">Save to CRM only</button>';
    }

    app.innerHTML = inspHeader({ title: titles[d.step], label: 'Step ' + d.step + ' of 3', backAction: true, cust: c, step: d.step }) +
      '<main class="ip-body">' + body + '</main><footer class="ip-foot">' + foot + '</footer>';
    bindInspHeader();
    if (keepY != null) window.scrollTo(0, keepY); else window.scrollTo(0, 0);
    loadPics([].concat(L.services, L.findings).map((x) => x.pic).filter(Boolean));

    $('#ip-back').onclick = () => { if (d.step > 1) set((x) => { x.step--; }, { top: true }); else location.hash = '#/inspect'; };
    const next = $('#ip-next');
    if (next) next.onclick = () => set((x) => { x.step++; }, { top: true });

    if (d.step === 1) {
      $('#ip-extra').oninput = (e) => { const cur = loadDraft(j); cur.extra = e.target.value; saveDraft(cur); };
      $$('[data-find]').forEach((b) => { b.onclick = () => set((x) => { const id = b.dataset.find; const f = INSP_FINDINGS.find((y) => y.id === id); x.found[id] = !x.found[id]; if (x.found[id] && f) f.s.forEach((s) => { x.on[s] = true; }); }); });
      $$('[data-note]').forEach((b) => { b.onclick = () => set((x) => { x.notes[b.dataset.note] = !x.notes[b.dataset.note]; }); });
      // Marks the finding (or note) as found once it has a photo.
      const markFound = (x, id) => { if (INSP_NOTES.some((n) => n.id === id)) x.notes[id] = true; else if (!x.found[id]) { x.found[id] = true; const fd = INSP_FINDINGS.find((y) => y.id === id); if (fd) fd.s.forEach((s) => { x.on[s] = true; }); } };
      // The camera icon: take a photo / pick from this phone, or pick photos already taken in the photo app.
      $$('[data-cam]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.cam, inp = $('input[data-photo="' + id + '"]'), label = inp.dataset.label;
          const have = ((loadDraft(j).picked || {})[id] || []).length;
          const m = openModal('Photos: ' + label, '<div class="ip-choose">' +
            '<button type="button" class="ip-ch" id="ipc-phone">' + CAM_ICON + '<span><b>Take a photo or choose from this phone</b><span>Camera or camera roll</span></span></button>' +
            '<button type="button" class="ip-ch" id="ipc-job"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h6l2 2h10v10H3z"/></svg><span><b>From this job’s photos</b><span>Taken in the photo app — not on your phone' + (have ? ' · ' + have + ' picked' : '') + '</span></span></button></div>');
          $('#ipc-phone', m).onclick = () => { closeModal(); inp.click(); };
          $('#ipc-job', m).onclick = async () => {
            closeModal();
            const pre = (loadDraft(j).picked || {})[id] || [];
            const got = await pickJobPhotos(j, { title: 'Photos for: ' + label, pre, allowNone: pre.length > 0,
              okText: (n) => n ? 'Attach ' + n + ' photo' + (n === 1 ? '' : 's') : (pre.length ? 'Remove the picked photos' : 'Pick photos above') });
            if (!got) return;
            set((x) => { x.picked = x.picked || {}; x.picked[id] = got.map((p) => p.id); if (got.length) markFound(x, id); });
            toast(got.length ? got.length + ' photo' + (got.length === 1 ? '' : 's') + ' attached' : 'Picked photos removed');
          };
        };
      });
      $$('input[data-photo]').forEach((inp) => {
        inp.onchange = async () => {
          const files = Array.from(inp.files || []); inp.value = '';
          for (const f of files) {
            try {
              const { img, url } = await loadImage(f);
              const big = drawScaled(img, img.naturalWidth, img.naturalHeight, 1600); URL.revokeObjectURL(url);
              const blob = await canvasToBlob(big, 'image/jpeg', 0.8); const pv = await makePreviews(big); big.width = big.height = 0;
              await enqueue({ id: 'ip' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), kind: 'photo', jobId: j.id, note: inp.dataset.label, takenAt: Date.now(),
                data: await blobToBase64(blob), thumb: await blobToBase64(pv.thumb), view: await blobToBase64(pv.view) });
              set((x) => { x.photos[inp.dataset.photo] = (x.photos[inp.dataset.photo] || 0) + 1; markFound(x, inp.dataset.photo); });
              toast(S.net.online ? 'Photo saved' : 'Photo saved on the phone — it uploads when there’s signal');
            } catch (e) { toast('That photo could not be read: ' + e.message, { bad: true }); }
          }
        };
      });
    } else if (d.step === 2) {
      $('#ip-sqft').oninput = (e) => { d.sqft = e.target.value; saveDraft(d); };
      // Number boxes (how many ducts): saved as you type, no re-draw so the keyboard stays open.
      $$('[data-num]').forEach((inp) => { inp.oninput = () => { const [id, k] = inp.dataset.num.split('|'); const n = Math.round(numOf(inp.value)); d.sel[id] = d.sel[id] || {}; d.sel[id][k] = n > 0 ? String(Math.min(n, 999)) : ''; saveDraft(d); }; });
      $$('[data-svc]').forEach((b) => { b.onclick = () => set((x) => { x.on[b.dataset.svc] = !x.on[b.dataset.svc]; }); });
      $$('[data-opt]').forEach((b) => { b.onclick = () => set((x) => {
        const [id, k, ch, multi] = b.dataset.opt.split('|');
        const sel = x.sel[id] = x.sel[id] || {};
        if (multi === '1') { const cur = [].concat(sel[k] || []); sel[k] = cur.indexOf(ch) >= 0 ? cur.filter((y) => y !== ch) : cur.concat([ch]); }
        else sel[k] = sel[k] === ch ? '' : ch;
      }); });
      $('#ip-add').onclick = () => {
        const m = openModal('Add my own service', '<form id="ipaform"><label class="f">Name<input name="name" required autocomplete="off" placeholder="e.g. Gutter guard"></label>' +
          '<label class="f" style="margin-top:10px">Wording in the scope<textarea name="scope" rows="3" placeholder="e.g. Install gutter guards on the front gutters."></textarea></label>' +
          '<label class="check" style="margin-top:10px"><input type="checkbox" name="keep"><span>Also add it to my service list for next time</span></label>' +
          '<p class="err" id="ipaerr"></p><div class="row"><button class="btn primary">Add</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
        const f = $('#ipaform', m);
        f.onsubmit = (e) => {
          e.preventDefault();
          const name = f.name.value.trim(); if (!name) { $('#ipaerr', m).textContent = 'Give it a name.'; return; }
          const svc = { id: 'own' + Date.now().toString(36), name, scope: f.scope.value.trim() || name };
          if (f.keep.checked) {
            const cat = inspCatalog(); cat.custom.push(Object.assign({ line: '' }, svc));
            api('saveInspCatalog', { catalog: cat }).then((out) => { S.settings.inspCatalog = JSON.stringify(out.catalog); saveCache(); }).catch((err) => toast('Not added to the list: ' + err.message, { bad: true }));
          }
          closeModal();
          set((x) => { x.custom.push(svc); x.on[svc.id] = true; });
        };
      };
    } else {
      const sc = $('#ip-scope');
      const grow = () => { sc.style.height = 'auto'; sc.style.height = (sc.scrollHeight + 4) + 'px'; };
      grow();
      sc.oninput = () => { d.scope = sc.value; d.scopeEdited = sc.value !== d.genScope; saveDraft(d); grow(); };
      const rg = $('#ip-regen'); if (rg) rg.onclick = () => set((x) => { x.scope = x.genScope; x.scopeEdited = false; });
      const calc = () => {
        const p = numOf(d.price), pct = numOf(d.pct), dep = Math.round(p * pct) / 100;
        $('#ip-dep').textContent = p ? money(dep) : '—'; $('#ip-bal').textContent = p ? money(Math.round((p - dep) * 100) / 100) : '—';
        return { p, dep };
      };
      calc();
      $('#ip-price').oninput = (e) => { d.price = e.target.value; saveDraft(d); calc(); };
      $('#ip-pct').oninput = (e) => { d.pct = e.target.value; saveDraft(d); calc(); };
      $('#ip-priv').oninput = (e) => { d.priv = e.target.value; saveDraft(d); };
      if (d.jobDate == null) d.jobDate = j.jobDate || '';
      if (d.endDate == null) d.endDate = j.endDate || '';
      $('#ip-start').onchange = (e) => {
        d.jobDate = e.target.value;
        // A one-day job is the usual case: completion starts as the same day (change it if it's longer).
        if (d.jobDate && (!d.endDate || d.endDate < d.jobDate)) { d.endDate = d.jobDate; $('#ip-finish').value = d.endDate; }
        saveDraft(d);
      };
      $('#ip-finish').onchange = (e) => { d.endDate = e.target.value; saveDraft(d); };
      const datesOk = () => {
        if (d.jobDate && d.endDate && d.endDate < d.jobDate) { toast('Expected completion is before the expected start.', { bad: true }); $('#ip-finish').focus(); return false; }
        return true;
      };
      const payload = () => {
        const { p, dep } = calc();
        const found = INSP_FINDINGS.filter((f) => d.found[f.id]).map((f) => f.label);
        const noted = INSP_NOTES.filter((n) => d.notes[n.id]).map((n) => n.label);
        const svcs = L.services.concat(d.custom).filter((v) => d.on[v.id]).map((v) => v.name);
        const summary = 'Inspection' + (found.length ? '\nFound: ' + found.join('; ') : '') + (svcs.length ? '\nServices: ' + svcs.join(', ') : '') +
          (noted.length ? '\nNoted conditions (not in scope): ' + noted.join(', ') : '') + (String(d.extra || '').trim() ? '\nAlso noticed: ' + String(d.extra).trim() : '') + (p ? '\nPrice: ' + money(p) + ' (deposit ' + money(dep) + ')' : '') +
          (d.jobDate ? '\nExpected: ' + fmtDate(d.jobDate) + (d.endDate && d.endDate !== d.jobDate ? ' – ' + fmtDate(d.endDate) : '') : '') + (d.priv.trim() ? '\nPrivate note: ' + d.priv.trim() : '');
        return { customerId: c.id, jobId: j.id, clientId: 'ins' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          inspection: { found: d.found, notes: d.notes, on: d.on, sel: d.sel, sqft: d.sqft, custom: d.custom, pct: numOf(d.pct), photos: d.photos, picked: d.picked || {}, extra: String(d.extra || '').slice(0, 2000) },
          scope: d.scope, price: p ? String(p) : '', deposit: p ? String(dep) : '', jobDate: d.jobDate || '', endDate: d.endDate || '', summary };
      };
      // Save: straight away when there's signal, otherwise it waits on the phone and goes up later.
      const saveIt = async (needNow) => {
        const data = payload();
        Object.assign(j, { scope: data.scope, price: data.price, deposit: data.deposit, jobDate: data.jobDate, endDate: data.endDate }); saveCache();
        try {
          const out = await api('saveInspection', data);
          Object.assign(j, out.job); saveCache(); delete S.activity[c.id];
          syncSchedule(j); // an agreement already waiting for a signature gets the new date
          d.priv = ''; saveDraft(d); return true;
        } catch (e) {
          if (e.code !== 'network') throw e;
          await enqueue({ id: data.clientId, kind: 'save', data });
          d.priv = ''; saveDraft(d);
          if (needNow) throw new Error('No signal right now. The inspection is saved on this phone and goes to the CRM by itself — try again when there’s signal.');
          return false;
        }
      };
      const busy = (b, txt) => { const old = b.textContent; $$('.ip-foot button').forEach((x) => { x.disabled = true; }); b.textContent = txt; return () => { $$('.ip-foot button').forEach((x) => { x.disabled = false; }); b.textContent = old; }; };
      $('#ip-save').onclick = async (e) => {
        if (!datesOk()) return;
        const done = busy(e.currentTarget, 'Saving…');
        try { const now = await saveIt(false); toast(now ? 'Saved to the CRM' : 'Saved on the phone — it goes to the CRM when there’s signal'); }
        catch (err) { toast(err.message, { bad: true }); }
        finally { done(); }
      };
      $('#ip-prop').onclick = async (e) => {
        if (!numOf(d.price)) { toast('Enter the total price first.', { bad: true }); $('#ip-price').focus(); return; }
        if (!datesOk()) return;
        const done = busy(e.currentTarget, 'Saving…');
        try {
          await saveIt(true);
          await pumpQueue(); // inspection photos go up first, so the proposal can show them
          const left = (await idb.all('queue')).filter((x) => x.kind === 'photo' && x.jobId === j.id).length;
          if (left && !confirm(left + ' photo' + (left > 1 ? 's have' : ' has') + ' not uploaded yet, so the proposal would go without ' + (left > 1 ? 'them' : 'it') + '. Continue anyway?')) { done(); return; }
          if (j.photoJobId) delete S.photos[j.photoJobId];
          localStorage.removeItem(draftKey(j.id)); S.inspecting = false;
          S.autoLetter = j.id; // the proposal opens with the letter written from this inspection
          location.hash = '#/c/' + c.id + '/j/' + j.id + '/proposal';
        } catch (err) { toast(err.message, { bad: true }); done(); }
      };
      $('#ip-sign').onclick = async (e) => {
        if (!numOf(d.price)) { toast('Enter the total price first.', { bad: true }); $('#ip-price').focus(); return; }
        if (!d.scope.trim()) { toast('The scope of work is empty.', { bad: true }); return; }
        if (!datesOk()) return;
        const btn = e.currentTarget;
        if (!(await ensureMySig())) return;
        const win = window.open('about:blank', '_blank'); // opened now, so the phone doesn't block it later
        const done = busy(btn, 'Making the agreement…');
        try {
          await saveIt(true);
          const built = await buildAgreement(c, j);
          const ag = await createSignDoc(c, j, 'agreement', built);
          noteLater(c.id, j.id, 'doc', 'Service agreement made at the inspection — signed on our phone');
          localStorage.removeItem(draftKey(j.id)); S.inspecting = false;
          if (win) win.location.href = signLinkOf(ag.id); else location.href = signLinkOf(ag.id);
          location.hash = '#/c/' + c.id + '/j/' + j.id;
        } catch (err) { if (win) win.close(); toast(err.message, { bad: true }); done(); }
      };
      // Send the service agreement to sign on the customer's own phone: emailed by the signing app, and a text if you want.
      $('#ip-sendag').onclick = async (e) => {
        const btn = e.currentTarget; // kept: the event's button is gone after the first await
        if (!numOf(d.price)) { toast('Enter the total price first.', { bad: true }); $('#ip-price').focus(); return; }
        if (!d.scope.trim()) { toast('The scope of work is empty.', { bad: true }); return; }
        if (!datesOk()) return;
        const old = j.agreementId && S.signRecs[j.agreementId];
        const oldSent = old && old.status === 'sent';
        let choice = null;
        if (c.email) {
          // The deposit shown in the window is the one on this screen (saved with the agreement).
          choice = await askSendAgreement(c, Object.assign({}, j, { deposit: String(Math.round(numOf(d.price) * numOf(d.pct)) / 100) }), oldSent ? 'The agreement sent before will stop working.' : '');
          if (!choice) return;
        } else if (!confirm('There’s no email saved for ' + c.name + '. Make the agreement and text the signing link?' + (oldSent ? '\n\nThe agreement sent before will stop working.' : ''))) return;
        if (!(await ensureMySig())) return;
        const done = busy(btn, 'Making the agreement…');
        try {
          await saveIt(true);
          const built = await buildAgreement(c, j, choice && choice.dl);
          btn.textContent = 'Sending…';
          const ag = await createSignDoc(c, j, 'agreement', built, { payAfter: !choice || choice.after, dl: choice && choice.dl });
          j.agreementId = ag.id;
          let emailed = false;
          if (c.email) { await emailAgreement(c, j, ag.id, choice && choice.pay); emailed = true; }
          noteLater(c.id, j.id, 'doc', 'Service agreement sent to sign from the inspection' + (emailed ? ' (emailed to ' + c.email + (choice && choice.pay ? ', with the deposit payment link' : '') + ')' : ''));
          localStorage.removeItem(draftKey(j.id)); S.inspecting = false;
          done();
          // Offer a text with the link too (customers often see a text before an email).
          const phone = smsNumber(c);
          const m = openModal(emailed ? 'Agreement emailed' : 'Agreement ready',
            '<p style="margin:0 0 14px">' + (emailed ? 'The service agreement was emailed to <b>' + esc(c.email) + '</b> to sign on their phone' + (choice && choice.pay ? ', with the link to pay the deposit' : '') + '.' : 'No email is saved for this customer, so text them the signing link.') + '</p>' +
            '<div class="row">' + (phone ? '<a class="btn' + (emailed ? '' : ' primary') + '" id="ipag-text" href="' + esc(smsHref(c, TEXTS.sign.make(c, j))) + '">Text the link' + (emailed ? ' too' : '') + '</a>' : '') +
            '<button type="button" class="btn' + (emailed || !phone ? ' primary' : '') + '" id="ipag-done">Done</button></div>');
          const goJob = () => { closeModal(); location.hash = '#/c/' + c.id + '/j/' + j.id; };
          $('#ipag-done', m).onclick = goJob;
          const tx = $('#ipag-text', m);
          if (tx) tx.addEventListener('click', () => { noteLater(c.id, j.id, 'doc', 'Signing link texted'); setTimeout(goJob, 300); });
        } catch (err) { toast(err.message, { bad: true }); done(); }
      };
    }
  }

  /* ---- Settings → Inspection services: pictures and wording ---- */
  function renderInspSettings() {
    S.inspecting = false;
    const L = inspLists(true);
    const row = (v, kind) => '<div class="ips-row' + (v.hidden ? ' hidden-svc' : '') + '">' + picHtml(v, 64) +
      '<div class="ips-txt"><b>' + esc(v.name || v.label) + '</b>' + (v.line ? '<span>' + esc(v.line) + '</span>' : '') + (v.hidden ? '<span class="muted small">Hidden at inspections</span>' : '') + '</div>' +
      '<div class="ips-btns">' +
        '<label class="btn small">Replace picture<input type="file" accept="image/*" data-pickey="' + esc(v.id) + '" hidden></label>' +
        (v.pic ? '<button type="button" class="btn small link" data-unpic="' + esc(v.id) + '">Back to the drawing</button>' : '') +
        '<button type="button" class="btn small link" data-edit="' + esc(kind + '|' + v.id) + '">Edit wording</button>' +
        (kind === 'svc' ? '<button type="button" class="btn small link" data-hide="' + esc(v.id) + '">' + (v.hidden ? 'Show' : 'Hide') + '</button>' : '') +
        (v.own ? '<button type="button" class="btn small link danger-link" data-del="' + esc(v.id) + '">Delete</button>' : '') +
      '</div></div>';
    const html = '<a class="back" href="#/settings">← Settings</a><h1 style="margin:0 0 4px">Inspection services</h1>' +
      '<p class="muted small" style="margin:0 0 16px">Pictures and wording used in Inspection mode. Changes show for both of you. Pictures are made smaller on the phone and kept in the company Google Drive.</p>' +
      '<section class="card" style="max-width:900px;margin-bottom:18px"><div class="row"><h2>Services</h2><span class="spacer"></span><button type="button" class="btn primary" id="ips-add">+ Add a service</button></div>' +
        L.services.map((v) => row(v, 'svc')).join('') + '</section>' +
      '<section class="card" style="max-width:900px"><h2>Findings</h2><p class="muted small" style="margin:4px 0 8px">A picture here is optional; without one, findings show as a simple list. <b>Edit wording</b> also changes what “Write it for me” says in the proposal letter.</p>' + L.findings.map((v) => row(v, 'find')).join('') + '</section>' +
      '<section class="card" style="max-width:900px;margin-top:18px"><h2>Note only</h2><p class="muted small" style="margin:4px 0 8px">Things you note but don’t fix. Never in the scope; the proposal letter mentions them under “Other things I noticed”.</p>' +
        L.notes.map((v) => '<div class="ips-row"><div class="ips-txt"><b>' + esc(v.label) + '</b></div><div class="ips-btns"><button type="button" class="btn small link" data-edit="' + esc('note|' + v.id) + '">Edit wording</button></div></div>').join('') + '</section>';
    app.innerHTML = shell('settings', html);
    bindShell();
    loadPics(L.services.concat(L.findings).map((x) => x.pic).filter(Boolean));
    const saveCat = async (cat, msg) => {
      try { const out = await api('saveInspCatalog', { catalog: cat }); S.settings.inspCatalog = JSON.stringify(out.catalog); saveCache(); toast(msg); renderInspSettings(); }
      catch (e) { toast(e.message, { bad: true }); }
    };
    $$('input[data-pickey]').forEach((inp) => {
      inp.onchange = async () => {
        const f = inp.files && inp.files[0]; inp.value = ''; if (!f) return;
        const lab = inp.closest('label'); lab.classList.add('busy');
        try {
          const { img, url } = await loadImage(f);
          const cv = drawScaled(img, img.naturalWidth, img.naturalHeight, 800); URL.revokeObjectURL(url);
          const dataUrl = cv.toDataURL('image/jpeg', 0.78); cv.width = cv.height = 0;
          const out = await api('inspPicture', { key: inp.dataset.pickey, image: dataUrl });
          S.settings.inspCatalog = JSON.stringify(out.catalog); saveCache();
          if (out.id) { S.picMem[out.id] = dataUrl; idb.put('pics', { id: out.id, data: dataUrl }).catch(() => {}); }
          toast('Picture saved'); renderInspSettings();
        } catch (e) { toast(e.message, { bad: true }); lab.classList.remove('busy'); }
      };
    });
    $$('[data-unpic]').forEach((b) => { b.onclick = async () => {
      if (!confirm('Go back to the drawing for this one?')) return;
      try { const out = await api('inspPicture', { key: b.dataset.unpic, image: '' }); S.settings.inspCatalog = JSON.stringify(out.catalog); saveCache(); toast('Back to the drawing'); renderInspSettings(); }
      catch (e) { toast(e.message, { bad: true }); }
    }; });
    $$('[data-hide]').forEach((b) => { b.onclick = () => { const cat = inspCatalog(); const id = b.dataset.hide; const i = cat.hidden.indexOf(id); if (i >= 0) cat.hidden.splice(i, 1); else cat.hidden.push(id); saveCat(cat, i >= 0 ? 'Shown at inspections' : 'Hidden at inspections'); }; });
    $$('[data-del]').forEach((b) => { b.onclick = () => { if (!confirm('Delete this service from the list?')) return; const cat = inspCatalog(); cat.custom = cat.custom.filter((x) => x.id !== b.dataset.del); saveCat(cat, 'Service deleted'); }; });
    const editor = (kind, v) => {
      const isNew = !v;
      v = v || { id: 'own' + Date.now().toString(36), name: '', line: '', scope: '' };
      const def = kind === 'svc' ? INSP_SERVICES.find((x) => x.id === v.id) : (kind === 'note' ? INSP_NOTES : INSP_FINDINGS).find((x) => x.id === v.id);
      const ta = (name, label, rows, hint) => '<label class="f" style="margin-top:10px">' + label + (hint ? ' <span class="hint">' + hint + '</span>' : '') + '<textarea name="' + name + '" rows="' + rows + '">' + esc(v[name] === '-' ? '' : v[name] || '') + '</textarea></label>';
      const tokens = def && def.opts ? '<p class="muted small" style="margin:6px 0 0">Keep the words in {curly brackets}: they fill in from your taps — ' +
        esc(['{size} attic size'].concat(def.opts.map((o) => ({ type: '{type} insulation type', r: '{r} R-value', qty: '{qty} how many', act: '{act} Replace/Repair', animal: '{animal} animal', method: '', n: v.id === 'dclean' ? '{ductcount} how many ducts' : '{ducts} how many damaged ducts' })[o.k]).filter(Boolean)).join(', ')) + '.</p>' : '';
      const m = openModal(isNew ? 'Add a service' : 'Edit wording', '<form id="ipsform">' +
        (kind === 'svc' ? '<label class="f">Name<input name="name" value="' + esc(v.name) + '" required autocomplete="off"></label>' +
          '<label class="f" style="margin-top:10px">Customer line <span class="hint">shown on the card</span><textarea name="line" rows="2">' + esc(v.line) + '</textarea></label>' +
          '<label class="f" style="margin-top:10px">Wording in the scope' + (v.id === 'excl' ? ' (door + cameras)' : '') + '<textarea name="scope" rows="3">' + esc(v.scope) + '</textarea></label>' +
          (v.id === 'excl' ? '<label class="f" style="margin-top:10px">Wording in the scope (seal only)<textarea name="scope2" rows="3">' + esc(v.scope2) + '</textarea></label>' : '') +
          ta('rec', 'In the proposal letter' + (v.id === 'excl' ? ' (door + cameras)' : ''), 3, 'under “My recommendation”') +
          (v.id === 'excl' ? ta('rec2', 'In the proposal letter (seal only)', 3) : '') + tokens
        : '<label class="f">' + (kind === 'note' ? 'Note' : 'Finding') + '<input name="label" value="' + esc(v.label) + '" required autocomplete="off"></label>' +
          ta('letter', 'In the proposal letter', 3, kind === 'note' ? 'under “Other things I noticed”' : 'under “What I found”') +
          (kind === 'find' ? ta('energy', 'Why it matters: energy and comfort', 3, 'leave empty if it doesn’t apply') + ta('health', 'Why it matters: health and safety', 3, 'leave empty if it doesn’t apply') +
            (v.id === 'wild' ? '<p class="muted small" style="margin:6px 0 0">Keep {animal}: it fills in from the animals you pick under Wildlife exclusion.</p>' : '') : '')) +
        '<p class="err" id="ipserr"></p><div class="row" style="margin-top:12px"><button class="btn primary">Save</button><button type="button" class="btn" data-close>Cancel</button>' +
        (def ? '<span class="spacer"></span><button type="button" class="btn link" id="ipsreset">Back to the original wording</button>' : '') + '</div></form>');
      const f = $('#ipsform', m);
      const rs = $('#ipsreset', m);
      if (rs) rs.onclick = () => { const cat = inspCatalog(); delete cat.items[v.id]; closeModal(); saveCat(cat, 'Original wording back'); };
      f.onsubmit = (e) => {
        e.preventDefault();
        const cat = inspCatalog();
        // An emptied box means "nothing" for the why-it-matters lines, and "the original wording" for the others.
        if (kind === 'find' || kind === 'note') {
          const vals = { label: f.label.value.trim(), letter: f.letter.value.trim() };
          if (kind === 'find') { vals.energy = f.energy.value.trim() || '-'; vals.health = f.health.value.trim() || '-'; }
          cat.items[v.id] = vals;
        } else {
          const vals = { name: f.name.value.trim(), line: f.line.value.trim(), scope: f.scope.value.trim(), rec: f.rec.value.trim() };
          if (f.scope2) vals.scope2 = f.scope2.value.trim();
          if (f.rec2) vals.rec2 = f.rec2.value.trim();
          if (!vals.name) { $('#ipserr', m).textContent = 'Give it a name.'; return; }
          if (v.own || isNew) { cat.custom = cat.custom.filter((x) => x.id !== v.id); cat.custom.push(Object.assign({ id: v.id }, vals, { scope: vals.scope || vals.name })); }
          else cat.items[v.id] = vals;
        }
        closeModal(); saveCat(cat, isNew ? 'Service added' : 'Wording saved');
      };
    };
    $('#ips-add').onclick = () => editor('svc', null);
    $$('[data-edit]').forEach((b) => { b.onclick = () => { const [kind, id] = b.dataset.edit.split('|'); const list = kind === 'svc' ? L.services : kind === 'note' ? L.notes : L.findings; editor(kind, list.find((x) => x.id === id)); }; });
  }

  /* ---------------- leads: Facebook / Instagram form Sheet + website form emails ----------------
     Nothing goes into the CRM by itself. "Add to CRM" opens the New customer form filled in; "Not interested" hides the lead. */
  const digits10 = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  function leadMatch(l) { // a customer that already has this phone or email
    const ph = digits10(l.phone), em = String(l.email || '').trim().toLowerCase();
    if (!ph && !em) return null;
    return S.customers.find((c) => (ph && [c.phone].concat((c.contacts || []).map((x) => x.phone)).some((x) => digits10(x) === ph)) ||
      (em && [c.email].concat((c.contacts || []).map((x) => x.email)).some((x) => String(x || '').trim().toLowerCase() === em))) || null;
  }
  const LEAD_STAGE = { new: 'New', contacted: 'Contacted', waiting: 'Waiting for reply', booked: 'Booked', lost: 'Lost' };
  const LOST_REASONS = ['No answer', 'Price', 'Went with someone else', 'Outside our area', 'Not interested any more', 'Spam / fake'];
  const LEAD_SOURCES = ['Phone call'].concat(SOURCES);
  const allLeads = () => (S.leads && S.leads.leads) || [];
  const leadOpen = (l) => l.status !== 'booked' && l.status !== 'lost';
  const leadDue = (l) => leadOpen(l) && !!l.followUp && l.followUp <= todayStr();
  // The red count in the menu: open leads that need you now (new, or follow-up due), not already customers.
  const newLeadCount = () => allLeads().filter((l) => leadOpen(l) && !leadMatch(l) && (l.status === 'new' || leadDue(l))).length;
  const ymdPlus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const whoName = (id) => ((S.users || []).find((u) => u.id === id) || {}).name || '';
  async function saveLead(l, change) {
    const r = await api('leadSave', Object.assign({ id: l.id, name: l.name, source: l.source }, change));
    Object.assign(l, r.lead);
    drawLeadBadge();
    return l;
  }
  function drawLeadBadge() {
    const b = $('#leads-badge'); if (!b) return;
    const n = newLeadCount(); b.textContent = n; b.hidden = !n;
  }
  async function loadLeads(fresh) {
    const r = await api('leads', fresh ? { fresh: true } : {});
    S.leads = r; S.leadsAt = Date.now();
    drawLeadBadge();
    return r;
  }
  // Booked (with the customer) / lost / back to open — a line goes into the lead's history too.
  function markLead(l, stage, customerId) {
    const text = stage === 'booked' ? (customerId && custById(customerId) ? 'Added to the CRM as ' + custById(customerId).name : 'Added to the CRM') : stage === 'lost' ? 'Marked lost' : 'Back to open';
    return saveLead(l, { stage, customerId: customerId || '', followUp: stage === 'booked' || stage === 'lost' ? '' : undefined, log: { kind: 'stage', text }, snap: stage === 'booked' || stage === 'lost' ? leadSnap(l) : undefined });
  }
  // Kept with a booked / lost lead, so it can still be found after it leaves the 60 days.
  const leadSnap = (l) => ({ name: l.name, phone: l.phone, email: l.email, zip: l.zip, at: l.at, from: l.from, tab: l.tab || '', service: ((l.details || []).find((x) => x[0] === 'Interested in') || [])[1] || '' });
  function leadWhen(iso) {
    const d = new Date(iso); if (isNaN(d)) return '';
    const days = Math.floor((new Date(todayStr() + 'T00:00') - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return (days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })) + ', ' + t;
  }
  // The 4 follow-up messages (Settings → Lead messages). {first} {service} {me}.
  const LEAD_MSG_DEFAULTS = [
    'Hi {first}\nI received your inquiry about {service}\nHow can I help?\n{me}\nAttic Safe',
    'Hi {first}, are you still interested in {service}?\n{me}\nAttic Safe',
    'Hi {first}, would you like to schedule a free attic inspection?\n{me}\nAttic Safe',
    'Hi {first}, I’ve tried reaching you a few times. Do you still need our services, or would you like me to take you off our follow-up list?\n{me}\nAttic Safe'];
  const leadGaps = () => { const g = String((S.settings && S.settings.leadGaps) || '1,2,3,7').split(',').map((x) => Math.max(0, parseInt(x, 10) || 0)); while (g.length < 4) g.push(7); return g; };
  function leadService(l) {
    const want = ((l.details || []).find((x) => x[0] === 'Interested in') || [])[1] || '';
    return !want || /more than one|other|not sure/i.test(want) ? 'our attic services' : want.toLowerCase().replace(/\bsanitation\b/, 'sanitizing');
  }
  function leadMessage(l, n) {
    n = Math.min(4, Math.max(1, n || 1));
    const tpl = String((S.settings && S.settings['leadMsg' + n]) || LEAD_MSG_DEFAULTS[n - 1]);
    const first = String(l.name || '').trim().split(/\s+/)[0] || 'there';
    const me = String((S.user && S.user.display) || (S.user && S.user.name) || '').trim().split(/\s+/)[0];
    return tpl.replace(/\{first\}/g, first).replace(/\{service\}/g, leadService(l)).replace(/\{me\}/g, me);
  }
  const nextMsg = (l) => Math.min(4, (Number(l.msgs) || 0) + 1);
  // Copies message n, to paste into Google Voice yourself. Nothing is marked: you mark the contact with "Contacted / note".
  async function copyLeadMessage(l, n) {
    const text = leadMessage(l, n);
    // With the texting number: the message opens to check and send from the CRM, and the lead is marked by itself.
    if (crOn() && digits10(l.phone)) {
      const known = leadMatch(l);
      return openTexter(known || { id: '', name: l.name, phone: l.phone }, null, '', { text, label: 'Message ' + n, onSent: async () => {
        const change = { stage: n > 1 ? 'waiting' : 'contacted', followUp: ymdPlus(leadGaps()[n - 1]), msgs: Math.max(Number(l.msgs) || 0, n), contact: true, log: { kind: 'message', text: 'Texted message ' + n + ' from the CRM' } };
        if (l.status === 'waiting' && n === 1) change.stage = 'waiting';
        try { await saveLead(l, change); if (location.hash === '#/leads' && !$('.modal-wrap')) renderLeads(); } catch (e) { toast('Sent, but the lead wasn’t updated: ' + e.message, { bad: true }); }
      } });
    }
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch (e) { /* not allowed here */ }
    if (copied) { toast('Message ' + n + ' copied — paste it in Google Voice' + (l.phone ? ' to ' + l.phone : '') + ', then tap “Contacted / note”'); return; }
    const m = openModal('Message ' + n + ' for ' + l.name, '<p class="muted small" style="margin:0 0 8px">Press and hold to copy it, then paste it in Google Voice' + (l.phone ? ' to <b>' + esc(l.phone) + '</b>' : '') + ':</p><textarea rows="6" readonly style="width:100%">' + esc(text) + '</textarea>');
    const ta = $('textarea', m); ta.focus(); ta.select();
  }
  function leadNotes(l) {
    return ['Lead from ' + l.from + ' (' + leadWhen(l.at) + ')' + (l.zip ? ' · Zip ' + l.zip : '')].concat((l.details || []).filter((x) => !/^Ad$/.test(x[0])).map((x) => x[0] + ': ' + x[1])).join('\n');
  }

  function renderLeads() {
    const st = S.leads;
    const all = (st && st.leads) || [];
    const filt = S.leadFilter || 'all';
    const mineOk = (l) => filt === 'all' || (filt === 'mine' ? l.owner === S.user.id : !l.owner);
    const openAll = all.filter((l) => leadOpen(l) && mineOk(l));
    const known = openAll.filter((l) => leadMatch(l));
    const rest = openAll.filter((l) => !leadMatch(l));
    const due = rest.filter(leadDue).sort((a, b) => (a.followUp < b.followUp ? -1 : 1));
    const fresh = rest.filter((l) => !leadDue(l) && l.status === 'new');
    const waiting = rest.filter((l) => !leadDue(l) && l.status !== 'new').sort((a, b) => ((a.followUp || '9') < (b.followUp || '9') ? -1 : 1));
    const booked = all.filter((l) => l.status === 'booked' && mineOk(l)).slice(0, 60);
    const lostList = all.filter((l) => l.status === 'lost' && mineOk(l));
    const q = String(S.leadQ || '').trim().toLowerCase(), qd = q.replace(/\D/g, '');
    const hits = q ? all.filter((l) => String(l.name || '').toLowerCase().indexOf(q) >= 0 || String(l.email || '').toLowerCase().indexOf(q) >= 0 ||
      (qd.length >= 3 && String(l.phone || '').replace(/\D/g, '').indexOf(qd) >= 0)) : [];
    // A lost lead with the same phone or email (someone who came back).
    const lostBefore = (l) => { const ph = digits10(l.phone), em = String(l.email || '').trim().toLowerCase();
      return all.find((x) => x !== l && x.status === 'lost' && ((ph && digits10(x.phone) === ph) || (em && String(x.email || '').trim().toLowerCase() === em))); };
    const today = todayStr();
    const ageTxt = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days'; };
    const fuTxt = (d) => d < today ? 'overdue since ' + new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : d === today ? 'today' : new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const histHtml = (l) => (l.log || []).length ? '<details class="lead-hist"><summary>History (' + l.log.length + ')</summary>' + l.log.slice().reverse().map((e) =>
      '<div class="lead-hist-row"><span class="muted small">' + esc(leadWhen(e.at)) + (whoName(e.by) ? ' · ' + esc(whoName(e.by)) : '') + '</span><div>' + esc(e.text) + '</div></div>').join('') + '</details>' : '';
    const statusLine = (l) => {
      if (l.status === 'new') { const mins = (Date.now() - new Date(l.at).getTime()) / 60000; return '<div class="lead-status' + (mins > 60 ? ' late' : '') + '">Came in ' + esc(ageTxt(l.at)) + ' ago · not contacted yet</div>'; }
      const quick = l.firstContactAt ? Math.max(0, Math.round((new Date(l.firstContactAt) - new Date(l.at)) / 60000)) : null;
      const quickTxt = quick == null ? '' : quick < 60 ? quick + ' min' : quick < 1440 ? Math.round(quick / 60) + ' h' : Math.round(quick / 1440) + ' days';
      return '<div class="lead-status' + (leadDue(l) ? ' late' : '') + '">' + esc(LEAD_STAGE[l.status] || l.status) +
        (l.msgs ? ' · ' + esc(String(l.msgs)) + ' of 4 messages sent' : '') + (quickTxt ? ' · answered in ' + esc(quickTxt) : '') +
        (l.followUp ? ' · <b>follow up ' + esc(fuTxt(l.followUp)) + '</b>' : '') + '</div>';
    };
    const tel = (p) => String(p || '').replace(/[^\d+]/g, '');
    const chip = (l) => '<span class="lead-src ' + (/Instagram/.test(l.from) ? 'ig' : /Facebook/.test(l.from) ? 'fb' : /Google/.test(l.from) ? 'gg' : 'web') + '">' + esc(l.from) + '</span>';
    const card = (l) => {
      const m = leadMatch(l);
      const n = nextMsg(l), all4 = (Number(l.msgs) || 0) >= 4;
      const last = (l.log || []).filter((e) => e.kind !== 'created').slice(-1)[0];
      return '<div class="card lead' + (leadDue(l) ? ' due' : '') + '" data-lead="' + esc(l.id) + '">' +
        '<div class="row lead-top"><b class="lead-name">' + esc(l.name) + '</b>' + chip(l) + (l.owner ? '<span class="lead-owner">' + esc(whoName(l.owner)) + '</span>' : '') +
          '<span class="spacer"></span><span class="muted small">' + esc(leadWhen(l.at)) + '</span></div>' +
        statusLine(l) +
        '<div class="lead-contact">' + (l.phone ? '<a href="tel:' + esc(tel(l.phone)) + '">' + esc(l.phone) + '</a>' : '') + (l.email ? '<a href="mailto:' + esc(l.email) + '">' + esc(l.email) + '</a>' : '') +
          (l.zip ? '<span>Zip ' + esc(l.zip) + '</span>' : '') + '</div>' +
        ((l.details || []).length ? '<div class="lead-det">' + l.details.map((x) => '<div><span class="muted">' + esc(x[0]) + ':</span> ' + esc(x[1]) + '</div>').join('') + '</div>' : '') +
        (last ? '<div class="lead-last"><span class="muted small">Last: ' + esc(leadWhen(last.at)) + (whoName(last.by) ? ' · ' + esc(whoName(last.by)) : '') + '</span> ' + esc(last.text) + '</div>' : '') +
        histHtml(l) +
        (m ? '<div class="lead-known">Already in the CRM: <a href="#/c/' + esc(m.id) + '">' + esc(m.name) + ' →</a></div>' : '') +
        ((lb) => lb ? '<div class="lead-known">Lost before' + (lb.lostReason ? ' (' + esc(lb.lostReason) + ')' : '') + ' · came in ' + esc(leadWhen(lb.at)) + ' — see the Lost tab.</div>' : '')(lostBefore(l)) +
        (all4 && leadDue(l) && !m ? '<div class="lead-known">All 4 messages sent and no answer yet. Mark it lost, or set another follow-up.</div>' : '') +
        '<div class="row lead-btns">' +
          '<button type="button" class="btn navy" data-llog="' + esc(l.id) + '">📝 Contacted / note</button>' +
          '<button type="button" class="btn" data-lmsg="' + esc(l.id) + '">' + (crOn() && digits10(l.phone) ? '💬 Text message ' : '📋 Copy message ') + (all4 ? '' : n) + '</button>' +
          '<button type="button" class="btn link" data-lpick="' + esc(l.id) + '" aria-label="Choose another message">Other message</button>' +
          (l.link ? '<a class="btn link" href="' + esc(l.link) + '" target="_blank" rel="noopener">Facebook inbox</a>' : '') +
          '<span class="spacer"></span>' +
          (m ? '<button type="button" class="btn primary" data-ldone="' + esc(l.id) + '">Done — already in the CRM</button>'
            : '<button type="button" class="btn link" data-llost="' + esc(l.id) + '">Lost</button><button type="button" class="btn primary" data-ladd="' + esc(l.id) + '">Add to CRM</button>') +
        '</div></div>';
    };
    const sec = (title, list, cls, empty) => list.length || empty ? '<h2 class="lead-sec' + (cls ? ' ' + cls : '') + '">' + title + ' <span class="muted small">(' + list.length + ')</span></h2>' +
      (list.length ? list.map(card).join('') : '<div class="card muted small">' + empty + '</div>') : '';
    const errs = st ? [st.sheetError, st.mailError].filter(Boolean) : [];
    const pills = [['all', 'All'], ['mine', 'Mine'], ['none', 'Not assigned']].map(([k, t]) => '<button type="button" class="pill' + (filt === k ? ' on' : '') + '" data-lf="' + k + '">' + t + '</button>').join('');
    const html = '<div class="row lead-head"><h1 style="margin:0">Leads</h1><span class="spacer"></span>' +
        '<button type="button" class="btn primary" id="lnew">+ Lead</button><a class="btn" href="#/leads/results">Results</a><button type="button" class="btn" id="lrefresh">↻ Check now</button></div>' +
      '<p class="muted small" style="margin:4px 0 10px">Facebook/Instagram lead forms, website form emails and leads you add, last 60 days. Nothing goes into the CRM until you tap <b>Add to CRM</b>.</p>' +
      '<div class="pills" style="margin:0 0 6px">' + pills + '</div>' +
      errs.map((e) => '<div class="warn-box">' + esc(e) + '</div>').join('') +
      (!st ? '<div class="muted" id="lloading">Looking for new leads…</div>' : (() => {
        // One group at a time — tap a tab instead of scrolling past the others.
        const groups = [['due', 'Follow up', due], ['new', 'New', fresh], ['waiting', 'Waiting', waiting], ['known', 'In CRM', known], ['booked', 'Booked', booked], ['lost', 'Lost', lostList]];
        let tab = S.leadTab;
        if (!groups.some((g) => g[0] === tab)) tab = due.length ? 'due' : 'new';
        S.leadTab = tab;
        const bar = '<div class="lead-tabs" role="tablist">' + groups.map(([k, t, list]) => '<button type="button" role="tab" class="lead-tab' + (tab === k && !q ? ' on' : '') + (k === 'due' && list.length ? ' red' : '') + '" data-ltab="' + k + '" aria-selected="' + (tab === k && !q) + '">' +
          t + ' <span class="lead-tab-n">' + list.length + '</span></button>').join('') + '</div>';
        // Booked: a short row with the customer. Lost: the whole card (phone, email, why) so you can find them if they come back.
        const bookedRow = (l) => '<div class="row lead-done-row"><span><b>' + esc(l.name) + '</b> ' + chip(l) + ' <span class="muted small">' + esc(leadWhen(l.at)) + ' · booked</span></span><span class="spacer"></span>' +
          (l.customerId && custById(l.customerId) ? '<a class="btn small" href="#/c/' + esc(l.customerId) + '">Open customer</a>' : '') +
          '<button type="button" class="btn small link" data-lback="' + esc(l.id) + '">Back to open</button></div>' +
          ((l.log || []).length ? '<div class="lead-booked-hist">' + histHtml(l) + '</div>' : '');
        const lostCard = (l) => '<div class="card lead lost" data-lead="' + esc(l.id) + '">' +
          '<div class="row lead-top"><b class="lead-name">' + esc(l.name) + '</b>' + chip(l) + '<span class="spacer"></span><span class="muted small">' + esc(leadWhen(l.at)) + '</span></div>' +
          '<div class="lead-status late">Lost' + (l.lostReason ? ': ' + esc(l.lostReason) : '') + '</div>' +
          '<div class="lead-contact">' + (l.phone ? '<a href="tel:' + esc(tel(l.phone)) + '">' + esc(l.phone) + '</a>' : '') + (l.email ? '<a href="mailto:' + esc(l.email) + '">' + esc(l.email) + '</a>' : '') +
            (l.zip ? '<span>Zip ' + esc(l.zip) + '</span>' : '') + '</div>' +
          ((l.details || []).length ? '<div class="lead-det">' + l.details.map((x) => '<div><span class="muted">' + esc(x[0]) + ':</span> ' + esc(x[1]) + '</div>').join('') + '</div>' : '') +
          histHtml(l) +
          '<div class="row lead-btns"><button type="button" class="btn" data-llog="' + esc(l.id) + '">📝 Note</button><span class="spacer"></span><button type="button" class="btn primary" data-lback="' + esc(l.id) + '">They came back — reopen</button></div></div>';
        const any = (l) => l.status === 'lost' ? lostCard(l) : l.status === 'booked' ? '<div class="card lead-done">' + bookedRow(l) + '</div>' : card(l);
        const body = q ? '<h2 class="lead-sec">Search: “' + esc(S.leadQ) + '” <span class="muted small">(' + hits.length + ')</span></h2>' + (hits.length ? hits.map(any).join('') : '<div class="card muted small">No lead with that name, phone or email in the last 60 days (or lost in the last year).</div>')
          : tab === 'due' ? sec('Follow up today', due, 'red', 'No follow-ups due today.')
          : tab === 'new' ? sec('New — not contacted yet', fresh, '', 'No new leads right now.' + (st.at ? ' Checked ' + leadWhen(st.at) + '.' : ''))
          : tab === 'waiting' ? sec('Waiting for a reply', waiting, '', 'Nobody is waiting for a reply.')
          : tab === 'known' ? sec('Already in the CRM', known, '', 'None — no open lead matches a customer.')
          : tab === 'booked' ? '<h2 class="lead-sec">Booked <span class="muted small">(' + booked.length + ')</span></h2>' + (booked.length ? '<div class="card lead-done">' + booked.map(bookedRow).join('') + '</div>' : '<div class="card muted small">No booked leads yet.</div>')
          : '<h2 class="lead-sec">Lost <span class="muted small">(' + lostList.length + ')</span></h2><p class="muted small" style="margin:0 0 8px">Kept for a year. If one of them contacts you again, tap “They came back — reopen”.</p>' +
            (lostList.length ? lostList.map(lostCard).join('') : '<div class="card muted small">No lost leads.</div>');
        return '<input class="ip-search lead-search" id="lsearch" type="search" placeholder="Search leads: name, phone, email" aria-label="Search leads" value="' + esc(S.leadQ || '') + '">' + bar + body;
      })());
    app.innerHTML = shell('leads', html);
    bindShell();
    const byId = (id) => all.find((x) => x.id === id);
    const again = () => { if (location.hash === '#/leads') renderLeads(); };
    $$('[data-lf]').forEach((b) => { b.onclick = () => { S.leadFilter = b.dataset.lf; renderLeads(); }; });
    $$('[data-ltab]').forEach((b) => { b.onclick = () => { S.leadTab = b.dataset.ltab; S.leadQ = ''; renderLeads(); window.scrollTo(0, 0); }; });
    const ls = $('#lsearch');
    if (ls) ls.oninput = () => { S.leadQ = ls.value; const pos = ls.selectionStart; renderLeads(); const n = $('#lsearch'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } } };
    const tabsEl = $('.lead-tabs'), headEl = $('header.top');
    if (tabsEl && headEl) tabsEl.style.top = headEl.offsetHeight + 'px'; // the tab row stays under the header while you scroll
    $('#lrefresh').onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Checking…';
      try { await loadLeads(true); again(); } catch (err) { b.disabled = false; b.textContent = '↻ Check now'; toast(err.message, { bad: true }); }
    };
    $('#lnew').onclick = () => openNewLead(again);
    $$('[data-lmsg]').forEach((b) => { b.onclick = () => { const l = byId(b.dataset.lmsg); if (!l) return; if ((Number(l.msgs) || 0) >= 4) pickLeadMessage(l); else copyLeadMessage(l, nextMsg(l)); }; });
    $$('[data-lpick]').forEach((b) => { b.onclick = () => { const l = byId(b.dataset.lpick); if (l) pickLeadMessage(l); }; });
    $$('[data-llog]').forEach((b) => { b.onclick = () => { const l = byId(b.dataset.llog); if (l) openLeadLog(l, again); }; });
    $$('[data-llost]').forEach((b) => { b.onclick = () => { const l = byId(b.dataset.llost); if (l) openLeadLost(l, again); }; });
    $$('[data-ladd]').forEach((b) => { b.onclick = () => { const l = byId(b.dataset.ladd); if (!l) return; S.leadPrefill = l; location.hash = '#/new'; }; });
    const act = (sel, stage, msg, withCust) => $$('[' + sel + ']').forEach((b) => { b.onclick = async () => {
      const l = byId(b.getAttribute(sel)); if (!l) return;
      b.disabled = true;
      try { await markLead(l, stage, withCust ? (leadMatch(l) || {}).id : ''); toast(msg); again(); }
      catch (err) { b.disabled = false; toast(err.message, { bad: true }); }
    }; });
    act('data-ldone', 'booked', 'Moved to Booked', true);
    act('data-lback', 'contacted', 'Back in the open leads');
    if (!st || Date.now() - (S.leadsAt || 0) > 60000) loadLeads().then(() => { if (location.hash === '#/leads' && !isEditing()) renderLeads(); }).catch((err) => { const el = $('#lloading'); if (el) el.textContent = 'Could not check for leads: ' + err.message; });
  }

  // Pick one of the 4 messages (preview of each).
  function pickLeadMessage(l) {
    const m = openModal('Copy a message for ' + l.name, '<div class="lead-pick">' + [1, 2, 3, 4].map((n) =>
      '<button type="button" class="lead-pick-b' + (n === nextMsg(l) ? ' next' : '') + '" data-pm="' + n + '"><b>Message ' + n + (n <= (Number(l.msgs) || 0) ? ' · sent' : n === nextMsg(l) ? ' · next' : '') + '</b><span>' + esc(leadMessage(l, n)).replace(/\n/g, '<br>') + '</span></button>').join('') + '</div>');
    $$('[data-pm]', m).forEach((b) => { b.onclick = () => { closeModal(); copyLeadMessage(l, Number(b.dataset.pm)); }; });
  }

  // Note / call log + stage + next follow-up + who handles it.
  const LOG_KINDS = [['called', 'Called – no answer'], ['voicemail', 'Left voicemail'], ['talked', 'Talked'], ['texted', 'Texted'], ['emailed', 'Emailed'], ['metachat', 'Meta chat'], ['note', 'Just a note']];
  function followChips(cur) {
    return '<div class="chips" id="fu-chips">' + [['', 'None'], [ymdPlus(0), 'Today'], [ymdPlus(1), 'Tomorrow'], [ymdPlus(3), 'In 3 days'], [ymdPlus(7), 'Next week']].map(([v, t]) =>
      '<button type="button" class="chip' + ((cur || '') === v ? ' on' : '') + '" data-fu="' + v + '">' + t + '</button>').join('') +
      '<input type="date" id="fu-date" value="' + esc(cur || '') + '" aria-label="Follow-up date"></div>';
  }
  function bindFollowChips(m) {
    const d = $('#fu-date', m);
    $$('[data-fu]', m).forEach((b) => { b.onclick = () => { d.value = b.dataset.fu; $$('[data-fu]', m).forEach((x) => x.classList.toggle('on', x === b)); }; });
    d.onchange = () => $$('[data-fu]', m).forEach((x) => x.classList.toggle('on', x.dataset.fu === d.value));
    return () => d.value;
  }
  // Any note or contact saved here counts as contacting the lead (no more "not contacted yet").
  function openLeadLog(l, done) {
    const m = openModal('Contacted / note · ' + l.name, '<form id="llform">' +
      '<div class="f"><span>What happened <span class="hint">pick one or more</span></span><div class="chips">' + LOG_KINDS.filter((x) => x[0] !== 'note').map(([k, t]) => '<button type="button" class="chip" data-lk="' + k + '">' + t + '</button>').join('') + '</div></div>' +
      '<div class="f" style="margin-top:10px"><span>Did you send one of the 4 messages? <span class="hint">sets the next follow-up for you</span></span><div class="chips">' +
        [1, 2, 3, 4].map((n) => '<button type="button" class="chip" data-lm="' + n + '">Message ' + n + (n <= (Number(l.msgs) || 0) ? ' ✓' : '') + '</button>').join('') + '</div></div>' +
      '<label class="f" style="margin-top:10px">Note<textarea name="note" rows="3" placeholder="e.g. Texted, he’ll send photos tonight. Wants a quote for the garage attic too."></textarea></label>' +
      '<div class="grid g2" style="margin-top:10px"><label class="f">Stage<select name="stage">' + ['new', 'contacted', 'waiting'].map((k) => '<option value="' + k + '"' + (l.status === k ? ' selected' : '') + '>' + LEAD_STAGE[k] + '</option>').join('') + '</select></label>' +
        '<label class="f">Handled by<select name="owner"><option value="">— not assigned</option>' + (S.users || []).map((u) => '<option value="' + esc(u.id) + '"' + (l.owner === u.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label></div>' +
      '<div class="f" style="margin-top:10px"><span>Next follow-up</span>' + followChips(l.followUp) + '</div>' +
      '<p class="err" id="llerr"></p><div class="row"><button class="btn primary">Save</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#llform', m);
    const kinds = []; // more than one can be picked (e.g. Called – no answer + Texted)
    let msg = 0;
    const fu = bindFollowChips(m);
    const contacted = () => { if (f.stage.value === 'new') f.stage.value = 'contacted'; };
    $$('[data-lk]', m).forEach((b) => { b.onclick = () => {
      const k = b.dataset.lk, i = kinds.indexOf(k);
      if (i >= 0) kinds.splice(i, 1); else kinds.push(k);
      b.classList.toggle('on', i < 0);
      if (kinds.length) contacted();
    }; });
    $$('[data-lm]', m).forEach((b) => { b.onclick = () => {
      msg = msg === Number(b.dataset.lm) ? 0 : Number(b.dataset.lm);
      $$('[data-lm]', m).forEach((x) => x.classList.toggle('on', Number(x.dataset.lm) === msg));
      if (!msg) return;
      contacted();
      if (msg > 1 && f.stage.value === 'contacted') f.stage.value = 'waiting';
      const d = ymdPlus(leadGaps()[msg - 1]); $('#fu-date', m).value = d; $$('[data-fu]', m).forEach((x) => x.classList.toggle('on', x.dataset.fu === d));
    }; });
    f.note.addEventListener('input', () => { if (f.note.value.trim()) contacted(); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const note = f.note.value.trim();
      // In the order of the list, e.g. "Called – no answer + Texted".
      const picked = LOG_KINDS.filter((x) => kinds.indexOf(x[0]) >= 0);
      const label = picked.map((x) => x[1]).join(' + ');
      const parts = [label, msg ? 'Sent message ' + msg : '', note].filter(Boolean);
      const change = { stage: f.stage.value, owner: f.owner.value, followUp: fu() || '' };
      if (parts.length) { change.log = { kind: picked.map((x) => x[0]).join('+') || (msg ? 'message' : 'note'), text: parts.join(' — ') }; change.contact = true; }
      if (msg) change.msgs = Math.max(Number(l.msgs) || 0, msg);
      const b = f.querySelector('button.primary'); b.disabled = true; b.textContent = 'Saving…';
      try { await saveLead(l, change); closeModal(); toast('Saved'); done(); }
      catch (err) { b.disabled = false; b.textContent = 'Save'; $('#llerr', m).textContent = err.message; }
    };
  }
  function openLeadLost(l, done) {
    const m = openModal('Lost · ' + l.name, '<form id="lostform"><div class="f"><span>Why</span><div class="chips">' + LOST_REASONS.map((r) => '<button type="button" class="chip" data-lr="' + esc(r) + '">' + esc(r) + '</button>').join('') + '</div></div>' +
      '<label class="f" style="margin-top:10px">Note (optional)<textarea name="note" rows="2"></textarea></label>' +
      '<div class="row" style="margin-top:12px"><button class="btn primary">Mark lost</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#lostform', m);
    let why = '';
    $$('[data-lr]', m).forEach((b) => { b.onclick = () => { why = b.dataset.lr; $$('[data-lr]', m).forEach((x) => x.classList.toggle('on', x === b)); }; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const note = f.note.value.trim();
      const reason = why || (note ? 'Other' : 'No reason given');
      try { await saveLead(l, { stage: 'lost', lostReason: reason, followUp: '', snap: leadSnap(l), log: { kind: 'stage', text: 'Marked lost: ' + reason + (note ? ' — ' + note : '') } }); closeModal(); toast('Moved to Booked and lost'); done(); }
      catch (err) { toast(err.message, { bad: true }); }
    };
  }
  // A lead you type in: a phone call, a referral…
  function openNewLead(done, pre) {
    pre = pre || {};
    const m = openModal('New lead', '<form id="nlform"><div class="grid g2">' +
      '<label class="f span2">Name *<input name="name" required autocomplete="off"></label>' +
      '<label class="f">Phone<input name="phone" type="tel" autocomplete="off" value="' + esc(pre.phone || '') + '"></label><label class="f">Email<input name="email" type="email" autocomplete="off"></label>' +
      '<label class="f">Zip<input name="zip" inputmode="numeric" maxlength="10" autocomplete="off"></label>' +
      '<label class="f">Came from<select name="source">' + LEAD_SOURCES.map((s) => '<option>' + esc(s) + '</option>').join('') + '</select></label>' +
      '<label class="f span2">What they want / note<textarea name="note" rows="3"></textarea></label>' +
      '<label class="f">Handled by<select name="owner"><option value="">— not assigned</option>' + (S.users || []).map((u) => '<option value="' + esc(u.id) + '"' + (u.id === S.user.id ? ' selected' : '') + '>' + esc(u.name) + '</option>').join('') + '</select></label></div>' +
      '<p class="err" id="nlerr"></p><div class="row" style="margin-top:8px"><button class="btn primary">Add lead</button><button type="button" class="btn" data-close>Cancel</button></div></form>');
    const f = $('#nlform', m);
    f.name.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!f.name.value.trim()) { $('#nlerr', m).textContent = 'Add a name.'; return; }
      const b = f.querySelector('button.primary'); b.disabled = true; b.textContent = 'Adding…';
      try {
        await api('leadCreate', { lead: { name: f.name.value, phone: prettyPhone(f.phone.value), email: f.email.value.trim(), zip: f.zip.value.trim(), source: f.source.value, note: f.note.value, owner: f.owner.value } });
        await loadLeads(); closeModal(); toast('Lead added'); done();
      } catch (err) { b.disabled = false; b.textContent = 'Add lead'; $('#nlerr', m).textContent = err.message; }
    };
  }

  // Results: leads by source and by ad → contacted → booked → signed, and the money.
  function renderLeadResults() {
    const all = allLeads();
    const days = S.leadDays || 30;
    const since = Date.now() - days * 86400000;
    const list = all.filter((l) => new Date(l.at).getTime() >= since);
    const SIGNED = ['signed', 'scheduled', 'completed', 'paid'];
    const custOf = (l) => l.customerId || (l.status === 'booked' ? ((leadMatch(l) || {}).id || '') : '');
    const jobsOf = (cid) => cid ? S.jobs.filter((j) => j.customerId === cid) : [];
    const row = (name, ls) => {
      const contacted = ls.filter((l) => l.status !== 'new' || l.firstContactAt).length;
      const booked = ls.filter((l) => l.status === 'booked').length;
      const signedJobs = [].concat.apply([], ls.filter((l) => l.status === 'booked').map((l) => jobsOf(custOf(l)).filter((j) => SIGNED.indexOf(j.stage) >= 0)));
      const signedCust = new Set(signedJobs.map((j) => j.customerId)).size;
      const amt = signedJobs.reduce((a, j) => a + (moneyNum(j.price) || 0), 0);
      const lost = ls.filter((l) => l.status === 'lost').length;
      const pct = (n) => ls.length ? ' <span class="muted small">' + Math.round(n * 100 / ls.length) + '%</span>' : '';
      return '<tr><td>' + esc(name) + '</td><td>' + ls.length + '</td><td>' + contacted + pct(contacted) + '</td><td>' + booked + pct(booked) + '</td><td>' + signedCust + pct(signedCust) + '</td><td>' + (amt ? esc(money(amt)) : '—') + '</td><td>' + lost + '</td></tr>';
    };
    const group = (keyFn) => { const g = {}; list.forEach((l) => { const k = keyFn(l); if (k) (g[k] = g[k] || []).push(l); }); return Object.keys(g).sort((a, b) => g[b].length - g[a].length).map((k) => row(k, g[k])).join(''); };
    const head = '<tr><th></th><th>Leads</th><th>Contacted</th><th>Booked</th><th>Signed</th><th>Signed $</th><th>Lost</th></tr>';
    const answered = list.filter((l) => l.firstContactAt).map((l) => (new Date(l.firstContactAt) - new Date(l.at)) / 60000).filter((x) => x >= 0).sort((a, b) => a - b);
    const median = answered.length ? answered[Math.floor(answered.length / 2)] : null;
    const reasons = {}; list.filter((l) => l.status === 'lost').forEach((l) => { const r = l.lostReason || 'No reason given'; reasons[r] = (reasons[r] || 0) + 1; });
    const html = '<a class="back" href="#/leads">← Leads</a><div class="row" style="margin:10px 0 4px"><h1 style="margin:0">Lead results</h1><span class="spacer"></span>' +
      '<div class="pills">' + [[7, '7 days'], [30, '30 days'], [60, '60 days']].map(([d, t]) => '<button type="button" class="pill' + (days === d ? ' on' : '') + '" data-ld="' + d + '">' + t + '</button>').join('') + '</div></div>' +
      '<p class="muted small" style="margin:0 0 14px">' + list.length + ' leads came in the last ' + days + ' days.' + (median != null ? ' Half of them were answered within <b>' + (median < 60 ? Math.round(median) + ' min' : median < 1440 ? Math.round(median / 60) + ' h' : Math.round(median / 1440) + ' days') + '</b>.' : '') +
        ' “Signed” = the customer has a signed, scheduled, completed or paid job; “Signed $” is those jobs’ prices.</p>' +
      '<div class="card" style="overflow-x:auto"><h2 style="margin:0 0 8px">By source</h2><table class="lead-table">' + head + (group((l) => l.source || l.from) || '<tr><td colspan="7" class="muted">No leads in this period.</td></tr>') + (list.length ? row('All', list).replace('<tr>', '<tr class="tot">') : '') + '</table></div>' +
      '<div class="card" style="overflow-x:auto;margin-top:14px"><h2 style="margin:0 0 8px">By promotion <span class="muted small">(the tab in the leads Sheet)</span></h2><table class="lead-table">' + head + (group((l) => l.tab) || '<tr><td colspan="7" class="muted">No Facebook / Instagram leads in this period.</td></tr>') + '</table></div>' +
      '<div class="card" style="overflow-x:auto;margin-top:14px"><h2 style="margin:0 0 8px">By Facebook / Instagram ad</h2><table class="lead-table">' + head + (group((l) => ((l.details || []).find((x) => x[0] === 'Ad') || [])[1]) || '<tr><td colspan="7" class="muted">No ad leads in this period.</td></tr>') + '</table></div>' +
      (Object.keys(reasons).length ? '<div class="card" style="margin-top:14px"><h2 style="margin:0 0 8px">Why leads were lost</h2>' + Object.keys(reasons).sort((a, b) => reasons[b] - reasons[a]).map((r) => '<div class="row"><span>' + esc(r) + '</span><span class="spacer"></span><b>' + reasons[r] + '</b></div>').join('') + '</div>' : '');
    app.innerHTML = shell('leads', html);
    bindShell();
    $$('[data-ld]').forEach((b) => { b.onclick = () => { S.leadDays = Number(b.dataset.ld); renderLeadResults(); }; });
    if (!S.leads || Date.now() - (S.leadsAt || 0) > 60000) loadLeads().then(() => { if (location.hash === '#/leads/results') renderLeadResults(); }).catch(() => {});
  }

  function render() {
    if (!S.pin || !S.user) return renderLogin();
    const h = location.hash.replace(/^#\/?/, '');
    const p = h.split('/');
    if (p[0] === 'customers') return renderCustomers();
    if (p[0] === 'calendar') return renderCalendar();
    if (p[0] === 'settings') return p[1] === 'inspection' ? renderInspSettings() : renderSettings();
    if (p[0] === 'inspect') return p[1] ? renderInspect(p[1]) : renderInspectList();
    S.inspecting = false;
    if (p[0] !== 'new') S.leadPrefill = null; // a lead fills the New customer form only right after "Add to CRM"
    if (p[0] === 'new') return renderCustomerForm('');
    if (p[0] === 'leads') return p[1] === 'results' ? renderLeadResults() : renderLeads();
    if (p[0] === 'texts') return p[1] ? renderTextThread(decodeURIComponent(p[1])) : renderTexts();
    if (p[0] === 'pj' && p[1]) { // from the photo app's upload email: the job that uses this photo folder
      const pid = decodeURIComponent(p[1]);
      const j = (S.jobs || []).filter((x) => x.photoJobId === pid).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
      if (!j) toast('That photo folder is not linked to a customer in the CRM yet.', { bad: true });
      history.replaceState(null, '', j ? '#/c/' + j.customerId + '/j/' + j.id : '#/board');
      return render();
    }
    if (p[0] === 'c' && p[1]) {
      if (p[2] === 'edit') return renderCustomerForm(p[1]);
      if (p[2] === 'j' && p[4] === 'proposal') return renderProposal(p[1], p[3]);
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
