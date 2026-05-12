#!/usr/bin/env node
/**
 * Week 4 harness — drives POST /reset, /draft, /publish under controlled timing
 * so the save/publish race fires deterministically and logs a human-readable trace.
 *
 * Run:  npm run harness
 * Capture for Step 2 (full server instrumentation + harness):
 *   DEBUG_INSTRUMENTATION=1 npm run harness > trace.txt 2>&1
 *
 * Env:
 *   SAVE_COMMIT_DELAY_MS — default 300 (matches tests/race.test.js)
 *   HARNESS_RACE_RUNS    — how many identical race scenarios (default 5); set to 1 for a quick run
 *   DEBUG_INSTRUMENTATION — set to 1 or true for entry/exit/state logs in app/server.js
 */

// Match tests/race.test.js so the overlap is reliable (commit slower than publish fires).
process.env.SAVE_COMMIT_DELAY_MS = process.env.SAVE_COMMIT_DELAY_MS || '300';

const RACE_RUNS = Math.max(1, parseInt(process.env.HARNESS_RACE_RUNS || '5', 10) || 5);

const supertest = require('supertest');
const app = require('../app/server.js');

function isoTime() {
  return new Date().toISOString();
}

/** Every line is tagged so trace.txt stays readable next to server instrumentation. */
function harnessLog(phase, message, detail) {
  const extra = detail !== undefined ? ` ${JSON.stringify(detail)}` : '';
  console.log(`[${isoTime()}] [HARNESS ${phase}] ${message}${extra}`);
}

function printBanner() {
  const node = process.version;
  const delay = process.env.SAVE_COMMIT_DELAY_MS;
  harnessLog('BANNER', '=== week4 save/publish race harness ===', {
    scenarioId: 'race-then-control',
    node,
    SAVE_COMMIT_DELAY_MS: delay,
    HARNESS_RACE_RUNS: RACE_RUNS,
    note: 'X-Harness-Phase header on each request correlates with [SERVER] lines when instrumentation is enabled',
  });
}

/** Tag requests so server logs can tie each handler entry to a harness phase. */
function phase(agent, name) {
  return agent.set('X-Harness-Phase', name);
}

/** Reads committed draft and published draft via GET routes (observer, not part of the race). */
async function logServerState(agent, label) {
  const [currentRes, publishedRes] = await Promise.all([
    phase(agent.get('/current'), `state:${label}:current`).expect(200),
    phase(agent.get('/published'), `state:${label}:published`).expect(200),
  ]);
  harnessLog('STATE', label, {
    GET_current: currentRes.body.current,
    GET_published: publishedRes.body.published,
  });
}

/**
 * One overlap: draft A committed, then draft B in flight + publish immediately.
 * Returns publish body and overlap duration for determinism summary.
 */
async function runRaceOverlapOnce(agent, runIndex) {
  harnessLog('SECTION', `--- race scenario run ${runIndex + 1}/${RACE_RUNS} ---`);

  await phase(agent.post('/reset'), 'reset').expect(200);
  harnessLog('STEP', 'POST /reset complete — server state cleared');
  await logServerState(agent, 'after reset');

  await phase(agent.post('/draft'), 'draft-a')
    .send({ content: 'draft A' })
    .expect(200);
  harnessLog('STEP', 'POST /draft "draft A" awaited — save A fully committed');
  await logServerState(agent, 'after draft A');

  harnessLog(
    'RACE',
    'Overlapping phase: dispatch save B, then publish immediately (publish may run before B commits)',
  );

  const overlapStart = Date.now();

  const saveBPromise = phase(agent.post('/draft'), 'draft-b-inflight').send({ content: 'draft B' });
  harnessLog('RACE', 'POST /draft "draft B" dispatched — in flight until commit delay');

  const publishPromise = phase(agent.post('/publish'), 'publish-overlap');
  harnessLog('RACE', 'POST /publish dispatched right after save B (no wait for B)');

  const [saveBRes, publishRes] = await Promise.all([saveBPromise, publishPromise]);
  const overlapMs = Date.now() - overlapStart;

  harnessLog('RESULT', `save B + publish both finished in ${overlapMs}ms`);
  harnessLog('RESULT', 'ordering note', {
    explanation:
      'If overlapMs is roughly SAVE_COMMIT_DELAY_MS, publish likely ran inside save B commit window (race window).',
    overlapMs,
    saveCommitDelayMs: process.env.SAVE_COMMIT_DELAY_MS,
  });
  harnessLog('RESULT', 'save B HTTP response', {
    status: saveBRes.status,
    body: saveBRes.body,
  });
  harnessLog('RESULT', 'publish HTTP response', {
    status: publishRes.status,
    body: publishRes.body,
  });

  await logServerState(agent, 'after overlap (committed draft vs published)');

  const published = publishRes.body.published;
  const expectedStale = published === 'draft A';
  const expectedFixed = published === 'draft B';
  harnessLog('OUTCOME', 'interpretation', {
    published,
    brokenCodeTypical: expectedStale ? 'yes (stale draft A published while B was in flight)' : 'no',
    looksFixed: expectedFixed ? 'yes (publish saw draft B)' : 'no',
  });

  return { published, overlapMs, expectedStale, expectedFixed };
}

async function runDeterminismBlock(agent) {
  harnessLog('SECTION', `=== determinism block: ${RACE_RUNS} identical race runs (reset each time) ===`);

  const outcomes = [];
  for (let i = 0; i < RACE_RUNS; i += 1) {
    outcomes.push(await runRaceOverlapOnce(agent, i));
  }

  const publishedValues = outcomes.map((o) => o.published);
  const unique = [...new Set(publishedValues)];
  harnessLog('SUMMARY', 'determinism check', {
    runs: RACE_RUNS,
    publishedEachRun: publishedValues,
    uniqueOutcomes: unique,
    allIdentical: unique.length === 1,
  });

  if (unique.length > 1) {
    harnessLog('WARN', 'Outcomes differ across runs — harness or environment may be flaky; investigate timing');
  } else {
    harnessLog('SUMMARY', `All ${RACE_RUNS} runs agreed on published="${unique[0]}" (deterministic pattern)`);
  }

  harnessLog(
    'EXPECT',
    'On broken code: each run typically shows published "draft A" (stale) because /publish read currentDraft before B committed',
  );
  harnessLog('EXPECT', 'After a correct fix: each run should show published "draft B"');
}

/** Control path: no overlapping save — mirrors tests/race.test.js second test. */
async function runNoRaceControl(agent) {
  harnessLog('SECTION', '=== no-race control (save fully completes before publish) ===');

  await phase(agent.post('/reset'), 'control-reset').expect(200);
  harnessLog('STEP', 'POST /reset (control)');

  await phase(agent.post('/draft'), 'control-draft-only')
    .send({ content: 'committed draft' })
    .expect(200);
  harnessLog('STEP', 'POST /draft awaited — single save, no overlap');

  const publishRes = await phase(agent.post('/publish'), 'control-publish-after-save').expect(200);

  harnessLog('RESULT', 'publish HTTP response (control)', {
    status: publishRes.status,
    body: publishRes.body,
  });
  await logServerState(agent, 'after control publish');

  const ok = publishRes.body.published === 'committed draft';
  harnessLog('OUTCOME', 'control path', {
    ok,
    note: 'Even broken /publish logic reads correct currentDraft here because no save is in flight',
  });
}

async function main() {
  printBanner();

  const agent = supertest(app);
  harnessLog('SETUP', `Effective SAVE_COMMIT_DELAY_MS=${process.env.SAVE_COMMIT_DELAY_MS}`);

  await runDeterminismBlock(agent);
  await runNoRaceControl(agent);

  harnessLog('BANNER', '=== harness complete ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
