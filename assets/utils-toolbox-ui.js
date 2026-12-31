/* Комбайн утилит — интерфейс (без внешних библиотек). Использует window.UtilsToolboxCore. */
(function () {
  "use strict";

  var U = window.UtilsToolboxCore;
  if (!U) return;

  function $(id) { return document.getElementById(id); }
  function on(el, ev, fn) { if (el) el.addEventListener(ev, fn); }
  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }
  function bytesLen(s) { return new TextEncoder().encode(String(s == null ? "" : s)).length; }
  function fmt1(x) { return String(Math.round(Number(x) * 10) / 10).replace(".", ","); }

  function setStatus(name, text, cls) {
    var el = $("status-" + name);
    if (!el) return;
    el.textContent = text || "";
    el.className = "status" + (cls ? " " + cls : "");
  }

  function previewText(s) {
    s = String(s == null ? "" : s).replace(/\s+/g, " ");
    return s.length > 48 ? s.slice(0, 45) + "…" : s;
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    text = String(text == null ? "" : text);
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return fallbackCopy(text); }
      );
    }
    return Promise.resolve(fallbackCopy(text));
  }

  /* Копирование по data-copy (литеральное значение) и data-copy-target (значение поля или текст элемента) */
  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest("[data-copy], [data-copy-target]") : null;
    if (!btn) return;
    var panelEl = btn.closest(".panel");
    var panel = panelEl ? panelEl.id.replace(/^panel-/, "") : "";
    var val;
    var targetSel = btn.getAttribute("data-copy-target");
    if (targetSel) {
      var tel = document.querySelector(targetSel);
      if (!tel || tel.hidden) val = "";
      else if (/^(INPUT|TEXTAREA|SELECT)$/.test(tel.tagName)) val = tel.value;
      else val = tel.textContent;
    } else {
      val = btn.getAttribute("data-copy");
    }
    val = String(val == null ? "" : val);
    if (!val || val === "—") {
      setStatus(panel, "Копировать нечего: сначала выполните действие", "warn");
      return;
    }
    copyText(val).then(function (ok) {
      if (ok) setStatus(panel, "Скопировано: " + previewText(val), "ok");
      else setStatus(panel, "Не удалось скопировать — выделите текст вручную", "warn");
    });
  });

  function kvRow(id, label, value) {
    var row = document.createElement("div");
    row.className = "kv-row";
    var l = document.createElement("span");
    l.className = "kv-label";
    l.textContent = label;
    var c = document.createElement("code");
    c.className = "kv-value";
    if (id) c.id = id;
    c.textContent = value;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn tiny";
    b.setAttribute("data-copy", value);
    b.textContent = "Копировать";
    row.appendChild(l);
    row.appendChild(c);
    row.appendChild(b);
    return row;
  }

  /* ==================== Вкладки ==================== */
  var TABS = ["json", "regex", "base64", "hash", "password", "qr", "color", "unix", "cidr"];
  var currentTab = "json";

  function activateTab(name, focus) {
    if (TABS.indexOf(name) < 0) name = "json";
    var changed = currentTab !== name;
    currentTab = name;
    TABS.forEach(function (t) {
      var btn = $("tab-" + t), panel = $("panel-" + t);
      var active = t === name;
      if (btn) {
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.tabIndex = active ? 0 : -1;
      }
      if (panel) panel.hidden = !active;
    });
    if (focus) {
      var b = $("tab-" + name);
      if (b) b.focus();
    }
    try {
      if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
    } catch (e) { /* file:// в некоторых браузерах запрещает replaceState */ }
  }

  function initTabs() {
    var tabsEl = $("tabs");
    if (!tabsEl) return;
    tabsEl.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest(".tab") : null;
      if (!btn) return;
      var name = btn.getAttribute("data-tab");
      if (name) activateTab(name, false);
    });
    tabsEl.addEventListener("keydown", function (e) {
      var idx = TABS.indexOf(currentTab);
      var next = -1;
      if (e.key === "ArrowRight" || e.key === "Right") next = (idx + 1) % TABS.length;
      else if (e.key === "ArrowLeft" || e.key === "Left") next = (idx - 1 + TABS.length) % TABS.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = TABS.length - 1;
      if (next >= 0) {
        e.preventDefault();
        activateTab(TABS[next], true);
      }
    });
    window.addEventListener("hashchange", function () {
      var name = String(location.hash || "").replace(/^#/, "");
      if (TABS.indexOf(name) >= 0) activateTab(name, false);
    });
    var initial = String(location.hash || "").replace(/^#/, "");
    activateTab(TABS.indexOf(initial) >= 0 ? initial : "json", false);
  }

  /* ==================== JSON ==================== */
  (function initJson() {
    var input = $("json-input"), output = $("json-output"), indentSel = $("json-indent"), sortChk = $("json-sort");
    var statsEl = $("json-stats");
    if (!input || !output) return;
    var SAMPLE = '{"name":"andrewrush","version":1,"tools":["json","regex","qr"],"settings":{"theme":"auto","limit":10},"active":true}';

    function indentValue() {
      var v = indentSel ? indentSel.value : "2";
      return v === "tab" ? "\t" : v === "4" ? 4 : v === "0" ? 0 : 2;
    }
    function statsText(st, inText, outText) {
      return "Узлов: " + st.nodes + " · Ключей: " + st.keys + " · Объектов: " + st.objects + " · Массивов: " + st.arrays +
        " · Строк: " + st.strings + " · Чисел: " + st.numbers + " · Логических: " + st.booleans + " · null: " + st.nulls +
        " · Глубина: " + st.depth + " · " + U.formatBytes(bytesLen(inText)) + " → " + U.formatBytes(bytesLen(outText));
    }
    function showError(r) {
      var where = r.line != null ? " (строка " + r.line + ", столбец " + r.col + ")" : "";
      setStatus("json", "Ошибка" + where + ": " + r.error, "error");
    }
    function run(kind) {
      var text = input.value;
      if (!text.trim()) {
        setStatus("json", "Введите JSON в поле слева", "warn");
        output.value = "";
        statsEl.textContent = "";
        return;
      }
      if (kind === "validate") {
        var p = U.jsonParse(text);
        if (!p.ok) { showError(p); return; }
        var st = U.jsonStats(p.value);
        setStatus("json", "JSON корректен", "ok");
        statsEl.textContent = statsText(st, text, text);
        return;
      }
      var opts;
      if (kind === "minify") opts = { indent: 0, sortKeys: sortChk && sortChk.checked };
      else if (kind === "sort") opts = { indent: indentValue(), sortKeys: true };
      else opts = { indent: indentValue(), sortKeys: sortChk && sortChk.checked };
      var r = U.formatJson(text, opts);
      if (!r.ok) { showError(r); return; }
      output.value = r.output;
      setStatus("json", "");
      statsEl.textContent = statsText(r.stats, text, r.output);
    }

    on($("json-format"), "click", function () { run("format"); });
    on($("json-minify"), "click", function () { run("minify"); });
    on($("json-validate"), "click", function () { run("validate"); });
    on($("json-sample"), "click", function () { input.value = SAMPLE; run("format"); });
    on($("json-clear"), "click", function () {
      input.value = ""; output.value = ""; statsEl.textContent = ""; setStatus("json", ""); input.focus();
    });
    on(input, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); run("format"); }
    });

    input.value = SAMPLE;
    run("format");
  })();

  /* ==================== Регулярные выражения ==================== */
  (function initRegex() {
    var pat = $("regex-pattern"), text = $("regex-text"), repl = $("regex-repl"), out = $("regex-repl-out");
    var hl = $("regex-highlight"), list = $("regex-matches"), countEl = $("regex-match-count");
    if (!pat || !text) return;
    var FLAGS = ["g", "i", "m", "s", "u", "y"];
    var MAX_MARKS = 1000, MAX_ROWS = 300, MAX_FIND = 5000;
    var SAMPLE_PATTERN = "[\\w.+-]+@[\\w.-]+\\.\\w+";
    var SAMPLE_TEXT = "Контакты: user@example.com, name@example.org, test@test.com\nСайт: https://example.com/docs?page=2\nДата: 31.12.2026, время 23:59";

    function flags() {
      return FLAGS.filter(function (f) {
        var c = $("regex-flag-" + f);
        return c && c.checked;
      }).join("");
    }
    function renderPlain(t) {
      hl.textContent = "";
      if (!t) {
        var ph = document.createElement("span");
        ph.className = "ph";
        ph.textContent = "Введите текст для поиска";
        hl.appendChild(ph);
      } else {
        hl.textContent = t;
      }
    }
    function refresh() {
      var p = pat.value, t = text.value || "", f = flags();
      hl.textContent = "";
      list.textContent = "";
      countEl.textContent = "";
      if (!p) {
        setStatus("regex", p ? "" : (t ? "Введите шаблон" : ""), "");
        renderPlain(t);
        return;
      }
      var r = U.regexMatches(p, f, t, MAX_FIND);
      if (!r.ok) {
        setStatus("regex", "Ошибка в шаблоне: " + r.error, "error");
        renderPlain(t);
        return;
      }
      setStatus("regex", "");

      var frag = document.createDocumentFragment();
      var pos = 0, marks = 0;
      r.matches.forEach(function (m) {
        if (m.index > pos) frag.appendChild(document.createTextNode(t.slice(pos, m.index)));
        if (m.length > 0) {
          if (marks < MAX_MARKS) {
            var mk = document.createElement("mark");
            mk.textContent = m.value;
            frag.appendChild(mk);
            marks++;
          } else {
            frag.appendChild(document.createTextNode(m.value));
          }
        }
        pos = Math.max(pos, m.index + m.length);
      });
      if (pos < t.length) frag.appendChild(document.createTextNode(t.slice(pos)));
      if (!t.length) {
        var ph = document.createElement("span");
        ph.className = "ph";
        ph.textContent = "Введите текст для поиска";
        frag.appendChild(ph);
      }
      hl.appendChild(frag);

      var shown = Math.min(r.matches.length, MAX_ROWS);
      for (var i = 0; i < shown; i++) {
        var m = r.matches[i];
        var li = document.createElement("li");
        var idx = document.createElement("span");
        idx.className = "m-idx";
        idx.textContent = "#" + (i + 1);
        var posEl = document.createElement("span");
        posEl.className = "m-pos";
        posEl.textContent = "символ " + m.index + " · длина " + m.length;
        var val = document.createElement("code");
        val.className = "m-val";
        val.textContent = m.value.length > 160 ? m.value.slice(0, 160) + "…" : (m.value.length ? m.value : "∅");
        li.appendChild(idx);
        li.appendChild(posEl);
        li.appendChild(val);
        if (m.groups && m.groups.length) {
          var g = document.createElement("span");
          g.className = "m-groups";
          g.textContent = "группы: " + m.groups.map(function (x, gi) {
            return "$" + (gi + 1) + "=" + (x === undefined ? "—" : x);
          }).join(", ");
          li.appendChild(g);
        }
        list.appendChild(li);
      }

      var countTxt = "Совпадений: " + r.count + (r.truncated ? "+" : "");
      var notes = [];
      if (r.truncated) notes.push("показаны первые " + r.matches.length);
      if (r.matches.length > shown) notes.push("в списке первые " + shown);
      countEl.textContent = countTxt + (notes.length ? " · " + notes.join(" · ") : "");
      if (r.truncated) setStatus("regex", "Найдено больше " + MAX_FIND + " совпадений — показаны первые " + MAX_FIND, "warn");
    }
    function replace() {
      var p = pat.value;
      if (!p) { setStatus("regex", "Введите шаблон для замены", "warn"); return; }
      var r = U.regexReplace(p, flags(), text.value, repl ? repl.value : "");
      if (!r.ok) { setStatus("regex", "Ошибка: " + r.error, "error"); return; }
      out.value = r.output;
      setStatus("regex", "Замен: " + r.count, "ok");
    }

    var refreshSoon = debounce(refresh, 110);
    on(pat, "input", refreshSoon);
    on(text, "input", refreshSoon);
    FLAGS.forEach(function (f) { on($("regex-flag-" + f), "change", refresh); });
    on($("regex-replace-btn"), "click", replace);
    on($("regex-sample"), "click", function () {
      pat.value = SAMPLE_PATTERN;
      text.value = SAMPLE_TEXT;
      if (repl) repl.value = "";
      out.value = "";
      setStatus("regex", "");
      refresh();
    });
    on($("regex-clear"), "click", function () {
      text.value = ""; out.value = ""; setStatus("regex", ""); refresh(); text.focus();
    });
    on(text, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); refresh(); }
    });

    pat.value = SAMPLE_PATTERN;
    text.value = SAMPLE_TEXT;
    refresh();
  })();

  /* ==================== Base64 и URL ==================== */
  (function initBase64() {
    var input = $("b64-input"), output = $("b64-output"), urlsafe = $("b64-urlsafe"), meta = $("b64-meta");
    var urlIn = $("url-input"), urlOut = $("url-output"), urlMode = $("url-mode"), urlMeta = $("url-meta");
    if (!input || !output) return;

    function encode() {
      var text = input.value;
      var b64 = U.utf8ToBase64(text);
      if (urlsafe && urlsafe.checked) b64 = b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      output.value = b64;
      setStatus("base64", "");
      meta.textContent = "UTF-8: " + bytesLen(text) + " Б → Base64: " + b64.length + " символов" + (urlsafe && urlsafe.checked ? " (URL-safe)" : "");
    }
    function decode() {
      var r = U.base64ToUtf8(input.value);
      if (!r.ok) {
        setStatus("base64", "Ошибка Base64: " + r.error, "error");
        return;
      }
      output.value = r.text;
      setStatus("base64", "");
      meta.textContent = "Base64: " + input.value.replace(/\s+/g, "").length + " символов → UTF-8: " + bytesLen(r.text) + " Б";
    }
    function urlRun(dir) {
      var mode = urlMode ? urlMode.value : "component", kind;
      if (mode === "uri") kind = dir === "encode" ? "encode-uri" : "decode-uri";
      else if (mode === "form") kind = dir === "encode" ? "form-encode" : "form-decode";
      else kind = dir === "encode" ? "encode" : "decode";
      var r = U.urlConvert(kind, urlIn.value);
      if (!r.ok) {
        setStatus("base64", "Ошибка URL: " + r.error, "error");
        return;
      }
      urlOut.value = r.output;
      setStatus("base64", "");
      urlMeta.textContent = "Символов: " + urlIn.value.length + " → " + r.output.length;
    }

    on($("b64-encode"), "click", encode);
    on($("b64-decode"), "click", decode);
    on($("b64-swap"), "click", function () {
      input.value = output.value; output.value = ""; meta.textContent = ""; setStatus("base64", "");
    });
    on($("b64-clear"), "click", function () {
      input.value = ""; output.value = ""; meta.textContent = ""; setStatus("base64", ""); input.focus();
    });
    on(urlIn, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); urlRun("encode"); }
    });
    on($("url-encode"), "click", function () { urlRun("encode"); });
    on($("url-decode"), "click", function () { urlRun("decode"); });
    on($("url-swap"), "click", function () {
      urlIn.value = urlOut.value; urlOut.value = ""; urlMeta.textContent = ""; setStatus("base64", "");
    });
    on(urlMode, "change", function () { setStatus("base64", ""); });

    input.value = "Привет, мир!";
    encode();
    urlIn.value = "https://example.com/поиск?q=привет мир";
    urlRun("encode");
  })();

  /* ==================== Хеши ==================== */
  (function initHash() {
    var input = $("hash-input"), upper = $("hash-upper"), meta = $("hash-meta"), cont = $("hash-results");
    if (!input || !cont) return;
    var ALGS = [["MD5", "md5"], ["SHA-1", "sha1"], ["SHA-256", "sha256"], ["SHA-384", "sha384"], ["SHA-512", "sha512"]];
    var cells = {};
    ALGS.forEach(function (a) {
      var row = document.createElement("div");
      row.className = "kv-row";
      row.setAttribute("data-hash", a[0]);
      var lab = document.createElement("span");
      lab.className = "kv-label";
      lab.textContent = a[0];
      var code = document.createElement("code");
      code.className = "kv-value";
      code.id = "hash-" + a[1];
      code.textContent = "—";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn tiny";
      btn.setAttribute("data-copy-target", "#hash-" + a[1]);
      btn.textContent = "Копировать";
      row.appendChild(lab); row.appendChild(code); row.appendChild(btn);
      cont.appendChild(row);
      cells[a[0]] = code;
    });

    var seq = 0;
    function compute() {
      var text = input.value, my = ++seq, up = upper && upper.checked;
      var jobs = ALGS.map(function (a) {
        return U.hashText(a[0], text).then(
          function (hex) { return { alg: a[0], hex: hex }; },
          function (err) { return { alg: a[0], err: String(err && err.message || err) }; }
        );
      });
      Promise.all(jobs).then(function (res) {
        if (my !== seq) return;
        var errs = [];
        res.forEach(function (r) {
          if (r.err) { cells[r.alg].textContent = "недоступно"; errs.push(r.alg + ": " + r.err); }
          else cells[r.alg].textContent = up ? r.hex.toUpperCase() : r.hex;
        });
        if (errs.length) setStatus("hash", "Часть хешей недоступна: " + errs[0], "warn");
        else setStatus("hash", "");
        meta.textContent = "Вход: " + bytesLen(text) + " Б (UTF-8) · алгоритмов: " + (ALGS.length - errs.length);
      });
    }

    on(input, "input", debounce(compute, 140));
    on(upper, "change", compute);
    on($("hash-copy-all"), "click", function () {
      var lines = [];
      ALGS.forEach(function (a) {
        var v = cells[a[0]].textContent;
        if (v && v !== "—" && v !== "недоступно") lines.push(a[0] + ": " + v);
      });
      if (!lines.length) { setStatus("hash", "Копировать нечего", "warn"); return; }
      copyText(lines.join("\n")).then(function (ok) {
        setStatus("hash", ok ? "Скопированы все хеши (" + lines.length + ")" : "Не удалось скопировать — выделите текст вручную", ok ? "ok" : "warn");
      });
    });
    on($("hash-sample"), "click", function () {
      input.value = "Привет, мир!"; compute(); setStatus("hash", ""); input.focus();
    });
    on($("hash-clear"), "click", function () {
      input.value = ""; compute(); setStatus("hash", ""); input.focus();
    });
    on(input, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); compute(); }
    });

    input.value = "Привет, мир!";
    compute();
  })();

  /* ==================== Пароли ==================== */
  (function initPassword() {
    var output = $("pw-output"), list = $("pw-list"), meter = $("pw-meter"), strengthEl = $("pw-strength");
    var len = $("pw-length"), lenOut = $("pw-length-out"), count = $("pw-count");
    if (!output || !len) return;

    function opts() {
      return {
        length: Number(len.value) || 20,
        lower: $("pw-lower").checked,
        upper: $("pw-upper").checked,
        digits: $("pw-digits").checked,
        symbols: $("pw-symbols").checked,
        excludeSimilar: $("pw-similar").checked
      };
    }
    function setMeter(level) {
      if (!meter) return;
      meter.setAttribute("data-level", String(level));
      var segs = meter.querySelectorAll("span");
      for (var k = 0; k < segs.length; k++) segs[k].classList.toggle("on", k <= level);
    }
    function generate() {
      var o = opts();
      var n = Math.max(1, Math.min(20, Number(count && count.value) || 1));
      if (lenOut) lenOut.textContent = String(len.value);
      var res = [];
      for (var i = 0; i < n; i++) {
        var g = U.generatePassword(o);
        if (!g.ok) {
          setStatus("password", g.error, "error");
          output.hidden = false; output.textContent = "";
          list.hidden = true; list.textContent = "";
          strengthEl.textContent = "";
          setMeter(0);
          return;
        }
        res.push(g);
      }
      setStatus("password", "");
      var first = res[0];
      if (n === 1) {
        list.hidden = true; list.textContent = "";
        output.hidden = false; output.textContent = first.password;
      } else {
        output.hidden = true; output.textContent = "";
        list.hidden = false; list.textContent = "";
        res.forEach(function (g) {
          var li = document.createElement("li");
          var code = document.createElement("code");
          code.textContent = g.password;
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn tiny";
          btn.setAttribute("data-copy", g.password);
          btn.textContent = "Копировать";
          li.appendChild(code); li.appendChild(btn);
          list.appendChild(li);
        });
      }
      setMeter(first.strength.level);
      strengthEl.textContent = "Энтропия: " + fmt1(first.entropy) + " бит · " + first.strength.label + " · набор " + first.poolSize + " символов";
    }

    on(len, "input", generate);
    ["pw-lower", "pw-upper", "pw-digits", "pw-symbols", "pw-similar"].forEach(function (id) {
      on($(id), "change", generate);
    });
    on(count, "change", generate);
    on($("pw-generate"), "click", generate);
    generate();
  })();

  /* ==================== QR-код ==================== */
  (function initQr() {
    var text = $("qr-text"), ecc = $("qr-ecc"), sizeSel = $("qr-size"), dark = $("qr-dark"), light = $("qr-light");
    var preview = $("qr-preview"), info = $("qr-info"), meta = $("qr-meta"), dl = $("dl-qr");
    if (!text || !preview) return;
    var CAP = { L: 271, M: 213, Q: 151, H: 119 };
    var SAMPLE = "https://andrewrush.github.io/tools/utils-toolbox.html";
    var current = null;

    function emptyPreview(msg) {
      preview.innerHTML = "";
      var d = document.createElement("div");
      d.className = "qr-empty";
      d.textContent = msg;
      preview.appendChild(d);
    }
    function render() {
      var t = text.value, e = ecc ? ecc.value : "M";
      if (!t) {
        current = null;
        emptyPreview("Введите текст или ссылку — QR-код появится здесь.");
        info.textContent = "";
        meta.textContent = "Максимум для уровня " + e + ": " + CAP[e] + " байт";
        setStatus("qr", "");
        return;
      }
      var q = U.qrEncode(t, e);
      if (!q.ok) {
        current = null;
        emptyPreview("Текст не помещается в QR-код.");
        info.textContent = "";
        meta.textContent = "Символов: " + t.length + " · байт UTF-8: " + bytesLen(t) + " из " + CAP[e];
        setStatus("qr", q.error, "error");
        return;
      }
      current = q;
      var d = dark ? dark.value : "#000000", l = light ? light.value : "#ffffff";
      preview.innerHTML = U.qrSvg(q, { margin: 4, scale: 8, dark: d, light: l });
      info.textContent = "Версия " + q.version + " · " + q.size + "×" + q.size + " модулей · " + q.ecc + " · маска " + q.mask;
      meta.textContent = "Символов: " + t.length + " · байт UTF-8: " + bytesLen(t) + " из " + CAP[e] + " (версия " + q.version + ")";
      if (d.toLowerCase() === l.toLowerCase()) setStatus("qr", "Цвет кода и фон совпадают — QR не будет читаться", "warn");
      else setStatus("qr", "");
    }
    function saveDataUrl(name, url, note) {
      if (dl) {
        dl.href = url;
        dl.download = name;
        dl.click();
      }
      setStatus("qr", note, "ok");
    }
    function downloadPng() {
      if (!current) { setStatus("qr", "Сначала введите текст для QR-кода", "warn"); return; }
      var q = current, target = Number(sizeSel && sizeSel.value) || 384, margin = 4, n = q.size + margin * 2;
      var canvas = document.createElement("canvas");
      canvas.width = target; canvas.height = target;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = light ? light.value : "#ffffff";
      ctx.fillRect(0, 0, target, target);
      ctx.fillStyle = dark ? dark.value : "#000000";
      for (var r = 0; r < q.size; r++) {
        for (var c = 0; c < q.size; c++) {
          if (!q.modules[r * q.size + c]) continue;
          var x0 = Math.round((c + margin) * target / n), x1 = Math.round((c + margin + 1) * target / n);
          var y0 = Math.round((r + margin) * target / n), y1 = Math.round((r + margin + 1) * target / n);
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
      }
      var url;
      try { url = canvas.toDataURL("image/png"); } catch (e) {
        setStatus("qr", "Не удалось подготовить PNG: " + String(e && e.message || e), "error");
        return;
      }
      saveDataUrl("qr-code.png", url, "PNG сохранён: qr-code.png · " + target + "×" + target + " px");
    }
    function downloadSvg() {
      if (!current) { setStatus("qr", "Сначала введите текст для QR-кода", "warn"); return; }
      var q = current, target = Number(sizeSel && sizeSel.value) || 384, margin = 4;
      var scale = Math.max(1, Math.round(target / (q.size + margin * 2)));
      var svg = U.qrSvg(q, { margin: margin, scale: scale, dark: dark ? dark.value : "#000000", light: light ? light.value : "#ffffff" });
      var px = (q.size + margin * 2) * scale;
      saveDataUrl("qr-code.svg", "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), "SVG сохранён: qr-code.svg · " + px + "×" + px + " px");
    }

    var renderSoon = debounce(render, 110);
    on(text, "input", renderSoon);
    on(ecc, "change", render);
    on(dark, "input", debounce(render, 60));
    on(light, "input", debounce(render, 60));
    on($("qr-reset-colors"), "click", function () {
      if (dark) dark.value = "#000000";
      if (light) light.value = "#ffffff";
      render();
    });
    on($("qr-download-png"), "click", downloadPng);
    on($("qr-download-svg"), "click", downloadSvg);
    on($("qr-sample"), "click", function () {
      text.value = SAMPLE;
      render();
      setStatus("qr", "");
    });
    on($("qr-clear"), "click", function () {
      text.value = "";
      render();
      text.focus();
    });
    on(text, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); render(); }
    });

    text.value = SAMPLE;
    render();
  })();

  /* ==================== Цвета ==================== */
  (function initColor() {
    var picker = $("color-picker"), input = $("color-input"), swatch = $("color-swatch"), swatchText = $("color-swatch-text");
    var valuesEl = $("color-values"), contrastEl = $("color-contrast"), shadesEl = $("color-shades");
    var harmEl = $("color-harmonies"), paletteEl = $("color-palette");
    if (!input || !valuesEl) return;
    var currentHex = "#1f5fae";
    var HINT = "Введите цвет: #1f5fae, rgb(31, 95, 174) или hsl(213, 70%, 40%)";

    function rnd(n) { return Math.round(Number(n) || 0); }
    function wcag(ratio) {
      if (ratio >= 7) return "AAA";
      if (ratio >= 4.5) return "AA";
      if (ratio >= 3) return "AA для крупного текста";
      return "не проходит";
    }
    function copyRow(label, value) {
      var d = document.createElement("div");
      d.className = "kv-row";
      var l = document.createElement("span");
      l.className = "kv-label";
      l.textContent = label;
      var c = document.createElement("code");
      c.className = "kv-value";
      c.textContent = value;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn tiny";
      b.setAttribute("data-copy", value);
      b.textContent = "Копировать";
      d.appendChild(l); d.appendChild(c); d.appendChild(b);
      return d;
    }
    function swatchBtn(label, hex) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "shade";
      var lum = U.relativeLuminance(hex);
      b.style.background = hex;
      b.style.color = (lum != null && lum > 0.36) ? "#10151d" : "#ffffff";
      b.setAttribute("data-copy", hex);
      b.title = "Скопировать " + hex;
      var s = document.createElement("small");
      s.textContent = label || "";
      var t = document.createElement("span");
      t.textContent = hex;
      b.appendChild(s); b.appendChild(t);
      return b;
    }

    function render(hex) {
      var rgb = U.hexToRgb(hex);
      if (!rgb) return;
      currentHex = U.rgbToHex(rgb.r, rgb.g, rgb.b);
      var cWhite = U.contrastRatio(currentHex, "#ffffff");
      var cBlack = U.contrastRatio(currentHex, "#000000");
      if (swatch) {
        swatch.style.background = currentHex;
        swatch.style.color = cWhite >= cBlack ? "#ffffff" : "#10151d";
      }
      if (swatchText) swatchText.textContent = currentHex;
      if (picker) picker.value = currentHex;

      var hsl = U.rgbToHsl(rgb.r, rgb.g, rgb.b);
      var hsv = U.rgbToHsv(rgb.r, rgb.g, rgb.b);
      var cmyk = U.rgbToCmyk(rgb.r, rgb.g, rgb.b);
      var vals = [
        ["HEX", currentHex],
        ["RGB", "rgb(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ")"],
        ["HSL", "hsl(" + rnd(hsl.h) + ", " + rnd(hsl.s) + "%, " + rnd(hsl.l) + "%)"],
        ["HSV", "hsv(" + rnd(hsv.h) + ", " + rnd(hsv.s) + "%, " + rnd(hsv.v) + "%)"],
        ["CMYK", "cmyk(" + rnd(cmyk.c) + "%, " + rnd(cmyk.m) + "%, " + rnd(cmyk.y) + "%, " + rnd(cmyk.k) + "%)"]
      ];
      valuesEl.textContent = "";
      vals.forEach(function (p) { valuesEl.appendChild(copyRow(p[0], p[1])); });

      if (contrastEl) {
        contrastEl.textContent = "";
        [["На белом (#ffffff)", "#ffffff"], ["На чёрном (#000000)", "#000000"]].forEach(function (p) {
          var ratio = U.contrastRatio(currentHex, p[1]);
          contrastEl.appendChild(copyRow(p[0], ratio.toFixed(2).replace(".", ",") + " : 1 · " + wcag(ratio)));
        });
      }
      if (shadesEl) {
        shadesEl.textContent = "";
        U.shadePalette(currentHex).forEach(function (s) { shadesEl.appendChild(swatchBtn(s.label, s.hex)); });
      }
      if (harmEl) {
        harmEl.textContent = "";
        U.colorHarmonies(currentHex).forEach(function (h) {
          var rowEl = document.createElement("div");
          rowEl.className = "harmony";
          var nm = document.createElement("span");
          nm.className = "harmony-name";
          nm.textContent = h.name;
          rowEl.appendChild(nm);
          h.colors.forEach(function (c) { rowEl.appendChild(swatchBtn("", c)); });
          harmEl.appendChild(rowEl);
        });
      }
    }
    function newPalette() {
      if (!paletteEl) return;
      paletteEl.textContent = "";
      U.randomPalette(undefined, 6).forEach(function (hex) { paletteEl.appendChild(swatchBtn("", hex)); });
    }

    on(input, "input", function () {
      var s = input.value.trim();
      if (!s) { setStatus("color", HINT, "warn"); return; }
      var rgb = U.parseColor(s);
      if (!rgb) { setStatus("color", "Не удалось распознать цвет. Примеры: #1f5fae, rgb(31, 95, 174), hsl(213, 70%, 40%)", "error"); return; }
      setStatus("color", "");
      render(U.rgbToHex(rgb.r, rgb.g, rgb.b));
    });
    on(picker, "input", function () {
      input.value = picker.value;
      setStatus("color", "");
      render(picker.value);
    });
    on($("color-copy"), "click", function () {
      copyText(currentHex).then(function (ok) {
        setStatus("color", ok ? "Скопировано: " + currentHex : "Не удалось скопировать — выделите текст вручную", ok ? "ok" : "warn");
      });
    });
    on($("color-random"), "click", function () {
      var a = new Uint8Array(3);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
      else for (var i = 0; i < 3; i++) a[i] = Math.floor(Math.random() * 256);
      var hex = U.rgbToHex(a[0], a[1], a[2]);
      input.value = hex;
      setStatus("color", "");
      render(hex);
    });
    on($("color-palette-btn"), "click", newPalette);

    input.value = "#1f5fae";
    render("#1f5fae");
    newPalette();
  })();

  /* ==================== Unix-время ==================== */
  (function initUnix() {
    var input = $("unix-input"), dateEl = $("unix-date"), infoEl = $("unix-info"), kindEl = $("unix-kind");
    if (!input || !infoEl) return;

    function renderInfo(inf) {
      infoEl.textContent = "";
      var rows = [
        ["sec", "Unix (сек)", String(inf.sec)],
        ["ms", "Unix (мс)", String(inf.ms)],
        ["iso", "ISO 8601 (UTC)", inf.iso],
        ["utc", "UTC", inf.utc],
        ["local", "Локальное время", inf.local + " " + inf.localOffset],
        ["weekday", "День недели", inf.weekday],
        ["dayOfYear", "День года", String(inf.dayOfYear)],
        ["week", "Неделя ISO", String(inf.week)],
        ["quarter", "Квартал", String(inf.quarter)],
        ["year", "Год", String(inf.year)],
        ["leap", "Високосный", inf.leap ? "да" : "нет"]
      ];
      rows.forEach(function (r) { infoEl.appendChild(kvRow("unix-" + r[0], r[1], r[2])); });
    }
    function update() {
      var s = input.value;
      if (!s.trim()) {
        infoEl.textContent = "";
        if (kindEl) kindEl.textContent = "";
        if (dateEl) dateEl.value = "";
        setStatus("unix", "");
        return;
      }
      var r = U.parseTimeInput(s);
      if (!r.ok) {
        setStatus("unix", r.error, "error");
        infoEl.textContent = "";
        if (kindEl) kindEl.textContent = "";
        return;
      }
      setStatus("unix", "");
      var inf = U.unixInfo(r.ms);
      if (!inf) { setStatus("unix", "Дата вне допустимого диапазона", "error"); return; }
      if (kindEl) kindEl.textContent = "Распознано: " + (r.kind === "sec" ? "секунды" : r.kind === "ms" ? "миллисекунды" : "дата");
      if (dateEl) dateEl.value = inf.dateTimeLocal;
      renderInfo(inf);
    }

    var updateSoon = debounce(update, 100);
    on(input, "input", updateSoon);
    on(input, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); update(); }
    });
    on($("unix-now"), "click", function () {
      input.value = String(Math.floor(Date.now() / 1000));
      update();
    });
    on($("unix-sample"), "click", function () {
      input.value = "1700000000";
      update();
    });
    on($("unix-clear"), "click", function () {
      input.value = "";
      update();
      input.focus();
    });
    on($("unix-from-date"), "click", function () {
      if (!dateEl || !dateEl.value) { setStatus("unix", "Выберите дату и время в поле слева", "warn"); return; }
      var p = U.parseTimeInput(dateEl.value);
      if (!p.ok) { setStatus("unix", "Не удалось разобрать дату: " + p.error, "error"); return; }
      input.value = String(Math.floor(p.ms / 1000));
      update();
      setStatus("unix", "Переведено в Unix-время: " + input.value, "ok");
    });

    input.value = String(Math.floor(Date.now() / 1000));
    update();
  })();

  /* ==================== IPv4 / CIDR ==================== */
  (function initCidr() {
    var input = $("cidr-input"), infoEl = $("cidr-info"), splitPrefix = $("cidr-split-prefix");
    var subnetsEl = $("cidr-subnets"), splitMeta = $("cidr-split-meta");
    if (!input || !infoEl) return;
    var lastInfo = null;

    function renderInfo(inf) {
      infoEl.textContent = "";
      var rows = [
        ["cidr", "CIDR сети", inf.cidr],
        ["mask", "Маска подсети", inf.mask],
        ["wildcard", "Обратная маска", inf.wildcard],
        ["network", "Адрес сети", inf.network],
        ["broadcast", "Широковещательный", inf.broadcast],
        ["firstHost", "Первый хост", inf.firstHost],
        ["lastHost", "Последний хост", inf.lastHost],
        ["total", "Всего адресов", String(inf.total)],
        ["usable", "Доступно хостов", String(inf.usable)],
        ["ipClass", "Класс сети", inf.ipClass],
        ["binaryIp", "IP в двоичном виде", inf.binaryIp],
        ["binaryMask", "Маска в двоичном виде", inf.binaryMask]
      ];
      rows.forEach(function (r) { infoEl.appendChild(kvRow("cidr-" + r[0], r[1], r[2])); });
    }
    function clearSplit() {
      if (!subnetsEl) return;
      subnetsEl.hidden = true;
      subnetsEl.textContent = "";
      if (splitMeta) splitMeta.textContent = "";
    }
    function update() {
      clearSplit();
      var s = input.value;
      if (!s.trim()) {
        lastInfo = null;
        infoEl.textContent = "";
        setStatus("cidr", "");
        return;
      }
      var inf = U.cidrInfo(s);
      if (!inf.ok) {
        lastInfo = null;
        infoEl.textContent = "";
        setStatus("cidr", inf.error, "error");
        return;
      }
      lastInfo = inf;
      setStatus("cidr", "");
      renderInfo(inf);
    }
    function doSplit() {
      if (!lastInfo) {
        setStatus("cidr", "Сначала введите корректный IPv4-адрес с маской", "warn");
        return;
      }
      if (!splitPrefix || splitPrefix.value === "") {
        setStatus("cidr", "Введите новый префикс от " + lastInfo.prefix + " до 32", "error");
        return;
      }
      var np = Number(splitPrefix.value);
      if (!isFinite(np) || Math.floor(np) !== np) {
        setStatus("cidr", "Введите новый префикс целым числом от " + lastInfo.prefix + " до 32", "error");
        return;
      }
      var r = U.splitCidr(lastInfo, np);
      if (!r.ok) {
        setStatus("cidr", r.error, "error");
        clearSplit();
        return;
      }
      setStatus("cidr", "");
      subnetsEl.textContent = r.list.join("\n");
      subnetsEl.hidden = false;
      splitMeta.textContent = "Подсетей: " + r.count + " (/" + np + ")";
    }

    var updateSoon = debounce(update, 100);
    on(input, "input", updateSoon);
    on(input, "keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); update(); }
    });
    on(splitPrefix, "input", function () { clearSplit(); setStatus("cidr", ""); });
    on($("cidr-split-btn"), "click", doSplit);
    on($("cidr-sample"), "click", function () {
      input.value = "10.0.0.0/16";
      if (splitPrefix) splitPrefix.value = "24";
      update();
      doSplit();
    });
    on($("cidr-clear"), "click", function () {
      input.value = "";
      update();
      input.focus();
    });

    update();
    doSplit();
  })();

  initTabs();
})();
