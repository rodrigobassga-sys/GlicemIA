import { useState, useEffect, useRef, useCallback } from "react";

// ─── Fórmula eAG → A1c estimado ───────────────────────────────────────────────
// eAG (mg/dL) = 28.7 × A1c − 46.7  →  A1c = (eAG + 46.7) / 28.7
function calcA1c(readings) {
  if (!readings || readings.length === 0) return null;
  const avg = readings.reduce((s, r) => s + r.value, 0) / readings.length;
  return ((avg + 46.7) / 28.7).toFixed(1);
}

function timeInRange(readings, low = 80, high = 180) {
  if (!readings.length) return 0;
  const inRange = readings.filter((r) => r.value >= low && r.value <= high).length;
  return Math.round((inRange / readings.length) * 100);
}

function getStatus(val) {
  if (val < 70) return { label: "HIPO GRAVE", color: "#ef4444", bg: "#fef2f2" };
  if (val < 80) return { label: "Baixo", color: "#f97316", bg: "#fff7ed" };
  if (val <= 180) return { label: "Na Meta ✓", color: "#22c55e", bg: "#f0fdf4" };
  if (val <= 250) return { label: "Alto", color: "#f59e0b", bg: "#fffbeb" };
  return { label: "MUITO ALTO", color: "#dc2626", bg: "#fef2f2" };
}

const MEAL_TIMES = [
  "Jejum (manhã)",
  "Pré-café",
  "Pós-café",
  "Pré-almoço",
  "Pós-almoço",
  "Pré-jantar",
  "Pós-jantar",
  "Antes de dormir",
  "Madrugada",
  "Outro",
];

const EXERCISE_TYPES = [
  "Caminhada",
  "Corrida",
  "Musculação",
  "Ciclismo",
  "Natação",
  "Yoga/Pilates",
  "Futebol",
  "Outro",
];

// ─── Mini sparkline SVG ────────────────────────────────────────────────────────
function Sparkline({ data, width = 120, height = 40 }) {
  if (!data || data.length < 2) return null;
  const vals = data.slice(-20).map((r) => r.value);
  const min = Math.min(...vals, 70);
  const max = Math.max(...vals, 200);
  const pts = vals
    .map((v, i) => {
      const x = (i / (vals.length - 1)) * width;
      const y = height - ((v - min) / (max - min)) * height;
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg width={width} height={height} style={{ display: "block" }}>
      <polyline
        points={pts}
        fill="none"
        stroke="#4ade80"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ─── Gauge A1c ────────────────────────────────────────────────────────────────
function A1cGauge({ value }) {
  if (!value) return null;
  const num = parseFloat(value);
  // Scale: 5 (green) → 14 (red)
  const pct = Math.min(Math.max((num - 5) / 9, 0), 1);
  const angle = -135 + pct * 270;
  const r = 52, cx = 64, cy = 70;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const arcX = cx + r * Math.cos(toRad(angle - 90));
  const arcY = cy + r * Math.sin(toRad(angle - 90));
  const color = num <= 7 ? "#22c55e" : num <= 8 ? "#84cc16" : num <= 9 ? "#f59e0b" : num <= 10 ? "#f97316" : "#ef4444";
  return (
    <svg width="128" height="90" viewBox="0 0 128 90">
      <path d="M 18 70 A 46 46 0 1 1 110 70" fill="none" stroke="#1e293b" strokeWidth="10" strokeLinecap="round" />
      <path d={`M 18 70 A 46 46 0 1 1 ${arcX} ${arcY}`} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" />
      <text x="64" y="62" textAnchor="middle" fill={color} fontSize="20" fontWeight="700" fontFamily="monospace">{value}</text>
      <text x="64" y="78" textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="sans-serif">HbA1c estimado %</text>
    </svg>
  );
}

// ─── AI Food Analyzer ─────────────────────────────────────────────────────────
function FoodAnalyzer({ sensitivity, onResult }) {
  const [img, setImg] = useState(null);
  const [imgB64, setImgB64] = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [currentGlucose, setCurrentGlucose] = useState("");
  const inputRef = useRef();

  const handleFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImg(url);
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => setImgB64(reader.result.split(",")[1]);
    reader.readAsDataURL(file);
  };

  const analyze = async () => {
    if (!imgB64) return;
    setLoading(true);
    setResult(null);
    try {
      const glucoseInfo = currentGlucose
        ? `A glicemia atual do paciente é ${currentGlucose} mg/dL.`
        : "A glicemia atual não foi informada.";

      const sensInfo = sensitivity
        ? `O fator de sensibilidade é ${sensitivity} (cada 1 unidade de insulina reduz ${sensitivity} mg/dL).`
        : "O fator de sensibilidade não foi informado.";

      const prompt = `Você é um assistente especializado em diabetes tipo 1.
Analise a foto da refeição e responda APENAS em JSON (sem markdown), assim:
{
  "alimentos": ["item1", "item2"],
  "carboidratos_total_g": 45,
  "dose_insulina_sugerida": 4.5,
  "observacao": "texto curto explicando o cálculo",
  "confianca": "alta|media|baixa"
}

${glucoseInfo}
${sensInfo}
Razão insulina:carbo padrão DM1: 1 unidade para cada 10-15g de carbo (ajuste conforme sensibilidade informada).
Se glicemia estiver acima de 140, adicione dose de correção = (glicemia - 100) / fator_sensibilidade.
Se fator de sensibilidade não informado, use 40 como padrão.
Seja conservador — é melhor subestimar do que arriscar hipoglicemia.`;

      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          messages: [{
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imgB64 } },
              { type: "text", text: prompt }
            ]
          }]
        })
      });
      const data = await resp.json();
      const text = data.content?.find(b => b.type === "text")?.text || "";
      const clean = text.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(clean);
      setResult(parsed);
      if (onResult) onResult(parsed);
    } catch (err) {
      setResult({ erro: "Não foi possível analisar. Tente novamente." });
    }
    setLoading(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ color: "#94a3b8", fontSize: 13, margin: 0 }}>
        📸 Fotografe sua refeição para estimar carboidratos e dose de insulina
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <div>
          <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Glicemia atual (mg/dL)</label>
          <input
            type="number"
            value={currentGlucose}
            onChange={e => setCurrentGlucose(e.target.value)}
            placeholder="ex: 120"
            style={inputStyle}
          />
        </div>
        <div>
          <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Fator sensibilidade</label>
          <input
            type="number"
            value={sensitivity || ""}
            readOnly
            placeholder="Configure abaixo"
            style={{ ...inputStyle, opacity: 0.6 }}
          />
        </div>
      </div>

      <button onClick={() => inputRef.current.click()} style={btnSecondary}>
        📷 Selecionar foto da refeição
      </button>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" onChange={handleFile} style={{ display: "none" }} />

      {img && (
        <div style={{ textAlign: "center" }}>
          <img src={img} alt="refeição" style={{ width: "100%", maxHeight: 200, objectFit: "cover", borderRadius: 10, border: "1px solid #1e293b" }} />
          <button onClick={analyze} disabled={loading} style={{ ...btnPrimary, marginTop: 10, width: "100%" }}>
            {loading ? "⏳ Analisando..." : "🔍 Analisar com IA"}
          </button>
        </div>
      )}

      {result && !result.erro && (
        <div style={{ background: "#0f172a", border: "1px solid #22c55e33", borderRadius: 12, padding: 14 }}>
          <div style={{ color: "#22c55e", fontWeight: 700, fontSize: 15, marginBottom: 8 }}>✅ Análise concluída</div>
          <div style={{ color: "#94a3b8", fontSize: 13, marginBottom: 6 }}>
            <strong style={{ color: "#e2e8f0" }}>Alimentos:</strong> {result.alimentos?.join(", ")}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
            <div style={{ background: "#1e293b", borderRadius: 8, padding: 10, textAlign: "center" }}>
              <div style={{ color: "#f59e0b", fontSize: 22, fontWeight: 700 }}>{result.carboidratos_total_g}g</div>
              <div style={{ color: "#64748b", fontSize: 11 }}>Carboidratos</div>
            </div>
            <div style={{ background: "#1e293b", borderRadius: 8, padding: 10, textAlign: "center" }}>
              <div style={{ color: "#4ade80", fontSize: 22, fontWeight: 700 }}>{result.dose_insulina_sugerida}U</div>
              <div style={{ color: "#64748b", fontSize: 11 }}>Insulina sugerida</div>
            </div>
          </div>
          <div style={{ color: "#94a3b8", fontSize: 12, lineHeight: 1.5 }}>{result.observacao}</div>
          <div style={{ marginTop: 6, fontSize: 11, color: "#475569" }}>
            Confiança: <span style={{ color: result.confianca === "alta" ? "#22c55e" : result.confianca === "media" ? "#f59e0b" : "#ef4444" }}>{result.confianca}</span>
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: "#475569", borderTop: "1px solid #1e293b", paddingTop: 8 }}>
            ⚠️ Sugestão estimada — sempre confirme com seu endocrinologista.
          </div>
        </div>
      )}
      {result?.erro && <div style={{ color: "#ef4444", fontSize: 13 }}>{result.erro}</div>}
    </div>
  );
}

// ─── Shared styles ─────────────────────────────────────────────────────────────
const inputStyle = {
  background: "#0f172a",
  border: "1px solid #334155",
  borderRadius: 8,
  color: "#e2e8f0",
  padding: "8px 12px",
  fontSize: 14,
  width: "100%",
  boxSizing: "border-box",
  outline: "none",
};

const btnPrimary = {
  background: "linear-gradient(135deg, #22c55e, #16a34a)",
  color: "#fff",
  border: "none",
  borderRadius: 10,
  padding: "11px 20px",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
  letterSpacing: "0.01em",
};

const btnSecondary = {
  background: "#1e293b",
  color: "#94a3b8",
  border: "1px solid #334155",
  borderRadius: 10,
  padding: "10px 16px",
  fontSize: 13,
  cursor: "pointer",
  width: "100%",
};

const card = {
  background: "#0f172a",
  border: "1px solid #1e293b",
  borderRadius: 14,
  padding: 16,
  marginBottom: 12,
};

// ─── MAIN APP ──────────────────────────────────────────────────────────────────
export default function GlicoApp() {
  const [tab, setTab] = useState("dashboard");
  const [readings, setReadings] = useState(() => {
    try { return JSON.parse(localStorage.getItem("glico_readings") || "[]"); } catch { return []; }
  });
  const [exercises, setExercises] = useState(() => {
    try { return JSON.parse(localStorage.getItem("glico_exercises") || "[]"); } catch { return []; }
  });
  const [settings, setSettings] = useState(() => {
    try { return JSON.parse(localStorage.getItem("glico_settings") || '{"sensitivity":40,"targetLow":80,"targetHigh":180,"insulinRatio":12}'); } catch { return { sensitivity: 40, targetLow: 80, targetHigh: 180, insulinRatio: 12 }; }
  });

  // Form state
  const [form, setForm] = useState({ value: "", mealTime: MEAL_TIMES[0], notes: "", date: new Date().toISOString().slice(0, 16) });
  const [exForm, setExForm] = useState({ type: EXERCISE_TYPES[0], duration: "", notes: "", date: new Date().toISOString().slice(0, 16) });

  useEffect(() => { localStorage.setItem("glico_readings", JSON.stringify(readings)); }, [readings]);
  useEffect(() => { localStorage.setItem("glico_exercises", JSON.stringify(exercises)); }, [exercises]);
  useEffect(() => { localStorage.setItem("glico_settings", JSON.stringify(settings)); }, [settings]);

  const addReading = () => {
    const v = parseInt(form.value);
    if (!v || v < 30 || v > 600) return;
    setReadings(prev => [{ id: Date.now(), value: v, mealTime: form.mealTime, notes: form.notes, date: form.date }, ...prev]);
    setForm(f => ({ ...f, value: "", notes: "" }));
  };

  const addExercise = () => {
    if (!exForm.duration) return;
    setExercises(prev => [{ id: Date.now(), ...exForm }, ...prev]);
    setExForm(f => ({ ...f, duration: "", notes: "" }));
  };

  const deleteReading = (id) => setReadings(prev => prev.filter(r => r.id !== id));
  const deleteExercise = (id) => setExercises(prev => prev.filter(e => e.id !== id));

  // Stats
  const last90 = readings.filter(r => {
    const d = new Date(r.date);
    const now = new Date();
    return (now - d) / (1000 * 60 * 60 * 24) <= 90;
  });
  const last7 = readings.filter(r => {
    const d = new Date(r.date);
    const now = new Date();
    return (now - d) / (1000 * 60 * 60 * 24) <= 7;
  });
  const a1c = calcA1c(last90);
  const tir = timeInRange(last90, settings.targetLow, settings.targetHigh);
  const latest = readings[0];
  const latestStatus = latest ? getStatus(latest.value) : null;
  const avgLast7 = last7.length ? Math.round(last7.reduce((s, r) => s + r.value, 0) / last7.length) : null;

  const tabs = [
    { id: "dashboard", icon: "📊", label: "Painel" },
    { id: "register", icon: "💉", label: "Registrar" },
    { id: "exercise", icon: "🏃", label: "Exercício" },
    { id: "food", icon: "🍽️", label: "Refeição" },
    { id: "history", icon: "📋", label: "Histórico" },
    { id: "settings", icon: "⚙️", label: "Config" },
  ];

  return (
    <div style={{ fontFamily: "'DM Sans', system-ui, sans-serif", background: "#020817", minHeight: "100vh", color: "#e2e8f0", maxWidth: 480, margin: "0 auto", paddingBottom: 80 }}>
      {/* Header */}
      <div style={{ background: "linear-gradient(135deg, #020817 0%, #0c1527 100%)", padding: "20px 16px 12px", borderBottom: "1px solid #1e293b", position: "sticky", top: 0, zIndex: 10 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.03em", color: "#fff" }}>
              🩸 GlimenIA
            </div>
            <div style={{ fontSize: 11, color: "#475569", marginTop: 1 }}>GlimenIA · Controle DM1</div>
          </div>
          {latest && (
            <div style={{ background: latestStatus.bg + "22", border: `1px solid ${latestStatus.color}44`, borderRadius: 10, padding: "6px 12px", textAlign: "right" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: latestStatus.color, lineHeight: 1 }}>{latest.value}</div>
              <div style={{ fontSize: 9, color: latestStatus.color, marginTop: 1 }}>{latestStatus.label}</div>
            </div>
          )}
        </div>
      </div>

      {/* Content */}
      <div style={{ padding: 14 }}>

        {/* ── DASHBOARD ── */}
        {tab === "dashboard" && (
          <div>
            {/* A1c Card */}
            <div style={{ ...card, background: "linear-gradient(135deg, #0c1527, #0f172a)", border: "1px solid #22c55e22" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <div style={{ color: "#64748b", fontSize: 12, marginBottom: 4 }}>HbA1c estimada (90 dias)</div>
                  {a1c ? (
                    <>
                      <div style={{ fontSize: 36, fontWeight: 800, color: parseFloat(a1c) <= 7 ? "#22c55e" : parseFloat(a1c) <= 9 ? "#f59e0b" : "#ef4444", lineHeight: 1 }}>
                        {a1c}%
                      </div>
                      <div style={{ fontSize: 11, color: "#475569", marginTop: 4 }}>
                        Seu exame: 9,4% · Meta: ≤ 7,0%
                      </div>
                      {parseFloat(a1c) < 9.4 && (
                        <div style={{ fontSize: 11, color: "#22c55e", marginTop: 4 }}>
                          ↓ {(9.4 - parseFloat(a1c)).toFixed(1)}% abaixo do seu último exame 🎯
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ color: "#475569", fontSize: 14 }}>Registre leituras para calcular</div>
                  )}
                </div>
                <A1cGauge value={a1c} />
              </div>
            </div>

            {/* Stats row */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
              <div style={{ ...card, textAlign: "center", padding: 12, marginBottom: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 700, color: tir >= 70 ? "#22c55e" : tir >= 50 ? "#f59e0b" : "#ef4444" }}>{tir}%</div>
                <div style={{ fontSize: 10, color: "#64748b", marginTop: 2 }}>Tempo na meta</div>
              </div>
              <div style={{ ...card, textAlign: "center", padding: 12, marginBottom: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 700, color: "#60a5fa" }}>{avgLast7 ?? "—"}</div>
                <div style={{ fontSize: 10, color: "#64748b", marginTop: 2 }}>Média 7 dias</div>
              </div>
              <div style={{ ...card, textAlign: "center", padding: 12, marginBottom: 0 }}>
                <div style={{ fontSize: 22, fontWeight: 700, color: "#a78bfa" }}>{last90.length}</div>
                <div style={{ fontSize: 10, color: "#64748b", marginTop: 2 }}>Medições/90d</div>
              </div>
            </div>

            {/* Sparkline */}
            {last7.length >= 2 && (
              <div style={card}>
                <div style={{ color: "#64748b", fontSize: 12, marginBottom: 8 }}>Tendência — últimos 7 dias</div>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Sparkline data={[...last7].reverse()} width={200} height={50} />
                  <div>
                    <div style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 4 }}>
                      <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e" }} />
                      <span style={{ fontSize: 10, color: "#64748b" }}>Meta: {settings.targetLow}–{settings.targetHigh}</span>
                    </div>
                    <div style={{ fontSize: 10, color: "#64748b" }}>
                      ↑ {last7.filter(r => r.value > settings.targetHigh).length} acima<br />
                      ↓ {last7.filter(r => r.value < settings.targetLow).length} abaixo
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Exercícios recentes */}
            {exercises.length > 0 && (
              <div style={card}>
                <div style={{ color: "#64748b", fontSize: 12, marginBottom: 8 }}>Exercícios recentes</div>
                {exercises.slice(0, 3).map(e => (
                  <div key={e.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #1e293b" }}>
                    <span style={{ fontSize: 13, color: "#e2e8f0" }}>🏃 {e.type}</span>
                    <span style={{ fontSize: 12, color: "#22c55e" }}>{e.duration} min</span>
                  </div>
                ))}
              </div>
            )}

            {readings.length === 0 && (
              <div style={{ ...card, textAlign: "center", padding: 30 }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>💉</div>
                <div style={{ color: "#475569", fontSize: 14 }}>Registre sua primeira glicemia</div>
                <button onClick={() => setTab("register")} style={{ ...btnPrimary, marginTop: 12 }}>
                  Registrar agora
                </button>
              </div>
            )}
          </div>
        )}

        {/* ── REGISTER ── */}
        {tab === "register" && (
          <div>
            <div style={card}>
              <div style={{ color: "#e2e8f0", fontWeight: 600, marginBottom: 14, fontSize: 15 }}>💉 Nova medição</div>

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Glicemia (mg/dL) *</label>
              <input
                type="number"
                value={form.value}
                onChange={e => setForm(f => ({ ...f, value: e.target.value }))}
                placeholder="ex: 120"
                style={{ ...inputStyle, fontSize: 28, fontWeight: 700, textAlign: "center", marginBottom: 12, color: form.value ? getStatus(parseInt(form.value)).color : "#e2e8f0" }}
              />

              {form.value && parseInt(form.value) > 30 && (
                <div style={{ background: getStatus(parseInt(form.value)).bg + "33", border: `1px solid ${getStatus(parseInt(form.value)).color}44`, borderRadius: 8, padding: "8px 12px", marginBottom: 12, color: getStatus(parseInt(form.value)).color, fontSize: 13, textAlign: "center" }}>
                  {getStatus(parseInt(form.value)).label}
                  {parseInt(form.value) > settings.targetHigh && settings.sensitivity > 0 && (
                    <div style={{ fontSize: 12, marginTop: 4, color: "#94a3b8" }}>
                      Correção sugerida: {((parseInt(form.value) - 100) / settings.sensitivity).toFixed(1)}U
                    </div>
                  )}
                </div>
              )}

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Momento</label>
              <select value={form.mealTime} onChange={e => setForm(f => ({ ...f, mealTime: e.target.value }))} style={{ ...inputStyle, marginBottom: 12 }}>
                {MEAL_TIMES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Data e hora</label>
              <input type="datetime-local" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} style={{ ...inputStyle, marginBottom: 12 }} />

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Observações</label>
              <input type="text" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="ex: após exercício, mal-estar..." style={{ ...inputStyle, marginBottom: 14 }} />

              <button onClick={addReading} style={{ ...btnPrimary, width: "100%" }}>
                ✅ Salvar medição
              </button>
            </div>

            {/* Calculadora de correção */}
            <div style={card}>
              <div style={{ color: "#e2e8f0", fontWeight: 600, marginBottom: 10, fontSize: 15 }}>🧮 Calculadora de Insulina</div>
              <div style={{ color: "#64748b", fontSize: 12, marginBottom: 10 }}>
                Fator de sensibilidade: <strong style={{ color: "#e2e8f0" }}>{settings.sensitivity}</strong> | Razão insulina:carbo: 1U / <strong style={{ color: "#e2e8f0" }}>{settings.insulinRatio}g</strong>
              </div>
              <InsulinCalc settings={settings} />
            </div>
          </div>
        )}

        {/* ── EXERCISE ── */}
        {tab === "exercise" && (
          <div>
            <div style={card}>
              <div style={{ color: "#e2e8f0", fontWeight: 600, marginBottom: 14, fontSize: 15 }}>🏃 Registrar exercício</div>

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Tipo de exercício</label>
              <select value={exForm.type} onChange={e => setExForm(f => ({ ...f, type: e.target.value }))} style={{ ...inputStyle, marginBottom: 12 }}>
                {EXERCISE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Duração (minutos)</label>
              <input type="number" value={exForm.duration} onChange={e => setExForm(f => ({ ...f, duration: e.target.value }))} placeholder="ex: 45" style={{ ...inputStyle, marginBottom: 12 }} />

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Data e hora</label>
              <input type="datetime-local" value={exForm.date} onChange={e => setExForm(f => ({ ...f, date: e.target.value }))} style={{ ...inputStyle, marginBottom: 12 }} />

              <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>Observações</label>
              <input type="text" value={exForm.notes} onChange={e => setExForm(f => ({ ...f, notes: e.target.value }))} placeholder="ex: glicemia antes 140, depois 90" style={{ ...inputStyle, marginBottom: 14 }} />

              <button onClick={addExercise} style={{ ...btnPrimary, width: "100%" }}>✅ Salvar exercício</button>
            </div>

            <div style={{ ...card, background: "#0c1527", border: "1px solid #22c55e22" }}>
              <div style={{ fontSize: 12, color: "#22c55e", fontWeight: 600, marginBottom: 8 }}>💡 Exercício e glicemia</div>
              <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7 }}>
                • Aeróbico (caminhada, corrida) tende a <strong style={{ color: "#e2e8f0" }}>baixar</strong> a glicemia durante e após<br />
                • Anaeróbico (musculação) pode <strong style={{ color: "#e2e8f0" }}>elevar</strong> temporariamente<br />
                • Meça sua glicemia antes e após cada treino<br />
                • Exercícios regulares melhoram a sensibilidade à insulina e reduzem a HbA1c
              </div>
            </div>

            {exercises.length > 0 && (
              <div style={card}>
                <div style={{ color: "#64748b", fontSize: 12, marginBottom: 8 }}>Histórico de exercícios</div>
                {exercises.map(e => (
                  <div key={e.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid #1e293b" }}>
                    <div>
                      <div style={{ fontSize: 13, color: "#e2e8f0" }}>🏃 {e.type} · {e.duration} min</div>
                      <div style={{ fontSize: 11, color: "#475569" }}>{new Date(e.date).toLocaleString("pt-BR")}</div>
                    </div>
                    <button onClick={() => deleteExercise(e.id)} style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 16 }}>×</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── FOOD ── */}
        {tab === "food" && (
          <div>
            <div style={card}>
              <div style={{ color: "#e2e8f0", fontWeight: 600, marginBottom: 14, fontSize: 15 }}>🍽️ Análise de Refeição com IA</div>
              <FoodAnalyzer sensitivity={settings.sensitivity} />
            </div>
          </div>
        )}

        {/* ── HISTORY ── */}
        {tab === "history" && (
          <div>
            <div style={{ color: "#64748b", fontSize: 13, marginBottom: 10 }}>{readings.length} registros totais</div>
            {readings.length === 0 && (
              <div style={{ ...card, textAlign: "center", padding: 30, color: "#475569" }}>Nenhuma medição ainda</div>
            )}
            {readings.map(r => {
              const s = getStatus(r.value);
              return (
                <div key={r.id} style={{ ...card, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ background: s.bg + "44", border: `1px solid ${s.color}44`, borderRadius: 8, padding: "6px 10px", textAlign: "center", minWidth: 52 }}>
                      <div style={{ fontSize: 18, fontWeight: 700, color: s.color, lineHeight: 1 }}>{r.value}</div>
                      <div style={{ fontSize: 8, color: s.color }}>mg/dL</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 13, color: "#e2e8f0" }}>{r.mealTime}</div>
                      <div style={{ fontSize: 11, color: "#475569" }}>{new Date(r.date).toLocaleString("pt-BR")}</div>
                      {r.notes && <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{r.notes}</div>}
                    </div>
                  </div>
                  <button onClick={() => deleteReading(r.id)} style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 18, lineHeight: 1 }}>×</button>
                </div>
              );
            })}
          </div>
        )}

        {/* ── SETTINGS ── */}
        {tab === "settings" && (
          <div>
            <div style={card}>
              <div style={{ color: "#e2e8f0", fontWeight: 600, marginBottom: 14, fontSize: 15 }}>⚙️ Configurações</div>

              {[
                { key: "targetLow", label: "Glicemia mínima (mg/dL)", hint: "Padrão: 80" },
                { key: "targetHigh", label: "Glicemia máxima (mg/dL)", hint: "Padrão: 180" },
                { key: "sensitivity", label: "Fator de sensibilidade", hint: "Quanto 1U reduz (mg/dL). Ex: 40" },
                { key: "insulinRatio", label: "Razão insulina:carbo (g/U)", hint: "Gramas de carbo por 1U. Ex: 12" },
              ].map(({ key, label, hint }) => (
                <div key={key} style={{ marginBottom: 14 }}>
                  <label style={{ fontSize: 12, color: "#64748b", display: "block", marginBottom: 4 }}>{label}</label>
                  <input
                    type="number"
                    value={settings[key]}
                    onChange={e => setSettings(s => ({ ...s, [key]: parseFloat(e.target.value) || 0 }))}
                    style={inputStyle}
                  />
                  <div style={{ fontSize: 10, color: "#475569", marginTop: 3 }}>{hint}</div>
                </div>
              ))}
            </div>

            <div style={{ ...card, background: "#0c1527", border: "1px solid #ef444422" }}>
              <div style={{ fontSize: 12, color: "#ef4444", fontWeight: 600, marginBottom: 8 }}>⚠️ Aviso importante</div>
              <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7 }}>
                Este aplicativo é uma <strong style={{ color: "#e2e8f0" }}>ferramenta de acompanhamento pessoal</strong> e não substitui orientação médica. A HbA1c estimada e as doses de insulina sugeridas são aproximações — sempre siga as orientações do seu endocrinologista.
              </div>
            </div>

            <button
              onClick={() => {
                if (window.confirm("Apagar todos os dados?")) {
                  setReadings([]);
                  setExercises([]);
                }
              }}
              style={{ ...btnSecondary, color: "#ef4444", border: "1px solid #ef444433", marginTop: 4 }}
            >
              🗑️ Apagar todos os dados
            </button>
          </div>
        )}
      </div>

      {/* Bottom nav */}
      <div style={{ position: "fixed", bottom: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 480, background: "#020817", borderTop: "1px solid #1e293b", display: "flex", zIndex: 20 }}>
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              flex: 1,
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "10px 4px 8px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 2,
              borderTop: tab === t.id ? "2px solid #22c55e" : "2px solid transparent",
            }}
          >
            <span style={{ fontSize: 18 }}>{t.icon}</span>
            <span style={{ fontSize: 9, color: tab === t.id ? "#22c55e" : "#475569", fontWeight: tab === t.id ? 600 : 400 }}>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Insulin Calculator Component ─────────────────────────────────────────────
function InsulinCalc({ settings }) {
  const [glucose, setGlucose] = useState("");
  const [carbs, setCarbs] = useState("");
  const [result, setResult] = useState(null);

  const calculate = () => {
    const g = parseFloat(glucose) || 0;
    const c = parseFloat(carbs) || 0;
    const correctionDose = g > 100 && settings.sensitivity > 0 ? Math.max(0, (g - 100) / settings.sensitivity) : 0;
    const mealDose = c > 0 && settings.insulinRatio > 0 ? c / settings.insulinRatio : 0;
    const total = correctionDose + mealDose;
    setResult({ correctionDose: correctionDose.toFixed(1), mealDose: mealDose.toFixed(1), total: total.toFixed(1) });
  };

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
        <div>
          <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Glicemia (mg/dL)</label>
          <input type="number" value={glucose} onChange={e => setGlucose(e.target.value)} placeholder="ex: 180" style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Carboidratos (g)</label>
          <input type="number" value={carbs} onChange={e => setCarbs(e.target.value)} placeholder="ex: 45" style={inputStyle} />
        </div>
      </div>
      <button onClick={calculate} style={{ ...btnPrimary, width: "100%", marginBottom: 10 }}>🧮 Calcular</button>
      {result && (
        <div style={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 10, padding: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, textAlign: "center" }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "#60a5fa" }}>{result.correctionDose}U</div>
              <div style={{ fontSize: 10, color: "#64748b" }}>Correção</div>
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "#f59e0b" }}>{result.mealDose}U</div>
              <div style={{ fontSize: 10, color: "#64748b" }}>Refeição</div>
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "#22c55e" }}>{result.total}U</div>
              <div style={{ fontSize: 10, color: "#64748b" }}>Total</div>
            </div>
          </div>
          <div style={{ fontSize: 10, color: "#475569", marginTop: 8, borderTop: "1px solid #1e293b", paddingTop: 8 }}>
            ⚠️ Sugestão estimada — confirme com seu médico
          </div>
        </div>
      )}
    </div>
  );
}
