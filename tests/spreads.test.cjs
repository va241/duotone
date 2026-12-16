const test = require("node:test");
const assert = require("node:assert/strict");
global.PDFLib = require("../vendor/pdf-lib-1.17.1.min.js");
const {PDFDocument, degrees} = PDFLib;
const {validate, pageOrder, geometry, printLayout, buildPDF} = require("../spreads.js");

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
    const result = await PDFDocument.load(await buildPDF(pages, pageOrder(4,print), print ? printLayout(pages) : null));
    assert.deepEqual(result.getPages().map(p => [p.getWidth(),p.getHeight()]),
      print ? [[792,612],[792,612]] : [[396,612],[792,612],[396,612]]);
  }
});

test("28 marked pages produce 14 duplex sides with one continuous trim box", async () => {
  const src = await PDFDocument.create();
  for (let i=0; i<28; i++) {
    const p = src.addPage([450,666]);
    p.setTrimBox(27,27,396,612);
    p.setBleedBox(18,18,414,630);
    p.drawText(String(i+1));
  }
  const pages = (await PDFDocument.load(await src.save())).getPages().map(geometry);
  const rows = pageOrder(28,true);
  assert.deepEqual(rows.slice(-2), [[16,13],[14,15]]);
  const result = await PDFDocument.load(await buildPDF(pages,rows,printLayout(pages)));
  assert.equal(result.getPageCount(),14);
  for (const p of result.getPages()) {
    assert.deepEqual(p.getSize(),{width:846,height:666});
    assert.deepEqual(p.getTrimBox(),{x:27,y:27,width:792,height:612});
    assert.deepEqual(p.getBleedBox(),{x:18,y:18,width:810,height:630});
  }
});

test("manual bleed for unmarked artwork, invalid input and mixed trim", async () => {
  const src = await PDFDocument.create();
  for (let i=0; i<4; i++) src.addPage([414,630]);
  const pages = src.getPages().map(geometry);
  const layout = printLayout(pages,3.175);
  assert.equal(layout.side,9);
  assert.equal(layout.pages[0].width,396);
  assert.throws(() => printLayout(pages,100), /trim and bleed/);
  assert.throws(() => printLayout(pages,-1), /non-negative/);
  src.getPage(0).setTrimBox(9,9,396,612);
  assert.throws(() => printLayout(pages), /Only some/);
});
