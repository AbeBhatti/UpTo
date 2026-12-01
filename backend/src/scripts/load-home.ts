/**
 * Load test for Home (WO-11): N students opening Home at once. One Home load
 * is what web/lib/events.ts getHomeData() sends, three GET /events in
 * parallel (now, today, week; limit 100), so 20 loads is 60 requests at once.
 *
 *   API_URL=http://localhost:4000 npx tsx src/scripts/load-home.ts
 *   API_URL=https://<backend>.onrender.com LOADS=20 ROUNDS=3 npx tsx src/scripts/load-home.ts
 *
 * Round 1 is cold, the rest are warm. Reads only; nothing is written. Exits 1
 * if any request fails (a pool overflow shows up here as a 500, and in the
 * backend log as EMAXCONNSESSION) or if a warm round's slowest Home load
 * takes WARM_LIMIT_MS (default 1000) or more.
 */

const api = (process.env.API_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const loads = Number(process.env.LOADS ?? 20);
const rounds = Number(process.env.ROUNDS ?? 3);
const warmLimitMs = Number(process.env.WARM_LIMIT_MS ?? 1000);
const cookie = process.env.COOKIE; // optional: a signed-in session, so myStatus is computed too

interface Outcome {
  ms: number;
  failures: string[];
}

async function homeLoad(): Promise<Outcome> {
  const started = performance.now();
  const failures: string[] = [];
  await Promise.all(
    (["now", "today", "week"] as const).map(async (when) => {
      try {
        const response = await fetch(`${api}/events?when=${when}&limit=100`, cookie ? { headers: { cookie } } : {});
        const body = (await response.json()) as { ok: boolean; error?: { code: string; message: string } };
        if (!response.ok || !body.ok) failures.push(`${when}: HTTP ${response.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`.trim());
      } catch (error) {
        failures.push(`${when}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }),
  );
  return { ms: performance.now() - started, failures };
}

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

let failed = false;
console.log(`${loads} concurrent Home loads (${loads * 3} requests) x ${rounds} rounds against ${api}`);
for (let round = 1; round <= rounds; round += 1) {
  const outcomes = await Promise.all(Array.from({ length: loads }, homeLoad));
  const times = outcomes.map((outcome) => outcome.ms).sort((a, b) => a - b);
  const failures = outcomes.flatMap((outcome) => outcome.failures);
  const label = round === 1 ? "cold" : "warm";
  console.log(
    `round ${round} (${label}): p50 ${percentile(times, 50).toFixed(0)} ms, p95 ${percentile(times, 95).toFixed(0)} ms, ` +
      `slowest ${times[times.length - 1]!.toFixed(0)} ms, ${failures.length} failed requests`,
  );
  for (const failure of [...new Set(failures)].slice(0, 5)) console.log(`  ${failure}`);
  if (failures.length > 0) failed = true;
  if (round > 1 && times[times.length - 1]! >= warmLimitMs) {
    console.log(`  warm Home load over ${warmLimitMs} ms`);
    failed = true;
  }
}
process.exitCode = failed ? 1 : 0;
