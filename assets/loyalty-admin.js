import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const FN_URL = `${SUPABASE_URL}/functions/v1/admin-create-client`;
const $ = (id) => document.getElementById(id);

let clients = [];
let tiers = [];
let selectedId = null;

function readSession() {
  try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
async function getToken() {
  const s = readSession();
  if (!s?.access_token) throw new Error('Sesión no iniciada');
  return s.access_token;
}
async function api(path, options = {}) {
  const token = await getToken();
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers||{}) };
  if (options.prefer) headers.Prefer = options.prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...options, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error((data && (data.message || data.error_description || data.error)) || `Error ${res.status}`);
  return data;
}
async function fnCall(body) {
  const token = await getToken();
  const res = await fetch(FN_URL, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}
function toast(msg) {
  const t = $('toast'); if (!t) { console.log(msg); return; }
  t.textContent = msg; t.hidden = false; clearTimeout(t._timer); t._timer = setTimeout(()=>{t.hidden=true;}, 3200);
}
function showErr(id, msg) { const el=$(id); if(!el) return; el.textContent=msg; el.hidden=!msg; }
function esc(s){ return String(s??'').replace(/[&<>"']/g, m=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m])); }

function selected() { return clients.find(c => c.id === selectedId) || null; }

async function loadLoyalty() {
  try {
    const [c, t] = await Promise.all([
      api('loyalty_clients?select=id,name,username,tier,stamps,active,created_at&order=created_at.desc'),
      api('loyalty_tiers?select=tier,name,discounts&order=tier.asc')
    ]);
    clients = c || [];
    tiers = t || [];
    if (selectedId && !clients.find(x=>x.id===selectedId)) selectedId = null;
    renderClients();
    renderDetail();
    renderTiersEditor();
  } catch (e) {
    // silently ignore when not logged as admin / table missing yet
    console.warn('loyalty load', e.message);
  }
}

function tierName(t) { return ({gold:'Dorado',green:'Verde',violet:'Violeta'})[t] || t; }

function renderClients() {
  const list = $('loyalty-clients-list');
  const empty = $('loyalty-clients-empty');
  if (!list) return;
  list.innerHTML = '';
  if (!clients.length) { if(empty) empty.hidden=false; return; }
  if(empty) empty.hidden=true;
  clients.forEach(c => {
    const li = document.createElement('li');
    li.className = 'mini-item';
    li.innerHTML = `
      <div>
        <strong>${esc(c.name)}</strong>
        <span class="mini-item__meta">@${esc(c.username)} · ${tierName(c.tier)} · ${c.stamps}/8 sellos</span>
      </div>
      <button class="btn btn--small" type="button" data-sel="${esc(c.id)}">Ver</button>`;
    li.querySelector('[data-sel]').addEventListener('click', ()=>{ selectedId=c.id; renderClients(); renderDetail(); });
    if (c.id === selectedId) li.style.outline = '2px solid var(--accent, #c9a84c)';
    list.appendChild(li);
  });
}

function renderDetail() {
  const c = selected();
  const empty = $('loyalty-detail-empty');
  const box = $('loyalty-detail');
  if (!c) { if(empty) empty.hidden=false; if(box) box.hidden=true; return; }
  if(empty) empty.hidden=true; if(box) box.hidden=false;
  $('ld-name').textContent = c.name;
  $('ld-user').textContent = `@${c.username}`;
  $('ld-tier').value = c.tier;
  $('ld-stamps-count').textContent = String(c.stamps);
  renderStamps(c);
}

function renderStamps(c) {
  const wrap = $('ld-stamps');
  if (!wrap) return;
  wrap.innerHTML = '';
  const tierDiscounts = (tiers.find(t=>t.tier===c.tier)?.discounts) || {};
  for (let i=1;i<=8;i++) {
    const b = document.createElement('button');
    b.type='button';
    b.className='btn btn--small';
    const marked = i <= c.stamps;
    const reward = tierDiscounts[String(i)] || '';
    b.textContent = marked ? '✓' : (reward || String(i));
    b.style.minHeight='44px';
    b.style.borderColor = marked ? 'var(--accent,#c9a84c)' : '';
    b.style.background = marked ? 'rgba(201,168,76,.18)' : '';
    b.title = reward ? `Sello ${i}: ${reward}` : `Sello ${i}`;
    b.addEventListener('click', () => { c.stamps = (c.stamps === i ? i-1 : i); $('ld-stamps-count').textContent=String(c.stamps); renderStamps(c); renderClients(); });
    wrap.appendChild(b);
  }
}

async function saveDetail() {
  const c = selected(); if (!c) return;
  showErr('loyalty-detail-error','');
  try {
    c.tier = $('ld-tier').value;
    await api(`loyalty_clients?id=eq.${c.id}`, {
      method:'PATCH', prefer:'return=minimal',
      body: JSON.stringify({ tier: c.tier, stamps: c.stamps })
    });
    toast('Tarjeta guardada.');
    await loadLoyalty();
    selectedId = c.id; renderDetail(); renderClients();
  } catch(e) { showErr('loyalty-detail-error', e.message); }
}

async function createClient(ev) {
  ev.preventDefault();
  showErr('loyalty-client-error','');
  const name = $('lc-name').value.trim();
  const username = $('lc-username').value.trim().toLowerCase();
  const password = $('lc-password').value;
  const tier = $('lc-tier').value;
  if (!name || !username || !password) { showErr('loyalty-client-error','Completá nombre, usuario y contraseña.'); return; }
  const btn = ev.submitter || $('loyalty-client-form').querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await fnCall({ action:'create_client', name, username, password, tier });
    $('loyalty-client-form').reset();
    toast(`Cliente creado. Usuario: ${username}`);
    await loadLoyalty();
  } catch(e) { showErr('loyalty-client-error', e.message); }
  finally { btn.disabled = false; }
}

async function resetPassword() {
  const c = selected(); if (!c) return;
  const pass = prompt(`Nueva contraseña para ${c.name} (@${c.username}):`);
  if (!pass) return;
  if (pass.length < 6) { alert('Mínimo 6 caracteres.'); return; }
  try { await fnCall({ action:'reset_password', client_id: c.id, password: pass }); toast('Contraseña actualizada.'); }
  catch(e) { showErr('loyalty-detail-error', e.message); }
}

async function deleteClient() {
  const c = selected(); if (!c) return;
  if (!confirm(`¿Eliminar a ${c.name} (@${c.username})? Se borra su acceso y su tarjeta.`)) return;
  try { await fnCall({ action:'delete_client', client_id: c.id }); selectedId=null; toast('Cliente eliminado.'); await loadLoyalty(); }
  catch(e) { showErr('loyalty-detail-error', e.message); }
}

function renderTiersEditor() {
  const wrap = $('loyalty-tiers-editor');
  if (!wrap) return;
  const names = {gold:'Nivel 1 · Dorado', green:'Nivel 2 · Verde', violet:'Nivel 3 · Violeta'};
  wrap.innerHTML = '';
  ['gold','green','violet'].forEach(tier => {
    const t = tiers.find(x=>x.tier===tier) || {tier, name:names[tier], discounts:{}};
    const card = document.createElement('div');
    card.className = 'service-editor';
    card.style.display='block';
    card.innerHTML = `<p class="mono-label" style="margin-bottom:8px">${names[tier]}</p>`;
    const grid = document.createElement('div');
    grid.style.display='grid'; grid.style.gridTemplateColumns='repeat(4,minmax(0,1fr))'; grid.style.gap='8px';
    for (let i=1;i<=8;i++) {
      const field = document.createElement('label');
      field.className='field'; field.style.gap='4px';
      field.innerHTML = `<span style="font-size:12px">Sello ${i}</span>`;
      const inp = document.createElement('input');
      inp.type='text'; inp.maxLength=24; inp.placeholder='-';
      inp.value = (t.discounts && t.discounts[String(i)]) || '';
      inp.dataset.tier = tier; inp.dataset.slot = String(i);
      field.appendChild(inp); grid.appendChild(field);
    }
    card.appendChild(grid);
    wrap.appendChild(card);
  });
}

async function saveTiers() {
  showErr('loyalty-tiers-error','');
  try {
    const byTier = {gold:{},green:{},violet:{}};
    document.querySelectorAll('#loyalty-tiers-editor input[data-tier]').forEach(inp => {
      const v = inp.value.trim();
      if (v) byTier[inp.dataset.tier][inp.dataset.slot] = v;
    });
    for (const tier of ['gold','green','violet']) {
      await api(`loyalty_tiers?tier=eq.${tier}`, {
        method:'PATCH', prefer:'return=minimal',
        body: JSON.stringify({ discounts: byTier[tier] })
      });
    }
    toast('Beneficios guardados.');
    await loadLoyalty();
  } catch(e) { showErr('loyalty-tiers-error', e.message); }
}

function wire() {
  const form = $('loyalty-client-form');
  if (form) form.addEventListener('submit', createClient);
  const saveBtn = $('ld-save'); if (saveBtn) saveBtn.addEventListener('click', saveDetail);
  const passBtn = $('ld-pass'); if (passBtn) passBtn.addEventListener('click', resetPassword);
  const delBtn = $('ld-delete'); if (delBtn) delBtn.addEventListener('click', deleteClient);
  const minus = $('ld-minus'); if (minus) minus.addEventListener('click', ()=>{ const c=selected(); if(!c) return; c.stamps=Math.max(0,c.stamps-1); $('ld-stamps-count').textContent=String(c.stamps); renderStamps(c); renderClients(); });
  const plus = $('ld-plus'); if (plus) plus.addEventListener('click', ()=>{ const c=selected(); if(!c) return; c.stamps=Math.min(8,c.stamps+1); $('ld-stamps-count').textContent=String(c.stamps); renderStamps(c); renderClients(); });
  const reset = $('ld-reset'); if (reset) reset.addEventListener('click', ()=>{ const c=selected(); if(!c) return; c.stamps=0; $('ld-stamps-count').textContent='0'; renderStamps(c); renderClients(); });
  const tierSel = $('ld-tier'); if (tierSel) tierSel.addEventListener('change', ()=>{ const c=selected(); if(!c) return; c.tier=tierSel.value; renderStamps(c); renderClients(); });
  const saveTiersBtn = $('loyalty-tiers-save'); if (saveTiersBtn) saveTiersBtn.addEventListener('click', saveTiers);

  // load when panel becomes visible (tab click) and also on demand
  document.addEventListener('click', (e) => {
    const tab = e.target.closest && e.target.closest('#tab-loyalty');
    if (tab) loadLoyalty();
  });
  // if landing directly (unlikely) try load after a bit
  setTimeout(()=>{ if (readSession()) loadLoyalty(); }, 1200);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
