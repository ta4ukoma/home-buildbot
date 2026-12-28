/* Интерфейс артефактов: данные берутся из /artifacts/manifest.json (его строит
   master/scripts/generate_artifacts_manifest.py после каждой сборки).

   Структура манифеста: <категория>/<ОС или линейка>/<платформа>/<номер сборки>/<файлы и папки>.
   Для каждой платформы показываем последнюю сборку с файлами прошивки, а остальные - в блоке
   "Предыдущие сборки". Ничего в Buildbot для этого не требуется: шаги выгрузки идут после
   step5.py, и упавшая сборка обычно не создаёт каталог с прошивкой. Время "завершена" - mtime
   файлов прошивки (момент их выгрузки на мастер). "Время сборки" - поле duration узла сборки
   (из <buildnumber>/.buildinfo.json, который пишет master.cfg). */
(function () {
  "use strict";

  const demo = document.documentElement.hasAttribute("data-demo");
  var BASE = demo ? "./" : "/artifacts/";

  // Вкладки бокового меню в заданном порядке. cat - имя каталога категории в артефактах.
  var TABS = [
    { id: "DEVELOP",     label: "DEVELOP",     cat: "DEVELOP",
      desc: "OpenWrt 25.12.7 · виртуальный роутер и SNR AX2 (RT622-G41)" }
  ];
  var GROUP_ORDER = ["x86", "MediaTek"];
  var PLATFORM_ORDER = ["x86-64", "SNR-AX2"];
  var PUBLIC_KEY_NAME = "key-build.pub";
  var FOLDER_ORDER = ["raw", "packages"];

  var KIND_LABELS = { key: "🗝︎ key", firmware: "firmware", initramfs: "initramfs", upgrade: "upgrade", apk: "apk", sbom: "SBOM" };
  var KIND_RANK = { firmware: 0, initramfs: 1, upgrade: 2 };
  var IMAGE_KINDS = { firmware: true, initramfs: true, upgrade: true };
  var SBOM_FORMAT_LABELS = { cyclonedx: "CycloneDX", spdx: "SPDX", syft: "Syft", wrt_brt_cdx: "OpenWrt CDX" };

  var HOST_SBOM_RE = /^(host|hostpkg)__sbom\.([^.]+)\.json$/;

  var menuEl = document.getElementById("menu");
  var viewEl = document.getElementById("view");
  var statusEl = document.getElementById("status");
  var titleEl = document.getElementById("title");
  var subtitleEl = document.getElementById("subtitle");
  var sidebarEl = document.getElementById("sidebar");
  var filterEl = document.getElementById("filter");

  var manifest = null;
  var jumpEl = null;
  var colEls = [];

  /* ---------- утилиты ---------- */

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function pathUrl(pathArr) {
    return BASE + pathArr.map(encodeURIComponent).join("/");
  }

  function link(pathArr, text, cls) {
    if (demo && cls) return h("span", cls, text);
    var a = h("a", cls || "", text);
    a.href = pathUrl(pathArr);
    a.setAttribute("download", "");
    return a;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    var units = ["KB", "MB", "GB"], v = bytes, u = -1;
    do { v /= 1024; u++; } while (v >= 1024 && u < units.length - 1);
    return v.toFixed(1) + " " + units[u];
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function formatDate(unixSeconds) {
    if (!unixSeconds) return "";
    var d = new Date(unixSeconds * 1000);
    return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  // Длительность сборки: "1 ч 23 мин", короче часа - "47 мин".
  function formatDuration(seconds) {
    var min = Math.round(seconds / 60);
    var hours = Math.floor(min / 60);
    return hours ? hours + " ч " + (min % 60) + " мин" : min + " мин";
  }

  // Склонение "файл": 1 файл, 2 файла, 5 файлов.
  function pluralFiles(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return "файл";
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "файла";
    return "файлов";
  }

  // Пиксельные иконки 8x8 в стиле Flipper: строка - ряд пикселей, "#" - закрашенный пиксель.
  var ICONS = {
    chip:   ["  #  #  ", " ###### ", "##    ##", " # ## # ", " # ## # ", "##    ##", " ###### ", "  #  #  "],
    folder: ["        ", "###     ", "#  #####", "#      #", "#      #", "#      #", "########", "        "],
    down:   ["   ##   ", "   ##   ", "   ##   ", "## ## ##", " ###### ", "  ####  ", "   ##   ", "########"],
    shield: [" ###### ", "########", "##    ##", "## ## ##", "##  # ##", " ##  ## ", "  ####  ", "   ##   "],
    clock:  ["  ####  ", " #    # ", "#   #  #", "#   #  #", "#   ## #", "#      #", " #    # ", "  ####  "],
    stack:  ["########", "#      #", "########", " #    # ", " ###### ", "  #  #  ", "  ####  ", "        "],
    link:   ["    ### ", "   #   #", "   # # #", "  # # # ", " # # #  ", "# # #   ", "#   #   ", " ###    "]
  };

  function icon(name, size) {
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "pi");
    svg.setAttribute("viewBox", "0 0 8 8");
    svg.setAttribute("width", size || 14);
    svg.setAttribute("height", size || 14);
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("aria-hidden", "true");
    ICONS[name].forEach(function (row, y) {
      for (var x = 0; x < 8; x++) {
        if (row[x] !== "#") continue;
        var r = document.createElementNS(ns, "rect");
        r.setAttribute("x", x); r.setAttribute("y", y); r.setAttribute("width", 1); r.setAttribute("height", 1);
        svg.appendChild(r);
      }
    });
    return svg;
  }

  // Заголовок раскрывающегося блока: треугольник, иконка, текст.
  function summaryEl(iconName, text) {
    var s = h("summary");
    s.appendChild(h("span", "chev"));
    if (iconName) s.appendChild(icon(iconName, 14));
    s.appendChild(document.createTextNode(text));
    return s;
  }

  function child(node, name) {
    var list = (node && node.children) || [];
    for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }

  function dirs(node) {
    return ((node && node.children) || []).filter(function (n) { return n.type === "dir"; });
  }

  function files(node) {
    return ((node && node.children) || []).filter(function (n) { return n.type === "file"; });
  }

  function orderBy(list, order, getName) {
    return list.slice().sort(function (a, b) {
      var ia = order.indexOf(getName(a)), ib = order.indexOf(getName(b));
      if (ia < 0) ia = order.length;
      if (ib < 0) ib = order.length;
      return ia !== ib ? ia - ib : (getName(a) < getName(b) ? -1 : 1);
    });
  }

  // Артефакты раздаются по обычному http (nginx.conf: listen 80, без TLS) -
  // navigator.clipboard вне secure context недоступен. Выделяем текст (работает
  // всегда) и пробуем document.execCommand("copy"); если не вышло - текст уже
  // выделен, можно скопировать Ctrl+C.
  function copyChecksum(el, btn) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    btn.classList.remove("done", "fail");
    btn.classList.add(ok ? "done" : "fail");
    btn.textContent = ok ? "OK!" : "CTRL+C";
    setTimeout(function () { btn.classList.remove("done", "fail"); btn.textContent = "COPY"; }, 1200);
  }

  // Полный адрес копируем через выделенное поле: это работает и на HTTP.
  // Если браузер запретил copy, поле остаётся для ручного Ctrl+C.
  function copyCardLink(anchor, status) {
    clearTimeout(status._timer);
    var field = status.parentNode.querySelector(".copy-link-value");
    if (!field) {
      field = h("input", "copy-link-value");
      field.readOnly = true;
      field.setAttribute("aria-label", "Ссылка на плашку");
      status.parentNode.appendChild(field);
    }
    field.value = anchor.href;
    field.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    status.textContent = ok ? "Скопировано" : "Нажмите Ctrl+C, чтобы скопировать ссылку";
    if (ok) {
      field.remove();
      anchor.focus({ preventScroll: true });
      status._timer = setTimeout(function () {
        status.textContent = "";
        if (document.activeElement === anchor) anchor.blur();
      }, 1500);
    }
  }

  // <details>, содержимое которого строится при первом раскрытии (в apk тысячи файлов).
  function lazyDetails(summary, build) {
    var d = h("details");
    d.appendChild(summary);
    d.addEventListener("toggle", function () {
      if (d.open && !d._built) {
        d._built = true;
        d.appendChild(build());
      }
    });
    return d;
  }

  /* ---------- разбор сборок ---------- */

  function buildNumber(b) { return parseInt(b.name, 10); }

  function builds(platNode) {
    return dirs(platNode)
      .filter(function (b) { return /^\d+$/.test(b.name); })
      .sort(function (a, b) { return buildNumber(b) - buildNumber(a); });
  }

  function imageKind(tab, node) {
    return node.kind;
  }

  function images(tab, b) {
    return files(b).filter(function (n) { return n.kind !== "sbom" && n.name !== PUBLIC_KEY_NAME; });
  }

  function hasImages(tab, b) {
    return images(tab, b).some(function (n) { return IMAGE_KINDS[n.kind]; });
  }

  function buildTime(tab, b) {
    var t = 0;
    images(tab, b).forEach(function (n) { if (n.mtime > t) t = n.mtime; });
    return t || b.mtime || 0;
  }

  function sortImages(tab, list) {
    function base(n) { return n.name.replace(/(-upgrade\.bin|\.initramfs|\.bin|\.itb|\.img\.gz|\.vdi|\.vmdk)$/, ""); }
    return list.slice().sort(function (a, b) {
      if (base(a) !== base(b)) return base(a) < base(b) ? -1 : 1;
      var ra = KIND_RANK[imageKind(tab, a)], rb = KIND_RANK[imageKind(tab, b)];
      return (ra == null ? 9 : ra) - (rb == null ? 9 : rb);
    });
  }

  /* ---------- элементы карточки ---------- */

  function appendPublicKey(list, tab, build, buildPath) {
    var dir = build;
    var key = child(dir, PUBLIC_KEY_NAME);
    if (!key || key.type !== "file") return;

    var dirPath = buildPath;
    list.appendChild(fileRow("key", key, dirPath));
  }

  function kindTag(kind) {
    var label = KIND_LABELS[kind];
    return h("span", "tag " + (label ? kind : "plain"), label || "файл");
  }

  // Строки под именем файла: MD5 (с кнопкой копирования) и ссылки на SBOM. Возвращает массив строк.
  function checksumLines(node, dirPath) {
    var lines = [];
    ["md5", "sha256"].forEach(function (key) {
      if (!node[key]) return;
      var label = key === "md5" ? "MD5" : "SHA-256";
      var line = h("div", "checksum-row");
      line.appendChild(h("span", "checksum-label", label));
      var sum = h("span", "checksum-value", node[key]);
      var btn = h("button", "btn", "COPY");
      btn.type = "button";
      btn.title = "Скопировать " + label;
      btn.setAttribute("aria-label", btn.title);
      btn.addEventListener("click", function () { copyChecksum(sum, btn); });
      line.appendChild(sum);
      line.appendChild(btn);
      lines.push(line);
    });
    if (node.sbom) {
      var sbomLine = h("div", "sl-row");
      sbomLine.appendChild(h("span", "tag sbom", "SBOM"));
      sbomLinks(node.sbom, dirPath).forEach(function (el, i) {
        if (i) sbomLine.appendChild(document.createTextNode("·"));
        sbomLine.appendChild(el);
      });
      lines.push(sbomLine);
    }
    return lines;
  }

  // То же одним блоком (под строкой файла в старых сборках и папках).
  function checksumLine(node, dirPath) {
    var lines = checksumLines(node, dirPath);
    if (!lines.length) return null;
    var box = h("div", "sub-line");
    lines.forEach(function (l) { box.appendChild(l); });
    return box;
  }

  function sbomLinks(map, dirPath) {
    return Object.keys(map).map(function (fmt) {
      return link(dirPath.concat([map[fmt]]), SBOM_FORMAT_LABELS[fmt] || fmt);
    });
  }

  function fileRow(kind, node, dirPath) {
    var li = h("li");
    var tag = kindTag(kind);
    if (kind === "key") tag.title = "Открытый ключ проверки подписи";
    li.appendChild(tag);
    li.appendChild(link(dirPath.concat([node.name]), node.name, "fname"));
    li.appendChild(h("span", "size", formatSize(node.size)));
    if (demo) return li;
    var dl = link(dirPath.concat([node.name]), "", "btn");
    dl.title = "Скачать";
    dl.appendChild(icon("down", 12));
    li.appendChild(dl);
    return li;
  }

  // Содержимое папки: подпапки (лениво) и файлы.
  function folderBody(dir, dirPath) {
    var body = h("div", "fbody");
    dirs(dir).forEach(function (sub) { body.appendChild(folderDetails(sub, dirPath.concat([sub.name]))); });
    var list = files(dir);
    if (list.length) {
      var ul = h("ul");
      list.forEach(function (n) {
        var li = h("li");
        var a = link(dirPath.concat([n.name]), n.name, "fn");
        li.appendChild(a);
        li.appendChild(h("span", "size", formatSize(n.size)));
        var sub = checksumLine(n, dirPath);
        if (sub) li.appendChild(sub);
        ul.appendChild(li);
      });
      body.appendChild(ul);
    } else if (!dirs(dir).length) {
      body.appendChild(h("div", "more", "пусто"));
    }
    return body;
  }

  function folderDetails(dir, dirPath) {
    var s = summaryEl("folder", dir.name + "/");
    var n = (dir.children || []).length;
    s.appendChild(h("span", "cnt", n + " " + pluralFiles(n)));
    return lazyDetails(s, function () { return folderBody(dir, dirPath); });
  }

  function foldersBlock(b, buildPath) {
    var list = orderBy(dirs(b), FOLDER_ORDER, function (n) { return n.name; });
    if (!list.length) return null;
    var box = h("div", "folders");
    list.forEach(function (d) { box.appendChild(folderDetails(d, buildPath.concat([d.name]))); });
    return box;
  }

  // Блок MD5 и SBOM для DEVELOP.
  function integrityBlock(tab, latest, buildPath, imgs) {
    var rows = imgs.filter(function (n) { return n.md5 || n.sha256 || n.sbom; });
    var hostSbom = {};
    files(child(latest, "raw")).forEach(function (n) {
      var m = HOST_SBOM_RE.exec(n.name);
      if (m) (hostSbom[m[1]] = hostSbom[m[1]] || {})[m[2]] = n.name;
    });
    var hostKeys = Object.keys(hostSbom).sort();
    if (!rows.length && !hostKeys.length) return null;

    var box = h("div", "integrity");
    var title = h("h4");
    title.appendChild(icon("shield", 14));
    title.appendChild(document.createTextNode("Контрольные суммы и SBOM"));
    box.appendChild(title);
    rows.forEach(function (n) {
      var row = h("div", "int-row");
      row.appendChild(h("div", "int-name", n.name));
      checksumLines(n, buildPath).forEach(function (l) { l.classList.replace("sl-row", "int-line"); row.appendChild(l); });
      box.appendChild(row);
    });
    if (hostKeys.length) {
      var line = h("div", "int-line inline");
      line.appendChild(h("span", "tag sbom", "SBOM"));
      line.appendChild(document.createTextNode(" инструменты сборки: "));
      hostKeys.forEach(function (key, i) {
        if (i) line.appendChild(document.createTextNode("; "));
        line.appendChild(h("b", "", key));
        line.appendChild(document.createTextNode(" ("));
        sbomLinks(hostSbom[key], buildPath.concat(["raw"])).forEach(function (el, j) {
          if (j) line.appendChild(document.createTextNode(" · "));
          line.appendChild(el);
        });
        line.appendChild(document.createTextNode(")"));
      });
      box.appendChild(line);
    }
    return box;
  }

  function buildNumberLink(build, cls) {
    var linked = /^https?:\/\//.test(build.build_url || "");
    var el = h(linked ? "a" : "span", cls || "", "#" + build.name);
    if (linked) {
      el.href = build.build_url;
      el.title = demo ? "Открыть проверку в GitHub Actions" : "Открыть сборку в BuildBot";
    }
    return el;
  }

  // Одна из предыдущих сборок: заголовок "#N дата", внутри файлы и папки.
  function oldBuild(tab, b, buildPath) {
    var summary = h("summary");
    summary.appendChild(buildNumberLink(b, "bno"));
    summary.appendChild(h("span", "when", formatDate(buildTime(tab, b))));
    summary.appendChild(h("span", "dur", b.duration ? formatDuration(b.duration) : ""));
    var d = lazyDetails(summary, function () {
      var body = h("div", "fbody");
      var imgs = sortImages(tab, images(tab, b));
      var ul = h("ul");
      imgs.forEach(function (n) {
        var li = h("li");
        li.appendChild(kindTag(imageKind(tab, n)));
        li.appendChild(link(buildPath.concat([n.name]), n.name, "fn"));
        li.appendChild(h("span", "size", formatSize(n.size)));
        var sub = checksumLine(n, buildPath);
        if (sub) li.appendChild(sub);
        ul.appendChild(li);
      });
      appendPublicKey(ul, tab, b, buildPath);
      if (ul.children.length) body.appendChild(ul);
      orderBy(dirs(b), FOLDER_ORDER, function (n) { return n.name; }).forEach(function (sub) {
        body.appendChild(folderDetails(sub, buildPath.concat([sub.name])));
      });
      if (!ul.children.length && !dirs(b).length) body.appendChild(h("div", "more", "пусто"));
      return body;
    });
    d.dataset.build = b.name;
    return d;
  }

  const apiRoot = new URL("/api/v2/", location.origin);
  const builders = new Map(), pendingActions = new Set(), snapshots = new Map();
  let dialog = null, polling = false;
  const tracked = new Map();
  try {
    for (const [id, request] of JSON.parse(sessionStorage.getItem("artifactBuildRequests") || "[]"))
      tracked.set(id, request);
  } catch (_) {}
  function track(id, request) {
    tracked.set(id, request);
    try { sessionStorage.setItem("artifactBuildRequests", JSON.stringify([...tracked])); } catch (_) {}
  }
  async function api(path, method, params) {
    const options = {cache: "no-store", signal: AbortSignal.timeout(12000)};
    if (method) Object.assign(options, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params})
    });
    const response = await fetch(new URL(path, apiRoot), options);
    if (!response.ok) throw Error("Buildbot HTTP " + response.status);
    const data = await response.json();
    if (data.error) throw Error([data.error.message, JSON.stringify(data.error.data || "")].join(" "));
    return data;
  }
  function button(label, action) {
    const b = h("button", "bb-button", label);
    b.type = "button";
    b.onclick = action;
    return b;
  }
  function controls(name) {
    const box = h("div", "bb-controls"), actions = h("div", "bb-actions");
    box.dataset.builder = name;
    const build = button("Build", () => openForm(box));
    const rebuild = button("ReBuild", () => act(box, () => launch(box, box._source)));
    const cancel = button("Отменить", () => {
      const current = box._current;
      if (current)
        act(box, () => stopCurrent(box, current));
    });
    const row = h("a", "bb-state"), msg = h("div", "bb-message");
    row.target = "_blank";
    row.rel = "noopener";
    msg.setAttribute("role","status");
    const reload = button("Обновить артефакты", () => location.reload());
    reload.hidden = true;
    actions.append(build,rebuild,cancel,reload);
    row.append(h("span","bb-circle","–"), h("span","bb-step","Загрузка…"), h("time"), h("span","bb-result"));
    box.append(actions,row,msg);
    box._ui = {build,rebuild,cancel,reload,row,msg};
    build.disabled = !builders.has(name);
    rebuild.disabled = true;
    cancel.hidden = true;
    return box;
  }
  async function act(box, fn) {
    const key = box.dataset.builder;
    if (pendingActions.has(key)) return;
    pendingActions.add(key);
    box._ui.msg.textContent = "";
    box._ui.build.disabled = box._ui.rebuild.disabled = box._ui.cancel.disabled = true;
    try { await fn(); }
    catch (err) { box._ui.msg.textContent = err.message; }
    finally { pendingActions.delete(key); await refresh(); }
  }
  async function openForm(box) {
    if (dialog && dialog.open) return;
    const b = builders.get(box.dataset.builder);
    if (!b) return;
    if (!dialog) { dialog = h("dialog","bb-dialog"); document.body.append(dialog); }
    dialog.replaceChildren(h("h2","",b.name),h("p","","Загрузка параметров…"));
    dialog.showModal();
    const ticket = Symbol();
    dialog._ticket = ticket;
    try {
      const sched = (await api("builders/" + b.builderid + "/forceschedulers")).forceschedulers.find(s => s.enabled);
      if (!dialog.open || dialog._ticket !== ticket) return;
      if (!sched) throw Error("Ручной запуск недоступен");
      const form = h("form");
      const platform = box.closest(".card").dataset.platform;
      form.append(h("p", "", "Собрать OpenWrt с LuCI для " + platform + "?"));
      const error = h("p","bb-message"), bar = h("div","bb-actions");
      const close = button("Закрыть", () => dialog.close());
      const submit = button("Запустить"); submit.type = "submit";
      bar.append(close,submit); form.append(error,bar);
      dialog.replaceChildren(h("h2","", "DEVELOP · " + platform),form);
      form.onsubmit = async e => {
        e.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        const params = {builderid:b.builderid, reason:"DEVELOP", username:"home"};
        try {
          await launch(box,null,sched.name,params);
          if (dialog._ticket === ticket) dialog.close();
          await refresh();
        } catch (err) { error.textContent = err.message; }
        finally { submit.disabled = false; }
      };
    } catch (err) {
      if (dialog._ticket === ticket) dialog.replaceChildren(h("p","",err.message),button("Закрыть",() => dialog.close()));
    }
  }
  async function launch(box, source, scheduler, params) {
    const id = builders.get(box.dataset.builder).builderid;
    const data = source ? await api("builds/"+source.buildid,"rebuild",{}) :
      await api("forceschedulers/"+encodeURIComponent(scheduler),"force",params);
    const request = data.result?.[1]?.[id];
    if (!request) throw Error("Проверьте очередь: мастер не вернул номер заявки");
    track(id,request);
    box._ui.msg.textContent = "Принята заявка №" + request;
  }
  async function stopRequest(id) {
    const reason = {reason:"Отмена со страницы артефактов"};
    const inspect = async () => (await api("buildrequests/"+id+"/builds")).builds.find(b => !b.complete);
    let b = await inspect();
    if (b) return api("builds/"+b.buildid,"stop",reason);
    try { return await api("buildrequests/"+id,"cancel",reason); }
    catch (err) {
      b = await inspect();
      if (b) return api("builds/"+b.buildid,"stop",reason);
      if (!(await api("buildrequests/"+id)).buildrequests[0].complete) throw err;
    }
  }
  async function stopCurrent(box,current) {
    await stopRequest(current.request);
    box._ui.msg.textContent = "Отмена запрошена";
  }
  function clock(row) {
    const t = row.children[2];
    const start = Number(t.dataset.start);
    const elapsed = Math.max(0, Math.floor((Number(t.dataset.end) || Date.now()/1000)-start));
    t.textContent = start ? [Math.floor(elapsed/3600), Math.floor(elapsed/60)%60, elapsed%60].map(pad).join(":") : "";
  }
  async function linkStatus(row, run, step, request) {
    const buildPath = run && "#/builders/" + run.builderid + "/builds/" + run.number;
    const fallback = buildPath || (request && "#/buildrequests/" + request);
    const key = step?.stepid ?? fallback;
    if (row._linkKey !== key) {
      row._linkKey = key;
      row._logResolved = false;
      if (fallback) row.href = new URL("/" + fallback, "http://localhost:8010/");
      else row.removeAttribute("href");
      row.title = buildPath ? "Открыть сборку в Buildbot" : request ? "Открыть заявку в Buildbot" : "";
    }
    if (!step || row._logResolved) return;
    try {
      const {logs} = await api("steps/" + step.stepid + "/logs");
      if (row._linkKey !== key) return;
      const log = logs.find(item => item.slug === "stdio") || logs[0];
      if (log) {
        row.href = new URL("/" + buildPath + "/steps/" + step.number + "/logs/" + encodeURIComponent(log.slug), "http://localhost:8010/");
        row.title = "Открыть лог " + step.name + " · " + log.name;
      }
      row._logResolved = Boolean(log) || run.complete;
    } catch (_) {
      // Keep the build link and retry the log lookup on the next poll.
    }
  }
  async function updateBox(box, active) {
    const b = builders.get(box.dataset.builder), ui = box._ui;
    if (!b) { ui.row.children[1].textContent = "Билдер недоступен"; return; }
    const id = b.builderid, path = "builders/"+id+"/builds?", wanted = tracked.get(id);
    const waiting = active.filter(r => r.builderid === id).sort((a,b) => b.buildrequestid-a.buildrequestid);
    const recent = (await api(path+"order=-number&limit=1")).builds[0];
    const req = waiting.some(r => r.buildrequestid === wanted) ? wanted :
      Math.max(wanted || 0, waiting[0]?.buildrequestid || 0, recent?.buildrequestid || 0);
    let run = recent?.buildrequestid === req ? recent : null;
    let r = waiting.find(r => r.buildrequestid === req);
    if (req && !run && !r) r = (await api("buildrequests/"+req)).buildrequests[0];
    if (req && !run && (r?.claimed || r?.complete)) run = (await api("buildrequests/"+req+"/builds")).builds.at(-1);
    const done = run ? run.complete : r?.complete;
    const result = run ? run.results : r?.results;
    const signature = recent?.number + ":" + recent?.results;
    let data = snapshots.get(id);
    if (!data || data.signature !== signature) {
      const source = recent && !recent.complete
        ? (await api(path+"complete=true&order=-number&limit=1")).builds[0]
        : recent;
      data = {signature,source}; snapshots.set(id,data);
    }
    let step;
    if (run) {
      if (done && data.finishedId === run.buildid) step = data.step;
      else {
        const steps = (await api("builds/"+run.buildid+"/steps")).steps.filter(s => !s.hidden && s.started_at);
        step = done && [2,4].includes(result) && steps.find(s => [2,4].includes(s.results)) ||
          steps.filter(s => !s.complete).at(-1) || steps.at(-1);
        if (done) { data.finishedId = run.buildid; data.step = step; }
      }
    }
    const row = ui.row, labels = ["Успешно","С предупреждениями","Ошибка","Пропущена","Ошибка","Повтор","Отменена"];
    void linkStatus(row, run, step, req);
    row.dataset.state = done ? (["ok","warn","fail","idle","fail","idle","idle"][result] || "idle") : run ? "running" : "idle";
    row.children[0].textContent = step ? step.number+1 : "–";
    row.children[1].textContent = step?.name || (run ? "Подготовка" : req && !done ? "Ожидание воркера" : req ? "Заявка №"+req : "Нет запусков");
    row.children[2].dataset.start = step?.started_at || run?.started_at || r?.submitted_at || "";
    row.children[2].dataset.end = step?.complete_at || run?.complete_at || r?.complete_at || "";
    clock(row);
    row.children[3].textContent = [run && "№"+run.number, done ? labels[result] : run ? "В работе" : ""].filter(Boolean).join(" · ");
    ui.reload.hidden = !run || !done || result !== 0 || run.number <= Number(box.dataset.published || 0);
    box._source = data.source;
    box._current = req && !done ? {request:req,build:run} : null;
    const busy = pendingActions.has(b.name);
    ui.build.disabled = busy; ui.rebuild.disabled = busy || !data.source;
    ui.rebuild.title = data.source ? "Повторить сборку №"+data.source.number : "Ещё нет завершённых сборок";
    ui.cancel.hidden = !box._current; ui.cancel.disabled = busy;
  }
  async function refresh() {
    if (polling || document.hidden) return;
    polling = true;
    try {
      if (!builders.size) {
        for (const b of (await api("builders?limit=1000")).builders) { if (b.masterids?.length) builders.set(b.name,b); }
        if (manifest && builders.size) renderTab();
      }
      const active = (await api("buildrequests?complete=false&limit=1000")).buildrequests;
      await Promise.all([...viewEl.querySelectorAll(".bb-controls")].map(async box => {
        try { await updateBox(box,active); }
        catch (err) { box._ui.row.children[3].textContent = "Статус недоступен"; box._ui.row.title = err.message; }
      }));
    } catch (_) {
      for (const box of viewEl.querySelectorAll(".bb-controls")) box._ui.row.children[3].textContent = "API недоступен";
    } finally { polling = false; }
  }
  if (!demo) {
    setInterval(refresh,15000);
    document.addEventListener("visibilitychange",refresh);
    setInterval(() => { if (!document.hidden) viewEl.querySelectorAll(".bb-state").forEach(clock); },1000);
  }
  function withBuilders(nodes, names) {
    const present = new Set(nodes.map(n => n.name));
    return nodes.concat([...new Set(names)].filter(n => !present.has(n)).map(name => ({type:"dir",name,children:[]})));
  }

  function platformCard(tab, groupName, platNode) {
    var path = [tab.cat, groupName, platNode.name];
    var all = builds(platNode);
    var latest = null, rest = all;
    for (var i = 0; i < all.length; i++) {
      if (hasImages(tab, all[i])) { latest = all[i]; rest = all.slice(0, i).concat(all.slice(i + 1)); break; }
    }
    if (!latest && all.length) { latest = all[0]; rest = all.slice(1); }
    // Пустые каталоги (сборка упала до выгрузки) в списке предыдущих сборок не нужны.
    rest = rest.filter(function (b) { return (b.children || []).length > 0; });

    var card = h("section", "card px");
    card.dataset.path = path.join("/");
    card.dataset.platform = platNode.display_name || platNode.name;
    // Шапка - "экран": платформа и номер сборки, ниже время сборки и время завершения.
    var head = h("div", "lcd");
    var top = h("div", "top");
    var left = h("div");
    var plat = h("a", "plat");
    plat.href = "#/" + path.map(encodeURIComponent).join("/");
    plat.title = "Скопировать ссылку на плашку " + path.join(" / ");
    plat.appendChild(icon("chip", 20));
    plat.appendChild(document.createTextNode(card.dataset.platform));
    plat.appendChild(icon("link", 16));
    left.appendChild(plat);
    var copyStatus = h("span", "copy-status");
    copyStatus.setAttribute("role", "status");
    left.appendChild(copyStatus);
    plat.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      copyCardLink(plat, copyStatus);
    });
    left.appendChild(h("div", "os", tab.label + " · " + groupName));
    top.appendChild(left);
    var time = 0;
    if (latest) {
      var bno = h("div", "bno");
      bno.appendChild(h("small", "", "СБОРКА"));
      bno.appendChild(buildNumberLink(latest));
      top.appendChild(bno);
    }
    head.appendChild(top);
    var stats = h("div", "stats");
    if (latest) {
      // duration - из <buildnumber>/.buildinfo.json (см. generate_artifacts_manifest.py)
      if (latest.duration) {
        var dur = h("span");
        dur.title = "Время сборки";
        dur.appendChild(icon("clock", 13));
        dur.appendChild(document.createTextNode(formatDuration(latest.duration)));
        stats.appendChild(dur);
      }
      if (hasImages(tab, latest)) {
        time = buildTime(tab, latest);
        stats.appendChild(h("span", "ok", "завершена " + formatDate(time)));
      }
    }
    if (stats.children.length) head.appendChild(stats);
    if (!demo) {
      const launcher = controls(path.join("-"));
      launcher.dataset.published = latest?.name || "0";
      head.appendChild(launcher);
    }
    card.appendChild(head);
    card._time = time;

    if (!latest) {
      card.appendChild(h("div", "no-files", "Сборок пока нет"));
      return card;
    }

    var buildPath = path.concat([latest.name]);
    var imgs = sortImages(tab, images(tab, latest));
    var ul = h("ul", "files");
    var dirPath = buildPath;
    imgs.forEach(function (n) { ul.appendChild(fileRow(imageKind(tab, n), n, dirPath)); });
    appendPublicKey(ul, tab, latest, buildPath);
    if (!imgs.length) {
      card.appendChild(h("div", "no-files", "Файлы прошивки не найдены"));
    }

    if (ul.children.length) card.appendChild(ul);
    var folders = foldersBlock(latest, buildPath);
    if (folders) card.appendChild(folders);

    {
      var integrity = integrityBlock(tab, latest, buildPath, imgs);
      if (integrity) card.appendChild(integrity);
    }

    if (rest.length) {
      var old = h("details", "old");
      old.appendChild(summaryEl("stack", "Предыдущие сборки [" + rest.length + "]"));
      old.addEventListener("toggle", function () {
        if (old.open && !old._built) {
          old._built = true;
          var tree = h("div", "tree");
          rest.forEach(function (b) { tree.appendChild(oldBuild(tab, b, path.concat([b.name]))); });
          old.appendChild(tree);
        }
      });
      card.appendChild(old);
      // Глубокая ссылка на старую сборку: открыть список и нужную сборку.
      card._openBuild = function (name) {
        old.open = true;
        old.dispatchEvent(new Event("toggle"));
        var target = old.querySelector('details[data-build="' + name + '"]');
        if (target) { target.open = true; target.scrollIntoView({ block: "center" }); }
      };
    }
    return card;
  }

  /* ---------- вкладки ---------- */

  function categoryNode(tab) { return child(manifest, tab.cat); }

  function tabFromHash() {
    var seg = (location.hash.replace(/^#\/?/, "").split("/")[0] || "");
    seg = decodeURIComponent(seg);
    for (var i = 0; i < TABS.length; i++) if (TABS[i].cat === seg || TABS[i].id === seg) return TABS[i];
    return TABS[0];
  }

  function renderMenu(active) {
    menuEl.innerHTML = "";
    TABS.forEach(function (t, i) {
      var li = h("li");
      var a = h("a", t.id === active.id ? "active" : "");
      a.href = "#/" + encodeURIComponent(t.cat);
      a.appendChild(h("span", "kbd", String(i + 1)));
      a.appendChild(h("span", "", t.label));
      li.appendChild(a);
      menuEl.appendChild(li);
    });
  }

  // Фильтруем уже построенные плашки, сохраняя раскрытые папки и сборки.
  function filterCards() {
    var terms = filterEl.value.trim().toLowerCase().split(/\s+/);
    var exactPath = filterEl.value === filterEl.dataset.path ? filterEl.dataset.path : "";
    var total = 0, shown = 0;
    colEls.forEach(function (col, i) {
      var cards = col.querySelectorAll(".card"), count = 0;
      Array.prototype.forEach.call(cards, function (card) {
        var matches = exactPath ? card.dataset.path === exactPath : terms.every(function (term) {
          return (card.dataset.path + " " + card.dataset.platform).toLowerCase().indexOf(term) !== -1;
        });
        card.classList.toggle("hidden", !matches);
        if (matches) count++;
      });
      col.classList.toggle("hidden", count === 0);
      jumpEl.children[i].classList.toggle("hidden", count === 0);
      jumpEl.children[i].classList.toggle("on", count > 0 && shown === 0);
      col.querySelector(".col-head .n").textContent = count + " " + pluralPlatforms(count);
      total += cards.length;
      shown += count;
    });
    document.getElementById("filter-count").textContent = "Показано: " + shown + " из " + total;
    document.getElementById("filter-empty").classList.toggle("hidden", shown !== 0);
  }

  filterEl.addEventListener("input", filterCards);

  function renderTab() {
    if (!demo) setTimeout(refresh,0);
    var tab = tabFromHash();
    renderMenu(tab);
    titleEl.textContent = tab.label;
    document.title = tab.label + " — Home Buildbot";
    viewEl.innerHTML = "";
    colEls = [];
    jumpEl = null;
    filterEl.value = "";
    delete filterEl.dataset.path;
    document.getElementById("card-filter").classList.add("hidden");
    document.getElementById("filter-empty").classList.add("hidden");
    sidebarEl.classList.remove("open");

    var cat = categoryNode(tab);
    var catalog = [...builders.values()].filter(b => b.tags.includes(tab.cat) && !b.tags.includes("meta"));
    var groups = orderBy(withBuilders(dirs(cat),catalog.map(b => b.tags.find(t => t !== tab.cat)).filter(Boolean)), GROUP_ORDER, function (n) { return n.name; });
    if (!groups.length) {
      subtitleEl.textContent = tab.desc;
      viewEl.appendChild(h("div", "empty px", "В этой категории пока нет артефактов."));
      return;
    }

    var latestTime = 0;
    jumpEl = h("nav", "jump");
    var cols = h("div", "columns");
    groups.forEach(function (g, gi) {
      var col = h("div", "col");
      colEls.push(col);
      var prefix = tab.cat + "-" + g.name + "-";
      var plats = orderBy(withBuilders(dirs(g),catalog.filter(b => b.name.startsWith(prefix)).map(b => b.name.slice(prefix.length))), PLATFORM_ORDER, function (n) { return n.name; });
      var headEl = h("div", "col-head");
      var h2 = h("h2", "px");
      h2.appendChild(icon("chip", 14));
      h2.appendChild(document.createTextNode(g.name));
      headEl.appendChild(h2);
      headEl.appendChild(h("span", "n", plats.length + " " + pluralPlatforms(plats.length)));
      headEl.appendChild(h("span", "line"));
      col.appendChild(headEl);
      var list = h("div", "col-list");
      plats.forEach(function (p) {
        var card = platformCard(tab, g.name, p);
        if (card._time > latestTime) latestTime = card._time;
        list.appendChild(card);
      });
      col.appendChild(list);
      cols.appendChild(col);

      var btn = h("button", "px" + (gi === 0 ? " on" : ""), g.name);
      btn.type = "button";
      btn.addEventListener("click", function () { col.scrollIntoView({ behavior: "smooth", block: "start" }); });
      jumpEl.appendChild(btn);
    });
    viewEl.appendChild(jumpEl);
    viewEl.appendChild(cols);
    subtitleEl.textContent = tab.desc + (latestTime ? " · последняя сборка " + formatDate(latestTime) : "");
    document.getElementById("card-filter").classList.remove("hidden");
    filterCards();
    applyDeepLink();
  }

  function pluralPlatforms(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return "платформа";
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "платформы";
    return "платформ";
  }

  // #/<категория>/<ОС>/<платформа>[/<сборка>] — показать только эту плашку.
  function applyDeepLink() {
    var parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length < 3) return;
    var path = [tabFromHash().cat, parts[1], parts[2]].join("/");
    filterEl.value = path;
    filterEl.dataset.path = path;
    filterCards();
    var cards = viewEl.querySelectorAll(".card");
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].dataset.path === path) {
        cards[i].classList.add("hl");
        cards[i].scrollIntoView({ block: "start" });
        if (parts[3] && cards[i]._openBuild) cards[i]._openBuild(parts[3]);
        return;
      }
    }
  }

  /* ---------- запуск ---------- */

  document.getElementById("burger").addEventListener("click", function (e) {
    e.stopPropagation();
    sidebarEl.classList.toggle("open");
  });
  document.addEventListener("click", function (e) {
    if (sidebarEl.classList.contains("open") && !sidebarEl.contains(e.target)) sidebarEl.classList.remove("open");
  });
  window.addEventListener("scroll", function () {            // подсвечиваем кнопку колонки, которая сейчас на экране
    if (!jumpEl) return;
    var cur = colEls.findIndex(function (c) { return !c.classList.contains("hidden"); });
    colEls.forEach(function (c, i) { if (!c.classList.contains("hidden") && c.getBoundingClientRect().top < 200) cur = i; });
    Array.prototype.forEach.call(jumpEl.children, function (b, i) { b.classList.toggle("on", i === cur); });
  });
  document.addEventListener("keydown", function (e) {
    if (dialog?.open || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.key === "Escape" && e.target === filterEl) {
      e.preventDefault();
      filterEl.value = "";
      filterCards();
      filterEl.blur();
      return;
    }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (e.key === "/" && !document.getElementById("card-filter").classList.contains("hidden")) {
      e.preventDefault();
      filterEl.focus();
      return;
    }
    var i = TABS.indexOf(tabFromHash());
    if (e.key === "ArrowRight") i = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") i = (i + TABS.length - 1) % TABS.length;
    else if (/^[1-9]$/.test(e.key) && +e.key <= TABS.length) i = +e.key - 1;
    else return;
    location.hash = "#/" + encodeURIComponent(TABS[i].cat);
  });
  window.addEventListener("hashchange", function () { if (manifest) renderTab(); });

  fetch(BASE + "manifest.json", { cache: "no-store" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (data) {
      manifest = data;
      statusEl.classList.add("hidden");
      renderTab();
    })
    .catch(function (err) {
      statusEl.className = "error";
      statusEl.textContent = "Не удалось загрузить manifest.json: " + err.message;
    });
})();
