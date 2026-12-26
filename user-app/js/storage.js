/* Stockage local hors-ligne par utilisateur (IndexedDB + repli mémoire) et synchronisation Supabase.
 * Backend : le MÊME projet Supabase que https://ota-sut5g.lovable.app/ (itievawlkonljeagaoca).
 * Table : public.surveys (RLS par user_id vérifiée) — Bucket privé : survey-photos (RLS vérifiée).
 */
(function (global) {
  "use strict";

  var DB_NAME = "sut-survey-ota-db";
  var DB_VER = 1;
  var dbPromise = null;
  var mem = { surveys: new Map(), blobs: new Map(), kv: new Map() };
  var useMemory = false;
  var sbClient = null;

  function lsShim() {
    try {
      var k = "__sut_ls_test__";
      global.localStorage.setItem(k, "1");
      global.localStorage.removeItem(k);
      return global.localStorage;
    } catch (e) {
      var m = {};
      return { getItem: function (k) { return m[k] || null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
    }
  }

  function openDb() {
    if (useMemory) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (!global.indexedDB) { useMemory = true; resolve(null); return; }
      try {
        var req = global.indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = function () {
          var d = req.result;
          if (!d.objectStoreNames.contains("surveys")) d.createObjectStore("surveys", { keyPath: "localId" });
          if (!d.objectStoreNames.contains("blobs")) d.createObjectStore("blobs", { keyPath: "k" });
          if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv", { keyPath: "k" });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { useMemory = true; resolve(null); };
      } catch (e) {
        useMemory = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  function idbOp(storeName, mode, fn, memFn) {
    return openDb().then(function (d) {
      if (!d) return memFn();
      return new Promise(function (resolve, reject) {
        try {
          var tx = d.transaction(storeName, mode);
          var st = tx.objectStore(storeName);
          var out;
          try { out = fn(st); } catch (e) { reject(e); return; }
          tx.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
          tx.onerror = function () { reject(tx.error); };
        } catch (e) {
          useMemory = true;
          resolve(memFn());
        }
      });
    });
  }

  function storeGet(storeName, key) {
    return idbOp(storeName, "readonly", function (s) { return s.get(key); }, function () {
      var m = mem[storeName];
      return Promise.resolve(m.get(key) || null).then(function (v) { return v || undefined; });
    });
  }
  function storePut(storeName, val) {
    return idbOp(storeName, "readwrite", function (s) { s.put(val); return val; }, function () {
      var key = storeName === "surveys" ? val.localId : val.k;
      mem[storeName].set(key, val);
      return val;
    });
  }
  function storeDel(storeName, key) {
    return idbOp(storeName, "readwrite", function (s) { s.delete(key); return true; }, function () {
      mem[storeName].delete(key);
      return true;
    });
  }
  function storeAll(storeName) {
    return openDb().then(function (d) {
      if (!d) {
        var arr = [];
        mem[storeName].forEach(function (v) { arr.push(v); });
        return arr;
      }
      return new Promise(function (resolve, reject) {
        try {
          var req = d.transaction(storeName, "readonly").objectStore(storeName).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
    });
  }

  function blobKey(localId, slot) { return localId + ":" + slot; }

  function client() {
    if (sbClient) return sbClient;
    if (!global.supabase || !global.supabase.createClient) throw new Error("Librairie Supabase non chargée");
    sbClient = global.supabase.createClient(global.__SUPABASE_URL, global.__SUPABASE_ANON, {
      auth: { storage: lsShim(), persistSession: true, autoRefreshToken: true }
    });
    return sbClient;
  }

  function emailFor(username) {
    return String(username || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "") + "@sut-survey.app";
  }

  async function signIn(username, password) {
    var r = await client().auth.signInWithPassword({ email: emailFor(username), password: password });
    if (r.error) throw r.error;
    return r.data;
  }

  async function signUp(username, password) {
    var cleanUser = String(username || "").trim();
    var r = await client().auth.signUp({
      email: emailFor(cleanUser),
      password: password,
      options: { data: { username: cleanUser } }
    });
    if (r.error) throw r.error;
    if (r.data && r.data.session) return r.data;
    return signIn(cleanUser, password);
  }

  async function signOut() {
    try { await client().auth.signOut(); } catch (e) { /* ignore */ }
  }

  async function getSession() {
    var r = await client().auth.getSession();
    return (r && r.data && r.data.session) || null;
  }

  function cleanRemotePhotos(photos) {
    var out = {};
    var src = photos || {};
    Object.keys(src).forEach(function (k) {
      var p = src[k];
      if (p && p.path) {
        var item = { path: p.path };
        ["az", "lat", "lon", "alt"].forEach(function (m) {
          if (p[m] != null && p[m] !== "") item[m] = p[m];
        });
        out[k] = item;
      }
    });
    return out;
  }

  async function listLocalSurveys(userId, includeDeleted) {
    var all = await storeAll("surveys");
    return all.filter(function (r) {
      return r.user_id === userId && (includeDeleted || !r.deleted);
    }).sort(function (a, b) {
      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    });
  }

  function getLocalSurvey(localId) { return storeGet("surveys", localId); }
  function saveLocalSurvey(rec) { return storePut("surveys", rec); }
  function deleteLocalSurvey(localId) { return storeDel("surveys", localId); }
  function saveBlob(key, blob) { return storePut("blobs", { k: key, blob: blob, t: Date.now() }); }
  function getBlob(key) {
    return storeGet("blobs", key).then(function (r) { return r ? r.blob : null; });
  }
  function deleteBlob(key) { return storeDel("blobs", key); }

  function kvGet(k, defVal) {
    return storeGet("kv", k).then(function (r) { return r ? r.v : defVal; });
  }
  function kvSet(k, v) { return storePut("kv", { k: k, v: v }); }

  async function removeRemotePaths(paths) {
    if (!paths || !paths.length) return;
    try { await client().storage.from("survey-photos").remove(paths); } catch (e) { /* ignore */ }
  }

  async function syncOneToRemote(rec) {
    var sb = client();
    try {
      var remotePhotos = cleanRemotePhotos(rec.photos);
      if (!rec.id) {
        var ins = await sb.from("surveys").insert({
          user_id: rec.user_id,
          locality_id: rec.locality_id || "",
          data: rec.data || {},
          photos: remotePhotos
        }).select().single();
        if (ins.error) return { ok: false, error: ins.error };
        rec.id = ins.data.id;
      }

      // Upload des photos réellement prises encore en attente localement
      var srcPhotos = rec.photos || {};
      var slots = Object.keys(srcPhotos);
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i];
        var p = srcPhotos[slot];
        if (p && p.localOnly) {
          var blob = await getBlob(blobKey(rec.localId, slot));
          if (blob) {
            var path = rec.user_id + "/" + rec.id + "/" + slot + "-" + Date.now() + ".jpg";
            var up = await sb.storage.from("survey-photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
            if (up.error) return { ok: false, error: up.error, offline: true };
            var entry = { path: path };
            ["az", "lat", "lon", "alt"].forEach(function (m) {
              if (p[m] != null && p[m] !== "") entry[m] = p[m];
            });
            rec.photos[slot] = entry;
          }
        }
      }

      remotePhotos = cleanRemotePhotos(rec.photos);
      var upd = await sb.from("surveys").update({
        locality_id: rec.locality_id || "",
        data: rec.data || {},
        photos: remotePhotos,
        updated_at: rec.updated_at || new Date().toISOString()
      }).eq("id", rec.id).eq("user_id", rec.user_id);
      if (upd.error) return { ok: false, error: upd.error };

      if (rec.removedPaths && rec.removedPaths.length) {
        await removeRemotePaths(rec.removedPaths);
        rec.removedPaths = [];
      }
      rec.dirty = false;
      await saveLocalSurvey(rec);
      return { ok: true, rec: rec };
    } catch (e) {
      return { ok: false, error: e, offline: true };
    }
  }

  async function fetchRemoteSurveys() {
    try {
      var r = await client().from("surveys").select("*").order("updated_at", { ascending: false });
      if (r.error) return { ok: false, error: r.error };
      return { ok: true, rows: r.data || [] };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  async function syncAll(userId) {
    var rem = await fetchRemoteSurveys();
    if (!rem.ok) return { ok: false, offline: true, list: await listLocalSurveys(userId) };

    var locals = await listLocalSurveys(userId, true);
    var byId = {};
    var byLocal = {};
    locals.forEach(function (l) {
      byLocal[l.localId] = l;
      if (l.id) byId[l.id] = l;
    });

    var matchedIds = {};
    for (var i = 0; i < rem.rows.length; i++) {
      var r = rem.rows[i];
      if (r.user_id !== userId) continue; // défense en profondeur en plus de la RLS
      var l = byId[r.id] || byLocal[r.id];
      if (!l) {
        var rec = {
          localId: r.id, id: r.id, user_id: userId,
          locality_id: r.locality_id || "", data: r.data || {}, photos: r.photos || {},
          removedPaths: [], updated_at: r.updated_at || new Date().toISOString(), dirty: false
        };
        await saveLocalSurvey(rec);
      } else {
        matchedIds[l.localId] = true;
        if (!l.deleted) {
          if (!l.dirty) {
            // Fusionne les photos déjà en cache local avec celles du serveur
            l.locality_id = r.locality_id || "";
            l.data = r.data || {};
            var merged = {};
            var rp = r.photos || {};
            Object.keys(rp).forEach(function (k) { merged[k] = rp[k]; });
            var lp = l.photos || {};
            Object.keys(lp).forEach(function (k) { if (lp[k] && lp[k].localOnly) merged[k] = lp[k]; });
            l.photos = merged;
            l.updated_at = r.updated_at || l.updated_at;
            await saveLocalSurvey(l);
          } else {
            var merged2 = {};
            var rp2 = r.photos || {};
            Object.keys(rp2).forEach(function (k) { merged2[k] = rp2[k]; });
            var lp2 = l.photos || {};
            Object.keys(lp2).forEach(function (k) { merged2[k] = lp2[k]; });
            (l.removedSlots || []).forEach(function (k) { delete merged2[k]; });
            l.photos = merged2;
            l.removedSlots = [];
            await saveLocalSurvey(l);
          }
        }
      }
    }

    // Pousser les brouillons / modifications locales non synchronisées
    for (var j = 0; j < locals.length; j++) {
      var loc = locals[j];
      if (loc.deleted) {
        if (loc.id) {
          try { await client().from("surveys").delete().eq("id", loc.id).eq("user_id", userId); } catch (e) { continue; }
        }
        await deleteLocalSurvey(loc.localId);
        await deleteBlobsFor(loc.localId);
        continue;
      }
      if (loc.dirty || !loc.id || !matchedIds[loc.localId]) {
        await syncOneToRemote(loc);
      }
    }

    return { ok: true, list: await listLocalSurveys(userId) };
  }

  async function deleteBlobsFor(localId) {
    var all = await storeAll("blobs");
    for (var i = 0; i < all.length; i++) {
      if (all[i].k && all[i].k.indexOf(localId + ":") === 0) await deleteBlob(all[i].k);
    }
  }

  async function deleteSurvey(rec) {
    var canRemote = navigator.onLine !== false;
    if (rec.id && canRemote) {
      try {
        var paths = [];
        Object.keys(rec.photos || {}).forEach(function (k) {
          if (rec.photos[k] && rec.photos[k].path) paths.push(rec.photos[k].path);
        });
        await removeRemotePaths(paths);
        await client().from("surveys").delete().eq("id", rec.id).eq("user_id", rec.user_id);
      } catch (e) { canRemote = false; }
    }
    if (rec.id && !canRemote) {
      rec.deleted = true;
      rec.dirty = true;
      await saveLocalSurvey(rec);
    } else {
      await deleteLocalSurvey(rec.localId);
      await deleteBlobsFor(rec.localId);
    }
  }

  global.SutStorage = {
    blobKey: blobKey,
    emailFor: emailFor,
    client: client,
    signIn: signIn,
    signUp: signUp,
    signOut: signOut,
    getSession: getSession,
    listLocalSurveys: listLocalSurveys,
    getLocalSurvey: getLocalSurvey,
    saveLocalSurvey: saveLocalSurvey,
    deleteLocalSurvey: deleteLocalSurvey,
    saveBlob: saveBlob,
    getBlob: getBlob,
    deleteBlob: deleteBlob,
    kvGet: kvGet,
    kvSet: kvSet,
    cleanRemotePhotos: cleanRemotePhotos,
    syncOneToRemote: syncOneToRemote,
    syncAll: syncAll,
    deleteSurvey: deleteSurvey,
    _resetMemoryForTests: function () {
      mem.surveys.clear(); mem.blobs.clear(); mem.kv.clear(); sbClient = null;
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
