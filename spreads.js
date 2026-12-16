(() => {
  // Page numbers are one-based, as shown in the layout and the source PDF.
  function pageOrder(count, print) {
    const rows = [];
    if (print) {
      for (let i = 1; i <= count / 2; i += 2) {
        rows.push([count - i + 1, i], [i + 1, count - i]);
      }
    } else {
      rows.push([1]);
      for (let i = 2; i < count; i += 2) rows.push([i, i + 1]);
      rows.push([count]);
    }
    return rows;
  }

  function geometry(page, {bounds} = {}) {
    const {x, y, width: w, height: h} = bounds ?? page.getCropBox();
    const angle = (page.getRotation().angle % 360 + 360) % 360;
    const unit = page.node.lookup(PDFLib.PDFName.of("UserUnit"))?.asNumber() ?? 1;
    // Translate the visible crop to the origin and bake in the viewer's rotation.
    const matrix = {
      0: [1, 0, 0, 1, -x, -y],
      90: [0, -1, 1, 0, -y, x+w],
      180: [-1, 0, 0, -1, x+w, y+h],
      270: [0, 1, -1, 0, y+h, -x]
    }[angle];
    return {
      page, width: unit * (angle % 180 ? h : w), height: unit * (angle % 180 ? w : h),
      box: {left:x, bottom:y, right:x+w, top:y+h},
      matrix: matrix.map(v => v * unit)
    };
  }

  function validate(pages, print) {
    const count = pages.length;
    if (!count) return "This PDF has no pages.";
    const invalid = pages.findIndex(p => !(p.height > p.width && p.width > 0));
    if (invalid >= 0) return `Page ${invalid + 1} isn’t portrait. Use vertical pages throughout.`;
    const divisor = print ? 4 : 2;
    if (count % divisor) {
      const missing = divisor - count % divisor;
      return `${count} pages. ${print ? "Print requires a multiple of 4" : "Digital requires an even count"}. Add ${missing} page${missing === 1 ? "" : "s"} before the back cover.`;
    }
    if (print && pages.some(p => Math.abs(p.width-pages[0].width) > .01 || Math.abs(p.height-pages[0].height) > .01))
      return "For folded printing, use the same size for every page.";
    return "";
  }

  // All offsets below are in points, after rotation and UserUnit scaling.
  function printLayout(source, mm = 0) {
    if (!Number.isFinite(mm) || mm < 0) throw Error("Enter a non-negative bleed in mm.");
    const pages = source.map(({page}, i) => {
      const tagged = page.node.has(PDFLib.PDFName.of("TrimBox"));
      const crop = page.getCropBox();
      const bleed = tagged ? page.getBleedBox() : crop;
      const unit = page.node.lookup(PDFLib.PDFName.of("UserUnit"))?.asNumber() ?? 1;
      const inset = mm * 72 / 25.4 / unit;
      const trim = tagged ? page.getTrimBox() : {
        x:crop.x+inset, y:crop.y+inset, width:crop.width-2*inset, height:crop.height-2*inset
      };
      const media = page.getMediaBox();
      const contains = (a,b) => a.x <= b.x+.01 && a.y <= b.y+.01 &&
        a.x+a.width >= b.x+b.width-.01 && a.y+a.height >= b.y+b.height-.01;
      if (trim.width <= 0 || trim.height <= 0 || !contains(media,bleed) || !contains(bleed,trim))
        throw Error(`Check the trim and bleed on page ${i+1}.`);
      const p = geometry(page, {bounds:bleed});
      const [a,b,c,d,e,f] = p.matrix;
      const corners = [[trim.x,trim.y],[trim.x+trim.width,trim.y+trim.height]];
      const xs = corners.map(([x,y]) => a*x+c*y+e);
      const ys = corners.map(([x,y]) => b*x+d*y+f);
      const left = Math.min(...xs), bottom = Math.min(...ys);
      return {...p, left, bottom, right:p.width-Math.max(...xs), top:p.height-Math.max(...ys),
        width:Math.abs(xs[1]-xs[0]), height:Math.abs(ys[1]-ys[0]), tagged};
    });
    if (pages.some(p => p.tagged !== pages[0].tagged))
      throw Error("Only some pages have trim boxes. Export all pages with the same trim settings.");
    const error = validate(pages, true);
    if (error) throw Error(error);
    // Even pages always sit left, odd pages right. Match both sides for duplex alignment.
    const outer = pages.map((p,i) => i%2 ? p.left : p.right);
    const side = Math.max(0, Math.min(...outer));
    const top = Math.max(0, Math.min(...pages.map(p => p.top)));
    const bottom = Math.max(0, Math.min(...pages.map(p => p.bottom)));
    const marks = side || top || bottom || pages[0].tagged ? 18 : 0;
    return {pages, side, top, bottom, marks};
  }

  function impose(out, parts, byPage, {side, top, bottom, marks}) {
    const {width:w, height:h} = parts[0];
    const x = marks+side, y = marks+bottom, fold = x+w;
    const width = 2*fold, height = y+h+top+marks;
    const sheet = out.addPage([width,height]);
    sheet.setTrimBox(x,y,2*w,h);
    sheet.setBleedBox(marks,marks,width-2*marks,height-2*marks);
    const {pushGraphicsState, popGraphicsState, rectangle, clip, endPath, cmyk} = PDFLib;
    parts.forEach((p,i) => {
      if (!byPage.has(p)) return;
      // Clip each half at the spine, including the bleed above and below the fold.
      sheet.pushOperators(pushGraphicsState(), rectangle(i ? fold : marks, marks,
        w+side, height-2*marks), clip(), endPath());
      sheet.drawPage(byPage.get(p), {x:x+i*w-p.left, y:y-p.bottom});
      sheet.pushOperators(popGraphicsState());
    });
    if (!marks) return;
    function line(x1,y1,x2,y2,dashed=false) {
      sheet.drawLine({start:{x:x1,y:y1}, end:{x:x2,y:y2}, thickness:.5,
        color:cmyk(0,0,0,1), dashArray:dashed ? [2,2] : []});
    }
    for (const pos of [x,fold,width-x]) {
      line(pos,1,pos,marks-2,pos===fold);
      line(pos,height-1,pos,height-marks+2,pos===fold);
    }
    for (const pos of [y,y+h]) {
      line(1,pos,marks-2,pos);
      line(width-1,pos,width-marks+2,pos);
    }
  }

  async function buildPDF(pages, rows, layout = null) {
    if (layout) pages = layout.pages;
    const out = await PDFLib.PDFDocument.create();
    // Batch embedding shares fonts and images. Empty pages still occupy their slot.
    const ink = pages.filter(p => p.page.node.Contents());
    const forms = await out.embedPages(ink.map(p => p.page), ink.map(p => p.box), ink.map(p => p.matrix));
    const byPage = new Map(ink.map((p, i) => [p, forms[i]]));
    for (const row of rows) {
      const parts = row.map(n => pages[n-1]);
      if (layout) { impose(out, parts, byPage, layout); continue; }
      const height = Math.max(...parts.map(p => p.height));
      const sheet = out.addPage([parts.reduce((sum,p) => sum + p.width, 0), height]);
      let x = 0;
      for (const p of parts) {
        if (byPage.has(p)) sheet.drawPage(byPage.get(p), {x, y:height-p.height});
        x += p.width;
      }
    }
    return out.save();
  }

  if (typeof document === "undefined") {
    module.exports = {pageOrder, geometry, validate, printLayout, buildPDF};
    return;
  }
  const el = key => document.getElementById("sp" + key);
  let pages = [], print = false, busy = false, rows = [], layout = null;

  function sheet(row, count) {
    const group = document.createElement("span");
    group.className = "sp-sheet";
    for (const n of row) {
      const side = document.createElement("i");
      side.textContent = n;
      if (n === 1 || n === count) side.className = "cover";
      const p = (layout?.pages ?? pages)[n-1];
      if (p) side.style.setProperty("--ratio", p.width / p.height);
      group.append(side);
    }
    return group;
  }

  function status(message, error = false) {
    el("Status").textContent = message;
    el("Status").classList.toggle("error", error);
  }

  function lock(value) {
    busy = value;
    for (const id of ["Pick","Clear","Digital","Print","Empty","Bleed"]) el(id).disabled = busy;
    el("Export").disabled = busy || !rows.length;
  }

  function render() {
    el("Digital").setAttribute("aria-pressed", !print);
    el("Print").setAttribute("aria-pressed", print);
    el("Tip").textContent = print
      ? "Fold at the center. Print double-sided at actual size, one spread per side. For landscape sheets, flip on the short edge. Turn off booklet mode in the printer."
      : "Keep both covers separate and pair the inside pages in reading order (2–3, 4–5…).";
    const count = pages.length;
    let error = "";
    layout = null;
    el("Press").hidden = !print;
    el("Manual").hidden = !count || pages.some(p => p.page.node.has(PDFLib.PDFName.of("TrimBox")));
    el("Details").textContent = "Use a PDF with TrimBox and BleedBox. Outer crop marks and dashed fold marks are added outside the bleed.";
    if (count && print) {
      try {
        layout = printLayout(pages, el("Bleed").valueAsNumber);
        const {side, top, bottom} = layout;
        const {width, height, tagged} = layout.pages[0];
        const mm = pt => Number((pt * 25.4 / 72).toFixed(3));
        const bleed = [side,top,bottom].map(mm);
        const edges = bleed.every(v => v === bleed[0]) ? bleed[0] + " mm" : bleed.join(" / ") + " mm (outer / top / bottom)";
        el("Details").textContent = `${tagged ? "PDF trim" : "Trim"} · ${mm(2*width)} × ${mm(height)} mm unfolded. Bleed · ${edges}. ` +
          (Math.min(...bleed) > 0 ? "Crop and fold marks included. No bleed at the spine." : "Missing outer bleed. Check with your printer before sending.");
      } catch (err) { error = err.message; }
    } else if (count) error = validate(pages, false);
    rows = count && !error ? pageOrder(count, print) : [];
    el("Clear").hidden = el("Name").hidden = !count;
    el("Pick").textContent = count ? "Replace PDF" : "Choose PDF";
    el("Empty").hidden = !!count;
    el("Layout").hidden = !count;
    el("Summary").textContent = count ? `${count} source pages` : "";
    el("Layout").replaceChildren();
    el("Example").replaceChildren(...pageOrder(4, print).map(row => sheet(row, 4)));
    if (error) {
      el("Layout").hidden = true;
      el("Empty").hidden = false;
      el("Example").replaceChildren();
      el("Empty").querySelector("strong").textContent = error;
      el("Empty").querySelector("span:last-child").textContent = "Drop or choose another PDF";
    } else if (!count) {
      el("Empty").querySelector("strong").textContent = "Drop a PDF or click to browse";
      el("Empty").querySelector("span:last-child").textContent = "Processed locally in your browser";
    } else {
      el("Summary").textContent += print ? ` → ${count/4} sheets · ${rows.length} sides` : ` → ${rows.length} PDF pages`;
      rows.forEach((row, i) => {
        const figure = document.createElement("figure");
        const label = document.createElement("figcaption");
        label.className = "meta";
        label.textContent = print ? `Sheet ${1+Math.floor(i/2)} · ${i%2 ? "Back" : "Front"}`
          : i === 0 ? "Front cover" : i === rows.length-1 ? "Back cover" : `Spread ${i}`;
        figure.append(sheet(row, count), label);
        el("Layout").append(figure);
      });
    }
    status(error || (count === 2 && !print ? "Only two covers. Add two interior pages for a spread." : ""), !!error);
    lock(false);
  }

  async function load(files) {
    if (busy || !files.length) return;
    const file = files[0];
    pages = [];
    el("Bleed").value = "0";
    render();
    if (files.length !== 1) return status("Choose one PDF at a time.", true);
    lock(true);
    status("Reading PDF…");
    try {
      const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer(), {updateMetadata:false});
      pages = doc.getPages().map(page => geometry(page));
      el("Name").textContent = file.name;
      render();
      if (!pages.length) status("This PDF has no pages.", true);
    } catch (err) {
      status(err instanceof PDFLib.EncryptedPDFError ? "Choose a PDF without password protection." : "Couldn’t read this file. Choose a valid PDF.", true);
    } finally { lock(false); }
  }

  el("Bleed").oninput = render;
  el("Digital").onclick = () => { print = false; render(); };
  el("Print").onclick = () => { print = true; render(); };
  el("Clear").onclick = () => { pages = []; el("Name").textContent = ""; render(); };
  el("Pick").onclick = el("Empty").onclick = () => el("File").click();
  el("File").onchange = e => { load([...e.target.files]); e.target.value = ""; };
  el("Drop").ondragover = e => { e.preventDefault(); el("Drop").classList.add("drag"); };
  el("Drop").ondragleave = () => el("Drop").classList.remove("drag");
  el("Drop").ondrop = e => {
    e.preventDefault();
    el("Drop").classList.remove("drag");
    load([...e.dataTransfer.files]);
  };
  el("Export").onclick = async () => {
    lock(true);
    status("Building PDF…");
    try {
      const bytes = await buildPDF(pages, rows, layout);
      const name = el("Name").textContent.replace(/\.pdf$/i, "") + (print ? " - print booklet.pdf" : " - spreads.pdf");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes], {type:"application/pdf"}));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      status("PDF ready. Download started.");
    } catch (err) {
      console.error(err);
      status("Couldn’t export. Try saving a new copy of the source PDF.", true);
    } finally { lock(false); }
  };
  render();
})();
