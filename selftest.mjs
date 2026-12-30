// Self-test for the Speed to Lead v3 demo state machine. Run: node selftest.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const STL = require("./logic.js");
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS", name); }
  else { fail++; console.log("FAIL", name); }
}

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
check("html title present", html.includes("Speed to Lead System v3.0.0 - Interactive Demo"));
for (const id of ["enquiry-form","timeline","leads-table","incidents-table","module-grid","counters","btn-reply","btn-optout","btn-recovery"])
  check("html id " + id, html.includes('id="' + id + '"'));
check("simulation labelling present", html.includes("fictional data, no real email is sent"));
check("no em dash in html", !html.includes("\u2014"));

let s = STL.createState();
let r = STL.submitEnquiry(s, { name: "Alex Morgan", email: "alex.morgan@example.com", phone: "+44 7700 900123", source: "website", message: "Emergency leak, need help today. Please send a quote." });
check("submit ok", r.ok && r.lead.lead_id === "LEAD-1001");
check("urgent priority high, product score", r.lead.priority_tier === "high" && r.lead.priority_score === 60); // website 5 + urgent 30 + phone 15 + business hours 10
check("reference code", r.lead.reference_code === "STL-1001");
check("ack pending until bundle poll", r.lead.ack_status === "pending" && s.counters.acksSent === 0 && r.lead.response_seconds === null);
let poll = STL.advanceClock(s, "5m");
check("ack sent on 5m poll, simulated response 300s", r.lead.ack_status === "sent" && s.counters.acksSent === 1 && r.lead.response_seconds === 300);

let dup = STL.submitEnquiry(s, { name: "Alex Morgan", email: "alex.morgan@example.com", source: "website", message: "Emergency leak, need help today. Please send a quote." });
check("duplicate detected, same lead", !dup.ok && dup.reason === "duplicate" && dup.lead.lead_id === "LEAD-1001");
check("no second ack", s.counters.acksSent === 1 && s.counters.duplicatesBlocked === 1);
check("tier thresholds high/normal/low, no medium", STL.scorePriority("urgent", "referral", {}).tier === "high" && STL.scorePriority("hello there friend", "meta", { nowMs: Date.UTC(2026,0,5,10,0) }).tier === "normal" && STL.scorePriority("hello there friend", "website", {}).tier === "low");

let adv = STL.advanceClock(s, "day1");
check("day1 follow-up sent", adv.sent.length === 1 && s.counters.followupsSent === 1);

let rep = STL.simulateReply(s);
check("reply sets replied and stops stages", rep.ok && rep.lead.status === "replied" && rep.lead.stage_status === "stopped");
let adv3 = STL.advanceClock(s, "day3");
check("day3 stage skipped after reply", adv3.sent.length === 0 && s.counters.followupsSent === 1);

// Opt-out path on a fresh state
s = STL.createState();
STL.submitEnquiry(s, { name: "Priya Shah", email: "priya.shah@example.com", source: "tally", message: "Price for a boiler service appointment?" });
let out = STL.simulateOptOut(s);
check("opt-out suppresses", out.ok && out.lead.status === "do_not_contact" && s.suppression.length === 1);
let re = STL.submitEnquiry(s, { name: "Priya Shah", email: "priya.shah@example.com", source: "tally", message: "A different new message here" });
check("re-enrolment blocked", !re.ok && re.reason === "suppressed");
let plus = STL.submitEnquiry(s, { name: "Priya Shah", email: "priya.shah+promo@example.com", source: "tally", message: "Another different message" });
check("plus-address suppression blocked", !plus.ok && plus.reason === "suppressed");

// Failures and incident dedupe
s = STL.createState();
STL.submitEnquiry(s, { name: "Sam Lee", email: "sam.lee@example.com", source: "meta", message: "Quote please" });
STL.advanceClock(s, "5m");
let f1 = STL.simulateFailure(s, "gmail_timeout");
check("gmail timeout unknown, not resent", f1.ok && s.leads[0].ack_status === "unknown");
let f2 = STL.simulateFailure(s, "gmail_timeout");
check("incident fingerprint dedupe", s.incidents.length === 1 && s.incidents[0].occurrence_count === 2 && f2.incident.alerted === false);
check("second alert suppressed in cooldown", s.counters.incidentAlertsSuppressed === 1);
let rec = STL.recoveryCheck(s);
check("recovery confirms sent, schema ack_status, no resend", rec.ok && s.leads[0].ack_status === "sent" && s.counters.acksSent === 1);
let sh = STL.simulateFailure(s, "sheets_503");
check("sheets 503 incident, no fake save", sh.ok && s.counters.storageFailures === 1 && s.leads.length === 1);
let tg = STL.simulateFailure(s, "telegram_fail");
check("telegram fail keeps lead and ack", tg.ok && s.leads.length === 1 && s.counters.acksSent === 1);

// Validation
let bad = STL.submitEnquiry(s, { name: "", email: "not-an-email", message: "" });
check("validation rejects bad input", !bad.ok && bad.reason === "validation");


// Dedupe boundary: exactly 72h is new, just inside is duplicate
s = STL.createState();
STL.submitEnquiry(s, { name: "Boundary Test", email: "boundary@example.com", source: "website", message: "Same message for boundary" });
s.nowMs += 72 * 3600 * 1000 - 1000;
let inside = STL.submitEnquiry(s, { name: "Boundary Test", email: "boundary@example.com", source: "website", message: "Same message for boundary" });
check("dedupe just inside 72h is duplicate", !inside.ok && inside.reason === "duplicate");
s.nowMs += 1000;
let exact = STL.submitEnquiry(s, { name: "Boundary Test", email: "boundary@example.com", source: "website", message: "Same message for boundary" });
check("dedupe exactly 72h is new lead", exact.ok === true);

// Opt-out does not overwrite terminal status, but still suppresses
s = STL.createState();
let won = STL.submitEnquiry(s, { name: "Won Lead", email: "won@example.com", source: "website", message: "Please help with this job" });
won.lead.status = "won";
let wo = STL.simulateOptOut(s);
check("opt-out keeps terminal won, suppresses", wo.ok && wo.lead.status === "won" && s.suppression.length === 1 && wo.lead.stage_status === "stopped");
check("funnel avg null before ack poll", STL.funnel(s).avgResponseSeconds === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
