"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { audit, parse } = require("./engine.js");
const usage = "Usage: node cli.cjs CASE.json [--check] [--html NEW.html]";
function asset(name) {
  return fs.readFileSync(path.join(__dirname, name), "utf8");
}
function report(input) {
  const cases = {
    input,
    triage: parse(asset("triage.json")),
    island: parse(asset("island.json")),
    worker: parse(asset("worker.json")),
  };
  const parts = {
    DATA: JSON.stringify(cases).replaceAll("<", "\\u003c"),
    CSS: asset("style.css"),
    ENGINE: asset("engine.js"),
    VIEW: asset("viewer.js"),
  };
  return asset("template.html").replace(
    /\{\{(DATA|CSS|ENGINE|VIEW)\}\}/g,
    (_, key) => parts[key],
  );
}
function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return 0;
  }
  const [file, ...options] = args;
  if (!file || file.startsWith("--")) throw Error(usage);
  let html,
    check = false;
  for (let i = 0; i < options.length; i++) {
    if (options[i] === "--check" && !check) check = true;
    else if (
      options[i] === "--html" &&
      !html &&
      options[i + 1] &&
      !options[i + 1].startsWith("--")
    ) {
      html = options[++i];
      if (!/\.html?$/i.test(html)) throw Error("Choose a new .html file");
    } else throw Error(usage);
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 262144) throw Error("Use a regular case file up to 256 KiB");
  const input = parse(new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file)));
  const result = audit(input);
  if (html) fs.writeFileSync(html, report(input), { flag: "wx" });
  console.log(JSON.stringify(result, null, 2));
  const { missing, extra, ambiguousSlots } = result.summary;
  return check && (missing || extra || ambiguousSlots) ? 1 : 0;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("slotfold:", e.message);
  process.exitCode = 2;
}
