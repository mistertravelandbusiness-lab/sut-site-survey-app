/* SUT Site Survey — Application terrain (APK Android WebView & navigateur).
 * Méthode boutons/thèmes/animations et coquille APK : dépôt de référence (location-voitures-dz).
 * Backend : identique à https://ota-sut5g.lovable.app/ (Supabase itievawlkonljeagaoca, @sut-survey.app).
 */
(function (global) {
  "use strict";

  var S = global.SutStorage;
  var IMG = global.SutImage;
  var SCHEMA = global.__REPORT_SCHEMA;
  var LOCS = global.__LOCALITIES || {};
  var COVER = SCHEMA.coverFields || [];
  var GROUPS = SCHEMA.fieldGroups || [];
  var SLOTS = SCHEMA.photoSlots || [];
  var ANCHORS = SCHEMA.photoAnchors || {};
  var INFO_GROUP = GROUPS.filter(function (g) { return g.title.indexOf("Informations") === 0; })[0] || GROUPS[0];
  var P2_GROUPS = GROUPS.filter(function (g) { return g.title.indexOf("Informations") !== 0; });

  var GROUP_META = {
    "Site Location": { icon: "🗺️", sub: "Capture d'écran GPS de la position" },
    "Power INFO": { icon: "⚡", sub: "Disponibilité et raccordement électrique" },
    "Photos panoramiques": { icon: "🧭", sub: "Les 12 azimuts de 0° à 330° (pas de 30°)" },
    "Obstacles & route": { icon: "🚧", sub: "Obstacles, accès routier et vue complémentaire" },
    "Area Power": { icon: "🔌", sub: "Sources électriques de la zone et croquis" },
    "SUT Site": { icon: "📡", sub: "Vues générales du site et bâtiments existants" },
    "Speed Test": { icon: "🚀", sub: "Capture d'écran du test de débit 4G" }
  };

  var ALL_TEXT_FIELDS = [];
  var seenKeys = { locality_id: true };
  COVER.concat(GROUPS.reduce(function (a, g) { return a.concat(g.fields); }, [])).forEach(function (f) {
    if (!seenKeys[f.key]) { seenKeys[f.key] = true; ALL_TEXT_FIELDS.push(f); }
  });
  var TOTAL_FIELDS = 1 + ALL_TEXT_FIELDS.length;

  var state = {
    booted: false,
    session: null,
    userId: "",
    username: "",
    screen: "auth",
    authMode: "in",
    authBusy: false,
    authError: "",
    list: [],
    search: "",
    online: typeof navigator !== "undefined" ? navigator.onLine !== false : true,
    syncing: false,
    syncLabel: "",
    rec: null,          // rapport ouvert
    page: 1,
    photoFilter: "all",
    photoUrls: {},      // slot -> objectURL
    saveTimer: null,
    syncTimer: null,
    history: {},
    modal: null,
    guideKey: "",
    guideHeading: null,
    guidePos: null,
    guideStream: null,
    pendingSlot: "",
    multiTargets: [],
    gpsLast: null,
    camMode: "capture"
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function $(sel, rootEl) { return (rootEl || document).querySelector(sel); }
  function $$(sel, rootEl) { return Array.prototype.slice.call((rootEl || document).querySelectorAll(sel)); }

  function uuid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function toast(msg, kind) {
    var root = document.getElementById("toast-root");
    if (!root) return;
    var div = document.createElement("div");
    div.className = "toast-item" + (kind === "err" ? " toast-err err" : "");
    div.textContent = msg;
    root.appendChild(div);
    setTimeout(function () { if (div.parentNode) div.parentNode.removeChild(div); }, 4000);
  }

  function currentTheme() { return document.documentElement.getAttribute("data-theme") || "dark"; }
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("sut-theme", t); } catch (e) { /* ignore */ }
  }
  function cycleTheme() {
    var order = ["dark", "violet", "light"];
    var next = order[(order.indexOf(currentTheme()) + 1) % order.length];
    applyTheme(next);
    render();
    toast("Thème : " + (next === "dark" ? "Sombre nuit" : next === "violet" ? "Violet" : "Clair"));
  }

  function suggestionsFor(f) {
    var out = [];
    if (f.options && f.options.length) out = out.concat(f.options);
    if (f.example && out.indexOf(f.example) < 0) out.push(f.example);
    var extras = {
      sa_phone: ["0777125862", "0553137605"], sa_email: ["acquisition@sut.dz"],
      altitude: ["850", "1000", "1200"], rural_height: ["Na", "15 m", "25 m"],
      space_required: ["Na", "100 m²", "200 m²"], space_available: ["Na", "150 m²", "300 m²"],
      site_surface: ["Na", "200 m²", "400 m²", "625 m²"], surface_relief: ["Na", "Plat", "Pentu"],
      rainy_season: ["Na", "Octobre à Avril"], surrounding: ["Na", "Zone rurale dégagée", "Zone agricole"],
      materials_delivery: ["Na", "Camion 4x4", "Camion grue"], speed_test: ["Na", "5", "10", "20"],
      existing_tower: ["NA", "Ooredoo", "Mobilis", "Djezzy"]
    };
    (extras[f.key] || []).forEach(function (x) { if (out.indexOf(x) < 0) out.push(x); });
    return out.slice(0, 7);
  }

  function chipsFor(f) {
    var val = state.rec ? (state.rec.data[f.key] || "") : "";
    var chips = [];
    var seen = {};
    function add(label, value, cls) {
      if (!value || seen[value]) return;
      seen[value] = true;
      chips.push({ label: label, value: value, cls: cls });
    }
    if (f.key === "date") add("Aujourd'hui (" + todayIso() + ")", todayIso(), "special");
    if (f.key === "subcontractor_rep") add(state.username || "Moi", state.username, "special");
    suggestionsFor(f).forEach(function (s) { add(s, s, "std"); });
    (state.history[f.key] || []).forEach(function (h) { add(h, h, "history"); });
    return chips.slice(0, 10).map(function (c) {
      var on = val !== "" && val === c.value ? " on" : "";
      return '<button type="button" class="pill pill-sugg sugg-chip' + on + '" data-sugg-field="' + esc(f.key) + '" data-sugg-val="' + esc(c.value) + '">' +
        (c.cls === "history" ? "✨ " : c.cls === "special" ? "⚡ " : "") + esc(c.label) + "</button>";
    }).join("");
  }

  function fieldHtml(f) {
    var val = state.rec ? (state.rec.data[f.key] || "") : "";
    var type = f.key === "date" ? "date" : f.key === "sa_phone" ? "tel" : f.key === "sa_email" ? "email" : "text";
    return '<div class="field-block" data-field-wrap="' + esc(f.key) + '">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
        '<label style="font-size:12.5px;font-weight:700;color:var(--mut)" for="f-' + esc(f.key) + '">' + esc(f.label) + "</label>" +
        '<span class="font-mono-num" style="font-size:10px;color:var(--mut);opacity:.65">' + esc(f.cell) + "</span>" +
      "</div>" +
      '<input id="f-' + esc(f.key) + '" class="input" type="' + type + '" ' + (f.numeric ? 'inputmode="decimal" ' : "") +
        'autocomplete="off" data-field="' + esc(f.key) + '" value="' + esc(val) + '" placeholder="" />' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px" data-chips-for="' + esc(f.key) + '">' + chipsFor(f) + "</div>" +
    "</div>";
  }

  /* ==================== Authentification ==================== */
  function renderAuth() {
    var isIn = state.authMode === "in";
    return '<div class="auth-lock-bg" style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;position:relative">' +
      '<div style="position:absolute;top:14px;right:14px">' +
        '<button type="button" class="pill" data-act="theme">🎨 Thème</button>' +
      "</div>" +
      '<div class="lockbox" style="max-width:420px;width:100%">' +
        '<div style="margin-bottom:20px">' +
          '<div style="display:inline-flex;align-items:center;gap:8px;background:rgba(245,158,11,.16);color:#fbbf24;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:800;font-family:monospace">📡 OTA · SUT</div>' +
          '<h1 style="margin:12px 0 6px;font-size:36px;font-weight:900;line-height:1.05;letter-spacing:-.03em">Site Survey</h1>' +
          '<p style="margin:0;color:#9aa8cf;font-size:14px">Rapports terrain rapides, photos géolocalisées, export Excel par Locality ID.</p>' +
        "</div>" +
        '<div class="page-tabs" style="position:static;margin-bottom:16px">' +
          '<button type="button" id="auth-mode-in" class="page-tab ' + (isIn ? "active" : "") + '" data-act="auth-mode" data-mode="in">🔐 Se connecter</button>' +
          '<button type="button" id="auth-mode-up" class="page-tab ' + (!isIn ? "active" : "") + '" data-act="auth-mode" data-mode="up">✨ Créer un compte</button>' +
        "</div>" +
        '<form id="auth-form" style="display:flex;flex-direction:column;gap:12px">' +
          "<div>" +
            '<label class="lbl" for="auth-username" style="display:block">Nom d\'utilisateur</label>' +
            '<input id="auth-username" class="input" type="text" autocomplete="username" autocapitalize="none" placeholder="ex. zimou" value="' + esc(state.authUsername || "") + '" />' +
          "</div>" +
          "<div>" +
            '<label class="lbl" for="auth-password" style="display:block">Mot de passe</label>' +
            '<div style="position:relative">' +
              '<input id="auth-password" class="input" type="password" autocomplete="' + (isIn ? "current-password" : "new-password") + '" placeholder="••••••••" value="' + esc(state.authPasswordTmp || "") + '" style="padding-right:48px" />' +
              '<button type="button" id="auth-toggle-pwd" data-act="toggle-pwd" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:transparent;border:none;font-size:18px;padding:6px;cursor:pointer">👁️</button>' +
            "</div>" +
          "</div>" +
          '<div id="auth-error">' + (state.authError ? '<div class="alert-err">' + esc(state.authError) + "</div>" : "") + "</div>" +
          '<button type="submit" id="auth-submit" class="btn btn-lg btn-block" ' + (state.authBusy ? "disabled" : "") + ">" +
            (state.authBusy ? "⏳ Vérification…" : isIn ? "Se connecter" : "Créer mon compte") +
          "</button>" +
          '<button type="button" class="btn-link" data-act="auth-mode" data-mode="' + (isIn ? "up" : "in") + '">' +
            (isIn ? "Nouveau ? Créer un compte" : "J'ai déjà un compte — Se connecter") +
          "</button>" +
        "</form>" +
        '<div style="margin-top:16px;padding:12px;border-radius:12px;background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.25);font-size:12px;color:#cbd5e1;line-height:1.5">' +
          "🔒 <b>Un compte par collègue</b> : chaque technicien ne voit et n'exporte que ses propres rapports et photos." +
        "</div>" +
        '<div style="margin-top:12px;text-align:center;font-size:12px;color:#93a3cf">' +
          'Comptes synchronisés avec <b style="color:#fbbf24">ota-sut5g.lovable.app</b><br/>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-act="open-lovable-site" style="margin-top:8px">🌐 Ouvrir le site ota-sut5g.lovable.app dans l\'app</button>' +
        "</div>" +
      "</div>" +
    "</div>";
  }

  async function handleAuthSubmit() {
    if (state.authBusy) return;
    var uEl = $("#auth-username"), pEl = $("#auth-password");
    var u = (uEl ? uEl.value : "").trim();
    var p = pEl ? pEl.value : "";
    state.authUsername = u;
    state.authError = "";
    if (u.length < 3) { state.authError = "Nom d'utilisateur : 3 caractères minimum"; render(); return; }
    if (p.length < 6) { state.authError = "Mot de passe : 6 caractères minimum"; render(); return; }
    state.authBusy = true;
    var submitBtn = document.getElementById("auth-submit");
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "⏳ Vérification…"; }
    var errBox = document.getElementById("auth-error");
    if (errBox) errBox.innerHTML = "";
    try {
      var data = state.authMode === "in" ? await S.signIn(u, p) : await S.signUp(u, p);
      state.session = data.session || (await S.getSession());
      if (!state.session || !state.session.user) throw new Error("Session non créée. Vérifiez votre connexion Internet.");
      state.userId = state.session.user.id;
      state.username = (state.session.user.user_metadata && state.session.user.user_metadata.username) || (state.session.user.email || "").split("@")[0] || u;
      state.authPassword = "";
      state.authBusy = false;
      state.authError = "";
      await loadHistory();
      await enterApp();
      toast("Bienvenue " + state.username + " !");
    } catch (e) {
      state.authBusy = false;
      var m = (e && e.message) ? e.message : String(e);
      if (/Invalid login credentials/i.test(m)) m = "Nom d'utilisateur ou mot de passe incorrect";
      else if (/already registered|User already registered/i.test(m)) m = "Ce nom d'utilisateur existe déjà";
      else if (/Failed to fetch|NetworkError/i.test(m)) m = "Pas de connexion Internet : vérifiez votre réseau pour vous connecter la première fois.";
      state.authError = m;
      state.authPasswordTmp = p;
      render();
    }
  }

  async function loadHistory() {
    try {
      var h = await S.kvGet("history:" + state.userId, {});
      state.history = h && typeof h === "object" ? h : {};
    } catch (e) { state.history = {}; }
  }

  function rememberValue(key, val) {
    var v = String(val || "").trim();
    if (!v || v.length > 80) return;
    var cur = state.history[key] || [];
    var next = [v].concat(cur.filter(function (x) { return x !== v; })).slice(0, 3);
    state.history[key] = next;
    S.kvSet("history:" + state.userId, state.history);
  }

  /* ==================== Liste des rapports ==================== */
  async function enterApp() {
    state.screen = "list";
    state.rec = null;
    closeModal();
    state.list = await S.listLocalSurveys(state.userId);
    render();
    syncNow();
  }

  async function syncNow() {
    if (state.syncing || !state.userId) return;
    state.syncing = true;
    state.syncLabel = "Synchronisation…";
    if (state.screen === "list") render();
    try {
      var res = await S.syncAll(state.userId);
      state.online = res.ok !== false;
      state.list = res.list || (await S.listLocalSurveys(state.userId));
      var dirtyLeft = state.list.filter(function (r) { return r.dirty; }).length;
      state.syncLabel = !res.ok ? "Hors-ligne — enregistré sur le téléphone" : dirtyLeft ? dirtyLeft + " à synchroniser" : "Synchronisé ✓";
      if (state.rec) {
        // Ne pas écraser les saisies en cours dans l'éditeur
        var fresh = await S.getLocalSurvey(state.rec.localId);
        if (fresh && !state.rec._typing) state.rec.photos = fresh.photos;
      }
    } catch (e) {
      state.online = false;
      state.syncLabel = "Hors-ligne — enregistré localement";
    }
    state.syncing = false;
    renderHeaderStatusOnly();
    if (state.screen === "list" && !state.search) render();
  }

  function renderHeaderStatusOnly() {
    var el = $("#sync-badge");
    if (el) el.textContent = state.syncLabel || (state.online ? "Prêt" : "Hors-ligne");
  }

  function syncLabel() {
    if (state.syncLabel) return state.syncLabel;
    return state.online ? "En ligne" : "Hors-ligne";
  }

  function renderList() {
    var q = state.search.trim().toLowerCase();
    var items = state.list.filter(function (r) {
      if (!q) return true;
      return (r.locality_id || "").toLowerCase().indexOf(q) >= 0 ||
        ((r.data && r.data.locality_name) || "").toLowerCase().indexOf(q) >= 0 ||
        ((r.data && r.data.region) || "").toLowerCase().indexOf(q) >= 0;
    });
    var totalPhotos = state.list.reduce(function (a, r) { return a + Object.keys(r.photos || {}).length; }, 0);
    var avg = state.list.length ? Math.round(totalPhotos / (state.list.length * SLOTS.length) * 100) : 0;

    var cards = items.map(function (r) {
      var pc = Object.keys(r.photos || {}).length;
      var pct = Math.round(pc / SLOTS.length * 100);
      var d = (r.data && r.data.locality_name) || "Localité à renseigner";
      var sub = [r.data && r.data.region, r.data && r.data.commune].filter(Boolean).join(" · ") || "Région / Commune non renseignées";
      return '<article class="card" style="margin:0;display:flex;flex-direction:column;gap:10px" data-report-card="' + esc(r.localId) + '">' +
        '<div data-act="open" data-id="' + esc(r.localId) + '" style="cursor:pointer">' +
          '<div class="font-mono-num" style="color:var(--acc2);font-weight:700;font-size:14px">' + esc(r.locality_id || "Sans Locality ID") + (r.dirty ? ' <span class="tag tag-gold">à sync</span>' : "") + "</div>" +
          '<div style="font-size:18px;font-weight:800;margin-top:2px">' + esc(d) + "</div>" +
          '<div style="font-size:12px;color:var(--mut);margin-top:2px">' + esc(sub) + "</div>" +
        "</div>" +
        '<div><div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--mut);margin-bottom:4px">' +
          "<span>📷 " + pc + "/" + SLOTS.length + " photos</span><span>" + esc(r.updated_at ? new Date(r.updated_at).toLocaleDateString("fr-FR") : "") + "</span>" +
        '</div><div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div></div>' +
        '<div style="display:flex;gap:7px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm" data-act="open" data-id="' + esc(r.localId) + '">📂 Ouvrir</button>' +
          '<button type="button" class="btn btn-green btn-sm" data-act="export-item" data-id="' + esc(r.localId) + '">⬇️ ' + esc(r.locality_id || "Excel") + ".xlsx</button>" +
          '<button type="button" class="btn btn-ghost btn-sm" data-act="ask-delete" data-id="' + esc(r.localId) + '">🗑️</button>' +
        "</div></article>";
    }).join("");

    return '<div style="min-height:100vh;padding-bottom:110px">' +
      '<header class="header-glass" style="padding:10px 14px">' +
        '<div style="max-width:1000px;margin:0 auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<img src="icon-192.png" alt="" style="width:38px;height:38px;border-radius:11px" />' +
          '<div style="flex:1;min-width:130px"><div style="font-weight:800;font-size:16px">Mes rapports</div>' +
            '<div class="font-mono-num" style="font-size:11.5px;color:var(--mut)">@' + esc(state.username) + '</div></div>' +
          '<span id="sync-badge" class="tag ' + (state.online ? "tag-ok" : "tag-gold") + '">' + esc(syncLabel()) + "</span>" +
          '<button type="button" id="btn-sync" class="btn btn-ghost btn-sm" data-act="sync" title="Synchroniser maintenant">🔄</button>' +
          '<button type="button" id="btn-theme" class="btn btn-ghost btn-sm" data-act="theme" title="Changer de thème">🎨</button>' +
          '<button type="button" id="btn-logout" class="btn btn-ghost btn-sm" data-act="logout">Déconnexion</button>' +
        "</div>" +
      "</header>" +
      '<main style="max-width:1000px;margin:0 auto;padding:16px 14px;display:flex;flex-direction:column;gap:14px">' +
        '<section class="card" style="position:relative;overflow:hidden;background:linear-gradient(120deg,rgba(245,158,11,.16),transparent 55%),var(--card)">' +
          '<div class="hero-bg"></div>' +
          '<div style="position:relative;z-index:1">' +
            '<span class="tag tag-gold">📡 OTA · SUT — Site Survey</span>' +
            '<h1 style="margin:8px 0 6px;font-size:25px;font-weight:900">Bonjour ' + esc(state.username) + ' 👋</h1>' +
            '<p style="margin:0 0 14px;color:var(--mut);font-size:13.5px">2 pages de rapport, cases vides avec suggestions, photos caméra & galerie, export <b>&lt;LocalityID&gt;.xlsx</b>. Fonctionne hors-ligne.</p>' +
            '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">' +
              '<div class="stat"><b>' + state.list.length + '</b><span class="small mut">Rapports</span></div>' +
              '<div class="stat"><b>' + totalPhotos + '</b><span class="small mut">Photos prises</span></div>' +
              '<div class="stat"><b>' + avg + '%</b><span class="small mut">Complétion</span></div>' +
            "</div>" +
          "</div>" +
        "</section>" +
        '<input id="list-search" class="input" style="margin:0" placeholder="🔍 Rechercher Locality ID, village, région…" value="' + esc(state.search) + '" />' +
        (items.length === 0
          ? '<div style="border:2px dashed var(--line);border-radius:18px;padding:34px;text-align:center;color:var(--mut)">' +
            '<div style="font-size:32px;margin-bottom:8px">📋</div>' +
            '<div style="font-weight:700;color:var(--txt);margin-bottom:4px">Aucun rapport' + (q ? " trouvé" : " pour le moment") + "</div>" +
            '<div class="small">Appuyez sur « + Nouveau rapport » : toutes les cases seront vides, avec suggestions.</div></div>'
          : '<div class="stagger" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">' + cards + "</div>") +
        '<div style="font-size:12px;color:var(--mut);text-align:center;margin-top:4px">' +
          'Mêmes identifiants et rapports que <b style="color:var(--acc2)">ota-sut5g.lovable.app</b><br/>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-act="open-lovable-site" style="margin-top:8px">🌐 Ouvrir le site web dans l\'application</button>' +
        "</div>" +
      "</main>" +
      '<div class="bottomnav"><div style="max-width:1000px;margin:0 auto">' +
        '<button type="button" id="btn-new-report" class="btn btn-lg btn-block" data-act="new-report">＋ Nouveau rapport (cases vides)</button>' +
      "</div></div>" +
    "</div>";
  }

  async function createNewReport() {
    if (!state.userId) return;
    var now = new Date().toISOString();
    var rec = {
      localId: "loc-" + uuid(),
      id: null,
      user_id: state.userId,
      locality_id: "",
      data: {},          // TOUTES LES CASES VIDES — les exemples restent uniquement en suggestions !
      photos: {},        // Aucune photo d'exemple enregistrée
      removedSlots: [],
      removedPaths: [],
      updated_at: now,
      dirty: true
    };
    await S.saveLocalSurvey(rec);
    openEditorRecord(rec);
  }

  function openEditorRecord(rec) {
    state.rec = rec;
    state.photoUrls = {};
    state.page = 1;
    state.photoFilter = "all";
    state.screen = "editor";
    closeModal();
    render();
    loadRealPhotoUrls(rec);
    window.scrollTo(0, 0);
  }

  function render() {
    var root = document.getElementById("app");
    if (!root) return;
    if (state.screen === "auth") root.innerHTML = renderAuth();
    else if (state.screen === "list") root.innerHTML = renderList();
    else if (state.screen === "editor") root.innerHTML = renderEditor();
    renderModal();
  }

  /* ==================== Éditeur 2 pages ==================== */
  function countFilledFields() {
    if (!state.rec) return 0;
    var n = (state.rec.locality_id || "").trim() ? 1 : 0;
    Object.keys(state.rec.data || {}).forEach(function (k) {
      if (state.rec.data[k] && String(state.rec.data[k]).trim() !== "") n++;
    });
    return n;
  }

  function photoGroupsList() {
    var order = [];
    var map = {};
    SLOTS.forEach(function (s) {
      if (!map[s.group]) { map[s.group] = []; order.push(s.group); }
      map[s.group].push(s);
    });
    return order.map(function (g) { return { group: g, slots: map[g] }; });
  }

  function renderPhotoCard(slot) {
    var rec = state.rec;
    var realInfo = (rec.photos || {})[slot.key];
    var hasReal = !!realInfo; // Uniquement si photo réelle prise/importée — jamais l'exemple !
    var src = hasReal ? (state.photoUrls[slot.key] || "") : "img/examples/" + slot.key + ".jpg";
    return '<div class="photo-card ' + (hasReal ? "has-photo" : "") + '" data-slot-card="' + esc(slot.key) + '">' +
      '<div style="position:relative;aspect-ratio:4/3;background:#0a1230;overflow:hidden;cursor:zoom-in" data-act="view-photo" data-slot="' + esc(slot.key) + '">' +
        (src
          ? '<img src="' + esc(src) + '" data-img-for="' + esc(slot.key) + '" alt="' + esc(slot.label) + '" class="' + (hasReal ? "" : "example-img") + '" style="width:100%;height:100%;object-fit:cover;display:block" />'
          : '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--mut);font-size:12px">Chargement de la photo…</div>') +
        (hasReal
          ? '<span class="tag tag-ok real-badge" style="position:absolute;left:8px;top:8px;box-shadow:0 2px 8px rgba(0,0,0,.4)">✓ Photo' + (realInfo.az ? " · " + esc(realInfo.az) + "°" : "") + "</span>"
          : '<span class="exemple-badge" style="position:absolute;left:8px;top:8px;background:rgba(15,23,42,.88);color:#ffd166;border:1px solid rgba(255,209,102,.45);border-radius:6px;padding:2px 7px;font-size:10px;font-weight:900;letter-spacing:1px">EXEMPLE</span><div class="example-watermark">EXEMPLE</div>') +
      "</div>" +
      '<div style="padding:10px">' +
        '<div style="font-weight:800;font-size:13.5px;margin-bottom:8px">' + esc(slot.label) + "</div>" +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:7px">' +
          '<button type="button" class="btn btn-green btn-sm" data-act="cam" data-slot="' + esc(slot.key) + '">📷 Appareil photo</button>' +
          '<button type="button" class="btn btn-blue btn-sm" data-act="gal" data-slot="' + esc(slot.key) + '">🖼️ Galerie</button>' +
        "</div>" +
        '<div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap">' +
          (hasReal
            ? '<button type="button" class="pill" data-act="annotate" data-slot="' + esc(slot.key) + '">🎨 Annoter</button>' +
              '<button type="button" class="pill" data-act="view-photo" data-slot="' + esc(slot.key) + '">🔍 Voir</button>' +
              '<button type="button" class="pill" data-act="rm-photo" data-slot="' + esc(slot.key) + '" style="color:#f87171">🗑️</button>'
            : '<span style="font-size:11px;color:var(--mut)">Exemple de cadrage — non exporté</span>') +
        "</div>" +
      "</div>" +
    "</div>";
  }

  function renderEditor() {
    var rec = state.rec;
    var groupsHtml = "";
    if (state.page === 1) {
      groupsHtml =
        '<section class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h2 style="margin:0;font-size:18px;font-weight:800">🛡️ Page de garde</h2><span class="tag tag-gold">FACE PAGE</span></div>' +
          '<div style="position:relative;margin-bottom:14px" data-field-wrap="locality_id">' +
            '<label style="font-size:12.5px;font-weight:700;color:var(--mut)" for="input-locality_id">Locality ID (nom du fichier exporté)</label>' +
            '<input id="input-locality_id" class="input font-mono-num" autocomplete="off" data-field="locality_id" value="' + esc(rec.locality_id || "") + '" placeholder="" style="font-weight:700" />' +
            '<div id="loc-dropdown" style="position:relative;z-index:45"></div>' +
            '<div id="loc-found">' + renderFoundLocality() + "</div>" +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' +
              '<button type="button" class="pill pill-sugg" data-act="pick-loc" data-loc="' + esc("Lot n°116_2033") + '">Lot n°116_2033</button>' +
              '<button type="button" class="pill pill-sugg" data-act="pick-loc" data-loc="' + esc("Lot n°150_2631") + '">Lot n°150_2631</button>' +
            "</div>" +
          "</div>" +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px">' +
            COVER.filter(function (f) { return f.key !== "locality_id"; }).map(fieldHtml).join("") +
          "</div>" +
          '<p class="small mut" style="margin-bottom:0">💡 Toutes les cases sont vides à la création. Touchez une pastille de suggestion pour remplir en un clic.</p>' +
        "</section>" +
        '<section class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
            '<h2 style="margin:0;font-size:18px;font-weight:800">🧭 ' + esc(INFO_GROUP.title) + "</h2>" +
            '<button type="button" class="btn btn-blue btn-sm" data-act="gps">📍 Ma position</button>' +
          "</div>" +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px">' + INFO_GROUP.fields.map(fieldHtml).join("") + "</div>" +
        "</section>";
    } else {
      groupsHtml = P2_GROUPS.map(function (g) {
        return '<section class="card"><h2 style="margin:0 0 12px;font-size:18px;font-weight:800">' + (g.title === "Réseau" ? "📶 " : "⛰️ ") + esc(g.title) + "</h2>" +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px">' + g.fields.map(fieldHtml).join("") + "</div></section>";
      }).join("");

      var taken = Object.keys(rec.photos || {}).length;
      var groupsBar = photoGroupsList().map(function (pg) {
        var cnt = pg.slots.filter(function (s) { return rec.photos[s.key]; }).length;
        var icon = (GROUP_META[pg.group] || {}).icon || "📷";
        return '<button type="button" class="pill ' + (state.photoFilter === pg.group ? "on" : "") + '" data-filter-group="' + esc(pg.group) + '">' +
          icon + " " + esc(pg.group) + " (" + cnt + "/" + pg.slots.length + ")</button>";
      }).join("");

      var groupCards = photoGroupsList().filter(function (pg) { return state.photoFilter === "all" || state.photoFilter === pg.group; }).map(function (pg) {
        var meta = GROUP_META[pg.group] || { icon: "📷", sub: "" };
        var cnt = pg.slots.filter(function (s) { return rec.photos[s.key]; }).length;
        return '<section class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:12px">' +
            '<div><h3 style="margin:0;font-size:16px;font-weight:800">' + meta.icon + " " + esc(pg.group) + "</h3>" +
              '<div class="small mut">' + esc(meta.sub) + " · " + cnt + "/" + pg.slots.length + "</div></div>" +
            '<div style="display:flex;gap:6px">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-act="group-guide" data-group="' + esc(pg.group) + '">📸 Série</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-act="group-gal" data-group="' + esc(pg.group) + '">🖼️ Importer</button>' +
            "</div>" +
          "</div>" +
          '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px">' + pg.slots.map(renderPhotoCard).join("") + "</div>" +
        "</section>";
      }).join("");

      groupsHtml += '<section class="card" style="border-color:rgba(245,158,11,.4)">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<div><h2 style="margin:0;font-size:19px;font-weight:800">📷 Photos du rapport</h2>' +
            '<div class="small mut">Les images grisées <b>EXEMPLE</b> servent uniquement de guide et ne sont jamais exportées.</div></div>' +
          '<span class="tag ' + (taken === SLOTS.length ? "tag-ok" : "tag-gold") + '" style="font-size:13px;padding:5px 12px">' + taken + " / " + SLOTS.length + " prises</span>" +
        "</div>" +
        '<div class="progress-track" style="margin:12px 0"><div class="progress-fill" style="width:' + Math.round(taken / SLOTS.length * 100) + '%"></div></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="btn" id="btn-guide" data-act="guide">📸 Capture guidée</button>' +
          '<button type="button" class="btn btn-blue" data-act="multi-gal">🖼️ Galerie (multi-sélection)</button>' +
        "</div>" +
        '<div class="hide-scroll" style="display:flex;gap:6px;overflow-x:auto;margin-top:14px;padding-bottom:4px">' +
          '<button type="button" class="pill ' + (state.photoFilter === "all" ? "on" : "") + '" data-filter-group="all">Toutes (' + taken + "/" + SLOTS.length + ")</button>" + groupsBar +
        "</div>" +
      "</section>" + groupCards;
    }

    var lid = (rec.locality_id || "").trim();
    return '<div class="page-enter" style="min-height:100vh;padding-bottom:118px">' +
      '<header class="header-glass" style="padding:10px 14px">' +
        '<div style="max-width:960px;margin:0 auto;display:flex;align-items:center;gap:10px">' +
          '<button type="button" id="btn-back" class="btn btn-ghost btn-sm" data-act="back">← Retour</button>' +
          '<div style="flex:1;min-width:0">' +
            '<div id="editor-title" class="font-mono-num" style="font-weight:700;font-size:14.5px;color:var(--acc2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(lid || "Nouveau rapport") + "</div>" +
            '<div id="save-status" style="font-size:11px;color:var(--mut)">' + (rec.dirty ? "• Enregistré sur l\'appareil · synchro auto" : "✓ Synchronisé") + "</div>" +
          "</div>" +
          '<button type="button" class="btn btn-ghost btn-sm" data-act="theme" title="Changer de thème">🎨</button>' +
          '<button type="button" id="btn-delete" class="btn btn-ghost btn-sm" data-act="delete-current" title="Supprimer">🗑️</button>' +
        "</div>" +
      "</header>" +
      '<div style="max-width:960px;margin:0 auto;padding:12px 14px 0">' +
        '<div class="page-tabs" role="tablist">' +
          '<button type="button" id="tab-page-1" role="tab" aria-selected="' + (state.page === 1) + '" class="page-tab ' + (state.page === 1 ? "active" : "") + '" data-act="tab" data-page="1">' +
            "<span>📋 Page 1 · Fiche du site</span><span style='font-size:11px;font-weight:600;opacity:.85'>" + countFilledFields() + "/" + TOTAL_FIELDS + " champs</span></button>" +
          '<button type="button" id="tab-page-2" role="tab" aria-selected="' + (state.page === 2) + '" class="page-tab ' + (state.page === 2 ? "active" : "") + '" data-act="tab" data-page="2">' +
            "<span>⛰️ Page 2 · Terrain & photos</span><span style='font-size:11px;font-weight:600;opacity:.85'>📷 " + Object.keys(rec.photos || {}).length + "/" + SLOTS.length + " photos</span></button>" +
        "</div>" +
      "</div>" +
      '<main class="page-enter" style="max-width:960px;margin:0 auto;padding:14px 14px 10px;display:flex;flex-direction:column;gap:16px">' +
        groupsHtml +
        '<div style="display:flex;justify-content:space-between;gap:10px">' +
          (state.page === 2 ? '<button type="button" class="btn btn-ghost" data-act="tab" data-page="1">← Page 1 · Fiche du site</button>' : "<span></span>") +
          (state.page === 1
            ? '<button type="button" class="btn btn-violet" data-act="tab" data-page="2">Aller à la Page 2 (terrain & photos) →</button>'
            : '<button type="button" class="btn btn-ghost" data-act="back">✓ Terminer & retour</button>') +
        "</div>" +
      "</main>" +
      '<div class="bottomnav"><div style="max-width:960px;margin:0 auto;display:flex;gap:8px;align-items:center">' +
        '<button type="button" class="btn btn-ghost" data-act="back" style="padding:13px 12px">☰</button>' +
        '<button type="button" id="btn-export" class="btn btn-lg" style="flex:1" data-act="export">⬇️ Exporter ' + esc(lid || "Excel") + ".xlsx</button>" +
        '<button type="button" id="btn-share" class="btn btn-blue btn-lg" data-act="share" title="Partager le fichier Excel">📤</button>' +
      "</div></div>" +
    "</div>";
  }

  function renderFoundLocality() {
    if (!state.rec) return "";
    var loc = LOCS[(state.rec.locality_id || "").trim()];
    if (!loc) return "";
    return '<button type="button" data-act="fill-locality" style="margin-top:8px;width:100%;text-align:left;border-radius:12px;padding:10px 12px;background:rgba(34,197,94,.12);border:1px solid rgba(34,197,94,.4);color:var(--txt);cursor:pointer;font-size:12.5px">' +
      "📍 <b>Trouvé : " + esc(loc[2]) + "</b> · " + esc(loc[1]) + ", " + esc(loc[0]) + " (" + loc[3] + ", " + loc[4] + ") — <u>toucher pour remplir les cases vides</u></button>";
  }

  function updateLocDropdown() {
    var box = $("#loc-dropdown");
    var found = $("#loc-found");
    if (!box || !state.rec) return;
    if (found) found.innerHTML = renderFoundLocality();
    var q = (state.rec.locality_id || "").trim().toLowerCase();
    if (q.length < 3) { box.innerHTML = ""; return; }
    var matches = Object.keys(LOCS).filter(function (k) {
      return k.toLowerCase().indexOf(q) >= 0 || LOCS[k][2].toLowerCase().indexOf(q) >= 0;
    }).slice(0, 8);
    box.innerHTML = matches.length
      ? '<div style="margin-top:4px;background:var(--card2);border:1px solid var(--acc);border-radius:12px;overflow:hidden">' +
        matches.map(function (k) {
          var l = LOCS[k];
          return '<button type="button" data-loc-pick="' + esc(k) + '" style="display:block;width:100%;text-align:left;padding:9px 12px;background:transparent;border:none;border-bottom:1px solid var(--line);color:var(--txt);cursor:pointer">' +
            '<div class="font-mono-num" style="font-weight:700;color:var(--acc2);font-size:13px">' + esc(k) + '</div>' +
            '<div class="small mut">' + esc(l[2]) + " · " + esc(l[1]) + ", " + esc(l[0]) + "</div></button>";
        }).join("") + "</div>"
      : "";
  }

  function fillFromLocality(locId) {
    var loc = LOCS[locId];
    if (!loc || !state.rec) return;
    state.rec.locality_id = locId;
    var d = state.rec.data;
    d.locality_name = d.locality_name || loc[2];
    d.region = d.region || loc[0];
    d.commune = d.commune || loc[1];
    d.latitude = d.latitude || String(loc[3]);
    d.longitude = d.longitude || String(loc[4]);
    touchRec();
    render();
    toast("Localité « " + loc[2] + " » — cases vides complétées");
  }

  /* ==================== Persistance locale + synchro ==================== */
  function touchRec(skipRender) {
    if (!state.rec) return;
    state.rec.updated_at = new Date().toISOString();
    state.rec.dirty = true;
    var el = $("#save-status");
    if (el) el.textContent = "• Enregistré sur l'appareil · synchro auto";
    var title = $("#editor-title");
    if (title) title.textContent = state.rec.locality_id || "Nouveau rapport";
    var btnExp = $("#btn-export");
    if (btnExp) btnExp.textContent = "⬇️ Exporter " + (state.rec.locality_id || "Excel") + ".xlsx";

    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      if (state.rec) S.saveLocalSurvey(state.rec);
    }, 350);

    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(function () {
      if (state.rec && navigator.onLine !== false) S.syncOneToRemote(state.rec).then(function (r) {
        if (r.ok) {
          var s = $("#save-status");
          if (s) s.textContent = "✓ Synchronisé";
        }
      });
    }, 1800);

    if (!skipRender) {
      var t1 = $("#tab-page-1 span:last-child");
      if (t1) t1.textContent = countFilledFields() + "/" + TOTAL_FIELDS + " champs";
    }
  }

  function setFieldValue(key, value, rerender) {
    if (!state.rec) return;
    if (key === "locality_id") state.rec.locality_id = value;
    else state.rec.data[key] = value;
    touchRec(true);
    if (rerender) {
      render();
      return;
    }
    var chipsBox = $('[data-chips-for="' + key + '"]');
    if (chipsBox) {
      $$(".sugg-chip", chipsBox).forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-sugg-val") === value && value !== "");
      });
    }
    if (key === "locality_id") updateLocDropdown();
  }

  /* ==================== Photos réelles ==================== */
  function patchImgSlot(slot) {
    var imgs = $$('img[data-img-for="' + slot + '"]');
    if (!imgs.length) return;
    imgs.forEach(function (img) { if (state.photoUrls[slot]) img.src = state.photoUrls[slot]; });
  }

  async function loadRealPhotoUrls(rec) {
    if (!rec) return;
    var slots = Object.keys(rec.photos || {});
    var domChanged = false;
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      if (state.photoUrls[slot]) { patchImgSlot(slot); continue; }
      var blob = await S.getBlob(S.blobKey(rec.localId, slot));
      if (!blob && rec.photos[slot] && rec.photos[slot].path && navigator.onLine !== false) {
        try {
          var dl = await S.client().storage.from("survey-photos").download(rec.photos[slot].path);
          if (dl.data) {
            blob = dl.data;
            await S.saveBlob(S.blobKey(rec.localId, slot), blob);
          }
        } catch (e) { /* hors-ligne sans cache : exemple non affiché comme photo réelle */ }
      }
      if (blob) {
        state.photoUrls[slot] = URL.createObjectURL(blob);
        if (state.rec && state.rec.localId === rec.localId) patchImgSlot(slot);
      }
    }
    return domChanged;
  }

  async function getBlobForSlot(rec, slot) {
    var cached = await S.getBlob(S.blobKey(rec.localId, slot));
    if (cached) return cached;
    var info = rec.photos ? rec.photos[slot] : null;
    if (info && info.path && navigator.onLine !== false) {
      try {
        var dl = await S.client().storage.from("survey-photos").download(info.path);
        if (dl.data) {
          await S.saveBlob(S.blobKey(rec.localId, slot), dl.data);
          return dl.data;
        }
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  async function handleProcessedForSlot(slot, blob, meta, opts) {
    opts = opts || {};
    var rec = state.rec;
    if (!rec || !slot || !blob) return false;
    // Blob conservé localement en priorité (perte impossible même hors-ligne)
    await S.saveBlob(S.blobKey(rec.localId, slot), blob);

    var prev = rec.photos[slot];
    if (prev && prev.path && prev.path !== (meta && meta.keepPath)) {
      rec.removedPaths = rec.removedPaths || [];
      rec.removedPaths.push(prev.path);
    }
    var entry = { localOnly: true };
    ["az", "lat", "lon", "alt"].forEach(function (m) {
      if (meta && meta[m] != null && meta[m] !== "") entry[m] = meta[m];
    });
    rec.photos[slot] = entry;
    if (state.photoUrls[slot]) { try { URL.revokeObjectURL(state.photoUrls[slot]); } catch (e) {} }
    state.photoUrls[slot] = URL.createObjectURL(blob);
    rec.updated_at = new Date().toISOString();
    rec.dirty = true;
    await S.saveLocalSurvey(rec);

    var guideActive = state.modal && state.modal.kind === "guide";
    if (!guideActive && !opts.skipRender) render();

    // Tentative de synchronisation immédiate en arrière-plan
    if (navigator.onLine !== false) {
      S.syncOneToRemote(rec).then(function (r) {
        if (r.ok) {
          var st = $("#save-status");
          if (st && state.rec === rec) st.textContent = "✓ Synchronisé";
          if (state.modal && state.modal.kind === "guide") updateGuideSelectionUI();
          else if (state.rec === rec && state.screen === "editor" && !state._typing) render();
        }
      });
      return true;
    }
    return true;
  }

  function currentGpsForStamp() {
    if (state.gpsLast) return state.gpsLast;
    if (state.rec && state.rec.data.latitude && state.rec.data.longitude) {
      var la = Number(state.rec.data.latitude), lo = Number(state.rec.data.longitude);
      if (!isNaN(la) && !isNaN(lo)) return { lat: la, lon: lo, alt: state.rec.data.altitude ? Number(state.rec.data.altitude) : null };
    }
    return null;
  }

  async function handleFileForSlot(slot, file, advanceGuide) {
    if (!file || !state.rec) return false;
    var slotAtStart = slot;
    try {
      var az = null;
      if (slotAtStart.indexOf("az_") === 0) {
        var d = Number(slotAtStart.slice(3));
        if (!isNaN(d)) az = d;
      }
      if (az == null && state.guideHeading != null) az = state.guideHeading;
      var res = await IMG.processPhoto(file, { az: az, pos: currentGpsForStamp(), stamp: true });
      var ok = await handleProcessedForSlot(slotAtStart, res.blob, res.meta);
      toast(ok ? "Photo enregistrée dans « " + labelOfSlot(slotAtStart) + " »" : "Échec d'enregistrement", ok ? "ok" : "err");
      if (ok && (advanceGuide || (state.modal && state.modal.kind === "guide"))) {
        advanceGuideToNext();
      }
      return ok;
    } catch (e) {
      toast("Image illisible : choisissez une photo JPG/PNG de votre galerie ou appareil.", "err");
      return false;
    }
  }

  function labelOfSlot(key) {
    var s = SLOTS.filter(function (x) { return x.key === key; })[0];
    return s ? s.label : key;
  }

  async function handleMultiFiles(files, targetKeys) {
    if (!files || !files.length || !state.rec) return;
    var rec = state.rec;
    var targets = (targetKeys && targetKeys.length ? targetKeys : SLOTS.map(function (s) { return s.key; })).filter(function (k) { return !rec.photos[k]; });
    if (!targets.length) { toast("Tous les emplacements ciblés ont déjà une photo", "err"); return; }
    var list = Array.prototype.slice.call(files).slice(0, targets.length);
    toast("Import de " + list.length + " photo(s) depuis la galerie…");
    var okCount = 0;
    for (var i = 0; i < list.length; i++) {
      try {
        var res = await IMG.processPhoto(list[i], { stamp: true, pos: currentGpsForStamp() });
        await handleProcessedForSlot(targets[i], res.blob, res.meta, { skipRender: true });
        okCount++;
      } catch (e) { /* continue */ }
    }
    render();
    toast(okCount + " photo(s) importée(s) depuis votre galerie !");
  }

  async function removePhotoSlot(slot) {
    if (!state.rec || !state.rec.photos[slot]) return;
    var prev = state.rec.photos[slot];
    if (prev.path) state.rec.removedPaths.push(prev.path);
    delete state.rec.photos[slot];
    await S.deleteBlob(S.blobKey(state.rec.localId, slot));
    if (state.photoUrls[slot]) { URL.revokeObjectURL(state.photoUrls[slot]); delete state.photoUrls[slot]; }
    touchRec(true);
    render();
    if (navigator.onLine !== false) S.syncOneToRemote(state.rec);
    toast("Photo retirée (l'exemple guide reste visible)");
  }

  function fillGps() {
    var applyPos = function (p) {
      if (!state.rec) return;
      state.rec.data.latitude = p.lat.toFixed(6);
      state.rec.data.longitude = p.lon.toFixed(6);
      if (p.alt != null && !isNaN(p.alt)) state.rec.data.altitude = String(Math.round(p.alt));
      touchRec(true);
      render();
      toast("Position GPS enregistrée" + (p.acc ? " (±" + Math.round(p.acc) + " m)" : ""));
    };
    if (navigator.geolocation) {
      toast("Recherche de la position GPS…");
      navigator.geolocation.getCurrentPosition(function (pos) {
        applyPos({ lat: pos.coords.latitude, lon: pos.coords.longitude, alt: pos.coords.altitude, acc: pos.coords.accuracy });
      }, function () {
        tryNativeGps(applyPos);
      }, { enableHighAccuracy: true, timeout: 18000, maximumAge: 5000 });
    } else {
      tryNativeGps(applyPos);
    }
  }

  function tryNativeGps(cb) {
    try {
      if (global.AndroidGPS && global.AndroidGPS.getLastLocation) {
        var raw = global.AndroidGPS.getLastLocation();
        if (raw) {
          var j = JSON.parse(raw);
          if (j && j.lat) { cb({ lat: Number(j.lat), lon: Number(j.lon), alt: j.alt ? Number(j.alt) : null }); return; }
        }
      }
    } catch (e) { /* ignore */ }
    toast("GPS indisponible : activez la localisation du téléphone.", "err");
  }

  /* ==================== Export Excel <LocalityID>.xlsx ==================== */
  var cachedTemplateBytes = null;

  async function exportRec(rec, share) {
    var lid = String((rec && rec.locality_id) || "").trim();
    if (!lid) {
      toast("Renseignez le Locality ID : le fichier exporté portera exactement son nom.", "err");
      if (state.rec === rec && state.screen === "editor") {
        state.page = 1;
        render();
        setTimeout(function () {
          var inp = $('input[data-field="locality_id"]');
          if (inp) { inp.focus(); inp.scrollIntoView(); }
        }, 80);
      }
      return null;
    }
    toast("Préparation de " + lid + ".xlsx…");
    try {
      var photoEntries = [];
      for (var i = 0; i < SLOTS.length; i++) {
        var key = SLOTS[i].key;
        // JAMAIS d'exemple : uniquement les emplacements contenant une vraie photo utilisateur.
        if (!rec.photos || !rec.photos[key]) continue;
        var blob = await getBlobForSlot(rec, key);
        if (blob) {
          photoEntries.push({ key: key, bytes: await IMG.blobToUint8(blob) });
        }
      }
      if (!cachedTemplateBytes) {
        cachedTemplateBytes = IMG.base64ToUint8(global.__TEMPLATE_B64 || "");
      }
      var out = await global.ExcelCore.buildReportWorkbook(global.JSZip, {
        templateBytes: cachedTemplateBytes,
        localityId: lid,
        data: rec.data || {},
        groups: GROUPS,
        photoAnchors: ANCHORS,
        photos: photoEntries
      });
      var bytes = out.bytes;
      var fileName = out.fileName; // Strictement <LocalityID>.xlsx
      var b64 = IMG.uint8ToBase64(bytes);
      var MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

      if (global.AndroidSave && typeof global.AndroidSave.save === "function") {
        if (share && typeof global.AndroidSave.share === "function") {
          global.AndroidSave.share(fileName, b64);
        } else {
          var resStr = global.AndroidSave.save(fileName, b64);
          try {
            var o = JSON.parse(resStr);
            toast(o.ok ? "✅ " + (o.message || fileName) : (o.message || "Sauvegarde impossible"), o.ok ? "ok" : "err");
          } catch (e) {
            toast("Fichier exporté : " + fileName);
          }
        }
      } else {
        var file = new File([bytes], fileName, { type: MIME });
        if (share && navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: fileName });
        } else {
          var url = URL.createObjectURL(new Blob([bytes], { type: MIME }));
          var a = document.createElement("a");
          a.className = "sut-export-download";
          a.href = url;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
          toast(fileName + " prêt !");
        }
      }
      return { fileName: fileName, size: bytes.length, photosCount: photoEntries.length };
    } catch (e) {
      if (e && e.name === "AbortError") return null;
      toast("Export échoué : " + ((e && e.message) || "erreur inconnue"), "err");
      return null;
    }
  }

  /* ==================== Modales : visionneuse, annotation, capture guidée ==================== */
  function closeModal() {
    stopGuideStream();
    state.modal = null;
    state.annotateUrl = null;
    var mr = document.getElementById("modal-root");
    if (mr) mr.innerHTML = "";
  }

  function openModal(m) {
    if (state.modal && state.modal.kind === "guide" && m.kind !== "guide") stopGuideStream();
    state.modal = m;
    renderModal();
  }

  function renderModal() {
    var mr = document.getElementById("modal-root");
    if (!mr) return;
    if (!state.modal) { mr.innerHTML = ""; return; }
    var m = state.modal;

    if (m.kind === "view") {
      mr.innerHTML = '<div class="modal-backdrop" data-act="close-modal" style="flex-direction:column;gap:12px">' +
        '<div style="max-width:96vw;max-height:88vh;display:flex;flex-direction:column;align-items:center;gap:10px">' +
          '<img src="' + esc(m.src) + '" alt="" style="max-width:100%;max-height:78vh;border-radius:14px;object-fit:contain;border:1px solid var(--line)" />' +
          '<div style="display:flex;gap:10px;align-items:center;color:#fff">' +
            (m.example ? '<span class="tag tag-gold">EXEMPLE — non exporté</span>' : '<span class="tag tag-ok">Photo du rapport</span>') +
            '<b>' + esc(m.label) + '</b><button type="button" class="btn btn-ghost btn-sm" data-act="close-modal">Fermer</button>' +
          "</div>" +
        "</div></div>";
      return;
    }

    if (m.kind === "confirm-delete") {
      mr.innerHTML = '<div class="modal-backdrop" data-act="close-modal"><div class="modal-box" style="max-width:400px;padding:22px">' +
        '<h3 style="margin-top:0">Supprimer ce rapport ?</h3>' +
        '<p class="mut" style="font-size:14px">Le rapport et ses photos seront supprimés. Action définitive.</p>' +
        '<div style="display:flex;gap:10px;justify-content:flex-end">' +
          '<button type="button" class="btn btn-ghost" data-act="close-modal">Annuler</button>' +
          '<button type="button" id="confirm-del-yes" class="btn btn-red" data-act="do-delete" data-id="' + esc(m.localId) + '">Supprimer</button>' +
        "</div></div></div>";
      return;
    }

    if (m.kind === "annotate") {
      var colors = ["#ff3b30", "#ffcc00", "#34c759", "#007aff", "#ffffff", "#000000", "#ff9500", "#af52de"];
      mr.innerHTML = '<div class="modal-backdrop modal-inline"><div class="modal-box" style="max-width:740px">' +
        '<div style="padding:12px 14px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">' +
          '<b>🎨 Annoter — ' + esc(labelOfSlot(m.slot)) + '</b>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-act="close-modal">Fermer</button></div>' +
        '<div style="padding:12px">' +
          '<div style="background:#050914;border-radius:12px;overflow:hidden;display:flex;justify-content:center;border:1px solid var(--line)">' +
            '<canvas id="annot-canvas" style="max-width:100%;max-height:50vh;touch-action:none;cursor:crosshair"></canvas>' +
          "</div>" +
          '<div class="hide-scroll" style="display:flex;gap:6px;overflow-x:auto;margin-top:10px">' +
            '<button type="button" class="pill on" data-annot-tool="pen">✏️ Stylo</button>' +
            '<button type="button" class="pill" data-annot-tool="arrow">➡️ Flèche</button>' +
            '<button type="button" class="pill" data-annot-tool="rect">⬜ Cadre</button>' +
          "</div>" +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' +
            colors.map(function (c, i) {
              return '<button type="button" data-annot-color="' + c + '" style="width:30px;height:30px;border-radius:50%;background:' + c + ';border:' + (i === 0 ? "3px solid #f59e0b" : "2px solid rgba(255,255,255,.35)") + ';cursor:pointer"></button>';
            }).join("") +
          "</div>" +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;justify-content:space-between">' +
            '<div style="display:flex;gap:6px">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-act="annot-undo">↩ Annuler</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-act="annot-clear">Effacer</button>' +
            "</div>" +
            '<button type="button" id="annot-save" class="btn btn-green" data-act="annot-save">✓ Enregistrer</button>' +
          "</div>" +
        "</div></div></div>";
      setTimeout(function () { initAnnotCanvas(m.slot); }, 30);
      return;
    }

    if (m.kind === "guide") {
      var curIdx = Math.max(0, SLOTS.findIndex(function (s) { return s.key === state.guideKey; }));
      mr.innerHTML = '<div class="modal-backdrop modal-inline" style="padding:0;align-items:stretch">' +
        '<div style="width:100%;height:100%;background:#050914;color:#eef2ff;display:flex;flex-direction:column">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px;border-bottom:1px solid rgba(255,255,255,.1)">' +
            '<div><div id="guide-title" style="font-weight:800;font-size:15px">' + esc(labelOfSlot(state.guideKey)) + "</div>" +
              '<div id="guide-sub" style="font-size:12px;color:#ffd166">' + (curIdx + 1) + "/" + SLOTS.length + " · " + esc((SLOTS[curIdx] || {}).group || "") + "</div></div>" +
            '<button type="button" class="btn btn-ghost btn-sm" data-act="close-modal">✕ Fermer</button>' +
          "</div>" +
          '<div style="position:relative;flex:1;min-height:0;background:#000;overflow:hidden">' +
            '<video id="guide-video" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover"></video>' +
            '<div id="guide-fallback" style="position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(5,9,20,.94);padding:22px;text-align:center">' +
              '<div style="font-size:38px">📷</div>' +
              '<p style="margin:0;color:#cbd5e1;font-size:14px;max-width:380px">Aperçu caméra indisponible. Utilisez l\'appareil photo du téléphone ou votre galerie : le bandeau azimut/GPS est ajouté automatiquement.</p>' +
              '<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">' +
                '<button type="button" class="btn" data-act="guide-cam-native">📷 Appareil photo natif</button>' +
                '<button type="button" class="btn btn-blue" data-act="guide-gal">🖼️ Galerie</button>' +
              "</div>" +
            "</div>" +
            '<div id="guide-hud" style="position:absolute;left:0;right:0;bottom:0;background:rgba(5,9,20,.68);padding:12px;font-family:monospace;font-size:12.5px"></div>' +
          "</div>" +
          '<div style="background:#070d1f;border-top:1px solid rgba(255,255,255,.12);padding-bottom:env(safe-area-inset-bottom)">' +
            '<div id="guide-slots" class="hide-scroll" style="display:flex;gap:8px;overflow-x:auto;padding:10px 12px 4px"></div>' +
            '<div style="display:flex;gap:8px;padding:6px 12px 10px;align-items:center">' +
              '<button type="button" class="btn btn-ghost" data-act="guide-gal" title="Importer depuis la galerie">🖼️</button>' +
              '<button type="button" class="btn btn-ghost" data-act="guide-cam-native" title="Appareil photo natif" style="padding:11px 12px">📷</button>' +
              '<button type="button" id="guide-shutter" class="btn btn-green btn-lg" style="flex:1" data-act="guide-shoot">● Capturer (' + (curIdx + 1) + "/" + SLOTS.length + ")</button>" +
            "</div>" +
          "</div>" +
        "</div></div>";
      renderGuideStrip();
      updateGuideHud();
      startGuideCamera();
    }
  }

  function renderGuideStrip() {
    var strip = $("#guide-slots");
    if (!strip || !state.rec) return;
    strip.innerHTML = SLOTS.map(function (s) {
      var taken = !!(state.rec.photos && state.rec.photos[s.key]);
      var active = s.key === state.guideKey;
      return '<button type="button" class="guide-slot" data-guide-slot="' + esc(s.key) + '" style="flex:none;width:76px;border-radius:10px;padding:0;overflow:hidden;position:relative;border:' +
        (active ? "2px solid #f59e0b" : "1px solid rgba(255,255,255,.18)") + ';background:#0a1230;color:#eef2ff;cursor:pointer">' +
        '<img src="img/examples/' + s.key + '.jpg" alt="" style="width:100%;height:44px;object-fit:cover;opacity:.45;filter:grayscale(1)" />' +
        '<span style="position:absolute;left:3px;top:2px;font-size:10px;font-weight:800;background:' + (taken ? "#16a34a" : "rgba(0,0,0,.65)") + ';border-radius:4px;padding:0 4px">' + (taken ? "✓" : "EX") + "</span>" +
        '<span style="display:block;font-size:10px;padding:3px 3px 5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(s.label) + "</span></button>";
    }).join("");
  }

  function updateGuideSelectionUI() {
    renderGuideStrip();
    updateGuideHud();
  }

  function updateGuideHud() {
    var hud = $("#guide-hud");
    if (!hud) return;
    var idx = Math.max(0, SLOTS.findIndex(function (s) { return s.key === state.guideKey; }));
    var titleEl = $("#guide-title"), subEl = $("#guide-sub"), sh = $("#guide-shutter");
    if (titleEl) titleEl.textContent = labelOfSlot(state.guideKey);
    if (subEl) subEl.textContent = (idx + 1) + "/" + SLOTS.length + " · " + ((SLOTS[idx] || {}).group || "");
    if (sh) sh.textContent = "● Capturer (" + (idx + 1) + "/" + SLOTS.length + ")";
    var az = state.guideHeading;
    var pos = state.guidePos;
    hud.innerHTML =
      '<div style="font-size:17px;font-weight:700;color:#ffd166">🧭 ' + (az != null ? Math.round(az) + "° " + IMG.compassDir(az) : "Boussole…") + "</div>" +
      "<div style='margin-top:3px'>" + (pos ? "Lat " + pos.lat.toFixed(6) + " · Lon " + pos.lon.toFixed(6) : "Recherche GPS…") + "</div>" +
      '<div style="color:#94a3b8">Alt ' + (pos && pos.alt != null ? Math.round(pos.alt) + " m" : "—") + "</div>";
  }

  async function startGuideCamera() {
    try {
      if (global.AndroidCamera && global.AndroidCamera.ensureCamera) global.AndroidCamera.ensureCamera();
    } catch (e) { /* ignore */ }
    var fb = $("#guide-fallback");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (fb) fb.style.display = "flex";
      return;
    }
    try {
      var stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      } catch (e1) {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (!state.modal || state.modal.kind !== "guide") { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      state.guideStream = stream;
      var v = $("#guide-video");
      if (v) { v.srcObject = stream; await v.play().catch(function () {}); }
    } catch (e) {
      if (fb) fb.style.display = "flex";
    }

    if (!state._guideOrientBound) {
      state._guideOrientBound = true;
      window.addEventListener("deviceorientation", function (e) {
        if (!state.modal || state.modal.kind !== "guide") return;
        var h = typeof e.webkitCompassHeading === "number" ? e.webkitCompassHeading : (e.alpha != null ? (360 - e.alpha) % 360 : null);
        if (h != null) { state.guideHeading = h; updateGuideHud(); }
      });
    }
    if (!state._guideGeoBound && navigator.geolocation) {
      state._guideGeoBound = true;
      navigator.geolocation.watchPosition(function (p) {
        state.guidePos = { lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy };
        if (state.modal && state.modal.kind === "guide") updateGuideHud();
      }, function () {}, { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 });
    }
  }

  function stopGuideStream() {
    if (state.guideStream) {
      state.guideStream.getTracks().forEach(function (t) { t.stop(); });
      state.guideStream = null;
    }
  }

  function advanceGuideToNext() {
    var idx = SLOTS.findIndex(function (s) { return s.key === state.guideKey; });
    var next = SLOTS[idx + 1];
    if (next) {
      state.guideKey = next.key;
      if (state.modal && state.modal.kind === "guide") updateGuideSelectionUI();
    }
  }

  async function shootGuideVideo() {
    var v = $("#guide-video");
    if (v && v.videoWidth && state.guideStream) {
      try {
        var c = document.createElement("canvas");
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        var b = await new Promise(function (res) { c.toBlob(res, "image/jpeg", 0.95); });
        var az = state.guideHeading != null ? state.guideHeading : (state.guideKey.indexOf("az_") === 0 ? Number(state.guideKey.slice(3)) : null);
        var res2 = await IMG.processPhoto(b, { az: az, pos: state.guidePos || currentGpsForStamp(), stamp: true });
        await handleProcessedForSlot(state.guideKey, res2.blob, res2.meta);
        advanceGuideToNext();
        return;
      } catch (e) { /* fallback ci-dessous */ }
    }
    $("#inp-cam").click();
  }

  /* ---------- Annotation canvas (sans window.prompt, 100 % WebView) ---------- */
  function initAnnotCanvas(slot) {
    var canvas = $("#annot-canvas");
    var srcUrl = state.annotateUrl;
    if (!canvas || !srcUrl) return;
    var ctx = canvas.getContext("2d");
    var strokes = [];
    var cur = null;
    var tool = "pen", color = "#ff3b30";
    var img = new Image();
    img.onload = function () {
      var sc = Math.min(1, 1400 / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * sc);
      canvas.height = Math.round(img.height * sc);
      redraw();
    };
    img.src = srcUrl;

    function drawStroke(s, scale) {
      ctx.strokeStyle = s.color; ctx.fillStyle = s.color;
      ctx.lineWidth = s.size * scale; ctx.lineCap = "round"; ctx.lineJoin = "round";
      if (s.t === "pen") {
        ctx.beginPath();
        s.pts.forEach(function (p, i) { i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
        ctx.stroke();
      } else if (s.t === "rect") {
        ctx.strokeRect(s.a[0], s.a[1], s.b[0] - s.a[0], s.b[1] - s.a[1]);
      } else if (s.t === "arrow") {
        var x1 = s.a[0], y1 = s.a[1], x2 = s.b[0], y2 = s.b[1];
        var ang = Math.atan2(y2 - y1, x2 - x1), head = s.size * scale * 4;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(ang - 0.45), y2 - head * Math.sin(ang - 0.45));
        ctx.lineTo(x2 - head * Math.cos(ang + 0.45), y2 - head * Math.sin(ang + 0.45));
        ctx.closePath(); ctx.fill();
      }
    }
    function redraw(extra) {
      if (!img.width) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var sc = canvas.width / 800;
      strokes.forEach(function (s) { drawStroke(s, sc); });
      if (extra) drawStroke(extra, sc);
    }
    function coords(e) {
      var r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height];
    }
    canvas.onpointerdown = function (e) {
      e.preventDefault();
      var p = coords(e);
      if (tool === "pen") cur = { t: "pen", color: color, size: 6, pts: [p] };
      else cur = { t: tool, color: color, size: 6, a: p, b: p };
      if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) {} }
    };
    canvas.onpointermove = function (e) {
      if (!cur) return;
      var p = coords(e);
      if (cur.t === "pen") cur.pts.push(p); else cur.b = p;
      redraw(cur);
    };
    canvas.onpointerup = function () { if (cur) { strokes.push(cur); cur = null; } };

    state._annotApi = {
      setTool: function (t) { tool = t; },
      setColor: function (c) { color = c; },
      undo: function () { strokes.pop(); redraw(); },
      clear: function () { strokes = []; redraw(); },
      save: function () {
        canvas.toBlob(function (b) {
          if (!b) return;
          var prev = (state.rec && state.rec.photos[slot]) || {};
          closeModal();
          handleProcessedForSlot(slot, b, { az: prev.az, lat: prev.lat, lon: prev.lon, alt: prev.alt }).then(function () {
            toast("Annotation enregistrée !");
          });
        }, "image/jpeg", 0.9);
      }
    };
  }

  /* ==================== Navigation & événements ==================== */
  async function goBackFromEditor() {
    if (!state.rec) { await enterApp(); return; }
    clearTimeout(state.saveTimer);
    clearTimeout(state.syncTimer);
    await S.saveLocalSurvey(state.rec);
    await enterApp();
  }

  global.goBackApp = function () {
    if (state.modal) { closeModal(); renderModal(); return true; }
    if (state.screen === "editor") { goBackFromEditor(); return true; }
    return false;
  };

  function handleAction(act, target) {
    var id = target.getAttribute("data-id");
    if (act === "theme") return cycleTheme();
    if (act === "open-lovable-site") {
      if (global.AndroidApp && typeof global.AndroidApp.loadSite === "function") {
        global.AndroidApp.loadSite("https://ota-sut5g.lovable.app/");
      } else {
        global.open("https://ota-sut5g.lovable.app/", "_blank");
      }
      return;
    }
    if (act === "auth-mode") {
      state.authMode = target.getAttribute("data-mode") || "in";
      state.authUsername = $("#auth-username") ? $("#auth-username").value : state.authUsername;
      state.authError = "";
      render();
      return;
    }
    if (act === "toggle-pwd") {
      var p = $("#auth-password");
      if (p) {
        p.type = p.type === "password" ? "text" : "password";
        target.textContent = p.type === "password" ? "👁️" : "🙈";
      }
      return;
    }
    if (act === "logout") {
      S.signOut().then(function () {
        state.session = null; state.userId = ""; state.list = []; state.rec = null;
        state.screen = "auth"; state.syncLabel = "";
        render();
      });
      return;
    }
    if (act === "sync") return syncNow();
    if (act === "new-report") return createNewReport();
    if (act === "open") {
      var rec = state.list.filter(function (r) { return r.localId === id; })[0];
      if (rec) openEditorRecord(rec);
      return;
    }
    if (act === "export-item") {
      var r2 = state.list.filter(function (r) { return r.localId === id; })[0];
      if (r2) return exportRec(r2, false);
      return;
    }
    if (act === "ask-delete") return openModal({ kind: "confirm-delete", localId: id });
    if (act === "delete-current") return openModal({ kind: "confirm-delete", localId: state.rec.localId });
    if (act === "do-delete") {
      var targetRec = state.list.filter(function (r) { return r.localId === id; })[0] || state.rec;
      if (targetRec) S.deleteSurvey(targetRec).then(function () { closeModal(); renderModal(); return enterApp(); });
      return;
    }
    if (act === "close-modal") { closeModal(); renderModal(); return; }
    if (act === "back") return goBackFromEditor();
    if (act === "tab") {
      state.page = Number(target.getAttribute("data-page")) === 2 ? 2 : 1;
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (act === "fill-locality") { fillFromLocality(state.rec.locality_id); return; }
    if (act === "pick-loc") { fillFromLocality(target.getAttribute("data-loc")); return; }
    if (act === "gps") return fillGps();
    if (act === "cam" || act === "gal") {
      state.pendingSlot = target.getAttribute("data-slot");
      var inp = document.getElementById(act === "cam" ? "inp-cam" : "inp-gal");
      if (inp) inp.click();
      return;
    }
    if (act === "multi-gal") {
      state.multiTargets = [];
      $("#inp-multi").click();
      return;
    }
    if (act === "group-gal") {
      var gName = target.getAttribute("data-group");
      state.multiTargets = SLOTS.filter(function (s) { return s.group === gName; }).map(function (s) { return s.key; });
      $("#inp-multi").click();
      return;
    }
    if (act === "guide") return openGuideModal();
    if (act === "group-guide") {
      var gn = target.getAttribute("data-group");
      var firstEmpty = SLOTS.filter(function (s) { return s.group === gn && !(state.rec.photos && state.rec.photos[s.key]); })[0] ||
                       SLOTS.filter(function (s) { return s.group === gn; })[0];
      return openGuideModal(firstEmpty ? firstEmpty.key : undefined);
    }
    if (act === "view-photo") {
      var sk = target.getAttribute("data-slot");
      var hasReal = !!(state.rec.photos && state.rec.photos[sk]);
      var src = hasReal ? state.photoUrls[sk] : "img/examples/" + sk + ".jpg";
      if (!src) { getBlobForSlot(state.rec, sk).then(function (b) { if (b) { state.photoUrls[sk] = URL.createObjectURL(b); openModal({ kind: "view", src: state.photoUrls[sk], label: labelOfSlot(sk), example: false }); } }); return; }
      openModal({ kind: "view", src: src, label: labelOfSlot(sk), example: !hasReal });
      return;
    }
    if (act === "rm-photo") return removePhotoSlot(target.getAttribute("data-slot"));
    if (act === "annotate") {
      var slotA = target.getAttribute("data-slot");
      getBlobForSlot(state.rec, slotA).then(function (blob) {
        if (!blob) { toast("Photo non disponible hors-ligne", "err"); return; }
        if (state.annotateUrl) URL.revokeObjectURL(state.annotateUrl);
        state.annotateUrl = URL.createObjectURL(blob);
        openModal({ kind: "annotate", slot: slotA });
      });
      return;
    }
    if (act === "annot-undo") { if (state._annotApi) state._annotApi.undo(); return; }
    if (act === "annot-clear") { if (state._annotApi) state._annotApi.clear(); return; }
    if (act === "annot-save") { if (state._annotApi) state._annotApi.save(); return; }
    if (act === "export") return exportRec(state.rec, false);
    if (act === "share") return exportRec(state.rec, true);
    if (act === "guide-shoot") return shootGuideVideo();
    if (act === "guide-cam-native") {
      state.pendingSlot = state.guideKey;
      $("#inp-cam").click();
      return;
    }
    if (act === "guide-gal") {
      state.pendingSlot = state.guideKey;
      $("#inp-gal").click();
      return;
    }
  }

  function openGuideModal(startKey) {
    var firstEmpty = SLOTS.filter(function (s) { return !(state.rec.photos && state.rec.photos[s.key]); })[0];
    state.guideKey = startKey || (firstEmpty ? firstEmpty.key : SLOTS[0].key);
    openModal({ kind: "guide" });
  }

  function bindEvents() {
    if (state._eventsBound) return;
    state._eventsBound = true;

    document.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      // Empêcher la fermeture de modale quand on clique dans la boîte
      if (t.closest(".modal-box") && t.closest("[data-act='close-modal']") === null) {
        // ok : les boutons internes gèrent eux-mêmes leur action
      }

      var sugg = t.closest("[data-sugg-field]");
      if (sugg) {
        setFieldValue(sugg.getAttribute("data-sugg-field"), sugg.getAttribute("data-sugg-val"), true);
        return;
      }
      var pick = t.closest("[data-loc-pick]");
      if (pick) { fillFromLocality(pick.getAttribute("data-loc-pick")); return; }

      var fg = t.closest("[data-filter-group]");
      if (fg) { state.photoFilter = fg.getAttribute("data-filter-group"); render(); return; }

      var gs = t.closest("[data-guide-slot]");
      if (gs) { state.guideKey = gs.getAttribute("data-guide-slot"); updateGuideSelectionUI(); return; }

      var at = t.closest("[data-annot-tool]");
      if (at) {
        if (state._annotApi) state._annotApi.setTool(at.getAttribute("data-annot-tool"));
        $$("[data-annot-tool]").forEach(function (b) { b.classList.toggle("on", b === at); });
        return;
      }
      var ac = t.closest("[data-annot-color]");
      if (ac) {
        if (state._annotApi) state._annotApi.setColor(ac.getAttribute("data-annot-color"));
        $$("[data-annot-color]").forEach(function (b) { b.style.border = b === ac ? "3px solid #f59e0b" : "2px solid rgba(255,255,255,.35)"; });
        return;
      }

      var actEl = t.closest("[data-act]");
      if (actEl) {
        var act = actEl.getAttribute("data-act");
        // Ne pas fermer si le clic sur fond de modale vient d'un enfant interne
        if (act === "close-modal" && actEl.classList.contains("modal-backdrop") && t !== actEl) return;
        handleAction(act, actEl);
      }
    });

    document.addEventListener("submit", function (e) {
      if (e.target && e.target.id === "auth-form") { e.preventDefault(); handleAuthSubmit(); }
    });

    document.addEventListener("input", function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === "list-search") {
        state.search = t.value;
        var q = state.search.trim().toLowerCase();
        $$("[data-report-card]").forEach(function (card) {
          card.style.display = !q || card.textContent.toLowerCase().indexOf(q) >= 0 ? "" : "none";
        });
        return;
      }
      if (t.hasAttribute && t.hasAttribute("data-field")) {
        var key = t.getAttribute("data-field");
        setFieldValue(key, t.value, false);
      }
    });

    document.addEventListener("focusout", function (e) {
      var t = e.target;
      if (t && t.hasAttribute && t.hasAttribute("data-field") && t.getAttribute("data-field") !== "locality_id") {
        rememberValue(t.getAttribute("data-field"), t.value);
      }
    });

    document.getElementById("inp-cam").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) handleFileForSlot(state.pendingSlot, f, true);
    });
    document.getElementById("inp-gal").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (f) handleFileForSlot(state.pendingSlot, f, !!(state.modal && state.modal.kind === "guide"));
    });
    document.getElementById("inp-multi").addEventListener("change", function (e) {
      var files = e.target.files;
      var targets = state.multiTargets;
      e.target.value = "";
      if (files && files.length) handleMultiFiles(files, targets);
    });

    window.addEventListener("online", function () { state.online = true; syncNow(); });
    window.addEventListener("offline", function () { state.online = false; state.syncLabel = "Hors-ligne — enregistré localement"; renderHeaderStatusOnly(); });
  }

  async function boot() {
    if (state.booted) return;
    state.booted = true;
    bindEvents();

    setTimeout(function () {
      var sp = document.getElementById("splash");
      if (sp) sp.classList.add("hide");
    }, 650);

    try {
      var session = await S.getSession();
      if (session && session.user) {
        state.session = session;
        state.userId = session.user.id;
        state.username = (session.user.user_metadata && session.user.user_metadata.username) || (session.user.email || "").split("@")[0] || "";
        await loadHistory();
        await enterApp();
      } else {
        state.screen = "auth";
        render();
      }
      try {
        S.client().auth.onAuthStateChange(function (evt, sess) {
          if (evt === "SIGNED_OUT") {
            state.session = null; state.userId = ""; state.rec = null; state.list = [];
            state.screen = "auth"; state.authBusy = false;
            render();
          }
        });
      } catch (e) { /* ignore */ }
    } catch (e) {
      state.screen = "auth";
      render();
    }

    if (location.protocol === "http:" || location.protocol === "https:") {
      if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  global.SutApp = {
    boot: boot,
    state: state,
    exportRec: exportRec,
    createNewReport: createNewReport,
    render: render
  };

  if (!global.__SUT_MANUAL_BOOT) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
})(typeof window !== "undefined" ? window : globalThis);
