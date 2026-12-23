'use strict';
/* Laiks — умные предупреждения: гололёд, мойка, северное сияние, летние шины.
   Чистый расчёт и тексты (ru / lv / en). Подключается и на странице, и в сервис-воркере (sw.js), поэтому
   здесь нет обращений к document. Данные: Open-Meteo (вчера + 14 дней) и прогноз Kp центра NOAA SWPC. */
const SMART = (() => {
  const H = 36e5, WET = 0.1, FRZ = [56, 57, 66, 67], KP_MIN = 5, CLOUD_MAX = 60;
  const LOCS = {ru:'ru-RU', lv:'lv-LV', en:'en-GB'};
  const KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';
  const url = (lat, lon) => `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=Europe%2FRiga&wind_speed_unit=ms`
    + '&hourly=temperature_2m,precipitation,weather_code,cloud_cover'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&past_days=1&forecast_days=14';

  /* ответ Open-Meteo → удобный вид; дни начинаются с сегодняшнего */
  function pack(j) {
    const h = j.hourly, d = j.daily, cut = a => (a || []).slice(1), off = j.utc_offset_seconds*1000;
    return {off, base:Date.parse(h.time[0] + ':00Z') - off, T:h.temperature_2m, P:h.precipitation, C:h.weather_code, CL:h.cloud_cover,
      D:{t:cut(d.time), code:cut(d.weather_code), hi:cut(d.temperature_2m_max), lo:cut(d.temperature_2m_min), sum:cut(d.precipitation_sum), pp:cut(d.precipitation_probability_max), w:cut(d.wind_speed_10m_max)}};
  }
  /* прогноз Kp: сейчас NOAA отдаёт список объектов, раньше была таблица с заголовком — понимаем оба вида */
  function packKp(j) {
    if (!Array.isArray(j)) return null;
    const r = j.map(x => Array.isArray(x) ? [x[0], x[1]] : [x.time_tag, x.kp ?? x.Kp])
      .map(([t, k]) => ({t:Date.parse(String(t).replace(' ', 'T') + 'Z'), k:Number(k)})).filter(x => Number.isFinite(x.t) && Number.isFinite(x.k));
    return r.length ? r : null;
  }
  /* высота Солнца, градусы (упрощённая формула, точности ±0,5° здесь достаточно) */
  function sunEl(ms, lat, lon) {
    const r = Math.PI/180, n = ms/864e5 + 2440587.5 - 2451545, g = (357.529 + 0.98560028*n)*r, L = 280.459 + 0.98564736*n + 1.915*Math.sin(g) + 0.02*Math.sin(2*g);
    const e = 23.439*r, dec = Math.asin(Math.sin(e)*Math.sin(L*r)), ra = Math.atan2(Math.cos(e)*Math.sin(L*r), Math.cos(L*r));
    const ha = ((280.46061837 + 360.98564736629*n + lon)*r - ra);
    return Math.asin(Math.sin(lat*r)*Math.sin(dec) + Math.cos(lat*r)*Math.cos(dec)*Math.cos(ha))/r;
  }

  /* лёд возможен, если не выше нуля и за последние 16 часов были осадки, либо идёт ледяной дождь */
  function icyAt(d, i) {
    if (d.T[i] == null) return false;
    if (FRZ.includes(d.C[i])) return true;
    if (d.T[i] > 0) return false;
    for (let k = Math.max(0, i - 16); k <= i; k++) if ((d.P[k] ?? 0) >= WET) return true;
    return false;
  }
  const idx = (d, ms) => Math.max(0, Math.min(d.T.length - 1, Math.floor((ms - d.base)/H)));
  const localMin = (d, ms) => Math.floor(((ms + d.off) % 864e5)/6e4);
  function ice(d, now, dep) {
    const i0 = idx(d, now), n = Math.min(d.T.length, i0 + 30), icy = [];
    for (let i = i0; i < n; i++) icy.push(icyAt(d, i));
    let a = icy.indexOf(true), b = a;
    if (a >= 0) for (let k = a, gap = 0; k < icy.length && gap <= 2; k++) { if (icy[k]) { b = k; gap = 0; } else gap++; }
    const lm = localMin(d, now), tom = lm >= dep, depMs = now - lm*6e4 - (now % 6e4) + (tom ? 864e5 : 0) + dep*6e4, e = idx(d, depMs);
    const road = icyAt(d, e) ? 5 : 0, glass = (d.T[e] ?? 9) <= -3 ? 5 : 0, segs = [];
    for (let k = 0; k < Math.min(24, icy.length); k++) if (icy[k]) { const s = segs[segs.length - 1]; if (s && s[0] + s[1] === k) s[1]++; else segs.push([k, 1]); }
    return {active:a >= 0, a:d.base + (i0 + a)*H, b:d.base + (i0 + b + 1)*H, open:b === icy.length - 1, now:a === 0, tom, road, glass, extra:road + glass, segs, m:Math.max(0, Math.min(100, (depMs - d.base - i0*H)/(24*H)*100)), start:d.base + i0*H,
      min:Math.min(...d.T.slice(i0, n).filter(v => v != null))};
  }
  /* три и более сухих дня подряд, днём теплее −5° */
  function wash(d, now) {
    const D = d.D, dry = i => D.pp[i] != null && D.pp[i] <= 30 && (D.sum[i] ?? 0) < 0.3;
    for (let i = localMin(d, now) >= 18*60 ? 1 : 0; i < 5; i++) {
      let n = 0; while (i + n < D.t.length && dry(i + n)) n++;
      if (n >= 3 && D.hi[i] > -5) return {i, n, frost:Math.min(D.lo[i], D.lo[i + 1] ?? 9) <= -2};
    }
    return null;
  }
  function aurora(d, kp, now, lat, lon) {
    if (!kp) return null;
    const s = kp.filter(x => x.t + 3*H > now && x.t < now + 24*H && sunEl(x.t + 1.5*H, lat, lon) < -8).map(x => {
      const i = idx(d, x.t), cl = d.CL.slice(i, i + 3).filter(v => v != null);
      return {t:x.t, k:x.k, cl:cl.length ? cl.reduce((p, q) => p + q, 0)/cl.length : 100};
    });
    if (!s.length) return {none:true, active:false, s, max:0};
    const ok = s.filter(x => x.k >= KP_MIN && x.cl < CLOUD_MAX), max = Math.max(...s.map(x => x.k));
    if (!ok.length) return {active:false, s, max, cloudy:max >= KP_MIN};
    const pk = ok.reduce((p, q) => q.k > p.k ? q : p);
    return {active:true, s, max:pk.k, from:Math.max(ok[0].t, now), to:ok[ok.length - 1].t + 3*H, peak:pk.t + 1.5*H};
  }
  /* напоминание только весной: ночью стабильно выше +3°, средняя за день не ниже +7° */
  function tyres(d) {
    const D = d.D, m = +D.t[0].slice(5, 7), dd = +D.t[0].slice(8, 10), season = m >= 3 && m <= 5, lo = D.lo.slice(0, 7), hi = D.hi.slice(0, 7), min = Math.min(...lo);
    const studs = m === 3 ? 31 - dd + 30 : m === 4 ? 30 - dd : -1;
    return {season, active:season && min > 3 && hi.every((v, i) => (v + lo[i])/2 >= 7), min, lo, studs};
  }

  const plRu = (n, a, b, c) => { const x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; };
  const plLv = (n, a, b) => n % 10 === 1 && n % 100 !== 11 ? a : b;
  const TX = {
    ru:{today:'сегодня', tom:'завтра', calm:'Спокойно', days:n => n + ' ' + plRu(n, 'день', 'дня', 'дней'),
      ice:{name:'Гололёд', till:x => 'Гололёд возможен до ' + x, from:(a, b, w) => `Гололёд возможен ${w}с ${a} до ${b}`, long:'Гололёд возможен весь день', earlier:(w, n) => `выезд ${w}, на ${n} минут раньше`, usual:w => `выезд ${w}, как обычно`,
        glass:'5 минут на очистку стёкол', road:'5 минут на скользкую дорогу', and:' и ', plan:s => `Заложите ${s}.`, clear:'К времени выезда льда на дороге не ожидается.',
        warm:x => `В ближайшие сутки не ниже ${x}, дорога не замёрзнет.`, dry:'Осадков не было, дорога сухая. На мостах возможен иней.', st:(w, x) => `Выезд ${w} в ${x}`, stNo:'Опасности нет', pt:(w, x) => `${w === 'завтра' ? 'Завтра' : 'Сегодня'} выезжайте в ${x}`, ptU:w => `${w === 'завтра' ? 'Завтра' : 'Сегодня'} выезжайте как обычно`},
      wash:{name:'Мойка автомобиля', wait:'Подождите', sub:(a, b) => `без осадков, ${a} – ${b}`, text:w => `Мойте ${w}: автомобиль дольше останется чистым.`, frost:' После мойки протрите уплотнители дверей: ночью мороз.', no:'Трёх сухих дней подряд пока не видно.', st:(w, n) => `Мойте ${w}, сухо ${n}`, stNo:'Сухих дней пока нет', pt:w => `Мойте автомобиль ${w}`, px:(a, b, n) => `Дальше сухо: ${a} – ${b}, ${n} без осадков.`},
      aur:{name:'Северное сияние', on:'Возможно северное сияние', text:x => `Небо без плотных облаков, пик около ${x}. Лучше за городом, смотрите на север.`, low:x => `Магнитная активность до Kp ${x}. В Латвии сияние видно примерно с Kp 5.`, cloudy:x => `Активность высокая, до Kp ${x}, но небо закроют облака.`, none:'Ночи сейчас слишком светлые для сияния.', na:'Прогноз магнитной активности временно недоступен.', st:x => `Можно увидеть с ${x}`, stNo:'Не ожидается', stCl:'Активность есть, но облачно', px:(a, b) => `С ${a} до ${b}. Смотрите на север, лучше за городом.`},
      tyr:{name:'Летние шины', on:'Пора ставить летние шины', till:'До весны', wait:'Пока рано', sub:'самая холодная ночь недели', text:n => 'Заморозков не ожидается.' + (n >= 0 ? ` Шипованные шины разрешены до 30 апреля${n > 0 ? `, ${plRu(n, 'остался', 'осталось', 'осталось')} ${n} ${plRu(n, 'день', 'дня', 'дней')}` : ''}.` : ''), later:'Напомню весной, когда ночи станут теплее +3°.', soon:x => `Ночью ещё до ${x}. Напомню, когда станет стабильно теплее +3°.`, st:'Пора ставить летние', stNo:'Напомню весной', px:x => `Всю неделю ночью не ниже ${x}. Запишитесь на шиномонтаж заранее.`}},
    lv:{today:'šodien', tom:'rīt', calm:'Mierīgi', days:n => n + ' ' + plLv(n, 'diena', 'dienas'),
      ice:{name:'Apledojums', till:x => 'Apledojums iespējams līdz ' + x, from:(a, b, w) => `Apledojums iespējams ${w}no ${a} līdz ${b}`, long:'Apledojums iespējams visu dienu', earlier:(w, n) => `izbraukšana ${w}, ${n} minūtes agrāk`, usual:w => `izbraukšana ${w}, kā parasti`,
        glass:'5 minūtēm stiklu tīrīšanai', road:'5 minūtēm slidenam ceļam', and:' un ', plan:s => `Rēķinieties ar ${s}.`, clear:'Izbraukšanas laikā ledus uz ceļa nav gaidāms.',
        warm:x => `Tuvākajā diennaktī ne zemāk par ${x}, ceļš neapledos.`, dry:'Nokrišņu nav bijis, ceļš ir sauss. Uz tiltiem iespējama sarma.', st:(w, x) => `Izbrauciet ${w} ${x}`, stNo:'Nav bīstami', pt:(w, x) => `${w === 'rīt' ? 'Rīt' : 'Šodien'} izbrauciet ${x}`, ptU:w => `${w === 'rīt' ? 'Rīt' : 'Šodien'} izbrauciet kā parasti`},
      wash:{name:'Auto mazgāšana', wait:'Pagaidiet', sub:(a, b) => `bez nokrišņiem, ${a} – ${b}`, text:w => `Mazgājiet ${w}: automašīna ilgāk paliks tīra.`, frost:' Pēc mazgāšanas noslaukiet durvju blīves: naktī būs sals.', no:'Trīs sausas dienas pēc kārtas pagaidām nav gaidāmas.', st:(w, n) => `Mazgājiet ${w}, sauss ${n}`, stNo:'Sausu dienu pagaidām nav', pt:w => `Mazgājiet auto ${w}`, px:(a, b, n) => `Pēc tam sauss: ${a} – ${b}, ${n} bez nokrišņiem.`},
      aur:{name:'Ziemeļblāzma', on:'Iespējama ziemeļblāzma', text:x => `Debesis bez bieziem mākoņiem, maksimums ap ${x}. Vislabāk ārpus pilsētas, skatieties uz ziemeļiem.`, low:x => `Magnētiskā aktivitāte līdz Kp ${x}. Latvijā ziemeļblāzma redzama aptuveni no Kp 5.`, cloudy:x => `Aktivitāte ir augsta, līdz Kp ${x}, taču debesis klās mākoņi.`, none:'Naktis pašlaik ir pārāk gaišas ziemeļblāzmai.', na:'Magnētiskās aktivitātes prognoze īslaicīgi nav pieejama.', st:x => `Var redzēt no ${x}`, stNo:'Nav gaidāma', stCl:'Aktivitāte ir, bet mākoņains', px:(a, b) => `No ${a} līdz ${b}. Skatieties uz ziemeļiem, vislabāk ārpus pilsētas.`},
      tyr:{name:'Vasaras riepas', on:'Laiks likt vasaras riepas', till:'Līdz pavasarim', wait:'Vēl par agru', sub:'nedēļas aukstākā nakts', text:n => 'Salnas nav gaidāmas.' + (n >= 0 ? ` Radžotās riepas atļautas līdz 30. aprīlim${n > 0 ? `, ${plLv(n, 'atlikusi', 'atlikušas')} ${n} ${plLv(n, 'diena', 'dienas')}` : ''}.` : ''), later:'Atgādināšu pavasarī, kad naktis kļūs siltākas par +3°.', soon:x => `Naktīs vēl līdz ${x}. Atgādināšu, kad būs stabili siltāks par +3°.`, st:'Laiks likt vasaras riepas', stNo:'Atgādināšu pavasarī', px:x => `Visu nedēļu naktīs ne zemāk par ${x}. Piesakieties riepu maiņai laikus.`}},
    en:{today:'today', tom:'tomorrow', calm:'All calm', days:n => n + (n === 1 ? ' day' : ' days'),
      ice:{name:'Icy roads', till:x => 'Ice possible until ' + x, from:(a, b, w) => `Ice possible ${w}from ${a} to ${b}`, long:'Ice possible all day', earlier:(w, n) => `leave ${w}, ${n} minutes earlier`, usual:w => `leave ${w} as usual`,
        glass:'5 minutes to clear the windows', road:'5 minutes for the slippery road', and:' and ', plan:s => `Allow ${s}.`, clear:'No ice is expected on the road when you leave.',
        warm:x => `No colder than ${x} in the next 24 hours, so the road will not freeze.`, dry:'No precipitation, the road is dry. Frost is possible on bridges.', st:(w, x) => `Leave ${w} at ${x}`, stNo:'No danger', pt:(w, x) => `Leave ${w} at ${x}`, ptU:w => `Leave ${w} as usual`},
      wash:{name:'Car wash', wait:'Better wait', sub:(a, b) => `dry, ${a} – ${b}`, text:w => `Wash it ${w}: the car will stay clean for longer.`, frost:' Wipe the door seals afterwards: it will freeze overnight.', no:'No three dry days in a row in sight yet.', st:(w, n) => `Wash ${w}, dry for ${n}`, stNo:'No dry spell yet', pt:w => `Wash your car ${w}`, px:(a, b, n) => `Then it stays dry: ${a} – ${b}, ${n} without rain.`},
      aur:{name:'Northern lights', on:'Northern lights possible', text:x => `No thick cloud, peak around ${x}. Best outside the city, look north.`, low:x => `Geomagnetic activity up to Kp ${x}. In Latvia the lights are visible from about Kp 5.`, cloudy:x => `Activity is high, up to Kp ${x}, but clouds will cover the sky.`, none:'Nights are currently too bright for the northern lights.', na:'The geomagnetic forecast is temporarily unavailable.', st:x => `Visible from ${x}`, stNo:'Not expected', stCl:'Active, but cloudy', px:(a, b) => `From ${a} to ${b}. Look north, best outside the city.`},
      tyr:{name:'Summer tyres', on:'Time for summer tyres', till:'Until spring', wait:'Too early', sub:'coldest night this week', text:n => 'No frost is expected.' + (n >= 0 ? ` Studded tyres are allowed until 30 April${n > 0 ? `, ${n} ${n === 1 ? 'day' : 'days'} left` : ''}.` : ''), later:'I will remind you in spring, when nights are warmer than +3°.', soon:x => `Nights are still down to ${x}. I will remind you when it stays above +3°.`, st:'Time for summer tyres', stNo:'I will remind you in spring', px:x => `No colder than ${x} at night all week. Book the tyre change early.`}}
  };
  const ICON = {ice:'M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17', wash:'M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3Z', aurora:'M4 19c3-4 5 1 8-2s5-1 8-4M6 13V7M10 13V4M14 11V3M18 9V5', tyres:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 3v5.5M12 15.5V21M3 12h5.5M15.5 12H21'};
  const EMO = {ice:'🧊', wash:'🧽', aurora:'🌌', tyres:'🛞'};
  const COL = {ice:'#FFC46B', wash:'#7FC4FF', aurora:'#7BEBBE', tyres:'#C9B6FF'};

  /* готовые карточки: d — pack(), kp — packKp() или null, o = {now, dep, lat, lon, lang} */
  function build(d, kp, o) {
    const X = TX[o.lang] || TX.ru, L = LOCS[o.lang] || LOCS.ru, now = o.now, out = {};
    const hm = ms => new Date(ms).toLocaleTimeString(L, {timeZone:'Europe/Riga', hour:'2-digit', minute:'2-digit', hour12:false});
    const mm = m => String(Math.floor(((m + 1440) % 1440)/60)).padStart(2, '0') + ':' + String((m + 1440) % 60).padStart(2, '0');
    const dg = v => { const r = Math.round(v); return (r > 0 ? '+' + r : r < 0 ? '−' + Math.abs(r) : '0') + '°'; };
    const wd = i => new Date(d.D.t[i] + 'T12:00:00Z').toLocaleDateString(L, {timeZone:'UTC', weekday:'short'});
    const wdL = i => i === 0 ? X.today : i === 1 ? X.tom : new Date(d.D.t[i] + 'T12:00:00Z').toLocaleDateString(L, {timeZone:'UTC', weekday:'short', day:'numeric', month:'short'});
    const num = v => { const s = (Math.round(v*10)/10).toString(); return o.lang === 'en' ? s : s.replace('.', ','); };

    const I = ice(d, now, o.dep), w = I.tom ? X.tom : X.today, go = mm(o.dep - I.extra), why = [I.glass ? X.ice.glass : '', I.road ? X.ice.road : ''].filter(Boolean).join(X.ice.and);
    const kick = !I.active ? X.ice.name : I.now && I.open ? X.ice.long : I.now ? X.ice.till(hm(I.b)) : X.ice.from(hm(I.a), hm(I.b), Math.floor((I.a + d.off)/864e5) > Math.floor((now + d.off)/864e5) ? X.tom + ' ' : '');
    out.ice = {active:I.active, name:X.ice.name, kick, big:I.active ? go : X.calm, sub:!I.active ? '' : I.extra ? X.ice.earlier(w, I.extra) : X.ice.usual(w),
      text:!I.active ? (I.min > 0 ? X.ice.warm(dg(I.min)) : X.ice.dry) : I.extra ? X.ice.plan(why) : X.ice.clear,
      status:I.active ? X.ice.st(w, go) : X.ice.stNo, line:I.active ? {segs:I.segs, m:I.m, lbl:[0, 6, 12, 18, 24].map(k => hm(I.start + k*H))} : null, extra:I.extra,
      pt:I.extra ? X.ice.pt(w, go) : X.ice.ptU(w), px:kick + '.' + (I.extra ? ' ' + X.ice.plan(why) : '')};

    const W = wash(d, now), wn = W ? X.days(W.n) : '', wa = W ? wd(W.i) : '', wb = W ? wd(W.i + W.n - 1) : '';
    out.wash = {active:!!W, name:X.wash.name, kick:X.wash.name, big:W ? wn : X.wash.wait, sub:W ? X.wash.sub(wdL(W.i), W.n > 6 ? wdL(W.i + W.n - 1) : wb) : '', text:W ? X.wash.text(wdL(W.i)) + (W.frost ? X.wash.frost : '') : X.wash.no,
      status:W ? X.wash.st(wdL(W.i), wn) : X.wash.stNo, bars:d.D.pp.slice(0, 7).map((p, i) => { const on = W && i >= W.i && i < W.i + W.n; return {n:wd(i), top:(p ?? 0) + '%', h:p ?? 0, on}; }),
      pt:W ? X.wash.pt(wdL(W.i)) : '', px:W ? X.wash.px(wa, W.n > 6 ? wdL(W.i + W.n - 1) : wb, wn) : ''};

    const A = aurora(d, kp, now, o.lat, o.lon), AX = X.aur;
    out.aurora = {active:!!(A && A.active), name:AX.name, kick:A && A.active ? AX.on : AX.name, big:A && A.active ? hm(A.from) + '–' + hm(A.to) : X.calm, sub:'',
      text:!A ? AX.na : A.none ? AX.none : A.active ? AX.text(hm(A.peak)) : A.cloudy ? AX.cloudy(num(A.max)) : AX.low(num(A.max)), status:A && A.active ? AX.st(hm(A.from)) : A && A.cloudy ? AX.stCl : AX.stNo,
      bars:A && A.s.length ? A.s.slice(0, 7).map(x => ({n:hm(x.t), top:num(x.k), h:x.k/9*100, on:x.k >= KP_MIN})) : null, barPre:'Kp ', pt:AX.on, px:A && A.active ? AX.px(hm(A.from), hm(A.to)) : ''};

    const Y = tyres(d), TY = X.tyr;
    out.tyres = {active:Y.active, name:TY.name, kick:Y.active ? TY.on : TY.name, big:Y.active ? dg(Y.min) : Y.season ? TY.wait : TY.till, sub:Y.active ? TY.sub : '', text:Y.active ? TY.text(Y.studs) : Y.season ? TY.soon(dg(Y.min)) : TY.later,
      status:Y.active ? TY.st : Y.season ? TY.wait : TY.stNo, bars:Y.season ? Y.lo.map((v, i) => ({n:wd(i), top:dg(v), h:Math.max(6, Math.min(100, v*10)), on:v > 3})) : null, pt:TY.on, px:TY.px(dg(Y.min))};
    Object.keys(out).forEach(k => { out[k].icon = ICON[k]; out[k].emo = EMO[k]; out[k].color = COL[k]; });
    return out;
  }
  /* не чаще: лёд и сияние раз в 20 часов, мойка раз в 5 дней, шины раз в 2 недели; тихие часы 23:00–07:00 */
  const EVERY = {ice:20*H, aurora:20*H, wash:120*H, tyres:336*H};
  function due(cards, off, seen, now, offMs) {
    const h = Math.floor(((now + offMs) % 864e5)/H); if (h < 7 || h >= 23) return [];
    return Object.keys(EVERY).filter(k => cards[k].active && !(off && off[k]) && !(k === 'ice' && !cards.ice.extra) && now - (seen[k] || 0) > EVERY[k]);
  }
  return {url, KP_URL, pack, packKp, build, due, icyAt, idx, sunEl, KEYS:['ice', 'wash', 'aurora', 'tyres']};
})();
