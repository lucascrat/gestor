{
const PRICE = 25, COST = 5, PROFIT = PRICE - COST;
const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const MES_C = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = n => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ymKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function localISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

const now = startOfToday();
let ref = { y: now.getFullYear(), m: now.getMonth() };
let clients = [];
let loaded = false;
let filter = 'todos', query = '', sort = { by: 'venc', asc: true };
let totalLinhas = 100, linhasHist = [], linesMode = 'add';
const busy = new Set();

class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (_) {
    throw new ApiError('Sem conexão com o servidor. Verifique a internet e tente de novo.', 0);
  }
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (res.status === 401 && url !== '/api/login') { showLogin(); throw new ApiError('Sua sessão expirou. Entre novamente.', 401); }
  if (!res.ok) throw new ApiError((data && data.error) || 'Não foi possível concluir. Tente de novo.', res.status);
  return data;
}

function daysTo(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((new Date(y, m - 1, d) - startOfToday()) / 864e5);
}
function fmtDate(iso) { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; }
const digits = s => String(s || '').replace(/\D/g, '');
function waNumber(p) { const d = digits(p); if (!d) return ''; return (d.length === 10 || d.length === 11) ? '55' + d : d; }
function fmtPhone(p) {
  const d = waNumber(p);
  if (!d) return '';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4), n = d.slice(4);
    return `(${ddd}) ${n.slice(0, n.length - 4)}-${n.slice(-4)}`;
  }
  return '+' + d;
}
const telasOf = c => Math.max(0, parseInt(c.telas, 10) || 0);
const isCustom = c => c.valor !== null && c.valor !== undefined && c.valor !== '' && Number.isFinite(Number(c.valor));
const valorOf = c => isCustom(c) ? Number(c.valor) : telasOf(c) * PRICE;
const lucroOf = c => valorOf(c) - telasOf(c) * COST;
function parseMoney(s) {
  const t = String(s || '').trim().replace(/\s|R\$/g, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}
const moneyInput = n => n === null || n === undefined ? '' : Number(n).toFixed(2).replace('.', ',');
const isPaid = (c, k) => Array.isArray(c.pagos) && c.pagos.includes(k);
const curKey = () => ymKey(ref.y, ref.m);
const isExpired = c => { const d = daysTo(c.vencimento); return d !== null && d < 0; };
const firstName = c => (String(c.contato || '').trim().split(/\s+/)[0] || '');

function waLink(c) {
  const n = waNumber(c.whatsapp);
  if (!n) return '';
  const nome = firstName(c);
  const t = telasOf(c);
  const msg = `Olá${nome ? ' ' + nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase() : ''}! Passando para lembrar da mensalidade de ${MESES[ref.m]} da sua TV: ${t} tela${t > 1 ? 's' : ''}, ${brl(valorOf(c))}.${c.vencimento ? ' Vencimento em ' + fmtDate(c.vencimento) + '.' : ''} Obrigado!`;
  return `https://wa.me/${n}?text=${encodeURIComponent(msg)}`;
}

function matches(c, f, k) {
  const d = daysTo(c.vencimento);
  switch (f) {
    case 'pendentes': return !isPaid(c, k) && !isExpired(c);
    case 'pagos': return isPaid(c, k);
    case 'vencendo': return d !== null && d >= 0 && d <= 7;
    case 'vencidos': return isExpired(c);
    case 'semwa': return !waNumber(c.whatsapp);
    default: return true;
  }
}
function searchHit(c, q) {
  if (!q) return true;
  const apps = (c.apps || []).map(a => `${a.app} ${a.mac} ${a.key}`).join(' ');
  const hay = `${c.usuario} ${c.contato} ${digits(c.whatsapp)} ${apps} ${c.obs || ''}`.toLowerCase();
  const qd = digits(q);
  return hay.includes(q) || (qd.length >= 4 && digits(c.whatsapp).includes(qd));
}
function visibleRows() {
  const k = curKey();
  const rows = clients.filter(c => matches(c, filter, k) && searchHit(c, query));
  const dir = sort.asc ? 1 : -1;
  const val = c => {
    switch (sort.by) {
      case 'pago': return isPaid(c, k) ? 1 : 0;
      case 'nome': return String(c.usuario || '').toLowerCase();
      case 'telas': return telasOf(c);
      case 'valor': return valorOf(c);
      default: { const d = daysTo(c.vencimento); return d === null ? 1e9 : d; }
    }
  };
  return rows.sort((a, b) => { const va = val(a), vb = val(b); return va < vb ? -dir : va > vb ? dir : String(a.usuario).localeCompare(String(b.usuario)); });
}

function renderKpis() {
  const k = curKey();
  const ativos = clients.filter(c => !isExpired(c));
  const pagos = clients.filter(c => isPaid(c, k));
  const telasPagas = pagos.reduce((s, c) => s + telasOf(c), 0);
  const receita = pagos.reduce((s, c) => s + valorOf(c), 0);
  const custo = telasPagas * COST;
  const pend = ativos.filter(c => !isPaid(c, k));
  const aReceber = pend.reduce((s, c) => s + valorOf(c), 0);
  const lucroPend = pend.reduce((s, c) => s + lucroOf(c), 0);
  const base = Math.max(ativos.length, pagos.length);
  $('kPagos').textContent = `${pagos.length} de ${base}`;
  $('kPagosS').textContent = base ? `${Math.round(pagos.length / base * 100)}% dos clientes ativos` : 'Nenhum cliente ativo';
  $('kBar').style.width = base ? (pagos.length / base * 100) + '%' : '0';
  $('kReceita').textContent = brl(receita);
  $('kTelas').textContent = `${telasPagas} tela${telasPagas === 1 ? '' : 's'} paga${telasPagas === 1 ? '' : 's'}`;
  $('kCusto').textContent = brl(custo);
  $('kLucro').textContent = brl(receita - custo);
  $('kLucroS').textContent = `${pagos.length} cliente${pagos.length === 1 ? '' : 's'} pagante${pagos.length === 1 ? '' : 's'}`;
  $('kReceber').textContent = brl(aReceber);
  $('kReceberS').textContent = `${pend.length} cliente${pend.length === 1 ? '' : 's'} · lucro de ${brl(lucroPend)}`;

  if (loaded) {
    const usadas = ativos.reduce((s, c) => s + telasOf(c), 0);
    const vencTelas = clients.filter(isExpired).reduce((s, c) => s + telasOf(c), 0);
    const restam = totalLinhas - usadas;
    $('kLinhas').textContent = `${usadas} de ${totalLinhas}`;
    $('kLinhas').classList.toggle('over', restam < 0);
    $('kLinhasS').textContent = restam >= 0 ? `Restam ${restam} linha${restam === 1 ? '' : 's'}` : `${-restam} linha${restam === -1 ? '' : 's'} acima do total`;
    $('kLinhasBar').style.width = Math.min(100, usadas / totalLinhas * 100) + '%';
    $('kLinhasBarWrap').classList.toggle('over', restam < 0);
    $('kLinhasV').textContent = vencTelas ? `${vencTelas} tela${vencTelas === 1 ? '' : 's'} de clientes vencidos não conta${vencTelas === 1 ? '' : 'm'}` : '';
    const ult = [...linhasHist].reverse().find(x => x && x.adicionadas);
    $('kLinhasH').textContent = ult ? `Última compra: +${ult.adicionadas} em ${fmtDate(String(ult.data || ''))}` : '';
  }

  document.querySelectorAll('#chips b[data-c]').forEach(b => {
    b.textContent = clients.filter(c => matches(c, b.dataset.c, k)).length;
  });
  $('mLabel').querySelector('span').textContent = `${MESES[ref.m]} ${ref.y}`;
  $('thPago').firstChild.textContent = `Pago ${MES_C[ref.m].toLowerCase()}/${String(ref.y).slice(2)} `;
}

function dueTag(c) {
  const d = daysTo(c.vencimento);
  if (d === null) return '';
  if (d < 0) return `<span class="tag late">vencido há ${-d} dia${d === -1 ? '' : 's'}</span>`;
  if (d === 0) return '<span class="tag soon">vence hoje</span>';
  if (d <= 3) return `<span class="tag soon">em ${d} dia${d === 1 ? '' : 's'}</span>`;
  return `<span class="tag ok">em ${d} dias</span>`;
}
function appChips(c) {
  const apps = (c.apps || []).filter(a => a && a.app);
  if (!apps.length) return '<span class="muted">—</span>';
  const groups = new Map();
  apps.forEach(a => { const n = String(a.app).trim(); groups.set(n, (groups.get(n) || 0) + 1); });
  const list = [...groups.entries()];
  const shown = list.slice(0, 2).map(([n, q]) => `<span class="app">${esc(n)}${q > 1 ? ' ×' + q : ''}</span>`).join('');
  const more = list.length > 2 ? `<span class="app">+${list.length - 2}</span>` : '';
  return `<div class="apps">${shown}${more}</div>`;
}

function renderTable() {
  const tbody = $('tbody');
  if (!loaded) { tbody.innerHTML = '<tr class="empty"><td colspan="8">Carregando clientes…</td></tr>'; return; }
  if (!clients.length) {
    tbody.innerHTML = '<tr class="empty"><td colspan="8">Nenhum cliente cadastrado ainda. Use “+ Novo cliente” para adicionar o primeiro.</td></tr>';
    $('count').textContent = '';
    return;
  }
  const rows = visibleRows();
  const k = curKey();
  if (!rows.length) {
    tbody.innerHTML = '<tr class="empty"><td colspan="8">Nenhum cliente encontrado com esse filtro.</td></tr>';
  } else {
    tbody.innerHTML = rows.map(c => {
      const paid = isPaid(c, k);
      const t = telasOf(c);
      const phone = waNumber(c.whatsapp)
        ? `<div class="phone">${esc(fmtPhone(c.whatsapp))}</div><a class="wa" href="${esc(waLink(c))}" target="_blank" rel="noopener">${paid ? 'Abrir conversa' : 'Cobrar no WhatsApp'} ↗</a>`
        : '<button class="linkbtn" data-act="addwa">+ Adicionar</button>';
      return `<tr class="row${paid ? ' paid' : ''}${isExpired(c) ? ' expired' : ''}" data-id="${esc(c.id)}">
        <td class="c-pay"><button class="pay" data-act="pay" aria-pressed="${paid}" aria-label="${paid ? 'Desmarcar' : 'Marcar'} ${esc(c.usuario)} como pago em ${MESES[ref.m]}" ${busy.has(c.id) ? 'disabled' : ''}>${CHECK}</button></td>
        <td class="c-name"><div class="nm">${esc(c.usuario)} <span class="tel-m">· ${t} tela${t === 1 ? '' : 's'}</span></div>${c.contato ? `<div class="ct">${esc(c.contato)}</div>` : ''}</td>
        <td class="c-wa">${phone}</td>
        <td class="c-venc"><div class="date">${fmtDate(c.vencimento)}</div>${dueTag(c)}</td>
        <td class="c-telas"><span class="screens">${t}</span></td>
        <td class="c-apps">${appChips(c)}</td>
        <td class="c-valor money">${brl(valorOf(c))}${isCustom(c) ? '<br><span class="tag custom">personalizado</span>' : ''}</td>
        <td class="c-lucro money profit${paid ? '' : ' off'}">${paid ? 'lucro ' + brl(lucroOf(c)) : 'pendente'}</td>
      </tr>`;
    }).join('');
  }
  const lp = rows.filter(c => isPaid(c, k)).reduce((s, c) => s + lucroOf(c), 0);
  $('count').textContent = `Mostrando ${rows.length} de ${clients.length} clientes · lucro pago nesta lista: ${brl(lp)}`;
}
function renderSortHeads() {
  document.querySelectorAll('th.sortable').forEach(th => {
    const on = th.dataset.s === sort.by;
    th.classList.toggle('sorted', on);
    th.querySelector('.arr').textContent = on ? (sort.asc ? '↑' : '↓') : '';
  });
}
function render() { renderKpis(); renderTable(); renderSortHeads(); if (drawerState) renderMonths(); }

let toastT;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2800);
}
function showNote(msg) { const n = $('note'); n.textContent = msg; n.hidden = !msg; }
function upsertLocal(c) {
  const i = clients.findIndex(x => x.id === c.id);
  if (i >= 0) clients[i] = c; else clients.push(c);
}

async function writePagos(id, monthKey) {
  if (busy.has(id)) return;
  const c = clients.find(x => x.id === id);
  if (!c) return;
  const s = new Set(Array.isArray(c.pagos) ? c.pagos : []);
  const nowPaid = !s.has(monthKey);
  nowPaid ? s.add(monthKey) : s.delete(monthKey);
  busy.add(id); render();
  try {
    upsertLocal(await api('PATCH', `/api/clientes/${encodeURIComponent(id)}`, { pagos: [...s].sort() }));
    const [y, m] = monthKey.split('-').map(Number);
    toast(`${c.usuario}: ${MESES[m - 1]}/${y} ${nowPaid ? 'marcado como pago' : 'desmarcado'}`);
  } catch (e) { toast(e.message); }
  finally { busy.delete(id); render(); }
}

/* Drawer */
let drawerState = null;
let lastFocus = null;
function openDrawer(id, focusId) {
  const c = id ? clients.find(x => x.id === id) : null;
  if (id && !c) return;
  lastFocus = document.activeElement;
  drawerState = { id: id || null, year: ref.y, pagos: new Set(), apps: (c ? (c.apps || []) : []).map(a => ({ app: a.app || '', mac: a.mac || '', key: a.key || '' })) };
  $('dTitle').textContent = c ? c.usuario : 'Novo cliente';
  $('fUsuario').value = c ? (c.usuario || '') : '';
  $('fContato').value = c ? (c.contato || '') : '';
  $('fWhats').value = c ? fmtPhone(c.whatsapp) : '';
  $('fVenc').value = c ? (c.vencimento || '') : '';
  $('fTelas').value = c ? telasOf(c) : 1;
  $('fMensal').value = c && isCustom(c) ? moneyInput(c.valor) : '';
  $('fObs').value = c ? (c.obs || '') : '';
  $('fErr').hidden = true;
  $('dDelete').hidden = !c;
  disarmDelete();
  if (!drawerState.apps.length && !c) drawerState.apps.push({ app: '', mac: '', key: '' });
  renderApps(); renderMonths(); updateValor();
  $('scrim').hidden = false; $('drawer').hidden = false;
  setTimeout(() => $(focusId || 'fContato').focus(), 30);
}
function closeDrawer() {
  drawerState = null;
  $('scrim').hidden = true; $('drawer').hidden = true;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
function updateValor() {
  const t = Math.max(0, parseInt($('fTelas').value, 10) || 0);
  const padrao = t * PRICE;
  $('fMensal').placeholder = moneyInput(padrao);
  const v = parseMoney($('fMensal').value);
  if (Number.isNaN(v)) { $('fValor').textContent = 'Valor inválido. Use só números, por exemplo 40 ou 37,50.'; return; }
  const valor = v === null ? padrao : v;
  $('fValor').textContent = `${v === null ? `Padrão: ${t} × R$ 25 = ${brl(padrao)}` : `Valor personalizado (padrão seria ${brl(padrao)})`} · custo ${brl(t * COST)} · lucro ${brl(valor - t * COST)} por mês. Deixe vazio para usar o padrão.`;
}
function renderMonths() {
  if (!drawerState) return;
  const y = drawerState.year;
  $('yLabel').textContent = y;
  const c = drawerState.id ? clients.find(x => x.id === drawerState.id) : null;
  const pagos = c ? new Set(c.pagos || []) : drawerState.pagos;
  $('months').innerHTML = MES_C.map((n, i) => {
    const k = ymKey(y, i);
    const on = pagos.has(k);
    const cur = y === ref.y && i === ref.m;
    return `<button class="mbtn${on ? ' on' : ''}${cur ? ' cur' : ''}" data-k="${k}" aria-pressed="${on}" ${c && busy.has(c.id) ? 'disabled' : ''}>${n}</button>`;
  }).join('');
}
function renderApps() {
  const list = $('appsList');
  list.innerHTML = '';
  drawerState.apps.forEach((a, i) => {
    const row = document.createElement('div');
    row.className = 'appRow';
    row.innerHTML = `
      <input id="app-${i}-n" placeholder="App (ex.: Ibo Player)" aria-label="Nome do app">
      <input id="app-${i}-m" class="mac" placeholder="MAC" aria-label="MAC do app" spellcheck="false">
      <input id="app-${i}-k" placeholder="Key / código" aria-label="Device key ou código" spellcheck="false">
      <button class="rm" aria-label="Remover app" title="Remover">×</button>`;
    const [n, m, k] = row.querySelectorAll('input');
    n.value = a.app; m.value = a.mac; k.value = a.key;
    n.addEventListener('input', () => { a.app = n.value; });
    m.addEventListener('input', () => { a.mac = m.value; });
    k.addEventListener('input', () => { a.key = k.value; });
    row.querySelector('.rm').addEventListener('click', () => { drawerState.apps.splice(i, 1); renderApps(); });
    list.appendChild(row);
  });
  if (!drawerState.apps.length) {
    const p = document.createElement('div'); p.className = 'hint'; p.textContent = 'Nenhum app cadastrado.'; list.appendChild(p);
  }
}
let delTimer;
function disarmDelete() { const b = $('dDelete'); b.classList.remove('armed'); b.textContent = 'Excluir'; clearTimeout(delTimer); }

async function saveDrawer() {
  const usuario = $('fUsuario').value.trim();
  const telas = parseInt($('fTelas').value, 10);
  const err = $('fErr');
  const fail = (msg, field) => { err.textContent = msg; err.hidden = false; $(field).focus(); };
  if (!usuario) return fail('Informe o usuário do painel.', 'fUsuario');
  if (!(telas >= 1)) return fail('Informe pelo menos 1 tela.', 'fTelas');
  const w = digits($('fWhats').value);
  if (w && w.length < 10) return fail('WhatsApp incompleto: use DDD + número.', 'fWhats');
  const valor = parseMoney($('fMensal').value);
  if (Number.isNaN(valor)) return fail('Mensalidade inválida. Use só números, por exemplo 40 ou 37,50.', 'fMensal');
  err.hidden = true;
  const body = {
    usuario,
    contato: $('fContato').value.trim(),
    whatsapp: waNumber(w),
    vencimento: $('fVenc').value || '',
    telas,
    valor,
    apps: drawerState.apps.map(a => ({ app: a.app.trim(), mac: a.mac.trim(), key: a.key.trim() })).filter(a => a.app || a.mac || a.key),
    obs: $('fObs').value.trim()
  };
  const btn = $('dSave'); btn.disabled = true;
  try {
    const saved = drawerState.id
      ? await api('PATCH', `/api/clientes/${encodeURIComponent(drawerState.id)}`, body)
      : await api('POST', '/api/clientes', { ...body, pagos: [...drawerState.pagos].sort() });
    upsertLocal(saved);
    toast(`${usuario} salvo`);
    closeDrawer();
    render();
  } catch (e) { err.textContent = e.message; err.hidden = false; }
  finally { btn.disabled = false; }
}
async function deleteClient() {
  const b = $('dDelete');
  if (!b.classList.contains('armed')) {
    b.classList.add('armed'); b.textContent = 'Confirmar exclusão';
    delTimer = setTimeout(disarmDelete, 4000);
    return;
  }
  const id = drawerState.id, name = $('dTitle').textContent;
  disarmDelete();
  try {
    await api('DELETE', `/api/clientes/${encodeURIComponent(id)}`);
    clients = clients.filter(c => c.id !== id);
    toast(`${name} excluído`);
    closeDrawer();
    render();
  } catch (e) { toast(e.message); }
}

/* Linhas */
function openLines(mode) {
  const box = $('linesEdit'), inp = $('fLinhas');
  if (!box.hidden && linesMode === mode) { box.hidden = true; return; }
  linesMode = mode;
  box.hidden = false;
  inp.value = mode === 'add' ? '' : totalLinhas;
  inp.placeholder = mode === 'add' ? 'Quantas?' : 'Novo total';
  inp.setAttribute('aria-label', mode === 'add' ? 'Quantidade de linhas a adicionar' : 'Novo total de linhas');
  $('linesSave').textContent = mode === 'add' ? 'Adicionar' : 'Salvar';
  inp.focus();
}
async function saveLinhas() {
  const v = parseInt($('fLinhas').value, 10);
  if (!(v >= 1)) { toast(linesMode === 'add' ? 'Informe quantas linhas quer adicionar.' : 'Informe um total de linhas maior que zero.'); return; }
  const novo = linesMode === 'add' ? totalLinhas + v : v;
  const entry = linesMode === 'add' ? { data: localISO(), adicionadas: v, total: novo } : { data: localISO(), ajuste: novo - totalLinhas, total: novo };
  const b = $('linesSave'); b.disabled = true;
  try {
    const saved = await api('PUT', '/api/config/linhas', { total: novo, historico: [...linhasHist, entry].slice(-50) });
    totalLinhas = saved.total; linhasHist = saved.historico;
    $('linesEdit').hidden = true;
    toast(linesMode === 'add' ? `+${v} linhas adicionadas. Total: ${novo}` : `Total de linhas: ${novo}`);
    render();
  } catch (e) { toast(e.message); }
  finally { b.disabled = false; }
}

/* Carregamento */
let refreshing = false;
async function loadAll(silent) {
  if (refreshing) return;
  refreshing = true;
  try {
    const [list, linhas] = await Promise.all([api('GET', '/api/clientes'), api('GET', '/api/config/linhas')]);
    clients = list;
    totalLinhas = linhas.total || 100;
    linhasHist = Array.isArray(linhas.historico) ? linhas.historico : [];
    loaded = true;
    showNote('');
    if (drawerState && drawerState.id && !clients.some(c => c.id === drawerState.id)) closeDrawer();
    render();
  } catch (e) {
    if (e.status !== 401 && !silent) showNote(e.message);
  } finally { refreshing = false; }
}
function showLogin() {
  $('appView').hidden = true;
  closeDrawer();
  $('loginView').hidden = false;
  setTimeout(() => $('lUser').focus(), 30);
}
function showApp() {
  $('loginView').hidden = true;
  $('appView').hidden = false;
  render();
  loadAll(false);
}

/* Eventos */
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('lBtn'), err = $('lErr');
  btn.disabled = true; err.hidden = true;
  try {
    await api('POST', '/api/login', { usuario: $('lUser').value.trim(), senha: $('lPass').value });
    $('lPass').value = '';
    showApp();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  finally { btn.disabled = false; }
});
$('logoutBtn').addEventListener('click', async () => {
  try { await api('POST', '/api/logout'); } catch (_) {}
  clients = []; loaded = false;
  showLogin();
});
$('tbody').addEventListener('click', e => {
  const tr = e.target.closest('tr.row');
  if (!tr || e.target.closest('a')) return;
  const id = tr.dataset.id;
  const act = e.target.closest('[data-act]');
  if (act && act.dataset.act === 'pay') { writePagos(id, curKey()); return; }
  if (act && act.dataset.act === 'addwa') { openDrawer(id, 'fWhats'); return; }
  openDrawer(id);
});
$('chips').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b));
  renderTable();
});
let searchT;
$('search').addEventListener('input', e => { clearTimeout(searchT); searchT = setTimeout(() => { query = e.target.value.trim().toLowerCase(); renderTable(); }, 120); });
document.querySelectorAll('th.sortable').forEach(th => th.addEventListener('click', () => {
  if (sort.by === th.dataset.s) sort.asc = !sort.asc; else { sort.by = th.dataset.s; sort.asc = th.dataset.s !== 'pago'; }
  renderTable(); renderSortHeads();
}));
$('mPrev').addEventListener('click', () => { ref.m--; if (ref.m < 0) { ref.m = 11; ref.y--; } render(); });
$('mNext').addEventListener('click', () => { ref.m++; if (ref.m > 11) { ref.m = 0; ref.y++; } render(); });
$('newBtn').addEventListener('click', () => openDrawer(null, 'fUsuario'));
$('linesAddBtn').addEventListener('click', () => openLines('add'));
$('linesEditBtn').addEventListener('click', () => openLines('set'));
$('linesSave').addEventListener('click', saveLinhas);
$('fLinhas').addEventListener('keydown', e => { if (e.key === 'Enter') saveLinhas(); });
$('dClose').addEventListener('click', closeDrawer);
$('dCancel').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
$('dSave').addEventListener('click', saveDrawer);
$('dDelete').addEventListener('click', deleteClient);
$('fTelas').addEventListener('input', updateValor);
$('fMensal').addEventListener('input', updateValor);
$('addApp').addEventListener('click', () => { drawerState.apps.push({ app: '', mac: '', key: '' }); renderApps(); $(`app-${drawerState.apps.length - 1}-n`).focus(); });
$('yPrev').addEventListener('click', () => { drawerState.year--; renderMonths(); });
$('yNext').addEventListener('click', () => { drawerState.year++; renderMonths(); });
$('months').addEventListener('click', e => {
  const b = e.target.closest('.mbtn'); if (!b || !drawerState) return;
  const k = b.dataset.k;
  if (drawerState.id) writePagos(drawerState.id, k);
  else { drawerState.pagos.has(k) ? drawerState.pagos.delete(k) : drawerState.pagos.add(k); renderMonths(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawerState) closeDrawer(); });
$('copyCsv').addEventListener('click', () => {
  const k = curKey();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Usuário', 'Nome', 'WhatsApp', 'Vencimento', 'Telas', 'Mensalidade', `Pago ${MESES[ref.m]}/${ref.y}`, 'Lucro', 'Apps'];
  const lines = visibleRows().map(c => {
    const t = telasOf(c), p = isPaid(c, k);
    const apps = (c.apps || []).map(a => [a.app, a.mac && 'MAC ' + a.mac, a.key && 'key ' + a.key].filter(Boolean).join(' ')).join(' | ');
    return [c.usuario, c.contato, fmtPhone(c.whatsapp), fmtDate(c.vencimento), t, valorOf(c).toFixed(2).replace('.', ','), p ? 'Sim' : 'Não', p ? lucroOf(c).toFixed(2).replace('.', ',') : '0', apps].map(q).join(';');
  });
  const csv = [head.map(q).join(';'), ...lines].join('\n');
  navigator.clipboard.writeText(csv).then(() => toast('CSV copiado. Cole no Excel ou Google Sheets.'))
    .catch(() => {
      const ta = document.createElement('textarea'); ta.value = csv; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('CSV copiado.'); } catch (_) { toast('Não foi possível copiar.'); }
      ta.remove();
    });
});
window.addEventListener('focus', () => { if (!$('appView').hidden && !drawerState) loadAll(true); });
setInterval(() => { if (!$('appView').hidden && !drawerState && !document.hidden) loadAll(true); }, 30000);

/* App instalável */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
window.addEventListener('appinstalled', () => { installEvt = null; $('installBtn').hidden = true; toast('App instalado. Abra pelo ícone na tela inicial.'); });
$('installBtn').addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  try { await installEvt.userChoice; } catch (_) {}
  installEvt = null; $('installBtn').hidden = true;
});
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let tipSeen = false;
try { tipSeen = localStorage.getItem('gestor-ios-tip') === '1'; } catch (_) {}
if (isIOS && !standalone && !tipSeen) $('iosTip').hidden = false;
$('iosTipClose').addEventListener('click', () => {
  $('iosTip').hidden = true;
  try { localStorage.setItem('gestor-ios-tip', '1'); } catch (_) {}
});

api('GET', '/api/session')
  .then(s => (s && s.ok ? showApp() : showLogin()))
  .catch(() => showLogin());
}
