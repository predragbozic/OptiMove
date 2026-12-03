export function createBuilderTiming(res, now = () => performance.now()) {
  const started = now();
  const phases = new Map();
  const startPhase = (name) => {
    const phaseStart = now();
    return () => phases.set(name, (phases.get(name) || 0) + now() - phaseStart);
  };
  return {
    startPhase,
    async measure(name, work) {
      const finish = startPhase(name);
      try { return await work(); }
      finally { finish(); }
    },
    json(body) {
      const timings = [...phases, ["total", now() - started]];
      res.setHeader?.("Server-Timing", timings.map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`).join(", "));
      return res.json(body);
    },
  };
}
