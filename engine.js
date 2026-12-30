"use strict";

// The browser and Node use the same code. All arithmetic uses whole UTC seconds.
const Slotfold = (() => {
  const day = 86400;
  const stamp = (s) => new Date(s * 1000).toISOString().replace(".000", "");
  const wall = (s) => stamp(s).slice(0, 16);
  function requireThat(ok, why) {
    if (!ok) throw new Error(why);
  }
  function keys(obj, allowed, label) {
    requireThat(
      obj && typeof obj === "object" && !Array.isArray(obj),
      label + " must be an object",
    );
    for (const k of Object.keys(obj)) {
      requireThat(allowed.includes(k), "Unexpected field in " + label + ": " + k);
    }
  }
  function date(s) {
    requireThat(
      typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s),
      "Expected a date in 2000–2099",
    );
    const t = Date.parse(s + "T00:00:00Z") / 1000;
    requireThat(Number.isFinite(t) && stamp(t).slice(0, 10) === s, "Invalid date: " + s);
    return t;
  }
  function uniqueList(list, max, valid, msg) {
    requireThat(
      Array.isArray(list) &&
        list.length > 0 &&
        list.length <= max &&
        list.every(valid) &&
        new Set(list).size === list.length,
      msg,
    );
  }
  function label(s) {
    return (
      typeof s === "string" &&
      s.length >= 1 &&
      s.length <= 80 &&
      s === s.trim() &&
      !/[\x00-\x1f\x7f]/.test(s)
    );
  }
  function validate(input) {
    keys(
      input,
      [
        "job",
        "timeZone",
        "workerTimeZone",
        "from",
        "through",
        "times",
        "weekdays",
        "fold",
        "gap",
        "toleranceSeconds",
        "runs",
      ],
      "case",
    );
    const {
      job,
      timeZone,
      from,
      through,
      times,
      weekdays = [1, 2, 3, 4, 5, 6, 7],
      fold,
      gap,
      toleranceSeconds,
      runs,
    } = input;
    requireThat(label(job), "Give the job a name (1–80 characters)");
    const validZone = (z) => label(z) && /^[A-Za-z][A-Za-z0-9_+./-]*$/.test(z);
    requireThat(validZone(timeZone), "Expected an IANA time zone");
    const worker = input.workerTimeZone;
    if (worker !== undefined) requireThat(validZone(worker), "Expected an IANA worker time zone");
    const host = worker
      ? new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
          timeZone: worker,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
          timeZoneName: "longOffset",
        })
      : null;
    const start = date(from),
      end = date(through);
    requireThat(end >= start && end - start < 31 * day, "Use 1–31 consecutive calendar dates");
    uniqueList(
      times,
      8,
      (t) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t),
      "Use 1–8 distinct HH:mm times",
    );
    uniqueList(
      weekdays,
      7,
      (n) => Number.isInteger(n) && n >= 1 && n <= 7,
      "Weekdays must be unique ISO numbers 1–7",
    );
    requireThat(["first", "last", "both"].includes(fold), "Fold must be first, last or both");
    requireThat(["skip", "next"].includes(gap), "Gap must be skip or next");
    requireThat(
      Number.isInteger(toleranceSeconds) && toleranceSeconds >= 0 && toleranceSeconds <= 3600,
      "Tolerance must be 0–3600 whole seconds",
    );
    requireThat(
      Array.isArray(runs) && runs.length <= 512,
      "Supply a runs array with up to 512 starts",
    );
    const ids = new Set();
    const observed = runs.map((run, i) => {
      keys(run, ["id", "at"], "run " + i);
      const { id, at } = run;
      requireThat(
        label(id) && !ids.has(id),
        "Missing, invalid or duplicate run id at row " + (i + 1),
      );
      ids.add(id);
      const t =
        typeof at === "string" && /^(19|20|21)\d{2}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at)
          ? Date.parse(at) / 1000
          : NaN;
      requireThat(
        Number.isFinite(t) && stamp(t) === at,
        "Run " + id + " needs a valid UTC time like 2026-11-01T05:30:00Z",
      );
      if (!host) return { id, at, time: t };
      const fields = Object.fromEntries(
        host.formatToParts(t * 1000).map((p) => [p.type, p.value]),
      );
      const { year, month, day, hour, minute, second, timeZoneName } = fields;
      const workerLocal =
        year +
        "-" +
        month +
        "-" +
        day +
        "T" +
        hour +
        ":" +
        minute +
        ":" +
        second +
        timeZoneName.replace("GMT", "").replace(/^$/, "+00:00");
      return { id, at, time: t, workerLocal };
    });
    // Keep input order as the secondary key for simultaneous starts.
    return { start, end, weekdays, observed: observed.sort((a, b) => a.time - b.time) };
  }

  // Enumerate real UTC minutes. Never guess an offset or assume a one-hour jump.
  // Retain only the requested wall minutes, plus forward jumps that cover one.
  let recent;
  function resolve(input, start, end, weekdays) {
    const { timeZone, times } = input;
    const token = JSON.stringify([timeZone, start, end, weekdays, times]);
    if (recent?.token === token) return recent.rows;
    const fmt = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const byMinute = new Map();
    for (let d = start; d <= end; d += day) {
      if (!weekdays.includes(new Date(d * 1000).getUTCDay() || 7)) continue;
      for (const time of times) {
        const [h, m] = time.split(":").map(Number);
        const local = d + h * 3600 + m * 60;
        byMinute.set(local, { local: wall(local), instants: [] });
      }
    }
    let previous;
    const parts = {};
    for (let t = start - 2 * day; t < end + 3 * day; t += 60) {
      for (const { type, value } of fmt.formatToParts(t * 1000)) {
        if (type !== "literal") parts[type] = Number(value);
      }
      const current =
        Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 1000;
      byMinute.get(current)?.instants.push(t);
      if (previous !== undefined && current > previous + 60) {
        for (const [key, row] of byMinute)
          if (key > previous && key < current) {
            row.next = t;
            row.resumed = wall(current);
          }
      }
      previous = current;
    }
    const rows = Array.from(byMinute.values()).sort((a, b) => a.local.localeCompare(b.local));
    recent = { token, rows };
    return rows;
  }

  function expand(rows, fold, gap) {
    const slots = [],
      changes = [];
    for (const { local, instants, next, resumed } of rows) {
      const count = instants.length;
      if (!count) {
        requireThat(next !== undefined, "Could not resolve wall time " + local);
        changes.push({ local, kind: "gap", resumed, alternatives: [stamp(next)], policy: gap });
        if (gap === "next")
          slots.push({
            local,
            time: next,
            at: stamp(next),
            kind: "shifted",
            resolvedLocal: resumed,
          });
        continue;
      }
      if (count > 1)
        changes.push({ local, kind: "fold", alternatives: instants.map(stamp), policy: fold });
      instants.forEach((t, i) => {
        if (count > 1 && fold !== "both" && i !== (fold === "first" ? 0 : count - 1)) return;
        slots.push({
          local,
          time: t,
          at: stamp(t),
          kind: count === 1 ? "normal" : "fold",
          occurrence: i + 1,
        });
      });
    }
    slots.sort((a, b) => a.time - b.time);
    return { slots, changes };
  }

  // A pair is worth more than the largest possible total deviation.
  // Two passes let us identify every edge on any optimal monotone path.
  function reconcile(expected, actual, tolerance) {
    const n = expected.length,
      m = actual.length,
      stride = m + 1;
    const reward = (Math.min(n, m) + 1) * (tolerance + 1);
    const before = new Float64Array((n + 1) * stride),
      after = new Float64Array(before.length);
    function weight(i, j) {
      const delta = Math.abs(expected[i] - actual[j]);
      return delta <= tolerance ? reward - delta : -Infinity;
    }
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const p = i * stride + j;
        before[p + stride + 1] = Math.max(
          before[p + stride],
          before[p + 1],
          before[p] + weight(i, j),
        );
      }
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) {
        const p = i * stride + j;
        after[p] = Math.max(
          after[p + stride],
          after[p + 1],
          weight(i, j) + after[p + stride + 1],
        );
      }
    const best = after[0];
    const empty = () => ({ paired: null, options: [], canSkip: false });
    const left = expected.map(empty),
      right = actual.map(empty);
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= m; j++) {
        const p = i * stride + j,
          prefix = before[p];
        if (i < n && prefix + after[p + stride] === best) left[i].canSkip = true;
        if (j < m && prefix + after[p + 1] === best) right[j].canSkip = true;
        if (i < n && j < m && prefix + weight(i, j) + after[p + stride + 1] === best) {
          left[i].options.push(j);
          right[j].options.push(i);
        }
      }
    // One reproducible witness: pair first, then pass over an observation.
    let i = 0,
      j = 0,
      matched = 0,
      totalErrorSeconds = 0;
    while (i < n && j < m) {
      const p = i * stride + j;
      if (weight(i, j) + after[p + stride + 1] === after[p]) {
        left[i].paired = j;
        right[j].paired = i;
        matched++;
        totalErrorSeconds += Math.abs(expected[i] - actual[j]);
        i++;
        j++;
      } else if (after[p + 1] === after[p]) j++;
      else i++;
    }
    return { left, right, matched, totalErrorSeconds };
  }
  function audit(input) {
    const { start, end, weekdays, observed } = validate(input);
    const { slots, changes } = expand(
      resolve(input, start, end, weekdays),
      input.fold,
      input.gap,
    );
    const result = reconcile(
      slots.map((s) => s.time),
      observed.map((s) => s.time),
      input.toleranceSeconds,
    );
    function decorate(rows, matches) {
      return rows.map(({ time, ...rest }, i) => {
        const link = matches[i];
        return { ...rest, ...link, ambiguous: link.options.length + Number(link.canSkip) > 1 };
      });
    }
    const expected = decorate(slots, result.left),
      runs = decorate(observed, result.right);
    const { matched, totalErrorSeconds } = result;
    const { job, from, through, timeZone, workerTimeZone, times, fold, gap, toleranceSeconds } =
      input;
    return {
      job,
      from,
      through,
      timeZone,
      ...(workerTimeZone ? { workerTimeZone } : {}),
      times,
      weekdays,
      fold,
      gap,
      toleranceSeconds,
      summary: {
        matched,
        missing: slots.length - matched,
        extra: runs.length - matched,
        ambiguousSlots: expected.filter((s) => s.ambiguous).length,
        ambiguousRuns: runs.filter((s) => s.ambiguous).length,
        totalErrorSeconds,
      },
      changes,
      slots: expected,
      runs,
    };
  }
  function parse(text) {
    requireThat(
      typeof text === "string" && new TextEncoder().encode(text).length <= 262144,
      "Case exceeds 256 KiB",
    );
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  }
  return { audit, parse };
})();
if (typeof module !== "undefined" && module.exports) module.exports = Slotfold;
