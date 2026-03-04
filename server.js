"use strict";

const express = require("express");
const { validateStringData } = require("./ispchecker");

const app = express();
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(express.json({ limit: "2mb" }));

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

app.get("/", (req, res) => {
  res.send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>VNPAY ISP StringData Checker</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;margin:24px;background:#f7f7f7}
    .card{background:#fff;padding:16px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.06);max-width:1200px}
    textarea{width:100%;height:180px;font-family:Consolas,monospace;font-size:13px}
    select,button,a{padding:8px 10px;font-size:14px}
    .row{display:flex;gap:12px;align-items:center;margin:10px 0;flex-wrap:wrap}
    .muted{color:#666}
    .note{background:#f9fbff;border:1px solid #dfe8ff;padding:10px;border-radius:10px}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px}
    .PASS{background:#e7f7ea;color:#1f7a2e}
    .WARN{background:#fff5d8;color:#8a5a00}
    .FAIL{background:#ffe2e2;color:#a40000}
  </style>
</head>
<body>
  <div class="card">
    <h2>VNPAY ISP StringData Checker</h2>

    <div class="note">
      <b>Lưu ý khi tạo checksum (VNPAY):</b>
      <div>- Trường <i>tùy chọn</i> không có giá trị → dùng giá trị mặc định khi tạo checksum</div>
      <div>• Alpha/Alphanumeric: <b>""</b> (chuỗi rỗng)</div>
      <div>• Numeric: <b>0</b></div>
    </div>

    <form method="POST" action="/check">
      <div class="row">
        <label><b>Mode</b></label>
        <select name="mode">
          <option value="format">FORMAT (kiểm format)</option>
          <option value="strict">STRICT (đúng spec)</option>
        </select>
        <button type="submit">Check</button>
      </div>

      <textarea name="stringdata" placeholder="Paste stringdata here..."></textarea>
      <div class="muted">Tip: chuỗi có thể rất dài; tool giữ nguyên field rỗng (||).</div>
    </form>
  </div>
</body>
</html>`);
});

app.post("/check", (req, res) => {
  const mode = String(req.body.mode || "format").toLowerCase();
  const stringdata = String(req.body.stringdata || "").trim();
  const result = validateStringData(stringdata, ["format", "strict"].includes(mode) ? mode : "format");

  const issuesHtml = result.issues.length
    ? `<ul>${result.issues
        .map((x) => {
          const cls = x.level === "ERROR" ? "err" : x.level === "WARN" ? "warn" : "hint";
          return `<li><span class="${cls}">[${esc(x.level)}]</span> ${esc(x.msg)}</li>`;
        })
        .join("")}</ul>`
    : `<div class="muted">No issues.</div>`;

  const suggestionsHtml = result.suggestions.length
    ? `<div class="suggestions">
        ${result.suggestions.map((s, i) => `
          <div class="sug">
            <div><b>#${i + 1}</b> ${esc(s.title)}</div>
            <textarea readonly>${esc(s.stringdata)}</textarea>
          </div>`).join("")}
       </div>`
    : `<div class="muted">No suggestions.</div>`;

  const mappingRows = result.mapped
    .map(
      (r) => `
<tr>
  <td style="width:60px">${String(r.index).padStart(2, "0")}</td>
  <td style="width:340px">${esc(r.key)}</td>
  <td><code>${esc(r.value)}</code></td>
</tr>`
    )
    .join("");

  res.send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>Result - VNPAY ISP Checker</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;margin:24px;background:#f7f7f7}
    .card{background:#fff;padding:16px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.06);max-width:1200px}
    textarea{width:100%;height:140px;font-family:Consolas,monospace;font-size:13px}
    select,button,a{padding:8px 10px;font-size:14px}
    .row{display:flex;gap:12px;align-items:center;margin:10px 0;flex-wrap:wrap}
    table{border-collapse:collapse;width:100%;margin-top:14px}
    th,td{border:1px solid #e2e2e2;padding:8px;font-size:13px;vertical-align:top}
    th{background:#fafafa;text-align:left}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px}
    .PASS{background:#e7f7ea;color:#1f7a2e}
    .WARN{background:#fff5d8;color:#8a5a00}
    .FAIL{background:#ffe2e2;color:#a40000}
    .muted{color:#666}
    .err{color:#a40000;font-weight:700}
    .warn{color:#8a5a00;font-weight:700}
    .hint{color:#0b5cab;font-weight:700}
    .note{background:#f9fbff;border:1px solid #dfe8ff;padding:10px;border-radius:10px;margin:10px 0}
    .sug textarea{height:90px;margin-top:6px}
  </style>
</head>
<body>
  <div class="card">
    <div class="row">
      <a href="/">← Back</a>
      <div class="muted">Mode: <b>${esc(result.mode.toUpperCase())}</b> | Fields: ${result.partsCount}/${result.expectedFields}</div>
      <span class="badge ${esc(result.summary)}">${esc(result.summary)}</span>
    </div>

    <div class="note">
      <b>Lưu ý khi tạo checksum (VNPAY):</b>
      <div>• Optional Alpha/Alphanumeric rỗng → <b>""</b></div>
      <div>• Optional Numeric rỗng → <b>0</b></div>
    </div>

    <h3>Input</h3>
    <form method="POST" action="/check">
      <div class="row">
        <label><b>Mode</b></label>
        <select name="mode">
          <option value="format" ${result.mode === "format" ? "selected" : ""}>FORMAT</option>
          <option value="strict" ${result.mode === "strict" ? "selected" : ""}>STRICT</option>
        </select>
        <button type="submit">Re-check</button>
      </div>
      <textarea name="stringdata">${esc(stringdata)}</textarea>
    </form>

    <h3>Issues</h3>
    ${issuesHtml}

    <h3>Suggestions (auto-fix candidates)</h3>
    ${suggestionsHtml}

    <h3>Parsed fields</h3>
    <table>
      <thead><tr><th>#</th><th>Key</th><th>Value</th></tr></thead>
      <tbody>${mappingRows}</tbody>
    </table>
  </div>
</body>
</html>`);
});

const PORT = process.env.PORT || 3030;
app.listen(PORT, () => console.log(`UI: http://localhost:${PORT}`));