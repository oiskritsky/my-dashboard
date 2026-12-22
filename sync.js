/* «Мой бонус» — синхронизация. Запускается закладкой на сайте avtoprom.tech.
   Читает личный отчёт в вашем же браузере (ваша сессия), шифрует AES-256-GCM
   паролем синхронизации и передаёт в приложение на этом же устройстве.
   Ничего ни на какой сервер не отправляет и ничего на сайте не меняет. */
(function () {
  "use strict";
  if (location.hostname !== "avtoprom.tech") { alert("Откройте эту закладку на сайте avtoprom.tech"); return; }
  if (document.getElementById("apb-sync-root")) return;

  var PWA = "https://oiskritsky.github.io/my-dashboard/";
  try { var cs = document.currentScript; if (cs && cs.src) PWA = new URL(".", cs.src).href; } catch (e) {}

  var ITERS = 310000, RATE = 22, MAX_MONTHS = 8;
  var enc = new TextEncoder();
  var MONTH_SHORT = { Январь: "Янв", Февраль: "Фев", Март: "Мар", Апрель: "Апр", Май: "Май", Июнь: "Июн", Июль: "Июл", Август: "Авг", Сентябрь: "Сен", Октябрь: "Окт", Ноябрь: "Ноя", Декабрь: "Дек" };
  var TYPE_SHORT = {
    "Техобслуживание/Технический ремонт": "ТО",
    "Предпродажная подготовка": "ПП",
    "Гарантийный ремонт": "ГР",
    "Гарантийный ремонт (дилерский)": "ГРД",
    "Возмещаемый гарантийный ремонт": "ВГР",
    "Восстановление нового автомобиля": "ВНА",
    "Комплектация автомобиля": "КА",
    'Предпродажная подготовка "Trade in"': "ППТИ"
  };

  /* ---------- утилиты ---------- */
  var r2 = function (x) { return Math.round(x * 100) / 100; };
  var r3 = function (x) { return Math.round(x * 1000) / 1000; };
  var num = function (s) { return parseFloat(String(s).replace(/\s/g, "").replace(",", ".")) || 0; };
  var stripTags = function (s) { return s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(); };
  function b64url(bytes) {
    var bin = "", i;
    for (i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function fmtNow() {
    return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
      .format(new Date()).replace(",", "");
  }
  async function get(url) {
    var r = await fetch(url, { credentials: "same-origin" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.text();
  }
  async function gzip(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function deriveKey(pass, salt) {
    var km = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: ITERS, hash: "SHA-256" },
      km, { name: "AES-GCM", length: 256 }, false, ["encrypt"]
    );
  }

  /* ---------- парсеры отчёта ---------- */
  function parseMonthPage(html) {
    var m;
    var status = (html.match(/data-testid="motivation-status">([^<]+)</) || [])[1] || "";
    var total = num((html.match(/class="total">([\d\s,]+)</) || [])[1]);
    var works = parseInt((html.match(/Работ: <b>(\d+)</) || [])[1], 10) || 0;
    var hours = num((html.match(/Часов: <b>([\d,]+)</) || [])[1]);
    var employee = stripTags((html.match(/data-testid="motivation-employee">([^<]+)</) || [])[1] || "");
    var calcRows = [];
    var rowRe = /<td class="group-name">\s*<b>([^<]+)<\/b>\s*<\/td>\s*<td>\s*<b>([\d,]+)<\/b>\s*<\/td>\s*<td>\s*<b>([\d,]+)<\/b>\s*<\/td>/g;
    while ((m = rowRe.exec(html))) calcRows.push({ name: stripTags(m[1]), h: r3(num(m[2])), sum: r2(num(m[3])) });
    var extraItems = [];
    var itemRe = /(\d{2}\.\d{2}\.\d{4})\s*·\s*Автомобиль\s*(#\d+):\s*([\d,]+)\s*×\s*([\d,]+)\s*=\s*([\d\s,]+)\s*баллов/g;
    while ((m = itemRe.exec(html))) extraItems.push([m[1].slice(0, 5), m[2], num(m[3]), num(m[5])]);
    var months = [];
    var optRe = /<option value="(\d{4}-\d{2})"[^>]*>([А-Яа-я]+ \d{4})<\/option>/g;
    while ((m = optRe.exec(html))) months.push({ id: m[1], label: m[2] });
    return {
      status: status, total: r2(total), works: works, hours: r3(hours), employee: employee,
      editId: (html.match(/data-edit-id="(\d+)"/) || [])[1],
      employeeId: (html.match(/data-employee-id="(\d+)"/) || [])[1],
      shopId: (html.match(/data-shop-id="(\d+)"/) || [])[1],
      calc: { rows: calcRows, total: r2(num((html.match(/Итого:<\/b>\s*<\/td>\s*<td>\s*<\/td>\s*<td>\s*<b>([\d,]+)</) || [])[1])) },
      base: r2(num((html.match(/<span>Базовый бонус<\/span>\s*<b>([\d\s,]+)</) || [])[1])),
      extra: r2(num((html.match(/<span>Доп\. выработка<\/span>\s*<b>([\d\s,]+)</) || [])[1])),
      adj: r2(num((html.match(/<span>Увеличение<\/span>\s*<b[^>]*>\+([\d\s,]+)</) || [])[1])),
      extraItems: extraItems.length ? extraItems : null,
      months: months
    };
  }
  function parseTableRows(html) {
    return html.split('<tr class="row-table">').slice(1).map(function (chunk) {
      var tds = [], m, re = /<td[^>]*>([\s\S]*?)<\/td>/g;
      while ((m = re.exec(chunk)) && tds.length < 10) tds.push(stripTags(m[1]));
      return tds;
    });
  }
  function buildDetail(ordersHtml, jobsHtml) {
    var orders = parseTableRows(ordersHtml)
      .filter(function (t) { return t.length >= 8 && /\S/.test(t[1]); })
      .map(function (t) { return [t[1], TYPE_SHORT[t[2]] || t[2], t[6], r2(num(t[3])), r2(num(t[4])), r2(num(t[5])), r2(num(t[7]))]; });
    if (!orders.length) return null;
    var brands = {}, buckets = [0, 0, 0, 0], night = 0, i;
    for (i = 0; i < orders.length; i++) {
      var o = orders[i], b = brands[o[2]] || (brands[o[2]] = { n: 0, h: 0, sum: 0 });
      b.n++; b.h += o[3]; b.sum += o[6];
      buckets[o[3] < 0.2 ? 0 : o[3] < 0.5 ? 1 : o[3] <= 1.0 ? 2 : 3]++;
      night += o[5];
    }
    var brandList = Object.keys(brands).map(function (k) { return [k, brands[k].n, r2(brands[k].h), r2(brands[k].sum)]; })
      .sort(function (a, b) { return b[3] - a[3]; });
    var works = {}, k, jobRows = parseTableRows(jobsHtml), i;
    for (i = 0; i < jobRows.length; i++) {
      var t = jobRows[i];
      if (t.length < 6) continue;
      var w = works[t[2]] || (works[t[2]] = { n: 0, h: 0 });
      w.n++; w.h += num(t[5]);
    }
    var worksList = Object.keys(works).map(function (n) { return [n, works[n].n, r3(works[n].h)]; })
      .sort(function (a, b) { return b[2] - a[2]; });
    if (worksList.length > 7) {
      var rest = worksList.slice(6);
      worksList = worksList.slice(0, 6).concat([["Прочие " + rest.length + " видов работ",
        rest.reduce(function (s, w) { return s + w[1]; }, 0), r3(rest.reduce(function (s, w) { return s + w[2]; }, 0))]]);
    }
    var totalH = r3(orders.reduce(function (s, o) { return s + o[3]; }, 0));
    var avgH = orders.length ? r3(totalH / orders.length) : 0;
    return {
      brands: brandList,
      buckets: { labels: ["до 0,2 НЧ", "0,2–0,5", "0,5–1,0", "больше 1"], counts: buckets },
      avgOrder: { h: avgH, points: r2(avgH * RATE) },
      night: r2(night),
      top: orders.slice().sort(function (a, b) { return b[6] - a[6]; }).slice(0, 5)
        .map(function (o) { return { num: o[0], brand: o[2], type: o[1], h: o[3], sum: o[6] }; }),
      works: worksList,
      orders: orders
    };
  }

  /* ---------- окно ---------- */
  var root = document.createElement("div");
  root.id = "apb-sync-root";
  document.body.appendChild(root);
  var sh = root.attachShadow({ mode: "open" });
  sh.innerHTML =
    '<style>' +
    '.bg{position:fixed;inset:0;z-index:2147483647;background:rgba(10,18,25,.8);display:flex;align-items:center;justify-content:center;padding:20px;' +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#EAF1F7}' +
    '.card{width:100%;max-width:360px;background:#2A3B4C;border:1px solid #3E5468;border-radius:16px;padding:24px 22px 18px;box-shadow:0 24px 60px rgba(0,0,0,.45)}' +
    'h1{font-size:20px;margin:0 0 6px;line-height:1.3}' +
    'p{font-size:14px;line-height:1.5;color:#B5C6D6;margin:0 0 14px}' +
    'input{width:100%;height:46px;border-radius:10px;border:1px solid #3E5468;background:#1B2833;color:#EAF1F7;font-size:16px;padding:0 14px;box-sizing:border-box;outline:none;margin-bottom:12px}' +
    'button{width:100%;height:46px;border-radius:10px;border:0;font-size:15px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px}' +
    '.p{background:#F5A524;color:#2A1D05}.s{background:transparent;color:#B5C6D6;border:1px solid #3E5468;font-weight:600}' +
    '.err{color:#F5A29A;font-size:14px;margin:-2px 0 10px;display:none}' +
    '.ok{font-size:15px;line-height:1.5;color:#EAF1F7;margin:0 0 14px;padding:12px 14px;border-radius:10px;background:rgba(47,191,155,.12);border:1px solid rgba(47,191,155,.3)}' +
    '.bar{height:6px;border-radius:3px;background:#1B2833;overflow:hidden;margin:0 0 14px}.bar i{display:block;height:100%;width:35%;border-radius:3px;background:#F5A524;animation:apb 1.1s ease-in-out infinite}' +
    '@keyframes apb{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}' +
    '</style><div class="bg"><div class="card"><div id="x"></div></div></div>';
  var x = sh.getElementById("x");
  function view(html) { x.innerHTML = html; }
  function close() { root.remove(); }
  function showPass() {
    view('<h1>Синхронизация с «Мой бонус»</h1>' +
      '<p>Личный отчёт будет прочитан в вашем браузере, зашифрован и сохранён в приложении на этом устройстве. На сервер ничего не уходит.</p>' +
      '<p>Введите пароль синхронизации. При первой синхронизации — придумайте его (запомните: восстановить нельзя).</p>' +
      '<input id="pass" type="password" autocomplete="off" aria-label="Пароль синхронизации" placeholder="Пароль синхронизации">' +
      '<div class="err" id="err"></div>' +
      '<button class="p" id="go">Синхронизировать</button><button class="s" id="no">Отмена</button>');
    var pass = sh.getElementById("pass"), err = sh.getElementById("err");
    pass.focus();
    sh.getElementById("no").onclick = close;
    function go() {
      if (pass.value.length < 4) { err.textContent = "Пароль — минимум 4 символа."; err.style.display = "block"; return; }
      run(pass.value).catch(function (e) { showError(e && e.message ? e.message : "Ошибка синхронизации"); });
    }
    sh.getElementById("go").onclick = go;
    pass.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } };
  }
  function showProgress(text) {
    view('<h1>Синхронизация…</h1><div class="bar"><i></i></div><p id="t"></p>');
    sh.getElementById("t").textContent = text;
  }
  function showError(msg) {
    view('<h1>Не получилось</h1><p id="m"></p><button class="p" id="ok">Закрыть</button>');
    sh.getElementById("m").textContent = msg;
    sh.getElementById("ok").onclick = close;
  }
  function showDone(info) {
    view('<h1>Готово</h1><div class="ok" id="ok"></div>' +
      '<button class="p" id="open">Открыть дашборд</button><button class="s" id="copy">Скопировать код</button>' +
      '<p>«Скопировать код» — если приложение установлено на главный экран iPhone: откройте его и нажмите «Вставить из буфера».</p>');
    sh.getElementById("ok").textContent = info.months + " мес. · обновлено " + info.label;
    sh.getElementById("open").onclick = function () { location.href = PWA + "#sync=" + info.code; };
    sh.getElementById("copy").onclick = async function () {
      try { await navigator.clipboard.writeText(info.code); this.textContent = "Скопировано"; }
      catch (e) { this.textContent = "Не удалось скопировать"; }
    };
  }

  /* ---------- сбор данных ---------- */
  async function run(pass) {
    showProgress("Проверяю вход…");
    var firstHtml = await get("index.php?module=employees&action=salary&salary=motivation");
    if (/id="input-login"|CoreLogin\.login\(/.test(firstHtml)) throw new Error("Вы не вошли на avtoprom.tech. Войдите и запустите закладку ещё раз.");
    var first = parseMonthPage(firstHtml);
    var all = first.months.slice(0, MAX_MONTHS).slice().reverse();
    if (!all.length) throw new Error("В отчёте не нашлось ни одного месяца.");
    var PAGE = "index.php?module=employees&action=salary&salary=motivation&month=";
    var months = [], i;
    for (i = 0; i < all.length; i++) {
      showProgress("Загружаю " + all[i].label + "… (" + (i + 1) + "/" + all.length + ")");
      var p = parseMonthPage(await get(PAGE + all[i].id));
      months.push({
        id: all[i].id, label: all[i].label,
        short: MONTH_SHORT[all[i].label.split(" ")[0]] || all[i].label.slice(0, 3),
        status: p.status, total: p.total, works: p.works, hours: p.hours,
        calc: p.calc, base: p.base, extra: p.extra, adj: p.adj,
        extraItems: p.extraItems, detail: null,
        _edit: p.editId, _emp: p.employeeId, _shop: p.shopId
      });
    }
    var withWorks = months.filter(function (m) { return m.works > 0 && m._edit && m._emp && m._shop; });
    var total = all.length + withWorks.length * 2, done = all.length;
    for (i = 0; i < withWorks.length; i++) {
      var m = withWorks[i];
      var fb = "index.php?module=employees&action=salary&salary=motivation&personal_motivation=1&edit_id=" + m._edit +
        "&employee_id=" + m._emp + "&shop_id=" + m._shop + "&data=extended_info&extended_tab=";
      showProgress("Заказ-наряды: " + m.label + "… (" + (++done) + "/" + total + ")");
      var ordersHtml = await get(fb + "orders");
      showProgress("Работы: " + m.label + "… (" + (++done) + "/" + total + ")");
      m.detail = buildDetail(ordersHtml, await get(fb + "jobs"));
    }
    months.forEach(function (m) { delete m._edit; delete m._emp; delete m._shop; });

    showProgress("Шифрую…");
    var bytes = enc.encode(JSON.stringify({
      employee: first.employee, role: "Сотрудник · СТО AvtoProm.tech", rate: RATE,
      updatedAtLabel: fmtNow(), months: months
    }));
    var gz = typeof CompressionStream === "function";
    if (gz) bytes = await gzip(bytes);
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(pass, salt);
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, bytes));
    var pack = new Uint8Array(30 + ct.length);
    pack[0] = 1; pack[1] = gz ? 1 : 0;
    pack.set(salt, 2); pack.set(iv, 18); pack.set(ct, 30);
    showDone({ months: months.length, label: fmtNow(), code: b64url(pack) });
  }

  showPass();
})();
