import { getModelConfig, callFoundryJSON } from "../lib/foundry.js";

// 4 sequential LLM calls in the worst case (3 evaluators in parallel + 1 orchestrator).
// Hobby Vercel = 60s max; bump to 300 if on Pro.
export const config = { maxDuration: 60 };

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, Number(n) || 0)); }
function round(n) { return Math.round(Number(n) || 0); }

function buildEvaluatorPrompt(content, profile) {
  const citationLine = profile.citationRelevant
    ? `Also assess "wouldCite": whether an AI summariser would likely cite THIS page over competitors when asked about the topic.`
    : `For this content type the "would the AI cite this page over competitors" question is NOT applicable. Set "wouldCite" to null.`;

  return `You are evaluating how reliably an AI can read and trust a piece of medical-affairs content.

CONTENT TYPE: ${profile.label}
(${profile.description})

CONTENT:
"""
${content}
"""

For each question below, attempt to extract the answer SOLELY from the content above. Do not use outside knowledge to fill gaps — if the content does not state it, mark it not found.

QUESTIONS:
${profile.questions.map((q, i) => `${i + 1}. [${q.id}] ${q.label}`).join("\n")}

Then assess three sub-scores (0-100), interpreted in the context of THIS content type:
- extraction: how completely and correctly the questions could be answered from the content
- confidence: how unambiguous and well-specified the content is (penalise vague/hedged language)
- consistency: how likely a model is to extract the same answers on repeated reads (penalise structural ambiguity)

${citationLine}

Respond ONLY with valid JSON, no markdown, no preamble:
{
  "answers": [ { "id": "<question id>", "found": true, "answer": "short faithful extraction or summary" } ],
  "subscores": { "extraction": 0, "confidence": 0, "consistency": 0 },
  "wouldCite": ${profile.citationRelevant ? "true" : "null"},
  "topGap": "the single most valuable missing or weak element to fix for this content type"
}`;
}

function buildOrchestratorPrompt(profile, perModelOutputs) {
  const successful = perModelOutputs.filter((m) => !m.error && m.result);
  return `You are the lead reviewer of an editorial trust panel. Three independent evaluator models read the same piece of medical-affairs content against the same question set, and each produced a structured judgement.

Your job is to CONSOLIDATE their judgements into a single, well-calibrated verdict. Where the evaluators agree, lean into that agreement. Where they disagree, weigh the disagreement — large divergence on a subscore is itself a signal that consistency is weaker, and you should reflect that.

CONTENT TYPE: ${profile.label}
(${profile.description})

QUESTIONS:
${profile.questions.map((q, i) => `${i + 1}. [${q.id}] ${q.label}`).join("\n")}

EVALUATOR OUTPUTS (${successful.length} of ${perModelOutputs.length} returned valid JSON):
${perModelOutputs.map((m, i) => {
  if (m.error || !m.result) {
    return `\n--- Evaluator ${i + 1}: ${m.label} (FAILED: ${m.error || "no output"}) ---`;
  }
  return `\n--- Evaluator ${i + 1}: ${m.label} ---\n${JSON.stringify(m.result, null, 2)}`;
}).join("\n")}

WEIGHTS for the overall composite (apply EXACTLY): extraction ${profile.weights.extraction}, confidence ${profile.weights.confidence}, consistency ${profile.weights.consistency}.

Respond ONLY with valid JSON, no markdown, no preamble:
{
  "answers": [ { "id": "<question id>", "found": true|false, "answer": "consolidated short faithful extraction (omit if not found)" } ],
  "subscores": { "extraction": 0-100, "confidence": 0-100, "consistency": 0-100 },
  "overall": 0-100,
  "wouldCite": ${profile.citationRelevant ? "true|false" : "null"},
  "topGap": "the single most valuable missing or weak element to fix",
  "rationale": "one short sentence on where the evaluators agreed or diverged"
}`;
}

function normaliseEvaluatorResult(raw, profile) {
  if (!raw || typeof raw !== "object") throw new Error("evaluator output not an object");
  const subscores = {
    extraction: clamp(raw?.subscores?.extraction, 0, 100),
    confidence: clamp(raw?.subscores?.confidence, 0, 100),
    consistency: clamp(raw?.subscores?.consistency, 0, 100),
  };
  const answers = Array.isArray(raw.answers)
    ? raw.answers
        .filter((a) => a && typeof a.id === "string")
        .map((a) => ({
          id: a.id,
          found: !!a.found,
          answer: typeof a.answer === "string" ? a.answer : undefined,
        }))
    : [];
  return {
    subscores,
    answers,
    wouldCite: profile.citationRelevant
      ? (raw.wouldCite === true || raw.wouldCite === false ? raw.wouldCite : null)
      : null,
    topGap: typeof raw.topGap === "string" ? raw.topGap : "",
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const cfg = getModelConfig();
  if (!cfg.ready) {
    res.status(503).json({ error: `Foundry not configured: missing ${cfg.missing.join(", ")}` });
    return;
  }

  const { content, profile } = req.body || {};
  if (typeof content !== "string" || !content.trim()) {
    res.status(400).json({ error: "Missing 'content'." });
    return;
  }
  if (!profile || typeof profile !== "object" || !Array.isArray(profile.questions) || !profile.weights) {
    res.status(400).json({ error: "Missing or invalid 'profile'." });
    return;
  }

  const evaluatorModels = [
    { id: "m1", label: process.env.MODEL_1 },
    { id: "m2", label: process.env.MODEL_2 },
    { id: "m3", label: process.env.MODEL_3 },
  ];
  const orchestratorModel = process.env.ORCHESTRATOR_MODEL;

  const evaluatorPrompt = buildEvaluatorPrompt(content, profile);

  // 1) Fan-out to the 3 evaluators in parallel
  const evaluatorRuns = await Promise.all(
    evaluatorModels.map(async (m) => {
      try {
        const raw = await callFoundryJSON({
          model: m.label,
          messages: [
            { role: "system", content: "You are an exacting editorial reviewer. Respond with JSON only — no markdown, no commentary." },
            { role: "user", content: evaluatorPrompt },
          ],
          temperature: 0.2,
          maxTokens: 1500,
          timeoutMs: 40000,
        });
        const normalised = normaliseEvaluatorResult(raw, profile);
        return { ...m, result: normalised, error: null };
      } catch (e) {
        return { ...m, result: null, error: e.message || "unknown error" };
      }
    })
  );

  // Build the perModel payload that the UI will display in the disclosure.
  const perModel = evaluatorRuns.map((r) => ({
    id: r.id,
    label: r.label,
    error: r.error || null,
    subscores: r.result?.subscores || null,
    wouldCite: r.result?.wouldCite ?? null,
  }));

  const successful = evaluatorRuns.filter((r) => r.result);
  if (!successful.length) {
    res.status(502).json({
      error: "All evaluator models failed. " +
             evaluatorRuns.map((r) => `${r.label}: ${r.error}`).join(" | "),
      perModel,
    });
    return;
  }

  // 2) Orchestrator consolidation
  const orchestratorPrompt = buildOrchestratorPrompt(profile, evaluatorRuns);
  let consolidated;
  try {
    const raw = await callFoundryJSON({
      model: orchestratorModel,
      messages: [
        { role: "system", content: "You are a senior editorial reviewer consolidating a multi-model verdict. Respond with JSON only — no markdown." },
        { role: "user", content: orchestratorPrompt },
      ],
      temperature: 0.1,
      maxTokens: 1800,
      timeoutMs: 45000,
    });
    consolidated = raw;
  } catch (e) {
    res.status(502).json({ error: `Orchestrator failed: ${e.message || "unknown error"}`, perModel });
    return;
  }

  // 3) Normalise and shape the response for the UI
  const subscores = {
    extraction: clamp(consolidated?.subscores?.extraction, 0, 100),
    confidence: clamp(consolidated?.subscores?.confidence, 0, 100),
    consistency: clamp(consolidated?.subscores?.consistency, 0, 100),
  };

  const overallRaw = consolidated?.overall;
  const overall = (overallRaw != null && !Number.isNaN(Number(overallRaw)))
    ? clamp(overallRaw, 0, 100)
    : round(
        subscores.extraction * profile.weights.extraction +
        subscores.confidence * profile.weights.confidence +
        subscores.consistency * profile.weights.consistency
      );

  const answers = Array.isArray(consolidated?.answers)
    ? consolidated.answers
        .filter((a) => a && typeof a.id === "string")
        .map((a) => ({
          id: a.id,
          found: !!a.found,
          answer: typeof a.answer === "string" ? a.answer : undefined,
        }))
    : [];

  res.status(200).json({
    subscores,
    overall,
    answers,
    wouldCite: profile.citationRelevant
      ? (consolidated?.wouldCite === true || consolidated?.wouldCite === false ? consolidated.wouldCite : null)
      : null,
    topGap: typeof consolidated?.topGap === "string" ? consolidated.topGap : "",
    rationale: typeof consolidated?.rationale === "string" ? consolidated.rationale : "",
    perModel,
  });
}
