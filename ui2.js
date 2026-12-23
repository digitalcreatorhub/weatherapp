'use strict';
/* Laiks — оболочка интерфейса: вкладки, фото города с живой погодой, «сутки одним жестом»,
   14 дней, умные предупреждения, окно выбора места. Данные и функции — из app.js, расчёты — из smart.js. */
const U = k => t('u2' + k);
const still = () => reducedMotion();
const isWet = c => c >= 51;
const isSnow = c => [71, 73, 75, 77, 85, 86].includes(c);
const isRain = c => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;

/* ---------- вкладки ---------- */
const TABS = ['now', 'today', 'days', 'map', 'road', 'more', 'alerts'];
let tabCur = 'now', mapMode = 'map';
function setTab(k, fromHist) {
  if (!TABS.includes(k)) k = 'now';
  if (k === tabCur) { scrollTo({top:0, behavior:still() ? 'auto' : 'smooth'}); return; }
  if (!fromHist) {   /* кнопка «Назад» на телефоне возвращает на «Сейчас», а не закрывает приложение */
    if (tabCur === 'now') history.pushState({tab:k}, ''); else if (k !== 'now') history.replaceState({tab:k}, ''); else if (history.state && history.state.tab) { history.back(); return; }
  }
  tabCur = k; scrPlay(false); applyTab(); scrollTo(0, 0);
}
/* облачность и ветер (130 точек) — самый тяжёлый запрос: загружаем, только когда открыли «Карту» */
function mapNeeded() { if (tabCur === 'map' && !grid) guarded('gr', () => loadGrid().catch(e => showErr(t(e && e.rate ? 'rateErr' : 'netErr')))); }
function applyTab() {
  document.body.dataset.tab = tabCur; document.body.dataset.map = mapMode;
  document.querySelectorAll('[data-tab]').forEach(b => { if (b === document.body) return; b.dataset.tab === tabCur ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
  mapNeeded();
  if (tabCur === 'map') requestAnimationFrame(() => {
    draw(); drawRadar(); renderMapSel();
    if (mapMode === 'map' && WM.map) { WM.map.invalidateSize(); wmKick(); }
    if (mapMode === 'radar' && RM.map) RM.map.invalidateSize();
  });
  if (tabCur === 'today') requestAnimationFrame(drawHourly);
}
addEventListener('popstate', e => setTab(e.state && e.state.tab || 'now', true));
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('button[data-tab]'); if (b) setTab(b.dataset.tab);
  const m = e.target.closest && e.target.closest('#mapSeg [data-m]');
  if (m) { mapMode = m.dataset.m; document.querySelectorAll('#mapSeg [data-m]').forEach(x => x.setAttribute('aria-pressed', x === m)); applyTab(); }
});
const typingEl = el => !!el && !!el.matches && el.matches('input:not([type=range]):not([type=checkbox]):not([type=button]),textarea');
document.addEventListener('focusin', e => { if (typingEl(e.target)) document.body.classList.add('typing'); });
document.addEventListener('focusout', e => { if (typingEl(e.target)) document.body.classList.remove('typing'); });

/* ---------- фотографии ---------- */
const PH_CITY = {olaine:[56.7853, 23.9383, 8], riga:[56.9496, 24.1052, 13], jurmala:[56.968, 23.7704, 11], liepaja:[56.5047, 21.0108, 9], ventspils:[57.3894, 21.5606, 9], jelgava:[56.6511, 23.7214, 9],
  valmiera:[57.5385, 25.4264, 8], daugavpils:[55.8747, 26.5362, 10], rezekne:[56.5099, 27.3331, 8], jekabpils:[56.4992, 25.8578, 8], cesis:[57.3119, 25.2749, 8]};
const W = 'https://commons.wikimedia.org/wiki/File:', SA3 = 'CC BY-SA 3.0', SA4 = 'CC BY-SA 4.0';
const CREDITS = [['olaine', 'Ainars Brūvelis', SA3, 'Jaunolaine_church_-_panoramio.jpg'], ['riga', 'Karlis Ustups', SA4, '20100110-IMG_9633._R%C4%ABgas_pils.jpg'], ['jurmala', 'Texaner', SA4, 'J%C5%ABrmala%2C_Jomas_iela_92-2.JPG'],
  ['liepaja', 'Andrzej Otrębski', SA4, 'Liepaja_Karosta_katedra_morska_sw_Mikolaja_3.jpg'], ['ventspils', 'Kulmalukko', SA3, 'Ventspils_lighthouse.jpg'], ['jelgava', 'Scotch Mist', SA4, 'Jelgava_Churches_01.jpg'],
  ['valmiera', 'Juriskraulis', SA4, 'Valmieras_Sv%C4%93t%C4%81_S%C4%ABma%C5%86a_bazn%C4%ABca.jpg'], ['daugavpils', 'Scotch Mist', SA4, 'Daugavpils_Fortress_05.jpg'], ['rezekne', 'AgrisR', SA4, 'Latgales_M%C4%81ra_in_2016.jpg'],
  ['cesis', 'AgrisR', SA4, 'C%C4%93sis_Castle_from_C%C4%93sis_New_Castle.jpg'], ['jekabpils', 'Roalds', 'CC BY 3.0', 'Jekabpils_monastery.JPG'], ['winter', 'Artis Pupins', 'CC BY 2.0', 'Gauja_river_near_Sigulda.jpg'], ['summer', 'Qasinka', 'CC0', '2023_Gauja_river_in_Sigulda.jpg']];
const LIC = {'CC BY-SA 3.0':'by-sa/3.0', 'CC BY-SA 4.0':'by-sa/4.0', 'CC BY 3.0':'by/3.0', 'CC BY 2.0':'by/2.0'};
const phName = id => id === 'winter' ? U('Winter') : id === 'summer' ? U('Summer') : TOWNS[id] ? townName(id) : smallName(id);
function photoFor(p) {
  let best = null, bd = 1e9;
  for (const id in PH_CITY) { const [lat, lon, r] = PH_CITY[id], d = distKm(p, {lat, lon}); if (d <= r && d/r < bd) { bd = d/r; best = id; } }
  if (best) return best;
  const m = new Date().getMonth() + 1; return m >= 11 || m <= 3 ? 'winter' : 'summer';
}
let phCur = '', phTop = null;
function setPhoto(id) {
  if (id === phCur) return; phCur = id;
  const a = $('bgA'), b = $('bgB'), nx = phTop === a ? b : a, old = phTop;
  nx.onload = () => { if (phCur !== id) return; nx.style.opacity = 1; if (old) old.style.opacity = 0; };
  nx.src = `img/${id}.webp`; phTop = nx;
}

/* ---------- живая погода поверх фото ---------- */
let fxKey = '';
function setFx(kind, n) {
  const key = kind + n; if (key === fxKey) return; fxKey = key;
  const el = $('bgFx'); if (!kind || still()) { el.innerHTML = ''; return; }
  const r = (a, b) => (a + Math.random()*(b - a)).toFixed(2);
  if (kind === 'snow') el.innerHTML = Array.from({length:n}, () => { const z = r(2.5, 7); return `<i class="fl" style="left:${r(0, 104)}%;width:${z}px;height:${z}px;opacity:${r(.5, .95)};animation-duration:${r(6, 12)}s;animation-delay:-${r(0, 12)}s"></i>`; }).join('');
  else if (kind === 'rain') el.innerHTML = Array.from({length:n}, () => `<i class="rn" style="left:${r(0, 125)}%;height:${r(34, 74)}px;opacity:${r(.35, .85)};animation-duration:${r(.7, 1.15)}s;animation-delay:-${r(0, 2)}s"></i>`).join('');
  else el.innerHTML = [[-40, 24, 17], [5, 36, 23], [-22, 48, 20]].map(([x, y, d]) => `<i class="fg" style="left:${x}%;top:${y}vh;animation-duration:${d}s"></i>`).join('');
}
$('bgStars').innerHTML = Array.from({length:46}, (_, i) => `<i style="left:${(i*37.7 % 100).toFixed(1)}%;top:${(i*i*7.3 % 46).toFixed(1)}%;animation-delay:-${(i*.37 % 2.6).toFixed(2)}s"></i>`).join('');
$('bgAur').innerHTML = Array.from({length:13}, (_, i) => `<i style="left:${i*8.4 - 6}%;bottom:${(18 + Math.sin(i*.75)*12).toFixed(0)}%;height:${52 + i*53 % 28}%;animation-duration:${(3.6 + i*7 % 5*.6).toFixed(1)}s;animation-delay:-${(i*13 % 9*.7).toFixed(1)}s"></i>`).join('');
function scene(code, cloud, ms) {
  const el = SMART.sunEl(ms, sel.lat, sel.lon), night = el < -6, st = document.body.style;
  const k = code >= 95 ? 'storm' : isSnow(code) ? 'snow' : isRain(code) ? 'rain' : code === 45 || code === 48 ? 'fog' : code >= 3 || cloud > 75 ? 'cloud' : code === 2 ? 'part' : 'clear';
  st.setProperty('--phF', {clear:'none', part:'saturate(.9)', cloud:'saturate(.68)', snow:'saturate(.6) brightness(1.06)', rain:'saturate(.62) brightness(.88)', storm:'saturate(.5) brightness(.7)', fog:'saturate(.4) brightness(1.02) contrast(.8)'}[k]);
  st.setProperty('--tint', night ? '#4B5E9C' : el < 0 ? '#8E9AC8' : el < 7 && (k === 'clear' || k === 'part') ? '#F6CDB2' : el < 7 ? '#C9CEE2' : '#FFFFFF');
  st.setProperty('--haze', k === 'clear' ? 0 : k === 'part' ? .12 : night ? .15 : .4);
  $('bgStars').style.opacity = night && (k === 'clear' || k === 'part') ? 1 : 0;
  setPhoto(photoFor(sel));
  const heavy = [65, 75, 82, 86, 67, 95, 96, 99].includes(code), light = [51, 56, 61, 71, 77, 80, 85].includes(code);
  if (tabCur === 'now') setFx(k === 'snow' ? 'snow' : k === 'rain' || k === 'storm' ? 'rain' : k === 'fog' ? 'fog' : '', k === 'snow' ? (heavy ? 70 : light ? 26 : 44) : heavy ? 90 : light ? 26 : 54);
  return {k, night};
}

/* ---------- «Сейчас» и сутки одним жестом ---------- */
const NOW = {i:0, timer:null, mk:''};
function nowReset() { NOW.i = 0; scrPlay(false); $('scr').value = 0; LONG.d = null; $('bigT') && ($('hero').innerHTML = `<div class="state">${t('loadingWeather')}</div>`); $('nowLow').hidden = true; renderHead(); }
const hourMs = i => hourlyData.base + i*36e5;
const hShort = ms => hhmm(Math.round(ms/36e5)*36e5);
function adviceFor(i, x, k, night) {
  const A = U('Adv'), h = lastW.hourly, g = h.wind_gusts_10m[i] ?? 0, p = h.precipitation_probability[i] ?? 0;
  const icy = LONG.d && SMART.icyAt(LONG.d, SMART.idx(LONG.d, x.ms));
  if (k === 'storm') return A.storm;
  if (icy && k !== 'snow') return A.ice;
  if (k === 'snow') return A.snow;
  if (k === 'rain') return x.T <= 2 ? A.rain0 : A.rain;
  if (k === 'fog') return A.fog;
  if (g >= 15) return A.wind.replace('{g}', Math.round(g));
  if (x.T <= -12) return A.frost;
  if (x.T >= 28) return A.hot;
  if (p >= 35) return A.mayrain.replace('{p}', p);
  if (k === 'clear') return night ? A.stars : A.sun;
  return A.dry;
}
function renderNow() {
  if (!lastW || !hourlyData || !$('bigT')) return;
  const h = lastW.hourly, i0 = clamp(Math.floor((Date.now() - hourlyData.base)/36e5), 0, h.time.length - 25), i = i0 + NOW.i, c = lastW.current;
  const x = NOW.i ? {T:h.temperature_2m[i], F:h.apparent_temperature[i], W:h.wind_speed_10m[i], C:h.weather_code[i], cl:h.cloud_cover[i], ms:hourMs(i) + 18e5}
    : {T:c.temperature_2m, F:c.apparent_temperature, W:c.wind_speed_10m, C:c.weather_code, cl:c.cloud_cover, ms:Date.now()};
  const mm = h.precipitation[i] ?? 0, s = scene(x.C, x.cl, x.ms);
  if (NOW.i || $('bigT').dataset.i !== '0') $('bigT').textContent = fmt(x.T);
  $('bigT').dataset.i = NOW.i;
  $('nowCond').textContent = wmo(x.C)[0];
  $('nowSub').textContent = t('u2NowLine', {f:fmt(x.F), w:Math.round(x.W)}) + (mm >= .1 && isWet(x.C) ? t('u2Mm', {v:mm.toFixed(1)}) : '');
  const w = $('nowWhen'); w.hidden = !NOW.i;
  if (NOW.i) w.textContent = (h.time[i].slice(0, 10) === h.time[i0].slice(0, 10) ? t('today') : t('tomorrow')) + ', ' + h.time[i].slice(11);
  $('xpills').style.visibility = NOW.i ? 'hidden' : '';
  $('nowAdvice').textContent = adviceFor(i, x, s.k, s.night);
  $('nowLow').hidden = false;
  const mk = selKey() + i0 + stamp.point + lang + Math.round(c.temperature_2m);
  if (mk !== NOW.mk) { NOW.mk = mk; $('scrMarks').innerHTML = [0, 4, 8, 12, 16, 20, 24].map(k => `<span><b>${fmt(k ? h.temperature_2m[i0 + k] : c.temperature_2m)}</b>${h.time[i0 + k].slice(11)}</span>`).join(''); }
  $('scr').setAttribute('aria-valuetext', h.time[i].slice(11) + ', ' + fmt(x.T) + ', ' + wmo(x.C)[0]);
}
function scrPlay(on) {
  clearInterval(NOW.timer); NOW.timer = null;
  if (on) {
    if (NOW.i >= 24) NOW.i = 0;
    NOW.timer = setInterval(() => { if (NOW.i >= 24) return scrPlay(false); NOW.i++; $('scr').value = NOW.i; renderNow(); }, still() ? 900 : 380);
  }
  const b = $('scrPlay'); b.textContent = on ? '❚❚' : '▶'; b.setAttribute('aria-label', U(on ? 'Stop' : 'Play'));
}
$('scr').addEventListener('input', e => { scrPlay(false); NOW.i = +e.target.value; renderNow(); });
$('scrPlay').addEventListener('click', () => scrPlay(!NOW.timer));

/* ---------- 14 дней и данные для умных предупреждений ---------- */
const LONG = {d:null, kp:null, kpAt:0, err:false};
async function loadLong() {
  const key = selKey(); LONG.err = false;
  try {
    const j = await getJSON(SMART.url(sel.lat, sel.lon));
    if (key !== selKey()) return;
    LONG.d = SMART.pack(j);
  } catch (e) { if (!LONG.d) LONG.err = true; }
  renderDays(); renderSmart(); renderNow();
  if (Date.now() - LONG.kpAt > 60*6e4) {
    try { LONG.kp = SMART.packKp(await getJSON(SMART.KP_URL)) || LONG.kp; LONG.kpAt = Date.now(); renderSmart(); } catch (e) { LONG.kpAt = Date.now() - 50*6e4; }
  }
  smartFire(); syncState();
}
function renderDays() {
  const el = $('daysOut'); if (!LONG.d) { if (LONG.err) el.innerHTML = `<div class="state">${esc(U('DaysNA'))}</div>`; return; }
  const D = LONG.d.D, n = D.t.length, lo = Math.min(...D.lo), hi = Math.max(...D.hi), sp = Math.max(1, hi - lo), nice = d => dFmt(D.t[d], {day:'numeric', month:'long'});
  const cold = D.lo.indexOf(lo), warm = D.hi.indexOf(hi), wet = D.t.filter((_, i) => (D.pp[i] ?? 0) >= 50 || (D.sum[i] ?? 0) >= 1).length;
  const head = (hi < 12 ? t('u2Cold', {d:nice(cold), t:fmt(lo)}) : t('u2Warm', {d:nice(warm), t:fmt(hi)})) + ' ' + t('u2Wet', {n:wet});
  el.innerHTML = `<h1 class="ttl">${esc(t('u2DaysT', {p:placeName(sel)}))}</h1><p class="lead">${esc(head)}</p>` + D.t.map((d, i) => {
    const m = models && models[i], col = m ? ['#4ade80', '#ffb547', '#ff6b4a'][m.spread <= 1.5 ? 0 : m.spread <= 3 ? 1 : 2] : '', pp = D.pp[i] ?? 0;
    return (i === 7 ? `<div class="dsep"><span>${esc(U('Later'))}</span></div>` : '')
      + `<div class="dr${i ? '' : ' td'}"><span class="dn"><b>${i === 0 ? t('today') : esc(dFmt(d, {weekday:'short'}))}</b> ${i ? esc(dFmt(d, {day:'numeric', month:'short'})) : ''}</span>`
      + `<span class="di" title="${esc(wmo(D.code[i])[0])}">${wxI(D.code[i], 1, 30)}</span><span class="dp">${pp >= 20 ? pp + '%' : ''}</span><span class="dl">${fmt(D.lo[i])}</span>`
      + `<span class="dt"><i style="left:${(D.lo[i] - lo)/sp*100}%;width:${Math.max(7, (D.hi[i] - D.lo[i])/sp*100)}%;background:linear-gradient(90deg,${tempColor(D.lo[i])},${tempColor(D.hi[i])})"></i></span><span class="dh">${fmt(D.hi[i])}</span><i class="dc"${m ? ` style="background:${col}" title="±${dec((m.spread/2).toFixed(1))}°"` : ''}></i></div>`;
  }).join('') + `<p class="dhint">${esc(U('DotHint'))}</p>`;
}

/* ---------- умные предупреждения ---------- */
const SM = {off:store.get('wx_sm_off', {}) || {}, dep:clamp(+store.get('wx_sm_dep', 450) || 450, 240, 1380), sel:'', cards:null};
const smIcon = (p, z = 18) => `<svg width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`;
function renderSmart() {
  if (!LONG.d) { if (LONG.err) $('smartOut').innerHTML = `<div class="card"><div class="state">${esc(U('DaysNA'))}</div></div>`; return; }
  const C = SM.cards = SMART.build(LONG.d, LONG.kp, {now:Date.now(), dep:SM.dep, lat:sel.lat, lon:sel.lon, lang});
  const live = k => C[k].active && !SM.off[k], keys = SMART.KEYS;
  if (!C[SM.sel]) SM.sel = keys.find(live) || 'ice';
  const a = C[SM.sel], off = !!SM.off[SM.sel], can = a.active && !off;
  const vis = a.line ? `<div class="sm-line"><div class="sm-tr">${a.line.segs.map(([s, n]) => `<i style="left:${s/24*100}%;width:${n/24*100}%"></i>`).join('')}<u style="left:${a.line.m}%"></u></div><div class="sm-lb">${a.line.lbl.map(x => `<span>${x}</span>`).join('')}</div></div>`
    : a.bars ? `<div class="sm-bars">${a.bars.map(b => `<div${b.on ? ' class="on"' : ''}><b>${a.barPre && b.on ? a.barPre : ''}${b.top}</b><span class="bx"><i style="height:${Math.max(6, Math.min(100, b.h))}%"></i></span><small>${esc(b.n)}</small></div>`).join('')}</div>` : '';
  const dep = SM.sel === 'ice' ? `<div class="sm-dep"><span>${esc(U('Dep'))}</span><button type="button" data-dep="-30" aria-label="${esc(U('Earlier'))}">−</button><b aria-live="polite">${String(Math.floor(SM.dep/60)).padStart(2, '0')}:${String(SM.dep % 60).padStart(2, '0')}</b><button type="button" data-dep="30" aria-label="${esc(U('LaterB'))}">+</button></div>` : '';
  $('smartOut').innerHTML = `<div class="card sm-hero" style="--c:${a.color}">${SM.sel === 'aurora' && a.active ? '<div class="sm-sky"></div>' : ''}
      <div class="sm-k">${smIcon(a.icon)}${esc(a.kick)}</div><div class="sm-b"><strong${a.big.length > 8 ? ' class="s"' : ''}>${esc(a.big)}</strong><span>${esc(a.sub)}</span></div><p>${esc(a.text)}</p>${vis}${dep}
      <div class="sm-f"><button type="button" class="sm-send" data-send ${can ? '' : 'disabled'}>${esc(off ? U('OffB') : a.active ? U('Send') : U('Idle'))}</button>
      <button type="button" class="sw" role="switch" aria-checked="${!off}" data-tog aria-label="${esc(U('Tog'))}: ${esc(a.name)}"><i></i></button></div></div>
    <div class="card sm-rows">${keys.filter(k => k !== SM.sel).map(k => `<button type="button" data-sm="${k}"><span class="sm-i" style="color:${live(k) ? C[k].color : '#9FB0C6'}">${smIcon(C[k].icon)}</span><span class="sm-n"><b>${esc(C[k].name)}</b><small>${esc(SM.off[k] ? U('Off') : C[k].status)}</small></span>${smIcon('m9 6 6 6-6 6', 16)}</button>`).join('')}</div>`;
  const s = $('iceStrip'); s.hidden = !(live('ice') && C.ice.extra);
  s.innerHTML = `${smIcon(C.ice.icon, 20)}<span>${esc(C.ice.pt)}</span>${smIcon('m9 6 6 6-6 6', 16)}`;
  document.body.classList.toggle('aurora', tabCur === 'alerts' && SM.sel === 'aurora' && a.active);
  renderBell();
}
$('smartOut').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.sm) SM.sel = b.dataset.sm;
  else if (b.dataset.dep) { SM.dep = clamp(SM.dep + +b.dataset.dep, 240, 1380); store.set('wx_sm_dep', SM.dep); syncState(); }
  else if ('tog' in b.dataset) { SM.off[SM.sel] = !SM.off[SM.sel]; store.set('wx_sm_off', SM.off); syncState(); }
  else if ('send' in b.dataset) { smartSend(SM.sel); return; }
  renderSmart();
});
async function smartSend(k) {
  const a = SM.cards[k], p = await askPermission();
  toast(a.emo, a.pt, a.px, 'info');
  if (p === 'granted') { const err = await systemNotify(`${a.emo} ${a.pt}`, a.px, 'smart-' + k); if (err) { lastNotifErr = err; notifStatus(); } }
}
/* уведомление телефона, когда приложение свёрнуто; на открытом экране ничего не всплывает */
async function smartFire() {
  if (!SM.cards || !LONG.d) return;
  let seen = store.get('wx_sm_seen', {}) || {};
  try { const c = await caches.open('wx-data'), r = await c.match(stateURL('__smseen')); if (r) { const s2 = await r.json(); for (const k in s2) seen[k] = Math.max(seen[k] || 0, s2[k]); } } catch (e) {}
  if (!document.hidden) return;   /* приложение открыто: хватает колокольчика и строки на главном экране */
  const now = Date.now(), due = perm() === 'granted' ? SMART.due(SM.cards, SM.off, seen, now, LONG.d.off) : []; if (!due.length) return;
  due.forEach(k => {
    const a = SM.cards[k]; seen[k] = now;
    systemNotify(`${a.emo} ${a.pt}`, `${placeName(sel)}. ${a.px}`, 'smart-' + k);
  });
  store.set('wx_sm_seen', seen);
  try { const c = await caches.open('wx-data'); await c.put(stateURL('__smseen'), new Response(JSON.stringify(seen), {headers:{'Content-Type':'application/json'}})); } catch (e) {}
}
$('iceStrip').addEventListener('click', () => { SM.sel = 'ice'; renderSmart(); setTab('alerts'); });
function renderBell() {
  const n = (SM.cards ? SMART.KEYS.filter(k => SM.cards[k].active && !SM.off[k]).length : 0) + alerts.length, el = $('bellN');
  el.hidden = !n; el.textContent = n; $('bell').setAttribute('aria-label', t('u2Bell', {n}));
}

/* ---------- шапка и выбор места ---------- */
function renderHead() { $('placeNm').textContent = placeName(sel).split(',')[0]; $('placeBtn').title = placeName(sel); }
const PICK_IDS = ['riga', 'olaine', 'jurmala', 'jelgava', 'liepaja', 'ventspils', 'valmiera', 'cesis', 'daugavpils', 'rezekne', 'jekabpils'];
function renderPick() {
  renderHead();
  const box = $('chips'), ps = gridBase ? posNow() : 0;
  const line = w => w ? `${fmt(w.T)}, ${wmo(w.code)[0].toLowerCase()}` : '';
  const favHtml = favs.length ? `<div class="ph">${esc(U('Fav'))}</div><div class="favs">${favs.map((f, i) => `<button type="button" class="chip" data-fav="${i}" aria-pressed="${!sel.geo && samePlace(f, sel)}">★ ${esc(f.name)}</button>`).join('')}</div>` : '';
  box.innerHTML = `<button type="button" class="geo-b" id="geoChip" aria-pressed="${!!sel.geo}">${GEO.busy ? '<i class="spin"></i>' : '📍'} <span>${esc(U('Here'))}${sel.geo && sel.name ? ': ' + esc(sel.name.split(',')[0]) : ''}</span></button>${favHtml}
    <div class="tiles">${PICK_IDS.map(id => { const T = TOWNS[id] || SMALL[id], w = TOWNS[id] ? cityAt({lat:T.lat, lon:T.lon}, ps) : smallAt(id, ps);
      return `<button type="button" class="tile" data-id="${id}" aria-pressed="${!sel.geo && samePlace(T, sel)}"><img src="img/${id}-s.webp" alt="" loading="lazy" width="234" height="288"><span><b>${esc(phName(id))}</b><small>${esc(line(w))}</small></span></button>`; }).join('')}</div>
    <p class="dhint">${esc(U('NoPhoto'))}</p>`;
}
const pickDlg = $('pick');
$('placeBtn').addEventListener('click', () => { if (!smallData) loadSmall().then(() => { if (pickDlg.open) renderPick(); }); renderPick(); pickDlg.showModal(); document.documentElement.classList.add('gi-lock'); $('placeBtn').blur(); });
pickDlg.addEventListener('close', () => { document.documentElement.classList.remove('gi-lock'); document.body.classList.remove('typing'); $('qres').style.display = 'none'; });
$('pickX').addEventListener('click', () => pickDlg.close());
pickDlg.addEventListener('click', e => {
  if (e.target === pickDlg) return pickDlg.close();
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'geoChip') { locateMe(true); pickDlg.close(); }
  else if (b.dataset.fav) { const f = favs[+b.dataset.fav]; pickDlg.close(); newSel({name:f.name, lat:f.lat, lon:f.lon}); }
  else if (b.dataset.id) { const id = b.dataset.id, T = TOWNS[id] || SMALL[id]; pickDlg.close(); newSel(TOWNS[id] ? {id, lat:T.lat, lon:T.lon} : {sid:id, lat:T.lat, lon:T.lon}); }
  else if (b.closest('#qres') && !b.disabled) pickDlg.close();
});

/* выбранная на карте точка: строка с погодой и переход к прогнозу */
function renderMapSel() {
  const c = lastW && lastW.current;
  $('mapSel').innerHTML = `<span><b>${esc(placeName(sel).split(',')[0])}</b><small>${c ? esc(fmt(c.temperature_2m) + ', ' + wmo(c.weather_code)[0].toLowerCase()) : '…'}</small></span><em>${esc(U('Open'))}</em>${smIcon('m9 6 6 6-6 6', 16)}`;
}
$('mapSel').addEventListener('click', () => setTab('now'));

function renderCredits() {
  $('credits').innerHTML = CREDITS.map(([id, by, lic, f]) => `${esc(phName(id))}: ${link(W + f, by)}, ${LIC[lic] ? link('https://creativecommons.org/licenses/' + LIC[lic] + '/', lic) : lic}`).join('<br>') + `<p>${esc(U('Credit'))}</p>`;
}
function ui2Lang() { NOW.mk = ''; renderHead(); renderNow(); renderDays(); renderSmart(); renderCredits(); renderMapSel(); scrPlay(!!NOW.timer); }
let tickAt = 0, tickH = -1;
let retryAt = 0;
function ui2Tick(now) {
  if (!lastW && offline && !document.hidden && now - retryAt > 60e3) { if (retryAt) { loadPoint(); if (!stamp.cities) guarded('ct', loadCities); } retryAt = now; }   /* нет данных: повторяем сами раз в минуту */
  if (now - tickAt < 60e3) return; tickAt = now;
  const hr = new Date(now).getHours(); if (hr !== tickH) { tickH = hr; renderDays(); }
  if (!NOW.i) renderNow(); renderSmart(); if (tabCur === 'map') renderMapSel();
}

applyTab(); renderPick(); renderCredits(); setPhoto(photoFor(sel)); scrPlay(false);
if (history.state && history.state.tab) setTab(history.state.tab, true);
if (lastW) { renderHero(); guarded('long', loadLong); }
