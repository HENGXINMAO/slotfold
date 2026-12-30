# Slotfold

Reconcile a recurring agent's local schedule with its actual UTC starts. Find missing, extra and **genuinely ambiguous** runs, even when the clocks change. The Node CLI and the offline browser use the same matcher.

A triage agent should run at 01:35. One launch was 20 seconds early, another 20 seconds late. With no more evidence, picking either as the intended run is arbitrary. Slotfold shows both possibilities, alongside the starts that *no* optimal assignment can explain.

![An inbox agent's repeated-hour run map with two equally good matches for 01:35](preview.png)

## Run it

Use Node.js 24 with full ICU. No package installation, API keys, server or scheduler required.

```sh
git clone https://github.com/HENGXINMAO/slotfold.git
cd slotfold
node --test audit.test.cjs
node cli.cjs triage.json --html review.html
```

Open the newly created `review.html` in a modern browser. Pick the 01:35 slot, inspect its two possible partners, then switch **Repeated times** to **Both**. The extra count falls from three to one. The missing 02:15 stays missing.

| Included case | What to try |
| --- | --- |
| [New York](triage.json) | First occurrence gives 5 matched, 1 missing, 3 extra. Both gives 7 matched, 1 missing, 1 extra. |
| [Lord Howe](island.json) | Two wall times fall in a 30-minute gap. Moving both to the next valid minute creates a tie for a single launch. Omitting them leaves that launch extra. |
| [UTC job](worker.json) | Select the first two starts. The worker displays 01:15 twice with different offsets, while the UTC plan has one slot. |

Use **Open JSON** or **Edit case** for your data. Green lines show one best alignment, dashed purple lines show alternatives on this page and orange markers show unpaired rows in the displayed alignment. The inspector lists all possible partners, including ones on other pages. Download the case to reuse your settings or export the audit to retain the result. Reloading restores the embedded case.

## Bring one job

```json
{
  "job": "Feed digest",
  "timeZone": "Europe/Berlin",
  "from": "2026-10-25",
  "through": "2026-10-25",
  "weekdays": [7],
  "times": ["02:15"],
  "fold": "first",
  "gap": "skip",
  "toleranceSeconds": 45,
  "runs": [
    {"id": "digest-1", "at": "2026-10-25T00:15:10Z"},
    {"id": "digest-2", "at": "2026-10-25T01:15:00Z"}
  ]
}
```

* Use UTF-8 JSON with unique field names. Both dates are inclusive in the **schedule** zone. Supply 1–31 dates in 2000–2099 and 1–8 distinct 24-hour `HH:mm` times per selected day. Optional ISO `weekdays` default to every day, with Monday 1 and Sunday 7.
* Use IANA names. Optional `workerTimeZone` adds a worker clock and offset to each launch for diagnosis. It never changes the schedule.
* A repeated minute can yield the `first`, `last` or `both` occurrences. For a nonexistent minute, `skip` omits it and `next` uses the first valid minute after the jump. Each original slot remains distinct, even when several move to one instant or into another day.
* Supply **starts**, with distinct IDs and UTC timestamps to whole seconds ending in `Z`. Job name and IDs are 1–80 characters. Up to 512 runs and 256 KiB per case. Unsorted input is fine. The inclusive tolerance is symmetric, from 0 to 3,600 seconds.
* Scope logs to the job and include possible edge matches just outside the calendar dates. All supplied runs are audited. Unrelated starts count as extras. Missing logs can look like missed runs.

## CI and integration

```sh
node cli.cjs worker.json --check > audit.json
```

The CLI writes JSON to stdout. Exit 0 means success, exit 1 means `--check` found a missing, extra or ambiguous assignment, and exit 2 indicates an input or output error. HTML output requires a new filename. The worker example intentionally exits 1.

```js
const { audit } = require("./engine.js");
const result = audit(require("./triage.json"));
for (const slot of result.slots) {
  if (slot.ambiguous) {
    console.log(slot.local, slot.options.map(i => result.runs[i].id));
  }
}
```

Both `slots` and `runs` are UTC ordered. `paired` is a zero-based index into the opposite array, or null. `options` lists possible partners over **all** optimal ordered assignments. `canSkip` means at least one optimum leaves the item unpaired. An empty options list means every optimum leaves it out. Alternatives from different rows need not be compatible with each other.

## How it works

1. Enumerate real UTC minutes with a two-day margin on each side. Project them through the runtime's time zone data. Keep the instants for requested wall minutes and detect forward gaps. The model assumes minute-aligned offsets and transitions in the supported years.
2. Align the two sorted sequences without crossing. Maximize the number of pairs inside tolerance, then minimize the sum of absolute timing errors. With N slots, M runs and tolerance T, a pair earns `(min(N,M)+1) × (T+1)` minus its error in seconds. The bonus dominates any total timing error.
3. Compute best scores for every prefix and suffix. A match or skip is possible exactly when the prefix score plus that edge plus the suffix score equals the global optimum. Time and memory for matching are O(NM). The tests compare both sides against exhaustive enumeration on 2,500 generated cases.

Slotfold assumes order-preserving starts. Equal timestamps keep input order, and simultaneous slots keep local schedule order. Retries, backfills and out-of-order dispatch can violate the model. Timing alone cannot prove causation or successful completion. No cron grammar, execution, remediation or billing estimates are included. Browser and Node time zone databases may differ, so retain CLI JSON for a reproducible audit snapshot. The HTML recomputes locally and embeds the supplied data. Remove sensitive identifiers before sharing.

Motivated by scheduler reports in [Cline](https://github.com/cline/cline/issues/15418), [Orca](https://github.com/stablyai/orca/issues/20154) and [n8n](https://github.com/n8n-io/n8n/issues/42070). The examples are synthetic and independent of those projects.

[MIT license](LICENSE)
