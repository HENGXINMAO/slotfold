"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const examples = JSON.parse($("cases").textContent);
  function el(type, text, cls) {
    const node = document.createElement(type);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function issue(text = "") {
    $("error").hidden = !text;
    $("error").textContent = text;
  }
  let input, result, pages, selected, current;
  const rowHeight = 52;
  const pad = 12;
  const size = 11;
  const list = (side) => (side === "slots" ? result.slots : result.runs);
  const other = (side) => (side === "slots" ? "runs" : "slots");
  const time = (s) => s.slice(11, 16);
  const utc = (s) => s.slice(11, 19);
  const full = (s) => s.slice(0, 10) + " · " + s.slice(11);
  const offset = (slot, run) => (Date.parse(run.at) - Date.parse(slot.at)) / 1000;
  function signed(number) {
    return (number > 0 ? "+" : "") + number + "s";
  }

  // Merge the witness into pages without splitting any chosen pair.
  function paginate({ slots, runs }) {
    const pages = [];
    let i = 0,
      j = 0,
      count = 0;
    while (i < slots.length || j < runs.length) {
      if (count++ % size === 0) pages.push({ slots: [], runs: [] });
      const p = pages.at(-1);
      if (slots[i]?.paired === j) {
        p.slots.push(i++);
        p.runs.push(j++);
      } else if (
        j >= runs.length ||
        (slots[i]?.paired === null && (runs[j].paired !== null || slots[i].at <= runs[j].at))
      ) {
        p.slots.push(i++);
      } else p.runs.push(j++);
    }
    return pages.length ? pages : [{ slots: [], runs: [] }];
  }
  function pick(side, index, focus = false) {
    selected = { side, index };
    current = pages.findIndex((p) => p[side].includes(index));
    renderMap();
    inspect();
    if (focus) $("map").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  function first(page) {
    current = page;
    const p = pages[current];
    const side = p.slots.length ? "slots" : "runs";
    if (p[side].length) {
      const interesting =
        p[side].find((i) => list(side)[i].ambiguous) ??
        p[side].find((i) => list(side)[i].paired === null);
      pick(side, interesting ?? p[side][0]);
    } else {
      selected = null;
      renderMap();
      inspect();
    }
  }

  function renderMap() {
    const board = $("map"),
      p = pages[current];
    const height = rowHeight * Math.max(p.slots.length, p.runs.length, 1);
    board.style.height = height + pad * 2 + "px";
    board.replaceChildren();
    $("back").disabled = !current;
    $("forward").disabled = current === pages.length - 1;
    $("page").textContent = current + 1 + " / " + pages.length;
    if (!selected) {
      board.append(el("p", "No slots or launches on these dates.", "empty"));
      return;
    }
    const mid = el("div", undefined, "middle");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", "0 0 200 " + height);
    svg.setAttribute("preserveAspectRatio", "none");
    mid.append(svg);
    board.append(mid);
    function y(side, index) {
      return ((p[side].indexOf(index) + 0.5) * height) / p[side].length;
    }
    function path(d, cls) {
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.setAttribute("d", d);
      line.setAttribute("class", cls);
      svg.append(line);
    }
    const chosen = list(selected.side)[selected.index];
    function active(side, i) {
      return side === selected.side ? i === selected.index : chosen.options.includes(i);
    }
    for (const i of p.slots) {
      const slot = result.slots[i];
      const a = y("slots", i);
      for (const j of slot.options) {
        if (!p.runs.includes(j)) continue;
        const b = y("runs", j);
        const paired = slot.paired === j;
        const highlight = selected.side === "slots" ? selected.index === i : selected.index === j;
        path(
          "M0 " + a + " C82 " + a + " 118 " + b + " 200 " + b,
          (paired ? "linked" : "alternative") + (highlight ? " hot" : ""),
        );
        if (paired) {
          const text = el("span", signed(offset(slot, result.runs[j])), "delta");
          text.style.top = (a + b) / 2 + "px";
          mid.append(text);
        }
      }
    }
    for (const side of ["slots", "runs"]) {
      const left = side === "slots";
      for (const i of p[side]) {
        const item = list(side)[i],
          unpaired = item.paired === null;
        const row = el(
          "button",
          undefined,
          side + (active(side, i) ? " active" : "") + (unpaired ? " unmatched" : ""),
        );
        const pos = y(side, i);
        row.style.top = pad + pos + "px";
        const primary = left ? time(item.local) : utc(item.at);
        let secondary = left ? item.local.slice(5, 10) : item.id;
        if (left && item.kind === "fold") secondary += " · #" + item.occurrence;
        if (left && item.kind === "shifted") secondary += " → " + time(item.resolvedLocal);
        row.append(el("b", primary), el("small", secondary));
        if (item.ambiguous) row.append(el("span", "~", "tie"));
        if (unpaired) {
          path(left ? "M0 " + pos + "h22" : "M200 " + pos + "h-22", "orphan");
          const badge = el("span", left ? "Miss" : "Extra", "flag " + (left ? "l" : "r"));
          badge.style.top = pos + "px";
          mid.append(badge);
        }
        row.title = (left ? item.local : item.id) + " · " + item.at;
        row.setAttribute("aria-pressed", String(side === selected.side && i === selected.index));
        row.setAttribute(
          "aria-label",
          row.title + (unpaired ? " unpaired" : "") + (item.ambiguous ? " ambiguous" : ""),
        );
        row.onclick = () => pick(side, i, true);
        board.append(row);
      }
    }
  }

  function inspect() {
    const node = $("info");
    node.replaceChildren();
    if (!selected) {
      node.append(el("p", "Load a case with scheduled times or runs."));
      return;
    }
    const { side, index } = selected;
    const item = list(side)[index],
      left = side === "slots",
      unpaired = item.paired === null;
    const status = item.ambiguous
      ? "Tied outcome"
      : unpaired
        ? left
          ? "Missing"
          : "Extra launch"
        : "Matched";
    node.append(
      el("span", status, "status " + (item.ambiguous ? "tiecolor" : unpaired ? "warn" : "")),
      el("h3", left ? full(item.local) : item.id),
      el("p", full(item.at), "mono"),
    );
    if (left && item.kind === "shifted")
      node.append(el("p", "Shifted to " + full(item.resolvedLocal) + " local."));
    if (item.workerLocal) {
      node.append(
        el("p", result.workerTimeZone + " worker"),
        el("p", full(item.workerLocal), "mono"),
      );
      const twins = result.runs.filter(
        (run) =>
          run.workerLocal.slice(0, 19) === item.workerLocal.slice(0, 19) &&
          run.workerLocal !== item.workerLocal,
      );
      if (twins.length)
        node.append(
          el(
            "p",
            "Same worker clock reading at a different offset: " +
              twins.map((t) => t.id).join(", "),
          ),
        );
    }
    if (item.ambiguous) {
      node.append(
        el(
          "p",
          "More than one assignment achieves the same best count and total timing error. The solid line shows one choice.",
        ),
      );
    }
    if (!item.options.length) {
      node.append(
        el(
          "p",
          left
            ? "No launch can cover this slot in an optimal assignment."
            : "No slot accepts this launch in an optimal assignment. Check retries and the trace window.",
        ),
      );
    } else {
      node.append(el("p", left ? "Possible launches" : "Possible slots", "over"));
      for (const j of item.options) {
        const peer = list(other(side))[j];
        const delta = left ? offset(item, peer) : offset(peer, item);
        const badge = item.paired === j ? "✓ " : "";
        const name = left
          ? peer.id
          : peer.local.slice(5).replace("T", " ") +
            (peer.kind === "fold" ? " #" + peer.occurrence : "");
        const b = el("button", badge + name + "  ·  " + signed(delta), "option");
        b.title = peer.at;
        b.onclick = () => pick(other(side), j, true);
        node.append(b);
      }
      if (item.canSkip)
        node.append(
          el("p", "Leaving this " + (left ? "slot" : "launch") + " unpaired is equally optimal."),
        );
    }
  }
  function populate(next) {
    const r = Slotfold.audit(next);
    input = next;
    result = r;
    issue();
    $("job").textContent = r.job;
    $("range").textContent = r.from + (r.from === r.through ? "" : " — " + r.through);
    $("zone").textContent = r.timeZone;
    $("days").textContent =
      r.weekdays.length === 7
        ? "Every day"
        : r.weekdays
            .map((n) => ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][n])
            .join(" · ");
    $("times").replaceChildren(
      ...r.times
        .slice()
        .sort()
        .map((t) => el("span", t)),
    );
    for (const key of ["fold", "gap"])
      for (const radio of document.getElementsByName(key)) radio.checked = radio.value === r[key];
    $("tolerance").value = r.toleranceSeconds;
    $("left").textContent = r.slots.length + " slots · local";
    $("right").textContent = r.runs.length + " starts · UTC";
    const s = r.summary;
    for (const key of ["matched", "missing", "extra"]) $(key).textContent = s[key];
    $("ties").textContent = s.ambiguousSlots;
    $("effect").textContent = "Total timing error · " + s.totalErrorSeconds + "s";
    const changes = $("changes");
    changes.replaceChildren();
    if (!r.changes.length)
      changes.append(el("p", "No scheduled minute was repeated or skipped."));
    if (r.workerTimeZone)
      changes.append(
        el(
          "p",
          "Select a start to see its worker clock in " +
            r.workerTimeZone +
            ". Only the schedule zone defines slots.",
        ),
      );
    for (const c of r.changes) {
      changes.append(
        el(
          "b",
          c.local.slice(5).replace("T", " · ") +
            " " +
            (c.kind === "fold" ? "repeats" : "skipped"),
        ),
      );
      changes.append(
        el(
          "p",
          c.kind === "fold"
            ? c.alternatives.map((t) => time(t) + "Z").join(" / ")
            : c.policy === "skip"
              ? "Omitted"
              : "Moved to " + full(c.resumed),
        ),
      );
    }
    pages = paginate(r);
    first(0);
  }
  function update() {
    if (!$("tolerance").reportValidity()) {
      $("tolerance").value = input.toleranceSeconds;
      return;
    }
    const next = { ...input, toleranceSeconds: $("tolerance").valueAsNumber };
    for (const key of ["fold", "gap"])
      next[key] = document.querySelector('input[name="' + key + '"]:checked').value;
    try {
      populate(next);
    } catch (e) {
      issue(e.message);
    }
  }
  $("back").onclick = () => first(current - 1);
  $("forward").onclick = () => first(current + 1);
  for (const control of document.querySelectorAll(".settings input")) control.onchange = update;
  $("demo").onchange = (e) => {
    const key = e.target.value;
    e.target.value = "";
    if (key) populate(examples[key]);
  };
  $("edit").onclick = () => {
    $("invalid").textContent = "";
    $("source").value = JSON.stringify(input, null, 2);
    $("editor").showModal();
  };
  $("cancel").onclick = () => $("editor").close();
  $("apply").onclick = () => {
    try {
      populate(Slotfold.parse($("source").value));
      $("editor").close();
    } catch (e) {
      $("invalid").textContent = e.message;
    }
  };
  $("open").onclick = () => $("file").click();
  $("file").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      if (file.size > 262144) throw Error("Case exceeds 256 KiB");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      populate(Slotfold.parse(text));
    } catch (err) {
      issue(err.message);
    }
  };
  function save(obj, name) {
    const a = el("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(obj, null, 2) + "\n"], { type: "application/json" }),
    );
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $("export").onclick = () => save(result, "slotfold-audit");
  $("caseDownload").onclick = () => save(input, "slotfold-case");
  try {
    populate(examples.input);
  } catch (e) {
    issue(e.message);
  }
})();
