/* Speed to Lead System v4.1.0 - interactive demo state machine.
   Pure client-side simulation. Fictional data only. No network, no email. */
(function (root) {
  "use strict";
  var TERMINAL = ["contacted", "replied", "won", "lost", "do_not_contact"];
  // Product defaults (core CONFIG): urgent list, source weights, tier cut-offs.
  var URGENT = ["urgent", "emergency", "asap", "today"];
  var SOURCE_WEIGHTS = { referral: 25, meta_lead_ads: 10, meta: 10, website: 5, tally: 5, typeform: 5 };
  var ACK_POLL_MS = 5 * 60 * 1000; // bundle workflow 02 poll; standalone send starts in the capture execution

  function pad(n) { return String(n).padStart(2, "0"); }
  function fmtTime(d) {
    var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return days[d.getUTCDay()] + " " + pad(d.getUTCDate()) + " " +
      ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()] +
      " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  }
  function isBusinessHours(d) {
    var day = d.getUTCDay(), h = d.getUTCHours();
    return day >= 1 && day <= 5 && h >= 9 && h < 17;
  }
  function normEmail(e) { return String(e || "").trim().toLowerCase(); }
  // Suppression matching: case/space ignored, plus-address tag removed.
  function suppressionKey(e) {
    var v = normEmail(e), at = v.indexOf("@");
    if (at < 1) return v;
    var local = v.slice(0, at), plus = local.indexOf("+");
    if (plus !== -1) local = local.slice(0, plus);
    return local + v.slice(at);
  }
  function normMsg(m) { return String(m || "").trim().toLowerCase().replace(/\s+/g, " "); }
  function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail(e)); }

  // Mirrors product stlScorePriority with shipped default CONFIG:
  // base 0, source weight, urgent keyword +30 once, phone +15,
  // repeat enquiry +15, business-hours arrival +10, message 200+ chars +5.
  // Tiers: high >= 45, normal >= 20, low below 20. No cap, no medium tier.
  function scorePriority(message, source, context) {
    var ctx = context || {};
    var m = normMsg(String(message || "") + " " + String(ctx.name || "")), score = 0, hits = [];
    var w = SOURCE_WEIGHTS[String(source || "").trim().toLowerCase()];
    if (typeof w === "number") { score += w; hits.push("source " + source + " +" + w); }
    var urgentHit = URGENT.filter(function (k) { return m.indexOf(k) !== -1; })[0];
    if (urgentHit) { score += 30; hits.push("urgent keyword " + urgentHit + " +30"); }
    if (String(ctx.phone || "").trim()) { score += 15; hits.push("phone present +15"); }
    if (ctx.repeat_enquiry) { score += 15; hits.push("repeat enquiry +15"); }
    var when = typeof ctx.nowMs === "number" ? new Date(ctx.nowMs) : null;
    if (when && isBusinessHours(when)) { score += 10; hits.push("business hours arrival +10"); }
    if (String(message || "").length >= 200) { score += 5; hits.push("detailed message +5"); }
    var tier = score >= 45 ? "high" : score >= 20 ? "normal" : "low";
    return { score: score, tier: tier, hits: hits };
  }

  function createState() {
    // Simulated clock: Monday 5 Jan 2026, 09:00 UTC. Fictional.
    var start = new Date(Date.UTC(2026, 0, 5, 9, 0, 0));
    return {
      version: "4.1.0",
      startMs: start.getTime(),
      nowMs: start.getTime(),
      seq: 0,
      leads: [],
      suppression: [],
      incidents: [],
      activity: [],
      counters: { submitted: 0, saved: 0, acksSent: 0, ownerAlerts: 0, duplicatesBlocked: 0,
        followupsSent: 0, replies: 0, optouts: 0, incidentAlerts: 0, incidentAlertsSuppressed: 0,
        unknownDeliveries: 0, storageFailures: 0 },
      lastLeadId: null
    };
  }
  function now(state) { return new Date(state.nowMs); }
  function log(state, leadId, type, detail) {
    state.activity.unshift({ id: "act-" + (++state.seq), leadId: leadId || "-", type: type,
      at: fmtTime(now(state)), detail: detail });
  }
  function findLead(state, id) {
    for (var i = 0; i < state.leads.length; i++) if (state.leads[i].lead_id === id) return state.leads[i];
    return null;
  }
  function isSuppressed(state, email) {
    return state.suppression.some(function (s) { return suppressionKey(s.email) === suppressionKey(email); });
  }

  function addIncident(state, fingerprint, workflow, node, errorClass, message, severity) {
    var existing = null;
    state.incidents.forEach(function (i) { if (i.fingerprint === fingerprint && i.status === "open") existing = i; });
    var cooldownMs = 60 * 60 * 1000;
    if (existing) {
      existing.occurrence_count += 1;
      existing.last_seen_at = fmtTime(now(state));
      if (state.nowMs - existing.lastAlertedMs < cooldownMs) {
        state.counters.incidentAlertsSuppressed += 1;
        return { incident: existing, alerted: false, deduped: true };
      }
      existing.lastAlertedMs = state.nowMs;
      state.counters.incidentAlerts += 1;
      return { incident: existing, alerted: true, deduped: true };
    }
    var inc = { incident_id: "INC-" + (state.incidents.length + 1), fingerprint: fingerprint,
      workflow_name: workflow, node_name: node, error_class: errorClass, error_message: message,
      severity: severity || "high", status: "open", occurrence_count: 1,
      first_seen_at: fmtTime(now(state)), last_seen_at: fmtTime(now(state)),
      last_alerted_at: fmtTime(now(state)), lastAlertedMs: state.nowMs };
    state.incidents.unshift(inc);
    state.counters.incidentAlerts += 1;
    return { incident: inc, alerted: true, deduped: false };
  }

  function submitEnquiry(state, input) {
    var steps = [];
    function step(label, status, detail) { steps.push({ label: label, status: status, detail: detail, at: fmtTime(now(state)) }); }
    state.counters.submitted += 1;
    var name = String(input.name || "").trim(), email = normEmail(input.email),
        phone = String(input.phone || "").trim(), message = String(input.message || "").trim(),
        source = input.source || "website";

    if (!name || !validEmail(email) || message.length < 3) {
      step("Validate enquiry", "failed", "Name, a valid email and a message are required. Nothing was saved.");
      log(state, "-", "validation_failed", "Invalid enquiry rejected for " + (email || "unknown email"));
      return { ok: false, reason: "validation", steps: steps };
    }
    step("Validate enquiry", "done", "Name, email format and message length passed. Source shape normalised from " + source + ".");

    if (isSuppressed(state, email)) {
      step("Suppression check", "blocked", email + " is on the suppression list. Re-enrolment blocked, no acknowledgement sent.");
      log(state, "-", "suppression_blocked", "Resubmission blocked for suppressed " + email);
      return { ok: false, reason: "suppressed", steps: steps };
    }
    step("Suppression check", "done", "Not on the suppression list.");

    var dup = null, repeatEnquiry = false;
    state.leads.forEach(function (l) {
      if (l.email === email) repeatEnquiry = true;
      // Product boundary: strictly less than 72h is a duplicate;
      // exactly 72h old is a new lead.
      var age = state.nowMs - l.receivedMs;
      if (l.email === email && normMsg(l.message) === normMsg(message) &&
          age >= 0 && age < 72 * 3600 * 1000) dup = l;
    });
    if (dup) {
      state.counters.duplicatesBlocked += 1;
      step("Duplicate check", "blocked", "Same email and message strictly inside the 72 hour window. Existing lead " + dup.lead_id + " returned, no second acknowledgement.");
      log(state, dup.lead_id, "duplicate_blocked", "Duplicate submission returned existing lead, no second ack");
      state.lastLeadId = dup.lead_id;
      return { ok: false, reason: "duplicate", lead: dup, steps: steps };
    }
    step("Duplicate check", "done", "No matching email and message strictly inside the 72 hour window (exactly 72 hours old would count as new).");

    var pri = scorePriority(message, source, { phone: phone, name: name, repeat_enquiry: repeatEnquiry, nowMs: state.nowMs });
    var n = state.leads.length + 1;
    var lead = {
      lead_id: "LEAD-" + String(1000 + n), name: name, first_name: name.split(/\s+/)[0],
      email: email, phone: phone || "not provided", message: message, source: source,
      status: "new", priority_tier: pri.tier, priority_score: pri.score, priority_hits: pri.hits,
      reference_code: "STL-" + (1000 + n), received_at: fmtTime(now(state)), receivedMs: state.nowMs,
      // Bundle simulation: ack waits for the next 5-minute poll (advance the
      // simulated clock). Standalone capture-lite send starts in the capture execution.
      ack_status: "pending", ack_sent_at: null, ack_dueMs: state.nowMs + ACK_POLL_MS,
      ack_sentMs: null, response_seconds: null,
      stage_index: 1, stage_status: "scheduled",
      stage1_dueMs: state.nowMs + 24 * 3600 * 1000, stage2_dueMs: state.nowMs + 72 * 3600 * 1000,
      stages_completed: 0, stopped_at: null, stop_reason: null
    };
    state.leads.unshift(lead);
    state.counters.saved += 1;
    state.lastLeadId = lead.lead_id;
    step("Save to CRM", "done", "Lead " + lead.lead_id + " saved first, before any email. Priority " + pri.tier + " (score " + pri.score + ")" + (pri.hits.length ? " from: " + pri.hits.join(", ") : "") + ".");
    step("Acknowledgement queued (bundle poll)", "done", "Bundle workflow 02 polls every 5 minutes, so this simulated ack to " + email + " with reference " + lead.reference_code + " sends when you advance the simulated clock by 5 minutes. Standalone Instant Response send starts in the capture execution, with no promised number of seconds. No real email is sent in this demo.");
    step("Telegram owner alert", "done", "Simulated owner alert goes with the acknowledgement poll in this bundle simulation, with name, source and priority.");
    step("Follow-up scheduled", "done", "Stage 1 due " + fmtTime(new Date(lead.stage1_dueMs)) + ", stage 2 due " + fmtTime(new Date(lead.stage2_dueMs)) + ", business hours only. Reply detection polls every 15 minutes in the product.");
    log(state, lead.lead_id, "lead_saved", "Saved from " + source + ", priority " + pri.tier + " score " + pri.score + ", ack pending for 5-minute bundle poll, follow-up scheduled");
    return { ok: true, lead: lead, steps: steps };
  }

  function simulateReply(state, leadId) {
    var lead = findLead(state, leadId || state.lastLeadId);
    if (!lead) return { ok: false, message: "Submit an enquiry first, then simulate a reply." };
    if (TERMINAL.indexOf(lead.status) !== -1) return { ok: false, message: lead.lead_id + " is already " + lead.status + ". Terminal status is never overwritten by a stale event." };
    lead.status = "replied"; lead.stage_status = "stopped"; lead.stop_reason = "customer replied";
    lead.stopped_at = fmtTime(now(state));
    state.counters.replies += 1;
    log(state, lead.lead_id, "reply_detected", "Reply matched by reference " + lead.reference_code + ". Follow-ups cancelled.");
    return { ok: true, lead: lead, message: lead.lead_id + " is now replied. Scheduled follow-ups were cancelled, so no stage will send." };
  }

  function simulateOptOut(state, leadId) {
    var lead = findLead(state, leadId || state.lastLeadId);
    if (!lead) return { ok: false, message: "Submit an enquiry first, then simulate an opt-out." };
    if (!isSuppressed(state, lead.email)) {
      state.suppression.unshift({ email: lead.email, reason: "stop keyword in reply", source: "reply detection", suppressed_at: fmtTime(now(state)) });
    }
    // Opt-out always suppresses and stops stages, but never overwrites a
    // terminal status such as won, replied or contacted.
    var keptTerminal = TERMINAL.indexOf(lead.status) !== -1 && lead.status !== "do_not_contact";
    if (!keptTerminal) lead.status = "do_not_contact";
    lead.stage_status = "stopped"; lead.stop_reason = "opt-out";
    lead.stopped_at = fmtTime(now(state));
    state.counters.optouts += 1;
    log(state, lead.lead_id, "optout", lead.email + " added to suppression list, follow-ups cancelled" + (keptTerminal ? ", terminal status " + lead.status + " kept" : ", status do_not_contact"));
    return { ok: true, lead: lead, message: lead.email + " is suppressed and follow-ups are cancelled. " +
      (keptTerminal ? lead.lead_id + " keeps its terminal status " + lead.status + " (opt-out does not overwrite it). "
                    : lead.lead_id + " is do_not_contact. ") +
      "Resubmitting the same email, including a plus-address variant, will be blocked." };
  }

  function advanceClock(state, mode) {
    var target;
    if (mode === "5m") target = state.nowMs + ACK_POLL_MS;
    else if (mode === "1h") target = state.nowMs + 3600 * 1000;
    else if (mode === "day1") target = state.startMs + 24 * 3600 * 1000;
    else if (mode === "day3") target = state.startMs + 72 * 3600 * 1000;
    else target = state.nowMs;
    if (target < state.nowMs) target = state.nowMs;
    state.nowMs = target;
    var notes = [], sent = [];
    var inHours = isBusinessHours(now(state));
    // Bundle ack poll: pending acks send when the simulated clock reaches
    // their 5-minute poll time. Response time is computed from the
    // simulated clock, never invented.
    state.leads.forEach(function (lead) {
      if (lead.ack_status === "pending" && state.nowMs >= lead.ack_dueMs) {
        lead.ack_status = "sent";
        lead.ack_sentMs = lead.ack_dueMs;
        lead.ack_sent_at = fmtTime(new Date(lead.ack_dueMs));
        lead.response_seconds = Math.round((lead.ack_sentMs - lead.receivedMs) / 1000);
        state.counters.acksSent += 1;
        state.counters.ownerAlerts += 1;
        notes.push(lead.lead_id + " acknowledgement sent (simulated) on the 5-minute bundle poll at " + lead.ack_sent_at + ", " + lead.response_seconds + " simulated seconds after capture. Standalone send starts in the capture execution.");
        log(state, lead.lead_id, "ack_sent", "Ack simulated on 5-minute bundle poll, response " + lead.response_seconds + " simulated seconds");
      }
    });
    state.leads.forEach(function (lead) {
      [1, 2].forEach(function (stage) {
        var due = stage === 1 ? lead.stage1_dueMs : lead.stage2_dueMs;
        var already = lead["stage" + stage + "_sent"];
        if (state.nowMs < due || already) return;
        if (TERMINAL.indexOf(lead.status) !== -1 || isSuppressed(state, lead.email)) {
          if (!lead["stage" + stage + "_skipped"]) {
            lead["stage" + stage + "_skipped"] = true;
            notes.push(lead.lead_id + " stage " + stage + " skipped: status is " + lead.status + ", so it is not eligible.");
            log(state, lead.lead_id, "followup_skipped", "Stage " + stage + " skipped, status " + lead.status);
          }
          return;
        }
        if (!inHours) {
          notes.push(lead.lead_id + " stage " + stage + " is due but it is outside business hours (Mon to Fri, 09:00 to 17:00). Deferred, not sent at night.");
          return;
        }
        lead["stage" + stage + "_sent"] = true;
        lead.stages_completed += 1;
        lead.stage_index = stage + 1;
        lead.stage_status = stage === 2 ? "completed" : "scheduled";
        if (stage === 2 && lead.status === "new") lead.status = "no_reply";
        state.counters.followupsSent += 1;
        sent.push(lead.lead_id + " stage " + stage);
        notes.push(lead.lead_id + " stage " + stage + " follow-up sent (simulated) at " + fmtTime(now(state)) + " after a fresh eligibility re-check.");
        log(state, lead.lead_id, "followup_sent", "Stage " + stage + " sent after suppression and terminal re-check");
      });
    });
    if (!notes.length) notes.push("Clock is now " + fmtTime(now(state)) + ". No acknowledgement poll or follow-up stage was due and eligible.");
    else notes.unshift("Clock is now " + fmtTime(now(state)) + (inHours ? " (inside business hours)." : " (outside business hours)."));
    return { ok: true, notes: notes, sent: sent, nowLabel: fmtTime(now(state)) };
  }

  function simulateFailure(state, kind) {
    var lead = findLead(state, state.lastLeadId);
    if (kind === "gmail_timeout") {
      if (!lead) return { ok: false, message: "Submit an enquiry first so there is a delivery to put at risk." };
      lead.ack_status = "unknown";
      state.counters.unknownDeliveries += 1;
      var r1 = addIncident(state, "gmail|send|timeout", "02 Instant Response", "Gmail send", "timeout",
        "Gmail timed out after the request. Delivery unknown for " + lead.reference_code + ".", "high");
      log(state, lead.lead_id, "delivery_unknown", "Ack delivery unknown after Gmail timeout. Never auto-resent.");
      return { ok: true, kind: kind, incident: r1,
        message: "Delivery unknown for " + lead.lead_id + ". The email may already have arrived, so the system never auto-resends it. Use the recovery check below instead of sending again." };
    }
    if (kind === "sheets_503") {
      state.counters.storageFailures += 1;
      var r2 = addIncident(state, "sheets|append|503", "01 Lead Capture", "Sheets append", "http_503",
        "Google Sheets returned 503. Lead was not claimed as saved.", "critical");
      log(state, "-", "storage_failure", "Sheets 503: capture returned 503, no fake success, owner alerted");
      return { ok: true, kind: kind, incident: r2,
        message: "Storage failed with 503. The capture step returns 503 and does not claim the lead was saved. An incident was logged and the owner alerted, so the enquiry can be retried honestly." };
    }
    if (kind === "telegram_fail") {
      var r3 = addIncident(state, "telegram|send|failed", "02 Instant Response", "Telegram alert", "send_failed",
        "Telegram alert failed. Lead save and customer ack were unaffected.", "medium");
      log(state, lead ? lead.lead_id : "-", "telegram_failed", "Owner alert failed, lead still saved, ack still sent");
      return { ok: true, kind: kind, incident: r3,
        message: "Telegram alert failed, but the lead is still saved and the customer acknowledgement still went out. One channel failing does not lose the lead." };
    }
    return { ok: false, message: "Unknown failure type." };
  }

  function recoveryCheck(state) {
    var lead = findLead(state, state.lastLeadId);
    if (!lead || lead.ack_status !== "unknown")
      return { ok: false, message: "No unknown delivery to recover. Simulate the Gmail timeout first." };
    lead.ack_status = "sent"; // schema value only; confirmation detail is in the activity log
    log(state, lead.lead_id, "recovery_confirmed", "Sent-mail check found " + lead.reference_code + ". Marked sent, no resend.");
    return { ok: true, lead: lead,
      message: "Sent-mail check found reference " + lead.reference_code + " in the sent folder. Delivery is marked sent and nothing was resent, so the customer gets one email, not two." };
  }

  function funnel(state) {
    var f = { total: state.leads.length, new: 0, no_reply: 0, replied: 0, do_not_contact: 0, high: 0 };
    state.leads.forEach(function (l) {
      if (f[l.status] !== undefined) f[l.status] += 1;
      if (l.priority_tier === "high") f.high += 1;
    });
    // Simulated ack delay only, computed from the simulated clock for
    // leads whose ack poll has run. Null until then, never fabricated.
    var times = state.leads.filter(function (l) { return typeof l.response_seconds === "number"; })
      .map(function (l) { return l.response_seconds; });
    f.avgResponseSeconds = times.length ? Math.round(times.reduce(function (a, b) { return a + b; }, 0) / times.length) : null;
    return f;
  }

  var api = { createState: createState, submitEnquiry: submitEnquiry, simulateReply: simulateReply,
    simulateOptOut: simulateOptOut, advanceClock: advanceClock, simulateFailure: simulateFailure,
    recoveryCheck: recoveryCheck, scorePriority: scorePriority, funnel: funnel,
    fmtTime: fmtTime, isBusinessHours: isBusinessHours, TERMINAL: TERMINAL };
  root.STL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
