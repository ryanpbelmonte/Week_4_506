// Save-and-Publish Draft Editor
//
// This app has a known race condition between /draft and /publish.
// See README.md for the bug description and what you're being asked to do.
//
// Code-level instrumentation (assignment Step 1):
//   Set DEBUG_INSTRUMENTATION=1 to log entry/exit, payloads, and draft/published
//   state at each step. Capture with: DEBUG_INSTRUMENTATION=1 npm run harness > trace.txt

const express = require('express');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'static')));

// ---------------------------------------------------------------------------
// In-memory storage
// ---------------------------------------------------------------------------
// `currentDraft` is the most recent saved draft.
// `publishedDraft` is what /publish has marked as live.
//
// In a real app these would live in a database. For this assignment, in-memory
// is fine — the bug is in the timing, not the storage.
let currentDraft = '';
let publishedDraft = '';
let savesInFlight = 0;
let operationQueue = Promise.resolve();

// SAVE_COMMIT_DELAY_MS controls how long a /draft request takes to commit.
// In production this would represent database write latency, network latency,
// or any other delay between "request received" and "value updated."
//
// Set to 200ms by default to make the race condition reliably reproducible.
// Tests may override this via environment variable.
const SAVE_COMMIT_DELAY_MS = parseInt(process.env.SAVE_COMMIT_DELAY_MS || '200', 10);

const INSTRUMENT =
  process.env.DEBUG_INSTRUMENTATION === '1' || process.env.DEBUG_INSTRUMENTATION === 'true';

function isoNow() {
  return new Date().toISOString();
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function enqueueOperation(operation) {
  const run = operationQueue.then(operation, operation);
  operationQueue = run.catch(() => {});
  return run;
}

function harnessPhaseFrom(req) {
  return req.get('x-harness-phase') || undefined;
}

/** When instrumentation is off, still echo harness phase so trace.txt correlates. */
function logHarnessPhase(req) {
  const phase = harnessPhaseFrom(req);
  if (phase) {
    console.log(
      `[${isoNow()}] [SERVER] ${req.method} ${req.path} x-harness-phase=${phase}`,
    );
  }
}

function stateSnapshot() {
  return { currentDraft, publishedDraft, savesInFlight };
}

/**
 * Structured observability for Step 1 / trace.txt.
 * @param {'QUEUED'|'ENTRY'|'EXIT'|'COMMIT_BEFORE'|'COMMIT_AFTER'|'SCHEDULED'} event
 * @param {{ method: string, path: string, phase?: string }} route
 * @param {Record<string, unknown>} [extra] payload, requestTag, etc.
 */
function instrument(event, route, extra) {
  if (!INSTRUMENT) return;
  const line = {
    event,
    ...stateSnapshot(),
    xHarnessPhase: route.phase,
    ...extra,
  };
  console.log(
    `[${isoNow()}] [SERVER INSTRUMENT] ${route.method} ${route.path} ${JSON.stringify(line)}`,
  );
}

function routeCtx(req) {
  return { method: req.method, path: req.path, phase: harnessPhaseFrom(req) };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// POST /draft — save the current draft text.
//
// Note the artificial delay: the draft is not committed to currentDraft
// until SAVE_COMMIT_DELAY_MS milliseconds after the request arrives.
app.post('/draft', async (req, res) => {
  logHarnessPhase(req);
  const ctx = routeCtx(req);
  instrument('ENTRY', ctx, { body: req.body });

  const { content } = req.body;
  if (typeof content !== 'string') {
    instrument('EXIT', ctx, { status: 400, error: 'content must be a string' });
    return res.status(400).json({ error: 'content must be a string' });
  }

  const requestTag = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  savesInFlight += 1;
  instrument('QUEUED', ctx, {
    requestTag,
    payload: { content },
    commitAfterMs: SAVE_COMMIT_DELAY_MS,
    savesInFlight,
    note: 'save operation queued; publish requests behind it will wait before reading currentDraft',
  });

  await enqueueOperation(async () => {
    instrument('SCHEDULED', ctx, {
      requestTag,
      payload: { content },
      commitAfterMs: SAVE_COMMIT_DELAY_MS,
      savesInFlight,
      note: 'queue turn started; currentDraft will update after simulated commit delay',
    });

    // Simulate write latency while publish requests wait behind this queued save.
    await delay(SAVE_COMMIT_DELAY_MS);

    instrument('COMMIT_BEFORE', ctx, {
      requestTag,
      payload: { content },
      note: 'delay finished; about to assign currentDraft = payload',
    });
    currentDraft = content;
    savesInFlight -= 1;
    instrument('COMMIT_AFTER', ctx, {
      requestTag,
      payload: { content },
      savesInFlight,
      response: { ok: true, saved: content },
    });
  });

  res.json({ ok: true, saved: content });
});

// POST /publish — mark the most recent saved draft as live.
//
// THE BUG: this reads currentDraft *immediately*. If a /draft request is
// in flight (its timeout hasn't fired), publishedDraft will be set to the
// older saved value, not the in-flight one.
app.post('/publish', async (req, res) => {
  logHarnessPhase(req);
  const ctx = routeCtx(req);

  instrument('QUEUED', ctx, {
    savesInFlight,
    note: savesInFlight > 0
      ? `publish queued behind ${savesInFlight} pending save(s) before reading currentDraft`
      : 'publish queued with no pending saves',
  });

  const published = await enqueueOperation(async () => {
    const readValue = currentDraft;
    instrument('ENTRY', ctx, {
      readValue,
      savesInFlight,
      note: savesInFlight > 0
        ? `still has ${savesInFlight} pending save(s) at publish turn`
        : `safe read: currentDraft="${readValue}" after earlier save operations completed`,
    });

    publishedDraft = readValue;

    instrument('EXIT', ctx, {
      publishedDraft,
      response: { ok: true, published: publishedDraft },
    });

    return publishedDraft;
  });

  res.json({ ok: true, published });
});

// GET /published — return the currently published draft.
app.get('/published', (req, res) => {
  logHarnessPhase(req);
  const ctx = routeCtx(req);
  instrument('ENTRY', ctx, { observer: 'read publishedDraft only' });
  const body = { published: publishedDraft };
  instrument('EXIT', ctx, { response: body });
  res.json(body);
});

// GET /current — return the currently saved (committed) draft.
app.get('/current', (req, res) => {
  logHarnessPhase(req);
  const ctx = routeCtx(req);
  instrument('ENTRY', ctx, { observer: 'read currentDraft only' });
  const body = { current: currentDraft };
  instrument('EXIT', ctx, { response: body });
  res.json(body);
});

// Reset endpoint for tests.
app.post('/reset', async (req, res) => {
  logHarnessPhase(req);
  const ctx = routeCtx(req);
  instrument('QUEUED', ctx, { note: 'reset queued after any pending operations' });
  await enqueueOperation(async () => {
    instrument('ENTRY', ctx, { note: 'clearing both stores' });
    currentDraft = '';
    publishedDraft = '';
    savesInFlight = 0;
    instrument('EXIT', ctx, { savesInFlight, note: 'stores cleared' });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Server startup
// ---------------------------------------------------------------------------
const PORT = parseInt(process.env.PORT || '3000', 10);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Draft editor running on http://localhost:${PORT}`);
    console.log(`SAVE_COMMIT_DELAY_MS = ${SAVE_COMMIT_DELAY_MS}`);
    if (INSTRUMENT) {
      console.log('DEBUG_INSTRUMENTATION enabled — verbose request logging on');
    }
  });
}

module.exports = app;
