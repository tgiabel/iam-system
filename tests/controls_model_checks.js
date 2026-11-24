"use strict";
const assert = require("node:assert/strict");
const model = require("../app/static/js/controls_model.js");

const TODAY = "2026-11-18";
const run = (id, extra = {}) => ({
    run_id: id,
    display_id: `KTR-2026-${String(id).padStart(6, "0")}`,
    control_type: "ROLE",
    title: `Rollenkontrolle · Rolle ${id}`,
    subject: { kind: "role", id, name: `Rolle ${id}` },
    reviewer_role: { id: 5, name: "Akademieleitung" },
    my_capacity: "REVIEWER",
    period: { from: "2026-07-01T00:05:12+02:00", to: "2026-10-01T00:05:12+02:00" },
    status: "OPEN",
    board_stage: "open",
    created_at: "2026-10-01T00:05:12+02:00",
    due_at: "2026-12-02T00:05:12+01:00",
    overdue: false,
    progress: { required: 10, decided: 0, findings_open: 0, self_blocked: 0, findings: 0, deviations: 0, alt_open: 0 },
    contributors: [],
    ...extra,
});
const planned = (name, plannedAt, extra = {}) => ({
    control_type: "ROLE",
    title: `Rollenkontrolle · ${name}`,
    subject: { kind: "role", id: 1, name },
    reviewer_role: { id: 5, name: "Akademieleitung" },
    my_capacity: "REVIEWER",
    planned_at: plannedAt,
    period: { from: "2026-10-01T00:05:12+02:00", to: `${plannedAt}T00:00:00+01:00` },
    ...extra,
});

// ---------- Datum und Zeitraum (Berliner Tag, auch bei anderer Zeitzone des Prozesses) ----------
assert.equal(model.dayKey("2026-10-01T00:05:12+02:00"), "2026-10-01");
assert.equal(model.dayKey("2026-09-30T23:30:00Z"), "2026-10-01", "Mitternacht in Berlin");
assert.equal(model.bucketOf("2026-10-01", "quarter"), "2026-Q4");
assert.equal(model.bucketOf("2026-10-01", "year"), "2026");
assert.equal(model.bucketTitle("2026-Q4"), "Q4/2026");
assert.equal(model.coveredLabel(run(1).period), "Q3/2026");
assert.equal(model.coveredLabel({ from: "2026-07-01T00:00:00+02:00", to: "2027-01-01T00:05:00+01:00" }), "H2/2026");
assert.equal(model.coveredLabel({ from: "2026-01-01T00:00:00+01:00", to: "2027-01-01T00:00:00+01:00" }), "2026");
assert.equal(model.coveredLabel({ from: "2026-10-01T00:05:12+02:00", to: "2026-11-18T09:30:00+01:00" }),
    "01.10.2026 – 17.11.2026", "manueller Lauf: Datumsbereich");

// ---------- Fälligkeit ----------
assert.equal(model.dueInfo(run(1), TODAY).text, "Fällig 02.12.");
assert.equal(model.dueInfo(run(1), TODAY).tone, null);
assert.equal(model.dueInfo(run(1, { due_at: "2026-11-18T00:05:12+01:00" }), TODAY).tone, "warning");
assert.deepEqual(model.dueInfo(run(1, { due_at: "2026-11-14T00:05:12+01:00", overdue: true }), TODAY),
    { text: "4 Tage überfällig", tone: "error" });
assert.equal(model.dueInfo(run(1, { status: "COMPLETED", board_stage: "done" }), TODAY), null);

// ---------- Mitwirkung und Hinweise ----------
assert.equal(model.needsMe(run(1)), true);
assert.equal(model.needsMe(run(1, { my_capacity: null })), false, "nur Einsicht");
const onlyOwn = run(2, { progress: { required: 2, decided: 0, self_blocked: 1, alt_open: 1 } });
assert.equal(model.needsMe(onlyOwn), false, "nur eigene und Vertretungspositionen offen");
assert.equal(model.needsMe(run(3, { my_capacity: "ALT_REVIEWER", progress: { required: 1, decided: 0 } })), true);
assert.equal(model.needsMe(run(4, { control_type: "SYSTEM", status: "AWAITING_UPLOAD", progress: { required: 0, decided: 0 } })), true);
assert.deepEqual(model.flags(onlyOwn).map(flag => flag.label), ["1 eigene gesperrt", "Wartet auf Vertretung · 1"]);
assert.deepEqual(model.flags(run(5, { my_capacity: "ALT_REVIEWER", progress: { required: 1, decided: 0 } })).map(f => f.label),
    ["Mitwirkung · 1"]);
assert.deepEqual(model.flags(run(6, { config_gap: { code: "control_role_without_holders" } })).map(f => f.label), ["Keine Prüfer"]);

// ---------- Namen und Ergebnis ----------
assert.equal(model.shortName("Sabine Roth"), "S. Roth");
assert.equal(model.contributorsText([{ name: "Sabine Roth" }, { name: "Petra Lindner" }, { name: "Kai Seidel" }]), "S. Roth, P. Lindner +1");
assert.deepEqual(model.resultParts(run(7, { progress: { findings: 3, deviations: 1 } })),
    [{ count: 3, label: "Befunde" }, { count: 1, label: "Abweichung" }]);
assert.deepEqual(model.resultParts(run(7, { progress: { findings: 0 } })), [], "ohne Befund");
assert.equal(model.blockerText({ code: "items_open", count: 1 }), "1 Pflichtposition offen");

function upcomingOf(day) { return planned("X", day); }

// ---------- Abschnitte ----------
const done = at => ({ status: "COMPLETED", board_stage: "done", completed: { at, by: "Sabine Roth" } });
const runs = [
    run(10),
    run(11, { board_stage: "progress", progress: { required: 10, decided: 4 } }),
    run(12, { ...done("2026-10-20T10:00:00+02:00"), progress: { required: 10, decided: 10, findings: 2, deviations: 1 } }),
    run(13, { created_at: "2026-07-01T00:05:12+02:00", due_at: "2026-09-01T00:05:12+02:00", overdue: true }),
    run(14, { created_at: "2026-07-01T00:05:12+02:00", ...done("2026-07-20T10:00:00+02:00"), progress: { findings: 1, deviations: 0 } }),
    run(15, { created_at: "2026-04-01T00:05:12+02:00", ...done("2026-04-15T10:00:00+02:00"), my_capacity: null, control_type: "SYSTEM" }),
];

// ---------- Einordnung: erledigt am Abschlusstag, offen an der Fälligkeit ----------
assert.equal(model.anchorDay(runs[2]), "2026-10-20");
assert.equal(model.anchorDay(runs[0]), "2026-12-02");
assert.equal(model.anchorDay(upcomingOf("2027-01-01")), "2027-01-01");
const lateDone = run(16, { created_at: "2026-07-01T00:05:12+02:00", ...done("2026-10-05T10:00:00+02:00") });
assert.equal(model.buildSections([lateDone], [], {}, TODAY).sections[0].key, "current:2026-Q4", "spät erledigt: im Quartal des Abschlusses");
const upcoming = [planned("Skill A", "2027-01-01"), planned("Skill B", "2027-04-01")];

let result = model.buildSections(runs, upcoming, {}, TODAY);
assert.deepEqual(result.sections.map(s => s.key), ["planned:2027-Q1", "current:2026-Q4", "past:2026-Q3", "past:2026-Q2"]);
assert.equal(result.hiddenPlanned, 1, "nur der nächste Stapel");
assert.deepEqual(result.sections[1].items.map(item => item.run_id), [10, 11, 12], "für mich offen vor erledigt");
assert.deepEqual(result.sections[1].columns.map(c => [c.label, c.items.map(i => i.run_id)]),
    [["Oktober", [12]], ["November", []], ["Dezember", [10, 11]]], "eine Spalte je Monat, auch leer");
assert.equal(result.sections[2].open, true, "Vorquartal mit Überfälligem bleibt offen");
assert.equal(result.sections[3].open, false, "abgeschlossenes Quartal zugeklappt");
assert.equal(result.sections[2].items[0].run_id, 13, "überfällig zuerst");
assert.equal(model.sectionSummaryText(result.sections[1]), "1 offen · 1 in Bearbeitung · 1 erledigt");
assert.equal(model.sectionSummaryText(result.sections[3]), "1 erledigt · 0 Abweichungen");
assert.equal(model.sectionSummaryText(result.sections[0]), "1 Kontrolle · ab 01.01.2027");
assert.equal(result.sections[0].open, false, "Bevorstehendes erst einen Monat vorher aufgeklappt");
assert.equal(model.buildSections(runs, upcoming, {}, "2026-12-05").sections[0].open, true);

result = model.buildSections(runs, upcoming, { allPlanned: true, granularity: "year" }, TODAY);
assert.deepEqual(result.sections.map(s => s.key), ["planned:2027", "current:2026"]);
assert.equal(result.sections[0].items.length, 2);
assert.deepEqual(result.sections[1].columns.map(c => [c.label, c.items.length]), [["Q1", 0], ["Q2", 1], ["Q3", 2], ["Q4", 3]]);

result = model.buildSections(runs, upcoming, { toggled: { "past:2026-Q2": true, "current:2026-Q4": false } }, TODAY);
assert.equal(result.sections.find(s => s.key === "past:2026-Q2").open, true);
assert.equal(result.sections.find(s => s.key === "current:2026-Q4").open, false);

result = model.buildSections(runs, upcoming, { quick: "overdue" }, TODAY);
assert.deepEqual(result.sections.map(s => s.key), ["past:2026-Q3"], "Schnellfilter blendet Bevorstehendes aus");

result = model.buildSections(runs, upcoming, { onlyMine: true, type: "ROLE", search: "rolle 1" }, TODAY);
assert.ok(result.sections.every(s => s.items.every(item => item.my_capacity)), "nur meine");

assert.deepEqual(model.quickCounts(runs, model.normalizeView({})), { overdue: 1, action: 3, open: 2, progress: 1, done: 3 });
assert.deepEqual(model.normalizeView({ granularity: "month", type: "X", quick: "nope" }).granularity, "quarter");

console.log("controls_model ok");

// ---------- Kontrollfenster (control_run_model.js) ----------
const R = require("../app/static/js/control_run_model.js");

const account = (id, code, list, sofa, extra = {}) => ({
    item_id: id, item_key: `account:${id}`, item_kind: "ACCOUNT", finding_code: code,
    decision_required: ["NOT_IN_SOFA", "MISSING_IN_SYSTEM", "REVOKED_IN_SOFA"].includes(code),
    payload: { list, sofa, name_match: extra.name_match ?? null, name_candidates: [] },
    self_affected: false, can_decide: true, decision: null, assist: [], ...extra,
});
const listed = (line, identifier, first, last) => ({ line, identifier, first_name: first, last_name: last });
const sofa = (identifier, first, last, status = "ACTIVE") => ({
    identifier, status, person: { id: 1, name: `${first} ${last}`, first_name: first, last_name: last, is_active: true },
});

const items = [
    account(1, null, listed(2, "anna.keller", "Anna", "Keller"), sofa("anna.keller", "Anna", "Keller")),
    account(2, null, listed(3, "tobi.wendt", "Tobi", "Wendt"), sofa("tobi.wendt", "Tobias", "Wendt"), { name_match: "DIFFERENT" }),
    account(3, "NOT_IN_SOFA", listed(4, "greta.becker", "Greta", "Becker"), null),
    account(4, "MISSING_IN_SYSTEM", null, sofa("greta.ulrich", "Greta", "Ulrich")),
    account(5, "MISSING_IN_SYSTEM", null, sofa("frieda.dietz", "Frieda", "Dietz")),
    account(6, "REVOKED_IN_SOFA", listed(5, "nils.richter", "Nils", "Richter"), sofa("nils.richter", "Nils", "Richter", "REVOKED")),
    { item_id: 7, item_kind: "UNCOVERED", finding_code: "UNCOVERED", decision_required: true, self_affected: true,
        payload: { person: { name: "Kai Seidel" }, resource: { name: "Admin-Center" }, reason: "no_role" }, decision: null, assist: [] },
];
let rows = R.buildRows(items);
assert.equal(rows.length, 7);
assert.equal(R.rowState(rows[0]), "clean");
assert.equal(R.rowState(rows[1]), "hint");
assert.equal(R.classOf(rows[1]).sign, "~");
assert.equal(R.rowState(rows[2]), "open");
assert.equal(R.tone(rows[2]), "error");

// Namens-Diff: abweichende Wörter markiert, Umlaut-Schreibweise gilt als gleich.
assert.deepEqual(R.nameDiff("Tobi Wendt", "Tobias Wendt").left, [{ text: "Tobi", diff: true }, { text: "Wendt", diff: false }]);
assert.equal(R.nameDiff("Jörg Müller", "Joerg Mueller").right.some(word => word.diff), false);

// Schnellfilter und gemeinsame Sortierung: offene Pflichtpositionen zuerst, eine Reihenfolge für beide Hälften.
const counts = R.quickCounts(rows, { search: "" });
assert.equal(counts.open, 5);
assert.equal(counts.hints, 1);
assert.equal(counts.clean, 1, "Namenshinweis zählt nicht als unauffällig");
assert.equal(counts.self, 1);
assert.deepEqual(R.filterRows(rows, { quick: null, search: "ulrich" }).map(row => row.id), [4]);
const sorted = R.sortRows(rows, { key: "finding", dir: "asc" });
assert.deepEqual(sorted.slice(0, 3).map(row => row.id), [3, 5, 4], "nur Liste, dann nur SOFA nach Kennung");
assert.deepEqual(sorted.slice(-2).map(row => row.id), [2, 1], "Hinweis vor unauffällig");
assert.deepEqual(R.sortRows(rows, { key: "line", dir: "asc" }).slice(0, 3).map(row => row.id), [1, 2, 3]);

// Zuordnen: nur Gegenstücke der anderen Seite, der ähnlichste Name als Vorschlag.
const candidates = R.matchCandidates(rows[2], rows);
assert.deepEqual(candidates.map(entry => entry.row.id), [4, 5]);
assert.equal(candidates[0].suggested, true);
assert.equal(candidates[1].suggested, false);
assert.deepEqual(R.matchCandidates(rows[5], rows), [], "nur bei nur-Liste/nur-SOFA");

// Bewertung: nur passende Optionen; „Kein Missstand“ nur bei harmlosem Grund, sonst ist eine Maßnahme Pflicht.
const ids = row => R.optionsFor(row, rows).map(option => option.id);
assert.deepEqual(ids(rows[2]), ["MATCH", "GRANT_IN_SOFA", "DELETE_IN_SYSTEM", "OTHER", "CONFIRM"]);
assert.deepEqual(ids(rows[4]), ["MATCH", "REVOKE_IN_SOFA", "CREATE_IN_SYSTEM", "OTHER"], "nur in SOFA: kein Kein-Missstand");
assert.deepEqual(ids(rows[5]), ["DELETE_IN_SYSTEM", "REGRANT_IN_SOFA", "OTHER", "CONFIRM"]);
assert.deepEqual(ids(rows[0]), ["OTHER"], "ohne Befund nur Sonstige");
const flaggedRow = { ...rows[0], items: [{ ...rows[0].items[0], flag: { note: "Austritt bekannt" }, decision_required: true }] };
assert.deepEqual(R.optionsFor(flaggedRow, rows).map(option => option.label), ["Maßnahme zur Auffälligkeit"], "Auffälligkeit ohne Vorschläge");
assert.equal(R.classOf(flaggedRow).label, "Auffälligkeit");
assert.equal(R.rowState(flaggedRow), "open");
assert.equal(R.buildDecision({ option: "", comment: "x" }, rows[2]).error, "Maßnahme wählen");
assert.equal(R.buildDecision({ option: "CONFIRM", comment: "" }, rows[2]).error, "Kommentar fehlt");
assert.equal(R.buildDecision({ option: "CONFIRM", comment: "x" }, rows[4]).error, "Maßnahme wählen");
assert.equal(R.buildDecision({ option: "CONFIRM", comment: "Scanner" }, rows[2]).payload.decision, "CONFIRMED");
assert.equal(R.buildDecision({ option: "OTHER", comment: "x", status: "" }, rows[2]).error, "Behoben oder eingeleitet wählen");
assert.equal(R.buildDecision({ option: "MATCH", comment: "x" }, rows[2]).error, "Gegenstück wählen");
assert.equal(R.selectOption({ option: "" }, "DELETE_IN_SYSTEM").status, "INITIATED");
assert.equal(R.selectOption({ option: "", side: "SOFA" }, "MATCH").status, "RESOLVED");
const matched = R.buildDecision({ option: "MATCH", side: "SOFA", comment: "Namenswechsel", status: "RESOLVED", matchId: 4, ref: "" }, rows[2]);
assert.deepEqual(matched.payload, { decision: "DEVIATION", remedy_action: "IDENT_SOFA", remedy_status: "RESOLVED", remedy_ref: null, comment: "Namenswechsel", match_item_id: 4 });
assert.equal(R.buildDecision({ option: "MATCH", side: "SYSTEM", comment: "x", status: "INITIATED", matchId: 4 }, rows[2]).payload.remedy_action, "IDENT_SYSTEM");

// Nach dem Speichern: zugeordnete Positionen sind eine Zeile mit beiden Hälften.
const decision = { value: "DEVIATION", remedy_action: "IDENT_SOFA", remedy_status: "RESOLVED", comment: "x", by: { name: "Kai Seidel" } };
items[2].decision = { ...decision, match_item_id: 4 };
items[3].decision = { ...decision, match_item_id: 3 };
rows = R.buildRows(items);
assert.equal(rows.length, 6);
const pair = rows.find(row => row.matched);
assert.equal(pair.list.identifier, "greta.becker");
assert.equal(pair.sofa.identifier, "greta.ulrich");
assert.equal(R.classOf(pair).sign, "⇄");
assert.equal(R.decisionLabel(items[2].decision), "Zugeordnet · behoben");
assert.deepEqual(R.formFrom(pair), { option: "MATCH", status: "RESOLVED", ref: "", comment: "x", matchId: 4, side: "SOFA" });
assert.equal(R.outcomeOf(items[2].decision).id, "resolved");
assert.equal(R.initials("Kai Seidel"), "KS");
assert.deepEqual(R.summary(rows), { required: 5, decided: 2, deviations: 2, initiated: 0, decisions: 2 });

// Fortschritt über alle Positionen: offen ist der Rest; ein Filter hebt seine Positionen in den Segmenten hervor.
const bar = R.progress(rows, { quick: null, search: "" });
assert.equal(bar.total, 6);
assert.equal(bar.done, 3);
assert.equal(bar.active, false);
assert.deepEqual(bar.parts.map(part => [part.id, part.count]), [["auto", 2], ["resolved", 1], ["open", 3]]);
const lit = R.progress(rows, { quick: "hints", search: "" });
assert.deepEqual(lit.parts.map(part => [part.id, part.lit]), [["auto", 1], ["resolved", 0], ["open", 0]]);
assert.equal(R.progress(rows, { quick: "open", search: "" }).parts.find(part => part.id === "open").lit, 3);

// Entzug angefragt: Löschung erledigt / noch offen / Entzug zurückgenommen, Stand fest.
const pendingRow = R.buildRows([account(20, "REVOCATION_PENDING", listed(9, "jonas.richter", "Jonas", "Richter"), sofa("jonas.richter", "Jonas", "Richter", "REVOCATION_REQUESTED"))])[0];
assert.deepEqual(ids(pendingRow), ["DELETION_DONE", "DELETION_PENDING", "REVOCATION_WITHDRAWN", "OTHER"]);
assert.equal(R.statusFixed("DELETION_DONE"), true);
assert.equal(R.statusFixed("OTHER"), false);
assert.equal(R.selectOption({ option: "" }, "DELETION_DONE").status, "RESOLVED");

// Kontakt: Mitwirkung, Person (aktiv, nicht ich), Bearbeiter bzw. Backlog einer offenen Aufgabe.
const withTask = { ...pendingRow, sofa: { ...pendingRow.sofa, task: { id: 6120, status: "IN_PROGRESS", assignee: { name: "Lars Kühn" }, backlog: { name: "Office-Team" } } } };
assert.deepEqual(R.contacts(withTask, [{ id: 2, name: "Tobias Wendt" }, { id: 3, name: "Sabine Roth" }], 9).map(entry => entry.label),
    ["Mitwirkung: Tobias Wendt", "Mitwirkung: Sabine Roth", "Jonas Richter anschreiben", "Lars Kühn erinnern · Aufgabe #6120"]);
assert.deepEqual(R.contacts(withTask, [], 1).map(entry => entry.id), ["task:6120"], "eigenes Konto: keine Mail an sich selbst");

// Nachrichten: fester Block, Betreff und Link je Art; Mitwirkung zur Position oder zur ganzen Kontrolle.
const msgRun = { title: "Systemkontrolle · Mail & Office", display_id: "KTR-2026-004116", subject: { name: "Mail & Office" } };
const me = { name: "Kai Seidel" };
const links = { item: "/controls/1?item=3", run: "/controls/1" };
const forItem = R.compose("assist", { run: msgRun, me, scope: "item", links });
const forRun = R.compose("assist", { run: msgRun, me, scope: "run", links });
assert.equal(forItem.link, links.item);
assert.equal(forRun.link, links.run);
assert.equal(forRun.subject, "Mitwirkung: Systemkontrolle · Mail & Office");
assert.equal(forItem.block.includes("greta"), false, "Mitwirkung ohne Daten der Position");
assert.equal(R.compose("person", { run: msgRun, me, identifier: "jonas.richter" }).subject, "Rückfrage zu deinem Zugang: Mail & Office");

// Aufgaben: Link nur bei sichtbarem Backlog, sonst Erinnerung an Bearbeiter bzw. Backlog.
const task = (extra = {}) => ({ id: 6120, label: "Zugang entziehen", status: "OPEN", backlog: { identifier: "OFFICE", name: "Office-Team" }, assignee: null, due: "2026-09-27", ...extra });
assert.equal(R.taskAccess(task(), ["IT"], false), "backlog");
assert.equal(R.taskAccess(task({ status: "IN_PROGRESS", assignee: { name: "Lars Kühn" } }), ["IT"], false), "assignee");
assert.equal(R.taskAccess(task({ status: "DONE" }), ["IT"], false), "none");
assert.equal(R.taskAccess(task(), ["OFFICE"], false), "open");
assert.equal(R.taskAccess(task(), [], true), "open");
const reminder = R.compose("task", { run: { display_id: "KTR-1", subject: { name: "X" } }, me, task: task() });
assert.equal(reminder.block, "Erinnerung aus Kontrolle KTR-1: bitte erledigen, fällig 27.09.2026.");
assert.equal(reminder.block.length + 1 + reminder.limit, 255, "Notiz passt in task_logs.comment");

// Verlauf in SOFA und Einordnung ohne Bewertung.
const history = R.sofaHistory({ kind: "ACCOUNT", items: [{ payload: {} }], sofa: {
    status: "REVOCATION_REQUESTED", since: "2024-06-01", revocation_due: "2026-09-27", via_roles: [{ name: "Team Nord" }],
    granted_by: { id: 1, label: "Zugang einrichten", status: "DONE", completed_at: "2024-06-12T10:00:00+02:00" },
    task: task(), person: { is_active: true } } });
assert.deepEqual(history.map(event => [event.title, event.date]), [["Eingerichtet", "2024-06-12"], ["Entzug angefragt", "2026-09-27"]]);
assert.equal(history[0].detail, "über Team Nord");
assert.equal(R.verdictOf(rows[0]).title, "Stimmt überein");
assert.equal(R.findingText({ items: [{ finding_code: "REVOKED_IN_SOFA" }], sofa: { revoked_at: "2026-05-15" } }),
    "In SOFA am 15.05.2026 entzogen, im System noch vorhanden");
assert.equal(R.findingText({ items: [{ finding_code: "NOT_IN_SOFA", decision: { match_item_id: 7 } }],
    list: { identifier: "greta.becker" }, sofa: { identifier: "greta.ulrich" } }),
    "Kennung weicht ab: greta.becker in der Liste, greta.ulrich in SOFA");
assert.equal(R.outcomeOf({ value: "DEVIATION", remedy_status: "INITIATED" }).label, "Maßnahme eingeleitet");
assert.equal(R.verdictOf(rows[1]).title, "Name weicht ab");

console.log("control_run_model ok");

// ---------- Prozesskontrolle ----------
const P = require("../app/static/js/control_process_model.js");
const ptask = (extra = {}) => ({ id: 1, due: "2026-08-15", status: "DONE", completed_at: "2026-08-15T10:00:00+02:00",
    late_days: 0, overdue_days: 0, backlog: { identifier: "OFFICE", name: "Office-Team" }, assignee: null, current: null, ...extra });
const pitem = (id, code, tasks, extra = {}) => ({
    item_id: id, finding_code: code, decision_required: Boolean(code), decision: null, assist: [], flag: null, can_decide: true,
    payload: { process: { id: 3000 + id, type: "OFFBOARDING", label: "Offboarding", due: "2026-08-15", due_label: "Austritt",
        started_at: "2026-08-01T09:00:00+02:00", ended_at: "2026-08-15T10:00:00+02:00", status: "COMPLETED", cancellation: null,
        initiator: { id: 9006, name: "Kai Seidel", is_active: true } },
    person: { id: 7000 + id, name: `Person ${id}`, last_name: `P${id}`, is_active: false }, tasks, carried_over: false },
    ...extra,
});
const prows = P.buildRows([
    pitem(1, null, [ptask(), ptask({ id: 2 })]),
    pitem(2, "LATE", [ptask(), ptask({ id: 2, late_days: 3, completed_at: "2026-08-18T10:00:00+02:00" })]),
    pitem(3, "LATE", [ptask({ late_days: 1 })]),
    pitem(4, "OPEN_OVERDUE", [ptask({ status: "OPEN", completed_at: null, overdue_days: 12, current: { status: "DONE", completed_at: "2026-10-04" } })]),
]);
assert.deepEqual(prows.map(P.rowState), ["clean", "open", "open", "open"]);
assert.deepEqual(P.pips(prows[1]).map(pip => pip.outcome), ["ontime", "late"]);
assert.deepEqual(P.checks(prows[0]).map(check => [check.id, check.ok]), [["due", true], ["started", true], ["done", true], ["ontime", true]]);
assert.equal(P.checks(prows[1]).find(check => check.id === "ontime").text, "1 nach Fristende erledigt, bis 3 Tage");
assert.equal(P.findingText(prows[1]), "1 von 2 Entzügen nach Fristende erledigt, bis 3 Tage verspätet");
assert.equal(P.findingText(prows[3]), "1 Entzug zum Stichtag seit 12 Tagen überfällig");
assert.deepEqual(P.sortRows(prows, { key: "finding" }).map(row => row.id), [4, 2, 3, 1], "offene Befunde zuerst, vorgeprüft zuletzt");
assert.deepEqual(P.sortRows(prows, { key: "tasks" }).map(row => row.id), [4, 2, 3, 1], "am stärksten verspätet zuerst");
assert.equal(P.quickCounts(prows, { search: "" }).clean, 1);
assert.equal(P.filterRows(prows, { search: "office-team" }).length, 4, "Suche über Backlog der Entzüge");

// Vorschlag aus der Vorprüfung: nach der Frist angelegt → spät gemeldet; offener Entzug inzwischen erledigt.
const retro = P.buildRows([pitem(5, "LATE", [ptask({ late_days: 4 })], {})])[0];
retro.process.started_at = "2026-08-19T09:00:00+02:00";
assert.equal(P.retroactive(retro), true);
assert.equal(P.checks(retro).find(check => check.id === "started").ok, null, "Hinweis, kein eigener Befund");
assert.equal(P.optionsFor(retro).find(option => option.suggested).id, "LATE_NOTICE");
assert.equal(P.optionsFor(prows[1]).find(option => option.suggested).id, "LATE_EXECUTION");
assert.deepEqual(P.optionsFor(prows[3]).map(option => [option.id, Boolean(option.suggested)]),
    [["DONE_SINCE", true], ["STILL_OPEN", false], ["REVOCATION_WITHDRAWN", false], ["OTHER", false]], "kein „Kein Missstand“ bei offenem Entzug");
assert.ok(P.optionsFor(prows[1]).some(option => option.confirm), "verspätet: Zugang vorher gesperrt");

// Bewerten und gemeinsam bewerten: nur offene Positionen mit demselben Befund.
assert.deepEqual(P.bulkCandidates(prows[1], prows).map(row => row.id), [3]);
assert.deepEqual(P.bulkCandidates(prows[0], prows), [], "vorgeprüft: nichts gemeinsam bewerten");
const pform = P.selectOption(P.formFrom(prows[3]), "DONE_SINCE");
assert.deepEqual([pform.status, P.statusFixed("DONE_SINCE"), pform.bulk], ["RESOLVED", true, []]);
assert.deepEqual(P.buildDecision({ ...pform, comment: "erledigt" }, prows[3]).payload,
    { decision: "DEVIATION", remedy_action: "DONE_SINCE", remedy_status: "RESOLVED", remedy_ref: null, comment: "erledigt" });
assert.equal(P.buildDecision({ option: "CONFIRM", comment: "x" }, prows[3]).error, "Maßnahme wählen");

// Kontakt: Auslöser und offene Aufgabe; ausgetretene Person nicht.
assert.deepEqual(P.contacts(prows[3], [], 9003).map(entry => entry.id), ["initiator"], "inzwischen erledigt: keine Erinnerung");
const stillOpen = P.buildRows([pitem(6, "OPEN_OVERDUE", [ptask({ id: 61, status: "OPEN", overdue_days: 5, current: { status: "OPEN" } })])])[0];
assert.deepEqual(P.contacts(stillOpen, [], 9006).map(entry => entry.label), ["Backlog Office-Team erinnern · Aufgabe #61"], "nicht an sich selbst");
assert.equal(P.compose("person", { run: { display_id: "KTR-1" }, me, row: stillOpen }).block,
    "Kai Seidel bittet um Rückmeldung zum Offboarding #3006 (Kontrolle KTR-1).");

// Fortschritt: vorgeprüft zählt als erledigt, Abschluss nennt die vorgeprüften.
const pbar = P.progress(prows, {});
assert.deepEqual([pbar.done, pbar.total, pbar.parts.map(part => part.id)], [1, 4, ["auto", "open"]]);
assert.equal(P.summary(prows).clean, 1);

console.log("control_process_model ok");

// Verlauf einer Entzugsaufgabe: Marken Frist und Stichtag an der richtigen Stelle.
const logs = [
    { timestamp: "2026-08-01T09:00:00+02:00", action: "CREATED", user_id: null, comment: null, details: null },
    { timestamp: "2026-08-14T09:10:00+02:00", action: "MAIL_SENT", user_id: 9007, user_name: "Lars Kühn", comment: "Mailbeauftragung versendet",
        details: JSON.stringify({ recipient: "x@example.org", subject: "Zugang entziehen" }) },
    { timestamp: "2026-08-15T06:06:00+02:00", action: "BOT_RESPONSE", details: "{\"status\":\"ERROR\"}", comment: "gesperrt" },
    { timestamp: "2026-08-18T10:00:00+02:00", action: "COMPLETED", user_id: 9007, user_name: "Lars Kühn" },
];
const timeline = P.taskTimeline(logs, ptask({ late_days: 3 }), "2026-10-01T00:05:12+02:00");
assert.deepEqual(timeline.map(entry => entry.kind === "entry" ? entry.action : entry.kind),
    ["CREATED", "MAIL_SENT", "BOT_RESPONSE", "due", "COMPLETED"], "Frist vor dem ersten Eintrag danach, kein Stichtag bei erledigten");
assert.deepEqual([timeline[1].comment, timeline[1].mail.to, timeline[2].label, timeline[4].late], [null, "x@example.org", "Automatisierung fehlgeschlagen", true]);
const openTimeline = P.taskTimeline(logs.slice(0, 2), ptask({ status: "OPEN", due: "2026-08-20" }), "2026-10-01T00:05:12+02:00");
assert.deepEqual(openTimeline.map(entry => entry.kind), ["entry", "entry", "due", "freeze"], "offen: Frist und Stichtag am Ende");
console.log("control_process_model timeline ok");

// ---------- Rollenkontrolle (control_role_model.js) ----------
const RM = require("../app/static/js/control_role_model.js");
const ritem = (id, kind, extra = {}) => ({ item_id: id, item_key: kind === "CONTENT" ? "content" : `${kind.toLowerCase()}:${id}`, item_kind: kind,
    finding_code: null, decision_required: kind !== "PROCESS", can_decide: true, self_affected: false, alt_reviewer_role: null,
    decision: null, assist: [], flag: null, ...extra });
const rperson = (id, name, extra = {}) => ({ id, name, last_name: name.split(" ")[1], pnr: `P${id}`, is_active: true, primary_role: "Agent", team: "Team Nord", ...extra });
const assignment = (id, person, extra = {}, payload = {}) => ritem(id, "ASSIGNMENT", { ...extra,
    payload: { person, status: "ACTIVE", assigned_at: "2025-03-01T09:15:00+01:00", valid_until: null, change: null, task: null, ...payload } });
const rprocess = (id, anchorId, type, initiator, effects, extra = {}) => ritem(id, "PROCESS", { decision_required: false, payload: {
    process: { id: 3000 + id, type, label: type === "ROLLBACK" ? "Rücknahme" : "Rollenzuweisung", started_at: "2026-08-01T09:00:00+02:00", initiator, status: "COMPLETED", ...extra },
    person: null, assignment_key: `assignment:${anchorId}`, effects, event: null, tasks: { total: 1, done: 1 } } });
const sabine = { id: 9001, name: "Sabine Roth" };
const ritems = [
    ritem(1, "CONTENT", { payload: { role: { id: 14, name: "Skill Beschwerde", type: "SKILL" },
        package: [{ id: 1, name: "Skill Beschwerde", system: "Telefonie", type: "SKILL" }, { id: 2, name: "Chat-Vorlagen", system: "Kundenportal", type: "PERM" }],
        changes: [{ action: "ADDED", resource: { id: 2, name: "Chat-Vorlagen", system: "Kundenportal" }, role: { id: 14 } },
            { action: "REMOVED", resource: { id: 3, name: "Altvorlagen", system: "Kundenportal" }, role: { id: 2, name: "Backoffice" } }] } }),
    assignment(2, rperson(7001, "Anna Bauer")),
    assignment(3, rperson(7002, "Ben Conrad"), {}, { change: "ADDED", assigned_at: "2026-08-07T08:00:00+02:00" }),
    assignment(4, rperson(7003, "Clara Dietz", { is_active: false, exit_date: "2026-09-07" }), { finding_code: "INACTIVE_PERSON" }),
    assignment(5, rperson(7004, "David Ebert"), { self_affected: true, can_decide: false, alt_reviewer_role: { id: 3, name: "Führungskraft" } }, { status: "REQUESTED" }),
    assignment(6, rperson(7005, "Eva Franke"), { decision_required: false }, { status: "REVOKED", change: "REMOVED", revoked_at: "2026-08-20T15:20:00+02:00" }),
    assignment(7, rperson(7006, "Finn Göbel"), { decision_required: true, finding_code: "REVOCATION_OVERDUE" },
        { status: "REVOCATION_REQUESTED", revocation_due: "2026-09-22", task: { id: 61, status: "OPEN", backlog: { name: "Office-Team" }, current: { status: "DONE", completed_at: "2026-10-03" } } }),
    assignment(8, rperson(7007, "Gina Hahn"), { decision: { value: "CONFIRMED", by: sabine, at: "2026-10-05T09:00:00+02:00" } }),
    rprocess(20, 3, "SKILL_ASSIGNMENT", { id: 9004, name: "Jana Fuchs" }, [{ at: "2026-08-01T09:00:00+02:00", from: null, to: "REQUESTED" }, { at: "2026-08-07T08:00:00+02:00", from: "REQUESTED", to: "ACTIVE" }]),
    rprocess(21, 5, "SKILL_ASSIGNMENT", sabine, [{ at: "2026-09-03T10:05:00+02:00", from: null, to: "REQUESTED" }], { status: "RUNNING" }),
    rprocess(22, 2, "ROLLBACK", { id: 9007, name: "Lars Kühn" }, [{ at: "2026-08-26T15:00:00+02:00", from: "REVOCATION_REQUESTED", to: "ACTIVE" }]),
];
const rrows = RM.buildRows(ritems);
const rrow = id => rrows.find(row => row.id === id);
assert.equal(rrows.length, 8, "Prozesse sind keine Zeilen");
assert.deepEqual(rrow(3).processes.map(entry => entry.item_id), [20], "Prozess hängt an seiner Zuweisung");
assert.deepEqual(rrows.map(RM.rowState), ["pending", "pending", "pending", "open", "blocked", "removed", "open", "decided"]);
assert.deepEqual(rrows.filter(RM.selectable).map(row => row.id), [2, 3], "nur unauffällig, offen und entscheidbar (ohne Inhalt)");
assert.equal(RM.flaggable(rrow(2)), true);
assert.equal(RM.flaggable(rrow(5)), false, "gesperrt: nicht beanstanden");

// Prozesskarten: Wirkung und Anker.
const cards = RM.processCards(ritems, rrows);
assert.deepEqual(cards.map(card => [card.anchor, card.effect.kind]), [[3, "add"], [5, "request"], [2, "rollback"]]);
assert.equal(cards[0].effect.text, "aktiviert");
assert.equal(RM.effectOf(ritems.find(item => item.item_id === 22)).text, "Entzug zurückgenommen");

// Filter und Zähler ohne den Rolleninhalt; „Offen“ nur, was ich entscheiden kann.
const rcounts = RM.quickCounts(rrows, { search: "" });
assert.deepEqual([rcounts.open, rcounts.findings, rcounts.added, rcounts.removed, rcounts.alt], [4, 2, 1, 1, 1]);
assert.equal(RM.filterRows(rrows, { search: "rücknahme" }).map(row => row.id).join(), "2", "Suche über Prozesse");
assert.deepEqual(RM.sortRows(RM.filterRows(rrows, {}), { key: "finding" }).map(row => row.id), [7, 4, 3, 2, 5, 8, 6],
    "Befunde, dann neu vor alt, gesperrt, bewertet, entzogen");

// Texte und Einordnung (E2 mit Namen der Vertretung).
assert.equal(RM.findingText(rrow(4)), "Person ausgetreten am 07.09.2026, Rolle noch aktiv");
const runCtx = { me: 9001, reviewer_role: { holders: [sabine] }, alt_reviewer_role: { holders: [{ id: 9002, name: "Martin Krause" }] } };
assert.equal(RM.verdictOf(rrow(5), runCtx).text, "Eigene Position: entscheidet Führungskraft (Martin Krause)");
assert.equal(RM.statusText(rrow(6)), "entzogen 20.08.2026");

// Katalog: Hauptrolle ohne Rollenentzug, Vorschlag aus dem Stand heute, „kein Missstand“ nur bei selbst vergeben.
const skillRun = { evidence: { role: { type: "SKILL" } } };
const primaryRun = { evidence: { role: { type: "PRIMARY" } } };
assert.deepEqual(RM.optionsFor(rrow(4), rrows, skillRun).map(option => option.id), ["REVOKE_ROLE", "OFFBOARDING", "OTHER"]);
assert.deepEqual(RM.optionsFor(rrow(4), rrows, primaryRun).map(option => option.id), ["OFFBOARDING", "OTHER"]);
assert.equal(RM.optionsFor(rrow(7), rrows, skillRun).find(option => option.suggested).id, "DONE_SINCE");
const selfRow = RM.buildRows([assignment(9, rperson(7008, "Ida Iske"), { finding_code: "SELF_INITIATED" })])[0];
assert.ok(RM.optionsFor(selfRow, [], skillRun).some(option => option.confirm), "Vergabe abgestimmt");
const flagged = RM.buildRows([ritem(1, "CONTENT", { flag: { note: "x" }, payload: {} })])[0];
assert.deepEqual(RM.optionsFor(flagged, [], skillRun).map(option => option.id), ["PACKAGE_CHANGE", "OTHER"]);
assert.equal(RM.buildDecision({ option: "CONFIRM", comment: "" }, selfRow).error, "Begründung fehlt");
assert.equal(RM.outcomeOf(rrow(8).items[0].decision, rrow(8)).label, "Bestätigt");

// Kontakt: Mitwirkung, Person, offene Entzugsaufgabe nur, solange sie heute offen ist.
assert.deepEqual(RM.contacts(rrow(7), [{ id: 9002, name: "Martin Krause" }], 9001).map(entry => entry.id), ["assist:9002", "person"]);

// Fortschritt: gesperrte Positionen liegen bei anderen, nicht offen bei mir.
const rbar = RM.progress(rrows, {});
assert.deepEqual([rbar.done, rbar.total, rbar.parts.map(part => part.id)], [2, 8, ["ok", "info", "blocked", "open"]]);

// Paket: nach System gruppiert, neu markiert, entfernt am Ende mit Herkunft.
const groups = RM.packageGroups(rrows[0].payload);
assert.deepEqual(groups.map(group => group.system), ["Kundenportal", "Telefonie"]);
assert.deepEqual(groups[0].resources.map(resource => [resource.name, resource.added, resource.removed]),
    [["Chat-Vorlagen", true, false], ["Altvorlagen", false, true]]);
// Paket-Neubewertung: Stand je Zuweisung, Befund nur bei „fehlt“, Filter „Paket“ auch für Hinweise.
const rollout = (state, extra = {}) => ({ resource: { name: "Chat-Vorlagen" }, action: "ADDED", changed_at: "2026-08-11T14:03:00+02:00", state, skip_reason: null, task: null, ...extra });
const pkgRows = RM.buildRows([
    assignment(30, rperson(7030, "Tara Böhm"), { finding_code: "PACKAGE_NOT_APPLIED" }, { package_rollout: [rollout("MISSING", { skip_reason: "in_process" })] }),
    assignment(31, rperson(7031, "Lea Ebert"), {}, { package_rollout: [rollout("OPEN")] }),
    assignment(32, rperson(7032, "Jonas Möller"), { finding_code: "PACKAGE_NOT_APPLIED" }, { package_rollout: [rollout("MISSING", { action: "REMOVED", task: { status: "CANCELLED", current: { status: "DONE" } } })] }),
    assignment(33, rperson(7033, "Ida Iske"), {}, { package_rollout: [rollout("DONE")] }),
]);
assert.equal(RM.quickCounts(pkgRows, {}).package, 3);
assert.equal(RM.findingText(pkgRows[0]), "Chat-Vorlagen nicht vergeben (Paketänderung 11.08.2026)");
assert.equal(RM.rolloutText(pkgRows[0].payload.package_rollout[0]), "+ Chat-Vorlagen: nicht vergeben (in offenem Prozess)");
assert.equal(RM.suggestion(pkgRows[0]), "REEVALUATE");
assert.equal(RM.suggestion(pkgRows[2]), "APPLIED_SINCE", "fehlende Aufgabe heute erledigt");
assert.deepEqual(RM.bulkCandidates(pkgRows[0], pkgRows).map(row => row.id), [32]);
console.log("control_role_model ok");
