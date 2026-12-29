/* Комбайн изображений — ядро без DOM (UMD: Node + браузер).
   Размеры и форматы, геометрия обрезки/поворота, удаление фона по цвету,
   раскладка коллажа. Всё считается локально. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ImageToolboxCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var FORMATS = {
    jpeg: { mime: "image/jpeg", ext: "jpg", label: "JPEG", alpha: false },
    webp: { mime: "image/webp", ext: "webp", label: "WebP", alpha: true },
    png: { mime: "image/png", ext: "png", label: "PNG", alpha: true }
  };
  var MAX_DIST = Math.sqrt(3) * 255; // ~441.67
  var SUPPORTED_EXT = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!isFinite(n) || n <= 0) return "0 Б";
    if (n < 1024) return Math.round(n) + " Б";
    var kb = n / 1024;
    if (kb < 1024) return (kb >= 100 ? String(Math.round(kb)) : kb.toFixed(1).replace(".", ",")) + " КБ";
    var mb = kb / 1024;
    if (mb < 1024) return (mb >= 100 ? String(Math.round(mb)) : mb.toFixed(1).replace(".", ",")) + " МБ";
    var gb = mb / 1024;
    return (gb >= 100 ? String(Math.round(gb)) : gb.toFixed(1).replace(".", ",")) + " ГБ";
  }

  function extOf(name) {
    var s = String(name || "");
    var dot = s.lastIndexOf(".");
    return dot > 0 ? s.slice(dot + 1).toLowerCase() : "";
  }

  function baseName(name) {
    var s = String(name || "").replace(/^.*[\\\/]/, "");
    var dot = s.lastIndexOf(".");
    return dot > 0 ? s.slice(0, dot) : s;
  }

  function isSupportedImage(name) {
    return SUPPORTED_EXT.test(String(name || ""));
  }

  function targetName(name, format, suffix) {
    var f = FORMATS[format] || FORMATS.jpeg;
    var base = baseName(name) || "image";
    return base + (suffix == null ? "-out" : suffix) + "." + f.ext;
  }

  function fitDimensions(w, h, maxW, maxH, allowUpscale) {
    w = Number(w); h = Number(h);
    if (!(w > 0) || !(h > 0)) return { width: 0, height: 0, scaled: false };
    var mw = Number(maxW) > 0 ? Number(maxW) : 0;
    var mh = Number(maxH) > 0 ? Number(maxH) : 0;
    if (!mw && !mh) return { width: Math.round(w), height: Math.round(h), scaled: false };
    var scale = Infinity;
    if (mw) scale = Math.min(scale, mw / w);
    if (mh) scale = Math.min(scale, mh / h);
    if (!allowUpscale) scale = Math.min(scale, 1);
    if (!isFinite(scale) || scale <= 0) return { width: Math.round(w), height: Math.round(h), scaled: false };
    var nw = Math.max(1, Math.round(w * scale));
    var nh = Math.max(1, Math.round(h * scale));
    if (nw === Math.round(w) && nh === Math.round(h)) return { width: nw, height: nh, scaled: false };
    return { width: nw, height: nh, scaled: true };
  }

  function rotateDims(w, h, rot) {
    var r = ((Math.round(Number(rot) || 0) % 360) + 360) % 360;
    return r % 180 === 90 ? { width: h, height: w, rot: r } : { width: w, height: h, rot: r };
  }

  function cropSource(w, h, crop) {
    w = Math.round(Number(w) || 0); h = Math.round(Number(h) || 0);
    if (!(w > 0) || !(h > 0)) return null;
    if (!crop) return { x: 0, y: 0, w: w, h: h, full: true };
    var cw = Math.round(Number(crop.w) || 0);
    var ch = Math.round(Number(crop.h) || 0);
    if (!(cw > 0) || !(ch > 0)) return null;
    var x = clamp(Math.round(Number(crop.x) || 0), 0, w - 1);
    var y = clamp(Math.round(Number(crop.y) || 0), 0, h - 1);
    var rw = Math.min(cw, w - x);
    var rh = Math.min(ch, h - y);
    if (!(rw > 0) || !(rh > 0)) return null;
    return { x: x, y: y, w: rw, h: rh, full: x === 0 && y === 0 && rw === w && rh === h };
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return null;
    var s = m[1];
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
  }

  function rgbToHex(c) {
    function h(v) { var s = clamp(Math.round(Number(v) || 0), 0, 255).toString(16); return s.length < 2 ? "0" + s : s; }
    return "#" + h(c && c.r) + h(c && c.g) + h(c && c.b);
  }

  function colorDistance(r1, g1, b1, r2, g2, b2) {
    var dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function toleranceDistance(tolerance) {
    var t = clamp(Number(tolerance) || 0, 0, 100);
    return t / 100 * MAX_DIST;
  }

  /* Удаление фона по цвету: data — RGBA-массив (Uint8ClampedArray),
     opts = { color: {r,g,b} | "#rrggbb", tolerance: 0..100, edgesOnly: bool }.
     edgesOnly — заливка от краёв кадра (связная область фона, не трогает похожий
     цвет внутри объекта). Возвращает число пикселей, ставших прозрачными. */
  function removeBackground(data, width, height, opts) {
    opts = opts || {};
    var color = opts.color;
    if (typeof color === "string") color = hexToRgb(color);
    if (!color) return 0;
    var w = Math.round(width), h = Math.round(height);
    if (!(w > 0) || !(h > 0) || !data || data.length < w * h * 4) return 0;
    var tr = Number(color.r) || 0, tg = Number(color.g) || 0, tb = Number(color.b) || 0;
    var thr = toleranceDistance(opts.tolerance);
    var total = w * h;
    var removed = 0;
    var i, p, dx, dy, dz, d;

    function match(idx) {
      var q = idx * 4;
      dx = data[q] - tr; dy = data[q + 1] - tg; dz = data[q + 2] - tb;
      d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      return d <= thr + 1e-9;
    }

    if (!opts.edgesOnly) {
      for (i = 0; i < total; i++) {
        p = i * 4;
        if (data[p + 3] === 0) continue;
        if (match(i)) { data[p + 3] = 0; removed++; }
      }
      return removed;
    }

    // visited: 0 — не в очереди, 1 — обработан, 2 — в очереди (каждый пиксель кладётся не более раза)
    var visited = new Uint8Array(total);
    var stack = new Int32Array(total);
    var sp = 0;
    function push(idx) {
      if (visited[idx] === 0) { visited[idx] = 2; stack[sp++] = idx; }
    }
    var x, y;
    for (x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (y = 1; y < h - 1; y++) { push(y * w); push(y * w + w - 1); }
    while (sp > 0) {
      i = stack[--sp];
      if (visited[i] === 1) continue;
      visited[i] = 1;
      p = i * 4;
      if (data[p + 3] === 0) {
        // уже прозрачный пиксель — только пропускаем заливку сквозь него
      } else if (match(i)) {
        data[p + 3] = 0; removed++;
      } else {
        continue;
      }
      x = i % w; y = (i - x) / w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (y > 0) push(i - w);
      if (y < h - 1) push(i + w);
    }
    return removed;
  }

  function containRect(sw, sh, dw, dh) {
    if (!(sw > 0) || !(sh > 0) || !(dw > 0) || !(dh > 0)) return { x: 0, y: 0, w: 0, h: 0 };
    var scale = Math.min(dw / sw, dh / sh);
    var w = Math.max(1, Math.round(sw * scale));
    var h = Math.max(1, Math.round(sh * scale));
    if (w > dw) w = dw;
    if (h > dh) h = dh;
    return { x: Math.round((dw - w) / 2), y: Math.round((dh - h) / 2), w: w, h: h };
  }

  function collageLayout(count, cols, cellW, cellH, gap) {
    count = Math.max(1, Math.floor(Number(count) || 1));
    var c = clamp(Math.floor(Number(cols) || 1), 1, count);
    var cw = Math.max(1, Math.round(Number(cellW) || 1));
    var ch = Math.max(1, Math.round(Number(cellH) || cw));
    var g = Math.max(0, Math.round(Number(gap) || 0));
    var rows = Math.ceil(count / c);
    var cells = [];
    for (var i = 0; i < count; i++) {
      var col = i % c, row = Math.floor(i / c);
      cells.push({ x: g + col * (cw + g), y: g + row * (ch + g), w: cw, h: ch });
    }
    return { cols: c, rows: rows, width: c * cw + (c + 1) * g, height: rows * ch + (rows + 1) * g, cellW: cw, cellH: ch, gap: g, cells: cells };
  }

  return {
    FORMATS: FORMATS,
    formatBytes: formatBytes,
    extOf: extOf,
    baseName: baseName,
    isSupportedImage: isSupportedImage,
    targetName: targetName,
    fitDimensions: fitDimensions,
    rotateDims: rotateDims,
    cropSource: cropSource,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    colorDistance: colorDistance,
    toleranceDistance: toleranceDistance,
    removeBackground: removeBackground,
    containRect: containRect,
    collageLayout: collageLayout
  };
});
