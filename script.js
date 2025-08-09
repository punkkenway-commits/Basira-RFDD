
const $ = (s)=>document.querySelector(s);
const results = $("#results");
const statusEl = $("#status");
const dlTxt = $("#downloadTxt");
const dlXlsx = $("#downloadXlsx");
const dlPdf = $("#downloadPdf");

let lastReport = { lines: [], fullText: "" };

async function readFileAsText(file){
  return new Promise((res,rej)=>{
    const fr = new FileReader();
    fr.onload = ()=>res(fr.result);
    fr.onerror = rej;
    fr.readAsText(file, 'utf-8');
  });
}

async function extractPDF(file){
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({data: buf}).promise;
  let full = '';
  for(let i=1;i<=pdf.numPages;i++){
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const line = textContent.items.map(it=>it.str).join(' ');
    full += line + "\n";
  }
  return full;
}

async function extractExcel(file){
  const data = await file.arrayBuffer();
  const wb = XLSX.read(data, { type: 'array' });
  let text = "";
  wb.SheetNames.forEach(name=>{
    const ws = wb.Sheets[name];
    const json = XLSX.utils.sheet_to_json(ws, { header:1 });
    text += `\n### Sheet: ${name}\n`;
    json.forEach(row=> text += row.join(", ") + "\n");
  });
  return text;
}

async function extractImageOCR(file){
  const worker = await Tesseract.createWorker('ara+eng');
  const { data } = await worker.recognize(file);
  await worker.terminate();
  return data.text || "";
}

function ruleEngine(text, meta){
  const out = [];
  const pick = (re)=>{
    const m = text.match(re);
    return m ? (m[1] || m[0]) : null;
  };
  const h2s = pick(/H2S\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);
  const co2 = pick(/CO2\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);
  const npt = pick(/NPT\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);

  if (h2s) out.push(`H₂S ≈ ${h2s}% → طبّق NACE MR0175، كواشف ثابتة، 13Cr/L80 على الأقل.`);
  if (co2) out.push(`CO₂ ≈ ${co2}% → مثبطات التآكل + مراجعة مواد البطانة/الأنابيب.`);
  if (/Tanuma|تانومة|reactive shale|طفلة/i.test(text)) out.push(`تانومة/طفلة تفاعلية → WBM مثبّت أو OBM + PHPA/KCl + مراقبة تورم.`);
  if (/Lower\s*Fars|أنهيدرايت|anhydrite/i.test(text)) out.push(`Lower Fars (أنهيدرايت) → سمنتة مرحلتين + التحكم بزحف الجبس.`);
  if (/Jeribe|جريبي/i.test(text)) out.push(`Jeribe كربوناتية → LCM مبكر + مراقبة فقدان دورة.`);
  if (/Khasib|خصيب/i.test(text)) out.push(`Khasib → محاكاة فقدان/كسر + إدارة الضغط.`);
  if (/Zubair|زبير/i.test(text)) out.push(`Zubair رملية → تحكم بالرمال (GP/Frac-Pack إذا لزم).`);
  if (npt) out.push(`NPT ≈ ${npt}% → تحسين السمنتة/العالق/LC ومتابعة MWD.`);
  out.push(`سلامة: HAZOP مختصر + اختبار BOP أسبوعي + إدارة H₂S/QRA.`);
  if (meta.province || meta.field) out.push(`الموقع: ${meta.province||"-"} / ${meta.field||"-"}.`);
  return out;
}

function toReport(arList, gptText, lang='ar'){
  let s = '';
  s += (lang==='ar' ? '— التوصيات (محرك قاعدي)\n' : '— Recommendations (Rule Engine)\n');
  s += arList.map((x,i)=> `${i+1}. ${x}`).join('\n') + '\n';
  if (gptText){
    s += '\n— GPT:\n' + gptText + '\n';
  }
  return s;
}

function downloadTxt(filename, text){
  const blob = new Blob([text], {type:'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadXlsx(filename, lines){
  const ws_data = [["#","Recommendation"]];
  lines.forEach((x,i)=> ws_data.push([i+1, x]));
  const ws = XLSX.utils.aoa_to_sheet(ws_data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Recommendations");
  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadPdf(filename, fullText){
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({orientation:'p', unit:'pt', format:'a4'});
  const margin = 36, lineHeight = 16, maxWidth = 523;
  const lines = doc.splitTextToSize(fullText, maxWidth);
  let y = margin;
  lines.forEach(line=>{
    if (y > 800){ doc.addPage(); y = margin; }
    doc.text(line, margin, y, {align: 'right'});
    y += lineHeight;
  });
  doc.save(filename);
}

$("#analyzeBtn").addEventListener("click", async ()=>{
  try{
    statusEl.textContent = "جارٍ التحليل...";
    results.textContent = "";
    dlTxt.disabled = dlXlsx.disabled = dlPdf.disabled = true;

    const mode = $("#mode").value;
    const lang = $("#lang").value;
    const province = $("#province").value.trim();
    const field = $("#field").value.trim();
    const notes = $("#notes").value.trim();
    const file = $("#file").files[0];
    let raw = $("#raw").value.trim();

    if (file){
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)){
        raw += "\n" + await extractPDF(file);
      } else if (/^image\//.test(file.type)){
        raw += "\n" + await extractImageOCR(file);
      } else if (/\.xlsx$|\.xls$/i.test(file.name)){
        raw += "\n" + await extractExcel(file);
      } else if (/text\/plain/.test(file.type) || /\.txt$|\.csv$/i.test(file.name)){
        raw += "\n" + await readFileAsText(file);
      } else {
        raw += "\n[ملاحظة: نوع ملف غير مدعوم مباشرة. استخدم PDF أو Excel أو صورة أو نص.]";
      }
    }

    if (!raw.trim()){
      statusEl.textContent = "رجاءً ارفع ملف أو الصق نص.";
      return;
    }

    const rules = ruleEngine((notes||"") + "\n" + raw, {province, field});

    let gptText = "";
    if (mode !== "rules"){
      try{
        const fd = new FormData();
        fd.append("province", province);
        fd.append("field", field);
        fd.append("notes", notes);
        fd.append("useGPT", mode !== "rules" ? "true":"false");
        fd.append("text", raw.slice(0, 15000));
        const r = await fetch("/.netlify/functions/analyze", { method:"POST", body: fd });
        if (r.ok){
          const j = await r.json();
          gptText = j.gpt_text || "";
        }
      }catch(e){ console.warn("functions call failed:", e.message); }
    }

    const reportText = toReport(rules, gptText, lang);
    results.textContent = reportText;

    lastReport.lines = rules.concat(gptText ? gptText.split(/\n+/).filter(Boolean) : []);
    lastReport.fullText = reportText;

    dlTxt.disabled = dlXlsx.disabled = dlPdf.disabled = false;
    dlTxt.onclick = ()=> downloadTxt(`Basira_Report_${Date.now()}.txt`, reportText);
    dlXlsx.onclick = ()=> downloadXlsx(`Basira_Report_${Date.now()}.xlsx`, lastReport.lines);
    dlPdf.onclick = ()=> downloadPdf(`Basira_Report_${Date.now()}.pdf`, reportText);

    statusEl.textContent = "تم.";
  } catch(err){
    console.error(err);
    statusEl.textContent = "حدث خطأ أثناء التحليل.";
  }
});
