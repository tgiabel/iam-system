(function (root, factory) {
    // Logik der Prozesskontrolle ohne DOM; im Browser über window, im Node-Test über require(). Allgemeines
    // (Ergebnis einer Bewertung, Aufgaben-Sichtbarkeit, Nachrichten) kommt aus control_run_model.js.
    const base = typeof module === "object" && module.exports ? require("./control_run_model.js") : root.ControlRunModel;
    const model = factory(base);
    if (typeof module === "object" && module.exports) {
        module.exports = model;
    }
    if (root) {
        root.ControlProcessModel = model;
    }
}(typeof window !== "undefined" ? window : globalThis, function (B) {
    "use strict";

    // Befunde der Prozesskontrolle (SD-API-Plan 6.2), alle Pflicht. Ohne Befund ist ein Prozess vorgeprüft.
    const CLASSES = {
        OPEN_OVERDUE: { label: "Offen, überfällig", order: 0 },
        CANCELLED: { label: "Abgebrochen", order: 1 },
        DUE_UNKNOWN: { label: "Frist unbekannt", order: 2 },
        LATE: { label: "Verspätet", order: 3 },
    };
    const CLEAN = { label: "Vorgeprüft", order: 9 };
    const FLAGGED = { label: "Auffälligkeit", order: 5 };
    const AUTO_LABEL = "Vorgeprüft";
    // Die Wahl im Editor ist die Einordnung des Befunds, die Maßnahme steht im Kommentar (U26).
    const CLASSIFIES = true;

    // Einordnung des Befunds (Dialog 23.11.2026): erst Ursache bzw. Stand wählen, dann die Maßnahme beschreiben.
    // Gespeichert wird die Einordnung als remedy_action, die Maßnahme als Kommentar mit Status und Beleg.
    // Seite ist die Ursache (Meldung oder Umsetzung), nicht SOFA/System wie in der Systemkontrolle.
    const REMEDIES = {
        LATE_NOTICE: { label: "Spät gemeldet", side: "NOTICE", status: "RESOLVED" },
        LATE_EXECUTION: { label: "Spät umgesetzt", side: "EXECUTION", status: "RESOLVED" },
        DONE_SINCE: { label: "Inzwischen erledigt", side: "EXECUTION", status: "RESOLVED", fixed: true },
        STILL_OPEN: { label: "Weiter offen", side: "EXECUTION", status: "INITIATED", fixed: true },
        REVOCATION_WITHDRAWN: { label: "Entzug zurückgenommen", side: null, status: "RESOLVED", fixed: true },
        CANCEL_UNJUSTIFIED: { label: "Abbruch unbegründet", side: null, status: "INITIATED", quick: "revoke" },
        OTHER: { label: "Sonstige", side: null, status: null },
    };
    // Beschriftung der zwei Schritte im Editor und der Bewertung.
    const STEP_LABELS = { choose: "Befund einordnen", change: "Einordnung ändern", status: "Maßnahme",
        comment: "Was wurde unternommen?", reason: "Begründung" };
    const CATALOG = {
        LATE: ["LATE_NOTICE", "LATE_EXECUTION"],
        // Frist nicht ermittelbar: der Prüfer stellt sie fest; überschritten heißt wie bei LATE Meldung oder Umsetzung.
        DUE_UNKNOWN: ["LATE_NOTICE", "LATE_EXECUTION"],
        // Offen zum Stichtag: gefragt ist der Stand heute, er ergibt den Status.
        OPEN_OVERDUE: ["DONE_SINCE", "STILL_OPEN", "REVOCATION_WITHDRAWN"],
        CANCELLED: ["CANCEL_UNJUSTIFIED"],
    };
    const CONFIRMS = {
        LATE: "Zugang war vorher gesperrt",
        CANCELLED: "Abbruch begründet",
        DUE_UNKNOWN: "Frist geprüft, eingehalten",
    };
    const SIDE_LABELS = { NOTICE: "Meldung", EXECUTION: "Umsetzung" };
    const STATUS_LABELS = B.STATUS_LABELS;
    const QUICK_LABELS = B.QUICK_LABELS;
    const OPEN_STATES = new Set(["OPEN", "IN_PROGRESS"]);

    const QUICK_FILTERS = [
        { id: "open", label: "Offen", className: "is-warning" },
        { id: "findings", label: "Befunde" },
        { id: "deviations", label: "Abweichungen" },
        { id: "clean", label: "Vorgeprüft" },
        { id: "carried", label: "Übertrag", optional: true },
        { id: "assist", label: "Angefragt", optional: true },
        { id: "self", label: "Eigenbeteiligt", optional: true },
    ];
    const SORTS = ["finding", "process", "person", "due", "tasks"];

    const day = value => (value ? String(value).slice(0, 10) : "");
    const german = value => day(value).split("-").reverse().join(".");
    const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
    const daysText = count => (count === 1 ? "1 Tag" : `${count} Tage`);
    const sinceDays = count => (count === 1 ? "1 Tag" : `${count} Tagen`); // „seit 12 Tagen“

    // ---------- Zeilen ----------

    function buildRows(items) {
        return items.map(item => ({
            id: item.item_id, kind: "PROCESS", items: [item],
            process: item.payload?.process || {}, person: item.payload?.person || {}, tasks: item.payload?.tasks || [],
        }));
    }

    function primary(row) {
        return row.items[0];
    }

    // open: Pflicht und unentschieden · decided · clean: vorgeprüft
    function rowState(row) {
        const item = primary(row);
        if (item.decision_required && !item.decision) return "open";
        return item.decision ? "decided" : "clean";
    }

    function tone(row) {
        const state = rowState(row);
        if (state === "open") return "error";
        if (state === "decided") return primary(row).decision.value === "DEVIATION" ? "warning" : "success";
        return "";
    }

    function classOf(row) {
        if (primary(row).flag) return FLAGGED;
        return CLASSES[primary(row).finding_code] || CLEAN;
    }

    const superseded = row => row.process.cancellation?.kind === "SUPERSEDED";

    // ---------- Entzugsaufgaben ----------

    // Ergebnis je Aufgabe: ontime, late, overdue (zum Stichtag offen, Frist vorbei), open, cancelled, unknown (ohne Frist).
    function taskOutcome(task) {
        if (task.status === "CANCELLED") return "cancelled";
        if (OPEN_STATES.has(task.status)) return task.overdue_days > 0 ? "overdue" : "open";
        if (!task.due) return "unknown";
        return task.late_days > 0 ? "late" : "ontime";
    }

    // Kennzahlen der Aufgaben; done zählt erledigte, total ohne stornierte.
    function taskStats(row) {
        const stats = { total: 0, done: 0, late: 0, overdue: 0, open: 0, cancelled: 0, maxLate: 0, maxOverdue: 0, doneSince: 0 };
        row.tasks.forEach(task => {
            const outcome = taskOutcome(task);
            if (outcome === "cancelled") {
                stats.cancelled += 1;
                return;
            }
            stats.total += 1;
            if (!OPEN_STATES.has(task.status)) stats.done += 1;
            if (outcome === "late") stats.late += 1;
            if (outcome === "overdue") stats.overdue += 1;
            if (OPEN_STATES.has(task.status)) stats.open += 1;
            if (OPEN_STATES.has(task.status) && task.current?.status === "DONE") stats.doneSince += 1;
            stats.maxLate = Math.max(stats.maxLate, task.late_days || 0);
            stats.maxOverdue = Math.max(stats.maxOverdue, task.overdue_days || 0);
        });
        return stats;
    }

    // Kleine Kästchen je Aufgabe in der Zeile, in der Reihenfolge der Aufgaben.
    function pips(row) {
        return row.tasks.map(task => ({ id: task.id, outcome: taskOutcome(task) }));
    }

    // Anlage nach der Frist: der Prozess kam zu spät, nicht seine Umsetzung (Wunsch: SD-API liefert started_at).
    function retroactive(row) {
        const due = row.process.due;
        return Boolean(due && day(row.process.started_at) > due);
    }

    function daysBetween(from, to) {
        return Math.round((Date.parse(`${day(to)}T12:00:00Z`) - Date.parse(`${day(from)}T12:00:00Z`)) / 86400000);
    }

    // ---------- Verlauf einer Entzugsaufgabe (task_logs) ----------

    // Beschriftung wie im Verlauf der Aufgabenseite (tasks_board_detail.js), aus Sicht der Kontrolle.
    const LOG_LABELS = {
        CREATED: "Angelegt", UNBLOCKED: "Voraussetzung erfüllt", ASSIGNED: "Übernommen", RELEASED: "Freigegeben",
        COMPLETED: "Erledigt", COMMENTED: "Notiz", MAIL_SENT: "Per Mail beauftragt", BOT_DISPATCHED: "Automatisierung gestartet",
        CANCELED: "Storniert", RECLASSIFIED: "Umgestellt",
    };
    // Diese Kommentare wiederholen nur die Aktion.
    const SILENT_COMMENTS = { MAIL_SENT: "Mailbeauftragung versendet", BOT_DISPATCHED: "Integration gestartet" };

    function parseDetails(details) {
        if (details && typeof details === "object") return details;
        try {
            const value = JSON.parse(details);
            return value && typeof value === "object" ? value : null;
        } catch (_) {
            return null;
        }
    }

    // Einträge aus GET …/tasks/{id}/logs (Form wie /sofa/tasks/{id}/logs), dazu die Marken „Frist“ (Ende des Stichtags)
    // und „Stichtag der Kontrolle“ (Einfrieren). late: nach der Frist, after: nach dem Einfrieren (heutiger Stand).
    function taskTimeline(logs, task, frozenAt) {
        const entries = (logs || []).map(raw => {
            const action = String(raw?.action || "").toUpperCase();
            const details = parseDetails(raw?.details);
            const error = action === "BOT_RESPONSE" && String(details?.status || "").toUpperCase() === "ERROR";
            const label = action === "BOT_RESPONSE" ? (error ? "Automatisierung fehlgeschlagen" : "Automatisierung erfolgreich")
                : LOG_LABELS[action] || "Aktualisierung";
            return {
                kind: "entry", action, at: String(raw?.timestamp || ""), label, error,
                who: raw?.user_name || "", comment: SILENT_COMMENTS[action] === raw?.comment ? null : raw?.comment || null,
                mail: action === "MAIL_SENT" && details?.recipient ? { to: details.recipient, subject: details.subject || "" } : null,
            };
        }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        const frozen = frozenAt ? Date.parse(frozenAt) : null;
        const list = [];
        let dueShown = !task?.due;
        let freezeShown = !frozen;
        const dueMark = () => ({ kind: "due", label: `Frist ${german(task.due)}`, text: "Ende des Stichtags" });
        const freezeMark = () => ({ kind: "freeze", label: `Stichtag der Kontrolle ${german(frozenAt)}`, text: "danach: Stand heute" });
        entries.forEach(entry => {
            entry.late = Boolean(task?.due) && day(entry.at) > task.due;
            entry.after = frozen !== null && Date.parse(entry.at) > frozen;
            if (!dueShown && entry.late) {
                list.push(dueMark());
                dueShown = true;
            }
            if (!freezeShown && entry.after) {
                list.push(freezeMark());
                freezeShown = true;
            }
            list.push(entry);
        });
        if (!dueShown) list.push(dueMark());
        if (!freezeShown && OPEN_STATES.has(task?.status)) list.push(freezeMark());
        return list;
    }

    // ---------- Prüfpunkte: was die technische Vorprüfung festgestellt hat ----------

    // ok: true (erfüllt), false (Befund), null (Hinweis, kein Befund) · Reihenfolge wie die Prüfung.
    function checks(row) {
        const process = row.process;
        const stats = taskStats(row);
        const list = [];
        const cancelled = process.cancellation;
        if (cancelled?.kind === "SUPERSEDED") {
            const by = cancelled.superseded_by || {};
            list.push({ id: "process", ok: true, label: "Abgelöst", text: `durch ${by.label} #${by.id} am ${german(cancelled.at)}`, ref: by.id });
        } else if (cancelled) {
            list.push({ id: "process", ok: false, label: "Abgebrochen", text: `am ${german(cancelled.at)} von ${cancelled.by?.name || "–"}`, quote: cancelled.reason });
        }
        const unknown = row.tasks.some(task => !task.due && task.status !== "CANCELLED");
        list.push(unknown || !process.due
            ? { id: "due", ok: false, label: "Frist", text: "nicht ermittelbar (kein Meilenstein, kein Aktivierungstag)" }
            : { id: "due", ok: true, label: "Frist", text: `${process.due_label} ${german(process.due)}` });
        if (process.due && process.started_at) {
            const lead = daysBetween(process.started_at, process.due);
            list.push(lead < 0
                ? { id: "started", ok: null, label: "Angelegt", text: `${german(process.started_at)}, ${daysText(-lead)} nach der Frist` }
                : { id: "started", ok: true, label: "Angelegt", text: `${german(process.started_at)}, ${lead ? `${daysText(lead)} vor der Frist` : "am Tag der Frist"}` });
        }
        if (!cancelled) {
            list.push(stats.open
                ? { id: "done", ok: false, label: "Erledigt", text: `${stats.done} von ${stats.total}, ${plural(stats.open, "Entzug", "Entzüge")} zum Stichtag offen` }
                : { id: "done", ok: true, label: "Erledigt", text: `${stats.done} von ${stats.total} am ${german(process.ended_at)}` });
            if (!unknown && process.due) {
                list.push(stats.late || stats.overdue
                    ? { id: "ontime", ok: false, label: "Fristgerecht", text: [
                        stats.late ? `${stats.late} nach Fristende erledigt, bis ${daysText(stats.maxLate)}` : "",
                        stats.overdue ? `${stats.overdue} seit ${sinceDays(stats.maxOverdue)} überfällig` : "",
                    ].filter(Boolean).join(" · ") }
                    : { id: "ontime", ok: true, label: "Fristgerecht", text: "alle bis Ende des Stichtags" });
            }
        }
        return list;
    }

    // Der Befund in einem Satz.
    function findingText(row) {
        const item = primary(row);
        const stats = taskStats(row);
        switch (item.finding_code) {
        case "LATE": return `${stats.late} von ${stats.total} Entzügen nach Fristende erledigt, bis ${daysText(stats.maxLate)} verspätet`;
        case "OPEN_OVERDUE": return `${plural(stats.overdue, "Entzug", "Entzüge")} zum Stichtag seit ${sinceDays(stats.maxOverdue)} überfällig`;
        case "CANCELLED": return `Prozess abgebrochen, ${plural(stats.cancelled, "Entzug", "Entzüge")} storniert`;
        case "DUE_UNKNOWN": return "Frist der Entzüge nicht ermittelbar";
        default: return item.flag ? "Auffälligkeit" : "";
        }
    }

    function verdictOf(row) {
        if (superseded(row)) {
            const by = row.process.cancellation.superseded_by || {};
            return { tone: "success", title: "Vorgeprüft", text: `Abgelöst durch ${by.label} #${by.id}.` };
        }
        return { tone: "success", title: "Vorgeprüft", text: "Alle Entzüge fristgerecht erledigt." };
    }

    // ---------- Filter und Sortierung ----------

    function matchesQuick(row, quick) {
        const item = primary(row);
        switch (quick) {
        case "open": return rowState(row) === "open";
        case "findings": return Boolean(item.finding_code || item.flag);
        case "deviations": return item.decision?.value === "DEVIATION";
        case "clean": return !item.finding_code && !item.flag;
        case "carried": return Boolean(item.payload?.carried_over);
        case "assist": return Boolean(item.assist?.length);
        case "self": return Boolean(item.self_affected);
        default: return true;
        }
    }

    function haystack(row) {
        const process = row.process;
        const parts = [process.label, `#${process.id}`, process.initiator?.name, process.role?.name, row.person.name, row.person.pnr,
            ...row.tasks.flatMap(task => [task.resource?.name, task.resource?.system, task.backlog?.name, `#${task.id}`])];
        return parts.filter(Boolean).join(" ").toLowerCase();
    }

    function filterRows(rows, view) {
        const query = String(view.search || "").trim().toLowerCase();
        return rows.filter(row => matchesQuick(row, view.quick) && (!query || haystack(row).includes(query)));
    }

    function quickCounts(rows, view) {
        const query = String(view.search || "").trim().toLowerCase();
        const base = rows.filter(row => !query || haystack(row).includes(query));
        return Object.fromEntries(QUICK_FILTERS.map(filter => [filter.id, base.filter(row => matchesQuick(row, filter.id)).length]));
    }

    const STATE_RANK = { open: 0, decided: 1, clean: 2 };
    const LAST = "￿";

    function sortValue(row, key) {
        const stats = taskStats(row);
        switch (key) {
        case "process": return `${B.fold(row.process.label)}${String(row.process.id).padStart(8, "0")}`;
        case "person": return B.fold(row.person.last_name || row.person.name) || LAST;
        case "due": return row.process.due || LAST;
        // Am stärksten verspätete zuerst (aufsteigend sortiert: negativer Wert).
        case "tasks": return -(stats.maxOverdue * 1000 + stats.maxLate);
        default: return `${STATE_RANK[rowState(row)]}${classOf(row).order}`;
        }
    }

    function sortRows(rows, sort) {
        const key = SORTS.includes(sort?.key) ? sort.key : "finding";
        const dir = sort?.dir === "desc" ? -1 : 1;
        return [...rows].sort((a, b) => {
            const left = sortValue(a, key);
            const right = sortValue(b, key);
            const cmp = typeof left === "number" ? left - right : String(left).localeCompare(String(right), "de");
            return dir * cmp || String(a.process.due || "").localeCompare(String(b.process.due || "")) || a.id - b.id;
        });
    }

    // ---------- Bewerten ----------

    // Vorschlag aus der Vorprüfung: Anlage nach der Frist → spät gemeldet; offener Entzug inzwischen erledigt bzw. noch offen.
    function suggestion(row) {
        const code = primary(row).finding_code;
        const stats = taskStats(row);
        if (code === "LATE") return retroactive(row) ? "LATE_NOTICE" : "LATE_EXECUTION";
        if (code === "OPEN_OVERDUE") return stats.doneSince === stats.open ? "DONE_SINCE" : "STILL_OPEN";
        return null;
    }

    function optionsFor(row) {
        const code = primary(row).finding_code;
        if (primary(row).flag) return [{ id: "OTHER", label: "Maßnahme zur Auffälligkeit", side: null }];
        const suggested = suggestion(row);
        const options = (CATALOG[code] || []).map(id => ({ id, label: REMEDIES[id].label, side: REMEDIES[id].side, suggested: id === suggested }));
        options.push({ id: "OTHER", label: REMEDIES.OTHER.label, side: null });
        if (CONFIRMS[code]) options.push({ id: "CONFIRM", label: CONFIRMS[code], side: null, confirm: true });
        return options;
    }

    function statusFixed(option) {
        return option === "CONFIRM" || Boolean(REMEDIES[option]?.fixed);
    }

    function selectOption(form, option) {
        const status = REMEDIES[option]?.status;
        return { ...form, option, status: status || (option === form.option ? form.status : "") };
    }

    function formFrom(row) {
        return { ...B.formFrom(row), bulk: [] };
    }

    // Formular → Payload für PUT …/decision bzw. POST …/decisions/bulk (bulk: weitere item_ids).
    function buildDecision(form, row) {
        const comment = String(form.comment || "").trim();
        const ref = String(form.ref || "").trim();
        if (!form.option) return { error: "Maßnahme wählen" };
        if (!comment) return { error: "Kommentar fehlt" };
        if (comment.length > B.COMMENT_MAX) return { error: `Kommentar höchstens ${B.COMMENT_MAX} Zeichen` };
        if (ref.length > B.REF_MAX) return { error: `Beleg höchstens ${B.REF_MAX} Zeichen` };
        if (form.option === "CONFIRM") {
            if (!CONFIRMS[primary(row).finding_code]) return { error: "Maßnahme wählen" };
            return { payload: { decision: "CONFIRMED", remedy_status: null, remedy_action: null, remedy_ref: null, comment } };
        }
        if (!STATUS_LABELS[form.status]) return { error: "Behoben oder eingeleitet wählen" };
        return { payload: { decision: "DEVIATION", remedy_action: form.option, remedy_status: form.status, remedy_ref: ref || null, comment } };
    }

    // Weitere offene Positionen mit demselben Befund: dieselbe Bewertung lässt sich übernehmen (Dialog 23.11.2026).
    function bulkCandidates(row, rows) {
        const item = primary(row);
        if (!item.finding_code || item.flag || item.decision) return [];
        return rows.filter(other => other !== row && rowState(other) === "open" && !primary(other).flag
            && primary(other).finding_code === item.finding_code && primary(other).can_decide !== false);
    }

    // ---------- Kontakt ----------

    function contactPerson(row, target) {
        return target === "initiator" ? row.process.initiator : row.person;
    }

    function rowTasks(row) {
        return row.tasks;
    }

    // Mitwirkung je übrigem Prüfer, der Auslöser (Rückfrage zur Meldung), die Person (nur aktiv, nicht der Prüfer),
    // Bearbeiter bzw. Backlog je offener Entzugsaufgabe.
    function contacts(row, pool, meId) {
        const asked = new Set((primary(row).assist || []).map(entry => entry.to.id));
        const options = pool.map(person => ({ id: `assist:${person.id}`, label: `Mitwirkung: ${person.name}${asked.has(person.id) ? " (angefragt)" : ""}` }));
        const initiator = row.process.initiator;
        if (initiator && initiator.is_active !== false && initiator.id !== meId) {
            options.push({ id: "initiator", label: `${initiator.name} anschreiben (Auslöser)` });
        }
        const person = row.person;
        if (person && person.is_active !== false && person.id !== meId && person.id !== initiator?.id) {
            options.push({ id: "person", label: `${person.name} anschreiben` });
        }
        row.tasks.filter(task => OPEN_STATES.has(task.current?.status || task.status)).forEach(task => {
            const target = task.assignee ? task.assignee.name : `Backlog ${task.backlog?.name}`;
            options.push({ id: `task:${task.id}`, label: `${target} erinnern · Aufgabe #${task.id}` });
        });
        return options;
    }

    function compose(kind, args) {
        const { run, me, row } = args;
        const process = row?.process || {};
        if (kind === "person") {
            return { subject: `Rückfrage: ${process.label} #${process.id}`, block: `${me.name} bittet um Rückmeldung zum ${process.label} #${process.id} (Kontrolle ${run.display_id}).`, link: "", limit: B.MESSAGE_MAX };
        }
        if (kind === "task-new") {
            const block = `Anlass: Kontrolle ${run.display_id} (Entzüge), Prozess #${process.id}.`;
            return { subject: "", block, link: "", limit: B.TASK_NOTE_MAX - block.length - 1 };
        }
        return B.compose(kind, args);
    }

    // ---------- Fortschritt ----------

    const PROGRESS = [
        { id: "auto", label: "Vorgeprüft" },
        { id: "ok", label: "Kein Missstand" },
        { id: "resolved", label: "Behoben" },
        { id: "initiated", label: "Eingeleitet" },
        { id: "open", label: "Offen" },
    ];

    function progressOf(row) {
        const state = rowState(row);
        if (state === "decided") return B.outcomeOf(primary(row).decision).id;
        return state === "open" ? "open" : "auto";
    }

    function progress(rows, view) {
        const active = Boolean(view?.quick || String(view?.search || "").trim());
        const shown = new Set(active ? filterRows(rows, view) : []);
        const parts = PROGRESS.map(part => ({ ...part, count: 0, lit: 0 }));
        rows.forEach(row => {
            const part = parts.find(entry => entry.id === progressOf(row));
            part.count += 1;
            if (shown.has(row)) part.lit += 1;
        });
        const open = parts.find(part => part.id === "open").count;
        return { total: rows.length, done: rows.length - open, active, parts: parts.filter(part => part.count) };
    }

    // Abschluss: dazu die vorgeprüften Positionen, die mit dem Abschluss als bestätigt gelten.
    function summary(rows) {
        return { ...B.summary(rows), clean: rows.filter(row => rowState(row) === "clean").length };
    }

    return {
        CLASSES, REMEDIES, CATALOG, CONFIRMS, SIDE_LABELS, STEP_LABELS, STATUS_LABELS, QUICK_LABELS, QUICK_FILTERS, SORTS, FLAGGED, AUTO_LABEL, CLASSIFIES,
        COMMENT_MAX: B.COMMENT_MAX, REF_MAX: B.REF_MAX, FLAG_MAX: B.FLAG_MAX, MESSAGE_MAX: B.MESSAGE_MAX, TASK_NOTE_MAX: B.TASK_NOTE_MAX,
        outcomeOf: B.outcomeOf, decisionLabel: B.decisionLabel, taskAccess: B.taskAccess, initials: B.initials,
        buildRows, primary, rowState, tone, classOf, taskOutcome, taskStats, pips, taskTimeline, retroactive, checks, findingText, verdictOf,
        filterRows, quickCounts, sortRows, suggestion, optionsFor, statusFixed, selectOption, formFrom, buildDecision,
        bulkCandidates, contactPerson, rowTasks, contacts, compose, PROGRESS, progressOf, progress, summary,
    };
}));
