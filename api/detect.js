import { getModelConfig, callFoundryJSON } from "../lib/foundry.js";

export const config = { maxDuration: 30 };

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

  const { content, profiles } = req.body || {};
  if (typeof content !== "string" || !content.trim()) {
    res.status(400).json({ error: "Missing 'content'." });
    return;
  }
  if (!Array.isArray(profiles) || !profiles.length) {
    res.status(400).json({ error: "Missing 'profiles'." });
    return;
  }

  const orchestratorModel = process.env.ORCHESTRATOR_MODEL;

  const prompt = `Classify this medical-affairs content into exactly one type.

CONTENT:
"""
${content.slice(0, 2000)}
"""

TYPES:
${profiles.map(p => `- ${p.id}: ${p.description}`).join("\n")}

Respond ONLY with valid JSON, no markdown, no preamble:
{ "id": "the-best-fit-id", "confidence": 0-100, "reason": "one short sentence" }`;

  try {
    const parsed = await callFoundryJSON({
      model: orchestratorModel,
      messages: [
        { role: "system", content: "You are a precise classifier. Respond with JSON only." },
        { role: "user", content: prompt },
      ],
      temperature: 0,
      maxTokens: 200,
      timeoutMs: 25000,
    });

    const validIds = new Set(profiles.map(p => p.id));
    const id = validIds.has(parsed.id) ? parsed.id : profiles[0].id;
    const confidence = Math.max(0, Math.min(100, Number(parsed.confidence) || 0));
    const reason = typeof parsed.reason === "string" ? parsed.reason : "";

    res.status(200).json({ id, confidence, reason });
  } catch (e) {
    res.status(502).json({ error: e.message || "Detection failed." });
  }
}
