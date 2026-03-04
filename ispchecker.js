#!/usr/bin/env node
"use strict";

/**
 * VNPAY ISP v2.1.1 - stringdata checker
 * Two modes:
 *  - format: validate structure + types (no strict business enums)
 *  - strict: validate full spec (enum sets, version, allowed tenors...)
 *
 * VNPAY NOTE (important):
 * Optional fields when empty:
 *  - Alpha/Alphanumeric: "" (empty string)
 *  - Numeric: 0
 *
 * CLI:
 *   node ispchecker.js --mode=format "a|b|c|..."
 *   node ispchecker.js --mode=strict "a|b|c|..."
 *
 * Pipe:
 *   echo "a|b|c|..." | node ispchecker.js --mode=format
 */

const EXPECTED_FIELDS = 27;

// Schema order per spec v2.1.1
function buildSchema(mode = "format") {
  const strict = mode === "strict";

  return [
    { key: "reqId", type: "numeric", required: true, minLen: 10, maxLen: 18 },

    { key: "order.orderReference", type: "text", required: true, minLen: 1, maxLen: 100 },
    { key: "order.orderInfo", type: "text", required: true, minLen: 1, maxLen: 255 },
    { key: "tmnCode", type: "text", required: true, minLen: 8, maxLen: 8 },

    // optional alpha/alphanumeric -> empty string "" if missing
    { key: "transaction.issuerCode", type: strict ? "alphaOptional" : "textOptional", required: false, defaultVal: "" },

    strict
      ? { key: "transaction.scheme", type: "enumOptional", required: false, enum: ["VISA", "JCB", "MASTERCARD", "AMEX"], defaultVal: "" }
      : { key: "transaction.scheme", type: "textOptional", required: false, defaultVal: "" },

    strict
      ? { key: "transaction.recurringFrequency", type: "enumOptional", required: false, enum: ["monthly"], defaultVal: "" }
      : { key: "transaction.recurringFrequency", type: "textOptional", required: false, defaultVal: "" },

    // optional numeric -> MUST be 0 if missing (VNPAY note)
    strict
      ? { key: "transaction.recurringNumberOfIsp", type: "numericOptionalStrictTenor", required: false, defaultVal: "0" }
      : { key: "transaction.recurringNumberOfIsp", type: "numericOptional", required: false, defaultVal: "0" },

    { key: "transaction.amount", type: "numeric", required: true },
    strict
      ? { key: "transaction.currCode", type: "enum", required: true, enum: ["VND"] }
      : { key: "transaction.currCode", type: "text", required: true, minLen: 1, maxLen: 3 },

    // optional alpha/alphanumeric -> "" if missing
    { key: "addData", type: "textOptional", required: false, defaultVal: "" },
    { key: "customerInfo.identityCode", type: "textOptional", required: false, defaultVal: "" },

    { key: "customerInfo.forename", type: "text", required: true, minLen: 1, maxLen: 100 },
    { key: "customerInfo.surname", type: "text", required: true, minLen: 1, maxLen: 100 },

    { key: "customerInfo.mobile", type: "numeric", required: true, minLen: 10, maxLen: 20 },
    { key: "customerInfo.email", type: "text", required: true, minLen: 3, maxLen: 255 },

    { key: "customerInfo.address", type: "text", required: true, minLen: 1, maxLen: 255 },
    { key: "customerInfo.city", type: "text", required: true, minLen: 1, maxLen: 255 },
    strict
      ? { key: "customerInfo.country", type: "alpha2", required: true }
      : { key: "customerInfo.country", type: "text", required: true, minLen: 2, maxLen: 2 },

    { key: "ipAddr", type: "ip", required: true },
    { key: "userAgent", type: "text", required: true, minLen: 1, maxLen: 255 },

    { key: "transaction.returnUrl", type: "url", required: true, minLen: 1, maxLen: 255 },
    { key: "transaction.cancelUrl", type: "url", required: true, minLen: 1, maxLen: 255 },

    strict
      ? { key: "version", type: "enum", required: true, enum: ["2.1.1"] }
      : { key: "version", type: "text", required: true, minLen: 1, maxLen: 10 },

    strict
      ? { key: "locale", type: "enumOptional", required: false, enum: ["vn", "en"], defaultVal: "" }
      : { key: "locale", type: "textOptional", required: false, defaultVal: "" },

    { key: "transaction.mcDate", type: "datetime14", required: true },

    // optional numeric/time -> spec says optional numeric; practical allow empty
    { key: "transaction.expiryDate", type: "datetime14Optional", required: false, defaultVal: "" },
  ];
}

// ---------------- Helpers ----------------
function safeStr(v) {
  return v == null ? "" : String(v);
}
function isDigits(s) {
  return typeof s === "string" && /^[0-9]+$/.test(s);
}
function isIp(s) {
  if (typeof s !== "string") return false;
  const m = s.match(/^(\d{1,3}\.){3}\d{1,3}$/);
  if (!m) return false;
  return s.split(".").every(o => Number(o) >= 0 && Number(o) <= 255);
}
function isUrl(s) {
  if (typeof s !== "string" || s.length === 0) return false;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}
function isDatetime14(s) {
  if (!isDigits(s) || s.length !== 14) return false;
  const yyyy = Number(s.slice(0, 4));
  const MM = Number(s.slice(4, 6));
  const dd = Number(s.slice(6, 8));
  const HH = Number(s.slice(8, 10));
  const mm = Number(s.slice(10, 12));
  const ss = Number(s.slice(12, 14));
  if (MM < 1 || MM > 12) return false;
  if (dd < 1 || dd > 31) return false;
  if (HH < 0 || HH > 23) return false;
  if (mm < 0 || mm > 59) return false;
  if (ss < 0 || ss > 59) return false;

  const d = new Date(Date.UTC(yyyy, MM - 1, dd, HH, mm, ss));
  return (
    d.getUTCFullYear() === yyyy &&
    d.getUTCMonth() === MM - 1 &&
    d.getUTCDate() === dd &&
    d.getUTCHours() === HH &&
    d.getUTCMinutes() === mm &&
    d.getUTCSeconds() === ss
  );
}
function padRight(s, n) {
  const str = safeStr(s);
  return str.length >= n ? str : str + " ".repeat(n - str.length);
}

// ---------------- Validation ----------------
function validateField(rule, vRaw, index) {
  const v = safeStr(vRaw);

  // Required check
  if (rule.required && v.length === 0) {
    return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) is required but empty.` };
  }

  // Length check (when not empty)
  if (v.length > 0) {
    if (rule.minLen != null && v.length < rule.minLen) {
      return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) length < ${rule.minLen}.` };
    }
    if (rule.maxLen != null && v.length > rule.maxLen) {
      return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) length > ${rule.maxLen}.` };
    }
  }

  // Optional empty => ok, but enforce VNPAY note for numeric optionals
  if (!rule.required && v.length === 0) {
    if (rule.type === "numericOptional" || rule.type === "numericOptionalStrictTenor") {
      return {
        level: "WARN",
        msg: `Field #${index + 1} (${rule.key}) is optional NUMERIC but empty. VNPAY note: use 0 in checksum.`,
      };
    }
    // Alpha/alphanumeric optional empty string is correct -> hint only
    if (rule.type === "alphaOptional" || rule.type === "textOptional" || rule.type === "enumOptional") {
      return {
        level: "HINT",
        msg: `Field #${index + 1} (${rule.key}) is optional and empty. VNPAY note: Alpha/Alphanumeric should be "" (empty string) in checksum.`,
      };
    }
    return null;
  }

  switch (rule.type) {
    case "numeric":
      if (!isDigits(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be numeric, got "${v}".` };
      return null;

    case "numericOptional":
      if (!isDigits(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be numeric (or 0), got "${v}".` };
      return null;

    case "numericOptionalStrictTenor": {
      if (!isDigits(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be numeric, got "${v}".` };
      const num = Number(v);
      const allowed = [0, 3, 6, 9, 12];
      if (!allowed.includes(num)) {
        return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid value ${num}. Allowed: 3, 6, 9, 12 (or 0 if optional).` };
      }
      return null;
    }

    case "enum":
      if (!rule.enum.includes(v)) {
        return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be one of [${rule.enum.join(", ")}], got "${v}".` };
      }
      return null;

    case "enumOptional":
      // allow "" already handled above; here means non-empty must be in enum
      if (!rule.enum.includes(v)) {
        return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be one of [${rule.enum.join(", ")}] or empty, got "${v}".` };
      }
      return null;

    case "alpha2":
      if (!/^[A-Za-z]{2}$/.test(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be ISO alpha-2 (2 letters), got "${v}".` };
      return null;

    case "ip":
      if (!isIp(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid IP, got "${v}".` };
      return null;

    case "url":
      if (!isUrl(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid URL, got "${v}".` };
      return null;

    case "datetime14":
      if (!isDatetime14(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be yyyyMMddHHmmss, got "${v}".` };
      return null;

    case "datetime14Optional":
      if (v.length === 0) return null;
      if (!isDatetime14(v)) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be yyyyMMddHHmmss or empty, got "${v}".` };
      return null;

    // text / alphaOptional / textOptional: allow most chars but warn unicode
    case "alphaOptional":
    case "textOptional":
    case "text":
    default:
      if (v.includes("|")) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) contains '|', invalid.` };
      if (/[^\x00-\x7F]/.test(v)) {
        return { level: "WARN", msg: `Field #${index + 1} (${rule.key}) contains non-ASCII characters. Some VNPAY fields require no accents.` };
      }
      return null;
  }
}

function validateStringData(stringdata, mode = "format") {
  const schema = buildSchema(mode);
  const raw = safeStr(stringdata?? "").trim();

  const parts = raw.split("|"); // keep empty fields
  const issues = [];
  // NEW RULE: empty string must be empty between pipes, not literal quotes: |""|
    for (let i = 0; i < parts.length; i++) {
    const v = safeStr(parts[i]);

    // Field contains literal double-quotes representing empty string -> WRONG
    // Examples: |""|, | "" |, |""  |
    if (/^"?\s*""\s*"?$/.test(v) && v.includes('""')) {
        issues.push({
        level: "ERROR",
        msg: `Field #${i + 1} appears to be written as literal quotes (""). This is invalid. Use empty field with pipes: || (not |""|). Value="${v}"`,
        });
    }

    // If value contains quotes anywhere, likely a mistake (optional stricter)
    if (v.includes('"') && v !== "") {
        issues.push({
        level: "WARN",
        msg: `Field #${i + 1} contains quote ("). In VNPAY checksum string, empty string should be truly empty (||), not quoted.`,
        });
    }
    }
  if (parts.length !== EXPECTED_FIELDS) {
    issues.push({
      level: "ERROR",
      msg: `Field count mismatch: got ${parts.length}, expected ${EXPECTED_FIELDS}. (Likely missing/extra '|')`,
    });
  }

  const mapped = schema.map((r, i) => ({
    index: i + 1,
    key: r.key,
    value: parts[i] ?? "",
  }));

  // per-field validate
  for (let i = 0; i < schema.length; i++) {
    const rule = schema[i];
    const v = parts[i] ?? "";
    const r = validateField(rule, v, i);
    if (r) issues.push(r);
  }

  // cross checks
  const amountStr = parts[8] ?? "";
  if (isDigits(amountStr)) {
    const amount = BigInt(amountStr);
    if (amount % 100n !== 0n) {
      issues.push({
        level: mode === "strict" ? "ERROR" : "WARN",
        msg: `transaction.amount (${amountStr}) is not divisible by 100. Spec usually requires VND*100.`,
      });
    }
  }

  const mcDate = parts[25] ?? "";
  const expDate = parts[26] ?? "";
  if (isDatetime14(mcDate) && isDatetime14(expDate) && expDate <= mcDate) {
    issues.push({ level: "ERROR", msg: `expiryDate (${expDate}) must be later than mcDate (${mcDate}).` });
  }

  // shift hints (most common debug)
  const forename = parts[12] ?? "";
  const surname = parts[13] ?? "";
  const mobile = parts[14] ?? "";
  if (mobile && !isDigits(mobile)) {
    issues.push({
      level: "HINT",
      msg: `mobile is not numeric ("${mobile}"). This often indicates delimiter shift near forename/surname/mobile or extra empty optional fields.`,
    });
  }
  if (!forename && surname && isDigits(mobile)) {
    issues.push({
      level: "HINT",
      msg: `forename is empty but surname has value. Check empty optional fields before forename (addData, identityCode).`,
    });
  }

  const hasError = issues.some(x => x.level === "ERROR");
  const summary = hasError ? "FAIL" : issues.length ? "WARN" : "PASS";

  const suggestions = suggestFixes(raw, mode);
  return {
    mode,
    expectedFields: EXPECTED_FIELDS,
    partsCount: parts.length,
    summary,
    issues,
    mapped,
    suggestions,
  };
}

// ---------------- Auto-suggest fixes ----------------
function scoreResult(result) {
  // lower is better
  const err = result.issues.filter(x => x.level === "ERROR").length;
  const warn = result.issues.filter(x => x.level === "WARN").length;
  const hint = result.issues.filter(x => x.level === "HINT").length;
  return err * 100 + warn * 10 + hint;
}

function suggestFixes(raw, mode) {
  const fixes = [];

  // 1) Try replace empty optional numeric with 0 for known numeric optional fields:
  // - recurringNumberOfIsp is field #8 (index 7)
  // - expiryDate is datetime optional; don't force 0
  // We'll do this by parsing and if field #8 empty => set "0"
  const baseParts = raw.split("|");
  if (baseParts.length === EXPECTED_FIELDS) {
    // recurringNumberOfIsp empty -> set 0
    if (safeStr(baseParts[7]) === "") {
      const p = [...baseParts];
      p[7] = "0";
      fixes.push({
        title: 'Set optional numeric "recurringNumberOfIsp" to 0',
        stringdata: p.join("|"),
      });
    }

    // Auto-fix: replace |""| with || (literal quotes -> true empty)
    if (raw.includes('|""|')) {
    fixes.push({
        title: 'Replace |""| with || (empty string must not be quoted)',
        stringdata: raw.replaceAll('|""|', '||'),
    });
    }
  }

  // 2) Common issue: one extra empty field near VND before forename (people confused about |||).
  // We try to detect pattern: "...|VND|||<forename>|<surname>|<mobile numeric>|..."
  // and propose "...|VND||<forename>|..."
  // But ONLY if it improves validation score.
  const tryFixTripleBar = () => {
    const idxCurr = 9; // currCode position index 9 in parts array (field #10)
    const parts = raw.split("|");
    if (parts.length < 12) return;

    // build raw substring detection (cheap)
    // We'll attempt string replace once: "|VND|||"+X -> "|VND||"+X
    // This is safe as a suggestion, not automatic commit.
    const fieldCountMismatch = parts.length !== 27;
    const forenameEmpty = (parts[12] ?? "") === "";        // #13
    const mobileNotNumeric = parts[14] && !/^\d+$/.test(parts[14]); // #15

    if (raw.includes("|VND|||") && (fieldCountMismatch || forenameEmpty || mobileNotNumeric)) {
    fixes.push({
        title: 'Possible fix: |VND||| → |VND|| (ONLY if delimiter shift is detected)',
        stringdata: raw.replace("|VND|||", "|VND||")
    });
    }

    // Also handle scheme: "|VND|||" could appear with spaces; keep simple.
  };
  tryFixTripleBar();

  // 3) If field count mismatch, try heuristic: collapse multiple consecutive pipes down by 1 at a time (up to 3 tries)
  // This helps when someone accidentally typed 4 pipes, etc.
  // We'll generate a few candidates and keep those that improve score.
  const candidates = [];
  candidates.push(raw);

  // generate a few compressed variants
  let tmp = raw;
  for (let i = 0; i < 3; i++) {
    const next = tmp.replace("||||", "|||");
    if (next === tmp) break;
    candidates.push(next);
    tmp = next;
  }

  // Try also expanding: if field count < 27, insert an empty field after currCode once
  if (raw.split("|").length < EXPECTED_FIELDS) {
    const cand = raw.replace("|VND|", "|VND||"); // add one empty slot after VND
    if (cand !== raw) candidates.push(cand);
  }

  // Evaluate candidates; keep best 3 (excluding identical)
  const evaluated = [];
  for (const c of new Set(candidates)) {
    const r = validateStringDataInternal(c, mode);
    evaluated.push({ c, r, score: scoreResult(r) });
  }
  evaluated.sort((a, b) => a.score - b.score);

  const best = evaluated[0];
  const baseline = validateStringDataInternal(raw, mode);
  const baselineScore = scoreResult(baseline);

  // If best is better than baseline, suggest it
  if (best && best.c !== raw && best.score < baselineScore) {
    fixes.push({ title: "Auto-fix candidate (improves validation score)", stringdata: best.c });
  }

  // Deduplicate fixes and keep max 5
  const uniq = [];
  const seen = new Set();
  for (const f of fixes) {
    if (!f?.stringdata) continue;
    const k = f.stringdata;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(f);
  }
  return uniq.slice(0, 5);
}

// Internal validation without suggestions recursion
function validateStringDataInternal(raw, mode) {
  const schema = buildSchema(mode);
  const parts = safeStr(raw).trim().split("|");
  const issues = [];

  if (parts.length !== EXPECTED_FIELDS) {
    issues.push({ level: "ERROR", msg: `Field count mismatch: got ${parts.length}, expected ${EXPECTED_FIELDS}.` });
  }
  for (let i = 0; i < schema.length; i++) {
    const r = validateField(schema[i], parts[i] ?? "", i);
    if (r) issues.push(r);
  }

  // Cross checks
  const amountStr = parts[8] ?? "";
  if (isDigits(amountStr)) {
    const amount = BigInt(amountStr);
    if (amount % 100n !== 0n) issues.push({ level: mode === "strict" ? "ERROR" : "WARN", msg: "amount not divisible by 100" });
  }
  const mc = parts[25] ?? "";
  const ex = parts[26] ?? "";
  if (isDatetime14(mc) && isDatetime14(ex) && ex <= mc) issues.push({ level: "ERROR", msg: "expiryDate <= mcDate" });

  return { issues };
}

// ---------------- CLI ----------------
function parseArgs(argv) {
  const out = { mode: "format", input: "" };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--mode=")) out.mode = a.split("=", 2)[1] || "format";
    else if (a === "--mode" && args[i + 1]) { out.mode = args[i + 1]; i++; }
    else if (!a.startsWith("--")) { out.input = args.slice(i).join(" "); break; }
  }
  out.mode = (out.mode || "format").toLowerCase();
  if (!["format", "strict"].includes(out.mode)) out.mode = "format";
  return out;
}

function readInputStringFromArgsOrStdin(cb, initialArg) {
  if (initialArg && initialArg.trim()) return cb(initialArg.trim());
  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => (data += chunk));
  process.stdin.on("end", () => cb(data.trim()));
  process.stdin.resume();
}

function printCliReport(res) {
  console.log(`Mode: ${res.mode.toUpperCase()} | Fields: ${res.partsCount}/${res.expectedFields}`);
  console.log(`Result: ${res.summary}\n`);

  console.log("=== Parsed fields ===");
  const colW = 34;
  for (const r of res.mapped) {
    console.log(`${padRight(String(r.index).padStart(2, "0") + ".", 4)}${padRight(r.key, colW)} = "${r.value}"`);
  }

  console.log("\n=== Issues ===");
  if (!res.issues.length) console.log("PASS ✅ No issues found.");
  else {
    const rank = { ERROR: 1, WARN: 2, HINT: 3 };
    res.issues.slice().sort((a, b) => (rank[a.level] ?? 99) - (rank[b.level] ?? 99)).forEach(it => {
      const icon = it.level === "ERROR" ? "❌" : it.level === "WARN" ? "⚠️" : "💡";
      console.log(`${icon} [${it.level}] ${it.msg}`);
    });
  }

  if (res.suggestions.length) {
    console.log("\n=== Suggestions ===");
    res.suggestions.forEach((s, i) => {
      console.log(`\n[${i + 1}] ${s.title}`);
      console.log(s.stringdata);
    });
  }
}

if (require.main === module) {
  const { mode, input } = parseArgs(process.argv);
  readInputStringFromArgsOrStdin((finalInput) => {
    if (!finalInput) {
      console.error('Usage: node ispchecker.js --mode=format "reqId|orderReference|..."');
      console.error('   or: node ispchecker.js --mode=strict "reqId|orderReference|..."');
      process.exit(1);
    }
    const res = validateStringData(finalInput, mode);
    printCliReport(res);
    process.exit(res.summary === "FAIL" ? 2 : 0);
  }, input);
}

module.exports = { validateStringData };