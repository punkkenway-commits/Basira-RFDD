const Busboy = require("busboy");
const OPENAI_KEY = process.env.OPENAI_API_KEY;

function cors(){
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
  };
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

async function parseForm(event){
  const contentType = event.headers["content-type"] || event.headers["Content-Type"] || "";
  const bb = Busboy({ headers: { "content-type": contentType } });
  const meta = { province:"", field:"", notes:"", useGPT:false };
  let text = "";

  const done = new Promise((resolve, reject)=>{
    bb.on("field", (name, val)=>{
      if (name==="province") meta.province = val;
      if (name==="field") meta.field = val;
      if (name==="notes") meta.notes = val;
      if (name==="useGPT") meta.useGPT = val==="true"||val==="1"||val==="on";
      if (name==="text") text += "\n"+val;
    });
    bb.on("file", ()=>{}); // النص يُرسل من الواجهة بعد الاستخراج
    bb.on("close", ()=> resolve({ meta, text }) );
    bb.on("error", reject);
  });
  bb.end(Buffer.from(event.body || "", event.isBase64Encoded ? "base64" : "utf8"));
  return done;
}

async function askGPT(text, meta){
  if (!OPENAI_KEY) return null;
  const payload = {
    model: "gpt-4o-mini",
    temperature: 0.2,
    messages: [{
      role: "user",
      content: `
أنت مهندس حفر/استصلاح. لخّص وأوصِ:
- ملخص 5 نقاط.
- توصيات الحفر.
- توصيات الاستصلاح.
- مخاطر QHSE.
الموقع: ${meta.province||"-"} / ${meta.field||"-"}
النص:
${text.slice(0,6000)}
`
    }]
  };
  const r = await fetch("https://api.openai.com/v1/chat/completions",{
    method:"POST",
    headers:{
      "Authorization":`Bearer ${OPENAI_KEY}`,
      "Content-Type":"application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!r.ok){
    const t = await r.text();
    throw new Error(`OpenAI ${r.status}: ${t}`);
  }
  const j = await r.json();
  return j.choices?.[0]?.message?.content || "";
}

exports.handler = async (event)=>{
  try{
    if (event.httpMethod === "OPTIONS"){
      return { statusCode:204, headers: cors(), body: "" };
    }
    if (event.httpMethod !== "POST"){
      return { statusCode:405, headers: cors(), body: "Use POST" };
    }
    const { meta, text } = await parseForm(event);
    const rules = ruleEngine((meta.notes||"")+"\n"+(text||""), meta);
    let gpt = "";
    if (meta.useGPT && OPENAI_KEY){
      gpt = await askGPT((meta.notes||"")+"\n"+(text||""), meta);
    }
    return {
      statusCode:200,
      headers: { ...cors(), "Content-Type":"application/json" },
      body: JSON.stringify({ ok:true, findings: rules, gpt_text: gpt })
    };
  } catch(err){
    return { statusCode:500, headers: cors(), body: JSON.stringify({ ok:false, error: err.message }) };
  }
};
