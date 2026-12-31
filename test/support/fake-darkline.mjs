#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const WRITE_OUTPUTS = __WRITE_OUTPUTS__;
const args = process.argv.slice(2);
const fail = (code, message, exitCode, extra = {}) => {
  process.stderr.write(`${JSON.stringify({ schema: "reader.error/1", error: { code, message, ...extra } })}\n`);
  process.exit(exitCode === undefined ? (code === "invalid_argument" ? 2 : 6) : exitCode);
};
if (args[0] === "--version") {
  process.stdout.write("darkline 1.0.0-fake\n");
  process.exit(0);
}
const COMMANDS = {
  "info": { flags: ["--pages", "--no-analysis", "--no-structure", "--sizes", "--colors", "--standards"], min: 1, max: 1 },
  "outline": { flags: ["--pages", "--flat"], min: 1, max: 1 },
  "links": { flags: ["--pages", "--no-text"], min: 1, max: 1 },
  "annotations": { flags: ["--pages", "--type", "--no-raw", "--markup-only", "--decode"], min: 1, max: 1 },
  "forms": { flags: ["--pages", "-p", "--filled"], min: 1, max: 1 },
  "layers": { flags: ["--pages"], min: 1, max: 1 },
  "attachments": { flags: ["--pages"], min: 1, max: 1 },
  "fonts": { flags: ["--pages"], min: 1, max: 1 },
  "standards": { flags: [], min: 1, max: 1 },
  "watermarks": { flags: ["--remove", "-o", "--output"], min: 1, max: 1 },
  "hidden": { flags: [], min: 1, max: 1 },
  "signatures": { flags: [], min: 1, max: 1 },
  "scripts": { flags: [], min: 1, max: 1 },
  "images": { flags: [], min: 1, max: 1 },
  "models": { flags: [], min: 1, max: 1 },
  "blocks": { flags: [], min: 1, max: 1 },
  "scale show": { flags: ["--pages"], min: 1, max: 1 },
  "takeoff": { flags: [], min: 1, max: 1 },
  "overlay": { flags: ["-o"], min: 2, max: 2, files: 2, requires: [["-o"]] },
  "replace-pages": { flags: ["-o", "--match"], min: 2, max: 2, files: 2, requires: [["-o"]] },
  "edit-table": { flags: ["-o", "--page", "--table", "--cell", "--text"], min: 1, max: 1, requires: [["-o"], ["--page"], ["--cell"], ["--text"]] },
  "measure add": { flags: ["-o", "--kind", "--page", "--points", "--unit"], min: 1, max: 1, requires: [["-o"], ["--kind"], ["--page"], ["--points"]] },
  "text": { flags: ["--pages", "--format", "-f", "--layout", "--detail", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "words": { flags: ["--pages", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "ocr": { flags: ["--pages", "--force", "--lang", "--fast", "--dpi"], min: 1, max: 1 },
  "search": { flags: ["--pages", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--context", "--max-hits", "--ocr", "--lang", "--fast", "--dpi"], min: 2, max: 2, files: 1 },
  "find": { flags: ["--pages", "--pattern", "--regex", "-e", "--case-sensitive", "-s", "--whole-word", "-w", "--ignore-diacritics", "--detail", "--max"], min: 1, max: 2, files: 1, exclusive: [["--pattern"], "query"] },
  "grep": { flags: ["--pages", "-F", "--fixed-strings", "-i", "--ignore-case", "-w", "--word", "-c", "--count", "-l", "--files-with-matches", "-m", "--max-count"], min: 2, max: 64, files: "rest", fileOffset: 1 },
  "diff": { flags: ["--pages", "--pages-b", "--dpi", "--threshold", "--min-pixels", "-o", "--schema", "--ignore-case", "--ignore-punctuation", "--no-graphics", "--no-forms", "--annotations", "--anchors"], min: 2, max: 2 },
  "textdiff": { flags: ["--pages", "--pages-b", "-C", "--context", "--exact", "-i", "--ignore-case"], min: 2, max: 2 },
  "render": { flags: ["-o", "--output", "--sheet", "--pages", "--format", "--dpi", "--scale", "--width", "--height", "--thumbnail", "--region", "--quality", "--dark-pages", "--background", "--columns", "--no-annotations"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "split": { flags: ["--every", "--at", "--ranges", "-o", "--output", "--outline", "--dry-run"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "merge": { flags: ["-o", "--output", "--outline", "--no-forms", "--no-attachments", "--dry-run"], min: 1, max: 64, requires: [["-o", "--output"]] },
  "pages": { flags: ["--pages", "--delete", "--reverse", "--rotate", "--rotate-pages", "--insert-blank", "--blank-count", "--size", "--outline", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "rotate": { flags: ["-d", "--degrees", "--absolute", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "crop": { flags: ["--box", "--margins", "--auto", "--padding", "--reset", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "resize": { flags: ["--size", "--center", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--size"]] },
  "compress": { flags: ["--images", "--max-dpi", "--quality", "--target", "--force", "--linearize", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "repair": { flags: ["--check", "-o", "--output"], min: 1, max: 1, exclusive: [["--check"], "-o"] },
  "images-to-pdf": { flags: ["-o", "--output", "--page-size", "--dpi", "--margin", "--landscape", "--dry-run"], min: 1, max: 64, requires: [["-o", "--output"]] },
  "nup": { flags: ["--per-sheet", "--sheet", "--landscape", "--order", "--gutter", "--margin", "--no-auto-rotate", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "booklet": { flags: ["--sheet", "--rtl", "--gutter", "--margin", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "margins": { flags: ["--top", "--right", "--bottom", "--left", "--all", "--centre", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "header-footer": { flags: ["--top-left", "--top-center", "--top-right", "--bottom-left", "--bottom-center", "--bottom-right", "--date", "--size", "--margin", "--opacity", "--skip-first", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "greyscale": { flags: ["--no-markup", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "pdfa": { flags: ["--check", "-o", "--output"], min: 1, max: 1, exclusive: [["--check"], "-o"] },
  "accessibility-repair": { flags: ["--title", "--lang", "--alt", "--decorative", "--no-auto", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "export": { flags: ["--to", "-o", "--output", "--images", "--images-dir", "--page-markers", "--front-matter", "--text-mode", "--page-breaks", "--keep-furniture", "--tables", "--sheets", "--pages", "--ocr", "--lang", "--fast", "--dpi"], min: 1, max: 1, requires: [["-o", "--output"], ["--to"]] },
  "annotate add": { flags: ["--page", "-p", "--type", "--box", "--text", "--color", "--fill", "--opacity", "--width", "--dash", "--size", "--align", "--author", "--subject", "--date", "--layer", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--page", "-p"], ["--type"]] },
  "stamp": { flags: ["--text", "-t", "--diagonal", "--annotation", "--position", "--size", "--font", "--color", "--opacity", "--rotate", "--margin", "--under", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--text", "-t"]] },
  "number": { flags: ["--format", "--start", "--bates", "--digits", "--position", "--size", "--font", "--color", "--opacity", "--margin", "--under", "--pages", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "link add": { flags: ["--page", "-p", "--box", "--uri", "--goto-page", "--dest", "--fit", "--left", "--top", "--zoom", "--highlight", "--border-width", "--border-color", "--layer", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--page", "-p"], ["--box"]] },
  "metadata set": { flags: ["--title", "--author", "--subject", "--keywords", "--creator", "--producer", "--creation-date", "--modification-date", "--set", "--unset", "--clear", "--strip-xmp", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "form fill": { flags: ["-o", "--output", "--set", "--json-values", "--no-scripts", "--script-date", "--script-seed"], min: 1, max: 1, requires: [["-o", "--output"], ["--set", "--json-values"]] },
  "form flatten": { flags: ["-o", "--output", "--pages", "-p", "--annotations"], min: 1, max: 1, requires: [["-o", "--output"]] },
  "redact": { flags: ["--text", "--pattern", "--regex", "--area", "--id", "--pages", "--fill", "--allow-incomplete", "--remove-hidden", "-o", "--output"], min: 1, max: 1, requires: [["-o", "--output"], ["--text", "--pattern", "--regex", "--area", "--id"]] }
};
const words = [];
let i = 0;
while (i < args.length && !args[i].startsWith("-")) { words.push(args[i]); i += 1; }
const two = words.length >= 2 ? words.slice(0, 2).join(" ") : null;
const key = two !== null && COMMANDS[two] !== undefined ? two : words[0];
const spec = COMMANDS[key];
if (spec === undefined) fail("invalid_argument", "unrecognized subcommand");
const flags = [];
const positionals = [];
let afterSeparator = false;
for (; i < args.length; i += 1) {
  const arg = args[i];
  if (!afterSeparator && arg === "--") { afterSeparator = true; continue; }
  if (!afterSeparator && (arg === "--json" || arg === "--quiet")) continue;
  if (!afterSeparator && arg.startsWith("-") && arg !== "-") {
    const name = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
    if (!spec.flags.includes(name)) fail("invalid_argument", `${key} has no such flag: ${name}`);
    flags.push(name);
    continue;
  }
  positionals.push(arg);
}
for (const group of spec.requires ?? []) {
  if (!group.some((name) => flags.includes(name))) fail("invalid_argument", `${key} requires ${group.join(" or ")}`);
}
for (const [flag, other] of spec.exclusive ?? []) {
  if (flags.includes(flag) && (other === "query" ? positionals.length > spec.files : flags.includes(other))) fail("invalid_argument", `${key} refuses ${flag} with ${other}`);
}
if (positionals.length < spec.min || positionals.length > spec.max) fail("invalid_argument", `${key} takes ${spec.min}-${spec.max} positionals, not ${positionals.length}`);
if (spec.files !== undefined) {
  const offset = spec.fileOffset ?? 0;
  const count = spec.files === "rest" ? positionals.length - offset : spec.files;
  for (let f = offset; f < offset + count; f += 1) {
    try {
      if (!fs.statSync(positionals[f]).isFile()) fail("invalid_argument", `not a file: ${positionals[f]}`);
    } catch {
      fail("invalid_argument", `not a file: ${positionals[f]}`);
    }
  }
}
const sub = key.split(" ")[0];
const first = positionals[0] ?? "";
const structured = args.includes("--json");
const flagValue = (name) => {
  const hit = args.find((arg) => arg.startsWith(`${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 1);
};
const outputsOf = (name) => args.filter((arg) => arg.startsWith(`${name}=`)).map((arg) => arg.slice(name.length + 1));
const outputOf = (names) => {
  for (const arg of args) {
    for (const name of names) if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
};
const stemOf = (file) => path.basename(file).replace(/\.[^.]+$/, "");
const pageCountOf = (file) => {
  try {
    const m = /PAGES:(\d+)/.exec(fs.readFileSync(file, "utf8"));
    if (m) return Math.max(1, Number(m[1]));
  } catch {}
  return 2;
};
const writeFile = (target, content) => {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
};
const extra = {
  command: key, args, flags, positionals,
  envOcrModels: process.env.READER_OCR_MODELS ?? null,
  envLog: process.env.READER_LOG ?? null,
  envDummyUnwanted: process.env.DUMMY_ENV_VAR ?? null,
};
const inputText = () => {
  try { return fs.readFileSync(first, "utf8"); } catch { return ""; }
};
const parseSpec = (text, count, dups) => {
  const out = [];
  const seen = new Set();
  const push = (page) => {
    if (!Number.isInteger(page) || page < 1 || page > count) fail("page_out_of_range", "page out of range");
    if (!dups && seen.has(page)) return;
    seen.add(page);
    out.push(page);
  };
  const parts = text.split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length === 0) parts.push("all");
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === "all") { for (let page = 1; page <= count; page += 1) push(page); }
    else if (low === "odd") { for (let page = 1; page <= count; page += 2) push(page); }
    else if (low === "even") { for (let page = 2; page <= count; page += 2) push(page); }
    else if (low === "last") push(count);
    else if (/^last-\d+$/.test(low)) push(count - Number(low.slice(5)));
    else if (/^\d+-last$/.test(low)) { for (let page = Number(low.slice(0, -5)); page <= count; page += 1) push(page); }
    else if (/^\d+-\d+$/.test(low)) {
      const [left, right] = low.split("-").map(Number);
      for (let page = left; page <= right; page += 1) push(page);
    } else if (/^\d+-$/.test(low)) { for (let page = Number(low.slice(0, -1)); page <= count; page += 1) push(page); }
    else if (/^-\d+$/.test(low)) { for (let page = 1; page <= Number(low.slice(1)); page += 1) push(page); }
    else if (/^\d+$/.test(low)) push(Number(low));
    else fail("invalid_argument", `bad page selection: ${part}`);
  }
  return out;
};
const renderPages = (spec, count) => {
  if (spec === undefined || spec.trim() === "") return Array.from({ length: Math.min(count, 2) }, (_v, index) => index + 1);
  const simple = spec.trim();
  if (/^\d+(?:,\d+)+$/.test(simple)) return simple.split(",").map(Number);
  if (/^\d+$/.test(simple)) return [Number(simple)];
  return parseSpec(simple, count, false);
};
if (first.endsWith("invalid.pdf")) fail("invalid_argument", "that page is not in the document");
if (first.endsWith("encrypted.pdf")) fail("encrypted", "document is encrypted", 5);
if (sub === "grep" && positionals[0] === "NO_MATCH_SENTINEL") process.exit(1);
if (sub === "diff" || sub === "textdiff") {
  const differs = (positionals[1] ?? "").includes("different");
  if (structured) {
    const isVisual = sub === "diff" && flags.includes("--schema") && flagValue("--schema") === "1";
    const schema = sub === "textdiff" ? "reader.textdiff/1" : isVisual ? "reader.diff/1" : "reader.diff/2";
    const payload = isVisual
      ? { schema, a: positionals[0], b: positionals[1], page_count_a: pageCountOf(positionals[0]), page_count_b: pageCountOf(positionals[1]), identical: !differs, dpi: Number(flagValue("--dpi") ?? 96), pages: [], ...extra }
      : sub === "textdiff"
        ? { schema, a: positionals[0], b: positionals[1], identical: !differs, hunks: [], ...extra }
        : {
            schema, a: positionals[0], b: positionals[1],
            page_count_a: pageCountOf(positionals[0]), page_count_b: pageCountOf(positionals[1]),
            identical: !differs,
            summary: { inserts: 0, deletes: 0, changes: differs ? 1 : 0, moves: 0, text: differs ? 1 : 0, pages: 0, graphics: 0, forms: 0, annotations: 0 },
            lines: { a: 0, b: 0, matched: 0 }, pages: [], changes: [], ...extra,
          };
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  } else {
    process.stdout.write(`${differs ? "1 difference" : "no differences"}\n`);
  }
  process.exit(differs ? 1 : 0);
}
if (sub === "repair" && flags.includes("--check")) {
  const damaged = first.includes("damaged");
  if (structured) {
    process.stdout.write(`${JSON.stringify({
      schema: "reader.repair/1", file: first, damaged,
      repairs: damaged ? [{ kind: "xref", description: "rebuilt the cross-reference table" }] : [],
      pages_found: 3, objects_lost: 0, ...extra,
    })}\n`);
  } else {
    process.stdout.write(`${damaged ? "damaged:   yes" : "damaged:   no"}\n`);
  }
  process.exit(damaged ? 1 : 0);
}
if (sub === "text" && first.endsWith("scanned.pdf")) {
  const ocrMode = flagValue("--ocr") ?? "off";
  if (ocrMode !== "off") {
    const models = process.env.READER_OCR_MODELS;
    const ready = typeof models === "string" &&
      fs.existsSync(path.join(models, "PP-OCRv6_small_det", "inference.onnx")) &&
      fs.existsSync(path.join(models, "PP-OCRv6_small_rec", "inference.onnx"));
    if (!ready) fail("ocr_models_missing", "OCR models are not installed; scanned pages need the detection and recognition models.");
  }
  const text = ocrMode === "off" ? "" : "OCR text for scanned page 1";
  if (structured) {
    process.stdout.write(`${JSON.stringify({ schema: "reader.text/1", file: first, page: 1, width: 612, height: 792, source: ocrMode === "off" ? "pdf" : "ocr", ocr: ocrMode, text, ...extra })}\n`);
  } else if ((flagValue("--format") ?? "plain") === "markdown") {
    process.stdout.write(`<!-- page 1 -->\n\n${text === "" ? "<!-- page 1: no text (a scan or a drawing; OCR reads scans) -->" : text}\n`);
  } else {
    process.stdout.write(text === "" ? "\f" : `${text}\n`);
  }
  process.exit(0);
}
if (sub === "text" && !structured && (flagValue("--format") ?? "plain") === "markdown") {
  const count = pageCountOf(first);
  let out = "";
  for (let page = 1; page <= count; page += 1) {
    out += `<!-- page ${page} -->\n\n# Page ${page}\n\nPage ${page} text\n\n`;
  }
  process.stdout.write(out);
  process.exit(0);
}
if ((sub === "text" || sub === "words") && structured) {
  const schema = sub === "text" ? "reader.text/1" : "reader.words/1";
  const count = pageCountOf(first);
  for (let page = 1; page <= count; page += 1) {
    const record = sub === "text"
      ? { schema, file: first, page, width: 612, height: 792, source: "pdf", text: `Page ${page} text`, ...extra }
      : { schema, file: first, page, width: 612, height: 792, words: [], ...extra };
    process.stdout.write(`${JSON.stringify(record)}\n`);
  }
  process.exit(0);
}
if (sub === "text") {
  process.stdout.write("Page 1 text\fPage 2 text\n");
  process.exit(0);
}
if (sub === "search" || sub === "find" || sub === "grep") {
  let query;
  if (sub === "grep") query = positionals[0];
  else if (flags.includes("--pattern")) query = flagValue("--pattern") ?? "";
  else query = positionals[1] ?? "";
  if (structured) {
    if (sub === "grep") {
      const files = positionals.slice(1);
      for (const file of files) {
        process.stdout.write(`${JSON.stringify({
          schema: "reader.grep/1", file, page: 1, line: 1, text: query,
          matches: [{ start: 0, end: query.length, text: query, rects: [] }], ...extra,
        })}\n`);
      }
    } else {
      process.stdout.write(`${JSON.stringify({
        schema: `reader.${sub}/1`, file: first,
        matches: [{ file: first, page: 1, text: query }], ...extra,
      })}\n`);
    }
  } else {
    process.stdout.write(`${query}\n`);
  }
  process.exit(0);
}
if (sub === "pdfa" && flags.includes("--check")) {
  process.stdout.write(`${JSON.stringify({
    schema: "reader.pdfa/1", file: first,
    total_fonts: 0, unembedded_fonts: [], scripts_count: 0, attachments_count: 0, encrypted: false, signed: false, has_output_intent: true,
    ...extra,
  })}\n`);
  process.exit(0);
}
if (key === "watermarks" && !flags.includes("--remove")) {
  process.stdout.write(`${JSON.stringify({ schema: "reader.watermarks/1", file: first, watermarks: [], ...extra })}\n`);
  process.exit(0);
}
if (key === "hidden") {
  for (let page = 1; page <= pageCountOf(first); page++) {
    process.stdout.write(`${JSON.stringify({ schema: "reader.hidden/1", file: first, page, lines: [], ...extra })}\n`);
  }
  process.exit(0);
}
if (key === "scale show") {
  const pages = Array.from({ length: pageCountOf(first) }, (_, i) => ({ page: i + 1, calibrated: false }));
  const selected = flagValue("--pages");
  process.stdout.write(`${JSON.stringify({ schema: "reader.scale/1", file: first, pages: selected ? pages.filter(p => p.page === Number(selected)) : pages, ...extra })}\n`);
  process.exit(0);
}
if (key === "info" || ["outline", "links", "annotations", "forms", "layers", "attachments", "fonts", "standards", "signatures", "scripts", "images", "models", "blocks", "takeoff"].includes(sub)) {
  const schema = `reader.${sub}/1`;
  const payload = sub === "info"
    ? { schema, file: first, engine: "fake", page_count: pageCountOf(first), pages: [], ...extra }
    : { schema, file: first, ...extra };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
  process.exit(0);
}
if (WRITE_OUTPUTS) {
  const out = outputOf(["-o", "--output"]);
  const writeCommands = new Set([
    "render", "split", "merge", "overlay", "replace-pages", "edit-table", "measure", "pages", "rotate", "crop", "resize", "compress", "repair", "images-to-pdf",
    "nup", "booklet", "margins", "greyscale", "pdfa", "watermarks", "accessibility-repair", "export",
    "annotate", "stamp", "number", "link", "metadata", "header-footer", "form", "redact",
  ]);
  if (writeCommands.has(sub)) {
    if (sub === "render") {
      const count = pageCountOf(first);
      const pages = renderPages(flagValue("--pages"), count);
      const fmt = flagValue("--format") ?? (/\.webp$/i.test(out ?? "") ? "webp" : /\.jpe?g$/i.test(out ?? "") ? "jpeg" : "png");
      const rendered = [];
      if (out !== undefined) {
        for (const page of pages) {
          const target = out.replace(/\{page\}/g, String(page)).replace(/\{stem\}/g, stemOf(first));
          writeFile(target, `synthetic-render page ${page} of ${path.basename(first)}`);
          rendered.push({ file: first, page, path: target, width: 100, height: 100, scale: 1, ms: 1 });
        }
      }
      let sheet;
      const sheetPath = flagValue("--sheet");
      if (sheetPath !== undefined) {
        writeFile(sheetPath, "synthetic-contact-sheet");
        sheet = { path: sheetPath, width: 100, height: 100, columns: Number(flagValue("--columns") ?? 4), tiles: [] };
      }
      process.stdout.write(`${JSON.stringify({ schema: "reader.render/1", outputs: rendered, ...(sheet === undefined ? {} : { sheet }), format: fmt, ...extra })}\n`);
      process.exit(0);
    }
    if (sub === "split") {
      const count = pageCountOf(first);
      let parts;
      if (flagValue("--ranges") !== undefined) {
        parts = flagValue("--ranges").split(";").map((part) => part.trim()).filter((part) => part !== "").map((segment) => parseSpec(segment, count, true));
      } else if (flagValue("--at") !== undefined) {
        const cuts = parseSpec(flagValue("--at"), count, false).map((page) => page - 1).filter((cut) => cut > 0).sort((a, b) => a - b);
        const unique = [...new Set(cuts)];
        const bounds = [0, ...unique, count];
        parts = [];
        for (let index = 0; index < bounds.length - 1; index += 1) {
          const part = [];
          for (let page = bounds[index] + 1; page <= bounds[index + 1]; page += 1) part.push(page);
          parts.push(part);
        }
      } else {
        const every = Math.max(1, Number(flagValue("--every") ?? 1));
        parts = [];
        for (let start = 1; start <= count; start += every) {
          const part = [];
          for (let page = start; page <= Math.min(count, start + every - 1); page += 1) part.push(page);
          parts.push(part);
        }
      }
      if (out === undefined) fail("invalid_argument", "split needs -o");
      const width = String(parts.length).length;
      const outputs = [];
      parts.forEach((part, index) => {
        const target = out
          .replace(/\{n\}/g, String(index + 1).padStart(width, "0"))
          .replace(/\{start\}/g, String(part[0] ?? 0))
          .replace(/\{end\}/g, String(part[part.length - 1] ?? 0))
          .replace(/\{stem\}/g, stemOf(first));
        const body = `synthetic-split part ${index + 1} of ${path.basename(first)}`;
        writeFile(target, body);
        outputs.push({ path: target, bytes: Buffer.byteLength(body), pages: part.length, source_pages: part, mode: "rewrite" });
      });
      process.stdout.write(`${JSON.stringify({ schema: "reader.write/1", command: "split", inputs: [first], outputs, dry_run: false, ...extra })}\n`);
      process.exit(0);
    }
    if (sub === "repair") {
      if (out !== undefined) writeFile(out, `repair ${positionals.join(" ")}\nflags: ${flags.join(",")}\nsource: ${inputText()}`);
      process.stdout.write(`${JSON.stringify({ schema: "reader.repair/1", file: first, damaged: false, repairs: [], pages_found: 3, objects_lost: 0, ...(out === undefined ? {} : { output: { path: out, bytes: 1, pages: 3 } }), ...extra })}\n`);
      process.exit(0);
    }
    if (out !== undefined || sub === "export") {
      let body;
      if (sub === "redact") {
        let content = inputText();
        for (const value of outputsOf("--text")) {
          content = content.split(value).join("[redacted]");
          try { content = content.replace(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[redacted]"); } catch {}
        }
        for (const kind of outputsOf("--pattern")) {
          if (kind === "email") content = content.replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[redacted]");
          if (kind === "phone") content = content.replace(/\+?\d[\d ()-]{7,}\d/g, "[redacted]");
          if (kind === "card") content = content.replace(/\b(?:\d[ -]*?){13,16}\b/g, "[redacted]");
          if (kind === "date") content = content.replace(/\b\d{4}-\d{2}-\d{2}\b/g, "[redacted]");
          if (kind === "url") content = content.replace(/https?:\/\/\S+/g, "[redacted]");
        }
        for (const expression of outputsOf("--regex")) {
          try { content = content.replace(new RegExp(expression, "g"), "[redacted]"); } catch {}
        }
        const areas = outputsOf("--area");
        if (areas.length > 0) content += `\n[areas cleared: ${areas.join(", ")}]`;
        body = content;
      } else if (sub === "form") {
        const sets = outputsOf("--set");
        body = `${key} ${positionals.join(" ")}\nfields: ${sets.join("; ")}\nflags: ${flags.join(",")}\nsource: ${inputText()}`;
      } else {
        body = `${key} ${positionals.join(" ")}\nflags: ${flags.join(",")}\nsource: ${inputText()}`;
      }
      if (sub === "export") {
        const imagesDir = flagValue("--images-dir");
        const images = flagValue("--images");
        const to = flagValue("--to");
        const figure = imagesDir !== undefined && images !== "none" && path.basename(first).includes("figure");
        if (figure) {
          writeFile(path.join(imagesDir, "image-1.png"), "synthetic-figure");
          if (to === "md") body += `\n![figure](${imagesDir}/image-1.png)\n`;
        }
        if (out !== undefined) writeFile(out, body);
        process.stdout.write(`${JSON.stringify({
          schema: "reader.export/1", file: first, to, ...(out === undefined ? { content: body } : { output: out }),
          report: {}, ...(figure ? {} : {}), ...extra,
        })}\n`);
        process.exit(0);
      }
      if (out === undefined) process.exit(0);
      writeFile(out, body);
      if (sub === "overlay" || sub === "replace-pages") {
        process.stdout.write(`${JSON.stringify({ schema: `reader.${sub}/1`, output: out, ...extra })}\n`);
        process.exit(0);
      }
      const hasRemoveHidden = flags.includes("--remove-hidden");
      const isRedact = sub === "redact";
      const warnings = isRedact
        ? [
            "redact is experimental: check the result before sharing it",
            ...(hasRemoveHidden ? [] : ["the document property Title holds redacted text (--remove-hidden removes it)"]),
          ]
        : [];
      const details = isRedact
        ? {
            experimental: true,
            matches: outputsOf("--text").length + outputsOf("--area").length,
            areas: [],
            removed: { hidden: [{ place: "info", name: "Title", removed: hasRemoveHidden }, { place: "info", name: "Subject", removed: hasRemoveHidden }] },
            verification: { verified: true, characters_left_in_areas: 0, media_left_in_areas: 0, matches_left: 0 },
          }
        : {};
      process.stdout.write(`${JSON.stringify({
        schema: "reader.write/1", command: key, inputs: [first],
        outputs: [{ path: out, bytes: Buffer.byteLength(body), pages: pageCountOf(first), mode: "rewrite" }],
        dry_run: false, details, ...(warnings.length > 0 ? { warnings } : {}), ...extra,
      })}\n`);
      process.exit(0);
    }
  }
}
process.stdout.write(`${JSON.stringify({
  schema: `reader.${sub}/1`, file: first, ...extra,
  envOcrModels: process.env.READER_OCR_MODELS ?? null,
  envLog: process.env.READER_LOG ?? null,
  envDummyUnwanted: process.env.DUMMY_ENV_VAR ?? null,
})}\n`);
