/* Комбайн изображений — интерфейс: очередь файлов, обработка на canvas,
   превью, обрезка/пипетка по исходнику, удаление фона, коллаж, скачивание. */
(function () {
  "use strict";
  var Core = window.ImageToolboxCore;
  var $ = function (id) { return document.getElementById(id); };
  var MAX_FILE = 40 * 1024 * 1024;
  var MAX_ITEMS = 40;
  var MAX_DIM = 12000;
  var MAX_COLLAGE_AREA = 60 * 1000 * 1000;
  var COLLAGE_EMPTY_DEFAULT = "Добавьте изображения в очередь — коллаж соберётся из них автоматически.";

  var state = {
    items: [], nextId: 1, selected: null, mode: "process",
    format: "webp", quality: 0.8,
    rotate: 0, flipH: false, flipV: false,
    maxW: 0, maxH: 0, allowUpscale: false,
    crop: null,
    bg: { enabled: false, color: "#ffffff", tolerance: 15, edgesOnly: true },
    collage: { cols: 2, cell: 400, gap: 12, bg: "#ffffff" },
    pipette: false, drag: null,
    tokens: { preview: 0, collage: 0 },
    blobUrls: [], previewTimer: null, collageTimer: null, collageLayout: null
  };

  /* ---------- вспомогательное ---------- */
  function activeItem() {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === state.selected) return state.items[i];
    return null;
  }
  function delay(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function setStatus(text, kind) {
    var el = $("status-img");
    el.textContent = text || "";
    el.className = "status" + (kind ? " " + kind : "");
  }
  function fmtLabel() { return (Core.FORMATS[state.format] || Core.FORMATS.jpeg).label; }

  function updateButtons() {
    var has = state.items.length > 0, hasSel = !!activeItem();
    var one = $("btn-download-one"), all = $("btn-download-all");
    one.disabled = !hasSel || state.mode === "collage";
    one.hidden = state.mode === "collage";
    all.disabled = !has;
    all.textContent = state.mode === "collage" ? "Скачать коллаж" : "Скачать всё";
    var jpeg = state.format === "jpeg";
    $("bg-enable").disabled = jpeg;
    $("bg-color").disabled = jpeg || !state.bg.enabled;
    $("bg-tol").disabled = jpeg || !state.bg.enabled;
    $("bg-edges").disabled = jpeg || !state.bg.enabled;
    $("bg-note").classList.toggle("warn", jpeg);
    $("bg-note").textContent = jpeg
      ? "JPEG не поддерживает прозрачность — выберите PNG или WebP, чтобы удалять фон."
      : "Прозрачность сохраняют PNG и WebP; для JPEG фон не удаляется.";
    $("quality-range").disabled = state.format === "png";
    $("quality-range").title = state.format === "png" ? "PNG сжимается без потерь — качество не используется" : "";
    $("btn-pick").setAttribute("aria-pressed", state.pipette ? "true" : "false");
    $("source-wrap").classList.toggle("is-picking", state.pipette);
    var noSel = !hasSel;
    ["crop-x", "crop-y", "crop-w", "crop-h", "btn-crop-reset", "btn-pick"].forEach(function (id) { $(id).disabled = noSel; });
  }

  /* ---------- очередь ---------- */
  function acceptFile(f) {
    var type = String(f.type || "").toLowerCase();
    if (/^image\/(jpeg|png|webp|gif|bmp|avif)$/.test(type)) return true;
    if (type === "image/svg+xml") return false;
    return Core.isSupportedImage(f.name);
  }

  function loadFile(f) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(f);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!(w > 0) || !(h > 0)) { URL.revokeObjectURL(url); reject(new Error("empty")); return; }
        resolve({ file: f, name: f.name || "image", size: f.size || 0, url: url, img: img, width: w, height: h });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("decode")); };
      img.src = url;
    });
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var added = [], skipped = [], failed = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!acceptFile(f)) { skipped.push(f.name + " — формат не поддерживается"); continue; }
      if (state.items.length >= MAX_ITEMS) { skipped.push(f.name + " — лимит " + MAX_ITEMS + " файлов"); continue; }
      if (f.size > MAX_FILE) { skipped.push(f.name + " — больше 40 МБ"); continue; }
      try {
        var item = await loadFile(f);
        item.id = state.nextId++;
        state.items.push(item);
        added.push(item);
      } catch (e) { failed.push(f.name); }
    }
    if (added.length) {
      if (state.selected == null) state.selected = added[0].id;
      renderQueue();
      renderSource();
      updateButtons();
      if (state.mode === "process") schedulePreview(); else scheduleCollage();
    }
    var msg = [];
    if (added.length) msg.push("Добавлено файлов: " + added.length + ".");
    if (skipped.length) msg.push("Пропущено: " + skipped.join("; ") + ".");
    if (failed.length) msg.push("Не удалось открыть: " + failed.join(", ") + ".");
    var kind = failed.length ? "error" : (skipped.length ? "warn" : "ok");
    setStatus(msg.join(" "), kind);
  }

  function renderQueue() {
    var list = $("queue");
    list.textContent = "";
    var total = 0;
    state.items.forEach(function (item) {
      total += item.size;
      var li = document.createElement("li");
      li.className = "q-item" + (item.id === state.selected ? " is-selected" : "");
      li.dataset.id = String(item.id);
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-pressed", item.id === state.selected ? "true" : "false");
      li.setAttribute("aria-label", item.name + ", " + item.width + " на " + item.height);
      var img = document.createElement("img");
      img.className = "q-thumb"; img.src = item.url; img.alt = ""; img.draggable = false;
      var meta = document.createElement("span"); meta.className = "q-meta";
      var nm = document.createElement("span"); nm.className = "q-name"; nm.textContent = item.name; nm.title = item.name;
      var inf = document.createElement("span"); inf.className = "q-info"; inf.textContent = item.width + "×" + item.height + " · " + Core.formatBytes(item.size);
      meta.appendChild(nm); meta.appendChild(inf);
      var del = document.createElement("button");
      del.type = "button"; del.className = "q-del"; del.textContent = "×";
      del.setAttribute("aria-label", "Удалить " + item.name);
      del.addEventListener("click", function (ev) { ev.stopPropagation(); removeItem(item.id); });
      li.appendChild(img); li.appendChild(meta); li.appendChild(del);
      li.addEventListener("click", function () { selectItem(item.id); });
      li.addEventListener("keydown", function (ev) {
        if (ev.target !== li) return;
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectItem(item.id); }
      });
      list.appendChild(li);
    });
    var n = state.items.length;
    list.hidden = n === 0;
    $("queue-empty").hidden = n > 0;
    $("queue-stats").textContent = n ? ("файлов: " + n + " · " + Core.formatBytes(total)) : "";
  }

  function selectItem(id) {
    if (state.selected === id) return;
    state.selected = id;
    state.pipette = false;
    state.drag = null;
    renderQueue();
    renderSource();
    updateButtons();
    schedulePreview();
  }

  function removeItem(id) {
    var idx = -1;
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var item = state.items[idx];
    if (item.url) URL.revokeObjectURL(item.url);
    state.items.splice(idx, 1);
    if (state.selected === id) {
      state.selected = state.items.length ? state.items[Math.min(idx, state.items.length - 1)].id : null;
      state.pipette = false; state.drag = null;
    }
    renderQueue();
    renderSource();
    updateButtons();
    if (state.mode === "process") schedulePreview(); else renderCollagePreview();
    setStatus("Файл удалён: " + item.name + ".", "ok");
  }

  function clearAll() {
    state.tokens.preview++; state.tokens.collage++;
    clearTimeout(state.previewTimer); clearTimeout(state.collageTimer);
    state.items.forEach(function (it) { if (it.url) URL.revokeObjectURL(it.url); });
    state.blobUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    state.blobUrls = [];
    state.items = []; state.selected = null; state.crop = null;
    state.rotate = 0; state.flipH = false; state.flipV = false;
    state.maxW = 0; state.maxH = 0; state.allowUpscale = false;
    state.bg = { enabled: false, color: "#ffffff", tolerance: 15, edgesOnly: true };
    state.pipette = false; state.drag = null; state.collageLayout = null;
    var a = $("dl-img"); a.removeAttribute("href"); a.removeAttribute("download");
    syncControls();
    resetResultUI();
    resetCollageUI();
    renderQueue();
    renderSource();
    updateButtons();
    setStatus("Всё очищено.", "ok");
  }

  function syncControls() {
    $("format-select").value = state.format;
    $("quality-range").value = String(Math.round(state.quality * 100));
    $("quality-out").textContent = Math.round(state.quality * 100) + "%";
    $("max-w").value = state.maxW > 0 ? String(state.maxW) : "";
    $("max-h").value = state.maxH > 0 ? String(state.maxH) : "";
    $("allow-upscale").checked = state.allowUpscale;
    $("btn-flip-h").setAttribute("aria-pressed", state.flipH ? "true" : "false");
    $("btn-flip-v").setAttribute("aria-pressed", state.flipV ? "true" : "false");
    $("bg-enable").checked = state.bg.enabled;
    $("bg-color").value = state.bg.color;
    $("bg-hex").textContent = state.bg.color;
    $("bg-tol").value = String(state.bg.tolerance);
    $("bg-tol-out").textContent = state.bg.tolerance + "%";
    $("bg-edges").checked = state.bg.edgesOnly;
    $("collage-cols").value = String(state.collage.cols);
    $("collage-cell").value = String(state.collage.cell);
    $("collage-gap").value = String(state.collage.gap);
    $("collage-bg").value = state.collage.bg;
  }

  /* ---------- обработка изображения ---------- */
  function downscale(src, tw, th) {
    var cur = src;
    var guard = 0;
    while (cur.width >= tw * 2 && cur.height >= th * 2 && guard++ < 20) {
      var nw = Math.max(tw, Math.round(cur.width / 2));
      var nh = Math.max(th, Math.round(cur.height / 2));
      var t = document.createElement("canvas"); t.width = nw; t.height = nh;
      var x = t.getContext("2d");
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
      x.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, nw, nh);
      cur = t;
    }
    var out = document.createElement("canvas"); out.width = tw; out.height = th;
    var o = out.getContext("2d");
    o.imageSmoothingEnabled = true; o.imageSmoothingQuality = "high";
    o.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, tw, th);
    return out;
  }

  function processItem(item, s) {
    return new Promise(function (resolve, reject) {
      try {
        var fmt = Core.FORMATS[s.format] || Core.FORMATS.jpeg;
        var crop = Core.cropSource(item.width, item.height, s.crop);
        if (!crop) { reject(new Error("crop")); return; }
        // 1. обрезка
        var c1 = document.createElement("canvas");
        c1.width = crop.w; c1.height = crop.h;
        c1.getContext("2d").drawImage(item.img, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
        // 2. поворот и отражение
        var dims = Core.rotateDims(crop.w, crop.h, s.rotate);
        var c2 = c1;
        if (dims.rot !== 0 || s.flipH || s.flipV) {
          var t = document.createElement("canvas");
          t.width = dims.width; t.height = dims.height;
          var tx = t.getContext("2d");
          tx.imageSmoothingEnabled = true; tx.imageSmoothingQuality = "high";
          tx.translate(dims.width / 2, dims.height / 2);
          tx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
          tx.rotate(dims.rot * Math.PI / 180);
          tx.drawImage(c1, -crop.w / 2, -crop.h / 2);
          c2 = t;
        }
        // 3. размер
        var fit = Core.fitDimensions(dims.width, dims.height, s.maxW, s.maxH, s.allowUpscale);
        var c3 = fit.scaled ? downscale(c2, fit.width, fit.height) : c2;
        // 4. удаление фона
        var removed = 0;
        if (s.bg.enabled && fmt.alpha) {
          var x3 = c3.getContext("2d", { willReadFrequently: true });
          var imgData = x3.getImageData(0, 0, c3.width, c3.height);
          removed = Core.removeBackground(imgData.data, c3.width, c3.height, {
            color: s.bg.color, tolerance: s.bg.tolerance, edgesOnly: s.bg.edgesOnly
          });
          x3.putImageData(imgData, 0, 0);
        }
        // 5. JPEG — на белый фон
        if (!fmt.alpha) {
          var f = document.createElement("canvas"); f.width = c3.width; f.height = c3.height;
          var fx = f.getContext("2d");
          fx.fillStyle = "#ffffff"; fx.fillRect(0, 0, f.width, f.height);
          fx.drawImage(c3, 0, 0);
          c3 = f;
        }
        var q = state.format === "png" ? undefined : s.quality;
        c3.toBlob(function (blob) {
          if (!blob) { reject(new Error("encode")); return; }
          resolve({ canvas: c3, width: c3.width, height: c3.height, blob: blob, removed: removed });
        }, fmt.mime, q);
      } catch (e) { reject(e); }
    });
  }

  /* ---------- результат ---------- */
  function resetResultUI() {
    var rc = $("result-canvas");
    rc.hidden = true; rc.width = 0; rc.height = 0;
    $("preview-empty").hidden = false;
    $("result-info").textContent = "";
  }

  function schedulePreview() {
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(renderPreview, 140);
  }

  async function renderPreview() {
    var item = activeItem();
    var token = ++state.tokens.preview;
    if (!item) { resetResultUI(); return; }
    try {
      var res = await processItem(item, state);
      if (token !== state.tokens.preview) return;
      var rc = $("result-canvas");
      if (rc.width !== res.width || rc.height !== res.height) { rc.width = res.width; rc.height = res.height; }
      var ctx = rc.getContext("2d");
      ctx.clearRect(0, 0, rc.width, rc.height);
      ctx.drawImage(res.canvas, 0, 0);
      rc.hidden = false;
      $("preview-empty").hidden = true;
      var fmt = Core.FORMATS[state.format] || Core.FORMATS.webp;
      var info = "Результат: " + res.width + "×" + res.height + " · " + Core.formatBytes(res.blob.size) + " · " + fmt.label;
      if (state.format !== "png") info += ", качество " + Math.round(state.quality * 100) + "%";
      if (item.size > 0) {
        var diff = item.size - res.blob.size;
        var pct = Math.round(Math.abs(diff) / item.size * 100);
        if (pct === 0) info += " (размер как у исходника)";
        else info += diff > 0 ? " (меньше исходника на " + pct + "%)" : " (больше исходника на " + pct + "%)";
      }
      if (state.bg.enabled && fmt.alpha) info += " · фон: убрано пикселей " + res.removed;
      $("result-info").textContent = info;
    } catch (e) {
      if (token !== state.tokens.preview) return;
      resetResultUI();
      setStatus("Не удалось обработать: " + item.name + ".", "error");
    }
  }

  /* ---------- исходник: обрезка и пипетка ---------- */
  function srcScale(item) { return Math.min(1, 900 / Math.max(item.width, item.height)); }

  function syncCropInputs() {
    var item = activeItem();
    var ids = ["crop-x", "crop-y", "crop-w", "crop-h"];
    if (!item) { ids.forEach(function (id) { $(id).value = ""; }); return; }
    var rect = state.crop ? Core.cropSource(item.width, item.height, state.crop) : null;
    if (state.crop && (!rect || rect.full)) { state.crop = null; rect = null; }
    if (rect) state.crop = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    var r = rect || { x: 0, y: 0, w: item.width, h: item.height };
    $("crop-x").value = String(r.x); $("crop-y").value = String(r.y);
    $("crop-w").value = String(r.w); $("crop-h").value = String(r.h);
  }

  function renderSource() {
    var item = activeItem();
    var canvas = $("source-canvas");
    if (!item) {
      canvas.hidden = true; canvas.width = 0; canvas.height = 0;
      $("source-empty").hidden = false;
      $("crop-info").textContent = "";
      syncCropInputs();
      return;
    }
    $("source-empty").hidden = true;
    canvas.hidden = false;
    syncCropInputs();
    drawSource();
  }

  function drawSource() {
    var item = activeItem();
    var canvas = $("source-canvas");
    if (!item) return;
    var s = srcScale(item);
    var cw = Math.max(1, Math.round(item.width * s)), ch = Math.max(1, Math.round(item.height * s));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(item.img, 0, 0, cw, ch);
    var rect = state.crop ? Core.cropSource(item.width, item.height, state.crop) : null;
    if (rect && !rect.full) {
      var rx = rect.x * s, ry = rect.y * s, rw = rect.w * s, rh = rect.h * s;
      ctx.fillStyle = "rgba(8, 14, 24, 0.55)";
      ctx.fillRect(0, 0, cw, ry);
      ctx.fillRect(0, ry + rh, cw, Math.max(0, ch - ry - rh));
      ctx.fillRect(0, ry, rx, rh);
      ctx.fillRect(rx + rw, ry, Math.max(0, cw - rx - rw), rh);
      ctx.strokeStyle = "#6aa9ff"; ctx.lineWidth = 2;
      ctx.strokeRect(rx + 1, ry + 1, Math.max(0, rw - 2), Math.max(0, rh - 2));
      ctx.fillStyle = "#6aa9ff";
      [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]].forEach(function (p) {
        ctx.fillRect(p[0] - 4, p[1] - 4, 8, 8);
      });
      $("crop-info").textContent = "обрезка " + rect.w + "×" + rect.h + " из (" + rect.x + ", " + rect.y + ")";
    } else {
      $("crop-info").textContent = "без обрезки · " + item.width + "×" + item.height;
    }
  }

  function srcPoint(ev) {
    var item = activeItem();
    var canvas = $("source-canvas");
    var rect = canvas.getBoundingClientRect();
    var s = srcScale(item);
    var cx = (ev.clientX - rect.left) / rect.width * canvas.width;
    var cy = (ev.clientY - rect.top) / rect.height * canvas.height;
    return { x: clamp(cx / s, 0, item.width), y: clamp(cy / s, 0, item.height) };
  }

  function applyCropFromInputs() {
    var item = activeItem();
    if (!item) return;
    var x = parseInt($("crop-x").value, 10) || 0, y = parseInt($("crop-y").value, 10) || 0;
    var w = parseInt($("crop-w").value, 10) || 0, h = parseInt($("crop-h").value, 10) || 0;
    var rect = Core.cropSource(item.width, item.height, { x: x, y: y, w: w, h: h });
    if (!rect) {
      setStatus("Обрезка: ширина и высота должны быть больше нуля.", "warn");
      syncCropInputs(); drawSource();
      return;
    }
    state.crop = rect.full ? null : { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    syncCropInputs(); drawSource(); schedulePreview();
    setStatus(state.crop ? ("Обрезка: " + state.crop.w + "×" + state.crop.h + " из (" + state.crop.x + ", " + state.crop.y + ").") : "Обрезка сброшена: всё изображение.", "ok");
  }

  function resetCrop() {
    var item = activeItem();
    if (!item) return;
    state.crop = null;
    syncCropInputs(); drawSource(); schedulePreview();
    setStatus("Обрезка сброшена: всё изображение.", "ok");
  }

  function pickColor(item, x, y) {
    var t = document.createElement("canvas"); t.width = 1; t.height = 1;
    var tx = t.getContext("2d", { willReadFrequently: true });
    tx.drawImage(item.img, -x, -y);
    var d = tx.getImageData(0, 0, 1, 1).data;
    var hex = Core.rgbToHex({ r: d[0], g: d[1], b: d[2] });
    state.bg.color = hex;
    $("bg-color").value = hex;
    $("bg-hex").textContent = hex;
    state.pipette = false;
    if (state.format === "jpeg") {
      setStatus("Цвет фона: " + hex + ". JPEG не поддерживает прозрачность — переключите формат на PNG или WebP и включите удаление фона.", "warn");
    } else {
      state.bg.enabled = true;
      $("bg-enable").checked = true;
      setStatus("Цвет фона: " + hex + " — удаление фона включено.", "ok");
    }
    updateButtons();
    schedulePreview();
  }

  function bindSourceEvents() {
    var canvas = $("source-canvas");
    canvas.addEventListener("pointerdown", function (ev) {
      var item = activeItem();
      if (!item) return;
      ev.preventDefault();
      var p = srcPoint(ev);
      if (state.pipette) {
        pickColor(item, Math.min(item.width - 1, Math.floor(p.x)), Math.min(item.height - 1, Math.floor(p.y)));
        return;
      }
      state.drag = { x0: p.x, y0: p.y, moved: false, id: ev.pointerId };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    });
    canvas.addEventListener("pointermove", function (ev) {
      var item = activeItem();
      if (!item || !state.drag || state.drag.id !== ev.pointerId) return;
      var p = srcPoint(ev);
      var d = state.drag;
      var dx = p.x - d.x0, dy = p.y - d.y0;
      if (!d.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      d.moved = true;
      var x = Math.floor(Math.min(d.x0, p.x)), y = Math.floor(Math.min(d.y0, p.y));
      var w = Math.round(Math.abs(dx)), h = Math.round(Math.abs(dy));
      if (w < 4 || h < 4) return;
      var rect = Core.cropSource(item.width, item.height, { x: x, y: y, w: w, h: h });
      if (!rect) return;
      state.crop = rect.full ? null : { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
      syncCropInputs(); drawSource(); schedulePreview();
    });
    function endDrag(ev) {
      if (!state.drag) return;
      var d = state.drag; state.drag = null;
      try { canvas.releasePointerCapture(d.id); } catch (e) { /* ignore */ }
      if (ev.type === "pointerup" && d.moved) {
        var c = state.crop;
        if (c) setStatus("Выделена область: " + c.w + "×" + c.h + " (" + c.x + ", " + c.y + ").", "ok");
        else setStatus("Обрезка не выбрана: всё изображение.", "ok");
      }
    }
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
  }

  /* ---------- коллаж ---------- */
  function resetCollageUI() {
    var cc = $("collage-canvas");
    cc.hidden = true; cc.width = 0; cc.height = 0;
    var empty = $("collage-empty");
    empty.textContent = COLLAGE_EMPTY_DEFAULT;
    empty.hidden = false;
    $("collage-info").textContent = "";
  }

  function drawCollage(canvas, opts) {
    var items = state.items;
    var layout = Core.collageLayout(items.length, opts.cols, opts.cell, opts.cell, opts.gap);
    canvas.width = layout.width; canvas.height = layout.height;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = opts.bg || "#ffffff";
    ctx.fillRect(0, 0, layout.width, layout.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    for (var i = 0; i < items.length; i++) {
      var it = items[i], cell = layout.cells[i];
      var r = Core.containRect(it.width, it.height, cell.w, cell.h);
      ctx.drawImage(it.img, cell.x + r.x, cell.y + r.y, r.w, r.h);
    }
    return layout;
  }

  function scheduleCollage() {
    clearTimeout(state.collageTimer);
    state.collageTimer = setTimeout(renderCollagePreview, 90);
  }

  function renderCollagePreview() {
    var token = ++state.tokens.collage;
    if (!state.items.length) { state.collageLayout = null; resetCollageUI(); return; }
    var layout = Core.collageLayout(state.items.length, state.collage.cols, state.collage.cell, state.collage.cell, state.collage.gap);
    if (layout.width * layout.height > MAX_COLLAGE_AREA) {
      state.collageLayout = null;
      state.tokens.collage++;
      var cc = $("collage-canvas"); cc.hidden = true; cc.width = 0; cc.height = 0;
      $("collage-empty").hidden = false;
      $("collage-empty").textContent = "Коллаж получится слишком большим (" + layout.width + "×" + layout.height + " px). Уменьшите размер ячейки или число колонок.";
      $("collage-info").textContent = "";
      return;
    }
    var canvas = $("collage-canvas");
    drawCollage(canvas, state.collage);
    if (token !== state.tokens.collage) return;
    state.collageLayout = layout;
    var empty = $("collage-empty");
    if (empty.textContent !== COLLAGE_EMPTY_DEFAULT) empty.textContent = COLLAGE_EMPTY_DEFAULT;
    canvas.hidden = false; empty.hidden = true;
    $("collage-info").textContent = "Коллаж: " + layout.cols + "×" + layout.rows + " ячеек · " + layout.width + "×" + layout.height + " px · фото: " + state.items.length;
  }

  function readCollageSettings(normalize) {
    var cols = parseInt($("collage-cols").value, 10);
    var cell = parseInt($("collage-cell").value, 10);
    var gap = parseInt($("collage-gap").value, 10);
    state.collage.cols = isFinite(cols) ? clamp(cols, 1, 12) : 2;
    state.collage.cell = isFinite(cell) ? clamp(cell, 40, 1000) : 400;
    state.collage.gap = isFinite(gap) ? clamp(gap, 0, 200) : 12;
    state.collage.bg = $("collage-bg").value || "#ffffff";
    if (normalize) {
      var maxCols = Math.max(1, Math.min(12, state.items.length || 1));
      $("collage-cols").value = String(Math.min(state.collage.cols, maxCols));
      $("collage-cell").value = String(state.collage.cell);
      $("collage-gap").value = String(state.collage.gap);
    }
    scheduleCollage();
  }

  /* ---------- скачивание ---------- */
  function triggerDownload(blob, name) {
    var a = $("dl-img");
    var url = URL.createObjectURL(blob);
    state.blobUrls.push(url);
    a.href = url; a.download = name;
    a.click();
    if (state.blobUrls.length > 60) {
      var old = state.blobUrls.shift();
      URL.revokeObjectURL(old);
    }
  }

  async function downloadOne() {
    var item = activeItem();
    if (!item) { setStatus("Выберите изображение в очереди.", "warn"); return; }
    try {
      var res = await processItem(item, state);
      var name = Core.targetName(item.name, state.format);
      triggerDownload(res.blob, name);
      setStatus("Скачано: " + name + " (" + Core.formatBytes(res.blob.size) + ").", "ok");
    } catch (e) {
      setStatus("Не удалось обработать: " + item.name + ".", "error");
    }
  }

  async function downloadAll() {
    if (state.mode === "collage") { downloadCollage(); return; }
    if (!state.items.length) return;
    var names = [], failed = [];
    var items = state.items.slice();
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      try {
        var res = await processItem(item, state);
        var name = Core.targetName(item.name, state.format);
        triggerDownload(res.blob, name);
        names.push(name);
      } catch (e) { failed.push(item.name); }
      if (i < items.length - 1) await delay(300);
    }
    if (failed.length) {
      setStatus("Не удалось обработать: " + failed.join(", ") + "." + (names.length ? " Скачано файлов: " + names.length + "." : ""), "error");
      return;
    }
    var shown = names.slice(0, 5).join(", ") + (names.length > 5 ? " и ещё " + (names.length - 5) : "");
    setStatus("Скачано файлов: " + names.length + ": " + shown + ".", "ok");
  }

  function downloadCollage() {
    if (!state.items.length) { setStatus("Добавьте изображения для коллажа.", "warn"); return; }
    var layout = Core.collageLayout(state.items.length, state.collage.cols, state.collage.cell, state.collage.cell, state.collage.gap);
    if (layout.width * layout.height > MAX_COLLAGE_AREA) {
      setStatus("Коллаж получится слишком большим (" + layout.width + "×" + layout.height + " px). Уменьшите размер ячейки или число колонок.", "warn");
      return;
    }
    var canvas = document.createElement("canvas");
    drawCollage(canvas, state.collage);
    var fmt = Core.FORMATS[state.format] || Core.FORMATS.jpeg;
    var q = state.format === "png" ? undefined : state.quality;
    var name = Core.targetName("collage", state.format);
    canvas.toBlob(function (blob) {
      if (!blob) { setStatus("Не удалось собрать коллаж.", "error"); return; }
      triggerDownload(blob, name);
      setStatus("Скачано: " + name + " (" + Core.formatBytes(blob.size) + ", " + layout.width + "×" + layout.height + ").", "ok");
    }, fmt.mime, q);
  }

  /* ---------- пример ---------- */
  function makeSampleBlob(w, h, draw) {
    var c = document.createElement("canvas"); c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    return new Promise(function (resolve) { c.toBlob(function (b) { resolve(b); }, "image/png"); });
  }

  async function addSample() {
    var b1 = await makeSampleBlob(1200, 800, function (x, w, h) {
      var g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#7fb8ff"); g.addColorStop(1, "#dff1ff");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = "#ffd166"; x.beginPath(); x.arc(w - 190, 150, 78, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#3fa66b"; x.beginPath(); x.ellipse(330, 760, 520, 230, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#2c8a57"; x.beginPath(); x.ellipse(880, 790, 480, 200, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "rgba(0, 0, 0, .55)"; x.font = "700 44px Segoe UI, Arial, sans-serif";
      x.fillText("Пример: пейзаж 1200×800", 40, 80);
    });
    var b2 = await makeSampleBlob(600, 600, function (x, w, h) {
      x.fillStyle = "#ffffff"; x.fillRect(0, 0, w, h);
      x.fillStyle = "#e85d3f"; x.beginPath(); x.arc(300, 300, 190, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#ffffff"; x.font = "700 46px Segoe UI, Arial, sans-serif"; x.textAlign = "center";
      x.fillText("Фон #ffffff", 300, 315);
    });
    await addFiles([
      new File([b1], "пример-пейзаж.png", { type: "image/png" }),
      new File([b2], "пример-фон.png", { type: "image/png" })
    ]);
  }

  /* ---------- события ---------- */
  function setMode(mode) {
    state.mode = mode;
    $("panel-process").hidden = mode !== "process";
    $("panel-collage").hidden = mode !== "collage";
    $("tab-process").classList.toggle("is-active", mode === "process");
    $("tab-collage").classList.toggle("is-active", mode === "collage");
    $("tab-process").setAttribute("aria-selected", mode === "process" ? "true" : "false");
    $("tab-collage").setAttribute("aria-selected", mode === "collage" ? "true" : "false");
    updateButtons();
    if (mode === "collage") renderCollagePreview(); else schedulePreview();
  }

  function hasFiles(ev) {
    var dt = ev.dataTransfer;
    if (!dt) return false;
    if (dt.types && Array.prototype.indexOf.call(dt.types, "Files") !== -1) return true;
    return !!(dt.files && dt.files.length);
  }

  function bindEvents() {
    $("btn-open").addEventListener("click", function () { $("file-input").click(); });
    $("file-input").addEventListener("change", function () {
      if (this.files && this.files.length) addFiles(this.files);
      this.value = "";
    });
    $("btn-sample").addEventListener("click", function () { addSample(); });
    $("btn-clear").addEventListener("click", clearAll);

    $("format-select").addEventListener("change", function () {
      state.format = this.value;
      if (state.format === "jpeg" && state.bg.enabled) {
        state.bg.enabled = false; $("bg-enable").checked = false;
        setStatus("JPEG не поддерживает прозрачность — удаление фона отключено. Выберите PNG или WebP.", "warn");
      } else {
        setStatus("Формат результата: " + fmtLabel() + ".", "ok");
      }
      updateButtons();
      schedulePreview();
      if (state.mode === "collage") scheduleCollage();
    });
    $("quality-range").addEventListener("input", function () {
      var v = parseInt(this.value, 10);
      if (!isFinite(v)) v = 80;
      state.quality = clamp(v, 10, 100) / 100;
      $("quality-out").textContent = Math.round(state.quality * 100) + "%";
      schedulePreview();
      if (state.mode === "collage") scheduleCollage();
    });

    function onMaxInput() {
      var w = parseInt($("max-w").value, 10), h = parseInt($("max-h").value, 10);
      state.maxW = isFinite(w) && w > 0 ? Math.min(MAX_DIM, w) : 0;
      state.maxH = isFinite(h) && h > 0 ? Math.min(MAX_DIM, h) : 0;
      schedulePreview();
    }
    $("max-w").addEventListener("input", onMaxInput);
    $("max-h").addEventListener("input", onMaxInput);
    $("max-w").addEventListener("change", function () { $("max-w").value = state.maxW > 0 ? String(state.maxW) : ""; $("max-h").value = state.maxH > 0 ? String(state.maxH) : ""; onMaxInput(); });
    $("max-h").addEventListener("change", function () { $("max-w").value = state.maxW > 0 ? String(state.maxW) : ""; $("max-h").value = state.maxH > 0 ? String(state.maxH) : ""; onMaxInput(); });
    $("allow-upscale").addEventListener("change", function () { state.allowUpscale = this.checked; schedulePreview(); });

    function afterViewChange(msg) {
      $("btn-flip-h").setAttribute("aria-pressed", state.flipH ? "true" : "false");
      $("btn-flip-v").setAttribute("aria-pressed", state.flipV ? "true" : "false");
      setStatus(msg, "ok");
      schedulePreview();
    }
    $("btn-rot-l").addEventListener("click", function () { state.rotate = (state.rotate + 270) % 360; afterViewChange("Поворот: " + state.rotate + "°."); });
    $("btn-rot-r").addEventListener("click", function () { state.rotate = (state.rotate + 90) % 360; afterViewChange("Поворот: " + state.rotate + "°."); });
    $("btn-flip-h").addEventListener("click", function () { state.flipH = !state.flipH; afterViewChange("Отражение по горизонтали: " + (state.flipH ? "вкл" : "выкл") + "."); });
    $("btn-flip-v").addEventListener("click", function () { state.flipV = !state.flipV; afterViewChange("Отражение по вертикали: " + (state.flipV ? "вкл" : "выкл") + "."); });
    $("btn-reset-view").addEventListener("click", function () {
      state.rotate = 0; state.flipH = false; state.flipV = false;
      afterViewChange("Поворот и отражение сброшены.");
    });

    $("bg-enable").addEventListener("change", function () {
      if (state.format === "jpeg") { this.checked = false; setStatus("JPEG не поддерживает прозрачность — выберите PNG или WebP.", "warn"); return; }
      state.bg.enabled = this.checked;
      updateButtons();
      setStatus(state.bg.enabled ? "Удаление фона включено: " + state.bg.color + ", допуск " + state.bg.tolerance + "%." : "Удаление фона выключено.", "ok");
      schedulePreview();
    });
    function onBgColor() {
      state.bg.color = this.value;
      $("bg-hex").textContent = this.value;
      schedulePreview();
    }
    $("bg-color").addEventListener("input", onBgColor);
    $("bg-color").addEventListener("change", onBgColor);
    $("bg-tol").addEventListener("input", function () {
      var v = parseInt(this.value, 10);
      state.bg.tolerance = isFinite(v) ? clamp(v, 0, 100) : 0;
      $("bg-tol-out").textContent = state.bg.tolerance + "%";
      schedulePreview();
    });
    $("bg-edges").addEventListener("change", function () { state.bg.edgesOnly = this.checked; schedulePreview(); });

    ["crop-x", "crop-y", "crop-w", "crop-h"].forEach(function (id) {
      $(id).addEventListener("change", applyCropFromInputs);
    });
    $("btn-crop-reset").addEventListener("click", resetCrop);
    $("btn-pick").addEventListener("click", function () {
      if (!activeItem()) return;
      state.pipette = !state.pipette;
      updateButtons();
      setStatus(state.pipette ? "Пипетка: кликните по исходнику, чтобы взять цвет фона." : "Пипетка выключена.", state.pipette ? "ok" : "");
    });
    bindSourceEvents();

    $("tab-process").addEventListener("click", function () { setMode("process"); });
    $("tab-collage").addEventListener("click", function () { setMode("collage"); });

    ["collage-cols", "collage-cell", "collage-gap"].forEach(function (id) {
      $(id).addEventListener("input", function () { readCollageSettings(false); });
      $(id).addEventListener("change", function () { readCollageSettings(true); });
    });
    $("collage-bg").addEventListener("input", function () { readCollageSettings(false); });
    $("collage-bg").addEventListener("change", function () { readCollageSettings(false); });

    $("btn-download-one").addEventListener("click", downloadOne);
    $("btn-download-all").addEventListener("click", downloadAll);

    var dragDepth = 0;
    document.addEventListener("dragenter", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault(); dragDepth++;
      $("tool").classList.add("is-drag");
    });
    document.addEventListener("dragover", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    });
    document.addEventListener("dragleave", function (ev) {
      if (!hasFiles(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $("tool").classList.remove("is-drag");
    });
    document.addEventListener("drop", function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth = 0;
      $("tool").classList.remove("is-drag");
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) addFiles(files);
    });

    window.addEventListener("beforeunload", function () {
      state.items.forEach(function (it) { if (it.url) URL.revokeObjectURL(it.url); });
      state.blobUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    });
  }

  function init() {
    bindEvents();
    renderQueue();
    renderSource();
    updateButtons();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
