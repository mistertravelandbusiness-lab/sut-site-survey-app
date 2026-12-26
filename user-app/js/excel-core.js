/* Moteur d'export Excel SUT Site Survey — méthode XML préservant le modèle officiel (JSZip).
 * UMD : fonctionne en Node (CommonJS), navigateur (window.ExcelCore) et WebView Android.
 * Ne reçoit que les VRAIES photos prises par l'utilisateur (jamais les images EXEMPLE).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ExcelCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function escXml(e) {
    return String(e)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  }

  function colNum(colLetters) {
    let n = 0;
    for (const ch of colLetters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  }

  function parseRef(ref) {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (!m) throw new Error("Bad cell ref " + ref);
    return { col: colNum(m[1]), row: Number(m[2]) };
  }

  function topLeftOfMerge(xml, ref) {
    const { col, row } = parseRef(ref);
    for (const m of xml.matchAll(/<mergeCell ref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
      const a = parseRef(m[1]);
      const b = parseRef(m[2]);
      if (col >= a.col && col <= b.col && row >= a.row && row <= b.row) return m[1];
    }
    return ref;
  }

  function excelSerial(d) {
    return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
  }

  function buildCell(ref, attrs, value) {
    const sMatch = /\ss="\d+"/.exec(attrs || "");
    const s = sMatch ? sMatch[0] : "";
    if (value === null || value === undefined || value === "") return `<c r="${ref}"${s}/>`;
    if (value instanceof Date) return `<c r="${ref}"${s}><v>${excelSerial(value)}</v></c>`;
    if (typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escXml(String(value))}</t></is></c>`;
  }

  function cellRegex(ref) {
    return new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`);
  }
  function rowRegex(rowNum) {
    return new RegExp(`<row r="${rowNum}"([^>]*?)(?:/>|>([\\s\\S]*?)</row>)`);
  }

  function setCell(xml, ref, value) {
    const target = topLeftOfMerge(xml, ref);
    const rx = cellRegex(target);
    const found = rx.exec(xml);
    if (found) {
      return xml.slice(0, found.index) + buildCell(target, found[1] || "", value) + xml.slice(found.index + found[0].length);
    }
    if (value === null || value === undefined || value === "") return xml;
    const { col, row } = parseRef(target);
    const newCell = buildCell(target, "", value);
    const rm = rowRegex(row).exec(xml);
    if (rm) {
      const attrs = rm[1] || "";
      const inner = rm[2] || "";
      let insertAt = inner.length;
      for (const cm of inner.matchAll(/<c r="([A-Z]+)\d+"/g)) {
        if (colNum(cm[1]) > col) {
          insertAt = cm.index || 0;
          break;
        }
      }
      const merged = inner.slice(0, insertAt) + newCell + inner.slice(insertAt);
      const cleanAttrs = attrs.replace(/\sspans="[^"]*"/, "");
      return xml.slice(0, rm.index) + `<row r="${row}"${cleanAttrs}>${merged}</row>` + xml.slice(rm.index + rm[0].length);
    }
    let insertPos = -1;
    for (const rmAll of xml.matchAll(/<row r="(\d+)"/g)) {
      if (Number(rmAll[1]) > row) {
        insertPos = rmAll.index;
        break;
      }
    }
    const newRow = `<row r="${row}">${newCell}</row>`;
    if (insertPos === -1) {
      if (xml.includes("<sheetData/>")) return xml.replace("<sheetData/>", `<sheetData>${newRow}</sheetData>`);
      insertPos = xml.indexOf("</sheetData>");
    }
    return xml.slice(0, insertPos) + newRow + xml.slice(insertPos);
  }

  function appendRows(xml, rowsXml) {
    if (xml.includes("<sheetData/>")) return xml.replace("<sheetData/>", `<sheetData>${rowsXml}</sheetData>`);
    const idx = xml.indexOf("</sheetData>");
    if (idx === -1) throw new Error("sheetData manquant");
    return xml.slice(0, idx) + rowsXml + xml.slice(idx);
  }

  function addMerge(xml, ref) {
    const tag = `<mergeCell ref="${ref}"/>`;
    const rx = /<mergeCells count="(\d+)"\s*>/;
    const m = rx.exec(xml);
    if (m) return xml.replace(rx, `<mergeCells count="${Number(m[1]) + 1}">${tag}`);
    if (xml.includes("<mergeCells")) return xml.replace(/<mergeCells[^>]*>/, (t) => t.replace("/>", ">") + tag);
    // Insert mergeCells right after </sheetData> (OOXML schema order)
    return xml.replace("</sheetData>", `</sheetData><mergeCells count="1">${tag}</mergeCells>`);
  }

  const EMU_PER_PX = 9525;
  const EMU_PER_PT = 12700;

  function colWidthEmu(xml, colOneBased) {
    let width = Number((/defaultColWidth="([\d.]+)"/.exec(xml) || [])[1] || 8.43);
    for (const m of xml.matchAll(/<col\s[^>]*>/g)) {
      const min = Number((/min="(\d+)"/.exec(m[0]) || [])[1]);
      const max = Number((/max="(\d+)"/.exec(m[0]) || [])[1]);
      const w = Number((/width="([\d.]+)"/.exec(m[0]) || [])[1]);
      if (colOneBased >= min && colOneBased <= max && w) width = w;
    }
    return Math.round(Math.trunc(width * 7 + 5) * EMU_PER_PX);
  }

  function rowHeightEmu(xml, rowOneBased) {
    const tag = (new RegExp(`<row r="${rowOneBased}"[^>]*>`).exec(xml) || [])[0];
    const h = Number((tag && (/\sht="([\d.]+)"/.exec(tag) || [])[1]) || (/defaultRowHeight="([\d.]+)"/.exec(xml) || [])[1] || 15);
    return Math.round(h * EMU_PER_PT);
  }

  function drawingXml(sheetXml, images) {
    const pad = 3 * EMU_PER_PX;
    const body = images
      .map((img, idx) => {
        const pic =
          `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${idx + 2}" name="Photo ${idx + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
          `<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdImg${idx + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
          `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${img.cx || 0}" cy="${img.cy || 0}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
        const from = `<xdr:from><xdr:col>${img.left}</xdr:col><xdr:colOff>${pad}</xdr:colOff><xdr:row>${img.top}</xdr:row><xdr:rowOff>${pad}</xdr:rowOff></xdr:from>`;
        if (img.cx && img.cy) {
          return `<xdr:oneCellAnchor>${from}<xdr:ext cx="${img.cx}" cy="${img.cy}"/>${pic}<xdr:clientData/></xdr:oneCellAnchor>`;
        }
        const toCol = img.right - 1;
        const toRow = img.bottom - 1;
        return `<xdr:twoCellAnchor editAs="oneCell">${from}<xdr:to><xdr:col>${toCol}</xdr:col><xdr:colOff>${Math.max(0, colWidthEmu(sheetXml, toCol + 1) - pad)}</xdr:colOff><xdr:row>${toRow}</xdr:row><xdr:rowOff>${Math.max(0, rowHeightEmu(sheetXml, toRow + 1) - pad)}</xdr:rowOff></xdr:to>${pic}<xdr:clientData/></xdr:twoCellAnchor>`;
      })
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${body}</xdr:wsDr>`;
  }

  function drawingRelsXml(mediaNames) {
    const rels = mediaNames
      .map((name, idx) => `<Relationship Id="rIdImg${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${name}"/>`)
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`;
  }

  function appendRel(relsXml, id, type, target) {
    const tag = `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
    if (relsXml && relsXml.includes(`Id="${id}"`)) return relsXml;
    if (relsXml && relsXml.includes("</Relationships>")) return relsXml.replace("</Relationships>", `${tag}</Relationships>`);
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${tag}</Relationships>`;
  }

  // Insère <drawing> à l'emplacement conforme au schéma OOXML (après headerFooter/rowBreaks/colBreaks, avant legacyDrawing/...).
  function attachDrawing(sheetXml, relId) {
    const tag = `<drawing r:id="${relId}"/>`;
    if (sheetXml.includes("<drawing ")) return sheetXml.replace(/<drawing [^>]*\/>/, tag);
    const beforeOrder = /<(legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s>/]/;
    const m = beforeOrder.exec(sheetXml);
    if (m && m.index > sheetXml.indexOf("</sheetData>")) {
      return sheetXml.slice(0, m.index) + tag + sheetXml.slice(m.index);
    }
    const afterTags = /<(headerFooter|colBreaks|rowBreaks)[\s>][\s\S]*?(<\/headerFooter>|<\/rowBreaks>|<\/colBreaks>|\/>)/g;
    let insertAt = -1;
    let match;
    while ((match = afterTags.exec(sheetXml)) !== null) {
      insertAt = match.index + match[0].length;
    }
    if (insertAt !== -1) return sheetXml.slice(0, insertAt) + tag + sheetXml.slice(insertAt);
    return sheetXml.replace("</worksheet>", `${tag}</worksheet>`);
  }

  function addOverride(ctXml, partName, contentType) {
    if (ctXml.includes(`PartName="${partName}"`)) return ctXml;
    return ctXml.replace("</Types>", `<Override PartName="${partName}" ContentType="${contentType}"/></Types>`);
  }

  function addDefault(ctXml, ext, contentType) {
    if (new RegExp(`<Default Extension="${ext}"`, "i").test(ctXml)) return ctXml;
    return ctXml.replace(/(<Types[^>]*>)/, `$1<Default Extension="${ext}" ContentType="${contentType}"/>`);
  }

  function isPng(bytes) {
    return bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  }

  function fileBaseName(localityId) {
    return String(localityId || "").replace(/[\\/:*?"<>|]/g, "_").trim() || "survey";
  }

  /**
   * Génère le classeur Excel officiel.
   * @param {any} JSZip constructeur JSZip
   * @param {object} opts { templateBytes, localityId, data, groups, photoAnchors, photos }
   *   photos : tableau de { key, bytes: Uint8Array } — uniquement les photos réelles !
   */
  async function buildReportWorkbook(JSZip, opts) {
    const zip = await JSZip.loadAsync(opts.templateBytes);
    const readXml = async (path) => {
      const f = zip.file(path);
      if (!f) throw new Error("Page du modèle Excel manquante : " + path);
      return f.async("string");
    };
    const t = String(opts.localityId || "").trim();
    const data = opts.data || {};
    const str = (key, numeric) => {
      const raw = data[key] != null ? String(data[key]).trim() : "";
      if (!raw) return null;
      if (numeric && !isNaN(Number(raw))) return Number(raw);
      return raw;
    };
    let dateVal = null;
    if (data.date) {
      const d = new Date(data.date);
      if (!isNaN(d.getTime())) dateVal = d;
    }

    // 1) Feuille FACE PAGE (sheet3.xml)
    const coverPath = "xl/worksheets/sheet3.xml";
    let cover = await readXml(coverPath);
    cover = setCell(cover, "B3", t || null);
    cover = setCell(cover, "B5", str("locality_name"));
    cover = setCell(cover, "A8", str("subcontractor_rep"));
    cover = setCell(cover, "C8", str("huawei_rep"));
    cover = setCell(cover, "B9", dateVal);
    cover = setCell(cover, "C9", dateVal);
    zip.file(coverPath, cover);

    // 2) Feuille Report (sheet4.xml)
    const reportPath = "xl/worksheets/sheet4.xml";
    let sheet = await readXml(reportPath);
    sheet = setCell(sheet, "A1", `Report (${t})`);
    sheet = setCell(sheet, "D4", t || null);
    for (const group of opts.groups || []) {
      for (const field of group.fields) {
        sheet = setCell(sheet, field.cell, str(field.key, field.numeric));
      }
    }

    const speedImg = (opts.photos || []).find((p) => p.key === "speed_test_photo");
    sheet = appendRows(
      sheet,
      '<row r="77" spans="1:6" ht="20.25" customHeight="1"><c r="A77" s="79"/><c r="B77" s="73"/><c r="C77" s="73"/><c r="D77" s="73"/><c r="E77" s="73"/><c r="F77" s="73"/></row>' +
        '<row r="78" spans="1:6" ht="428.25" customHeight="1"><c r="A78" s="78"/><c r="B78" s="73"/><c r="C78" s="73"/><c r="D78" s="73"/><c r="E78" s="73"/><c r="F78" s="73"/></row>',
    );
    sheet = addMerge(sheet, "A77:F77");
    sheet = addMerge(sheet, "A78:F78");
    sheet = setCell(sheet, "A77", "Speed Test");
    if (!speedImg) sheet = setCell(sheet, "A78", "NA");
    sheet = sheet.replace(/<dimension ref="A1:O76"\s*\/>/, '<dimension ref="A1:O78"/>');

    const anchored = [];
    const anchors = opts.photoAnchors || {};
    for (const p of opts.photos || []) {
      if (p.key === "speed_test_photo") continue;
      const a = anchors[p.key];
      if (!a) continue;
      anchored.push({ bytes: p.bytes, left: a.tl[0], top: a.tl[1], right: a.br[0], bottom: a.br[1] });
    }
    if (speedImg) {
      anchored.push({
        bytes: speedImg.bytes,
        left: 0,
        top: 77,
        right: 0,
        bottom: 0,
        cx: Math.round(20.28 * 360000),
        cy: Math.round(15.1 * 360000),
      });
    }

    if (anchored.length) {
      let ct = await readXml("[Content_Types].xml");
      const mediaNames = anchored.map((img, idx) => {
        const ext = isPng(img.bytes) ? "png" : "jpeg";
        const name = `photo${idx + 1}.${ext}`;
        zip.file(`xl/media/${name}`, img.bytes);
        return name;
      });
      ct = addDefault(ct, "jpeg", "image/jpeg");
      ct = addDefault(ct, "png", "image/png");
      ct = addOverride(ct, "/xl/drawings/drawing1.xml", "application/vnd.openxmlformats-officedocument.drawing+xml");
      zip.file("[Content_Types].xml", ct);
      zip.file("xl/drawings/drawing1.xml", drawingXml(sheet, anchored));
      zip.file("xl/drawings/_rels/drawing1.xml.rels", drawingRelsXml(mediaNames));
      const relsPath = "xl/worksheets/_rels/sheet4.xml.rels";
      const existingRels = zip.file(relsPath) ? await readXml(relsPath) : null;
      zip.file(
        relsPath,
        appendRel(
          existingRels,
          "rIdPhotos",
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing",
          "../drawings/drawing1.xml",
        ),
      );
      sheet = attachDrawing(sheet, "rIdPhotos");
    }

    zip.file(reportPath, sheet);
    const wbFile = zip.file("xl/workbook.xml");
    if (wbFile) {
      const wb = await wbFile.async("string");
      zip.file("xl/workbook.xml", wb.replace("Report!$A$1:$F$76", "Report!$A$1:$F$78"));
    }
    const bytes = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    return { bytes, fileName: fileBaseName(t) + ".xlsx" };
  }

  return { buildReportWorkbook, fileBaseName, setCell };
});
