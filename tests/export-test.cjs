const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const JSZip = require("jszip");

const ROOT = path.join(__dirname, "..");
const { buildReportWorkbook } = require(path.join(ROOT, "user-app/js/excel-core.js"));

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "user-app/js/fields-data.js"), "utf8"), ctx);
const schema = ctx.window.__REPORT_SCHEMA;
const locs = ctx.window.__LOCALITIES;

(async () => {
  const cfg = fs.readFileSync(path.join(ROOT, "user-app/supabase-config.js"), "utf8");
  assert(cfg.includes("itievawlkonljeagaoca"), "Mauvaise URL Supabase (doit être celle de ota-sut5g.lovable.app)");
  assert(!/service_role|sb_secret_/i.test(cfg), "Clé privilégiée interdite dans user-app");

  assert.strictEqual(Object.keys(locs).length, 1600, "1600 localités attendues");
  assert.strictEqual(schema.photoSlots.length, 29, "29 emplacements photos attendus");
  const fieldCount = 1 + schema.coverFields.filter(f => f.key !== "locality_id").length +
    schema.fieldGroups.reduce((a, g) => a + g.fields.length, 0);
  assert.strictEqual(fieldCount, 37, "37 champs au total attendus");

  const tctx = { window: {} };
  vm.createContext(tctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "user-app/js/template-b64.js"), "utf8"), tctx);
  const tpl = Buffer.from(tctx.window.__TEMPLATE_B64, "base64");

  // 1) Export complet avec 2 photos réelles
  const r1 = await buildReportWorkbook(JSZip, {
    templateBytes: tpl,
    localityId: "Lot n°116_2033",
    data: { locality_name: "Belfil", site_type: "GF", longitude: "4.615382", latitude: "35.994189", subcontractor_rep: "Zimou" },
    groups: schema.fieldGroups,
    photoAnchors: schema.photoAnchors,
    photos: [
      { key: "az_0", bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, "user-app/img/examples/az_0.jpg"))) },
      { key: "site_location", bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, "user-app/img/examples/site_location.jpg"))) },
    ],
  });
  assert.strictEqual(r1.fileName, "Lot n°116_2033.xlsx", "Nom du fichier = Locality ID exact");
  const z1 = await JSZip.loadAsync(r1.bytes);
  const s3 = await z1.file("xl/worksheets/sheet3.xml").async("string");
  const s4 = await z1.file("xl/worksheets/sheet4.xml").async("string");
  assert(s3.includes("Lot n°116_2033"), "Locality ID en B3 de FACE PAGE");
  assert(s4.includes("Belfil"), "locality_name en B4 de Report");
  assert(s4.includes('>4.615382</v>'), "Longitude numérique en B6");
  const hf = s4.indexOf("<headerFooter");
  const dr = s4.indexOf("<drawing ");
  assert(hf > -1 && dr > hf, "<drawing> placé après <headerFooter> (schéma OOXML valide)");
  const drawingXml = await z1.file("xl/drawings/drawing1.xml").async("string");
  assert.strictEqual((drawingXml.match(/<xdr:pic>/g) || []).length, 2, "2 photos ancrées");
  const wb = await z1.file("xl/workbook.xml").async("string");
  assert(wb.includes("Report!$A$1:$F$78"), "Zone d'impression étendue à la ligne Speed Test");

  // 2) Export cases vides sans aucune photo réelle : aucune valeur d'exemple ne fuit !
  const r2 = await buildReportWorkbook(JSZip, {
    templateBytes: tpl,
    localityId: "Lot n°99_1749",
    data: {},
    groups: schema.fieldGroups,
    photoAnchors: schema.photoAnchors,
    photos: [],
  });
  assert.strictEqual(r2.fileName, "Lot n°99_1749.xlsx");
  const z2 = await JSZip.loadAsync(r2.bytes);
  const s4b = await z2.file("xl/worksheets/sheet4.xml").async("string");
  assert(!s4b.includes("<drawing "), "Aucun dessin quand 0 photo réelle");
  assert(!s4b.includes("Belfil") && !s4b.includes("Normal Soil") && !s4b.includes("Privite"), "Aucune valeur d'exemple dans les cases vides !");
  assert(s4b.includes(">NA</t>"), "Speed Test vide = NA");
  console.log("EXPORT-TEST OK : nom <LocalityID>.xlsx, cellules, ancres OOXML et zéro fuite d'exemple vérifiés.");
})().catch(e => { console.error(e); process.exit(1); });
