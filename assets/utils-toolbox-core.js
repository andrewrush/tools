/* Комбайн утилит — ядро без DOM (UMD: браузер и Node).
   JSON, регулярные выражения, Base64/URL, MD5 и Web Crypto, пароли,
   QR-код (байтовый режим, версии 1–10, ECC L/M/Q/H), цвета, Unix-время, IPv4/CIDR. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UtilsToolboxCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " Б";
    var units = ["КБ", "МБ", "ГБ"];
    var v = n;
    var i = -1;
    do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
    return (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toString().replace(".", ",") + " " + units[i];
  }

  /* ==================== JSON ==================== */
  function lineColAt(text, pos) {
    var line = 1, col = 1;
    for (var i = 0; i < pos && i < text.length; i++) {
      if (text.charAt(i) === "\n") { line++; col = 1; } else col++;
    }
    return { line: line, col: col };
  }

  function posOfLineCol(text, line, col) {
    var l = 1, i = 0;
    while (i < text.length && l < line) { if (text.charAt(i) === "\n") l++; i++; }
    return Math.min(text.length, i + Math.max(0, col - 1));
  }

  /* Сканер для поиска позиции первой синтаксической ошибки JSON */
  function scanJsonError(text) {
    var i = 0, n = text.length, depth = 0;
    function ws() { while (i < n) { var c = text.charAt(i); if (c === " " || c === "\t" || c === "\n" || c === "\r") i++; else break; } }
    function fail(msg) { return { ok: false, pos: i, error: msg }; }
    function scanString() {
      if (text.charAt(i) !== '"') return fail("Ожидается строка в кавычках");
      i++;
      while (i < n) {
        var c = text.charAt(i);
        if (c === '"') { i++; return null; }
        if (c === "\\") {
          var e = text.charAt(i + 1);
          if ("\"\\/bfnrt".indexOf(e) >= 0) { i += 2; continue; }
          if (e === "u") {
            if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) return fail("Неверная escape-последовательность \\u");
            i += 6; continue;
          }
          return fail("Неверная escape-последовательность");
        }
        if (c.charCodeAt(0) < 0x20) return fail("Неэкранированный управляющий символ в строке");
        i++;
      }
      return fail("Незакрытая строка");
    }
    function scanNumber() {
      var m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
      if (!m) return fail("Неверное число");
      i += m[0].length;
      return null;
    }
    function scanValue() {
      ws();
      if (i >= n) return fail("Неожиданный конец JSON");
      if (++depth > 4000) return fail("Слишком глубокая вложенность");
      var c = text.charAt(i), r = null;
      if (c === "{") r = scanObject();
      else if (c === "[") r = scanArray();
      else if (c === '"') r = scanString();
      else if (c === "-" || (c >= "0" && c <= "9")) r = scanNumber();
      else if (text.slice(i, i + 4) === "true") i += 4;
      else if (text.slice(i, i + 5) === "false") i += 5;
      else if (text.slice(i, i + 4) === "null") i += 4;
      else r = fail("Неожиданный символ «" + c + "»");
      depth--;
      return r;
    }
    function scanObject() {
      i++;
      ws();
      if (text.charAt(i) === "}") { i++; return null; }
      for (;;) {
        ws();
        if (i >= n) return fail("Неожиданный конец JSON внутри объекта");
        if (text.charAt(i) !== '"') return fail("Ожидается имя свойства в кавычках");
        var r = scanString();
        if (r) return r;
        ws();
        if (text.charAt(i) !== ":") return fail("Ожидается «:» после имени свойства");
        i++;
        r = scanValue();
        if (r) return r;
        ws();
        var c = text.charAt(i);
        if (c === ",") { i++; continue; }
        if (c === "}") { i++; return null; }
        return fail("Ожидается «,» или «}»");
      }
    }
    function scanArray() {
      i++;
      ws();
      if (text.charAt(i) === "]") { i++; return null; }
      for (;;) {
        var r = scanValue();
        if (r) return r;
        ws();
        var c = text.charAt(i);
        if (c === ",") { i++; continue; }
        if (c === "]") { i++; return null; }
        return fail("Ожидается «,» или «]»");
      }
    }
    ws();
    if (i >= n) return fail("Пустой ввод");
    var res = scanValue();
    if (res) return res;
    ws();
    if (i < n) return fail("Лишние данные после значения");
    return null;
  }

  function jsonParse(text) {
    text = String(text == null ? "" : text);
    if (!text.trim()) return { ok: false, error: "Введите JSON", line: null, col: null };
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (e) {
      var msg = String(e && e.message || e);
      var pos = null, line = null, col = null;
      var m = msg.match(/position\s+(\d+)/i);
      if (m) pos = Number(m[1]);
      m = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
      if (m) { line = Number(m[1]); col = Number(m[2]); pos = posOfLineCol(text, line, col); }
      var scan = scanJsonError(text);
      if (scan && !scan.ok) {
        pos = scan.pos;
        msg = scan.error;
        var lc = lineColAt(text, pos);
        line = lc.line; col = lc.col;
      } else if (pos != null) {
        var lc2 = lineColAt(text, pos);
        line = lc2.line; col = lc2.col;
      }
      return { ok: false, error: msg, line: line, col: col, position: pos };
    }
  }

  function sortJsonValue(v) {
    if (Array.isArray(v)) return v.map(sortJsonValue);
    if (v && typeof v === "object") {
      var out = {};
      Object.keys(v).sort().forEach(function (k) { out[k] = sortJsonValue(v[k]); });
      return out;
    }
    return v;
  }

  function jsonStats(value) {
    var st = { keys: 0, objects: 0, arrays: 0, strings: 0, numbers: 0, booleans: 0, nulls: 0, depth: 0, nodes: 0 };
    function walk(v, d) {
      if (d > st.depth) st.depth = d;
      st.nodes++;
      if (v === null) { st.nulls++; return; }
      var t = typeof v;
      if (t === "string") { st.strings++; return; }
      if (t === "number") { st.numbers++; return; }
      if (t === "boolean") { st.booleans++; return; }
      if (Array.isArray(v)) { st.arrays++; v.forEach(function (x) { walk(x, d + 1); }); return; }
      if (t === "object") {
        st.objects++;
        var ks = Object.keys(v);
        st.keys += ks.length;
        ks.forEach(function (k) { walk(v[k], d + 1); });
      }
    }
    walk(value, 1);
    return st;
  }

  function formatJson(text, opts) {
    opts = opts || {};
    var r = jsonParse(text);
    if (!r.ok) return r;
    var indent = opts.indent === "\t" ? "\t" : opts.indent === 4 ? "    " : opts.indent === 0 ? "" : "  ";
    var val = opts.sortKeys ? sortJsonValue(r.value) : r.value;
    var output;
    try { output = JSON.stringify(val, null, indent); } catch (e) { return { ok: false, error: String(e.message || e) }; }
    if (output === undefined) output = "null";
    return { ok: true, output: output, stats: jsonStats(r.value), inputLength: String(text).length };
  }

  /* ==================== Регулярные выражения ==================== */
  function regexMatches(pattern, flags, text, limit) {
    if (!pattern) return { ok: false, error: "Введите шаблон" };
    flags = String(flags || "").replace(/[^gimsuy]/g, "");
    var re;
    try { re = new RegExp(pattern, flags); }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    var gFlags = flags.indexOf("g") >= 0 ? flags : flags + "g";
    var reG = new RegExp(pattern, gFlags);
    var max = limit || 5000;
    var matches = [], m, guard = 0, truncated = false;
    text = String(text == null ? "" : text);
    while ((m = reG.exec(text)) !== null) {
      if (matches.length >= max) { truncated = true; break; }
      matches.push({ index: m.index, length: m[0].length, value: m[0], groups: Array.prototype.slice.call(m, 1) });
      if (m[0].length === 0) reG.lastIndex++;
      if (++guard > max + text.length + 10) { truncated = true; break; }
    }
    return { ok: true, matches: matches, count: matches.length, truncated: truncated };
  }

  function regexReplace(pattern, flags, text, replacement) {
    var r = regexMatches(pattern, flags, text, 1);
    if (!r.ok) return r;
    flags = String(flags || "").replace(/[^gimsuy]/g, "");
    var re;
    try { re = new RegExp(pattern, flags); }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    var global = flags.indexOf("g") >= 0;
    var all = regexMatches(pattern, flags, text, 100000);
    var count = global ? (all.ok ? all.matches.length : 0) : (r.count ? 1 : 0);
    var output;
    try { output = String(text == null ? "" : text).replace(re, String(replacement == null ? "" : replacement)); }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
    return { ok: true, output: output, count: count };
  }

  /* ==================== Base64 и URL ==================== */
  function bytesToBase64(bytes) {
    var bin = "", chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    if (typeof btoa === "function") return btoa(bin);
    return Buffer.from(bytes).toString("base64");
  }

  function base64ToBytes(str) {
    var s = String(str == null ? "" : str).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    if (!s) return { ok: true, bytes: new Uint8Array(0) };
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return { ok: false, error: "Недопустимые символы Base64" };
    var rem = s.length % 4;
    if (rem === 1) return { ok: false, error: "Неверная длина строки Base64" };
    if (rem) s += "====".slice(rem);
    var bin;
    try {
      if (typeof atob === "function") bin = atob(s);
      else bin = Buffer.from(s, "base64").toString("binary");
    } catch (e) { return { ok: false, error: "Некорректная строка Base64" }; }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return { ok: true, bytes: out };
  }

  function utf8ToBase64(text) {
    return bytesToBase64(new TextEncoder().encode(String(text == null ? "" : text)));
  }

  function base64ToUtf8(b64) {
    var r = base64ToBytes(b64);
    if (!r.ok) return r;
    try {
      return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(r.bytes) };
    } catch (e) {
      return { ok: false, error: "Байты не являются корректным UTF-8" };
    }
  }

  function urlConvert(kind, text) {
    text = String(text == null ? "" : text);
    try {
      if (kind === "encode") return { ok: true, output: encodeURIComponent(text) };
      if (kind === "decode") return { ok: true, output: decodeURIComponent(text) };
      if (kind === "encode-uri") return { ok: true, output: encodeURI(text) };
      if (kind === "decode-uri") return { ok: true, output: decodeURI(text) };
      if (kind === "form-encode") return { ok: true, output: encodeURIComponent(text).replace(/%20/g, "+") };
      if (kind === "form-decode") return { ok: true, output: decodeURIComponent(text.replace(/\+/g, " ")) };
    } catch (e) {
      return { ok: false, error: "Некорректная последовательность %-кодирования" };
    }
    return { ok: false, error: "Неизвестный режим" };
  }

  /* ==================== MD5, SHA и хеши ==================== */
  var MD5_K = null, MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];

  function md5Bytes(bytes) {
    if (!MD5_K) {
      MD5_K = new Int32Array(64);
      for (var k = 0; k < 64; k++) MD5_K[k] = (Math.floor(Math.abs(Math.sin(k + 1)) * 4294967296)) | 0;
    }
    var len = bytes.length;
    var padLen = (((len + 8) >> 6) + 1) << 6;
    var padded = new Uint8Array(padLen);
    padded.set(bytes);
    padded[len] = 0x80;
    var bitLen = len * 8;
    var low = bitLen >>> 0;
    var high = Math.floor(bitLen / 4294967296) >>> 0;
    var dv = new DataView(padded.buffer);
    dv.setUint32(padLen - 8, low, true);
    dv.setUint32(padLen - 4, high, true);
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    var M = new Int32Array(16);
    for (var off = 0; off < padLen; off += 64) {
      for (var j = 0; j < 16; j++) M[j] = dv.getInt32(off + j * 4, true);
      var a = a0, b = b0, c = c0, d = d0;
      for (var i = 0; i < 64; i++) {
        var f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        var sum = (a + f + M[g] + MD5_K[i]) | 0;
        var s = MD5_S[i];
        var rot = (sum << s) | (sum >>> (32 - s));
        var tmp = d; d = c; c = b; b = (b + rot) | 0; a = tmp;
      }
      a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    }
    var out = new Uint8Array(16);
    var odv = new DataView(out.buffer);
    odv.setInt32(0, a0, true); odv.setInt32(4, b0, true); odv.setInt32(8, c0, true); odv.setInt32(12, d0, true);
    return out;
  }

  function bytesToHex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return s;
  }

  function md5Hex(bytes) { return bytesToHex(md5Bytes(bytes)); }

  function normalizeHashAlg(alg) {
    var key = String(alg || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (key === "MD5") return "MD5";
    if (key === "SHA1") return "SHA-1";
    if (key === "SHA256") return "SHA-256";
    if (key === "SHA384") return "SHA-384";
    if (key === "SHA512") return "SHA-512";
    return String(alg || "").toUpperCase();
  }
  function hashHex(alg, bytes) {
    var name = normalizeHashAlg(alg);
    if (name === "MD5") return Promise.resolve(md5Hex(bytes));
    var c = (typeof crypto !== "undefined" && crypto && crypto.subtle) ? crypto : null;
    if (!c) return Promise.reject(new Error("Web Crypto недоступен в этом браузере"));
    return c.subtle.digest(name, bytes).then(function (buf) { return bytesToHex(new Uint8Array(buf)); });
  }

  function hashText(alg, text) {
    return hashHex(alg, new TextEncoder().encode(String(text == null ? "" : text)));
  }

  /* ==================== Генератор паролей ==================== */
  var PW_CLASSES = {
    lower: "abcdefghijklmnopqrstuvwxyz",
    upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    digits: "0123456789",
    symbols: "!@#$%^&*()-_=+[]{};:,.?/|~"
  };
  var SIMILAR_CHARS = "0O1lI|`'\"";

  function defaultRng() {
    var c = typeof crypto !== "undefined" ? crypto : null;
    if (c && c.getRandomValues) {
      var a = new Uint32Array(1);
      c.getRandomValues(a);
      return a[0];
    }
    return Math.floor(Math.random() * 4294967296);
  }

  function randomInt(max, rng) {
    if (max <= 0) return 0;
    rng = rng || defaultRng;
    var limit = Math.floor(4294967296 / max) * max;
    var x;
    do { x = rng() >>> 0; } while (x >= limit);
    return x % max;
  }

  function passwordPool(opts) {
    opts = opts || {};
    var pool = "";
    ["lower", "upper", "digits", "symbols"].forEach(function (k) {
      if (!opts[k]) return;
      var chars = PW_CLASSES[k];
      if (opts.excludeSimilar) chars = chars.replace(/[0O1lI|`'"]/g, "");
      pool += chars;
    });
    return pool;
  }

  function passwordEntropy(opts) {
    var len = Math.max(0, Math.min(256, Number(opts && opts.length) || 0));
    var pool = passwordPool(opts).length;
    return pool > 0 ? len * Math.log2(pool) : 0;
  }

  function passwordStrength(entropy) {
    var e = Number(entropy) || 0;
    if (e < 40) return { level: 0, label: "Слабый" };
    if (e < 60) return { level: 1, label: "Средний" };
    if (e < 80) return { level: 2, label: "Надёжный" };
    if (e < 110) return { level: 3, label: "Очень надёжный" };
    return { level: 4, label: "Максимальный" };
  }

  function generatePassword(opts, rng) {
    opts = opts || {};
    rng = rng || defaultRng;
    var length = Math.max(1, Math.min(128, Math.floor(Number(opts.length) || 16)));
    var sets = [];
    ["lower", "upper", "digits", "symbols"].forEach(function (k) {
      if (!opts[k]) return;
      var chars = PW_CLASSES[k];
      if (opts.excludeSimilar) chars = chars.replace(/[0O1lI|`'"]/g, "");
      if (chars) sets.push(chars);
    });
    if (!sets.length) return { ok: false, error: "Выберите хотя бы один тип символов" };
    if (length < sets.length) return { ok: false, error: "Длина меньше числа выбранных наборов символов" };
    var pool = sets.join("");
    var chars = [];
    sets.forEach(function (set) { chars.push(set.charAt(randomInt(set.length, rng))); });
    while (chars.length < length) chars.push(pool.charAt(randomInt(pool.length, rng)));
    for (var i = chars.length - 1; i > 0; i--) {
      var j = randomInt(i + 1, rng);
      var t = chars[i]; chars[i] = chars[j]; chars[j] = t;
    }
    var password = chars.join("");
    var entropy = passwordEntropy(opts);
    var strength = passwordStrength(entropy);
    return { ok: true, password: password, entropy: Math.round(entropy * 10) / 10, poolSize: pool.length, strength: strength };
  }

  /* ==================== QR-код (байтовый режим, версии 1–10) ==================== */
  var QR_ECC_BITS = { L: 1, M: 0, Q: 3, H: 2 };
  var QR_RS = {
    1: { L: [[1, 26, 19]], M: [[1, 26, 16]], Q: [[1, 26, 13]], H: [[1, 26, 9]] },
    2: { L: [[1, 44, 34]], M: [[1, 44, 28]], Q: [[1, 44, 22]], H: [[1, 44, 16]] },
    3: { L: [[1, 70, 55]], M: [[1, 70, 44]], Q: [[2, 35, 17]], H: [[2, 35, 13]] },
    4: { L: [[1, 100, 80]], M: [[2, 50, 32]], Q: [[2, 50, 24]], H: [[4, 25, 9]] },
    5: { L: [[1, 134, 108]], M: [[2, 67, 43]], Q: [[2, 33, 15], [2, 34, 16]], H: [[2, 33, 11], [2, 34, 12]] },
    6: { L: [[2, 86, 68]], M: [[4, 43, 27]], Q: [[4, 43, 19]], H: [[4, 43, 15]] },
    7: { L: [[2, 98, 78]], M: [[4, 49, 31]], Q: [[2, 32, 14], [4, 33, 15]], H: [[4, 39, 13], [1, 40, 14]] },
    8: { L: [[2, 121, 97]], M: [[2, 60, 38], [2, 61, 39]], Q: [[4, 40, 18], [2, 41, 19]], H: [[4, 40, 14], [2, 41, 15]] },
    9: { L: [[2, 146, 116]], M: [[3, 58, 36], [2, 59, 37]], Q: [[4, 36, 16], [4, 37, 17]], H: [[4, 36, 12], [4, 37, 13]] },
    10: { L: [[2, 86, 68], [2, 87, 69]], M: [[4, 69, 43], [1, 70, 44]], Q: [[6, 43, 19], [2, 44, 20]], H: [[6, 43, 15], [2, 44, 16]] }
  };
  var QR_ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
  var GF_EXP = null, GF_LOG = null;

  function gfInit() {
    if (GF_EXP) return;
    GF_EXP = new Int32Array(512);
    GF_LOG = new Int32Array(256);
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    gfInit();
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecCount) {
    gfInit();
    var poly = [1];
    for (var i = 0; i < ecCount; i++) {
      var next = new Array(poly.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    var gen = rsGeneratorPoly(ecCount);
    var res = new Array(ecCount);
    for (var i = 0; i < ecCount; i++) res[i] = 0;
    for (var d = 0; d < data.length; d++) {
      var factor = data[d] ^ res[0];
      res.shift();
      res.push(0);
      if (factor !== 0) {
        for (var j = 0; j < ecCount; j++) res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  function qrBlocks(version, ecc) {
    var out = [];
    QR_RS[version][ecc].forEach(function (t) {
      for (var i = 0; i < t[0]; i++) out.push({ total: t[1], data: t[2], ec: t[1] - t[2] });
    });
    return out;
  }

  function qrDataCodewords(version, ecc) {
    return qrBlocks(version, ecc).reduce(function (s, b) { return s + b.data; }, 0);
  }

  function qrByteCapacity(version, ecc) {
    var bits = qrDataCodewords(version, ecc) * 8 - 4 - (version < 10 ? 8 : 16);
    return Math.max(0, Math.floor(bits / 8));
  }

  function bchDigit(n) {
    var d = 0;
    while (n !== 0) { d++; n >>>= 1; }
    return d;
  }

  function getBCHTypeInfo(data) {
    var G15 = 0x537, G15_MASK = 0x5412;
    var d = data << 10;
    while (bchDigit(d) - bchDigit(G15) >= 0) d ^= (G15 << (bchDigit(d) - bchDigit(G15)));
    return (((data << 10) | d) ^ G15_MASK) & 0x7FFF;
  }

  function getBCHTypeNumber(data) {
    var G18 = 0x1F25;
    var d = data << 12;
    while (bchDigit(d) - bchDigit(G18) >= 0) d ^= (G18 << (bchDigit(d) - bchDigit(G18)));
    return ((data << 12) | d) & 0x3FFFF;
  }

  function qrFormatBits(ecc, mask) {
    var data = ((QR_ECC_BITS[ecc] & 3) << 3) | (mask & 7);
    return getBCHTypeInfo(data);
  }

  function qrPlaceFormat(m, size, ecc, mask) {
    var bits = qrFormatBits(ecc, mask);
    for (var i = 0; i < 15; i++) {
      var bit = (bits >>> i) & 1, r, c;
      if (i < 6) { r = i; c = 8; }
      else if (i === 6) { r = 7; c = 8; }
      else if (i === 7) { r = 8; c = 8; }
      else if (i === 8) { r = 8; c = 7; }
      else { r = 8; c = 14 - i; }
      m[r * size + c] = bit;
      if (i < 8) { r = 8; c = size - 1 - i; }
      else { r = size - 15 + i; c = 8; }
      m[r * size + c] = bit;
    }
    m[(size - 8) * size + 8] = 1;
  }

  function qrMaskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  }

  function qrPenalty(mod, sz) {
    var p = 0, r, c, run, i;
    for (r = 0; r < sz; r++) {
      run = 1;
      for (c = 1; c < sz; c++) {
        if (mod[r * sz + c] === mod[r * sz + c - 1]) run++;
        else { if (run >= 5) p += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) p += 3 + (run - 5);
    }
    for (c = 0; c < sz; c++) {
      run = 1;
      for (r = 1; r < sz; r++) {
        if (mod[r * sz + c] === mod[(r - 1) * sz + c]) run++;
        else { if (run >= 5) p += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) p += 3 + (run - 5);
    }
    for (r = 0; r < sz - 1; r++) for (c = 0; c < sz - 1; c++) {
      var v = mod[r * sz + c];
      if (v === mod[r * sz + c + 1] && v === mod[(r + 1) * sz + c] && v === mod[(r + 1) * sz + c + 1]) p += 3;
    }
    if (sz >= 11) {
      var pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
      function hit(get, start) {
        var ok1 = true, ok2 = true;
        for (var k = 0; k < 11; k++) {
          var b = get(start + k);
          if (b !== pat1[k]) ok1 = false;
          if (b !== pat2[k]) ok2 = false;
        }
        return ok1 || ok2;
      }
      for (r = 0; r < sz; r++) {
        for (c = 0; c <= sz - 11; c++) {
          (function (row, col) { if (hit(function (k) { return mod[row * sz + col + k]; }, 0)) p += 40; })(r, c);
        }
      }
      for (c = 0; c < sz; c++) {
        for (r = 0; r <= sz - 11; r++) {
          (function (row, col) { if (hit(function (k) { return mod[(row + k) * sz + col]; }, 0)) p += 40; })(r, c);
        }
      }
    }
    var dark = 0, total = sz * sz;
    for (i = 0; i < total; i++) if (mod[i]) dark++;
    var k2 = Math.floor(Math.abs(dark * 100 / total - 50) / 5);
    p += k2 * 10;
    return p;
  }

  function qrBuild(version, ecc, allBits) {
    var size = version * 4 + 17;
    var base = new Uint8Array(size * size);
    var isFunc = new Uint8Array(size * size);
    function setF(r, c, dark) {
      base[r * size + c] = dark ? 1 : 0;
      isFunc[r * size + c] = 1;
    }
    function finder(r0, c0) {
      for (var r = -1; r <= 7; r++) for (var c = -1; c <= 7; c++) {
        var rr = r0 + r, cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        var dark;
        if (r < 0 || r > 6 || c < 0 || c > 6) dark = 0;
        else if (r === 0 || r === 6 || c === 0 || c === 6) dark = 1;
        else if (r >= 2 && r <= 4 && c >= 2 && c <= 4) dark = 1;
        else dark = 0;
        setF(rr, cc, dark);
      }
    }
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);
    var pos = QR_ALIGN[version], lastPos = pos.length - 1;
    for (var a = 0; a < pos.length; a++) for (var b = 0; b < pos.length; b++) {
      // шаблоны выравнивания не ставятся поверх трёх шаблонов поиска:
      // (первый, первый), (первый, последний) и (последний, первый)
      if ((a === 0 && b === 0) || (a === 0 && b === lastPos) || (a === lastPos && b === 0)) continue;
      var cr = pos[a], cc2 = pos[b];
      for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++) {
        setF(cr + dr, cc2 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }
    for (var i = 8; i <= size - 9; i++) {
      var darkT = (i % 2 === 0);
      if (!isFunc[6 * size + i]) setF(6, i, darkT);
      if (!isFunc[i * size + 6]) setF(i, 6, darkT);
    }
    setF(size - 8, 8, 1);
    for (var j = 0; j <= 8; j++) {
      if (!isFunc[8 * size + j]) setF(8, j, 0);
      if (!isFunc[j * size + 8]) setF(j, 8, 0);
    }
    for (var k = 0; k < 8; k++) {
      if (!isFunc[8 * size + (size - 1 - k)]) setF(8, size - 1 - k, 0);
      if (!isFunc[(size - 1 - k) * size + 8]) setF(size - 1 - k, 8, 0);
    }
    if (version >= 7) {
      var vinfo = getBCHTypeNumber(version);
      for (var vi = 0; vi < 18; vi++) {
        var vbit = (vinfo >>> vi) & 1;
        var vr = Math.floor(vi / 3), vc = size - 11 + (vi % 3);
        setF(vr, vc, vbit);
        setF(vc, vr, vbit);
      }
    }
    var bitIdx = 0, upward = true, totalBits = allBits.length;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col = 5;
      for (var s = 0; s < size; s++) {
        var row = upward ? size - 1 - s : s;
        for (var t2 = 0; t2 < 2; t2++) {
          var c2 = col - t2, idx = row * size + c2;
          if (isFunc[idx]) continue;
          base[idx] = bitIdx < totalBits ? allBits[bitIdx] : 0;
          bitIdx++;
        }
      }
      upward = !upward;
    }
    var best = null, bestPenalty = Infinity, bestMask = 0;
    for (var mask = 0; mask < 8; mask++) {
      var m = base.slice();
      for (var mr = 0; mr < size; mr++) for (var mc = 0; mc < size; mc++) {
        var mi = mr * size + mc;
        if (!isFunc[mi] && qrMaskBit(mask, mr, mc)) m[mi] ^= 1;
      }
      qrPlaceFormat(m, size, ecc, mask);
      var pen = qrPenalty(m, size);
      if (pen < bestPenalty) { bestPenalty = pen; best = m; bestMask = mask; }
    }
    return { size: size, modules: best, mask: bestMask, penalty: bestPenalty };
  }

  function qrEncode(text, ecc) {
    ecc = String(ecc || "M").toUpperCase();
    if (!QR_ECC_BITS.hasOwnProperty(ecc)) ecc = "M";
    if (typeof text !== "string") text = String(text == null ? "" : text);
    if (!text) return { ok: false, error: "Введите текст для QR-кода" };
    var bytes = new TextEncoder().encode(text);
    var version = 0;
    for (var v = 1; v <= 10; v++) {
      if (bytes.length <= qrByteCapacity(v, ecc)) { version = v; break; }
    }
    if (!version) {
      return { ok: false, error: "Текст слишком длинный для QR: " + bytes.length + " байт при максимуме " + qrByteCapacity(10, ecc) + " байт для уровня " + ecc + " (версии 1–10)" };
    }
    var countBits = version < 10 ? 8 : 16;
    var dataCw = qrDataCodewords(version, ecc);
    var bits = [];
    function put(val, len) { for (var q = len - 1; q >= 0; q--) bits.push((val >>> q) & 1); }
    put(4, 4);
    put(bytes.length, countBits);
    for (var bi = 0; bi < bytes.length; bi++) put(bytes[bi], 8);
    var capBits = dataCw * 8;
    for (var t = 0; t < 4 && bits.length < capBits; t++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    var pads = [0xEC, 0x11], pi = 0;
    while (bits.length < capBits) { put(pads[pi], 8); pi = 1 - pi; }
    var dataBytes = new Uint8Array(dataCw);
    for (var ci = 0; ci < dataCw; ci++) {
      var val = 0;
      for (var q2 = 0; q2 < 8; q2++) val = (val << 1) | bits[ci * 8 + q2];
      dataBytes[ci] = val;
    }
    var blocks = qrBlocks(version, ecc);
    var pos = 0, dataBlocks = [], ecBlocks = [], ecCount = blocks[0].ec;
    blocks.forEach(function (bl) {
      var db = dataBytes.slice(pos, pos + bl.data);
      pos += bl.data;
      dataBlocks.push(db);
      ecBlocks.push(rsEncode(db, bl.ec));
    });
    var codewords = [], maxData = 0, e;
    for (e = 0; e < dataBlocks.length; e++) if (dataBlocks[e].length > maxData) maxData = dataBlocks[e].length;
    for (var di = 0; di < maxData; di++) {
      for (var dbk = 0; dbk < dataBlocks.length; dbk++) if (di < dataBlocks[dbk].length) codewords.push(dataBlocks[dbk][di]);
    }
    for (e = 0; e < ecCount; e++) {
      for (var eck = 0; eck < ecBlocks.length; eck++) codewords.push(ecBlocks[eck][e]);
    }
    var allBits = new Uint8Array(codewords.length * 8);
    for (var cw = 0; cw < codewords.length; cw++) {
      for (var q3 = 0; q3 < 8; q3++) allBits[cw * 8 + q3] = (codewords[cw] >>> (7 - q3)) & 1;
    }
    var res = qrBuild(version, ecc, allBits);
    res.ok = true;
    res.version = version;
    res.ecc = ecc;
    res.text = text;
    res.byteLength = bytes.length;
    return res;
  }

  function escapeXml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function qrSvg(qr, opts) {
    if (!qr || !qr.modules) return "";
    opts = opts || {};
    var margin = opts.margin == null ? 4 : Math.max(0, opts.margin | 0);
    var scale = opts.scale || 8;
    var dark = opts.dark || "#000000", light = opts.light || "#ffffff";
    var size = qr.size + margin * 2;
    var path = "";
    for (var r = 0; r < qr.size; r++) for (var c = 0; c < qr.size; c++) {
      if (qr.modules[r * qr.size + c]) path += "M" + (c + margin) + "," + (r + margin) + "h1v1h-1z";
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size + '" width="' + (size * scale) + '" height="' + (size * scale) + '" shape-rendering="crispEdges" role="img" aria-label="QR-код">' +
      '<rect width="' + size + '" height="' + size + '" fill="' + escapeXml(light) + '"/>' +
      '<path d="' + path + '" fill="' + escapeXml(dark) + '"/></svg>';
  }

  /* ==================== Цвета ==================== */
  function clampNum(v, a, b) { v = Number(v); return isNaN(v) ? a : Math.max(a, Math.min(b, v)); }

  function hexToRgb(hex) {
    var h = String(hex == null ? "" : hex).trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }

  function rgbToHex(r, g, b) {
    function h(x) {
      x = clampNum(Math.round(Number(x)), 0, 255);
      return (x < 16 ? "0" : "") + x.toString(16);
    }
    return "#" + h(r) + h(g) + h(b);
  }

  function rgbToHsl(r, g, b) {
    r = clampNum(r, 0, 255) / 255; g = clampNum(g, 0, 255) / 255; b = clampNum(b, 0, 255) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, d = max - min, l = (max + min) / 2;
    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
  }

  function hue2rgb(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }

  function hslToRgb(h, s, l) {
    h = ((Number(h) || 0) % 360 + 360) % 360 / 360;
    s = clampNum(s, 0, 100) / 100;
    l = clampNum(l, 0, 100) / 100;
    if (s === 0) { var v = l * 255; return { r: v, g: v, b: v }; }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    return { r: hue2rgb(p, q, h + 1 / 3) * 255, g: hue2rgb(p, q, h) * 255, b: hue2rgb(p, q, h - 1 / 3) * 255 };
  }

  function rgbToHsv(r, g, b) {
    r = clampNum(r, 0, 255) / 255; g = clampNum(g, 0, 255) / 255; b = clampNum(b, 0, 255) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, h = 0;
    if (d !== 0) {
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s: max === 0 ? 0 : d / max * 100, v: max * 100 };
  }

  function hsvToRgb(h, s, v) {
    h = ((Number(h) || 0) % 360 + 360) % 360;
    s = clampNum(s, 0, 100) / 100;
    v = clampNum(v, 0, 100) / 100;
    var c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    var rr = 0, gg = 0, bb = 0;
    if (h < 60) { rr = c; gg = x; bb = 0; }
    else if (h < 120) { rr = x; gg = c; bb = 0; }
    else if (h < 180) { rr = 0; gg = c; bb = x; }
    else if (h < 240) { rr = 0; gg = x; bb = c; }
    else if (h < 300) { rr = x; gg = 0; bb = c; }
    else { rr = c; gg = 0; bb = x; }
    return { r: (rr + m) * 255, g: (gg + m) * 255, b: (bb + m) * 255 };
  }

  function rgbToCmyk(r, g, b) {
    r = clampNum(r, 0, 255) / 255; g = clampNum(g, 0, 255) / 255; b = clampNum(b, 0, 255) / 255;
    var k = 1 - Math.max(r, g, b);
    if (k === 1) return { c: 0, m: 0, y: 0, k: 100 };
    return { c: (1 - r - k) / (1 - k) * 100, m: (1 - g - k) / (1 - k) * 100, y: (1 - b - k) / (1 - k) * 100, k: k * 100 };
  }

  function parseColor(str) {
    var s = String(str == null ? "" : str).trim().toLowerCase();
    if (!s) return null;
    if (s.charAt(0) === "#" || /^[0-9a-f]{3}([0-9a-f]{3})?$/.test(s)) return hexToRgb(s);
    var m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
    if (m) return { r: clampNum(Number(m[1]), 0, 255), g: clampNum(Number(m[2]), 0, 255), b: clampNum(Number(m[3]), 0, 255) };
    m = s.match(/^hsla?\(\s*(-?[\d.]+)\s*(?:deg)?\s*[,\s]\s*([\d.]+)%?\s*[,\s]\s*([\d.]+)%?/);
    if (m) return hslToRgb(Number(m[1]), Number(m[2]), Number(m[3]));
    return null;
  }

  function mixColors(a, b, t) {
    var ca = parseColor(a), cb = parseColor(b);
    if (!ca || !cb) return null;
    t = clampNum(t, 0, 1);
    return rgbToHex(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
  }

  function relativeLuminance(c) {
    var rgb = typeof c === "string" ? parseColor(c) : c;
    if (!rgb) return null;
    function ch(v) {
      v = clampNum(v, 0, 255) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * ch(rgb.r) + 0.7152 * ch(rgb.g) + 0.0722 * ch(rgb.b);
  }

  function contrastRatio(a, b) {
    var l1 = relativeLuminance(a), l2 = relativeLuminance(b);
    if (l1 == null || l2 == null) return null;
    var hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function shadePalette(hex) {
    var rgb = hexToRgb(hex);
    if (!rgb) return [];
    var base = rgbToHex(rgb.r, rgb.g, rgb.b);
    var out = [];
    [0.8, 0.6, 0.4, 0.2].forEach(function (t) { out.push({ hex: mixColors(base, "#000000", t), label: "−" + Math.round(t * 100) + "%" }); });
    out.push({ hex: base, label: "0%" });
    [0.2, 0.4, 0.6, 0.8].forEach(function (t) { out.push({ hex: mixColors(base, "#ffffff", t), label: "+" + Math.round(t * 100) + "%" }); });
    return out;
  }

  function hslToHex(h, s, l) {
    var c = hslToRgb(h, s, l);
    return rgbToHex(c.r, c.g, c.b);
  }

  function colorHarmonies(hex) {
    var rgb = hexToRgb(hex);
    if (!rgb) return [];
    var hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
    function at(dh) { return hslToHex(hsl.h + dh, hsl.s, hsl.l); }
    return [
      { name: "Комплементарный", colors: [at(180)] },
      { name: "Аналоговые", colors: [at(-30), at(30)] },
      { name: "Триада", colors: [at(120), at(240)] },
      { name: "Раздельно-комплементарные", colors: [at(150), at(210)] }
    ];
  }

  function randomPalette(rng, count) {
    rng = rng || defaultRng;
    count = Math.max(2, Math.min(12, Math.floor(Number(count) || 6)));
    var start = randomInt(360, rng), step = 360 / count, out = [];
    for (var i = 0; i < count; i++) {
      var h = (start + i * step + randomInt(13, rng) - 6 + 360) % 360;
      var s = 52 + randomInt(26, rng);
      var l = 40 + randomInt(20, rng);
      out.push(hslToHex(h, s, l));
    }
    return out;
  }

  /* ==================== Unix-время и даты ==================== */
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function pad4(n) { n = Number(n); var neg = n < 0; var s = String(Math.abs(n)); while (s.length < 4) s = "0" + s; return (neg ? "-" : "") + s; }

  function parseTimeInput(input) {
    var s = String(input == null ? "" : input).trim();
    if (!s) return { ok: false, error: "Введите Unix-время или дату" };
    var m = s.match(/^(-?\d+)(?:\.(\d+))?$/);
    if (m) {
      var neg = m[1].charAt(0) === "-";
      var digits = (neg ? m[1].slice(1) : m[1]).length;
      var ms;
      if (digits >= 12 && digits <= 14 && !m[2]) {
        ms = Number(m[1]);
        if (!isFinite(ms)) return { ok: false, error: "Слишком большое число" };
        var d1 = new Date(ms);
        if (isNaN(d1.getTime())) return { ok: false, error: "Дата вне допустимого диапазона" };
        return { ok: true, ms: ms, kind: "ms", date: d1 };
      }
      if (digits <= 11) {
        ms = Math.round(Number(s) * 1000);
        if (!isFinite(ms)) return { ok: false, error: "Слишком большое число" };
        var d2 = new Date(ms);
        if (isNaN(d2.getTime())) return { ok: false, error: "Дата вне допустимого диапазона" };
        return { ok: true, ms: ms, kind: "sec", date: d2 };
      }
      return { ok: false, error: "Слишком много цифр: укажите секунды (до 11 цифр) или миллисекунды (12–14 цифр)" };
    }
    var parsed = Date.parse(s);
    if (isNaN(parsed)) return { ok: false, error: "Не удалось распознать дату или Unix-время" };
    var d3 = new Date(parsed);
    if (isNaN(d3.getTime())) return { ok: false, error: "Дата вне допустимого диапазона" };
    return { ok: true, ms: parsed, kind: "date", date: d3 };
  }

  function dateTimeLocalValue(ms) {
    var d = new Date(ms);
    if (isNaN(d.getTime())) return "";
    return pad4(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }

  function isoWeekUTC(d) {
    var t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    var day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    var ys = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil((((t - ys) / 86400000) + 1) / 7);
  }

  function unixInfo(ms) {
    var d = new Date(ms);
    if (isNaN(d.getTime())) return null;
    var iso = d.toISOString();
    var y = d.getUTCFullYear();
    var leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    var cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    var month = d.getUTCMonth();
    var dayOfYear = cum[month] + d.getUTCDate() + ((month > 1 && leap) ? 1 : 0);
    var weekdays = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
    var local = pad4(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
    var off = -d.getTimezoneOffset();
    var sign = off >= 0 ? "+" : "-";
    var ao = Math.abs(off);
    return {
      ms: ms, sec: Math.floor(ms / 1000), iso: iso, utc: iso.slice(0, 10) + " " + iso.slice(11, 19) + " UTC",
      local: local, localOffset: "UTC" + sign + pad2(Math.floor(ao / 60)) + ":" + pad2(ao % 60),
      weekday: weekdays[d.getUTCDay()], dayOfYear: dayOfYear, week: isoWeekUTC(d),
      quarter: Math.floor(month / 3) + 1, year: y, leap: leap, dateTimeLocal: dateTimeLocalValue(ms)
    };
  }

  /* ==================== IPv4 и CIDR ==================== */
  function parseIpv4(s) {
    var m = String(s == null ? "" : s).trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return null;
    var parts = [];
    for (var i = 1; i <= 4; i++) {
      var v = Number(m[i]);
      if (!isFinite(v) || v < 0 || v > 255) return null;
      parts.push(v);
    }
    return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  }

  function ipv4ToStr(n) {
    n = n >>> 0;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  }

  function ipv4ToBinary(n) {
    n = n >>> 0;
    var out = [];
    for (var i = 3; i >= 0; i--) {
      var b = (n >>> (i * 8)) & 255, s = "";
      for (var j = 7; j >= 0; j--) s += (b >>> j) & 1;
      out.push(s);
    }
    return out.join(".");
  }

  function prefixFromMask(str) {
    var n = parseIpv4(str);
    if (n === null) return null;
    var ones = 0, zeroSeen = false;
    for (var i = 31; i >= 0; i--) {
      var b = (n >>> i) & 1;
      if (b) { if (zeroSeen) return null; ones++; } else zeroSeen = true;
    }
    return ones;
  }

  function parsePrefixPart(part) {
    part = String(part).trim();
    if (/^\d+$/.test(part)) {
      var p = Number(part);
      return p >= 0 && p <= 32 ? { ok: true, prefix: p } : { ok: false, error: "Префикс должен быть от 0 до 32" };
    }
    var m = prefixFromMask(part);
    return m === null ? { ok: false, error: "Некорректная маска подсети" } : { ok: true, prefix: m };
  }

  function cidrInfo(input) {
    var s = String(input == null ? "" : input).trim();
    if (!s) return { ok: false, error: "Введите адрес и маску, например 192.168.1.10/24" };
    var ipPart = s, prefix = 32;
    if (s.indexOf("/") >= 0) {
      var parts = s.split("/");
      if (parts.length !== 2) return { ok: false, error: "Ожидается формат адрес/префикс" };
      ipPart = parts[0].trim();
      var pr = parsePrefixPart(parts[1]);
      if (!pr.ok) return pr;
      prefix = pr.prefix;
    } else if (/\s/.test(s)) {
      var sp = s.split(/\s+/);
      if (sp.length !== 2) return { ok: false, error: "Ожидается формат адрес/префикс" };
      ipPart = sp[0];
      var pr2 = parsePrefixPart(sp[1]);
      if (!pr2.ok) return pr2;
      prefix = pr2.prefix;
    }
    var ipInt = parseIpv4(ipPart);
    if (ipInt === null) return { ok: false, error: "Некорректный IPv4-адрес" };
    var maskInt = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    var wildcardInt = (~maskInt) >>> 0;
    var networkInt = (ipInt & maskInt) >>> 0;
    var broadcastInt = (networkInt | wildcardInt) >>> 0;
    var total = Math.pow(2, 32 - prefix);
    var usable, firstInt, lastInt;
    if (prefix === 32) { usable = 1; firstInt = networkInt; lastInt = networkInt; }
    else if (prefix === 31) { usable = 2; firstInt = networkInt; lastInt = broadcastInt; }
    else { usable = total - 2; firstInt = networkInt + 1; lastInt = broadcastInt - 1; }
    var firstOctet = (ipInt >>> 24) & 255;
    var ipClass = firstOctet < 128 ? "A" : firstOctet < 192 ? "B" : firstOctet < 224 ? "C" : firstOctet < 240 ? "D (многоадресная)" : "E (резерв)";
    return {
      ok: true, ip: ipv4ToStr(ipInt), ipInt: ipInt, prefix: prefix, mask: ipv4ToStr(maskInt), wildcard: ipv4ToStr(wildcardInt),
      network: ipv4ToStr(networkInt), broadcast: ipv4ToStr(broadcastInt), firstHost: ipv4ToStr(firstInt), lastHost: ipv4ToStr(lastInt),
      total: total, usable: usable, maskInt: maskInt, networkInt: networkInt, broadcastInt: broadcastInt,
      cidr: ipv4ToStr(networkInt) + "/" + prefix, binaryIp: ipv4ToBinary(ipInt), binaryMask: ipv4ToBinary(maskInt),
      ipClass: ipClass, networkBinary: ipv4ToBinary(networkInt)
    };
  }

  function splitCidr(cidr, newPrefix) {
    var info = typeof cidr === "string" ? cidrInfo(cidr) : cidr;
    if (!info || !info.ok) return info || { ok: false, error: "Некорректный CIDR" };
    var np = Number(newPrefix);
    if (!isFinite(np) || Math.floor(np) !== np || np < info.prefix || np > 32) {
      return { ok: false, error: "Новый префикс должен быть от " + info.prefix + " до 32" };
    }
    var count = Math.pow(2, np - info.prefix);
    if (count > 256) return { ok: false, error: "Слишком много подсетей (" + count + ") — уменьшите новый префикс (не больше 256 подсетей)" };
    var step = Math.pow(2, 32 - np);
    var list = [];
    for (var i = 0; i < count; i++) list.push(ipv4ToStr((info.networkInt + i * step) >>> 0) + "/" + np);
    return { ok: true, list: list, count: count };
  }

  return {
    formatBytes: formatBytes,
    scanJsonError: scanJsonError, jsonParse: jsonParse, formatJson: formatJson, jsonStats: jsonStats, sortJsonValue: sortJsonValue,
    regexMatches: regexMatches, regexReplace: regexReplace,
    bytesToBase64: bytesToBase64, base64ToBytes: base64ToBytes, utf8ToBase64: utf8ToBase64, base64ToUtf8: base64ToUtf8, urlConvert: urlConvert,
    md5Bytes: md5Bytes, md5Hex: md5Hex, bytesToHex: bytesToHex, hashHex: hashHex, hashText: hashText,
    PW_CLASSES: PW_CLASSES, passwordPool: passwordPool, passwordEntropy: passwordEntropy, passwordStrength: passwordStrength, generatePassword: generatePassword, randomInt: randomInt,
    qrEncode: qrEncode, qrSvg: qrSvg, qrByteCapacity: qrByteCapacity, qrDataCodewords: qrDataCodewords, qrFormatBits: qrFormatBits, qrBlocks: qrBlocks,
    hexToRgb: hexToRgb, rgbToHex: rgbToHex, rgbToHsl: rgbToHsl, hslToRgb: hslToRgb, rgbToHsv: rgbToHsv, hsvToRgb: hsvToRgb, rgbToCmyk: rgbToCmyk,
    parseColor: parseColor, mixColors: mixColors, relativeLuminance: relativeLuminance, contrastRatio: contrastRatio, shadePalette: shadePalette, hslToHex: hslToHex,
    colorHarmonies: colorHarmonies, randomPalette: randomPalette,
    parseTimeInput: parseTimeInput, unixInfo: unixInfo, dateTimeLocalValue: dateTimeLocalValue, isoWeekUTC: isoWeekUTC,
    parseIpv4: parseIpv4, ipv4ToStr: ipv4ToStr, ipv4ToBinary: ipv4ToBinary, cidrInfo: cidrInfo, splitCidr: splitCidr
  };
});
