#!/usr/bin/env node
"use strict";

/**
 * VNPAY Installment (ISP) v2.1.1 - stringdata checker
 * Usage:
 *   node vnpay_isp_string_checker.js "reqId|orderRef|orderInfo|..."
 *
 * Or pipe:
 *   echo "reqId|..." | node vnpay_isp_string_checker.js
 */

// --------- Schema: MUST match spec order ----------
const SCHEMA = [
  { key: "reqId", type: "numeric", required: true, minLen: 10, maxLen: 18 },
  { key: "order.orderReference", type: "alphanum", required: true, minLen: 1, maxLen: 100 },
  { key: "order.orderInfo", type: "text", required: true, minLen: 1, maxLen: 255 },
  { key: "tmnCode", type: "alphanum", required: true, minLen: 8, maxLen: 8 },

  { key: "transaction.issuerCode", type: "alpha", required: false, maxLen: 20, defaultVal: "" },
  { key: "transaction.scheme", type: "enum", required: false, enum: ["VISA", "JCB", "MASTERCARD", "AMEX"], defaultVal: "" },
  { key: "transaction.recurringFrequency", type: "enum", required: false, enum: ["monthly", ""], defaultVal: "" },
  { key: "transaction.recurringNumberOfIsp", type: "numeric", required: false, defaultVal: "0", allowedNumeric: [3, 6, 9, 12, 0] },

  { key: "transaction.amount", type: "numeric", required: true },
  { key: "transaction.currCode", type: "enum", required: true, enum: ["VND"] },

  { key: "addData", type: "text", required: false, maxLen: 2000, defaultVal: "" },
  { key: "customerInfo.identityCode", type: "alphanum", required: false, maxLen: 20, defaultVal: "" },

  { key: "customerInfo.forename", type: "alpha", required: true, minLen: 1, maxLen: 100 },
  { key: "customerInfo.surname", type: "alpha", required: true, minLen: 1, maxLen: 100 },

  { key: "customerInfo.mobile", type: "numeric", required: true, minLen: 10, maxLen: 20 },
  { key: "customerInfo.email", type: "text", required: true, minLen: 3, maxLen: 255 },

  { key: "customerInfo.address", type: "text", required: true, minLen: 1, maxLen: 255 },
  { key: "customerInfo.city", type: "text", required: true, minLen: 1, maxLen: 255 },
  { key: "customerInfo.country", type: "alpha", required: true, minLen: 2, maxLen: 2 },

  { key: "ipAddr", type: "ip", required: true },
  { key: "userAgent", type: "text", required: true, minLen: 1, maxLen: 255 },

  { key: "transaction.returnUrl", type: "url", required: true, minLen: 1, maxLen: 255 },
  { key: "transaction.cancelUrl", type: "url", required: true, minLen: 1, maxLen: 255 },

  { key: "version", type: "enum", required: true, enum: ["2.1.1"] },
  { key: "locale", type: "enum", required: false, enum: ["vn", "en", ""], defaultVal: "" },

  { key: "transaction.mcDate", type: "datetime14", required: true },
  { key: "transaction.expiryDate", type: "datetime14", required: false, defaultVal: "" },
];

const EXPECTED_FIELDS = SCHEMA.length;

// --------- Helpers ----------
function isDigits(s) {
  return typeof s === "string" && /^[0-9]+$/.test(s);
}
function isAlphaLike(s) {
  // Allow letters, numbers, spaces, dot, dash, underscore (practical)
  // (Spec says Alpha/Alphanumeric; real payload often has spaces.)
  return typeof s === "string" && /^[A-Za-z0-9 _.-]*$/.test(s);
}
function isIp(s) {
  if (typeof s !== "string") return false;
  // Very lightweight IPv4 check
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

  // Basic calendar check via Date (UTC) - good enough for validation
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
  const str = String(s ?? "");
  return str.length >= n ? str : str + " ".repeat(n - str.length);
}

function readInputStringFromArgsOrStdin(cb) {
  const arg = process.argv.slice(2).join(" ").trim();
  if (arg) return cb(arg);

  // Read stdin
  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => (data += chunk));
  process.stdin.on("end", () => cb(data.trim()));
  process.stdin.resume();
}

// --------- Validation ----------
function validateField(rule, value, index) {
  const v = value ?? "";

  // required check
  if (rule.required && String(v).length === 0) {
    return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) is required but empty.` };
  }

  // length checks (if not empty)
  if (String(v).length > 0) {
    if (rule.minLen != null && String(v).length < rule.minLen) {
      return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) length < ${rule.minLen}.` };
    }
    if (rule.maxLen != null && String(v).length > rule.maxLen) {
      return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) length > ${rule.maxLen}.` };
    }
  }

  // type checks (if empty and not required -> OK)
  if (String(v).length === 0 && !rule.required) return null;

  switch (rule.type) {
    case "numeric":
      if (!isDigits(String(v))) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be numeric, got "${v}".` };
      if (rule.allowedNumeric) {
        const num = Number(v);
        if (!rule.allowedNumeric.includes(num)) {
          return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid value ${num}. Allowed: ${rule.allowedNumeric.filter(x=>x!==0).join(", ")} (or 0 if optional).` };
        }
      }
      return null;

    case "alpha":
    case "alphanum":
    case "text":
      // Practical: check "no crazy delimiter"
      if (String(v).includes("|")) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) contains '|', invalid.` };
      // Keep a gentle warning for non-ascii (Vietnamese accents, etc.)
      if (/[^\x00-\x7F]/.test(String(v))) {
        return { level: "WARN", msg: `Field #${index + 1} (${rule.key}) contains non-ASCII characters. Spec often requires no accents.` };
      }
      if ((rule.type === "alpha" || rule.type === "alphanum") && !isAlphaLike(String(v))) {
        return { level: "WARN", msg: `Field #${index + 1} (${rule.key}) has special characters. Check spec constraints.` };
      }
      return null;

    case "enum":
      if (!rule.enum.includes(String(v))) {
        return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be one of [${rule.enum.join(", ")}], got "${v}".` };
      }
      return null;

    case "ip":
      if (!isIp(String(v))) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid IP, got "${v}".` };
      return null;

    case "url":
      if (!isUrl(String(v))) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) invalid URL, got "${v}".` };
      return null;

    case "datetime14":
      if (!isDatetime14(String(v))) return { level: "ERROR", msg: `Field #${index + 1} (${rule.key}) must be yyyyMMddHHmmss, got "${v}".` };
      return null;

    default:
      return null;
  }
}

function validateStringData(stringData) {
  const parts = stringData.split("|"); // keep empty fields
  const issues = [];

  // field count
  if (parts.length !== EXPECTED_FIELDS) {
    issues.push({
      level: "ERROR",
      msg: `Field count mismatch: got ${parts.length}, expected ${EXPECTED_FIELDS}. (Likely missing/extra '|')`,
    });
  }

  // map and validate by min(len)
  const mapped = SCHEMA.map((rule, i) => ({
    index: i + 1,
    key: rule.key,
    value: parts[i] ?? "",
  }));

  for (let i = 0; i < SCHEMA.length; i++) {
    const rule = SCHEMA[i];
    const value = parts[i] ?? "";
    const res = validateField(rule, value, i);
    if (res) issues.push(res);
  }

  // cross-field checks
  // amount should be multiple of 100 (VND*100 style)
  const amountStr = parts[8] ?? "";
  if (isDigits(amountStr)) {
    const amount = BigInt(amountStr);
    if (amount % 100n !== 0n) {
      issues.push({ level: "WARN", msg: `transaction.amount (${amountStr}) is not divisible by 100. Spec usually requires VND*100.` });
    }
  }

  // expiry > mcDate
  const mcDate = parts[25] ?? "";
  const expDate = parts[26] ?? "";
  if (isDatetime14(mcDate) && isDatetime14(expDate)) {
    if (expDate <= mcDate) {
      issues.push({ level: "ERROR", msg: `expiryDate (${expDate}) must be later than mcDate (${mcDate}).` });
    }
  }

  // simple "shift detector": if mobile not numeric but looks like name, likely delimiter shift around forename/surname/mobile
  const mobile = parts[14] ?? "";
  const forename = parts[12] ?? "";
  const surname = parts[13] ?? "";
  if (String(mobile).length > 0 && !isDigits(String(mobile))) {
    issues.push({
      level: "HINT",
      msg: `mobile field is not numeric ("${mobile}"). This usually indicates a delimiter shift near customerInfo.forename/surname/mobile. Check the number of empty optional fields before forename.`,
    });
  }
  if (!forename && surname && isDigits(String(parts[14] ?? ""))) {
    issues.push({
      level: "HINT",
      msg: `forename is empty but surname has value. If addData & identityCode are empty, the pattern should be "...|VND||<forename>|<surname>|..." (NOT "...|VND|||<forename>|...").`,
    });
  }

  return { parts, mapped, issues };
}

function printReport(result) {
  const { parts, mapped, issues } = result;

  // Print mapping table
  console.log("=== Parsed fields (by spec order) ===");
  const colW = 34;
  for (const row of mapped) {
    console.log(
      `${padRight(String(row.index).padStart(2, "0") + ".", 4)}${padRight(row.key, colW)} = "${row.value}"`
    );
  }

  console.log("\n=== Issues ===");
  if (issues.length === 0) {
    console.log("PASS ✅ No issues found.");
    return;
  }

  const severityRank = { ERROR: 1, WARN: 2, HINT: 3 };
  issues
    .slice()
    .sort((a, b) => (severityRank[a.level] ?? 99) - (severityRank[b.level] ?? 99))
    .forEach((it) => {
      const icon = it.level === "ERROR" ? "❌" : it.level === "WARN" ? "⚠️" : "💡";
      console.log(`${icon} [${it.level}] ${it.msg}`);
    });

  const hasError = issues.some((x) => x.level === "ERROR");
  console.log(`\nResult: ${hasError ? "FAIL ❌" : "WARN ⚠️ (needs review)"}`);
}

// --------- Run ----------
readInputStringFromArgsOrStdin((input) => {
  if (!input) {
    console.error("Usage: node vnpay_isp_string_checker.js \"reqId|orderReference|...\"");
    process.exit(1);
  }
  const res = validateStringData(input);
  printReport(res);
});