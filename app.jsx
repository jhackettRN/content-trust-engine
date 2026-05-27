// ============================================================
// AI TRUST STUDIO — multi-profile + auto-detection
// Backed by Azure AI Foundry: 3 evaluator models + 1 orchestrator.
// All model calls happen server-side in /api/*.
// ============================================================

const { useState, useMemo, useRef, useEffect, useCallback } = React;

// ─── Content profile registry ───
const CONTENT_PROFILES = [
  {
    id: "disease-education",
    label: "Unbranded disease education",
    short: "Disease ed",
    description: "HCP-facing disease-state page; defines a condition, who to suspect, how to diagnose, manage, and refer.",
    weights: { extraction: 0.45, confidence: 0.30, consistency: 0.25 },
    citationRelevant: true,
    questions: [
      { id: "condition", label: "What is the condition?" },
      { id: "suspect",   label: "Who should be suspected of having it?" },
      { id: "criteria",  label: "What are the diagnostic criteria?" },
      { id: "guideline", label: "Which guideline applies?" },
      { id: "referral",  label: "Where / when should the clinician refer?" },
    ],
  },
  {
    id: "poster-summary",
    label: "Congress poster summary",
    short: "Poster",
    description: "Scientific abstract under a poster title; structured as background, methods, results, conclusions.",
    weights: { extraction: 0.55, confidence: 0.30, consistency: 0.15 },
    citationRelevant: false,
    questions: [
      { id: "objective",   label: "What was the study objective?" },
      { id: "design",      label: "What was the study design and population?" },
      { id: "endpoints",   label: "What were the primary endpoints?" },
      { id: "results",     label: "What were the key results, with numbers?" },
      { id: "conclusion",  label: "What is the stated conclusion?" },
      { id: "limitations", label: "Are limitations or disclosures stated?" },
    ],
  },
  {
    id: "patient-profile",
    label: "Patient profile / story",
    short: "Patient",
    description: "Patient-facing or illustrative patient narrative; describes lived experience, journey, and context.",
    weights: { extraction: 0.40, confidence: 0.45, consistency: 0.15 },
    citationRelevant: false,
    questions: [
      { id: "who",        label: "Who is the patient (demographics, context)?" },
      { id: "journey",    label: "What is their condition and journey to diagnosis?" },
      { id: "experience", label: "What is the lived experience / burden described?" },
      { id: "support",    label: "What support, resources, or next steps are offered?" },
      { id: "tone",       label: "Is the language plain, non-promotional, and respectful?" },
    ],
  },
  {
    id: "payer-value",
    label: "Payer value dossier",
    short: "Payer",
    description: "Payer-facing value communication or AMCP-style dossier section; addresses unmet need, clinical evidence, comparators, place in therapy, and health-economic value for formulary or HTA review.",
    weights: { extraction: 0.40, confidence: 0.25, consistency: 0.35 },
    citationRelevant: false,
    questions: [
      { id: "population",  label: "What is the eligible population and unmet need?" },
      { id: "evidence",    label: "What is the pivotal clinical evidence (trial, design, effect size)?" },
      { id: "comparator",  label: "What is the relevant comparator and place in therapy?" },
      { id: "economics",   label: "What budget-impact or cost-effectiveness data is provided?" },
      { id: "safety",      label: "What safety / tolerability information is disclosed?" },
      { id: "subgroups",   label: "Are relevant subgroups or coverage criteria specified?" },
    ],
  },
];

const SAMPLES = {
  "disease-education": `IgA nephropathy (IgAN), also known as Berger disease, is a chronic kidney disease in which deposits of immunoglobulin A build up in the glomeruli, causing inflammation that can progressively impair kidney function.

It should be suspected in patients presenting with persistent microscopic or episodic visible (gross) haematuria, often following an upper respiratory tract infection, and in those with proteinuria or otherwise unexplained chronic kidney disease, particularly in younger adults.

Definitive diagnosis requires a kidney biopsy demonstrating dominant or co-dominant mesangial IgA deposition on immunofluorescence.

Management should align with the KDIGO 2021 Clinical Practice Guideline for the Management of Glomerular Diseases, which emphasises optimised supportive care, including renin-angiotensin system blockade and blood-pressure control.`,

  "poster-summary": `Background: Treatment-resistant IgA nephropathy (IgAN) remains a clinical challenge despite optimised supportive care. We evaluated targeted-release budesonide as an adjunct to renin-angiotensin system blockade.

Methods: Phase 3, randomised, double-blind, placebo-controlled trial (NeoFlow-IgAN). 364 adults with biopsy-confirmed IgAN and persistent proteinuria ≥1 g/day despite stable RAS blockade were randomised 1:1 to budesonide 16 mg/day or placebo for 9 months, with a 15-month follow-up.

Primary endpoint: change in 24-hour urine protein-to-creatinine ratio (UPCR) at month 9. Key secondary: eGFR slope over 24 months.

Results: At month 9, budesonide produced a 31% greater reduction in UPCR vs placebo (ratio 0.69; 95% CI 0.59–0.81; p<0.001). eGFR slope over 24 months was −1.4 vs −3.7 mL/min/1.73 m²/year (difference 2.3; p=0.002).

Conclusion: Targeted-release budesonide reduced proteinuria and preserved kidney function in patients with treatment-resistant IgAN.

Limitations: predominantly White European cohort; long-term renal outcomes beyond 2 years not yet available. Disclosures: study sponsored by Calliope Therapeutics; three authors are employees.`,

  "patient-profile": `Marta is 34. She's a graphic designer in Lisbon, recently engaged, and runs trail half-marathons on the weekend.

Three years ago, after a bad sinus infection, she noticed her urine had turned the colour of rust. Her GP ran a dipstick test, found blood and a small amount of protein, and referred her to a nephrologist. After a kidney biopsy, she was diagnosed with IgA nephropathy.

The hardest part, she says, was the in-between — the months of feeling well while being told her kidneys were quietly inflamed. "You look fine. You feel fine. But there's a clock running you can't see." She has changed her diet, cut alcohol, and takes a daily ACE inhibitor. She still runs.

Her clinic offers a quarterly check-in, a dietitian referral, and a private patient group on a messaging app. Marta wants other newly-diagnosed patients to know the diagnosis is the start of a long, manageable conversation — not a verdict.`,

  "payer-value": `Value summary — Targeted-release budesonide (TRB) for IgA nephropathy

Unmet need. IgA nephropathy (IgAN) is the most common primary glomerulonephritis worldwide, with up to 30–40% of patients progressing to kidney failure within 20 years of diagnosis despite optimised renin-angiotensin system (RAS) blockade. There is no disease-modifying therapy approved across all major markets for the treatment-resistant subset.

Eligible population. Adults with biopsy-confirmed IgAN, urine protein-to-creatinine ratio (UPCR) ≥ 1.5 g/g, and eGFR ≥ 30 mL/min/1.73 m² despite ≥ 3 months of stable, maximally tolerated RAS blockade.

Pivotal evidence. NeoFlow-IgAN (NCT0461xx), a phase 3, double-blind, placebo-controlled trial in 364 patients. At month 9, TRB produced a 31% greater reduction in UPCR vs placebo (ratio 0.69; 95% CI 0.59–0.81; p<0.001). eGFR slope was preserved over 24 months: −1.4 vs −3.7 mL/min/1.73 m²/year (difference 2.3; p=0.002).

Comparator and place in therapy. Standard of care is optimised RAS blockade with adjunctive SGLT2 inhibition. TRB is positioned as add-on for the high-risk, treatment-resistant subset who remain proteinuric on background therapy — not as a replacement for first-line care.

Safety. Most-frequent treatment-emergent adverse events were peripheral oedema (17.6% vs 6.1%), hypertension (12.1% vs 8.3%), and acne (9.3% vs 1.7%). No new safety signals over 24 months of follow-up.

Budget impact. In a hypothetical 1-million-member US commercial plan, the modelled three-year incremental cost is $0.34 per member per month, offset by an estimated 18% reduction in progression to kidney replacement therapy in the eligible subgroup, yielding net savings of $0.11 PMPM by year 3.

Coverage criteria proposed. Use limited to adult patients meeting the eligible-population definition above, with renewal contingent on a ≥ 30% reduction in UPCR at month 9 vs baseline.`,
};

// ─── Tweak defaults ───
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "density": "regular",
  "showModels": true,
  "animTempo": "medium",
  "accent": "#1F3D34"
}/*EDITMODE-END*/;

// ─── Score band helpers ───
function scoreTone(v) {
  if (v == null) return "fail";
  if (v >= 75) return "good";
  if (v >= 50) return "warn";
  return "fail";
}

// ─── Weighted composite (used as a fallback if orchestrator omits overall) ───
function weightedOverall(subscores, weights) {
  return Math.round(
    subscores.extraction  * weights.extraction +
    subscores.confidence  * weights.confidence +
    subscores.consistency * weights.consistency
  );
}

// ─── Cheap stable hash for the detection cache ───
function hashContent(s) {
  let h = 5381;
  const step = Math.max(1, Math.floor(s.length / 256));
  for (let i = 0; i < s.length; i += step) {
    h = ((h << 5) + h) ^ s.charCodeAt(i);
  }
  return (h >>> 0).toString(36) + ":" + s.length;
}

// ─── API client ───
async function apiPost(path, body, timeoutMs = 90000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `${path} failed (${res.status})`);
    }
    return data;
  } finally {
    clearTimeout(t);
  }
}

async function apiGet(path) {
  const res = await fetch(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${path} failed (${res.status})`);
  return data;
}

// ============================================================
// ProfileSelect
// ============================================================
function ProfileSelect({ activeProfile, detection, onChange }) {
  const current = activeProfile?.id;
  const lowConf = detection && !detection.manual && detection.confidence < 60;

  return (
    <div className="profile-select" data-low={lowConf || undefined}>
      <div className="profile-select-wrap">
        <select
          value={current || ""}
          onChange={(e) => onChange(e.target.value)}
        >
          {CONTENT_PROFILES.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        <span className="caret">▾</span>
      </div>

      {detection && (
        <span
          className="profile-badge"
          data-manual={detection.manual || undefined}
          data-low={lowConf || undefined}
          title={detection.reason || ""}
        >
          <span className="d"></span>
          {detection.manual
            ? <>manual override</>
            : <>auto · {detection.confidence}% {lowConf && "· confirm?"}</>}
        </span>
      )}
    </div>
  );
}

// ============================================================
// Header
// ============================================================
function Header({
  status, onRun, running, hasContent,
  activeProfile, detection, onProfileChange,
}) {
  const stateLabel =
    status === "detecting" ? "Detecting type" :
    status === "scoring"   ? "Reading content" :
    status === "ready"     ? "Index ready" :
    status === "error"     ? "Error" :
                             "Awaiting check";

  return (
    <header className="hdr">
      <div className="hdr-brand">
        <div className="hdr-mark"><span></span></div>
        <div className="hdr-title">AI Trust Studio</div>
        <div className="hdr-rule"></div>
        <ProfileSelect
          activeProfile={activeProfile}
          detection={detection}
          onChange={onProfileChange}
        />
      </div>
      <div className="hdr-status" data-state={running ? "running" : status}>
        <span className="dot"></span>
        <span>{stateLabel}</span>
      </div>
      <button
        className={"run-btn" + (running ? " is-running" : "")}
        disabled={running || !hasContent}
        onClick={onRun}
      >
        <span>{
          status === "detecting" ? "Detecting" :
          status === "scoring"   ? "Scoring"   :
                                   "Run trust check"
        }</span>
        <span className="arrow">{running ? "↻" : "→"}</span>
      </button>
    </header>
  );
}

// ============================================================
// Model strip — shows the 3 evaluators + the orchestrator
// ============================================================
function ModelStrip({ config, ready }) {
  if (!config) {
    return (
      <div className="models">
        <span className="models-lbl">Consuming models</span>
        <span className="models-tail">Loading configuration…</span>
      </div>
    );
  }
  const evaluators = config.evaluators || [];
  const orchestrator = config.orchestrator;
  return (
    <div className="models">
      <span className="models-lbl">Consuming models</span>
      {evaluators.map((m) => (
        <span key={m.id} className="model-chip" data-active={ready}>
          <span className="pill"></span>
          <span>{m.label}</span>
        </span>
      ))}
      {orchestrator && (
        <span className="model-chip" data-active={ready} data-role="orchestrator">
          <span className="pill"></span>
          <span>{orchestrator.label} · orchestrator</span>
        </span>
      )}
      <span className="models-tail">
        Three evaluators read in parallel; the orchestrator consolidates.
      </span>
    </div>
  );
}

// ============================================================
// Authoring pane
// ============================================================
function AuthoringPane({ content, setContent, running, activeProfile }) {
  const wordCount = useMemo(
    () => content.trim().split(/\s+/).filter(Boolean).length,
    [content]
  );
  const charCount = content.length;
  const avgWord = useMemo(() => {
    const words = content.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return 0;
    return (words.reduce((s, w) => s + w.length, 0) / words.length).toFixed(1);
  }, [content]);

  const profile = activeProfile || CONTENT_PROFILES[0];

  return (
    <section className="pane">
      <div className="pane-hd">
        <h2>Content source</h2>
        <span className="meta">Substrate-independent</span>
      </div>

      <div className={"editor-wrap" + (running ? " is-reading" : "")}>
        <textarea
          className="editor"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          spellCheck={false}
          placeholder="Paste or write the content an AI will be expected to read…"
        />
      </div>

      <div className="editor-foot">
        <div className="l">Source stats</div>
        <div className="v">
          <span>{wordCount} words</span>
          <span>{charCount} chars</span>
          <span>{avgWord} avg word</span>
          <span>{content.split(/\n\s*\n/).filter(Boolean).length} paragraphs</span>
        </div>
      </div>

      <div className="qset">
        <div className="qset-hd">
          <span>Question set · what an AI should extract</span>
          <span className="cnt">{profile.questions.length} questions</span>
        </div>
        <div className="qset-list">
          {profile.questions.map((q) => (
            <span key={q.id} className="q">{q.id}</span>
          ))}
        </div>
      </div>
    </section>
  );
}

// ============================================================
// Animated number
// ============================================================
function useCountUp(target, duration, deps = []) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (target == null) { setV(0); return; }
    const start = performance.now();
    const dur = Math.max(50, duration);
    let done = false;
    function tick() {
      if (done) return;
      const p = Math.min(1, (performance.now() - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setV(Math.round(target * eased));
      if (p >= 1) { done = true; }
    }
    const interval = setInterval(() => {
      tick();
      if (done) clearInterval(interval);
    }, 16);
    return () => { done = true; clearInterval(interval); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, duration, ...deps]);
  return v;
}

// ============================================================
// Dial / Subscore
// ============================================================
function Dial({ value, duration }) {
  const v = useCountUp(value, duration);
  const r = 58, c = 2 * Math.PI * r;
  const off = c * (1 - v / 100);
  const tone = scoreTone(value);
  const color =
    tone === "good" ? "oklch(0.62 0.11 155)" :
    tone === "warn" ? "oklch(0.72 0.13 75)"  :
                      "oklch(0.60 0.16 25)";

  return (
    <div className="dial">
      <svg viewBox="0 0 144 144" aria-hidden="true">
        <circle cx="72" cy="72" r={r} fill="none" stroke="var(--line)" strokeWidth="4" />
        <circle
          cx="72" cy="72" r={r}
          fill="none"
          stroke={color}
          strokeWidth="4"
          strokeLinecap="butt"
          strokeDasharray={c}
          strokeDashoffset={off}
          transform="rotate(-90 72 72)"
          style={{ transition: `stroke-dashoffset ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)` }}
        />
        {[0, 25, 50, 75, 100].map((p) => {
          const a = (-90 + p * 3.6) * Math.PI / 180;
          const r1 = r + 6, r2 = r + 10;
          return (
            <line
              key={p}
              x1={72 + r1 * Math.cos(a)} y1={72 + r1 * Math.sin(a)}
              x2={72 + r2 * Math.cos(a)} y2={72 + r2 * Math.sin(a)}
              stroke="var(--mute-2)" strokeWidth="1"
            />
          );
        })}
      </svg>
      <div className="n">
        <div className="num">{v}</div>
        <div className="lbl">/ 100</div>
      </div>
    </div>
  );
}

function Subscore({ label, value, duration, weight }) {
  const v = useCountUp(value, duration);
  const tone = scoreTone(value);
  return (
    <div className="subscore" data-tone={tone}>
      <span className="lbl">
        {label}
        {weight != null && (
          <em className="wt">×{(weight).toFixed(2)}</em>
        )}
      </span>
      <span className="v">{v}</span>
      <div className="track">
        <div className="fill" style={{ width: `${v}%` }}></div>
      </div>
    </div>
  );
}

// ============================================================
// Per-model judgements disclosure
// ============================================================
function PerModelPanel({ perModel, profile }) {
  if (!perModel || !perModel.length) return null;
  return (
    <details className="per-model">
      <summary>
        <span>Per-model judgements · {perModel.length} evaluators</span>
        <span className="caret">›</span>
      </summary>
      <div className="per-model-body">
        {perModel.map((m) => {
          const ok = !m.error && m.subscores;
          const overall = ok
            ? weightedOverall(m.subscores, profile.weights)
            : null;
          const tone = ok ? scoreTone(overall) : "fail";
          return (
            <div key={m.id} className="pm-row" data-tone={tone} data-error={!ok || undefined}>
              <div className="pm-name">
                {m.label || m.id}
                <span className="role">evaluator</span>
              </div>
              {ok ? (
                <div className="pm-scores">
                  <span><em>EX</em>{m.subscores.extraction}</span>
                  <span><em>CF</em>{m.subscores.confidence}</span>
                  <span><em>CS</em>{m.subscores.consistency}</span>
                </div>
              ) : (
                <div className="pm-err">{m.error || "no response"}</div>
              )}
              <div className="pm-overall">{overall ?? "—"}</div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

// ============================================================
// Result pane
// ============================================================
function ResultPane({ status, result, error, tempo, profile, detection }) {
  const durations = {
    subtle: { dial: 800,  bar: 700,  stagger: 80  },
    medium: { dial: 1400, bar: 1200, stagger: 180 },
    bold:   { dial: 2000, bar: 1700, stagger: 280 },
  };
  const d = durations[tempo] || durations.medium;

  return (
    <section className="pane">
      <div className="pane-hd">
        <h2>AI Trust Index — this page</h2>
        <span className="meta">v0.4 · governed</span>
      </div>

      {status === "idle" && (
        <div className="empty">
          <div className="glyph">◇</div>
          <div>
            Edit the content on the left, then run a trust check.<br/>
            Three Foundry models read in parallel; an orchestrator<br/>
            consolidates the verdict.
          </div>
          <div className="kbd">⇧ + ↵ to run</div>
        </div>
      )}

      {(status === "detecting" || status === "scoring") && (
        <div className="running">
          <div className="stage-list">
            <div className="st" data-active={status === "detecting"} data-done={status === "scoring" || status === "ready"}>
              <span className="m">01</span>
              <span className="t">Detecting content type</span>
              <span className="bars"><i></i><i></i><i></i><i></i></span>
            </div>
            <div className="st" data-active={status === "scoring"}>
              <span className="m">02</span>
              <span className="t">Reading against the question set</span>
              <span className="bars"><i></i><i></i><i></i><i></i></span>
            </div>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="err">{error}</div>
      )}

      {status === "ready" && result && profile && (
        <ResultBody r={result} d={d} profile={profile} detection={detection} />
      )}
    </section>
  );
}

function ResultBody({ r, d, profile, detection }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    setStep(0);
    const t1 = setTimeout(() => setStep(1), Math.max(200, d.dial - 200));
    const t2 = setTimeout(() => setStep(2), d.dial);
    const t3 = setTimeout(() => setStep(3), d.dial + profile.questions.length * d.stagger + 100);
    const t4 = setTimeout(() => setStep(4), d.dial + profile.questions.length * d.stagger + 350);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); clearTimeout(t4); };
  }, [r, d.dial, d.stagger, profile]);

  const fadeStyle = (visible) => ({
    opacity: visible ? 1 : 0,
    transform: visible ? "translateY(0)" : "translateY(6px)",
    transition: "opacity 0.45s ease-out, transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
  });

  const overall = r.overall;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      <div className="score-block" style={fadeStyle(true)}>
        <Dial value={overall} duration={d.dial} />
        <div className="subscores">
          <Subscore
            label="Extraction accuracy"
            value={r.subscores.extraction}
            duration={d.bar}
            weight={profile.weights.extraction}
          />
          <Subscore
            label="Confidence calibration"
            value={r.subscores.confidence}
            duration={d.bar}
            weight={profile.weights.confidence}
          />
          <Subscore
            label="Consistency across runs"
            value={r.subscores.consistency}
            duration={d.bar}
            weight={profile.weights.consistency}
          />
        </div>
      </div>

      {profile.citationRelevant && r.wouldCite != null && (
        <div className="citation" style={fadeStyle(step >= 1)}>
          <div className="q">Would the AI cite this page over competitors?</div>
          <div className="a" data-tone={r.wouldCite ? "good" : "fail"}>
            <span className="dot"></span>
            <span>{r.wouldCite ? "Yes — likely cited" : "Unlikely"}</span>
          </div>
        </div>
      )}
      {!profile.citationRelevant && (
        <div className="citation citation-na" style={fadeStyle(step >= 1)}>
          <div className="q">Citation check</div>
          <div className="a" data-tone="na">
            <span className="dot"></span>
            <span>n/a for {profile.short.toLowerCase()}</span>
          </div>
        </div>
      )}

      <div style={fadeStyle(step >= 2)}>
        <div className="section-hd">
          <span>What the AI extracted</span>
          <span className="r">
            {(r.answers || []).filter((a) => a.found).length} of {profile.questions.length} found
          </span>
        </div>
        <div className="answers">
          {profile.questions.map((q, i) => {
            const a = (r.answers || []).find((x) => x.id === q.id) || { found: false };
            const visible = step >= 2;
            return (
              <div
                key={q.id}
                className="ans"
                data-found={a.found}
                style={{
                  opacity: visible ? 1 : 0,
                  transform: visible ? "translateY(0)" : "translateY(4px)",
                  transition: `opacity 0.45s ease-out ${i * d.stagger}ms, transform 0.45s cubic-bezier(0.22, 1, 0.36, 1) ${i * d.stagger}ms`,
                }}
              >
                <span className="mark">{a.found ? "●" : "○"}</span>
                <div className="q">{q.label}</div>
                {a.found && a.answer && (
                  <div className="a">{a.answer}</div>
                )}
                {!a.found && (
                  <div className="a">not stated in content</div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {r.topGap && (
        <div className="lift" style={fadeStyle(step >= 3)}>
          <div className="lbl">Lift<br/>the score</div>
          <div className="text">{r.topGap}</div>
          <div className="cta">
            <span>↑</span><span>Highest-value fix · re-run after editing</span>
          </div>
        </div>
      )}

      {r.perModel && r.perModel.length > 0 && (
        <div style={fadeStyle(step >= 4)}>
          <PerModelPanel perModel={r.perModel} profile={profile} />
        </div>
      )}
    </div>
  );
}

// ============================================================
// Tweaks
// ============================================================
function Tweaks({ t, setTweak }) {
  return (
    <TweaksPanel>
      <TweakSection label="Display" />
      <TweakRadio
        label="Density"
        value={t.density}
        options={["compact", "regular", "comfortable"]}
        onChange={(v) => setTweak("density", v)}
      />
      <TweakToggle
        label="Multi-model strip"
        value={t.showModels}
        onChange={(v) => setTweak("showModels", v)}
      />

      <TweakSection label="Scoring animation" />
      <TweakRadio
        label="Tempo"
        value={t.animTempo}
        options={["subtle", "medium", "bold"]}
        onChange={(v) => setTweak("animTempo", v)}
      />

      <TweakSection label="Accent" />
      <TweakColor
        label="Instrument color"
        value={t.accent}
        options={["#1F3D34", "#0E0E0C", "#2A4D8A", "#7A4E2D"]}
        onChange={(v) => setTweak("accent", v)}
      />
    </TweaksPanel>
  );
}

// ============================================================
// App
// ============================================================
function App() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);

  const [content, setContent]     = useState(SAMPLES["disease-education"]);
  const [status, setStatus]       = useState("idle");
  const [result, setResult]       = useState(null);
  const [error, setError]         = useState(null);
  const [detection, setDetection] = useState(null);
  const [config, setConfig]       = useState(null);
  const [configError, setConfigError] = useState(null);

  // Load model configuration once
  useEffect(() => {
    apiGet("/api/config")
      .then((cfg) => {
        setConfig(cfg);
        if (!cfg.ready) {
          setConfigError(cfg.message || "Azure Foundry is not configured.");
        }
      })
      .catch((e) => {
        setConfigError(e.message || "Failed to load configuration.");
      });
  }, []);

  const detectionCache = useRef(new Map());
  const activeProfile = detection?.profile || CONTENT_PROFILES[0];

  useEffect(() => {
    document.documentElement.style.setProperty("--accent", t.accent);
  }, [t.accent]);
  useEffect(() => {
    document.documentElement.setAttribute("data-density", t.density);
  }, [t.density]);

  const handleProfileChange = (id) => {
    const profile = CONTENT_PROFILES.find((p) => p.id === id);
    if (!profile) return;

    const isOnASample = Object.values(SAMPLES).includes(content);
    if (isOnASample && SAMPLES[id]) {
      const sample = SAMPLES[id];
      setContent(sample);
      setResult(null);
      setStatus("idle");
      setDetection({ profile, confidence: 100, reason: "loaded as sample", manual: true });
      detectionCache.current.set(hashContent(sample), {
        profile, confidence: 100, reason: "loaded as sample", manual: true,
      });
    } else {
      setDetection({ profile, confidence: 100, reason: "manually selected", manual: true });
    }
  };

  const handleRun = useCallback(async () => {
    setError(null);
    setResult(null);

    if (!config?.ready) {
      setError(configError || "Azure Foundry is not configured on the server.");
      setStatus("error");
      return;
    }

    try {
      // 1) Detect (cached by content hash + manual overrides respected)
      let det;
      const h = hashContent(content);
      if (detection?.manual) {
        det = detection;
      } else if (detectionCache.current.has(h)) {
        det = detectionCache.current.get(h);
      } else {
        setStatus("detecting");
        const profilesPayload = CONTENT_PROFILES.map((p) => ({
          id: p.id, description: p.description,
        }));
        const data = await apiPost("/api/detect", {
          content,
          profiles: profilesPayload,
        });
        const profile = CONTENT_PROFILES.find((p) => p.id === data.id) || CONTENT_PROFILES[0];
        det = {
          profile,
          confidence: Math.max(0, Math.min(100, data.confidence ?? 0)),
          reason: data.reason || "",
          manual: false,
        };
        detectionCache.current.set(h, det);
      }
      setDetection(det);

      // 2) Score with the chosen profile via fan-out + orchestrator
      setStatus("scoring");
      const profilePayload = {
        id: det.profile.id,
        label: det.profile.label,
        description: det.profile.description,
        weights: det.profile.weights,
        citationRelevant: det.profile.citationRelevant,
        questions: det.profile.questions,
      };
      const r = await apiPost("/api/score", { content, profile: profilePayload });
      if (r.overall == null && r.subscores) {
        r.overall = weightedOverall(r.subscores, det.profile.weights);
      }

      setResult(r);
      setStatus("ready");
    } catch (e) {
      console.error(e);
      setError("Scoring failed — " + (e.message || "could not parse model response") + ". Try again.");
      setStatus("error");
    }
  }, [content, detection, config, configError]);

  useEffect(() => {
    function onKey(e) {
      if (e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        if (status !== "detecting" && status !== "scoring" && content.trim()) handleRun();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRun, status, content]);

  const running = status === "detecting" || status === "scoring";

  return (
    <div className="app">
      <Header
        status={status}
        running={running}
        hasContent={!!content.trim()}
        onRun={handleRun}
        activeProfile={activeProfile}
        detection={detection}
        onProfileChange={handleProfileChange}
      />
      {t.showModels && <ModelStrip config={config} ready={status === "ready"} />}
      {configError && (
        <div className="config-banner">
          {configError} Set <code>AZURE_FOUNDRY_ENDPOINT</code>, <code>AZURE_FOUNDRY_KEY</code>,
          {" "}<code>MODEL_1</code>, <code>MODEL_2</code>, <code>MODEL_3</code>, and
          {" "}<code>ORCHESTRATOR_MODEL</code> in your Vercel project environment.
        </div>
      )}
      <div className="body">
        <AuthoringPane
          content={content}
          setContent={setContent}
          running={running}
          activeProfile={activeProfile}
        />
        <ResultPane
          status={status}
          result={result}
          error={error}
          tempo={t.animTempo}
          profile={activeProfile}
          detection={detection}
        />
      </div>
      <Tweaks t={t} setTweak={setTweak} />
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
