const STORE = 'kstream-data-v1';
const CLOUD = 'kstream-cloud-v1';
const DIRTY = 'kstream-pending-sync-v1';
// Servicios ocultos solo del apartado Vence; los registros originales no se modifican.
const HIDDEN_DUE = 'kstream-hidden-due-v1';
const DEFAULT_CLOUD = {url:'https://irjbbiiwiytkioyeujvr.supabase.co',key:'sb_publishable_Mx3OG5aLCC54zmcwOnKz4w_vj9BZCHw'};
const $ = (s, root = document) => root.querySelector(s);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const fmtMoney = value => new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(value)||0);
const fmtDate = value => value ? new Intl.DateTimeFormat('es-CO',{day:'numeric',month:'short',year:'numeric'}).format(new Date(`${value}T12:00:00`)) : '—';
const id = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
let data, page = 'Inicio', query = '', reportDate = dateToday(), cloudClient = null, cloudUser = null, syncTimer;

async function boot(){
  try { data = JSON.parse(localStorage.getItem(STORE)); } catch {}
  if (!data) {
    data = {customers:[], expenses:[], settings:{renewalWindowDays:3,businessName:'K_STREAM+',currency:'COP',monthlyPeriod:'2026'}};
    localStorage.setItem(STORE, JSON.stringify(data));
  }
  window.addEventListener('online',()=>{if(cloudUser&&localStorage.getItem(DIRTY))syncNow();});
  data.customers ||= []; data.expenses ||= []; data.settings ||= {renewalWindowDays:3,businessName:'K_STREAM+',currency:'COP'};
  const cloud = readCloud();
  if (cloud.url && cloud.key) {
    try {
      const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
      cloudClient = createClient(cloud.url, cloud.key);
      cloudClient.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY' && session?.user) {
          setTimeout(() => { connectAccount(session.user); openPasswordDialog(); }, 0);
        }
        if (event === 'SIGNED_OUT') { cloudUser = null; render(); }
      });
      const {data:{session}} = await cloudClient.auth.getSession();
      if (session) await connectAccount(session.user);
    } catch (error) { console.warn('Nube no disponible',error); }
  }
  render();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
function readCloud(){ try{return JSON.parse(localStorage.getItem(CLOUD))||DEFAULT_CLOUD;}catch{return DEFAULT_CLOUD;} }
function save(){ localStorage.setItem(STORE,JSON.stringify(data)); localStorage.setItem(DIRTY,'1'); render(); scheduleSync(); }
function scheduleSync(){ if (!cloudUser || !cloudClient) return; clearTimeout(syncTimer); syncTimer=setTimeout(syncNow,900); }
async function connectAccount(user){
  cloudUser=user;
  const {data:remote,error}=await cloudClient.from('kstream_backups').select('payload').eq('owner_id',user.id).maybeSingle();
  if(error){ toast(`No se pudo leer la nube: ${error.message}`); render(); return; }
  if(remote?.payload){ if(localStorage.getItem(DIRTY)) await syncNow(); else {data=remote.payload; localStorage.setItem(STORE,JSON.stringify(data));} }
  else await syncNow();
  render(); toast('Cuenta conectada y datos sincronizados');
}
async function syncNow(){
  if(!cloudUser||!cloudClient)return;
  const {error}=await cloudClient.from('kstream_backups').upsert({owner_id:cloudUser.id,payload:data,updated_at:new Date().toISOString()},{onConflict:'owner_id'});
  if(error){localStorage.setItem(DIRTY,'1');toast(`No se sincronizó. Se conserva en este dispositivo: ${error.message}`);return;}
  localStorage.removeItem(DIRTY);
  render();
}
function statusOf(c){
  const days=c.dueDate?Math.floor((new Date(`${c.dueDate}T12:00:00`)-new Date(`${dateToday()}T12:00:00`))/86400000):null;
  return {days,state:days===null?'SIN FECHA':days<=0?'VENCIDA':days<=Number(data.settings.renewalWindowDays||3)?'POR VENCER':'ACTIVA'};
}
function dueDate(c){ if(!c.saleDate)return ''; const date=new Date(`${c.serviceStartDate||c.saleDate}T12:00:00`); date.setDate(date.getDate()+Number(c.duration||30)); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function isRenewed(c){ return data.customers.some(next=>next.renewalOf===c.id); }
function hiddenDueIds(){ try { const value=JSON.parse(localStorage.getItem(HIDDEN_DUE)||'[]'); return new Set(Array.isArray(value)?value:[]); } catch { return new Set(); } }
function dueRows(){ const hidden=hiddenDueIds(); return data.customers.filter(c=>!isRenewed(c)&&!hidden.has(c.id)).map(c=>({...c,dueDate:dueDate(c),...statusOf({...c,dueDate:dueDate(c)})})).filter(c=>c.days!==null&&c.days<=Number(data.settings.renewalWindowDays||3)&&c.renewal!=='NO RENUEVA').sort((a,b)=>a.days-b.days); }
function hideDueService(recordId){ const c=data.customers.find(x=>x.id===recordId); if(!c)return; if(!confirm(`¿Quitar ${c.customer} · ${c.product} del apartado Vence?\n\nSu registro, venta, ganancia e historial se conservarán intactos en KStream.`))return; const hidden=hiddenDueIds(); hidden.add(recordId); localStorage.setItem(HIDDEN_DUE,JSON.stringify([...hidden])); render(); toast('Quitado de Vence. El registro sigue guardado.'); }
function render(){
  const active=data.customers.filter(c=>!isRenewed(c)&&statusOf({...c,dueDate:dueDate(c)}).state==='ACTIVA');
  const due=dueRows(); const today=dateToday();
  const todaySales=data.customers.filter(c=>c.saleDate===today).reduce((n,c)=>n+Number(c.price||0),0);
  const todayProfit=data.customers.filter(c=>c.saleDate===today).reduce((n,c)=>n+Number(c.price||0)-Number(c.cost||0),0);
  const net=data.customers.reduce((n,c)=>n+Number(c.price||0)-Number(c.cost||0),0)-data.expenses.reduce((n,e)=>n+Number(e.amount||0),0);
  const pages=['Inicio','Clientes','Por vencer','Gastos','Ganancias'];
  $('#app').innerHTML=`<div class="layout"><aside class="sidebar"><div class="brand"><span class="brand-mark">K</span><span>K_STREAM+<small>GESTIÓN</small></span></div><nav>${pages.map(p=>`<button class="nav-item ${page===p?'selected':''}" data-page="${p}"><span class="nav-icon">${({Inicio:'⌂',Clientes:'♙','Por vencer':'◷',Gastos:'↗',Ganancias:'▥'})[p]}</span>${p}${p==='Por vencer'&&due.length?`<i>${due.length}</i>`:''}</button>`).join('')}</nav><div class="side-bottom"><div class="privacy-note"><span class="privacy-dot ${cloudUser?'online':''}"></span><span>${cloudUser?'Copia en la nube activa':'Guardado en este iPhone'}</span></div><button class="nav-item" data-page="Ajustes"><span class="nav-icon">⚙</span>Ajustes</button><button class="account-chip" id="account-open"><span class="avatar">${cloudUser?'✓':'K'}</span><span>${cloudUser?esc(cloudUser.email):'Conectar cuenta'}<small>${cloudUser?'Sincronizado':'Acceso y respaldo'}</small></span><span class="more">···</span></button></div></aside><main class="main"><header class="topbar"><div><div class="eyebrow">${esc(page==='Inicio'?'RESUMEN DE HOY':page.toUpperCase())}</div><h1>${esc(page==='Inicio'?'Tu negocio, al día':page)}</h1></div><div class="top-actions"><span class="today-label">${fmtDate(today)}</span><button class="button primary" id="add-record">＋ <span>Nueva venta</span></button></div></header>${!cloudUser?`<div class="local-banner"><span>◉</span><span><b>Modo local.</b> Tus cambios se guardan en este navegador. Conecta una cuenta desde “Conectar cuenta” para activarlos en nube y verlos en tus dispositivos.</span><button id="banner-connect">Conectar</button></div>`:''}<section class="content">${renderPage({active,due,todaySales,todayProfit,net})}</section></main><nav class="mobile-nav">${pages.map(p=>`<button class="${page===p?'selected':''}" data-page="${p}"><span>${({Inicio:'⌂',Clientes:'♙','Por vencer':'◷',Gastos:'↗',Ganancias:'▥'})[p]}</span>${p==='Por vencer'&&due.length?`<i>${due.length}</i>`:''}<small>${p==='Inicio'?'Inicio':p==='Por vencer'?'Vence':p}</small></button>`).join('')}<button data-page="Ajustes"><span>⚙</span><small>Más</small></button></nav></div>`;
  document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{page=b.dataset.page;query='';render();}));
  $('#add-record')?.addEventListener('click',()=>openCustomer()); $('#account-open')?.addEventListener('click',()=>openAccount()); $('#banner-connect')?.addEventListener('click',()=>openAccount());
  $('#search')?.addEventListener('input',e=>{query=e.target.value;const pos=e.target.selectionStart;render();const next=$('#search');next?.focus();next?.setSelectionRange(pos,pos);});
  document.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>openCustomer(b.dataset.edit)));
  document.querySelectorAll('[data-hide-due]').forEach(b=>b.addEventListener('click',()=>hideDueService(b.dataset.hideDue))); 
  document.querySelectorAll('[data-delete]').forEach(b=>b.addEventListener('click',()=>deleteCustomer(b.dataset.delete)));
  document.querySelectorAll('[data-new-sale]').forEach(b=>b.addEventListener('click',()=>newSaleForCustomer(b.dataset.newSale)));
  document.querySelectorAll('[data-expense-edit]').forEach(b=>b.addEventListener('click',()=>openExpense(b.dataset.expenseEdit)));
  document.querySelectorAll('[data-expense-delete]').forEach(b=>b.addEventListener('click',()=>deleteExpense(b.dataset.expenseDelete)));
  $('#add-expense')?.addEventListener('click',()=>openExpense());
  $('#backup-export')?.addEventListener('click',exportBackup); $('#backup-import')?.addEventListener('change',importBackup);
  $('#connect-open')?.addEventListener('click',openAccount); $('#signout')?.addEventListener('click',signOut); $('#password-change')?.addEventListener('click',openPasswordDialog);
}
function renderPage(m){
 if(page==='Inicio')return `<div class="stats-grid"><article class="stat-card"><span>Ventas de hoy</span><b>${fmtMoney(m.todaySales)}</b><small>Ingresos registrados hoy</small><em class="stat-symbol lilac">↗</em></article><article class="stat-card"><span>Ganancia de hoy</span><b>${fmtMoney(m.todayProfit)}</b><small>Ventas menos costo</small><em class="stat-symbol green">＋</em></article><article class="stat-card"><span>Servicios activos</span><b>${m.active.length}</b><small>Renovación en más de ${data.settings.renewalWindowDays} días</small><em class="stat-symbol blue">♙</em></article><article class="stat-card"><span>Por vencer</span><b>${m.due.length}</b><small>Vencidos o dentro de ${data.settings.renewalWindowDays} días</small><em class="stat-symbol amber">◷</em></article></div><div class="dashboard-grid"><section class="panel"><div class="panel-heading"><div><h2>Renovaciones pendientes</h2><p>Servicios vencidos o próximos a vencer</p></div><button class="text-button" data-page="Por vencer">Ver todos →</button></div>${m.due.length?`<div class="due-list">${m.due.slice(0,6).map(c=>dueCard(c)).join('')}</div>`:`<div class="empty-state"><span>✓</span><b>Todo al día</b><p>No hay renovaciones urgentes.</p></div>`}</section><section class="panel balance-panel"><div class="panel-heading"><div><h2>Dinero que debería tener</h2><p>Ganancias registradas menos gastos</p></div><span class="balance-icon">$</span></div><div class="balance-value">${fmtMoney(m.net)}</div><div class="balance-foot"><span>Ganancia total</span><b>${fmtMoney(data.customers.reduce((n,c)=>n+Number(c.price||0)-Number(c.cost||0),0))}</b></div><div class="balance-foot"><span>Gastos registrados</span><b>− ${fmtMoney(data.expenses.reduce((n,e)=>n+Number(e.amount||0),0))}</b></div><button class="button secondary full" data-page="Gastos">Ver gastos →</button></section></div><section class="panel recent-panel"><div class="panel-heading"><div><h2>Ventas recientes</h2><p>Últimos servicios registrados</p></div><button class="text-button" data-page="Clientes">Todos los clientes →</button></div>${customerTable(data.customers.slice().sort((a,b)=>(b.saleDate||'').localeCompare(a.saleDate||'')).slice(0,6),false)}</section>`;
 if(page==='Clientes'){
   const q=query.toLocaleLowerCase('es'); const filtered=data.customers.filter(c=>[c.customer,c.phone,c.product,c.email].some(x=>String(x||'').toLocaleLowerCase('es').includes(q))).sort((a,b)=>(b.saleDate||'').localeCompare(a.saleDate||''));
   return `<section class="panel table-panel"><div class="panel-heading table-heading"><div><h2>Todos los servicios</h2><p>${data.customers.length} registros · cada renovación conserva su propio historial</p></div><div class="table-tools"><label class="search"><span>⌕</span><input id="search" placeholder="Buscar cliente, producto…" value="${esc(query)}"></label><button class="button primary" id="add-record">＋ Nueva venta</button></div></div>${customerTable(filtered,true)}</section>`;
 }
 if(page==='Por vencer'){const overdue=m.due.filter(c=>c.days<=0),soon=m.due.filter(c=>c.days>0);return `<div class="due-columns"><section class="panel"><div class="panel-heading"><div><h2>Vencidos</h2><p>Contacta para ofrecer una renovación</p></div><span class="count-pill red">${overdue.length}</span></div>${overdue.length?overdue.map(c=>dueCard(c,true)).join(''):`<div class="empty-state compact">No hay servicios vencidos.</div>`}</section><section class="panel"><div class="panel-heading"><div><h2>Vencen pronto</h2><p>Dentro de ${data.settings.renewalWindowDays} días</p></div><span class="count-pill amber">${soon.length}</span></div>${soon.length?soon.map(c=>dueCard(c,true)).join(''):`<div class="empty-state compact">No hay vencimientos próximos.</div>`}</section></div>`;}
 if(page==='Gastos')return `<section class="panel expenses-panel"><div class="panel-heading"><div><h2>Gastos</h2><p>${data.expenses.length} movimientos registrados</p></div><button class="button primary" id="add-expense">＋ Añadir gasto</button></div><div class="expense-list">${data.expenses.slice().sort((a,b)=>b.date.localeCompare(a.date)).map(e=>`<article class="expense-card"><time class="expense-date" datetime="${esc(e.date)}">${fmtDate(e.date)}</time><strong class="expense-amount money">${fmtMoney(e.amount)}</strong><p class="expense-concept">${esc(e.concept)}</p><div class="expense-actions"><button class="button secondary" data-expense-edit="${esc(e.id)}" aria-label="Editar gasto">✎ Editar</button><button class="button secondary" data-expense-delete="${esc(e.id)}" aria-label="Eliminar gasto">× Eliminar</button></div></article>`).join('')||'<p class="no-results">No hay gastos registrados.</p>'}</div></section>`;
 if(page==='Ganancias')return renderEarnings();
  return `<div class="settings-grid"><section class="panel"><div class="panel-heading"><div><h2>Cuenta y respaldo</h2><p>Usa la misma cuenta en tu iPhone y otros dispositivos</p></div></div><div class="cloud-status ${cloudUser?'connected':''}"><span class="privacy-dot ${cloudUser?'online':''}"></span><b>${cloudUser?'Cuenta conectada':'Aún sin conectar'}</b><small>${cloudUser?esc(cloudUser.email):'Conecta una cuenta para guardar una copia en la nube.'}</small></div><button class="button primary" id="connect-open">${cloudUser?'Cambiar configuración':'Configurar cuenta y nube'}</button>${cloudUser?'<button class="button secondary" id="password-change">Cambiar contraseña</button><button class="button secondary" id="signout">Cerrar sesión</button>':''}</section><section class="panel"><div class="panel-heading"><div><h2>Reglas del negocio</h2><p>Se aplican al estado y a las alertas de renovación</p></div></div><label class="form-label">Días para avisar antes del vencimiento<input id="window-days" type="number" min="0" max="30" value="${Number(data.settings.renewalWindowDays||3)}"></label><button class="button secondary" id="save-settings">Guardar regla</button><label class="form-label top-space">Nombre del negocio<input id="biz-name" value="${esc(data.settings.businessName||'K_STREAM+')}"></label></section><section class="panel"><div class="panel-heading"><div><h2>Importación y copia</h2><p>Carga los datos migrados desde el Excel o recupera una copia anterior.</p></div></div><div class="backup-actions"><label class="button primary upload-button">Importar datos o copia<input id="backup-import" type="file" accept="application/json"></label><button class="button secondary" id="backup-export">Descargar copia</button></div><small class="privacy-hint">El archivo de importación contiene datos de clientes. No lo publiques en un sitio web ni lo compartas sin protección.</small></section><section class="panel"><div class="panel-heading"><div><h2>Datos en este sistema</h2><p>Importación preparada desde 💟.xlsx</p></div></div><div class="about-row"><span>Servicios</span><b>${data.customers.length}</b></div><div class="about-row"><span>Gastos</span><b>${data.expenses.length}</b></div><div class="about-row"><span>Moneda</span><b>Peso colombiano (COP)</b></div></section></div>`;
}
function remainingLabel(days){return days===null?'Sin fecha':days===0?'Vence hoy':days<0?`Vencida hace ${Math.abs(days)} ${Math.abs(days)===1?'día':'días'}`:`${days} ${days===1?'día restante':'días restantes'}`;}
function dueCard(c,allowHide=false){const badge=remainingLabel(c.days);return `<div class="due-row"><div class="person-mark">${esc((c.customer||'?').trim()[0]?.toUpperCase()||'?')}</div><div class="due-person"><b>${esc(c.customer)}</b><span class="due-email">${c.email?esc(c.email):'Sin correo registrado'}</span><span class="due-status">${esc(c.product)} · ${badge}</span></div><div class="due-actions"><button class="button secondary" data-edit="${esc(c.id)}">Editar</button><a class="whatsapp-button" target="_blank" rel="noopener" href="${waLink(c)}">WhatsApp ↗</a>${allowHide?`<button class="due-hide-button" data-hide-due="${esc(c.id)}" aria-label="Quitar ${esc(c.customer)} de Vence" title="Quitar de Vence">×</button>`:''}</div></div>`;}
function waLink(c){const raw=String(c.phone||'').replace(/\D/g,'');const msg=String(c.product||'').toUpperCase().includes('NETFLIX')?'🎬 ¡Hola! 👋 Tu servicio de Netflix ya venció. ¿Quieres renovarlo por otro mes y seguir disfrutando de tus películas y series? 🍿🔥 Escríbenos y te ayudamos con la renovación. — K_STREAM+':`🎬 ¡Hola! 👋 Tu servicio de ${c.product} ya venció. ¿Quieres renovarlo por otro mes y seguir disfrutando del servicio? 🍿🔥 Escríbenos y te ayudamos con la renovación. — K_STREAM+`;return `https://wa.me/${raw}?text=${encodeURIComponent(msg)}`;}
function customerTable(rows,actions){return `<div class="table-wrap ${actions?'clients-table':''}"><table><thead><tr><th>Cliente</th><th>Producto</th><th>Fecha de venta</th><th>Vencimiento</th><th>Estado</th><th class="right">Ganancia</th>${actions?'<th></th>':''}</tr></thead><tbody>${rows.map(c=>{const d=dueDate(c),s=statusOf({...c,dueDate:d});return `<tr><td><div class="customer-cell"><span class="mini-avatar">${esc((c.customer||'?').trim()[0]?.toUpperCase()||'?')}</span><span><b>${esc(c.customer)}</b><small>${esc(c.phone||'Sin teléfono')}</small><small class="account-email">${esc(c.email||'Sin correo registrado')}</small><small class="account-details">Perfil: ${esc(c.profile??'')||'Sin registrar'} · PIN: ${esc(c.pin??'')||'Sin registrar'}</small><small class="remaining-days">${isRenewed(c)?'Renovada · historial conservado':remainingLabel(s.days)}</small></span></div></td><td>${esc(c.product)}</td><td>${fmtDate(c.saleDate)}</td><td>${fmtDate(d)}</td><td><span class="status ${s.state==='ACTIVA'?'active':s.state==='POR VENCER'?'soon':'expired'}">${isRenewed(c)?'Renovada':s.state==='ACTIVA'?'Activo':s.state==='POR VENCER'?'Por vencer':s.state==='VENCIDA'?'Vencido':'Sin fecha'}</span></td><td class="right money">${fmtMoney(Number(c.price||0)-Number(c.cost||0))}</td>${actions?`<td class="row-actions"><button data-new-sale="${esc(c.id)}" title="Nueva venta al mismo cliente" aria-label="Nueva venta al mismo cliente">↻</button><button data-edit="${c.id}" title="Editar">✎</button><button data-delete="${c.id}" title="Eliminar">×</button></td>`:''}</tr>`;}).join('')||`<tr><td colspan="8" class="no-results">No hay registros para mostrar.</td></tr>`}</tbody></table></div>`;}
function renderEarnings(){const months=[];for(let i=0;i<12;i++){const key=`2026-${String(i+1).padStart(2,'0')}`,sales=data.customers.filter(c=>(c.saleDate||'').startsWith(key));months.push({key,sales:sales.reduce((n,c)=>n+Number(c.price||0),0),profit:sales.reduce((n,c)=>n+Number(c.price||0)-Number(c.cost||0),0),count:sales.length});}const max=Math.max(...months.map(x=>x.sales),1);return `<section class="panel"><div class="panel-heading"><div><h2>Resumen mensual · 2026</h2><p>Ventas y ganancias calculadas por fecha de venta</p></div></div><div class="chart-area"><div class="chart-y"><span>${fmtMoney(max)}</span><span>${fmtMoney(max/2)}</span><span>$0</span></div><div class="bars">${months.map(m=>`<div class="bar-group"><div class="bar-pair"><div class="bar sales" style="height:${Math.max(3,m.sales/max*100)}%" title="Ventas: ${fmtMoney(m.sales)}"></div><div class="bar profit" style="height:${Math.max(3,m.profit/max*100)}%" title="Ganancia: ${fmtMoney(m.profit)}"></div></div><small>${new Intl.DateTimeFormat('es-CO',{month:'short'}).format(new Date(`${m.key}-01T12:00:00`))}</small></div>`).join('')}</div></div><div class="chart-legend"><span><i class="legend-sales"></i>Ventas</span><span><i class="legend-profit"></i>Ganancia</span></div><div class="table-wrap earnings-table"><table><thead><tr><th>Mes</th><th class="right">Ventas</th><th class="right">Ganancia</th><th class="right">Clientes</th></tr></thead><tbody>${months.map(m=>`<tr><td>${new Intl.DateTimeFormat('es-CO',{month:'long',year:'numeric'}).format(new Date(`${m.key}-01T12:00:00`))}</td><td class="right money">${fmtMoney(m.sales)}</td><td class="right money">${fmtMoney(m.profit)}</td><td class="right">${m.count}</td></tr>`).join('')}</tbody></table></div></section>`;}
function toast(message){const node=$('#toast');if(!node)return;node.textContent=message;node.classList.add('show');setTimeout(()=>node.classList.remove('show'),3600);}
function openCustomer(recordId){const c=data.customers.find(x=>x.id===recordId)||{};const edit=Boolean(recordId),dlg=$('#record-dialog');dlg.className='form-dialog';dlg.innerHTML=`<form method="dialog" id="customer-form"><div class="modal-head"><div><div class="eyebrow">${edit?'EDITAR SERVICIO':'NUEVA VENTA'}</div><h2>${edit?'Actualizar registro':'Registrar servicio'}</h2></div><button type="button" class="icon-close" aria-label="Cerrar">×</button></div><p class="modal-copy sale-optional-note">Todos los campos son opcionales. Guardar la venta no envía ningún mensaje.</p><div class="form-grid"><label class="form-label wide">Cliente<input name="customer" value="${esc(c.customer||'')}"></label><label class="form-label">WhatsApp (con indicativo)<input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+57 300 123 4567" value="${esc(c.phone||'')}"></label><label class="form-label">Correo / cuenta<input name="email" type="text" value="${esc(c.email||'')}"></label><label class="form-label">Contraseña de la cuenta<input name="accountPassword" type="password" autocomplete="off"></label><label class="form-label wide">Servicio<input name="product" list="products" value="${esc(c.product||'')}"><datalist id="products">${[...new Set(data.customers.map(x=>x.product).filter(Boolean))].map(p=>`<option value="${esc(p)}">`).join('')}</datalist></label><label class="form-label">Perfil<input name="profile"></label><label class="form-label">PIN<input name="pin" inputmode="numeric" autocomplete="off"></label><label class="form-label">Fecha de venta<input name="saleDate" type="date" value="${esc(c.saleDate||dateToday())}"></label><label class="form-label">Duración (días)<input name="duration" type="number" min="1" value="${esc(c.duration||30)}"></label><label class="form-label">Costo<input name="cost" type="number" min="0" step="100" value="${esc(c.cost??0)}"></label><label class="form-label">Precio de venta<input name="price" type="number" min="0" step="100" value="${esc(c.price??0)}"></label><label class="form-label">Renovación<select name="renewal"><option ${!c.renewal||c.renewal==='PENDIENTE'?'selected':''}>PENDIENTE</option><option ${c.renewal==='NO RENUEVA'?'selected':''}>NO RENUEVA</option></select></label><label class="form-label wide">Notas<textarea name="notes" rows="2">${esc(c.notes||'')}</textarea></label></div><div class="modal-actions sale-actions"><button type="button" class="button secondary" id="cancel-modal">Cancelar</button><button type="submit" class="button primary" name="saveAction" value="save">${edit?'Guardar cambios':'Guardar venta'}</button><button type="submit" class="button secondary" id="submit-whatsapp" name="saveAction" value="whatsapp">Guardar y abrir WhatsApp</button>${edit&&!isRenewed(c)?'<button type="button" class="button secondary full renew-month" id="renew-month">Renovar un mes</button>':''}</div></form>`;dlg.showModal();$('#renew-month')?.addEventListener('click',()=>renewCustomer(recordId));$('#customer-form .icon-close').onclick=()=>dlg.close();$('#customer-form').elements.accountPassword.value=c.accountPassword||'';$('#customer-form').elements.profile.value=c.profile||'';$('#customer-form').elements.pin.value=c.pin||'';$('#cancel-modal').onclick=()=>dlg.close();$('#customer-form').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.currentTarget),sendToWhatsapp=e.submitter?.value==="whatsapp";const next={...c,id:c.id||id(),customer:fd.get('customer').trim(),phone:fd.get('phone').trim(),email:fd.get('email').trim(),accountPassword:fd.get('accountPassword').trim(),profile:fd.get('profile').trim(),pin:fd.get('pin').trim(),product:fd.get('product').trim(),saleDate:fd.get('saleDate'),duration:Number(fd.get('duration')||30),cost:Number(fd.get('cost')||0),price:Number(fd.get('price')||0),renewal:fd.get('renewal'),notes:fd.get('notes').trim()};if(sendToWhatsapp&&!String(next.phone||'').replace(/\D/g,'')){toast('Agrega un número de WhatsApp con indicativo. También puedes guardar la venta sin enviarla.');return;}if(edit)data.customers=data.customers.map(x=>x.id===recordId?next:x);else data.customers.unshift(next);dlg.close();save();if(sendToWhatsapp){window.open(saleWhatsappLink(next),'_blank','noopener,noreferrer');toast('Revisa los datos en WhatsApp y toca Enviar cuando estés listo.');}else toast(edit?'Registro actualizado':'Venta guardada');};}
function deleteCustomer(recordId){const c=data.customers.find(x=>x.id===recordId);if(!c||!confirm(`¿Eliminar el servicio de ${c.customer} · ${c.product}?`))return;data.customers=data.customers.filter(x=>x.id!==recordId);save();toast('Registro eliminado');}
function newSaleForCustomer(recordId){
  const c=data.customers.find(x=>x.id===recordId);
  if(!c)return;
  openCustomer();
  const form=$('#customer-form');
  for(const field of ['customer','phone','email','accountPassword','profile','pin','product','notes']){
    form.elements[field].value=c[field]??'';
  }
  form.elements.duration.value=c.duration||30;
  form.elements.cost.value=c.cost??0;
  form.elements.price.value=c.price??0;
  form.elements.renewal.value='PENDIENTE';
  form.elements.saleDate.value=dateToday();
}

function renewalDraft(c, day=dateToday()){
  const currentDue=dueDate(c);
  return {...c,id:`renewal-${c.id}`,renewalOf:c.id,saleDate:day,
    serviceStartDate:currentDue&&currentDue>day?currentDue:day,duration:30,renewal:'PENDIENTE'};
}
function commitRenewal(recordId, price, cost){
  const c=data.customers.find(x=>x.id===recordId);
  if(!c||isRenewed(c))return null;
  if(!Number.isFinite(price)||price<0||!Number.isFinite(cost)||cost<0)throw new Error('Revisa el precio y el costo.');
  const next={...renewalDraft(c),price,cost};
  data.customers.unshift(next);
  try{save();}catch(error){data.customers=data.customers.filter(x=>x!==next);throw error;}
  return next;
}
function renewCustomer(recordId){
  const c=data.customers.find(x=>x.id===recordId);
  if(!c||isRenewed(c)){toast('Este período ya fue renovado. Abre el registro más reciente.');return;}
  const draft=renewalDraft(c),dlg=$('#record-dialog');
  dlg.className='form-dialog';
  dlg.innerHTML=`<form id="renewal-form"><div class="modal-head"><div><div class="eyebrow">NUEVA VENTA</div><h2>Renovar un mes</h2></div><button type="button" class="icon-close" aria-label="Cerrar">×</button></div><p class="modal-copy">${esc(c.customer)} · ${esc(c.product)}<br>${esc(c.email||'Sin correo registrado')}</p><p class="modal-copy">Se conservan los datos guardados de la cuenta. Se registrará una venta el ${fmtDate(draft.saleDate)} por 30 días, hasta el ${fmtDate(dueDate(draft))}. La venta anterior conservará su historial.</p><div class="form-grid"><label class="form-label">Precio de venta<input name="price" type="number" min="0" step="any" required value="${esc(c.price??0)}"></label><label class="form-label">Costo del nuevo período<input name="cost" type="number" min="0" step="any" required value="${esc(c.cost??0)}"></label></div><div class="modal-actions"><button type="button" class="button secondary" id="cancel-renewal">Cancelar</button><button type="submit" class="button primary">Confirmar renovación</button></div></form>`;
  if(!dlg.open)dlg.showModal();
  $('#renewal-form .icon-close').onclick=()=>dlg.close();
  $('#cancel-renewal').onclick=()=>openCustomer(recordId);
  let saving=false;
  $('#renewal-form').onsubmit=e=>{
    e.preventDefault();if(saving)return;
    const form=e.currentTarget,fd=new FormData(form),button=form.querySelector('[type="submit"]');
    saving=true;button.disabled=true;
    try{
      const next=commitRenewal(recordId,Number(fd.get('price')),Number(fd.get('cost')));
      dlg.close();toast(next?'Renovación registrada: una nueva venta por 30 días.':'Este período ya fue renovado.');
    }catch(error){saving=false;button.disabled=false;toast(error.message||'No se pudo guardar la renovación.');}
  };
}
function openExpense(expenseId){const e=data.expenses.find(x=>x.id===expenseId)||{};const dlg=$('#record-dialog');dlg.className='form-dialog';dlg.innerHTML=`<form method="dialog" id="expense-form"><div class="modal-head"><div><div class="eyebrow">MOVIMIENTO</div><h2>${expenseId?'Editar gasto':'Añadir gasto'}</h2></div><button class="icon-close" value="cancel">×</button></div><div class="form-grid"><label class="form-label">Fecha<input name="date" type="date" required value="${esc(e.date||dateToday())}"></label><label class="form-label">Valor<input name="amount" type="number" min="0" step="100" required value="${esc(e.amount??'')}"></label><label class="form-label wide">Concepto<input name="concept" required value="${esc(e.concept||'')}"></label></div><div class="modal-actions"><button type="button" class="button secondary" id="cancel-modal">Cancelar</button><button class="button primary" value="save">Guardar gasto</button></div></form>`;dlg.showModal();$('#cancel-modal').onclick=()=>dlg.close();$('#expense-form').onsubmit=e2=>{e2.preventDefault();const f=new FormData(e2.currentTarget),next={id:e.id||id(),date:f.get('date'),concept:f.get('concept').trim(),amount:Number(f.get('amount')||0)};if(expenseId)data.expenses=data.expenses.map(x=>x.id===expenseId?next:x);else data.expenses.unshift(next);dlg.close();save();toast('Gasto guardado');};}
function deleteExpense(expenseId){if(!confirm('¿Eliminar este gasto?'))return;data.expenses=data.expenses.filter(x=>x.id!==expenseId);save();toast('Gasto eliminado');}
function openAccount(){const dlg=$('#record-dialog'),cfg=readCloud();dlg.className='form-dialog account-dialog';dlg.innerHTML=`<form method="dialog" id="account-form"><div class="modal-head"><div><div class="eyebrow">RESPALDO EN LA NUBE</div><h2>Tu cuenta K_STREAM+</h2></div><button class="icon-close" value="cancel">×</button></div><p class="modal-copy">Crea una cuenta para guardar tus clientes y movimientos en tu respaldo privado y acceder desde tu iPhone.</p><div class="form-grid"><label class="form-label wide">Correo<input name="email" type="email" required autocomplete="email" value="${esc(cloudUser?.email||'')}"></label><label class="form-label wide">Contraseña<input name="password" type="password" required minlength="6" autocomplete="current-password"></label></div><p class="modal-hint">Si es tu primera vez, pulsa “Crear cuenta” y usa una contraseña nueva. Revisa tu correo para confirmar la cuenta antes de iniciar sesión.</p><div class="modal-actions account-actions"><button type="button" class="button secondary" id="signup">Crear cuenta</button><button class="button primary" value="signin">Iniciar sesión</button></div><button type="button" class="text-button" id="password-reset-request">Olvidé mi contraseña</button></form>`;dlg.showModal();const init=e=>{e.preventDefault();const f=new FormData($('#account-form'));return {url:cfg.url||DEFAULT_CLOUD.url,key:cfg.key||DEFAULT_CLOUD.key,email:f.get('email'),password:f.get('password')};};$('#signup').onclick=async e=>{const v=init(e);try{const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');cloudClient=createClient(v.url,v.key);localStorage.setItem(CLOUD,JSON.stringify({url:v.url,key:v.key}));const {error}=await cloudClient.auth.signUp({email:v.email,password:v.password,options:{emailRedirectTo:location.origin+location.pathname}});if(error)throw error;toast('Cuenta creada. Revisa tu correo para confirmarla.');}catch(err){toast(`No se pudo crear la cuenta: ${err.message||err}`);}};$('#password-reset-request').onclick=async()=>{const email=$('#account-form').elements.email.value.trim();if(!email){toast('Escribe primero el correo de tu cuenta.');return;}try{if(!cloudClient){const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');cloudClient=createClient(cfg.url||DEFAULT_CLOUD.url,cfg.key||DEFAULT_CLOUD.key);}const {error}=await cloudClient.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});if(error)throw error;toast('Enviamos un enlace para restablecer la contraseña. Revisa tu correo.');}catch(err){toast(`No se pudo enviar el enlace: ${err.message||err}`);}};$('#account-form').onsubmit=async e=>{const v=init(e),old=readCloud();try{if(!cloudClient||old.url!==v.url||old.key!==v.key){const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');cloudClient=createClient(v.url,v.key);}localStorage.setItem(CLOUD,JSON.stringify({url:v.url,key:v.key}));const {data:auth,error}=await cloudClient.auth.signInWithPassword({email:v.email,password:v.password});if(error)throw error;dlg.close();await connectAccount(auth.user);}catch(err){toast(`No se pudo iniciar sesión: ${err.message||err}`);}};}
function openPasswordDialog(){if(!cloudClient){toast('Primero conecta tu cuenta.');return;}const dlg=$('#record-dialog');dlg.className='form-dialog account-dialog';dlg.innerHTML=`<form method="dialog" id="password-form"><div class="modal-head"><div><div class="eyebrow">SEGURIDAD DE LA CUENTA</div><h2>Crear contraseña nueva</h2></div><button class="icon-close" value="cancel">×</button></div><p class="modal-copy">Elige una contraseña de al menos 6 caracteres para tu cuenta K_STREAM+.</p><div class="form-grid"><label class="form-label wide">Nueva contraseña<input name="password" type="password" required minlength="6" autocomplete="new-password"></label><label class="form-label wide">Repite la contraseña<input name="confirm" type="password" required minlength="6" autocomplete="new-password"></label></div><div class="modal-actions"><button type="button" class="button secondary" id="cancel-password">Cancelar</button><button class="button primary" value="save-password">Guardar contraseña</button></div></form>`;dlg.showModal();$('#cancel-password').onclick=()=>dlg.close();$('#password-form').onsubmit=async e=>{e.preventDefault();const form=new FormData(e.currentTarget),password=form.get('password');if(password!==form.get('confirm')){toast('Las contraseñas no coinciden.');return;}try{const {error}=await cloudClient.auth.updateUser({password});if(error)throw error;dlg.close();toast('Contraseña actualizada. Ya puedes iniciar sesión con ella.');}catch(err){toast(`No se pudo actualizar la contraseña: ${err.message||err}`);}};}
async function signOut(){if(!confirm('¿Cerrar sesión en la nube? La copia local seguirá guardada en este dispositivo.'))return;await cloudClient?.auth.signOut();cloudUser=null;render();toast('Sesión cerrada');}
function exportBackup(){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`kstream-copia-${dateToday()}.json`;a.click();URL.revokeObjectURL(a.href);}
async function importBackup(e){const file=e.target.files[0];if(!file)return;try{const next=JSON.parse(await file.text());if(!Array.isArray(next.customers)||!Array.isArray(next.expenses))throw new Error('Formato no reconocido');if(!confirm(`La copia contiene ${next.customers.length} servicios y ${next.expenses.length} gastos. Reemplazará los datos actuales.`))return;data=next;save();toast('Copia importada');}catch(err){toast(err.message==='Formato no reconocido'?err.message:'No se pudo leer el archivo.');}e.target.value='';}
document.addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b&&b.closest('.content')){page=b.dataset.page;query='';render();}});
document.addEventListener('click',e=>{if(e.target.id==='save-settings'){data.settings.renewalWindowDays=Number($('#window-days').value||3);data.settings.businessName=$('#biz-name').value.trim()||'K_STREAM+';save();toast('Reglas guardadas');}});
boot();


function dailyReportMetrics(day){
  const dayCustomers=data.customers.filter(c=>c.saleDate===day);
  const salesTotal=dayCustomers.reduce((sum,c)=>sum+Number(c.price||0),0);
  const serviceCosts=dayCustomers.reduce((sum,c)=>sum+Number(c.cost||0),0);
  const otherExpenses=data.expenses.filter(e=>e.date===day).reduce((sum,e)=>sum+Number(e.amount||0),0);
  const gross=salesTotal-serviceCosts;
  const net=gross-otherExpenses;
  return `<article class="daily-metric"><span>Ventas totales del día</span><b>${fmtMoney(salesTotal)}</b><small>${dayCustomers.length} servicios vendidos</small></article><article class="daily-metric"><span>Ganancia del día</span><b>${fmtMoney(gross)}</b><small>Ventas menos costos de servicios (${fmtMoney(serviceCosts)})</small></article><article class="daily-metric"><span>Gastos del día</span><b>${fmtMoney(otherExpenses)}</b><small>Gastos adicionales registrados</small></article><article class="daily-metric"><span>Ganancia neta</span><b>${fmtMoney(net)}</b><small>Ganancia del día menos gastos del día</small></article>`;
}
const renderPageOriginal=renderPage;
renderPage=(m)=>{
  const pageContent=renderPageOriginal(m);
  if(page!=='Ganancias')return pageContent;
  return `<section class="panel daily-report-panel"><div class="panel-heading"><div><h2>Consulta por día</h2><p>Elige una fecha para ver sus ventas y resultado.</p></div></div><label class="form-label daily-report-date">Fecha del reporte<input id="daily-report-date" type="date" aria-label="Fecha del reporte diario" value="${esc(reportDate)}"></label><div class="daily-metrics">${dailyReportMetrics(reportDate)}</div></section>${pageContent}`;
};
document.addEventListener('change',event=>{
  if(event.target?.id!=='daily-report-date')return;
  reportDate=event.target.value||dateToday();
  const metrics=event.target.closest('.daily-report-panel')?.querySelector('.daily-metrics');
  if(metrics)metrics.innerHTML=dailyReportMetrics(reportDate);
});


function saleWhatsappMessage(c){
  const name=String(c.customer||'').trim();
  const product=String(c.product||'').trim();
  const lines=[name?'Hola, '+name+' 👋':'Hola 👋',product?'Tu servicio de '+product+' ya está listo.':'Tu servicio ya está listo.',''];
  if(c.email)lines.push('📧 Correo: '+c.email);
  if(c.accountPassword)lines.push('🔐 Contraseña: '+c.accountPassword);
  if(c.profile)lines.push('👤 Perfil: '+c.profile);
  if(c.pin)lines.push('🔢 PIN: '+c.pin);
  const expiration=dueDate(c);
  if(expiration)lines.push('📅 Válido hasta: '+fmtDate(expiration));
  const business=String(data.settings.businessName||'K_STREAM+').trim();
  if(business)lines.push('', '— '+business);
  return lines.join('\n');
}
function saleWhatsappLink(c){
  const phone=String(c.phone||'').replace(/\D/g,'');
  return phone?'https://wa.me/'+phone+'?text='+encodeURIComponent(saleWhatsappMessage(c)):'';
}
