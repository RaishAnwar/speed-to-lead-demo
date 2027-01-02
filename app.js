(function () {
  "use strict";
  var state = window.STL.createState();
  var selectedLeadId = null;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  var MODULES = [
    { tag: "Module 1", name: "Lead Capture and Duplicate Detection", url: "https://raishanwar.gumroad.com/l/n8n-lead-capture", price: "$7", items: ["Webhook capture for website, Tally, Typeform and Meta shapes", "Validation, honeypot and phone normalisation", "Suppression and 72 hour duplicate checks", "Priority scoring and save-first CRM write"] },
    { tag: "Module 2", name: "Instant Lead Response Automation", url: "https://raishanwar.gumroad.com/l/n8n-instant-lead-response", price: "$7", items: ["Acknowledgement with reference code (standalone send starts in the capture execution; 5-minute poll in bundle)", "Telegram owner alert with quiet hours", "Claim-before-send delivery tracking", "Response time recorded per lead"] },
    { tag: "Module 3", name: "Automated Follow-Up and Reply Detection", url: "https://raishanwar.gumroad.com/l/n8n-email-follow-up", price: "$9", items: ["Day 1 and Day 3 stages, up to 5 configurable", "Business hours and timezone aware scheduling", "Reply detection polls every 15 minutes, then cancels remaining stages", "Stop keywords add to suppression list"] },
    { tag: "Module 4", name: "Workflow Reliability and Error Recovery", url: "https://raishanwar.gumroad.com/l/n8n-workflow-reliability", price: "$7", items: ["Incident log with fingerprint deduplication", "Alert cooldown: repeats counted, re-alert only after cooldown", "Manual recovery for stuck or unknown deliveries", "Installation verification workflow"] },
    { tag: "Module 5", name: "Lead Management CRM and Dashboard", url: "https://raishanwar.gumroad.com/l/n8n-crm-dashboard", price: "$5", items: ["Dashboard, leads, deliveries, suppression, activity, incidents, retry queue and settings tabs", "Funnel by status, source and priority", "Median and average response time", "Status control with terminal status guard"] },
    { tag: "Flagship bundle", name: "Speed to Lead System, all modules integrated", url: "https://raishanwar.gumroad.com/l/speed-to-lead-system", price: "$19", note: "one-time purchase, save $16 versus $35 bought separately", bundle: true, items: ["All five modules with one shared config", "Event ownership matrix, one owner workflow per event", "Sheets workflows 01 to 08, Postgres 01 to 07 (no Postgres 08)", "Modules total $35 bought separately, bundle saves $16"] }
  ];

  function renderModules() {
    $("module-grid").innerHTML = MODULES.map(function (m) {
      return '<article class="module' + (m.bundle ? " bundle" : "") + '"><span class="tag">' + esc(m.tag) +
        "</span><h3>" + esc(m.name) + '</h3><p class="price">' + esc(m.price) +
        (m.note ? " <small>" + esc(m.note) + "</small>" : "") + "</p><ul>" +
        m.items.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") +
        '</ul><a class="gumroad-link" href="' + esc(m.url) + '" rel="noopener" aria-label="Buy ' + esc(m.name) +
        ' on Gumroad for ' + esc(m.price) + '">Buy on Gumroad - ' + esc(m.price) + '</a></article>';
    }).join("");
  }

  function renderCounters() {
    var c = state.counters;
    var items = [["Leads saved", c.saved], ["Acks sent (simulated)", c.acksSent],
      ["Owner alerts", c.ownerAlerts], ["Duplicates blocked", c.duplicatesBlocked],
      ["Follow-ups sent", c.followupsSent], ["Replies", c.replies], ["Opt-outs", c.optouts],
      ["Incident alerts", c.incidentAlerts], ["Alerts deduped", c.incidentAlertsSuppressed]];
    $("counters").innerHTML = items.map(function (i) {
      return '<div class="counter"><b>' + i[1] + "</b><span>" + esc(i[0]) + "</span></div>"; }).join("");
  }

  function renderStats() {
    var f = window.STL.funnel(state);
    var items = [["Total leads", f.total], ["New", f.new], ["No reply", f.no_reply],
      ["Replied", f.replied], ["Do not contact", f.do_not_contact], ["High priority", f.high],
      ["Avg simulated ack delay", f.avgResponseSeconds != null ? f.avgResponseSeconds + " simulated sec" : "ack poll not run yet"]];
    $("stats").innerHTML = items.map(function (i) {
      return '<div class="stat"><b>' + i[1] + "</b><span>" + esc(i[0]) + "</span></div>"; }).join("");
  }

  function stageLabel(l) {
    if (l.stage_status === "stopped") return "stopped (" + esc(l.stop_reason || "") + ")";
    if (l.stage_status === "completed") return "completed, " + l.stages_completed + " sent";
    return "stage " + l.stage_index + " scheduled, " + l.stages_completed + " sent";
  }

  function renderLeads() {
    var tb = $("leads-table").querySelector("tbody");
    if (!state.leads.length) {
      tb.innerHTML = '<tr><td colspan="9" class="empty">No leads yet. Submit a fictional enquiry above.</td></tr>';
    } else {
      tb.innerHTML = state.leads.map(function (l) {
        return '<tr class="lead-row" tabindex="0" data-lead="' + esc(l.lead_id) + '" aria-label="Show activity for ' + esc(l.lead_id) + '">' +
          "<td><strong>" + esc(l.lead_id) + "</strong></td><td>" + esc(l.name) + "<br><span class=\"muted\">" + esc(l.email) + "</span></td>" +
          "<td>" + esc(l.source) + '</td><td><span class="pill ' + esc(l.status) + '">' + esc(l.status) + "</span></td>" +
          '<td><span class="pill ' + esc(l.priority_tier) + '">' + esc(l.priority_tier) + " " + l.priority_score + "</span></td>" +
          "<td>" + esc(l.reference_code) + "</td><td>" + esc(l.ack_status) + "</td><td>" + stageLabel(l) +
          "</td><td>" + esc(l.received_at) + "</td></tr>";
      }).join("");
      Array.prototype.forEach.call(tb.querySelectorAll(".lead-row"), function (row) {
        function pick() { selectedLeadId = row.getAttribute("data-lead"); renderActivity(); }
        row.addEventListener("click", pick);
        row.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
      });
    }
    renderActivity(); renderSuppression();
  }

  function renderActivity() {
    var list = $("activity-list");
    var rows = selectedLeadId ? state.activity.filter(function (a) { return a.leadId === selectedLeadId; }) : state.activity;
    $("activity-for").textContent = selectedLeadId ? "for " + selectedLeadId + " (click reset in the form to clear)" : "for all leads";
    list.innerHTML = rows.length ? rows.slice(0, 14).map(function (a) {
      return "<li><time>" + esc(a.at) + " - " + esc(a.leadId) + " - " + esc(a.type) + "</time>" + esc(a.detail) + "</li>";
    }).join("") : '<li class="empty">No activity for this selection yet.</li>';
  }

  function renderSuppression() {
    var list = $("suppression-list");
    list.innerHTML = state.suppression.length ? state.suppression.map(function (s) {
      return "<li><strong>" + esc(s.email) + "</strong><time>" + esc(s.suppressed_at) + " - " + esc(s.reason) + "</time></li>";
    }).join("") : '<li class="empty">Nobody suppressed yet. Simulate an opt-out to see this work.</li>';
  }

  function renderIncidents() {
    var tb = $("incidents-table").querySelector("tbody");
    tb.innerHTML = state.incidents.length ? state.incidents.map(function (i) {
      return "<tr><td><strong>" + esc(i.incident_id) + "</strong></td><td>" + esc(i.fingerprint) + "</td><td>" +
        esc(i.workflow_name) + "<br><span class=\"muted\">" + esc(i.node_name) + "</span></td><td>" + esc(i.error_class) +
        "<br><span class=\"muted\">" + esc(i.error_message) + "</span></td><td>" + i.occurrence_count + "</td><td>" +
        esc(i.first_seen_at) + "</td><td>" + esc(i.last_alerted_at) + '</td><td><span class="pill">' + esc(i.status) + "</span></td></tr>";
    }).join("") : '<tr><td colspan="8" class="empty">No incidents yet. Trigger a failure above.</td></tr>';
  }

  function renderAll() {
    $("clock-label").textContent = window.STL.fmtTime(new Date(state.nowMs));
    renderCounters(); renderStats(); renderLeads(); renderIncidents();
  }

  function showTimeline(steps, bannerText, warn) {
    var banner = $("result-banner");
    banner.textContent = bannerText;
    banner.className = "banner" + (warn ? " warn" : "");
    var tl = $("timeline");
    tl.innerHTML = steps.map(function (s, idx) {
      var mark = s.status === "done" ? "✓" : s.status === "blocked" ? "!" : "×";
      return '<li class="' + esc(s.status) + '"><span class="dot" aria-hidden="true">' + mark +
        "</span><div><strong>" + esc(s.label) + "</strong><p>" + esc(s.detail) +
        "</p><time>" + esc(s.at) + " (simulated)</time></div></li>";
    }).join("");
    Array.prototype.forEach.call(tl.children, function (li, idx) {
      setTimeout(function () { li.classList.add("show"); }, 160 * idx + 40);
    });
  }

  function formInput() {
    return { name: $("f-name").value, email: $("f-email").value, phone: $("f-phone").value,
      source: $("f-source").value, message: $("f-message").value };
  }

  function doSubmit() {
    var r = window.STL.submitEnquiry(state, formInput());
    if (r.ok) {
      selectedLeadId = r.lead.lead_id;
      showTimeline(r.steps, "Lead " + r.lead.lead_id + " saved. Reference " + r.lead.reference_code +
        ", priority " + r.lead.priority_tier + " (" + r.lead.priority_score + "). Acknowledgement queued for the simulated 5-minute bundle poll (advance the clock); standalone send starts in the capture execution. Follow-up scheduled.", false);
    } else if (r.reason === "duplicate") {
      selectedLeadId = r.lead.lead_id;
      showTimeline(r.steps, "Duplicate detected. Existing lead " + r.lead.lead_id +
        " returned and no second acknowledgement was sent. Watch the duplicates blocked counter.", true);
    } else if (r.reason === "suppressed") {
      showTimeline(r.steps, "Blocked by the suppression list. This contact opted out, so re-enrolment is refused and nothing is sent.", true);
    } else {
      showTimeline(r.steps, "Validation failed, so nothing was saved or sent. Fix the form and try again.", true);
    }
    renderAll();
  }

  $("enquiry-form").addEventListener("submit", function (e) { e.preventDefault(); doSubmit(); });
  $("btn-duplicate").addEventListener("click", doSubmit);
  $("btn-reply").addEventListener("click", function () {
    var r = window.STL.simulateReply(state);
    showTimeline([{ label: "Customer reply detected", status: r.ok ? "done" : "blocked", detail: r.message, at: window.STL.fmtTime(new Date(state.nowMs)) }],
      r.message, !r.ok);
    renderAll();
  });
  $("btn-optout").addEventListener("click", function () {
    var r = window.STL.simulateOptOut(state);
    showTimeline([{ label: "Opt-out detected (STOP)", status: r.ok ? "blocked" : "failed", detail: r.message, at: window.STL.fmtTime(new Date(state.nowMs)) }],
      r.message + " Now resubmit the same enquiry to see re-enrolment blocked.", !r.ok);
    renderAll();
  });
  $("btn-newlead").addEventListener("click", function () {
    $("f-name").value = "Priya Shah"; $("f-email").value = "priya.shah@example.com";
    $("f-phone").value = "+44 7700 900456"; $("f-source").value = "tally";
    $("f-message").value = "Could I get a price for a boiler service appointment next week?";
    $("f-name").focus();
  });
  $("btn-reset").addEventListener("click", function () {
    state = window.STL.createState(); selectedLeadId = null;
    $("timeline").innerHTML = ""; $("clock-notes").innerHTML = "";
    $("result-banner").textContent = "Simulation reset. No enquiry yet.";
    $("result-banner").className = "banner";
    $("failure-banner").textContent = "No failure simulated yet.";
    $("failure-banner").className = "banner";
    renderAll();
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-clock]"), function (btn) {
    btn.addEventListener("click", function () {
      var r = window.STL.advanceClock(state, btn.getAttribute("data-clock"));
      $("clock-notes").innerHTML = r.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("");
      renderAll();
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-fail]"), function (btn) {
    btn.addEventListener("click", function () {
      var r = window.STL.simulateFailure(state, btn.getAttribute("data-fail"));
      var extra = "";
      if (r.ok && r.incident) {
        extra = r.incident.deduped
          ? (r.incident.alerted ? " Same fingerprint as an open incident, count incremented and a new alert sent because the cooldown had passed."
                                 : " Same fingerprint as an open incident, count incremented and no second alert sent inside the cooldown.")
          : " New incident logged and owner alerted.";
      }
      var b = $("failure-banner");
      b.textContent = r.message + extra;
      b.className = "banner" + (r.ok ? " warn" : "");
      renderAll();
    });
  });
  $("btn-recovery").addEventListener("click", function () {
    var r = window.STL.recoveryCheck(state);
    var b = $("failure-banner");
    b.textContent = r.message; b.className = "banner" + (r.ok ? "" : " warn");
    renderAll();
  });

  renderModules();
  renderAll();
})();
