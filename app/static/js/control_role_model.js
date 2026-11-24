(function (root, factory) {
    // Logik der Rollenkontrolle ohne DOM; im Browser über window, im Node-Test über require(). Allgemeines
    // (Nachrichten, Aufgaben-Sichtbarkeit, Formular) kommt aus control_run_model.js.
    const base = typeof module === "object" && module.exports ? require("./control_run_model.js") : root.ControlRunModel;
    const model = factory(base);
    if (typeof module === "object" && module.exports) {
        module.exports = model;
    }
    if (root) {
        root.ControlRoleModel = model;
    }
}(typeof window !== "undefined" ? window : globalThis, function (B) {
    "use strict";

    // Befunde der Rollenkontrolle (SD-API-Plan 6.1, Backend-Request 14). Ohne Befund ist eine Zuweisung trotzdem Pflicht:
    // Sie wird bestätigt (Rezertifizierung, O5), einzeln oder als Auswahl.
    const CLASSES = {
        REVOCATION_OVERDUE: { label: "Entzug überfällig", order: 0 },
        INACTIVE_PERSON: { label: "Person ausgetreten", order: 1 },
        TEMPORARY_EXPIRED: { label: "Ablauf überschritten", order: 2 },
        PACKAGE_NOT_APPLIED: { label: "Paketänderung nicht umgesetzt", order: 3 },
        SELF_INITIATED: { label: "Selbst vergeben", order: 4 },
    };
    // Stand einer Paketänderung bei einer Zuweisung (Paket-Neubewertung, Backend-Request 14.7).
    const ROLLOUT_LABELS = { DONE: "umgesetzt", OPEN: "Nachzug läuft", SKIPPED: "übersprungen", MISSING: "fehlt", WITH_ROLE: "mit der Zuweisung" };
    // Gründe, aus denen die Neubewertung eine Person übersprungen hat (wie role_reevaluation.js).
    const SKIP_REASONS = { offboarding_unlocked: "Offboarding läuft", role_requested: "Rolle noch beantragt",
        role_removal_planned: "Rollenentzug geplant", in_process: "in offenem Prozess" };
    const FLAGGED = { label: "Auffälligkeit", order: 4 };
    const CLEAN = { label: "Unauffällig", order: 9 };
    const AUTO_LABEL = "Bestätigt";
    const STATUS_LABELS = B.STATUS_LABELS;
    const ROLE_STATUS = { ACTIVE: "Aktiv", REQUESTED: "Beantragt", REVOCATION_REQUESTED: "Entzug angefragt", REVOKED: "Entzogen" };
    const RESOURCE_TYPES = { ACC: "Konto", PERM: "Recht", GROUP: "Gruppe", SKILL: "Skill" };
    const PROVISIONING = { BOT: "automatisch", MANUAL: "manuell" };
    const PRIMARY_HINT = "Korrektur über Abteilungswechsel oder Offboarding";

    // Maßnahmen (remedy_action). Hauptrollen werden nicht einfach entzogen (6.1), deshalb je Befund zwei Kataloge.
    const REMEDIES = {
        REVOKE_ROLE: { label: "Rollenentzug", status: "INITIATED", quick: "revoke" },
        ROLE_CHANGE: { label: "Abteilungswechsel", status: "INITIATED", quick: "change" },
        OFFBOARDING: { label: "Offboarding", status: "INITIATED", quick: "offboarding" },
        EXTEND: { label: "Ablauf verlängert", status: "RESOLVED", quick: "temporary" },
        DONE_SINCE: { label: "Inzwischen entzogen", status: "RESOLVED", fixed: true },
        STILL_OPEN: { label: "Entzug weiter offen", status: "INITIATED", fixed: true },
        REVOCATION_WITHDRAWN: { label: "Entzug zurückgenommen", status: "RESOLVED", fixed: true },
        PACKAGE_CHANGE: { label: "Paketänderung", status: "INITIATED" },
        REEVALUATE: { label: "Nachzug beauftragt", status: "INITIATED" },
        APPLIED_SINCE: { label: "Inzwischen umgesetzt", status: "RESOLVED", fixed: true },
        OTHER: { label: "Sonstige", status: null },
    };
    // [sonst, Hauptrolle]; FLAG: Auffälligkeit an einer unauffälligen Zuweisung, FLAG_CONTENT: am Rolleninhalt.
    const CATALOG = {
        INACTIVE_PERSON: [["REVOKE_ROLE", "OFFBOARDING"], ["OFFBOARDING"]],
        TEMPORARY_EXPIRED: [["REVOKE_ROLE", "EXTEND"], ["EXTEND"]],
        REVOCATION_OVERDUE: [["DONE_SINCE", "STILL_OPEN", "REVOCATION_WITHDRAWN"], ["DONE_SINCE", "STILL_OPEN", "REVOCATION_WITHDRAWN"]],
        SELF_INITIATED: [["REVOKE_ROLE"], ["ROLE_CHANGE"]],
        PACKAGE_NOT_APPLIED: [["REEVALUATE", "APPLIED_SINCE"], ["REEVALUATE", "APPLIED_SINCE"]],
        FLAG: [["REVOKE_ROLE"], ["ROLE_CHANGE", "OFFBOARDING"]],
        FLAG_CONTENT: [["PACKAGE_CHANGE"], ["PACKAGE_CHANGE"]],
    };
    // „Kein Missstand“ nur, wo ein harmloser Grund typisch ist.
    const CONFIRMS = { SELF_INITIATED: "Vergabe abgestimmt" };
    const STEP_LABELS = { choose: "Maßnahme wählen", change: "Maßnahme wechseln", status: "Stand", comment: "Kommentar", reason: "Begründung" };
    const SIDE_LABELS = {};
    const QUICK_LABELS = { ...B.QUICK_LABELS, change: "Abteilungswechsel", offboarding: "Offboarding", temporary: "Temporäre Rolle" };
    const OPEN_TASK = new Set(["OPEN", "IN_PROGRESS"]);

    const QUICK_FILTERS = [
        { id: "open", label: "Offen", className: "is-warning" },
        { id: "findings", label: "Befunde" },
        { id: "added", label: "Neu" },
        { id: "removed", label: "Entzogen" },
        { id: "package", label: "Paket", optional: true },
        { id: "alt", label: "Vertretung", optional: true },
        { id: "self", label: "Eigene", optional: true },
        { id: "assist", label: "Angefragt", optional: true },
    ];
    const SORTS = ["finding", "person", "primary", "status"];

    const day = value => (value ? String(value).slice(0, 10) : "");
    const german = value => day(value).split("-").reverse().join(".");

    // ---------- Zeilen ----------

    // Eine Zeile je Zuweisung und eine für den Rolleninhalt; Prozesse hängen an der Zuweisung, auf die sie wirkten.
    function buildRows(items) {
        const byKey = new Map();
        const rows = [];
        items.forEach(item => {
            if (item.item_kind === "PROCESS") return;
            const row = { id: item.item_id, kind: item.item_kind, items: [item], payload: item.payload || {},
                person: item.payload?.person || null, processes: [] };
            byKey.set(item.item_key, row);
            rows.push(row);
        });
        items.filter(item => item.item_kind === "PROCESS").forEach(item => {
            byKey.get(item.payload?.assignment_key)?.processes.push(item);
        });
        rows.forEach(row => row.processes.sort((a, b) => String(a.payload.process.started_at).localeCompare(String(b.payload.process.started_at))));
        return rows;
    }

    function primary(row) {
        return row.items[0];
    }

    const isContent = row => row.kind === "CONTENT";
    const contentRow = rows => rows.find(isContent) || null;
    const assignmentRows = rows => rows.filter(row => row.kind === "ASSIGNMENT");

    // open: Befund oder Auffälligkeit, unentschieden · pending: unauffällig, zu bestätigen · blocked: eigene Position (E2)
    // · decided · info: Entzug läuft, ohne Pflicht · removed: im Zeitraum entzogen.
    function rowState(row) {
        const item = primary(row);
        if (item.decision) return "decided";
        if (!item.decision_required) return row.payload.status === "REVOKED" ? "removed" : "info";
        if (!item.can_decide && (item.self_affected || item.alt_reviewer_role)) return "blocked";
        return item.finding_code || item.flag ? "open" : "pending";
    }

    // Zeilen, die der Prüfer jetzt beanstanden darf (⚠ Auffälligkeit erfassen).
    function flaggable(row) {
        return rowState(row) === "pending" && primary(row).can_decide !== false;
    }

    // Bestätigen über die Auswahl: unauffällig, offen und für mich entscheidbar.
    function selectable(row) {
        return row.kind === "ASSIGNMENT" && rowState(row) === "pending" && Boolean(primary(row).can_decide);
    }

    function tone(row) {
        const state = rowState(row);
        if (state === "open") return "error";
        if (state === "decided") return primary(row).decision.value === "DEVIATION" ? "warning" : "success";
        return state === "info" ? "info" : "";
    }

    function classOf(row) {
        if (primary(row).flag) return FLAGGED;
        return CLASSES[primary(row).finding_code] || CLEAN;
    }

    const changeOf = row => row.payload.change || null; // ADDED | REMOVED

    // Paketänderungen im Zeitraum bei dieser Zuweisung; pending: nicht (vollständig) umgesetzt.
    const rolloutOf = row => row.payload?.package_rollout || [];
    const rolloutPending = row => rolloutOf(row).filter(entry => ["OPEN", "SKIPPED", "MISSING"].includes(entry.state));

    function rolloutText(entry) {
        const resource = `${entry.action === "ADDED" ? "+" : "−"} ${entry.resource.name}`;
        const reason = entry.skip_reason ? ` (${SKIP_REASONS[entry.skip_reason] || entry.skip_reason})` : "";
        const missing = entry.action === "ADDED" ? "nicht vergeben" : "nicht entzogen";
        return `${resource}: ${entry.state === "MISSING" ? missing : ROLLOUT_LABELS[entry.state]}${reason}`;
    }

    // ---------- Prozesse (Karten neben der Tabelle) ----------

    // Wirkung eines Prozesses auf die Rolle: letzter Statusübergang im Zeitraum, sonst ein geplantes Ereignis.
    function effectOf(processItem) {
        const payload = processItem.payload || {};
        const process = payload.process || {};
        const last = (payload.effects || []).at(-1);
        const training = payload.event?.kind === "TRAINING" ? ` · Schulung ${german(payload.event.at)}` : "";
        if (process.type === "ROLLBACK") return { kind: "rollback", text: "Entzug zurückgenommen", at: last?.at || process.started_at };
        if (process.status === "CANCELLED") return { kind: "cancel", text: "abgebrochen", at: process.cancellation?.at || process.ended_at };
        if (!last) return { kind: "plan", text: `geplant${training}`, at: process.started_at };
        const text = {
            ACTIVE: last.from === "REQUESTED" ? "aktiviert" : "vergeben",
            REQUESTED: `beantragt${training}`,
            REVOCATION_REQUESTED: "Entzug angefragt",
            REVOKED: "entzogen",
        }[last.to] || last.to;
        const kind = { ACTIVE: "add", REQUESTED: "request", REVOCATION_REQUESTED: "revoke", REVOKED: "remove" }[last.to] || "plan";
        return { kind, text: last.to === "ACTIVE" && last.from === "REQUESTED" ? `aktiviert${training}` : text, at: last.at };
    }

    // Karten in Reihenfolge der Zeilen: je Prozess die Zeile, auf die er zeigt (anchor), oder keine.
    function processCards(items, rows) {
        const anchors = new Map(rows.map(row => [primary(row).item_key, row.id]));
        return items.filter(item => item.item_kind === "PROCESS").map(item => {
            const process = item.payload.process || {};
            const person = item.payload.person || {};
            return {
                id: item.item_id, item, process, person, anchor: anchors.get(item.payload.assignment_key) ?? null,
                effect: effectOf(item), self: Boolean(process.initiator && process.initiator.id === person.id),
            };
        });
    }

    // ---------- Texte ----------

    function findingText(row) {
        const item = primary(row);
        const payload = row.payload;
        switch (item.finding_code) {
        case "INACTIVE_PERSON": return `Person ausgetreten am ${german(payload.person?.exit_date)}, Rolle noch aktiv`;
        case "TEMPORARY_EXPIRED": return `Ablauf ${german(payload.valid_until)} überschritten, Rolle noch aktiv`;
        case "REVOCATION_OVERDUE": return `Entzug fällig ${german(payload.revocation_due)}, zum Stichtag nicht erledigt`;
        case "PACKAGE_NOT_APPLIED": {
            const missing = rolloutOf(row).filter(entry => entry.state === "MISSING");
            return missing.map(entry => `${entry.resource.name} ${entry.action === "ADDED" ? "nicht vergeben" : "nicht entzogen"} (Paketänderung ${german(entry.changed_at)})`).join(" · ");
        }
        case "SELF_INITIATED": {
            const own = row.processes.find(entry => entry.payload.process.initiator?.id === payload.person?.id);
            return own ? `${own.payload.process.label} #${own.payload.process.id} für sich selbst ausgelöst` : "Selbst ausgelöst";
        }
        default: return item.flag ? "Auffälligkeit" : "";
        }
    }

    // Wer eine gesperrte Position entscheidet (E2): Prüfer außer mir, der Person und den Auslösern ihrer Prozesse.
    function deciders(row, run) {
        const excluded = new Set([run?.me, row.person?.id, ...row.processes.map(entry => entry.payload.process.initiator?.id)]);
        return (run?.reviewer_role?.holders || []).filter(person => !excluded.has(person.id));
    }

    // Einordnung ohne Bewertung; run für die Namen der Entscheider bei gesperrten Positionen (E2).
    function verdictOf(row, run) {
        const state = rowState(row);
        const payload = row.payload;
        if (state === "blocked") {
            const alt = primary(row).alt_reviewer_role;
            if (alt) {
                const holders = (run?.alt_reviewer_role?.holders || []).map(person => person.name).join(", ");
                return { tone: "muted", title: classOf(row).label, text: `Eigene Position: entscheidet ${alt.name}${holders ? ` (${holders})` : ""}` };
            }
            const others = deciders(row, run).map(person => person.name);
            return { tone: "muted", title: classOf(row).label, text: `Eigene Position: entscheiden ${others.join(", ") || "andere Prüfer"}` };
        }
        if (state === "info") return { tone: "info", title: "Entzug läuft", text: `Entzug angefragt, fällig ${german(payload.revocation_due)}` };
        if (state === "removed") return { tone: "muted", title: "Entzogen", text: `Im Zeitraum entzogen am ${german(payload.revoked_at)}` };
        if (state === "pending") return { tone: "neutral", title: CLEAN.label, text: "Noch nicht bestätigt" };
        return { tone: "error", title: classOf(row).label, text: "Noch nicht bewertet" };
    }

    function statusText(row) {
        const payload = row.payload;
        switch (payload.status) {
        case "REVOKED": return `entzogen ${german(payload.revoked_at)}`;
        case "REVOCATION_REQUESTED": return `fällig ${german(payload.revocation_due)}`;
        default: return [`seit ${german(payload.assigned_at)}`, payload.valid_until ? `bis ${german(payload.valid_until)}` : ""].filter(Boolean).join(" · ");
        }
    }

    // ---------- Filter und Sortierung ----------

    function matchesQuick(row, quick) {
        const item = primary(row);
        switch (quick) {
        case "open": return ["open", "pending"].includes(rowState(row)) && item.can_decide !== false;
        case "findings": return Boolean(item.finding_code || item.flag);
        case "added": return changeOf(row) === "ADDED";
        case "removed": return changeOf(row) === "REMOVED";
        case "package": return rolloutPending(row).length > 0;
        case "alt": return Boolean(item.alt_reviewer_role);
        case "self": return Boolean(item.self_affected);
        case "assist": return Boolean(item.assist?.length);
        default: return true;
        }
    }

    function haystack(row) {
        const person = row.person || {};
        const parts = [person.name, person.pnr, person.primary_role, person.team, ROLE_STATUS[row.payload.status],
            ...row.processes.flatMap(entry => [entry.payload.process.label, `#${entry.payload.process.id}`, entry.payload.process.initiator?.name])];
        return parts.filter(Boolean).join(" ").toLowerCase();
    }

    // Filter und Zähler gelten für die Zuweisungen; der Rolleninhalt steht in der Leiste.
    function filterRows(rows, view) {
        const query = String(view.search || "").trim().toLowerCase();
        return assignmentRows(rows).filter(row => matchesQuick(row, view.quick) && (!query || haystack(row).includes(query)));
    }

    function quickCounts(rows, view) {
        const query = String(view.search || "").trim().toLowerCase();
        const shown = assignmentRows(rows).filter(row => !query || haystack(row).includes(query));
        return Object.fromEntries(QUICK_FILTERS.map(filter => [filter.id, shown.filter(row => matchesQuick(row, filter.id)).length]));
    }

    const STATE_RANK = { open: 0, pending: 1, blocked: 2, decided: 3, info: 4, removed: 5 };
    const LAST = "￿";

    function sortValue(row, key) {
        const person = row.person || {};
        switch (key) {
        case "person": return B.fold(person.last_name || person.name) || LAST;
        case "primary": return `${B.fold(person.primary_role)} ${B.fold(person.team)}`;
        case "status": return `${row.payload.status === "REVOKED" ? 1 : 0}${day(row.payload.assigned_at)}`;
        default: return `${STATE_RANK[rowState(row)]}${classOf(row).order}${changeOf(row) === "ADDED" ? 0 : 1}`;
        }
    }

    function sortRows(rows, sort) {
        const key = SORTS.includes(sort?.key) ? sort.key : "finding";
        const dir = sort?.dir === "desc" ? -1 : 1;
        return [...rows].sort((a, b) => dir * String(sortValue(a, key)).localeCompare(String(sortValue(b, key)), "de")
            || B.fold(a.person?.last_name).localeCompare(B.fold(b.person?.last_name), "de") || a.id - b.id);
    }

    // ---------- Bewerten ----------

    const primaryRole = run => run?.evidence?.role?.type === "PRIMARY";

    // Vorschlag bei überfälligem Entzug: heute erledigt → inzwischen entzogen, sonst weiter offen. Paket nicht
    // umgesetzt: Nachzug beauftragen, außer die fehlenden Aufgaben sind heute erledigt.
    function suggestion(row) {
        if (primary(row).finding_code === "PACKAGE_NOT_APPLIED") {
            const missing = rolloutOf(row).filter(entry => entry.state === "MISSING");
            return missing.every(entry => entry.task?.current?.status === "DONE") ? "APPLIED_SINCE" : "REEVALUATE";
        }
        if (primary(row).finding_code !== "REVOCATION_OVERDUE") return null;
        return row.payload.task?.current?.status === "DONE" ? "DONE_SINCE" : "STILL_OPEN";
    }

    function catalogKey(row) {
        const item = primary(row);
        if (item.flag) return isContent(row) ? "FLAG_CONTENT" : "FLAG";
        return item.finding_code;
    }

    // Optionen der Zeile; rows wird wie in der Systemkontrolle übergeben, run entscheidet Hauptrolle oder nicht.
    function optionsFor(row, rows, run) {
        const code = primary(row).finding_code;
        const ids = (CATALOG[catalogKey(row)] || [[], []])[primaryRole(run) ? 1 : 0];
        const suggested = suggestion(row);
        const options = ids.map(id => ({ id, label: REMEDIES[id].label, side: null, suggested: id === suggested }));
        options.push({ id: "OTHER", label: REMEDIES.OTHER.label, side: null });
        if (CONFIRMS[code] && !primary(row).flag) options.push({ id: "CONFIRM", label: CONFIRMS[code], side: null, confirm: true });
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
        return B.formFrom(row);
    }

    function buildDecision(form, row) {
        const comment = String(form.comment || "").trim();
        const ref = String(form.ref || "").trim();
        if (!form.option) return { error: "Maßnahme wählen" };
        if (!comment) return { error: form.option === "CONFIRM" ? "Begründung fehlt" : "Kommentar fehlt" };
        if (comment.length > B.COMMENT_MAX) return { error: `Kommentar höchstens ${B.COMMENT_MAX} Zeichen` };
        if (ref.length > B.REF_MAX) return { error: `Beleg höchstens ${B.REF_MAX} Zeichen` };
        if (form.option === "CONFIRM") {
            if (!CONFIRMS[primary(row).finding_code]) return { error: "Maßnahme wählen" };
            return { payload: { decision: "CONFIRMED", remedy_status: null, remedy_action: null, remedy_ref: null, comment } };
        }
        if (!STATUS_LABELS[form.status]) return { error: "Behoben oder eingeleitet wählen" };
        return { payload: { decision: "DEVIATION", remedy_action: form.option, remedy_status: form.status, remedy_ref: ref || null, comment } };
    }

    // Bestätigt (unauffällig) heißt hier nicht „Kein Missstand“, sondern: Zuweisung bzw. Inhalt rezertifiziert.
    function outcomeOf(decision, row) {
        if (decision?.value === "CONFIRMED" && row && !primary(row).finding_code) return { id: "ok", label: "Bestätigt" };
        return B.outcomeOf(decision);
    }

    function decisionLabel(decision, row) {
        return outcomeOf(decision, row)?.label || "";
    }

    // Gleiche Bewertung für weitere offene Positionen mit demselben Befund (wie U27), z. B. nach einer Neubewertung,
    // die mehrere Bestandsinhaber ausgelassen hat.
    function bulkCandidates(row, rows) {
        const item = primary(row);
        if (!item.finding_code || item.flag || item.decision) return [];
        return rows.filter(other => other !== row && rowState(other) === "open" && !primary(other).flag
            && primary(other).finding_code === item.finding_code && primary(other).can_decide !== false);
    }

    // ---------- Kontakt ----------

    function contactPerson(row) {
        return row.person;
    }

    function rowTasks(row) {
        return row.payload.task ? [row.payload.task] : [];
    }

    // Mitwirkung (bei E2-Positionen auch die Vertretung, pool kommt vom Fenster), die Person, die offene Entzugsaufgabe.
    function contacts(row, pool, meId) {
        const asked = new Set((primary(row).assist || []).map(entry => entry.to.id));
        const options = pool.map(person => ({ id: `assist:${person.id}`, label: `Mitwirkung: ${person.name}${asked.has(person.id) ? " (angefragt)" : ""}` }));
        const person = row.person;
        if (person && person.is_active !== false && person.id !== meId) options.push({ id: "person", label: `${person.name} anschreiben` });
        const task = row.payload.task;
        if (task && OPEN_TASK.has(task.current?.status || task.status)) {
            const target = task.assignee ? task.assignee.name : `Backlog ${task.backlog?.name}`;
            options.push({ id: `task:${task.id}`, label: `${target} erinnern · Aufgabe #${task.id}` });
        }
        return options;
    }

    function compose(kind, args) {
        const { run, me, row } = args;
        const role = run.subject?.name || "";
        if (kind === "person") {
            return { subject: `Rückfrage zu deiner Rolle: ${role}`, block: `${me.name} bittet um Rückmeldung zu deiner Rolle ${role} (Kontrolle ${run.display_id}).`, link: "", limit: B.MESSAGE_MAX };
        }
        if (kind === "task-new") {
            const block = `Anlass: Kontrolle ${run.display_id} (Rolle ${role}), Position ${row?.person?.name || "Rolleninhalt"}.`;
            return { subject: "", block, link: "", limit: B.TASK_NOTE_MAX - block.length - 1 };
        }
        return B.compose(kind, args);
    }

    // ---------- Fortschritt ----------

    const PROGRESS = [
        { id: "ok", label: "Bestätigt" },
        { id: "resolved", label: "Behoben" },
        { id: "initiated", label: "Eingeleitet" },
        { id: "info", label: "Ohne Pflicht" },
        { id: "blocked", label: "Bei anderen" },
        { id: "open", label: "Offen" },
    ];

    function progressOf(row) {
        const state = rowState(row);
        if (state === "decided") return outcomeOf(primary(row).decision, row).id;
        if (state === "info" || state === "removed") return "info";
        return state === "blocked" ? "blocked" : "open";
    }

    // Alle Positionen samt Rolleninhalt; erledigt ist, was nicht offen ist und nicht bei anderen liegt.
    function progress(rows, view) {
        const active = Boolean(view?.quick || String(view?.search || "").trim());
        const shown = new Set(active ? filterRows(rows, view) : []);
        const parts = PROGRESS.map(part => ({ ...part, count: 0, lit: 0 }));
        rows.forEach(row => {
            const part = parts.find(entry => entry.id === progressOf(row));
            part.count += 1;
            if (shown.has(row)) part.lit += 1;
        });
        const waiting = parts.find(part => part.id === "open").count + parts.find(part => part.id === "blocked").count;
        return { total: rows.length, done: rows.length - waiting, active, parts: parts.filter(part => part.count) };
    }

    function summary(rows) {
        const sum = B.summary(rows);
        const confirmed = rows.filter(row => primary(row).decision?.value === "CONFIRMED" && !primary(row).finding_code);
        return { ...sum, confirmed: confirmed.length, content: contentRow(rows) };
    }

    // ---------- Rolleninhalt ----------

    // Paket nach System gruppiert; Ressourcen, die im Zeitraum dazukamen, tragen added, entfernte stehen am Ende.
    function packageGroups(payload) {
        const changes = payload?.changes || [];
        const added = new Set(changes.filter(change => change.action === "ADDED").map(change => change.resource.id));
        const groups = new Map();
        (payload?.package || []).forEach(resource => {
            const list = groups.get(resource.system) || [];
            list.push({ ...resource, added: added.has(resource.id), removed: false });
            groups.set(resource.system, list);
        });
        changes.filter(change => change.action === "REMOVED").forEach(change => {
            const list = groups.get(change.resource.system) || [];
            list.push({ ...change.resource, inherited_from: change.role.id === payload.role.id ? null : change.role, added: false, removed: true });
            groups.set(change.resource.system, list);
        });
        return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "de")).map(([system, list]) => ({ system, resources: list }));
    }

    return {
        CLASSES, REMEDIES, CATALOG, CONFIRMS, SIDE_LABELS, STEP_LABELS, STATUS_LABELS, QUICK_LABELS, QUICK_FILTERS, SORTS, FLAGGED, AUTO_LABEL,
        ROLE_STATUS, RESOURCE_TYPES, PROVISIONING, PRIMARY_HINT, ROLLOUT_LABELS, SKIP_REASONS,
        COMMENT_MAX: B.COMMENT_MAX, REF_MAX: B.REF_MAX, FLAG_MAX: B.FLAG_MAX, MESSAGE_MAX: B.MESSAGE_MAX, TASK_NOTE_MAX: B.TASK_NOTE_MAX,
        taskAccess: B.taskAccess, initials: B.initials, fold: B.fold,
        deciders, buildRows, primary, isContent, contentRow, assignmentRows, rowState, flaggable, selectable, tone, classOf, changeOf,
        effectOf, processCards, findingText, verdictOf, statusText, filterRows, quickCounts, sortRows,
        rolloutOf, rolloutPending, rolloutText, bulkCandidates, suggestion, optionsFor, statusFixed, selectOption, formFrom, buildDecision, outcomeOf, decisionLabel,
        contactPerson, rowTasks, contacts, compose, PROGRESS, progressOf, progress, summary, packageGroups,
    };
}));
