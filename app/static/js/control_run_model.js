(function (root, factory) {
    // Logik des Kontrollfensters ohne DOM; im Browser über window, im Node-Test über require().
    const model = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = model;
    }
    if (root) {
        root.ControlRunModel = model;
    }
}(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    // Befundklassen der Systemkontrolle (6.3). sign: Zeichen in der Diff-Spalte, gap: Text der leeren Hälfte.
    const CLASSES = {
        NOT_IN_SOFA: { label: "Nur in Liste", sign: "−", gap: "Kein Konto in SOFA", order: 0 },
        MISSING_IN_SYSTEM: { label: "Nur in SOFA", sign: "+", gap: "Nicht in der Liste", order: 1 },
        REVOKED_IN_SOFA: { label: "In SOFA entzogen", sign: "≠", order: 2 },
        REVOCATION_PENDING: { label: "Entzug angefragt", sign: "≠", order: 3 },
        UNCOVERED: { label: "Ohne Rolle", sign: "!", order: 4 },
        REQUESTED_IN_SOFA: { label: "Beantragt", sign: "+", gap: "Noch nicht in der Liste", order: 5 },
    };
    const CLEAN = { label: "Unauffällig", sign: "=", order: 9 };
    const AUTO_LABEL = "Abgeglichen"; // Statussymbol unauffälliger Zeilen
    const HINT = { label: "Name weicht ab", sign: "~", order: 8 };
    const MATCHED = { label: "Zugeordnet", sign: "⇄", order: 7 };
    const FLAGGED = { label: "Auffälligkeit", sign: "!", order: 6 };

    // Beschriftung der Codes (remedy_action): Seite des Fehlers, vorbelegter Status, Schnellzugriff in SOFA. Welche Codes
    // je Befund erlaubt sind und welcher Status fest ist, liefert der Server als run.catalog (finales Konzept 3.2).
    const REMEDIES = {
        GRANT_IN_SOFA: { label: "Zugang in SOFA nachtragen", side: "SOFA", status: "INITIATED", quick: "skill" },
        DELETE_IN_SYSTEM: { label: "Löschung im System beauftragt", side: "SYSTEM", status: "INITIATED" },
        REGRANT_IN_SOFA: { label: "Zugang in SOFA wieder vergeben", side: "SOFA", status: "INITIATED", quick: "skill" },
        DELETION_DONE: { label: "Löschung erledigt", side: "SYSTEM", status: "RESOLVED" },
        DELETION_PENDING: { label: "Löschung noch offen", side: "SYSTEM", status: "INITIATED" },
        REVOCATION_WITHDRAWN: { label: "Entzug zurückgenommen", side: "SOFA", status: "RESOLVED" },
        REVOKE_IN_SOFA: { label: "Zugang in SOFA entzogen", side: "SOFA", status: "INITIATED", quick: "revoke" },
        CREATE_IN_SYSTEM: { label: "Konto im System anlegen lassen", side: "SYSTEM", status: "INITIATED" },
        GRANT_ROLE: { label: "Deckende Rolle vergeben", side: "SOFA", status: "INITIATED", quick: "skill" },
        IDENT_SOFA: { label: "Kennung in SOFA korrigiert", side: "SOFA", status: "RESOLVED" },
        IDENT_SYSTEM: { label: "Kennung im System korrigieren lassen", side: "SYSTEM", status: "INITIATED" },
        OTHER: { label: "Sonstige", side: null, status: null },
    };
    // Beschriftung von „Kein Missstand“ (CONFIRMED) je Befund; ob es erlaubt ist, sagt run.catalog (confirm).
    const CONFIRMS = {
        NOT_IN_SOFA: "Funktionskonto, kein Personenkonto",
        REVOKED_IN_SOFA: "Im System gesperrt",
    };
    const MATCH_REMEDIES = ["IDENT_SOFA", "IDENT_SYSTEM"];
    // Beschriftung der zwei Schritte im Editor: hier ist die Wahl schon die Maßnahme, darunter ihr Stand.
    const STEP_LABELS = { choose: "Maßnahme wählen", change: "Maßnahme wechseln", status: "Stand", comment: "Kommentar", reason: "Kommentar" };
    const SIDE_LABELS = { SOFA: "SOFA", SYSTEM: "System" };
    const STATUS_LABELS = { RESOLVED: "behoben", INITIATED: "eingeleitet" };
    const QUICK_LABELS = { skill: "Rollenvergabe", revoke: "Rollenentzug" };
    const ACCESS_LABELS = { ACTIVE: "Aktiv", REVOKED: "Entzogen", REVOCATION_REQUESTED: "Entzug angefragt", REQUESTED: "Beantragt" };
    const UNCOVERED_REASONS = { no_role: "keine deckende Rolle", expired: "abgelaufen", inactive_person: "Person ausgetreten" };

    const QUICK_FILTERS = [
        { id: "open", label: "Offen", className: "is-warning" },
        { id: "findings", label: "Befunde" },
        { id: "hints", label: "Namenshinweise" },
        { id: "deviations", label: "Abweichungen" },
        { id: "clean", label: "Unauffällig" },
        { id: "assist", label: "Angefragt", optional: true },
        { id: "self", label: "Eigenes Konto", optional: true },
    ];
    const SORTS = ["finding", "line", "list_id", "list_name", "sofa_id", "person", "access", "decision"];
    const COMMENT_MAX = 1000;
    const FLAG_MAX = 500;
    const MESSAGE_MAX = 1000;
    const TASK_NOTE_MAX = 255; // task_logs.comment in der SD-API
    const REF_MAX = 60;

    // ---------- Text ----------

    const UMLAUTS = { "ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss" };

    function fold(value) {
        return String(value ?? "").trim().toLowerCase().replace(/[äöüß]/g, char => UMLAUTS[char])
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }

    function tokens(value) {
        return fold(value).split(/[\s,.\-_]+/).filter(Boolean);
    }

    // Name der Listenzeile: Vor- und Nachname, sonst die kombinierte Spalte `Name` (9.0 B3).
    function listName(list) {
        return [list?.first_name, list?.last_name].filter(Boolean).join(" ") || list?.name || "";
    }

    // Wort-Diff zweier Namen: je Seite die Wörter, abweichende markiert (Umlaut-Schreibweisen gelten als gleich).
    function nameDiff(left, right) {
        const leftWords = String(left || "").split(/\s+/).filter(Boolean);
        const rightWords = String(right || "").split(/\s+/).filter(Boolean);
        const leftSet = new Set(leftWords.map(fold));
        const rightSet = new Set(rightWords.map(fold));
        return {
            left: leftWords.map(text => ({ text, diff: !rightSet.has(fold(text)) })),
            right: rightWords.map(text => ({ text, diff: !leftSet.has(fold(text)) })),
        };
    }

    function shortName(name) {
        const parts = String(name || "").trim().split(/\s+/);
        return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : parts[0] || "";
    }

    // ---------- Zeilen ----------

    // Eine Zeile je Kennung; zwei zugeordnete Positionen (match_item_id an der Position, 9.0) werden zu einer Zeile
    // zusammengelegt.
    function buildRows(items) {
        const byId = new Map(items.map(item => [item.item_id, item]));
        const used = new Set();
        const rows = [];
        items.forEach(item => {
            if (used.has(item.item_id)) return;
            used.add(item.item_id);
            const partner = byId.get(item.match_item_id);
            if (item.item_kind !== "ACCOUNT") {
                rows.push({ id: item.item_id, kind: "UNCOVERED", items: [item], list: null, sofa: null });
                return;
            }
            if (partner && !used.has(partner.item_id)) {
                used.add(partner.item_id);
                const [listItem, sofaItem] = item.payload.list ? [item, partner] : [partner, item];
                rows.push({ id: listItem.item_id, kind: "ACCOUNT", matched: true, items: [listItem, sofaItem],
                    list: listItem.payload.list, sofa: sofaItem.payload.sofa });
                return;
            }
            rows.push({ id: item.item_id, kind: "ACCOUNT", items: [item], list: item.payload.list, sofa: item.payload.sofa });
        });
        return rows;
    }

    function primary(row) {
        return row.items[0];
    }

    function isHint(row) {
        const item = primary(row);
        return !row.matched && !item.finding_code && item.payload?.name_match === "DIFFERENT";
    }

    function classOf(row) {
        if (row.matched) return MATCHED;
        if (primary(row).flag) return FLAGGED;
        const code = primary(row).finding_code;
        if (code) return CLASSES[code] || CLEAN;
        return isHint(row) ? HINT : CLEAN;
    }

    // open: Pflicht und unentschieden · decided · info: Befund ohne Pflicht · hint · clean
    function rowState(row) {
        const item = primary(row);
        if (row.items.some(entry => entry.decision_required && !entry.decision)) return "open";
        if (item.decision) return "decided";
        if (item.finding_code) return "info";
        return isHint(row) ? "hint" : "clean";
    }

    function tone(row) {
        const state = rowState(row);
        if (state === "open") return "error";
        if (state === "decided") return primary(row).decision.value === "DEVIATION" ? "warning" : "success";
        if (state === "info") return "info";
        if (state === "hint") return "warning";
        return "";
    }

    function matchesQuick(row, quick) {
        const item = primary(row);
        switch (quick) {
        case "open": return rowState(row) === "open";
        case "findings": return row.items.some(entry => entry.finding_code || entry.flag);
        case "hints": return isHint(row);
        case "deviations": return item.decision?.value === "DEVIATION";
        case "clean": return !row.items.some(entry => entry.finding_code || entry.flag) && !isHint(row);
        case "assist": return row.items.some(entry => entry.assist?.length);
        case "self": return row.items.some(entry => entry.self_affected);
        default: return true;
        }
    }

    function haystack(row) {
        const item = primary(row);
        const parts = [row.list?.identifier, listName(row.list), row.sofa?.identifier, row.sofa?.person?.name,
            row.sofa?.person?.pnr, item.payload?.person?.name, item.payload?.resource?.name];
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

    const STATE_RANK = { open: 0, decided: 1, info: 2, hint: 3, clean: 4 };
    const LAST = "\uffff"; // leere Werte ans Ende

    function sortValue(row, key) {
        const person = row.sofa?.person || primary(row).payload?.person;
        switch (key) {
        case "line": return row.list?.line ?? Number.MAX_SAFE_INTEGER;
        case "list_id": return fold(row.list?.identifier) || LAST;
        case "list_name": return fold(row.list?.last_name || listName(row.list)) || LAST;
        case "sofa_id": return fold(row.sofa?.identifier) || LAST;
        case "person": return fold(person?.last_name || person?.name) || LAST;
        case "access": return fold(ACCESS_LABELS[row.sofa?.status] || "") || LAST;
        case "decision": return `${STATE_RANK[rowState(row)]}${primary(row).decision?.value || ""}`;
        default: return `${STATE_RANK[rowState(row)]}${classOf(row).order}`;
        }
    }

    // Beide Tabellenhälften hängen an derselben Zeile: es gibt nur eine Sortierung.
    function sortRows(rows, sort) {
        const key = SORTS.includes(sort?.key) ? sort.key : "finding";
        const dir = sort?.dir === "desc" ? -1 : 1;
        const ident = row => fold(row.list?.identifier || row.sofa?.identifier || primary(row).payload?.person?.name);
        return [...rows].sort((a, b) => {
            const left = sortValue(a, key);
            const right = sortValue(b, key);
            const cmp = typeof left === "number" ? left - right : String(left).localeCompare(String(right), "de");
            return dir * cmp || ident(a).localeCompare(ident(b), "de");
        });
    }

    // ---------- Zuordnen ----------

    function sameWords(left, right) {
        const a = tokens(left).sort().join(" ");
        return Boolean(a) && a === tokens(right).sort().join(" ");
    }

    function similarity(a, b) {
        // Liste mit kombinierter Spalte `Name`: Wortmengen statt Vor- und Nachname einzeln.
        const split = side => Boolean(side.first_name || side.last_name);
        const names = !split(a) || !split(b) ?(sameWords(listName(a), listName(b)) ? 0.8 : 0)
            : (fold(a.first_name) && fold(a.first_name) === fold(b.first_name) ? 0.4 : 0)
                + (fold(a.last_name) && fold(a.last_name) === fold(b.last_name) ? 0.4 : 0);
        const left = fold(a.identifier);
        const right = fold(b.identifier);
        let prefix = 0;
        while (prefix < Math.min(left.length, right.length) && left[prefix] === right[prefix]) prefix += 1;
        const ident = left && right ? prefix / Math.max(left.length, right.length) : 0;
        return Math.min(1, names + 0.2 * ident);
    }

    function sideOf(row) {
        return row.list ? { identifier: row.list.identifier, first_name: row.list.first_name, last_name: row.list.last_name, name: row.list.name }
            : { identifier: row.sofa?.identifier, first_name: row.sofa?.person?.first_name, last_name: row.sofa?.person?.last_name };
    }

    // Gegenstücke für eine offene Zeile nur in Liste bzw. nur in SOFA, ähnlichste zuerst.
    function matchCandidates(row, rows) {
        const code = primary(row).finding_code;
        const wanted = { NOT_IN_SOFA: "MISSING_IN_SYSTEM", MISSING_IN_SYSTEM: "NOT_IN_SOFA" }[code];
        if (!wanted || row.matched) return [];
        const self = sideOf(row);
        return rows.filter(other => !other.matched && primary(other).finding_code === wanted && !primary(other).decision)
            .map(other => ({ row: other, score: similarity(self, sideOf(other)) }))
            .sort((a, b) => b.score - a.score || fold(sideOf(a.row).identifier).localeCompare(fold(sideOf(b.row).identifier)))
            .map(entry => ({ ...entry, suggested: entry.score >= 0.4 }));
    }

    // ---------- Bewerten ----------

    // ---------- Katalog vom Server (run.catalog, finales Konzept 3.2) ----------

    // Schlüssel im Katalog: der Befund, bei einer Auffälligkeit FLAG (am Rolleninhalt FLAG_CONTENT).
    function catalogKey(row) {
        const item = primary(row);
        if (item.flag) return row.kind === "CONTENT" ? "FLAG_CONTENT" : "FLAG";
        return item.finding_code;
    }

    function catalogOf(run, row) {
        return run?.catalog?.[catalogKey(row)] || { actions: [{ code: "OTHER", status: null }], confirm: false };
    }

    // Codes des Katalogs als Optionen; Beschriftung und Seite aus remedies, „Sonstige“ immer am Ende, fester Status
    // aus dem Katalog. Unbekannte Codes erscheinen als Code.
    function catalogOptions(run, row, remedies, extra = () => ({})) {
        const actions = catalogOf(run, row).actions;
        const ordered = [...actions.filter(action => action.code !== "OTHER"), actions.find(action => action.code === "OTHER")].filter(Boolean);
        return ordered.map(action => ({ id: action.code, label: remedies[action.code]?.label || action.code,
            side: remedies[action.code]?.side ?? null, fixed: action.status || null, ...extra(action.code) }));
    }

    function fixedStatus(run, row, option) {
        return catalogOf(run, row).actions.find(action => action.code === option)?.status || null;
    }

    // Wahlmöglichkeiten der Bearbeitung, nur was zur Klasse passt: Zuordnen (wenn es Gegenstücke gibt),
    // Codes des Katalogs, Sonstige, Kein Missstand (nur wo der Katalog es erlaubt).
    // Eine erfasste Auffälligkeit hat keine Vorschläge: nur eine frei beschriebene Maßnahme.
    function optionsFor(row, rows, run) {
        const code = primary(row).finding_code;
        if (primary(row).flag) return [{ id: "OTHER", label: "Maßnahme zur Auffälligkeit", side: null, fixed: null }];
        const options = [];
        if (row.matched || matchCandidates(row, rows).length) options.push({ id: "MATCH", label: "Kennung zuordnen", side: null, fixed: null });
        if (!row.matched) {
            options.push(...catalogOptions(run, row, REMEDIES));
            if (catalogOf(run, row).confirm) options.push({ id: "CONFIRM", label: CONFIRMS[code] || "Kein Missstand", side: null, confirm: true });
        }
        return options;
    }

    // Kurzform des Ergebnisses: Kein Missstand, behoben, eingeleitet (Symbol und Tooltip in der Zeile).
    function outcomeOf(decision) {
        if (!decision) return null;
        if (decision.value === "CONFIRMED") return { id: "ok", label: "Kein Missstand" };
        return decision.remedy_status === "RESOLVED"
            ? { id: "resolved", label: "Abweichung behoben" }
            : { id: "initiated", label: "Maßnahme eingeleitet" };
    }

    function decisionLabel(decision, row) {
        if (!decision) return "";
        if (decision.value === "CONFIRMED") return "Kein Missstand";
        if (row?.matched || MATCH_REMEDIES.includes(decision.remedy_action)) return `Zugeordnet · ${STATUS_LABELS[decision.remedy_status] || ""}`;
        return outcomeOf(decision).label;
    }

    function initials(name) {
        return String(name || "").split(/\s+/).filter(Boolean).map(part => part[0]).join("").slice(0, 2).toUpperCase();
    }

    // Formular → Payload für PUT …/decision; Fehlertext statt Payload, wenn etwas fehlt.
    // form: { option, status, ref, comment, matchId, side } mit option = Maßnahme, MATCH, OTHER oder CONFIRM.
    function buildDecision(form, row, run) {
        const comment = String(form.comment || "").trim();
        const ref = String(form.ref || "").trim();
        if (!form.option) return { error: "Maßnahme wählen" };
        if (form.option === "MATCH" && !form.matchId) return { error: "Gegenstück wählen" };
        if (!comment) return { error: "Kommentar fehlt" };
        if (comment.length > COMMENT_MAX) return { error: `Kommentar höchstens ${COMMENT_MAX} Zeichen` };
        if (ref.length > REF_MAX) return { error: `Beleg höchstens ${REF_MAX} Zeichen` };
        if (form.option === "CONFIRM") {
            if (!catalogOf(run, row).confirm) return { error: "Maßnahme wählen" };
            return { payload: { decision: "CONFIRMED", remedy_status: null, remedy_action: null, remedy_ref: null, comment } };
        }
        if (!STATUS_LABELS[form.status]) return { error: "Behoben oder eingeleitet wählen" };
        const action = form.option === "MATCH" ? (form.side === "SYSTEM" ? "IDENT_SYSTEM" : "IDENT_SOFA") : form.option;
        return {
            payload: {
                decision: "DEVIATION", remedy_action: action, remedy_status: form.status, remedy_ref: ref || null, comment,
                ...(form.option === "MATCH" ? { match_item_id: form.matchId } : {}),
            },
        };
    }

    // Formular aus einer gespeicherten Bewertung (Ändern bis zum Abschluss).
    function formFrom(row) {
        const decision = primary(row).decision;
        if (!decision) return { option: "", status: "", ref: "", comment: "", matchId: null, side: "SOFA" };
        const matchId = primary(row).match_item_id || null;
        const match = Boolean(matchId);
        return {
            option: decision.value === "CONFIRMED" ? "CONFIRM" : match ? "MATCH" : decision.remedy_action,
            status: decision.remedy_status || "", ref: decision.remedy_ref || "", comment: decision.comment || "",
            matchId, side: decision.remedy_action === "IDENT_SYSTEM" ? "SYSTEM" : "SOFA",
        };
    }

    // Kein Umschalter behoben/eingeleitet: Zuordnung (folgt aus der Seite), Codes mit festem Status, Kein Missstand.
    function statusFixed(option, row, run) {
        return option === "MATCH" || option === "CONFIRM" || Boolean(fixedStatus(run, row, option));
    }

    // Option wählen: fester Status aus dem Katalog, sonst Vorbelegung (Zuordnung: Fehler in SOFA → behoben, im
    // System → eingeleitet).
    function selectOption(form, option, row, run, remedies = REMEDIES) {
        const status = option === "MATCH" ? (form.side === "SYSTEM" ? "INITIATED" : "RESOLVED")
            : fixedStatus(run, row, option) || remedies[option]?.status;
        return { ...form, option, status: status || (option === form.option ? form.status : "") };
    }

    // ---------- Details: Einordnung und Verlauf ----------

    const day = value => (value ? String(value).slice(0, 10) : "");
    const german = value => day(value).split("-").reverse().join(".");

    // Einordnung einer Zeile ohne Bewertung (abgeglichen, Namenshinweis, Befund ohne Pflicht).
    function verdictOf(row) {
        const item = primary(row);
        if (isHint(row)) return { tone: "success", title: "Name weicht ab", text: "Die Kennung passt, nur die Schreibweise des Namens unterscheidet sich." };
        switch (item.finding_code) {
        case null:
        case undefined:
            return { tone: "success", title: "Stimmt überein", text: "Kennung in Liste und SOFA gleich, Zugang aktiv." };
        case "REQUESTED_IN_SOFA":
            return { tone: "info", title: "Beantragt, noch nicht im System", text: "Keine Bewertung nötig, solange der Antrag läuft." };
        case "REVOCATION_PENDING":
            return { tone: "info", title: "Entzug angefragt, Frist läuft", text: `Bewertung nötig, falls das Konto am ${german(row.sofa?.revocation_due)} noch besteht.` };
        default:
            return { tone: "info", title: CLASSES[item.finding_code]?.label || "", text: "Keine Bewertung nötig." };
        }
    }

    // Der Missstand einer Position in einem Satz: was Liste und SOFA zusammen ergeben.
    function findingText(row) {
        const item = primary(row);
        const sofa = row.sofa || {};
        if (item.match_item_id && row.list && row.sofa) {
            return `Kennung weicht ab: ${row.list.identifier} in der Liste, ${row.sofa.identifier} in SOFA`;
        }
        switch (item.finding_code) {
        case "NOT_IN_SOFA": return "Konto im System, aber kein Zugang in SOFA";
        case "MISSING_IN_SYSTEM": return "Zugang in SOFA, aber kein Konto im System";
        case "REVOKED_IN_SOFA": return `In SOFA ${sofa.revoked_at ? `am ${german(sofa.revoked_at)} ` : ""}entzogen, im System noch vorhanden`;
        case "REVOCATION_PENDING": return `Entzug angefragt${sofa.revocation_due ? ` (fällig ${german(sofa.revocation_due)})` : ""}, im System noch vorhanden`;
        case "UNCOVERED": return "Zuweisung ohne deckende Rolle";
        case "REQUESTED_IN_SOFA": return "Beantragt, noch nicht im System";
        default: return item.flag ? "Auffälligkeit" : "";
        }
    }

    // Verlauf des Zugangs in SOFA, älteste zuerst. kind: grant, request, revoke, exit, task.
    function sofaHistory(row) {
        const payload = primary(row).payload || {};
        const events = [];
        const person = row.sofa?.person || payload.person;
        if (row.kind === "UNCOVERED") {
            events.push({ kind: "grant", date: day(payload.since), title: "Zugewiesen", detail: "" });
        } else if (row.sofa) {
            const sofa = row.sofa;
            const roles = (sofa.via_roles || []).map(role => role.name).join(", ");
            const requested = sofa.status === "REQUESTED";
            let task = sofa.task;
            const granted = requested ? task : sofa.granted_by;
            if (requested) task = null;
            events.push({ kind: requested ? "request" : "grant", title: requested ? "Beantragt" : "Eingerichtet",
                date: day(sofa.granted_by?.completed_at || sofa.since), detail: roles ? `über ${roles}` : "", task: granted || null });
            if (sofa.status === "REVOCATION_REQUESTED") {
                events.push({ kind: "revoke", title: "Entzug angefragt", date: day(sofa.revocation_due), due: true, detail: "", task });
                task = null;
            } else if (sofa.status === "REVOKED") {
                events.push({ kind: "revoke", title: sofa.archived ? "Entzogen und archiviert" : "Entzogen", date: day(sofa.revoked_at), detail: "", task });
                task = null;
            }
            if (task) events.push({ kind: "task", title: task.label, date: day(task.completed_at || task.due), detail: "", task });
        }
        if (person && person.is_active === false && person.exit_date) {
            events.push({ kind: "exit", title: "Ausgetreten", date: day(person.exit_date), detail: "" });
        }
        return events.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    }

    // ---------- Aufgaben am Konto ----------

    // Was ein Klick auf eine Aufgabe tun kann: open (Backlog sichtbar), assignee bzw. backlog erinnern (nicht sichtbar,
    // in Bearbeitung bzw. unbearbeitet), none (erledigt und nicht sichtbar: nur Anzeige).
    function taskAccess(task, backlogs, allBacklogs) {
        if (!task) return null;
        if (allBacklogs || (backlogs || []).includes(task.backlog?.identifier)) return "open";
        if (task.status === "COMPLETED") return "none";
        return task.assignee ? "assignee" : "backlog";
    }

    // ---------- Kontakt (✉-Menü der Zeile) ----------

    // Aufgaben einer Zeile, an die erinnert werden kann: die laufende oder letzte Aufgabe am Konto.
    function rowTasks(row) {
        return row.sofa?.task ? [row.sofa.task] : [];
    }

    // Mitwirkung: je übriger Person aus Prüferrolle und Vertretung ein Eintrag; schon Angefragte markiert.
    function assistContacts(row, pool) {
        const asked = new Set(row.items.flatMap(item => item.assist || []).map(entry => entry.to.id));
        return pool.map(person => ({ id: `assist:${person.id}`, label: `Mitwirkung: ${person.name}${asked.has(person.id) ? " (angefragt)" : ""}` }));
    }

    // Wen der Prüfer zu einer Position anschreiben kann: Mitwirkung und die Erinnerung an eine offene Aufgabe am Konto.
    // Betroffene Personen anschreiben gibt es in v1 nicht (SD-API K4: kein Reply-To in der Mail-Queue).
    // Erinnerung an eine Aufgabe (9.0 B5): offen ist OPEN, IN_PROGRESS oder BLOCKED, live (`current`) vor dem Stand beim
    // Einfrieren. Ohne Bearbeiter und Backlog erreicht sie niemanden (recipient_no_mailbox), dann gibt es keinen Eintrag.
    const REMINDABLE = new Set(["OPEN", "IN_PROGRESS", "BLOCKED"]);

    function reminderOption(task) {
        if (!task || !REMINDABLE.has(task.current?.status || task.status)) return null;
        const target = task.assignee?.name || (task.backlog ? `Backlog ${task.backlog.name || task.backlog.identifier}` : "");
        return target ? { id: `task:${task.id}`, label: `${target} erinnern · Aufgabe #${task.id}` } : null;
    }

    function contacts(row, pool) {
        const options = assistContacts(row, pool);
        const reminder = reminderOption(row.sofa?.task);
        if (reminder) options.push(reminder);
        return options;
    }

    // Nachrichten: fester, nicht bearbeitbarer Block vorne, danach optional eigener Text. Den Block baut der Server;
    // hier steht er als Vorschau (P5). kind: assist (scope item|run) oder task (Erinnerung, auch Notiz in der Aufgabe).
    // limit gilt für den eigenen Text; Aufgabennotizen sind mit Block höchstens 255 Zeichen.
    function compose(kind, { run, me, task, scope, links = {} }) {
        if (kind === "assist") {
            return scope === "run"
                ? { subject: `Mitwirkung: ${run.title}`, block: `${me.name} bittet dich um Mitwirkung an der Kontrolle ${run.display_id}.`, link: links.run || "", limit: MESSAGE_MAX }
                : { subject: `Mitwirkung an einer Position: ${run.title}`, block: `${me.name} bittet dich um Mitwirkung an einer Position der Kontrolle ${run.display_id}.`, link: links.item || "", limit: MESSAGE_MAX };
        }
        const block = `Erinnerung aus Kontrolle ${run.display_id}: bitte erledigen${task?.due ? `, fällig ${german(task.due)}` : ""}.`;
        return { subject: `Erinnerung: Aufgabe #${task.id}`, block, link: "", limit: TASK_NOTE_MAX - block.length - 1 };
    }

    // ---------- Fortschritt ----------

    // Segmente der Leiste in fester Reihenfolge; Farben wie die Statussymbole. Offen ist der ungefüllte Rest.
    const PROGRESS = [
        { id: "auto", label: "Abgeglichen" },
        { id: "ok", label: "Kein Missstand" },
        { id: "resolved", label: "Behoben" },
        { id: "initiated", label: "Eingeleitet" },
        { id: "info", label: "Ohne Pflicht" },
        { id: "open", label: "Offen" },
    ];

    function progressOf(row) {
        const state = rowState(row);
        if (state === "decided") return outcomeOf(primary(row).decision).id;
        if (state === "open" || state === "info") return state;
        return "auto";
    }

    // Alle Positionen zählen, erledigt ist alles außer offen. lit: Positionen, die der aktuelle Filter zeigt.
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

    // Zahlen für den Abschlussdialog; ein zugeordnetes Paar zählt als eine Position (finales Konzept 3.3).
    function summary(rows) {
        const all = rows.flatMap(row => (row.matched ? [row.items[0]] : row.items));
        const required = all.filter(item => item.decision_required);
        const deviations = all.filter(item => item.decision?.value === "DEVIATION");
        return {
            required: required.length,
            decided: required.filter(item => item.decision).length,
            deviations: deviations.length,
            initiated: deviations.filter(item => item.decision.remedy_status === "INITIATED").length,
            decisions: all.filter(item => item.decision).length,
        };
    }

    return {
        CLASSES, REMEDIES, CONFIRMS, MATCH_REMEDIES, STEP_LABELS, SIDE_LABELS, STATUS_LABELS, QUICK_LABELS, ACCESS_LABELS,
        UNCOVERED_REASONS, QUICK_FILTERS, SORTS, COMMENT_MAX, REF_MAX, FLAG_MAX, MESSAGE_MAX, TASK_NOTE_MAX, FLAGGED, AUTO_LABEL,
        fold, tokens, listName, nameDiff, shortName,
        buildRows, primary, isHint, classOf, rowState, tone, filterRows, quickCounts, sortRows,
        similarity, matchCandidates, optionsFor, outcomeOf, decisionLabel, initials, buildDecision, formFrom, selectOption,
        statusFixed, catalogKey, catalogOf, catalogOptions, fixedStatus, taskAccess, rowTasks, assistContacts, reminderOption, contacts, compose, verdictOf, findingText, sofaHistory, PROGRESS, progressOf, progress, summary,
    };
}));
