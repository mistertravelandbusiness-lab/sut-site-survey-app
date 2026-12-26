/* Traitement photo côté client : compression 1600 px + bandeau azimut / GPS / date (méthode Lovable). */
(function (global) {
  "use strict";

  function compassDir(deg) {
    var dirs = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
  }

  function loadDrawable(source) {
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(source).then(function (bmp) {
        return {
          src: bmp, width: bmp.width, height: bmp.height,
          cleanup: function () { if (bmp.close) bmp.close(); }
        };
      }).catch(function () { return viaImage(source); });
    }
    return viaImage(source);
  }

  function viaImage(source) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(source);
      var img = new Image();
      img.onload = function () {
        resolve({
          src: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height,
          cleanup: function () { URL.revokeObjectURL(url); }
        });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Image illisible")); };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, quality) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) {
        canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error("Compression impossible")); }, "image/jpeg", quality || 0.82);
      } else {
        var d = canvas.toDataURL("image/jpeg", quality || 0.82);
        resolve(dataUrlToBlob(d));
      }
    });
  }

  function dataUrlToBlob(d) {
    var b64 = d.split(",")[1] || "";
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: "image/jpeg" });
  }

  async function processPhoto(source, opts) {
    opts = opts || {};
    var maxDim = opts.maxDim || 1600;
    var drawable = await loadDrawable(source);
    try {
      var scale = Math.min(1, maxDim / Math.max(drawable.width, drawable.height));
      var w = Math.max(1, Math.round(drawable.width * scale));
      var h = Math.max(1, Math.round(drawable.height * scale));
      var canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponible");
      ctx.drawImage(drawable.src, 0, 0, w, h);

      var az = (opts.az != null && !isNaN(opts.az)) ? Math.round(opts.az) : null;
      var pos = opts.pos || null;
      var meta = {};
      if (az != null) meta.az = String(az);
      if (pos) {
        meta.lat = pos.lat.toFixed(6);
        meta.lon = pos.lon.toFixed(6);
        if (pos.alt != null && !isNaN(pos.alt)) meta.alt = String(Math.round(pos.alt));
      }
      if (opts.stamp !== false) {
        var fs = Math.max(14, Math.round(w / 34));
        var pad = Math.round(fs * 0.8);
        var lines = [
          az != null ? "Azimuth: " + az + "° " + compassDir(az) : "Azimuth: —",
          pos ? "Lat: " + pos.lat.toFixed(6) + "  Lon: " + pos.lon.toFixed(6) : "GPS: —",
          "Alt: " + (pos && pos.alt != null ? Math.round(pos.alt) + " m" : "—") + "  ·  " + new Date().toLocaleDateString("fr-FR")
        ];
        var bandH = Math.round(fs * 1.45 * lines.length + pad);
        ctx.fillStyle = "rgba(0,0,0,0.58)";
        ctx.fillRect(0, h - bandH, w, bandH);
        ctx.fillStyle = "#ffd166";
        ctx.font = "600 " + fs + "px monospace";
        for (var i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], Math.round(fs * 0.7), h - bandH + pad + Math.round(fs * 1.45) * (i + 1) - Math.round(fs * 0.4));
        }
      }
      var blob = await canvasToBlob(canvas, 0.82);
      return { blob: blob, meta: meta };
    } finally {
      drawable.cleanup();
    }
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || "");
        resolve(s.indexOf(",") >= 0 ? s.split(",")[1] : s);
      };
      r.onerror = function () { reject(new Error("Lecture impossible")); };
      r.readAsDataURL(blob);
    });
  }

  function blobToUint8(blob) {
    if (blob && typeof blob.arrayBuffer === "function") {
      return blob.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    }
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(new Uint8Array(r.result)); };
      r.onerror = function () { reject(new Error("Lecture blob impossible")); };
      r.readAsArrayBuffer(blob);
    });
  }

  function uint8ToBase64(u8) {
    var chunk = 0x8000, parts = [];
    for (var i = 0; i < u8.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunk)));
    }
    return btoa(parts.join(""));
  }

  function base64ToUint8(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  global.SutImage = {
    compassDir: compassDir,
    processPhoto: processPhoto,
    blobToBase64: blobToBase64,
    blobToUint8: blobToUint8,
    uint8ToBase64: uint8ToBase64,
    base64ToUint8: base64ToUint8
  };
})(typeof window !== "undefined" ? window : globalThis);
