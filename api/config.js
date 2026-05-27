import { getModelConfig } from "../lib/foundry.js";

export default function handler(req, res) {
  const cfg = getModelConfig();
  res.setHeader("Cache-Control", "no-store");
  if (!cfg.ready) {
    res.status(200).json({
      ready: false,
      message: `Missing required env var(s): ${cfg.missing.join(", ")}.`,
      evaluators: cfg.evaluators,
      orchestrator: cfg.orchestrator,
    });
    return;
  }
  res.status(200).json({
    ready: true,
    evaluators: cfg.evaluators,
    orchestrator: cfg.orchestrator,
    apiVersion: cfg.apiVersion,
  });
}
