/* Test de fumée UI complet (jsdom) — exécute le vrai code de user-app/. */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const JSZip = require("jszip");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..");
const APP = path.join(ROOT, "user-app");

const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));

function makeDom(mockSession) {
  const html = fs.readFileSync(path.join(APP, "index.html"), "utf8");
  const dom = new JSDOM(html, {
    url: "file:///android_asset/www/index.html",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;

  // Polyfills WebView non fournis par jsdom (canvas / bitmap)
  let blobSeq = 0;
  window.scrollTo = () => {};
  window.URL.createObjectURL = () => "blob:mock-" + (++blobSeq);
  window.URL.revokeObjectURL = () => {};
  window.createImageBitmap = async () => ({ width: 800, height: 600, close() {} });
  const ctx2d = () => ({
    drawImage() {}, fillRect() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, strokeRect() {}, closePath() {}, fill() {}, scale() {}, translate() {}, rotate() {},
  });
  window.HTMLCanvasElement.prototype.getContext = ctx2d;
  window.HTMLCanvasElement.prototype.toBlob = function (cb) {
    cb(new window.Blob([new Uint8Array(300)], { type: "image/jpeg" }));
  };
  window.HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AAAA";
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true }); // hors-ligne déterministe

  const scripts = [
    "vendor/supabase.js",
    "vendor/jszip.min.js",
    "supabase-config.js",
    "js/fields-data.js",
    "js/template-b64.js",
    "js/excel-core.js",
    "js/image.js",
    "js/storage.js",
  ];
  for (const s of scripts) {
    window.eval(fs.readFileSync(path.join(APP, s), "utf8"));
  }
  // Exécuter JSZip/ExcelCore dans le realm Node du test pour éviter les artefacts multi-realm de jsdom.
  window.JSZip = JSZip;
  const realCore = require(path.join(APP, "js/excel-core.js"));
  window.ExcelCore = {
    ...realCore,
    buildReportWorkbook: (jszip, opts) => realCore.buildReportWorkbook(JSZip, {
      ...opts,
      templateBytes: Buffer.from(Array.from(opts.templateBytes)),
      photos: opts.photos.map(p => ({ key: p.key, bytes: Buffer.from(Array.from(p.bytes)) })),
    }),
  };
  window.__SUT_MANUAL_BOOT = true;
  window.eval(fs.readFileSync(path.join(APP, "js/app.js"), "utf8"));

  // Mock réseau : aucune requête externe pendant les tests
  const S = window.SutStorage;
  S.getSession = async () => mockSession;
  S.client = () => ({
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
    },
    from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }),
  });
  return dom;
}

(async () => {
  // ---- 1. Écran de connexion (pas de session) ----
  const dom1 = makeDom(null);
  const w1 = dom1.window, d1 = w1.document;
  await w1.SutApp.boot();
  assert(d1.getElementById("auth-username"), "Champ nom d'utilisateur présent");
  assert(d1.getElementById("auth-password"), "Champ mot de passe présent");
  assert(d1.getElementById("auth-submit"), "Bouton Se connecter présent");
  assert.strictEqual(w1.SutStorage.emailFor("Zimou"), "zimou@sut-survey.app", "Format email identique à ota-sut5g.lovable.app");

  // Basculer en mode création de compte puis login mocké
  d1.getElementById("auth-mode-up").click();
  assert(d1.getElementById("auth-submit").textContent.includes("Créer mon compte"));
  const sess = { access_token: "tok", user: { id: "user-A-uuid", email: "zimou@sut-survey.app", user_metadata: { username: "zimou" } } };
  w1.SutStorage.signUp = async (u) => {
    assert.strictEqual(u.toLowerCase(), "zimou");
    return { session: sess };
  };
  d1.getElementById("auth-username").value = "Zimou";
  d1.getElementById("auth-password").value = "secret123";
  d1.getElementById("auth-form").dispatchEvent(new w1.Event("submit", { bubbles: true, cancelable: true }));
  await tick(120);
  assert.strictEqual(w1.SutApp.state.screen, "list", "Connecté → écran Mes rapports (authError: " + w1.SutApp.state.authError + ")");
  assert.strictEqual(w1.SutApp.state.username, "zimou", "Pseudo récupéré de user_metadata");

  // ---- 2. Isolation entre collègues dans le stockage local ----
  await w1.SutStorage.saveLocalSurvey({
    localId: "loc-other", id: "srv-other", user_id: "user-B-collegue",
    locality_id: "Lot n°99_1749", data: { locality_name: "Privé collègue B" }, photos: {},
    updated_at: new Date().toISOString(), dirty: false,
  });
  const mineOnly = await w1.SutStorage.listLocalSurveys("user-A-uuid");
  assert(mineOnly.every(r => r.user_id === "user-A-uuid"), "Aucun mélange de rapports entre utilisateurs");

  // ---- 3. Nouveau rapport : TOUTES les cases VIDES, suggestions présentes ----
  d1.getElementById("btn-new-report").click();
  await tick(80);
  assert.strictEqual(w1.SutApp.state.screen, "editor");
  assert.strictEqual(w1.SutApp.state.page, 1);
  const p1Inputs = Array.from(d1.querySelectorAll("input[data-field]"));
  assert.strictEqual(p1Inputs.length, 17, "17 champs sur Page 1 (Locality ID + 3 garde + 13 infos)");
  for (const inp of p1Inputs) {
    assert.strictEqual(inp.value, "", `Case vide attendue sur Page 1 : ${inp.getAttribute("data-field")}`);
  }
  assert(d1.querySelectorAll(".sugg-chip").length > 20, "Suggestions visibles sous les cases vides");

  // Autocomplétion Locality ID
  d1.querySelector('[data-act="pick-loc"][data-loc="Lot n°116_2033"]').click();
  assert.strictEqual(w1.SutApp.state.rec.locality_id, "Lot n°116_2033");

  // Revenir à un rapport totalement vide pour la suite
  w1.SutApp.state.rec.locality_id = "";
  w1.SutApp.state.rec.data = {};
  w1.SutApp.render();

  // ---- 4. Page 2 : champs vides, 29 EXEMPLE non sauvegardés, boutons caméra + galerie ----
  d1.getElementById("tab-page-2").click();
  assert.strictEqual(w1.SutApp.state.page, 2);
  const p2Inputs = Array.from(d1.querySelectorAll("input[data-field]"));
  assert.strictEqual(p2Inputs.length, 20, "20 champs sur Page 2 (15 terrain + 5 réseau)");
  for (const inp of p2Inputs) assert.strictEqual(inp.value, "", `Case vide attendue Page 2 : ${inp.getAttribute("data-field")}`);
  assert.strictEqual(d1.querySelectorAll("[data-slot-card]").length, 29, "29 emplacements photos");
  assert.strictEqual(d1.querySelectorAll(".exemple-badge").length, 29, "29 badges EXEMPLE affichés quand vide");
  assert.strictEqual(d1.querySelectorAll(".real-badge").length, 0, "Aucune vraie photo au départ");
  assert.strictEqual(Object.keys(w1.SutApp.state.rec.photos).length, 0, "Les exemples ne sont PAS dans rec.photos");
  assert.strictEqual(d1.querySelectorAll('[data-act="cam"]').length, 29, "29 boutons Appareil photo");
  assert.strictEqual(d1.querySelectorAll('[data-act="gal"]').length, 29, "29 boutons Galerie");

  // Suggestion cliquable remplit un champ
  d1.querySelector('.sugg-chip[data-sugg-field="soil_type"]').click();
  assert.strictEqual(d1.querySelector('input[data-field="soil_type"]').value, "Normal Soil");

  // ---- 5. Import via GALERIE sur 2 emplacements → EXEMPLE disparaît, vraie photo remplace ----
  for (const slot of ["az_0", "power_access_1"]) {
    d1.querySelector(`[data-act="gal"][data-slot="${slot}"]`).click();
    const fi = d1.getElementById("inp-gal");
    const fakeFile = new w1.File([new Uint8Array(500)], `${slot}.jpg`, { type: "image/jpeg" });
    Object.defineProperty(fi, "files", { value: [fakeFile], configurable: true });
    fi.dispatchEvent(new w1.Event("change", { bubbles: true }));
    await tick(120);
  }
  assert(w1.SutApp.state.rec.photos.az_0 && w1.SutApp.state.rec.photos.power_access_1, "2 vraies photos enregistrées");
  assert.strictEqual(d1.querySelectorAll('[data-slot-card] .real-badge').length, 2, "2 badges Photo réelle");
  assert.strictEqual(d1.querySelectorAll('[data-slot-card] .exemple-badge').length, 27, "27 exemples restants (remplacés par les vraies photos)");

  // cleanRemotePhotos ne pousse jamais d'entrée localOnly non téléversée au site Lovable
  const clean = w1.SutStorage.cleanRemotePhotos(w1.SutApp.state.rec.photos);
  assert.strictEqual(Object.keys(clean).length, 0, "Aucune photo non uploadée envoyée dans surveys.photos");

  // ---- 6. Export : nom = Locality ID, et SEULEMENT les 2 vraies photos dans le xlsx ----
  let nativeSaved = null;
  w1.AndroidSave = {
    save(name, b64) { nativeSaved = { name, b64 }; return JSON.stringify({ ok: true, message: "Téléchargements/SUT Site Survey/" + name }); },
    share() {},
  };
  d1.querySelector('[data-act="tab"][data-page="1"]').click();
  const lidInput = d1.querySelector('input[data-field="locality_id"]');
  lidInput.value = "Lot n°116_2033";
  lidInput.dispatchEvent(new w1.Event("input", { bubbles: true }));
  await tick(450); // laisser le debounce de sauvegarde locale s'exécuter
  d1.getElementById("btn-export").click();
  await tick(900);
  assert(nativeSaved, "Pont natif AndroidSave.save appelé dans l'APK");
  assert.strictEqual(nativeSaved.name, "Lot n°116_2033.xlsx", "Fichier natif nommé exactement <LocalityID>.xlsx");
  const zip = await JSZip.loadAsync(Buffer.from(nativeSaved.b64, "base64"));
  const drawing = await zip.file("xl/drawings/drawing1.xml").async("string");
  assert.strictEqual((drawing.match(/<xdr:pic>/g) || []).length, 2, "SEULEMENT les 2 vraies photos exportées — zéro EXEMPLE !");

  // Export navigateur (sans pont natif)
  delete w1.AndroidSave;
  let browserDownload = "";
  w1.HTMLAnchorElement.prototype.click = function () { if (this.download) browserDownload = this.download; };
  w1.SutApp.state.rec.locality_id = "Lot n°150_2631";
  await w1.SutApp.exportRec(w1.SutApp.state.rec, false);
  assert.strictEqual(browserDownload, "Lot n°150_2631.xlsx", "Téléchargement navigateur nommé <LocalityID>.xlsx");

  // ---- 7. Bouton Retour Android (goBackApp) ----
  const handled = w1.goBackApp();
  await tick(80);
  assert.strictEqual(handled, true);
  assert.strictEqual(w1.SutApp.state.screen, "list", "goBackApp revient à la liste");

  console.log("UI-SMOKE OK : login par utilisateur, isolation, cases vides + suggestions, 29 EXEMPLE non exportés, caméra+galerie, <LocalityID>.xlsx vérifiés.");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
