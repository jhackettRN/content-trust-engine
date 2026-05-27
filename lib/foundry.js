// Azure AI Foundry chat-completions client.
//
// Targets the Foundry unified inference endpoint:
//   POST {AZURE_FOUNDRY_ENDPOINT}/chat/completions?api-version=...
//   header api-key: {AZURE_FOUNDRY_KEY}
//   body  { model: "<deployment name>", messages, temperature, response_format }
//
// All four models (3 evaluators + 1 orchestrator) live behind the same
// endpoint + key; only the deployment name differs.

const DEFAULT_API_VERSION = "2024-05-01-preview";

function readConfig() {
  const endpoint = process.env.AZURE_FOUNDRY_ENDPOINT;
  const apiKey = process.env.AZURE_FOUNDRY_KEY;
  const apiVersion = process.env.AZURE_FOUNDRY_API_VERSION || DEFAULT_API_VERSION;
  const model1 = process.env.MODEL_1;
  const model2 = process.env.MODEL_2;
  const model3 = process.env.MODEL_3;
  const orchestrator = process.env.ORCHESTRATOR_MODEL;
  return { endpoint, apiKey, apiVersion, model1, model2, model3, orchestrator };
}

export function getModelConfig() {
  const c = readConfig();
  const ready = !!(c.endpoint && c.apiKey && c.model1 && c.model2 && c.model3 && c.orchestrator);
  const missing = [];
  if (!c.endpoint) missing.push("AZURE_FOUNDRY_ENDPOINT");
  if (!c.apiKey) missing.push("AZURE_FOUNDRY_KEY");
  if (!c.model1) missing.push("MODEL_1");
  if (!c.model2) missing.push("MODEL_2");
  if (!c.model3) missing.push("MODEL_3");
  if (!c.orchestrator) missing.push("ORCHESTRATOR_MODEL");

  return {
    ready,
    missing,
    apiVersion: c.apiVersion,
    evaluators: [
      { id: "m1", label: c.model1 || "model 1" },
      { id: "m2", label: c.model2 || "model 2" },
      { id: "m3", label: c.model3 || "model 3" },
    ],
    orchestrator: { id: "orchestrator", label: c.orchestrator || "orchestrator" },
  };
}

function buildUrl(endpoint, apiVersion) {
  const trimmed = endpoint.replace(/\/+$/, "");
  const hasPath = /\/chat\/completions(\?|$)/.test(trimmed);
  const base = hasPath ? trimmed.replace(/\/chat\/completions.*$/, "") : trimmed;
  return `${base}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`;
}

export async function callFoundry({ model, messages, temperature = 0.2, maxTokens = 2048, jsonMode = true, timeoutMs = 60000 }) {
  const { endpoint, apiKey, apiVersion } = readConfig();
  if (!endpoint || !apiKey) {
    throw new Error("Azure Foundry endpoint or key not configured.");
  }
  if (!model) throw new Error("No model specified for Foundry call.");

  const url = buildUrl(endpoint, apiVersion);
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (jsonMode) body.response_format = { type: "json_object" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
        "Authorization": `Bearer ${apiKey}`,
        "extra-parameters": "pass-through",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === "AbortError") throw new Error(`Foundry call for "${model}" timed out after ${timeoutMs}ms.`);
    throw new Error(`Foundry call for "${model}" failed: ${e.message}`);
  }
  clearTimeout(timer);

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Foundry ${model} ${res.status}: ${text.slice(0, 600)}`);
  }
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(`Foundry ${model} returned non-JSON envelope: ${text.slice(0, 200)}`); }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.length) {
    throw new Error(`Foundry ${model} returned empty message content.`);
  }
  return content;
}

export function parseJsonResponse(text) {
  let clean = String(text).replace(/```json|```/g, "").trim();
  const firstBrace = clean.indexOf("{");
  const lastBrace = clean.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1) {
    clean = clean.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(clean);
}

export async function callFoundryJSON(args) {
  const text = await callFoundry({ ...args, jsonMode: true });
  return parseJsonResponse(text);
}
