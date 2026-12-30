"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { audit, parse } = require("./engine.js");
const triage = require("./triage.json"),
  island = require("./island.json"),
  worker = require("./worker.json");
const simple = {
  job: "check",
  timeZone: "UTC",
  times: ["00:00"],
  from: "2026-03-01",
  through: "2026-03-01",
  fold: "first",
  gap: "skip",
  toleranceSeconds: 60,
  runs: [],
};
const epoch = Date.parse("2026-03-01T00:00:00Z");
const runs = (seconds) =>
  seconds.map((s, i) => ({
    id: "r" + i,
    at: new Date(epoch + s * 1000).toISOString().replace(".000", ""),
  }));

test("fall back distinguishes tied runs from definitely extra ones", () => {
  const result = audit(triage);
  assert.deepEqual(result.summary, {
    matched: 5,
    missing: 1,
    extra: 3,
    ambiguousSlots: 1,
    ambiguousRuns: 2,
    totalErrorSeconds: 70,
  });
  assert.deepEqual(result.slots[2].options, [2, 3]);
  assert.equal(result.slots[2].canSkip, false);
  assert.equal(result.runs[2].canSkip, true);
  assert.equal(result.runs[3].canSkip, true);
  assert.deepEqual(result.runs[4].options, []);
  assert.deepEqual(result.changes[0].alternatives, [
    "2026-11-01T05:15:00Z",
    "2026-11-01T06:15:00Z",
  ]);
  assert.equal(audit({ ...triage, fold: "last" }).slots[1].at, "2026-11-01T06:15:00Z");
  const both = audit({ ...triage, fold: "both" });
  assert.equal(both.summary.matched, 7);
  assert.deepEqual(
    both.slots.map((r) => r.at),
    both.slots.map((r) => r.at).sort(),
  );
});
test("a UTC schedule does not expand when the worker's own clock repeats", () => {
  const r = audit({ ...worker, fold: "both" });
  assert.equal(r.slots.length, 1);
  assert.equal(r.summary.extra, 3);
  assert.equal(r.runs[0].workerLocal, "2026-11-01T01:15:00-04:00");
  assert.equal(r.runs[1].workerLocal, "2026-11-01T01:15:00-05:00");
  assert.equal(r.slots[0].paired, 1);
});
test("spring gap moves to the first valid minute, not the same relative minute", () => {
  const c = {
    ...simple,
    timeZone: "America/New_York",
    from: "2026-03-08",
    through: "2026-03-08",
    times: ["02:40"],
  };
  assert.equal(audit(c).slots.length, 0);
  const r = audit({ ...c, gap: "next" });
  assert.equal(r.slots[0].at, "2026-03-08T07:00:00Z");
  assert.equal(r.slots[0].resolvedLocal, "2026-03-08T03:00");
});
test("two Lord Howe slots shift onto one instant and compete for one start", () => {
  const r = audit(island);
  assert.equal(r.summary.missing, 1);
  assert.deepEqual(r.runs[1].options, [1, 2]);
  assert.equal(r.slots[1].resolvedLocal, "2026-10-04T02:30");
  assert.equal(r.slots[2].canSkip, true);
  assert.equal(audit({ ...island, gap: "skip" }).summary.extra, 1);
});
test("half-hour fall back and skipped civil date", () => {
  const c = {
    ...island,
    from: "2026-04-05",
    through: "2026-04-05",
    fold: "both",
    times: ["01:47"],
  };
  assert.deepEqual(
    audit(c).slots.map((r) => r.at),
    ["2026-04-04T14:47:00Z", "2026-04-04T15:17:00Z"],
  );
  const d = {
    ...simple,
    from: "2011-12-30",
    through: "2011-12-30",
    timeZone: "Pacific/Apia",
    gap: "next",
  };
  assert.equal(audit(d).slots[0].resolvedLocal, "2011-12-31T00:00");
});
test("ISO weekdays use the local date, including eastern date-line offsets", () => {
  const c = {
    ...simple,
    through: "2026-03-07",
    timeZone: "Pacific/Kiritimati",
    weekdays: [1, 7],
  };
  assert.deepEqual(
    audit(c).slots.map((r) => r.at),
    ["2026-02-28T10:00:00Z", "2026-03-01T10:00:00Z"],
  );
});
test("cardinality comes before closest start and tolerance is inclusive", () => {
  const r = audit({ ...simple, times: ["00:00", "00:01"], runs: runs([10, -60]) });
  assert.equal(r.summary.matched, 2);
  assert.equal(r.summary.totalErrorSeconds, 110);
  assert.equal(r.runs[0].id, "r1");
  assert.equal(r.slots[0].paired, 0);
  assert.equal(r.slots[1].paired, 1);
});
test("simultaneous runs keep input order and all equally good options", () => {
  const r = audit({ ...simple, runs: runs([0, 0, 0]), toleranceSeconds: 0 });
  assert.deepEqual(r.slots[0].options, [0, 1, 2]);
  assert.equal(r.slots[0].paired, 0);
  assert.equal(r.summary.ambiguousRuns, 3);
  assert.equal(r.summary.extra, 2);
});
test("an empty schedule still reports every observed launch", () => {
  const r = audit({ ...simple, weekdays: [1], runs: runs([-4000, 0, 90000]) });
  assert.equal(r.slots.length, 0);
  assert.equal(r.summary.extra, 3);
  assert.ok(r.runs.every((s) => s.canSkip && !s.ambiguous));
  assert.ok(audit(simple).slots[0].canSkip);
});
test("reject malformed dates, offsets, policy names and ambiguous identifiers", () => {
  for (const patch of [
    { from: "2026-02-29" },
    { through: "2026-04-01" },
    { through: "2026-01-01" },
    { timeZone: "No/Place" },
    { workerTimeZone: "+06:00" },
    { timeZone: "" },
    { times: ["01:02", "01:02"] },
    { times: ["24:00"] },
    { times: [] },
    { weekdays: [0] },
    { weekdays: [2, 2] },
    { fold: "earliest" },
    { gap: "advance" },
    { job: " " },
    { extra: true },
    { toleranceSeconds: 1.5 },
    { toleranceSeconds: 3601 },
    { runs: runs(Array(513).fill(0)) },
    { runs: [...runs([0]), ...runs([1])] },
    { runs: [{ id: "x", at: "2026-01-01T04:00:00+01:00" }] },
    { runs: [{ id: "x", at: "2026-02-29T04:00:00Z" }] },
    { runs: [{ id: "x", at: "2026-11-01T02:30:00" }] },
  ])
    assert.throws(() => audit({ ...simple, ...patch }));
  assert.throws(() => parse("é".repeat(131073)), /256/);
  assert.deepEqual(parse("\uFEFF{}"), {});
});
test("calendars are isolated from policy edits and caller changes", () => {
  const c = structuredClone(triage),
    r = audit(c);
  r.changes[0].alternatives.splice(0);
  r.slots[0].options.push(42);
  assert.deepEqual(audit(c), audit(structuredClone(triage)));
  assert.deepEqual(c, triage);
  assert.equal(audit(c).changes[0].alternatives.length, 2);
});
test("largest log and date range remain bounded", () => {
  const c = {
    ...simple,
    through: "2026-03-31",
    times: Array.from({ length: 8 }, (_, i) => "00:0" + i),
    runs: runs(Array(512).fill(0)),
    toleranceSeconds: 3600,
  };
  const r = audit(c);
  assert.equal(r.slots.length, 248);
  assert.equal(r.summary.matched, 8);
  assert.equal(r.runs.length, 512);
});

// Independent oracle. Enumerate sets of ordered pairs by deciding the
// partner of each slot, with no dynamic programming or numerical weights.
function oracle(slots, starts, tolerance) {
  let bestCount = -1,
    error = Infinity,
    optimal = [];
  function visit(i, j, pairs, loss) {
    if (i === slots.length) {
      if (pairs.length > bestCount || (pairs.length === bestCount && loss < error)) {
        optimal = [];
        bestCount = pairs.length;
        error = loss;
      }
      if (pairs.length === bestCount && loss === error) optimal.push(pairs);
      return;
    }
    visit(i + 1, j, pairs, loss);
    for (let k = j; k < starts.length; k++) {
      const diff = Math.abs(starts[k] - slots[i]);
      if (diff <= tolerance) visit(i + 1, k + 1, [...pairs, [i, k]], loss + diff);
    }
  }
  visit(0, 0, [], 0);
  return { bestCount, error, optimal };
}
test("2,500 generated logs agree with every brute-force optimal alignment", () => {
  let seed = 93;
  const rand = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % n;
  };
  const targets = [0, 60, 120, 180, 240];
  const times = targets.map((_, i) => "00:0" + i);
  for (let pass = 0; pass < 2500; pass++) {
    const starts = Array.from({ length: rand(7) }, () => 15 * (rand(25) - 4)).sort(
      (a, b) => a - b,
    );
    const toleranceSeconds = rand(10) * 15;
    const r = audit({ ...simple, times, runs: runs(starts), toleranceSeconds });
    const { bestCount, error, optimal } = oracle(targets, starts, toleranceSeconds);
    assert.equal(r.summary.matched, bestCount);
    assert.equal(r.summary.totalErrorSeconds, error);
    const witness = r.slots.flatMap((s, i) => (s.paired === null ? [] : [[i, s.paired]]));
    assert.ok(optimal.some((o) => JSON.stringify(o) === JSON.stringify(witness)));
    for (const [side, items] of [r.slots, r.runs].entries())
      items.forEach((item, i) => {
        const values = new Set(optimal.map((ps) => ps.find((p) => p[side] === i)?.[1 - side]));
        assert.equal(item.ambiguous, values.size > 1);
        assert.equal(item.canSkip, values.delete(undefined));
        assert.deepEqual(
          item.options,
          [...values].sort((a, b) => a - b),
        );
        if (item.paired !== null) assert.equal([r.runs, r.slots][side][item.paired].paired, i);
      });
  }
});
test("CLI, output safety, exit codes and portable report", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slotfold-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "case.json"),
    html = join(dir, "audit.html");
  const run = (...args) =>
    spawnSync(process.execPath, [join(__dirname, "cli.cjs"), ...args], {
      encoding: "utf8",
      cwd: dir,
    });
  const c = { ...simple, job: "</script><b>$&{{VIEW}}", runs: runs([0]) };
  writeFileSync(file, JSON.stringify(c));
  const out = run(file, "--check", "--html", html);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), audit(c));
  const report = readFileSync(html, "utf8");
  assert.ok(!report.includes(c.job));
  assert.equal(JSON.parse(report.match(/id="cases">([^<]+)/)[1]).input.job, c.job);
  assert.equal(run(file, "--html", html).status, 2);
  assert.equal(readFileSync(html, "utf8"), report);
  writeFileSync(file, JSON.stringify(triage));
  assert.equal(run(file, "--check").status, 1);
  assert.equal(run(file).status, 0);
  assert.equal(run(file, "--bad").status, 2);
  writeFileSync(file, "{");
  assert.equal(run(file).status, 2);
  writeFileSync(file, Buffer.from([0xff]));
  assert.equal(run(file).status, 2);
});
