const test = require("node:test");
const assert = require("node:assert/strict");
global.PDFLib = require("../vendor/pdf-lib-1.17.1.min.js");
const {PDFDocument, degrees} = PDFLib;
const {validate, pageOrder, geometry, buildPDF} = require("../spreads.js");

test("reading order keeps both covers separate", () => {
  assert.deepEqual(pageOrder(6, false), [[1],[2,3],[4,5],[6]]);
});

test("booklet fronts and backs work from the outer sheet inward", () => {
  assert.deepEqual(pageOrder(8, true), [[8,1],[2,7],[6,3],[4,5]]);
});

test("portrait, page count and print size checks", () => {
  const pages = Array.from({length:6}, () => ({width:396,height:612}));
  assert.equal(validate(pages, false), "");
  assert.match(validate(pages, true), /Add 2/);
  pages.pop();
  assert.match(validate(pages, false), /Add 1 page/);
  pages.pop();
  pages[2].width = 400;
  assert.match(validate(pages, true), /same size/);
  pages[2].width = 612;
  assert.match(validate(pages, false), /Page 3/);
});

test("half-letter including blanks and a rotated crop exports at actual size", async () => {
  const src = await PDFDocument.create();
  for (let n=0; n<4; n++) src.addPage([396,612]);
  const rotated = src.getPage(1);
  rotated.setSize(650,450);
  rotated.setCropBox(10,20,612,396);
  rotated.setRotation(degrees(90));
  rotated.drawText("test");
  const input = await PDFDocument.load(await src.save());
  const pages = input.getPages().map(geometry);
  assert.equal(validate(pages, true), "");
  assert.deepEqual(pages[1].matrix, [0,-1,1,0,-20,622]);
  for (const print of [false,true]) {
    const result = await PDFDocument.load(await buildPDF(pages, pageOrder(4,print)));
    assert.deepEqual(result.getPages().map(p => [p.getWidth(),p.getHeight()]),
      print ? [[792,612],[792,612]] : [[396,612],[792,612],[396,612]]);
  }
});
