// Kontrollfenster je Lauf (eigener Tab, U7): Gerüst für alle Kontrollarten (Kopf, Filterzeile, Fortschritt, Editor,
// Nachrichten, Upload, Abschluss, Druck) und die Tabelle der Systemkontrolle (Benutzerliste und SOFA als Diff).
// Prozess- und Rollenkontrolle bringen Tabelle und Details als Ansicht mit (control_run_process.js,
// control_run_role.js, Schnittstelle unten bei `kit`). Logik je Art im Modell (control_run_model.js,
// control_process_model.js, control_role_model.js), Status und Daten aus controls_model.js.
(function () {
    "use strict";

    const root = document.getElementById("control-run-page");
    if (!root) return;
    const ctx = JSON.parse(document.getElementById("control-run-data").textContent || "{}");
    const MODELS = { PROCESS: window.ControlProcessModel, ROLE: window.ControlRoleModel };
    const M = MODELS[ctx.control_type] || window.ControlRunModel;
    const C = window.ControlsModel;
    const L = window.SofaList;
    const Contract = window.SofaContract;
    const { escapeHtml: esc, fetchJson, withParams, apiErrorMessage } = window.SofaUtils;
    if (!M || !C) return;

    const apiBase = ctx.mock ? "/api/controls-mock" : "/api/controls";
    const apiParams = ctx.mock ? { scenario: ctx.mock } : {};
    const runUrl = (path = "", params = {}) => withParams(`${apiBase}/runs/${ctx.run_id}${path}`, { ...apiParams, ...params });
    const $ = id => document.getElementById(id);
    const JSON_HEADERS = { "Content-Type": "application/json" };

    const state = {
        run: null,
        rows: [],
        items: [],
        view: { quick: null, search: "", sort: { key: "finding", dir: "asc" } },
        openId: null,
        mode: null,
        form: null,
        pending: 0,
        loadError: "",
        replaceConfirmed: false,
        compose: null,
        flagNote: "",
        step: "choose",
        stepDir: "",
        menu: [],
        taskLogs: new Map(), // task_id → { entries } | { error } | { loading }
        logTask: null, // Entzug, dessen Verlauf im Modal steht
        selected: new Set(), // Rollenkontrolle: zum Bestätigen gewählte Positionen
    };
    let view = null; // Tabelle und Details der Prozess- bzw. Rollenkontrolle (unten aus ControlRunViews)

    const icon = path => `<svg class="ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    const CHECK = icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>');
    const ALERT = icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>');
    const COPY = icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>');
    const MORE = icon('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>');
    const PENCIL = icon('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>');
    const DOC = icon('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>');
    const HISTORY = icon('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4M12 8v4l3 2"/>');
    const INFO = icon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>');
    const WARN = icon('<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>');
    const MAIL = icon('<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/>');
    const CHECK_CIRCLE = icon('<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8L16.2 9.6"/>');
    const BACK = icon('<path d="M19 12H5M11 6l-6 6 6 6"/>');
    const CLOCK = icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>');
    const DOWNLOAD = icon('<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/>');
    const LOCK = icon('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>');
    const EXTERNAL = icon('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>');

    const day = value => C.formatDay(C.dayKey(value));
    const chip = (label, tone = "neutral") => `<span class="ui-chip ui-chip-sm ui-chip-${tone}">${esc(label)}</span>`;
    // Prüferrolle und Vertretung haben dieselben Rechte (finales Konzept 3.6).
    const editable = () => Boolean(state.run?.my_capacity) && state.run.status === "OPEN";
    // Je Position: darf ich sie jetzt bewerten? (Rollenkontrolle: eigene Positionen gesperrt, Vertretung nur ihre, E2)
    const canEdit = row => state.run?.status === "OPEN" && Boolean(M.primary(row)?.can_decide);
    // Auffälligkeit erfassen (9.0 B4): Unauffällige System- und Prozesspositionen haben can_decide = false, bis eine
    // Auffälligkeit erfasst ist; dafür reicht P/V am offenen Lauf. Rollenkontrolle: nur, wo die Person entscheiden darf.
    const canFlag = row => state.run?.status === "OPEN" && Boolean(state.run.actions?.can_decide)
        && (ctx.control_type !== "ROLE" || Boolean(M.primary(row)?.can_decide));
    const flaggable = row => (M.flaggable ? M.flaggable(row) : ["clean", "hint"].includes(M.rowState(row)));
    // Positionen gibt es in der Systemkontrolle erst mit der Liste, sonst ab der Erzeugung.
    const hasPositions = () => Boolean(state.run && (view || state.run.upload));
    const rowById = id => state.rows.find(row => row.id === id);
    const rowOfItem = itemId => state.rows.find(row => row.items.some(item => item.item_id === itemId));
    // Mitwirkung: alle übrigen Inhaber von Prüferrolle und Vertretung.
    const assistPool = () => [...(state.run?.reviewer_role?.holders || []), ...(state.run?.deputy_role?.holders || [])]
        .filter((person, index, list) => person.id !== ctx.me?.id && list.findIndex(other => other.id === person.id) === index);
    const contactsOf = row => editable() ? M.contacts(row, assistPool()) : [];
    // Einordnung gesperrter Positionen nennt die Entscheider (Rollenkontrolle).
    const verdictRun = () => ({ ...state.run, me: ctx.me?.id });
    // Seite eines Fehlers: SOFA oder der Name des geprüften Systems.
    const sideLabel = side => side === "SYSTEM" ? state.run?.subject?.name || M.SIDE_LABELS.SYSTEM : M.SIDE_LABELS[side] || "";

    // ---------- Kopf: eine Zeile wie bei den Verwaltungsseiten, Details im ⓘ-Popover ----------

    // Eyebrow über dem Titel: nur Art und Kennung; Verantwortung und Fälligkeit stehen im ⓘ.
    function eyebrow(run) {
        return [C.TYPE_LABELS[run.control_type], run.display_id].filter(Boolean).map(esc).join(" · ");
    }

    function dueText(run) {
        if (run.status === "COMPLETED" || !run.due_at) return "";
        const due = C.dueInfo(run, C.dayKey(new Date().toISOString()));
        const late = due?.tone === "error" ? ` · ${esc(due.text)}` : "";
        return `<span class="${due?.tone ? `ctl-due is-${due.tone}` : ""}">${esc(day(run.due_at))}${late}</span>`;
    }

    // ⓘ: Verantwortung, Fälligkeit und Herkunft der Daten. full (Druck): alles zum Lauf samt Abschluss.
    function runFacts(run, full = false) {
        const upload = run.upload;
        const evidence = run.evidence || {};
        const rows = [];
        if (full) rows.push(["Kontrolle", `${esc(C.TYPE_LABELS[run.control_type])} · <span class="ui-table-mono">${esc(run.display_id)}</span>`]);
        rows.push(["Verantwortung", esc(run.reviewer_role?.name)]);
        rows.push(["Fällig", dueText(run)]);
        if (view?.facts) rows.push(...view.facts(run));
        if (upload) {
            const replaced = upload.replaced?.length ? ` · ersetzt ${upload.replaced.length}×` : "";
            rows.push(["Liste", `Stand ${esc(day(upload.list_date))} · ${upload.rows} Zeilen`]);
            rows.push(["Datei", `<span class="ui-table-mono">${esc(upload.filename)}</span>`]);
            rows.push(["Hochgeladen", `${esc(upload.uploaded_by?.name)}, ${esc(C.formatDateTime(upload.uploaded_at))}${replaced}`]);
            rows.push(["SOFA", `${evidence.sofa_accounts ?? "–"} Konten · <span class="ui-table-mono">${esc(evidence.account_resource?.technical_identifier || "")}</span>`]);
        }
        rows.push(["Lieferant", esc(evidence.list_source || "")]);
        rows.push(["Bearbeitung", esc((run.contributors || []).map(person => person.name).join(", "))]);
        if (full && run.status === "COMPLETED") rows.push(...sealRows(run));
        return factRows(rows);
    }

    // Prüfzeitraum: von bis zum Tag vor dem Einfrieren (die Grenze liegt kurz nach Mitternacht).
    function periodText(run) {
        const to = new Date(Date.parse(run.period?.to) - 3600 * 1000 * 12).toISOString();
        return `${day(run.period?.from)} – ${day(to)}`;
    }

    function factRows(rows) {
        const visible = rows.filter(([, value]) => value);
        return `<dl class="ctl-rows">${visible.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;
    }

    // Abschluss und technischer Nachweis: wer, wann, Kommentar, Siegel mit Prüfstatus, Prüfsummen.
    function sealRows(run) {
        const done = run.completed || {};
        const integrity = run.integrity || {};
        const verified = integrity.verified === true ? chip("Prüfsumme bestätigt", "success")
            : integrity.verified === false ? chip("Prüfsumme weicht ab", "error") : "";
        const digest = (value, label) => value ? `<span class="ctr-digest"><code class="ctr-seal">${esc(value)}</code>`
            + `<button type="button" class="ui-icon-button ctr-icon-btn" data-copy="${esc(value)}" data-copy-label="${esc(label)}" `
            + `aria-label="${esc(label)} kopieren" title="Kopieren">${COPY}</button></span>` : "";
        return [
            ["Abgeschlossen", `${esc(done.by?.name)}, ${esc(C.formatDateTime(done.at))}`],
            ["Kommentar", run.completion_comment ? esc(run.completion_comment) : ""],
            ["Siegel", integrity.seal_digest ? `${digest(integrity.seal_digest, "Siegel")}${verified}` : ""],
            ["Belege", digest(integrity.evidence_digest, "Prüfsumme")],
            ["Liste", digest(run.upload?.sha256, "Prüfsumme")],
        ];
    }

    // 9.0 B4: integrity.verified rechnet nur GET …/evidence nach; einmal je Seitenaufruf beim Öffnen des Abschlusses.
    async function verifyIntegrity() {
        if (state.verifying || state.run?.status !== "COMPLETED" || state.run.integrity?.verified != null) return;
        state.verifying = true;
        const { ok, data } = await send(runUrl("/evidence"), { method: "GET" });
        state.verifying = false;
        if (!ok || !data?.integrity) return;
        state.run.integrity = data.integrity;
        $("ctr-done-pop").innerHTML = donePop(state.run);
    }

    function donePop(run) {
        return factRows(sealRows(run))
            + `<a class="btn btn-secondary ctr-btn-sm ctr-archive-btn" href="${esc(runUrl("/evidence.zip"))}" download>${DOWNLOAD}Nachweis herunterladen (ZIP)</a>`;
    }

    function renderHead() {
        const run = state.run;
        if (!run) return;
        document.title = `${run.subject?.name || ""} · ${C.TYPE_LABELS[run.control_type] || "Kontrolle"}`;
        $("ctr-eyebrow").innerHTML = eyebrow(run);
        $("ctr-title").textContent = view?.title ? view.title(run) : run.subject?.name || "Kontrolle";
        $("ctr-badge").innerHTML = run.my_capacity === "DEPUTY" ? chip("Vertretung", "accent") : run.my_capacity ? "" : chip("Einsicht");
        $("ctr-info-pop").innerHTML = runFacts(run);

        state.menu = [];
        if (run.upload) {
            state.menu.push({ id: "download", label: "Liste herunterladen" });
            if (run.actions?.can_upload) state.menu.push({ id: "replace", label: "Liste ersetzen", danger: true });
        }
        $("ctr-print-btn").hidden = !hasPositions();
        $("ctr-search").hidden = !hasPositions();
        if (view?.searchPlaceholder) $("ctr-search").placeholder = view.searchPlaceholder;
        $("ctr-more-btn").hidden = !state.menu.length;
    }

    // ---------- Filter (eine Zeile, bricht nie um) ----------

    // Leiste über alle Positionen, je Status ein Segment; ein aktiver Filter hebt seine Positionen hervor.
    function progressHtml() {
        const bar = M.progress(state.rows, state.view);
        const segment = (part, count, cls) => count
            ? `<span class="ctr-seg is-${part.id}${cls}" style="flex-grow:${count}" title="${esc(`${part.label} ${part.count}`)}"></span>` : "";
        const segments = bar.parts.map(part => bar.active
            ? segment(part, part.lit, " is-lit") + segment(part, part.count - part.lit, " is-dim")
            : segment(part, part.count, "")).join("");
        const label = `${bar.done} von ${bar.total} erledigt: ${bar.parts.map(part => `${part.label} ${part.count}`).join(", ")}`;
        return `<span class="ctr-bar${bar.active ? " is-active" : ""}" role="img" aria-label="${esc(label)}">${segments}</span>`
            + `<span class="ctr-progress-num"><strong>${bar.done}</strong> / ${bar.total}</span>`;
    }

    function renderMeta() {
        const run = state.run;
        const progress = $("ctr-progress");
        const complete = $("ctr-complete-btn");
        const done = run?.status === "COMPLETED";
        $("ctr-done-wrap").hidden = !done;
        if (done) {
            $("ctr-done-label").textContent = `Erledigt ${day(run.completed?.at)}`;
            $("ctr-done-pop").innerHTML = donePop(run);
        }
        if (!hasPositions()) {
            $("ctr-quick").innerHTML = "";
            progress.hidden = true;
            complete.hidden = true;
            return;
        }
        const counts = M.quickCounts(state.rows, state.view);
        const filters = M.QUICK_FILTERS.filter(filter => (!filter.optional || counts[filter.id]) && !(done && filter.id === "open"));
        $("ctr-quick").innerHTML = filters.map(filter => {
            const count = counts[filter.id];
            const classes = ["ui-quick-filter", count ? filter.className || "" : "is-zero"].filter(Boolean).join(" ");
            return `<button type="button" class="${classes}" data-qf="${filter.id}" aria-pressed="${state.view.quick === filter.id}">`
                + `<strong>${count}</strong> ${esc(filter.label)}</button>`;
        }).join("");

        // Abgeschlossen: statt der Leiste das Erledigt-Badge mit Siegel und Download.
        progress.hidden = done;
        if (!done) progress.innerHTML = progressHtml();
        // Abschließen: runder Button neben der Leiste, aktiv erst, wenn nichts mehr offen ist.
        const ready = Boolean(run.actions?.can_complete);
        complete.hidden = !(run.my_capacity && !done); // Prüferrolle und Vertretung (3.6)
        complete.setAttribute("aria-disabled", String(!ready));
        complete.classList.toggle("is-ready", ready);
        complete.title = ready ? "Abschließen" : (run.actions?.complete_blockers || []).map(C.blockerText).join(" · ") || "Abschließen";
    }

    // ---------- Tabellen ----------

    function sortTh(key, label, className = "") {
        const sort = state.view.sort;
        const aria = sort.key === key ? (sort.dir === "desc" ? "descending" : "ascending") : "none";
        return `<th class="${className}" aria-sort="${aria}"><button type="button" class="ui-table-sort-button" data-sort="${key}">`
            + `${esc(label)} <span data-sort-indicator></span></button></th>`;
    }

    function words(list) {
        return (list || []).map(word => word.diff ? `<mark class="ctr-diffword">${esc(word.text)}</mark>` : esc(word.text)).join(" ");
    }

    function gutter(row) {
        const cls = M.classOf(row);
        return `<td class="ctr-gutter"><span class="ctr-sign" title="${esc(cls.label)}" aria-label="${esc(cls.label)}">${esc(cls.sign)}</span></td>`;
    }

    // Leere Hälfte: zeigt den Befund an der Stelle, an der etwas fehlt.
    function gap(row, side) {
        const item = M.primary(row);
        const text = side === "list" ? M.classOf(row).gap || "Nicht in der Liste" : M.CLASSES.NOT_IN_SOFA.gap;
        const hints = [];
        if (side === "sofa") {
            const candidates = item.payload?.name_candidates || [];
            if (candidates.length) hints.push(`Person in SOFA: ${candidates.map(person => person.name).join(", ")}`);
        }
        const matches = editable() && !item.decision ? M.matchCandidates(row, state.rows).filter(entry => entry.suggested).length : 0;
        if (matches) hints.push(matches === 1 ? "1 mögliche Zuordnung" : `${matches} mögliche Zuordnungen`);
        return `<td colspan="3" class="ctr-gap"><span class="ctr-gap-text">${esc(text)}</span>`
            + `${hints.map(hint => `<span class="ctr-gap-hint">${esc(hint)}</span>`).join("")}</td>`;
    }

    function personMeta(person) {
        return [person?.pnr, person && !person.is_active ? `ausgetreten ${day(person.exit_date)}` : ""].filter(Boolean).join(" · ");
    }

    function personCell(row, person, wordList) {
        const self = row.items.some(item => item.self_affected) ? chip("Eigenes Konto", "accent") : "";
        const name = wordList ? words(wordList) : esc(person?.name);
        return `<span class="ctr-person"><span>${name}</span>${self}</span><small class="ctr-sub">${esc(personMeta(person))}</small>`;
    }

    function accessText(sofa) {
        const roles = (sofa.via_roles || []).map(role => role.name).join(", ");
        switch (sofa.status) {
        case "ACTIVE": return [`seit ${day(sofa.since)}`, roles].filter(Boolean).join(" · ");
        case "REVOKED": return `${day(sofa.revoked_at)}${sofa.archived ? " · archiviert" : ""}`;
        case "REVOCATION_REQUESTED": return `fällig ${day(sofa.revocation_due)}`;
        default: return `seit ${day(sofa.since)}`;
        }
    }

    function accessCell(sofa) {
        return `<span class="ctr-access is-${esc(String(sofa.status).toLowerCase())}">${esc(M.ACCESS_LABELS[sofa.status] || sofa.status)}</span>`
            + `<small class="ctr-sub">${esc(accessText(sofa))}</small>`;
    }

    // ---------- Status (ganz links, nur Symbol, nicht klickbar) und Aktionen (rechts, runde Buttons) ----------

    const OUTCOME_ICONS = { ok: CHECK_CIRCLE, resolved: CHECK_CIRCLE, initiated: CLOCK };

    function statusIcon(cls, svg, tip) {
        return `<span class="ctr-mark-icon is-${cls}" title="${esc(tip)}" aria-label="${esc(tip)}">${svg}</span>`;
    }

    function outcomeMark(decision, row) {
        const outcome = M.outcomeOf(decision, row);
        return statusIcon(outcome.id, OUTCOME_ICONS[outcome.id], `${outcome.label} · ${decision.by?.name || ""}, ${C.formatDay(C.dayKey(decision.at))}`);
    }

    function markCell(row) {
        const custom = view?.mark?.(row);
        if (custom != null) return `<td class="ctr-mark">${custom}</td>`;
        const decision = M.primary(row).decision;
        const rowState = M.rowState(row);
        const asked = row.items.flatMap(entry => entry.assist || []);
        let mark = "";
        if (decision) mark = outcomeMark(decision, row);
        else if (rowState === "clean" || rowState === "hint") mark = statusIcon("auto", CHECK, M.AUTO_LABEL);
        else if (asked.length) mark = statusIcon("assist", MAIL, `Angefragt: ${asked.map(entry => entry.to.name).join(", ")}`);
        return `<td class="ctr-mark">${mark}</td>`;
    }

    function iconButton(action, svg, label, extra = "", attrs = "") {
        return `<button type="button" class="ui-icon-button ctr-icon-btn${extra}" data-act="${action}" `
            + `title="${esc(label)}" aria-label="${esc(label)}"${attrs}>${svg}</button>`;
    }

    // Nur was zur Zeile passt: offen → ✎ und ✉, Befund ohne Pflicht → ✉, abgeglichen bzw. unauffällig → ⚠
    // (Auffälligkeit erfassen). Details öffnet der Klick auf die Zeile.
    const CONTACT_STATES = new Set(["open", "info", "pending", "blocked"]);

    function rowActions(row) {
        const rowState = M.rowState(row);
        const buttons = [];
        if (canEdit(row) && rowState === "open") buttons.push(iconButton("edit", PENCIL, "Bearbeiten", " is-primary"));
        if (canFlag(row) && flaggable(row)) buttons.push(iconButton("flag", WARN, "Auffälligkeit erfassen", " is-warn"));
        if (CONTACT_STATES.has(rowState) && contactsOf(row).length) {
            buttons.push(iconButton("contact", MAIL, "Anschreiben", "", ' aria-haspopup="menu" aria-expanded="false"'));
        }
        return `<td class="ctr-col-actions"><div class="ctr-actions">${buttons.join("")}</div></td>`;
    }

    // Klick auf die Zeile: offen → bearbeiten, sonst Details.
    function mainAction(row) {
        return canEdit(row) && M.rowState(row) === "open" ? "edit" : "details";
    }

    function rowShell(row, cells, span) {
        const open = state.openId === row.id;
        const tone = M.tone(row);
        const classes = ["ctr-row", `is-${M.rowState(row)}`, tone ? `tone-${tone}` : "", open ? "is-open" : "", view?.rowClass?.(row) || ""]
            .filter(Boolean).join(" ");
        return `<tr class="${classes}" data-row="${row.id}" tabindex="0" aria-expanded="${open}">${markCell(row)}${cells}${rowActions(row)}</tr>`
            + (open ? panelRows(row) : "") + printNote(row, span);
    }

    // Zuweisung ohne Kennung in SOFA (9.0 B3, `account-unset:`).
    const NO_IDENT = '<span class="ui-table-muted">–</span>';

    function accountRow(row) {
        const diff = M.isHint(row) ? M.nameDiff(M.listName(row.list), row.sofa?.person?.name) : null;
        const listed = row.list
            ? `<td class="ctr-col-line ui-table-muted">${row.list.line}</td><td class="ui-table-mono ctr-ident">${esc(row.list.identifier)}</td>`
                + `<td>${diff ? words(diff.left) : esc(M.listName(row.list)) || '<span class="ui-table-muted">–</span>'}</td>`
            : gap(row, "list");
        const sofa = row.sofa
            ? `<td class="ui-table-mono ctr-ident">${row.sofa.identifier ? esc(row.sofa.identifier) : NO_IDENT}</td><td>${personCell(row, row.sofa.person, diff?.right)}</td><td>${accessCell(row.sofa)}</td>`
            : gap(row, "sofa");
        return rowShell(row, listed + gutter(row) + sofa, 9);
    }

    function uncoveredRow(row) {
        const payload = M.primary(row).payload;
        const cells = `<td>${personCell(row, payload.person)}</td>`
            + `<td>${esc(payload.resource?.name)}<small class="ctr-sub ui-table-mono">${esc(payload.resource?.technical_identifier)}</small></td>`
            + `<td>${esc(day(payload.since))}</td><td>${esc(M.UNCOVERED_REASONS[payload.reason] || payload.reason)}</td>`;
        return rowShell(row, gutter(row) + cells, 7);
    }

    // Spalten: Status (außerhalb der Tabelle) · Liste: Zeile, Kennung, Name · Diff · SOFA: Kennung, Person, Zugang, Aktionen.
    const DIFF_COLS = `<colgroup><col class="ctr-col-mark"><col class="ctr-col-line"><col class="ctr-col-id"><col><col class="ctr-col-break">`
        + `<col class="ctr-col-id"><col><col class="ctr-col-access"><col class="ctr-col-actions"></colgroup>`;

    // Kopf über dem Scrollbereich: je Seite ein Block mit Quelle und Umfang, dazwischen die Diff-Spalte.
    function diffHead() {
        const run = state.run;
        const upload = run.upload;
        const evidence = run.evidence || {};
        const sorted = state.view.sort.key === "finding" ? (state.view.sort.dir === "desc" ? "descending" : "ascending") : "none";
        return `<table class="ctr-table ctr-diff">${DIFF_COLS}
            <thead>
                <tr class="ctr-groups">
                    <th class="ctr-mark" rowspan="2"></th>
                    <th colspan="3" class="ctr-group is-system ctr-edge-l"><strong>${esc(run.subject?.name)}</strong>`
                        + `<span class="ctr-group-count">${upload.rows} Zeilen</span></th>
                    <th rowspan="2" class="ctr-seam" aria-sort="${sorted}"><button type="button" class="ui-table-sort-button" data-sort="finding" `
                        + `title="Nach Befund sortieren" aria-label="Nach Befund sortieren"><span data-sort-indicator></span></button></th>
                    <th colspan="4" class="ctr-group is-sofa ctr-edge-r"><strong>SOFA</strong>`
                        + `<span class="ctr-group-count">${evidence.sofa_accounts ?? "–"} Konten</span></th>
                </tr>
                <tr class="ctr-cols">${sortTh("line", "Zeile", "is-system ctr-edge-l")}${sortTh("list_id", "Kennung", "is-system")}${sortTh("list_name", "Name", "is-system")}`
                    + `${sortTh("sofa_id", "Kennung", "is-sofa")}${sortTh("person", "Person", "is-sofa")}${sortTh("access", "Zugang", "is-sofa")}`
                    + `<th class="is-sofa ctr-edge-r"><span class="ui-visually-hidden">Aktionen</span></th></tr>
            </thead>
        </table>`;
    }

    function diffTable(rows) {
        const body = rows.length ? rows.map(accountRow).join("")
            : `<tr><td class="ctr-mark"></td><td colspan="8" class="ui-list-empty">Keine Positionen</td></tr>`;
        return `<table class="ctr-table ctr-diff" aria-label="Positionen">${DIFF_COLS}<tbody>${body}</tbody></table>`;
    }

    function uncoveredTable(rows, count) {
        const body = rows.length ? rows.map(uncoveredRow).join("")
            : `<tr><td class="ctr-mark"></td><td colspan="6" class="ui-list-empty">Keine Positionen</td></tr>`;
        return `<table class="ctr-table ctr-uncovered">
                <colgroup><col class="ctr-col-mark"><col class="ctr-col-break"><col><col><col class="ctr-col-access"><col class="ctr-col-access"><col class="ctr-col-actions"></colgroup>
                <thead>
                    <tr class="ctr-groups"><th class="ctr-mark" rowspan="2"></th>`
                        + `<th colspan="6" class="ctr-group is-sofa ctr-edge-l ctr-edge-r"><strong>Ohne deckende Rolle</strong><span class="ctr-group-count">${count} Zuweisungen</span></th></tr>
                    <tr class="ctr-cols"><th class="is-sofa ctr-edge-l"></th>${sortTh("person", "Person", "is-sofa")}<th class="is-sofa">Ressource</th>`
                        + `<th class="is-sofa">Seit</th><th class="is-sofa">Grund</th><th class="is-sofa ctr-edge-r"><span class="ui-visually-hidden">Aktionen</span></th></tr>
                </thead>
                <tbody>${body}</tbody>
            </table>`;
    }

    function awaitingHtml() {
        if (!state.run.actions?.can_upload) return `<div class="ui-empty-state">Wartet auf Liste</div>`;
        return `<section class="ui-card ctr-upload-card"><h2>Benutzerliste hochladen</h2>${uploadForm("inline", "")}</section>`;
    }

    function renderBody() {
        const body = $("ctr-body");
        const head = $("ctr-grid-head");
        head.innerHTML = "";
        if (state.loadError) {
            body.innerHTML = `<div class="ui-list-error ctr-message">${esc(state.loadError)}</div>`;
            return;
        }
        if (!state.run) {
            body.innerHTML = `<p class="ctr-message">Lädt …</p>`;
            return;
        }
        if (!hasPositions()) {
            body.innerHTML = awaitingHtml();
            return;
        }
        const rows = M.sortRows(M.filterRows(state.rows, state.view), state.view.sort);
        if (view) {
            const out = view.body(rows);
            head.innerHTML = `<section class="ctr-print-head"><h2>${esc($("ctr-title").textContent)}</h2>${runFacts(state.run, true)}`
                + `${out.print || ""}</section>${out.head}`;
            head.scrollLeft = $("ctr-scroll").scrollLeft;
            body.innerHTML = out.body;
            view.afterRender?.();
            return;
        }
        const uncovered = state.rows.some(row => row.kind === "UNCOVERED");
        // Im Druck stehen die Laufinfos über der Tabelle, am Bildschirm in Eyebrow und ⓘ.
        head.innerHTML = `<section class="ctr-print-head"><h2>${esc(state.run.subject?.name)}</h2>${runFacts(state.run, true)}</section>` + diffHead();
        head.scrollLeft = $("ctr-scroll").scrollLeft;
        body.innerHTML = diffTable(rows.filter(row => row.kind === "ACCOUNT"))
            + (uncovered ? uncoveredTable(rows.filter(row => row.kind === "UNCOVERED"), state.rows.filter(row => row.kind === "UNCOVERED").length) : "");
    }

    function render() {
        renderHead();
        renderMeta();
        renderBody();
    }


    // ---------- Aufgeklappte Zeile: Details (lesend) oder Bearbeiten, ohne eigene Karte unter der Zeile ----------

    function sideTag(side) {
        return side ? `<span class="ctr-side is-${side.toLowerCase()}">${esc(sideLabel(side))}</span>` : "";
    }

    function quickButton(kind, label) {
        return kind ? `<button type="button" class="ctr-quick" data-quick="${kind}">${EXTERNAL}${esc(label || M.QUICK_LABELS[kind])}</button>` : "";
    }

    // Aufgabe am Konto, nur Information: Nummer (Link, wenn der Backlog sichtbar ist), Bezeichnung, Backlog, Stand.
    // Erinnern geht über das ✉-Menü der Zeile.
    function taskLine(task) {
        const visible = M.taskAccess(task, ctx.backlogs, ctx.all_backlogs) === "open";
        const number = visible
            ? `<button type="button" class="ctr-link" data-task="${task.id}">#${task.id}</button>`
            : `<span class="ctr-task-no" title="${esc(`Backlog ${task.backlog?.name || ""} nicht sichtbar`)}">#${task.id}</span>`;
        const stand = task.status === "COMPLETED" ? `erledigt${task.completed_by ? ` von ${task.completed_by.name}` : ""}`
            : task.assignee ? `in Bearbeitung bei ${task.assignee.name}` : "offen";
        return `<span class="ctr-task">${number} ${esc(task.label)}<span class="ctr-task-meta">${esc([task.backlog?.name, stand].filter(Boolean).join(" · "))}</span></span>`;
    }

    function resultTitle(row, decision) {
        if (decision.value === "CONFIRMED") return M.CONFIRMS[M.primary(row).finding_code] || M.outcomeOf(decision, row).label;
        if (M.primary(row).flag && decision.remedy_action === "OTHER") return "Maßnahme zur Auffälligkeit";
        return M.REMEDIES[decision.remedy_action]?.label || "";
    }

    function quote(label, text, extra = "") {
        return text ? `<div class="ctr-quote${extra}"><span class="ctr-quote-label">${label}</span><p>${esc(text)}</p></div>` : "";
    }

    function flagQuote(flag, editing) {
        if (!flag) return "";
        const undo = editing ? ` <button type="button" class="ui-link-btn" data-unflag>zurücknehmen</button>` : "";
        return quote(`${WARN}Auffälligkeit · ${esc(flag.by?.name || "")}, ${esc(day(flag.at))}${undo}`, flag.note, " is-flag");
    }

    // Bewertung unter dem Nachweis: Befund (der Missstand), Maßnahme bzw. Ergebnis mit Stand, Kommentar.
    // Ohne Bewertung steht statt der Maßnahme die Einordnung. Bei Bewertungen rechts Ändern/Zurücksetzen.
    function assessmentHtml(row) {
        const item = M.primary(row);
        const decision = item.decision;
        const asked = row.items.flatMap(entry => entry.assist || []);
        const steps = [];
        const finding = M.findingText(row) || M.verdictOf(row, verdictRun()).title;
        const flag = item.flag
            ? `<p class="ctr-assess-text">${esc(item.flag.note)}</p><span class="ctr-assess-meta">erfasst von ${esc(item.flag.by?.name || "")} am ${esc(day(item.flag.at))}</span>` : "";
        const rowState = M.rowState(row);
        const verdict = M.verdictOf(row, verdictRun());
        const findingTone = rowState === "open" || decision?.value === "DEVIATION" ? "error"
            : decision ? "muted" : verdict.tone;
        // Prozesskontrolle: die Einordnung gehört zum Befund, die Maßnahme ist der Kommentar.
        const classifies = Boolean(M.CLASSIFIES);
        const classified = classifies && decision?.value === "DEVIATION" && !item.flag;
        const classification = classified
            ? `<span class="ctr-assess-meta">eingeordnet: <strong>${esc(resultTitle(row, decision))}</strong>${sideTag(M.REMEDIES[decision.remedy_action]?.side)}</span>` : "";
        steps.push({ label: "Befund", tone: findingTone, svg: item.flag ? WARN : ALERT, title: esc(finding), body: flag + classification });
        let aside = "";
        if (decision) {
            const outcome = M.outcomeOf(decision, row);
            const confirmed = decision.value === "CONFIRMED";
            const status = confirmed ? "" : chip(M.STATUS_LABELS[decision.remedy_status] || "", outcome.id === "resolved" ? "warning" : "purple");
            const meta = [decision.by?.name, day(decision.at)].filter(Boolean).map(esc).join(" · ")
                + (decision.remedy_ref ? ` · Beleg <span class="ui-table-mono">${esc(decision.remedy_ref)}</span>` : "");
            if (classifies && !confirmed) {
                steps.push({ label: "Maßnahme", tone: { resolved: "warning", initiated: "purple" }[outcome.id], svg: OUTCOME_ICONS[outcome.id],
                    title: `${esc(decision.comment || "")}${status}`, body: `<span class="ctr-assess-meta">${meta}</span>` });
            } else steps.push({
                label: confirmed ? "Ergebnis" : "Maßnahme",
                tone: { ok: "success", resolved: "warning", initiated: "purple" }[outcome.id],
                svg: OUTCOME_ICONS[outcome.id],
                title: esc(confirmed ? [outcome.label, M.CONFIRMS[item.finding_code]].filter(Boolean).join(": ") : resultTitle(row, decision))
                    + (confirmed ? "" : sideTag(M.REMEDIES[decision.remedy_action]?.side)) + status,
                body: `<span class="ctr-assess-meta">${meta}</span>`,
            });
            if (decision.comment && !(classifies && !confirmed)) {
                steps.push({ label: confirmed ? M.STEP_LABELS.reason : "Kommentar", body: `<p class="ctr-assess-text is-comment">${esc(decision.comment)}</p>` });
            }
            if (canEdit(row)) {
                aside = `<div class="ctr-assess-end"><button type="button" class="btn btn-secondary ctr-btn-sm" data-change>${PENCIL}Ändern</button>`
                    + `<button type="button" class="ui-link-btn" data-reset>Zurücksetzen</button></div>`;
            }
        } else {
            const shown = rowState === "open" ? { tone: "error", text: "Noch nicht bewertet" } : verdict;
            steps.push({ label: "Einordnung", tone: shown.tone, svg: rowState === "blocked" ? LOCK : INFO, title: esc(shown.text) });
            const actions = canEdit(row) ? view?.assessActions?.(row) : "";
            if (actions) aside = `<div class="ctr-assess-end">${actions}</div>`;
        }
        if (asked.length) steps.push({ label: "Mitwirkung", body: `<p class="ctr-assess-text">angefragt bei ${esc(asked.map(entry => entry.to.name).join(", "))}</p>` });
        const grid = steps.map(step => `<span class="ctr-assess-label">${step.label}</span>`
            + `<span class="ctr-assess-icon${step.tone ? ` tone-${step.tone}` : ""}">${step.svg || ""}</span>`
            + `<div class="ctr-assess-value">${step.title ? `<div class="ctr-assess-title">${step.title}</div>` : ""}${step.body || ""}</div>`).join("");
        return `<div class="ctr-assess"><div class="ctr-assess-grid">${grid}</div>${aside}</div>`;
    }

    // Beschriftete Angaben untereinander, ohne Rahmen. Leere Werte fallen weg.
    function facts(rows) {
        return `<dl class="ctr-facts">${rows.filter(entry => entry && entry[1]).map(([label, value]) =>
            `<dt>${label}</dt><dd>${value}</dd>`).join("")}</dl>`;
    }

    // Linke Hälfte: die Quelle der Zeile, nüchtern als Angaben.
    function evidenceHtml(row) {
        const upload = state.run.upload || {};
        return `<h4 class="ctr-origin-head is-system">${DOC}Nachweis</h4>` + facts([
            ["Datei", `<span class="ui-table-mono">${esc(upload.filename)}</span>`],
            ["Zeile", row.list ? `<strong>${row.list.line}</strong>` : `<span class="ctr-origin-empty">nicht enthalten</span>`],
            ["Stand", esc(day(upload.list_date))],
            ["Hochgeladen", upload.uploaded_at ? `${esc(C.formatDateTime(upload.uploaded_at))} von ${esc(upload.uploaded_by?.name)}` : ""],
            ["Geliefert von", esc(state.run.evidence?.list_source || "")],
        ]);
    }

    // Rechte Hälfte bei abgeglichenen Zeilen: ✓ und die Aufgabe, über die der Zugang eingerichtet wurde.
    function grantHtml(row) {
        const sofa = row.sofa;
        const task = sofa.granted_by;
        const visible = M.taskAccess(task, ctx.backlogs, ctx.all_backlogs) === "open";
        const number = visible ? `<button type="button" class="ctr-link" data-task="${task.id}">#${task.id}</button>` : `#${task.id}`;
        const roles = (sofa.via_roles || []).map(role => esc(role.name)).join(", ");
        const done = task.status === "COMPLETED"
            ? `${esc(day(task.completed_at))}${task.completed_by ? ` von ${esc(task.completed_by.name)}` : ""}` : "";
        return `<h4 class="ctr-origin-head is-sofa">${HISTORY}Zugang in SOFA</h4>`
            + `<div class="ctr-grant"><span class="ctr-verdict-icon">${CHECK_CIRCLE}</span><div>`
            + `<p class="ctr-grant-title"><strong>${number} ${esc(task.label)}</strong></p>`
            + facts([["Erledigt", done], ["Grund", roles ? `Rolle ${roles}` : ""], ["Backlog", esc(task.backlog?.name || "")]])
            + `</div></div>`;
    }

    // Rechte Hälfte: Verlauf des Zugangs in SOFA als kleine Zeitleiste.
    function historyHtml(row) {
        const payload = M.primary(row).payload || {};
        const events = M.sofaHistory(row);
        const head = `<h4 class="ctr-origin-head is-sofa">${HISTORY}${row.kind === "UNCOVERED" ? "Zuweisung in SOFA" : "Verlauf in SOFA"}</h4>`;
        const candidates = (payload.name_candidates || []).map(person => `${person.name} (${person.pnr})`).join(", ");
        const extra = [
            payload.resource ? `<p class="ctr-origin-note">${esc(payload.resource.name)} · <span class="ui-table-mono">${esc(payload.resource.technical_identifier)}</span></p>` : "",
            candidates ? `<p class="ctr-origin-note">Gleichnamig in SOFA, ohne Zugang: <strong>${esc(candidates)}</strong></p>` : "",
        ].join("");
        if (!events.length) return `${head}<p class="ctr-origin-empty">Kein Konto in SOFA</p>${extra}`;
        const list = events.map(event => `<li class="ctr-ev is-${event.kind}">`
            + `<time>${event.due ? "fällig " : ""}${esc(day(event.date))}</time>`
            + `<div><strong>${esc(event.title)}</strong>${event.detail ? ` <span class="ctr-ev-detail">${esc(event.detail)}</span>` : ""}`
            + `${event.task ? taskLine(event.task) : ""}</div></li>`).join("");
        return `${head}${extra}<ol class="ctr-timeline">${list}</ol>`;
    }

    // Zeilen unter der Position. Details: oben Nachweis und Verlauf in den Spalten der beiden Hälften, darunter nach
    // einer Trennlinie Befund und Maßnahme (abgeglichene Zeilen ohne diesen Teil). Auffälligkeit erfassen und
    // Bearbeiten: eine Zeile über die ganze Breite.
    function panelTr(row, tone) {
        return (cells, first, last) => `<tr class="ctr-panel-row${tone ? ` tone-${tone}` : ""}${first ? " is-first" : ""}${last ? " is-last" : ""}" data-panel="${row.id}">`
            + `<td class="ctr-mark"></td>${cells}</tr>`;
    }

    function panelRows(row) {
        const span = view?.span || (row.kind === "UNCOVERED" ? 7 : 9);
        const tr = panelTr(row, state.mode === "flag" ? "error" : M.tone(row));
        if (state.mode === "flag" && canFlag(row)) return tr(`<td colspan="${span - 1}">${flagPanel()}</td>`, true, true);
        // Ansichten mit editPrefix zeigen ihre Belege auch über dem Editor (Prozesskontrolle: die Zeile hat nur Kennzahlen).
        if (state.mode === "edit" && canEdit(row)) {
            const prefix = view?.editPrefix?.(row, tr) || "";
            const edit = `<td colspan="${span - 1}"${prefix ? ' class="ctr-assess-cell"' : ""}>${editPanel(row)}</td>`;
            return prefix + tr(edit, !prefix, true);
        }
        if (view?.details) return view.details(row, tr);
        // Abgeglichen: keine Einordnung oben, nur Nachweis und die erledigte Aufgabe.
        const rowState = M.rowState(row);
        if (row.kind === "ACCOUNT" && (rowState === "clean" || rowState === "hint") && row.sofa?.granted_by) {
            return tr(`<td colspan="3">${evidenceHtml(row)}</td><td class="ctr-gutter"></td><td colspan="4">${grantHtml(row)}</td>`, true, true);
        }
        const origin = row.kind === "UNCOVERED"
            ? `<td class="ctr-gutter"></td><td colspan="5">${historyHtml(row)}</td>`
            : `<td colspan="3">${evidenceHtml(row)}</td><td class="ctr-gutter"></td><td colspan="4">${historyHtml(row)}</td>`;
        return tr(origin, true, false) + tr(`<td colspan="${span - 1}" class="ctr-assess-cell">${assessmentHtml(row)}</td>`, false, true);
    }

    // ⚠ an einer abgeglichenen Zeile: erst beschreiben, was auffällt; danach ist die Position offen.
    function flagPanel() {
        const placeholder = M.FLAG_PLACEHOLDER || "Was fällt auf? z. B. Person ausgetreten, Konto noch aktiv";
        return `<div class="ctr-step is-forward"><div class="ctr-step-head"><span class="ctr-step-title">${WARN}Auffälligkeit erfassen</span></div>`
            + `<div class="ctr-ed-bottom"><textarea class="ui-textarea ctr-comment" data-field="flagnote" rows="2" maxlength="${M.FLAG_MAX}" `
            + `placeholder="${esc(placeholder)}" aria-label="Auffälligkeit">${esc(state.flagNote)}</textarea>`
            + `<div class="ctr-ed-actions"><button type="button" class="btn btn-primary" data-flag-save>Als offen markieren</button></div></div>`
            + `<p class="ctr-ed-error" role="alert" data-ed-error></p></div>`;
    }

    function segmented(field, options) {
        return `<div class="ui-segmented" role="group" data-seg="${field}">${options.map(([value, label]) =>
            `<button type="button" data-value="${value}" aria-pressed="${state.form[field] === value}">${esc(label)}</button>`).join("")}</div>`;
    }

    // Listen- und SOFA-Seite eines Paars, egal von welcher Zeile aus zugeordnet wird.
    function matchSides(row) {
        const other = rowOfItem(state.form?.matchId);
        return { list: row.list || other?.list, sofa: row.sofa || other?.sofa };
    }

    // P10: zuerst die Kennung in SOFA korrigieren (SOFA-FN-EDITACC, mit der bisherigen Kennung als Erwartung), erst
    // nach Erfolg die Zuordnung als IDENT_SOFA speichern. Der Kommentar der Bewertung ist die Begründung.
    async function correctIdentifier(row, comment) {
        const { list, sofa } = matchSides(row);
        const resourceId = state.run?.evidence?.account_resource?.id;
        if (!list?.identifier || !sofa?.person?.id || !resourceId) {
            editorError("Kennung lässt sich hier nicht korrigieren");
            return false;
        }
        const built = Contract.buildAccountIdentifierPayload({
            accountIdentifier: list.identifier, comment, expectedAccountIdentifier: sofa.identifier,
        });
        if (!built.ok) {
            editorError(built.message);
            return false;
        }
        if (ctx.mock) return true;
        const { ok, data } = await send(`/api/users/${sofa.person.id}/resources/${resourceId}/account-identifier`, {
            method: "POST", headers: JSON_HEADERS, body: JSON.stringify(built.payload),
        });
        if (!ok) editorError(apiErrorMessage(data, "Kennung konnte nicht korrigiert werden."));
        return ok;
    }

    function partnerLabel(row) {
        if (row.matched) return `${row.sofa?.identifier || "–"} · ${row.sofa?.person?.name || ""}`;
        const other = rowOfItem(state.form.matchId);
        if (!other) return "";
        return other.list ? `${other.list.identifier} · ${M.listName(other.list)}` : `${other.sofa?.identifier || "–"} · ${other.sofa?.person?.name || ""}`;
    }

    function matchPart(row) {
        const form = state.form;
        if (!form.matchId) {
            const buttons = M.matchCandidates(row, state.rows).slice(0, 6).map(entry => {
                const other = entry.row;
                const ident = other.list?.identifier || other.sofa?.identifier || "–";
                const name = other.list ? M.listName(other.list) : other.sofa?.person?.name;
                return `<button type="button" class="ctr-cand" data-match="${M.primary(other).item_id}">`
                    + `<span class="ui-table-mono">${esc(ident)}</span><span>${esc(name)}</span>${entry.suggested ? chip("Vorschlag", "primary") : ""}</button>`;
            }).join("");
            return `<div class="ctr-cands">${buttons}</div>`;
        }
        const change = row.matched ? "" : ` <button type="button" class="ui-link-btn" data-unmatch>ändern</button>`;
        const sides = matchSides(row);
        const listIdent = sides.list?.identifier;
        const fix = form.side === "SOFA" && ctx.can_edit_accounts && listIdent && sides.sofa?.person
            ? `<label class="ctr-check"><input type="checkbox" data-field="fix"${form.fix ? " checked" : ""}> Kennung in SOFA auf <span class="ui-table-mono">${esc(listIdent)}</span> ändern</label>`
            : "";
        return `<div class="ctr-ed-line"><span class="ctr-sign">⇄</span><strong>${esc(partnerLabel(row))}</strong>${change}`
            + `<span class="ctr-ed-label">Fehler in</span>${segmented("side", [["SOFA", "SOFA"], ["SYSTEM", sideLabel("SYSTEM")]])}${fix}</div>`;
    }

    // Schritt 1: Maßnahme wählen. Darüber nur, was für die Wahl zählt (Aufgabe, Namenstreffer, Anfragen).
    function chooseStep(row) {
        const options = M.optionsFor(row, state.rows, state.run).map(option => {
            const confirm = option.confirm ? `<span class="ctr-side is-ok">kein Missstand</span>` : "";
            const suggested = option.suggested ? chip("Vorschlag", "primary") : "";
            return `<button type="button" class="ctr-option${option.confirm ? " is-confirm" : ""}" data-option="${option.id}" aria-pressed="${state.form.option === option.id}">`
                + `<span>${esc(option.label)}</span>${sideTag(option.side)}${confirm}${suggested}</button>`;
        }).join("");
        const task = row.sofa?.task && row.sofa.task.status !== "COMPLETED" ? `<span class="ctr-step-ctx">Aufgabe ${taskLine(row.sofa.task)}</span>` : "";
        const candidates = (M.primary(row).payload?.name_candidates || []).map(person => `${person.name} (${person.pnr})`).join(", ");
        const named = candidates ? `<span class="ctr-step-ctx">Gleichnamig ohne Zugang: <strong>${esc(candidates)}</strong></span>` : "";
        return `<div class="ctr-step-head"><span class="ctr-step-title">${esc(M.STEP_LABELS.choose)}</span>${task}${named}${view?.chooseContext?.(row) || ""}`
            + `</div>`
            + `<div class="ctr-options" role="group" aria-label="${esc(M.STEP_LABELS.choose)}">${options}</div>`;
    }

    // Schritt 2: Angaben zur Wahl; zurück über den Pfeil. Kopf: die Wahl mit Tags. Darunter links Stand bzw. Maßnahme
    // (eingeleitet/behoben direkt am Label, damit man es beim Ausfüllen sieht) und Schnellzugriff, dann Beleg,
    // Kommentar, Buttons. In der Prozesskontrolle ist die Wahl die Einordnung des Befunds, der Kommentar die Maßnahme.
    function detailStep(row) {
        const form = state.form;
        const options = M.optionsFor(row, state.rows, state.run);
        const option = options.find(entry => entry.id === form.option) || { label: M.REMEDIES[form.option]?.label || "" };
        const confirm = option.confirm ? `<span class="ctr-side is-ok">kein Missstand</span>` : "";
        const ready = form.option !== "MATCH" || form.matchId;
        const remedy = ready && form.option !== "CONFIRM";
        const status = !remedy ? ""
            : !M.statusFixed(form.option, row, state.run) ? segmented("status", [["INITIATED", "Eingeleitet"], ["RESOLVED", "Behoben"]])
                : form.status ? chip(M.STATUS_LABELS[form.status], form.status === "RESOLVED" ? "warning" : "purple") : "";
        const quick = remedy ? quickButton(M.REMEDIES[form.option]?.quick) : "";
        const statusLine = status || quick
            ? `<div class="ctr-ed-line ctr-ed-status"><span class="ctr-ed-label">${esc(M.STEP_LABELS.status)}</span>${status}${quick}</div>` : "";
        const placeholder = form.option === "CONFIRM" ? M.STEP_LABELS.reason : M.STEP_LABELS.comment;
        const ref = remedy
            ? `<input type="text" class="ui-input ctr-ref" data-field="ref" value="${esc(form.ref)}" maxlength="${M.REF_MAX}" placeholder="Beleg: Prozess-ID, Ticket" aria-label="Beleg">` : "";
        const back = options.length > 1
            ? `<button type="button" class="ctr-back" data-back>${BACK}${esc(M.STEP_LABELS.change)}</button>` : `<span class="ctr-step-title">Maßnahme</span>`;
        return `<div class="ctr-step-head">${back}`
            + `${M.primary(row).flag && options.length === 1 ? "" : `<strong>${esc(option.label)}</strong>`}${sideTag(option.side ?? M.REMEDIES[form.option]?.side)}${confirm}</div>`
            + (form.option === "MATCH" ? matchPart(row) : "")
            + statusLine
            + (view?.editExtras?.(row) || "")
            + `<div class="ctr-ed-bottom">${ref}<textarea class="ui-textarea ctr-comment" data-field="comment" rows="1" maxlength="${M.COMMENT_MAX}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">${esc(form.comment)}</textarea>`
            + `<div class="ctr-ed-actions">`
            + `<button type="button" class="btn btn-primary" data-save>${form.bulk?.length ? `Für ${form.bulk.length + 1} speichern` : "Speichern"}</button></div></div>`
            + `<p class="ctr-ed-error" role="alert" data-ed-error></p>`;
    }

    function editPanel(row) {
        const detail = state.step === "detail" && state.form.option;
        const anim = state.stepDir ? ` is-${state.stepDir}` : "";
        return `<div class="ctr-step${anim}">${flagQuote(M.primary(row).flag, true)}${detail ? detailStep(row) : chooseStep(row)}</div>`;
    }

    // Druck: Bewertung mit Kommentar als eigene Zeile, am Bildschirm ausgeblendet.
    function printNote(row, span) {
        const decision = M.primary(row).decision;
        if (!decision) return "";
        const remedy = M.REMEDIES[decision.remedy_action];
        const text = [...new Set([M.decisionLabel(decision, row), resultTitle(row, decision)]), remedy?.side ? sideLabel(remedy.side) : "", decision.remedy_ref]
            .filter(Boolean).join(" · ");
        return `<tr class="ctr-print-note"><td class="ctr-mark"></td><td colspan="${span - 1}">${esc(text)}${decision.comment ? ` – ${esc(decision.comment)}` : ""}`
            + ` <span class="ctr-sub">(${esc(decision.by?.name)}, ${esc(C.formatDateTime(decision.at))})</span></td></tr>`;
    }

    function rerenderPanel() {
        const row = rowById(state.openId);
        if (row && view?.rerenderPanel?.(row)) return;
        const rowEl = root.querySelector(`tr[data-row="${state.openId}"]`);
        if (!row || !rowEl) return;
        root.querySelectorAll(`[data-panel="${state.openId}"]`).forEach(el => el.remove());
        rowEl.insertAdjacentHTML("afterend", panelRows(row));
        state.stepDir = "";
    }

    function draftDirty() {
        const row = rowById(state.openId);
        if (!row) return false;
        if (state.mode === "flag") return Boolean(String(state.flagNote || "").trim());
        if (!state.form || state.mode !== "edit") return false;
        return String(state.form.comment || "").trim() !== String(M.formFrom(row).comment || "").trim();
    }

    function editForm(row) {
        const options = M.optionsFor(row, state.rows, state.run);
        const form = { ...M.formFrom(row), fix: true };
        // Nur eine Möglichkeit (Auffälligkeit): direkt zu den Angaben.
        return options.length === 1 && !form.option ? M.selectOption(form, options[0].id, row, state.run) : form;
    }

    // Zeile auf- oder zuklappen; mode: details, edit oder flag. Ein Entwurf wird nicht stillschweigend verworfen.
    function openRow(id, mode) {
        if (state.openId !== null && draftDirty() && !window.confirm("Entwurf verwerfen?")) return;
        const row = rowById(id);
        const same = state.openId === id && state.mode === mode;
        state.flagNote = "";
        if (same || !row || !mode) {
            state.openId = null;
            state.form = null;
        } else {
            state.openId = id;
            state.mode = mode;
            state.form = mode === "edit" ? editForm(row) : null;
            state.step = state.form?.option ? "detail" : "choose";
            state.stepDir = "";
        }
        renderBody();
        root.querySelector(`[data-row="${id}"]`)?.focus({ preventScroll: true });
        if (mode === "flag" && state.openId === id) root.querySelector('[data-field="flagnote"]')?.focus({ preventScroll: true });
    }

    function closePanel() {
        state.openId = null;
        state.form = null;
        state.flagNote = "";
        renderBody();
    }

    // Auffälligkeit speichern: die Position wird Pflicht, es geht direkt weiter zur Maßnahme.
    async function saveFlag() {
        const row = rowById(state.openId);
        const note = String(state.flagNote || "").trim();
        if (!row) return;
        if (!note) {
            editorError("Beschreiben, was auffällt");
            return;
        }
        const { ok, data } = await send(runUrl(`/items/${M.primary(row).item_id}/flag`), {
            method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ note }),
        });
        if (!ok) {
            editorError(apiErrorMessage(data, "Auffälligkeit konnte nicht gespeichert werden."));
            return;
        }
        applyChanged(data);
        state.flagNote = "";
        state.mode = "edit";
        state.form = editForm(rowById(row.id));
        state.step = "detail";
        state.stepDir = "forward";
        render();
        // Die Zeile rückt als offene Position nach oben: mitgehen.
        root.querySelector(`[data-row="${row.id}"]`)?.scrollIntoView({ block: "nearest" });
        root.querySelector('[data-field="comment"]')?.focus({ preventScroll: true });
    }

    async function removeFlag() {
        const row = rowById(state.openId);
        if (!row) return;
        const { ok, data } = await send(runUrl(`/items/${M.primary(row).item_id}/flag`), { method: "DELETE" });
        if (!ok) {
            editorError(apiErrorMessage(data, "Auffälligkeit konnte nicht zurückgenommen werden."));
            return;
        }
        applyChanged(data);
        state.openId = null;
        state.form = null;
        render();
        showFlash("Auffälligkeit zurückgenommen");
    }

    function editorError(message) {
        const target = root.querySelector("[data-ed-error]");
        if (target) target.textContent = message || "";
    }

    function applyChanged(data) {
        const changed = new Map((data.items || []).map(item => [item.item_id, item]));
        state.items = state.items.map(item => changed.get(item.item_id) || item);
        state.rows = M.buildRows(state.items);
        if (data.run) state.run = data.run;
    }

    async function send(url, options) {
        state.pending += 1;
        try {
            return await fetchJson(url, options);
        } finally {
            state.pending -= 1;
        }
    }

    async function saveDecision() {
        const row = rowById(state.openId);
        if (!row) return;
        const result = M.buildDecision(state.form, row, state.run);
        if (result.error) {
            editorError(result.error);
            return;
        }
        const fix = state.form.option === "MATCH" && state.form.side === "SOFA" && state.form.fix && ctx.can_edit_accounts;
        if (fix && !(await correctIdentifier(row, result.payload.comment))) return;
        // Gleiche Bewertung für weitere Positionen mit demselben Befund: eine Anfrage für alle.
        const more = state.form.bulk || [];
        const itemId = M.primary(row).item_id;
        const { ok, data } = await send(more.length ? runUrl("/decisions/bulk") : runUrl(`/items/${itemId}/decision`), {
            method: more.length ? "POST" : "PUT", headers: JSON_HEADERS,
            body: JSON.stringify(more.length ? { ...result.payload, item_ids: [itemId, ...more] } : result.payload),
        });
        if (!ok) {
            const message = apiErrorMessage(data, "Bewertung konnte nicht gespeichert werden.");
            editorError(fix ? `Kennung in SOFA korrigiert, Bewertung nicht gespeichert: ${message}` : message);
            return;
        }
        applyChanged(data);
        state.openId = null;
        state.form = null;
        render();
        const failed = (data.results || []).filter(entry => !entry.ok).length;
        if (fix) showFlash(`Gespeichert · Kennung in SOFA korrigiert${ctx.mock ? " (Mock)" : ""}`);
        else if (more.length) showFlash(`${more.length + 1 - failed} Positionen gespeichert${failed ? ` · ${failed} nicht möglich` : ""}`, failed ? "failure" : undefined);
        else showFlash("Gespeichert");
    }

    async function resetDecision() {
        const row = rowById(state.openId);
        if (!row) return;
        const { ok, data } = await send(runUrl(`/items/${M.primary(row).item_id}/decision`), { method: "DELETE" });
        if (!ok) {
            showFlash(apiErrorMessage(data, "Bewertung konnte nicht zurückgesetzt werden."), "failure");
            return;
        }
        applyChanged(data);
        state.openId = null;
        state.form = null;
        render();
        showFlash("Zurückgesetzt");
    }

    function onPanelClick(event) {
        if (view?.onPanelClick?.(event)) return true;
        // Gleiche Bewertung für weitere Positionen (Chips rendert die Ansicht über editExtras, U27).
        const bulk = event.target.closest("[data-bulk]");
        if (bulk) {
            const id = Number(bulk.dataset.bulk);
            const chosen = new Set(state.form.bulk || []);
            if (chosen.has(id)) chosen.delete(id);
            else chosen.add(id);
            state.form.bulk = [...chosen];
            rerenderPanel();
            return true;
        }
        if (event.target.closest("[data-bulk-all]")) {
            const others = M.bulkCandidates(rowById(state.openId), state.rows).map(other => M.primary(other).item_id);
            state.form.bulk = (state.form.bulk || []).length === others.length ? [] : others;
            rerenderPanel();
            return true;
        }
        const option = event.target.closest("[data-option]");
        if (option) {
            state.form = M.selectOption(state.form, option.dataset.option, rowById(state.openId), state.run);
            state.step = "detail";
            state.stepDir = "forward";
            rerenderPanel();
            root.querySelector('[data-field="comment"]')?.focus({ preventScroll: true });
            return true;
        }
        if (event.target.closest("[data-back]")) {
            state.step = "choose";
            state.stepDir = "back";
            rerenderPanel();
            return true;
        }
        const seg = event.target.closest("[data-seg] [data-value]");
        if (seg) {
            const field = seg.closest("[data-seg]").dataset.seg;
            state.form[field] = seg.dataset.value;
            if (field === "side") state.form.status = seg.dataset.value === "SYSTEM" ? "INITIATED" : "RESOLVED";
            rerenderPanel();
            return true;
        }
        const match = event.target.closest("[data-match]");
        if (match) {
            state.form.matchId = Number(match.dataset.match);
            rerenderPanel();
            return true;
        }
        if (event.target.closest("[data-unmatch]")) {
            state.form.matchId = null;
            rerenderPanel();
            return true;
        }
        if (event.target.closest("[data-change]")) {
            const id = state.openId;
            state.openId = null;
            openRow(id, "edit");
            return true;
        }
        if (event.target.closest("[data-flag-save]")) saveFlag();
        else if (event.target.closest("[data-unflag]")) removeFlag();
        else if (event.target.closest("[data-save]")) saveDecision();
        else if (event.target.closest("[data-reset]")) resetDecision();
        else if (event.target.closest("[data-quick]")) quickAccess(event.target.closest("[data-quick]").dataset.quick);
        else if (event.target.closest("[data-task]")) openTask(event.target.closest("[data-task]").dataset.task);
        else return Boolean(event.target.closest(".ctr-panel-row, [data-panel-host]"));
        return true;
    }

    // Schnellzugriff auf bestehende SOFA-Dialoge (Rollenvergabe, Rollenentzug …) in einem neuen Tab, per Deep Link der
    // Userverwaltung (8.8) mit vorbelegter Rolle. Eine Notiz für die neue Aufgabe gibt es nicht (SD-API K2); den Bezug
    // dokumentiert der Beleg (Prozess-ID). Im Mock gibt es die Personen in SOFA nicht: nur die Meldung mit dem Link.
    function quickAccess(kind) {
        const row = rowById(state.openId);
        if (!row) return;
        const person = row.sofa?.person || M.primary(row).payload?.person || row.person;
        if (!person?.id) {
            showFlash("Keine Person in SOFA zugeordnet.", "failure");
            return;
        }
        const target = view?.quickTarget ? view.quickTarget({ quick: kind, row }, person) : `${M.QUICK_LABELS[kind]} für ${person.name || "–"}`;
        const url = Contract.userLink({ userId: person.id, action: kind, roleId: view?.quickRole ? view.quickRole(row) : null });
        openLink(url, target);
    }

    function openTask(taskId) {
        openLink(Contract.taskLink(taskId), `Aufgabe #${taskId}`);
    }

    function openLink(url, target) {
        if (ctx.mock) showFlash(`Mock: öffnet ${target} in einem neuen Tab (${url})`);
        else window.open(url, "_blank", "noopener");
    }

    // ---------- Nachrichten: ✉-Menü der Zeile ----------
    // Mitwirkung und Erinnerung; jede Nachricht hat einen festen Block (nicht bearbeitbar) und optional eigenen Text.

    const COMPOSE_TITLES = { assist: "Mitwirkung anfragen", task: "An Aufgabe erinnern" };
    // Mailfehler der SD-API (0.4) mit eigenem Text, falls die Meldung fehlt.
    const MAIL_ERRORS = { mail_disabled: "Der Mailversand ist abgeschaltet.", recipient_no_mailbox: "Für diese Person ist kein eindeutiges Postfach hinterlegt." };

    function openContactMenu(button, row) {
        L.openMenu(button, contactsOf(row), id => {
            if (id.startsWith("assist:")) openCompose(row, "assist", { userId: Number(id.slice(7)) });
            else if (id.startsWith("task:")) openCompose(row, "task", { taskId: Number(id.slice(5)) });
        });
    }

    const composeTask = c => M.rowTasks(c.row).find(task => task.id === c.taskId) || null;

    function composeText(c) {
        const row = c.row;
        const item = M.primary(row);
        const query = ctx.mock ? { mock: ctx.mock } : {};
        const links = {
            item: `${window.location.origin}${withParams(`/iks/${state.run.run_id}`, { ...query, item: item.item_id })}`,
            run: `${window.location.origin}${withParams(`/iks/${state.run.run_id}`, query)}`,
        };
        return M.compose(c.kind, { run: state.run, me: ctx.me, task: composeTask(c), scope: c.scope, links, row });
    }

    function composeTo(c) {
        const row = c.row;
        if (c.kind === "assist") return assistPool().find(person => person.id === c.userId)?.name || "";
        const task = composeTask(c);
        return task.assignee ? `${task.assignee.name} (Bearbeiter)` : `Backlog ${task.backlog?.name} (alle)`;
    }

    function renderCompose() {
        const c = state.compose;
        const text = composeText(c);
        const typed = $("ctr-compose-text")?.value ?? c.message ?? "";
        const scope = c.kind === "assist"
            ? `<div class="ctr-compose-row"><span>Betrifft</span><div class="ui-segmented" role="group" data-compose-scope>`
                + [["item", "Diese Position"], ["run", "Ganze Kontrolle"]].map(([value, label]) =>
                    `<button type="button" data-value="${value}" aria-pressed="${c.scope === value}">${label}</button>`).join("") + `</div></div>`
            : "";
        const note = c.kind === "task" ? `<p class="ctr-compose-hint">Wird auch als Notiz in Aufgabe #${c.taskId} gespeichert.</p>` : "";
        $("ctr-mail-title").textContent = COMPOSE_TITLES[c.kind];
        $("ctr-mail-submit").textContent = "Senden";
        $("ctr-mail-body").innerHTML = `<div class="ctr-compose">
                <div class="ctr-compose-row"><span>An</span><strong>${esc(composeTo(c))}</strong></div>
                ${scope}
                ${text.subject ? `<div class="ctr-compose-row"><span>Betreff</span><strong>${esc(text.subject)}</strong></div>` : ""}
                <div class="ctr-compose-msg">
                    <p class="ctr-compose-block" title="Fester Text">${esc(text.block)}</p>
                    <textarea class="ctr-compose-text" id="ctr-compose-text" rows="4" maxlength="${text.limit}" placeholder="Eigener Text (optional)" aria-label="Eigener Text">${esc(typed)}</textarea>
                    <div class="ctr-compose-foot"><span class="ctr-compose-link">${esc(text.link)}</span><span id="ctr-compose-count">${typed.length} / ${text.limit}</span></div>
                </div>
                ${note}
            </div>
            <p class="ctr-ed-error" role="alert" id="ctr-mail-error"></p>`;
    }

    function openCompose(row, kind, extra = {}) {
        state.compose = { row, kind, scope: "item", message: "", ...extra };
        $("ctr-mail-body").innerHTML = "";
        renderCompose();
        $("ctr-mail-dialog").showModal();
        $("ctr-compose-text").focus();
    }

    async function submitCompose() {
        const c = state.compose;
        const message = $("ctr-compose-text").value.trim();
        const item = M.primary(c.row);
        const request = {
            assist: () => [runUrl("/assist"), { user_id: c.userId, item_id: c.scope === "item" ? item.item_id : null, message }],
            task: () => [runUrl(`/items/${item.item_id}/task-reminder`), { message, task_id: c.taskId }],
        }[c.kind]();
        const { ok, data } = await send(request[0], { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request[1]) });
        if (!ok) {
            const code = data?.detail?.code;
            $("ctr-mail-error").textContent = data?.detail?.message || MAIL_ERRORS[code] || apiErrorMessage(data, "Nachricht konnte nicht gesendet werden.");
            return;
        }
        $("ctr-mail-dialog").close();
        // Die Erinnerung steht danach als Notiz im Aufgabenverlauf (9.0 B5): Verlauf beim nächsten Öffnen neu laden.
        if (c.kind === "task") state.taskLogs.delete(data.task_id);
        if (data.items?.length) {
            applyChanged(data);
            render();
        }
        const what = { assist: "Anfrage", task: "Erinnerung" }[c.kind];
        showFlash(`${what} an ${data.to} gesendet${c.kind === "task" ? ", Notiz in der Aufgabe" : ""}${ctx.mock ? " (Mock, keine Mail)" : ""}`);
    }

    // ---------- Upload ----------

    function uploadForm(mode, warning) {
        const today = C.dayKey(new Date().toISOString());
        const samples = ctx.mock
            ? ` · Mock: <a href="${esc(runUrl("/sample", { variant: "valid" }))}">Beispielliste</a>, <a href="${esc(runUrl("/sample", { variant: "invalid" }))}">mit Fehlern</a>`
            : "";
        return `<form class="ctr-upload" data-upload-form="${mode}" novalidate>
            <div class="ctr-upload-fields">
                <label class="ui-field-label">Datei<input type="file" class="ui-input" name="file" accept=".csv,.xlsx"></label>
                <label class="ui-field-label">Stand der Liste<input type="date" class="ui-input" name="list_date" max="${today}"></label>
            </div>
            <p class="ctr-sub">Spalten <code>Kennung</code>, <code>Nachname</code>, <code>Vorname</code> · CSV oder XLSX · <button type="button" class="ui-link-btn" data-template>Vorlage</button>${samples}</p>
            <div class="ctr-upload-errors" data-upload-errors>${warning}</div>
            <div class="ctr-upload-actions"><button type="submit" class="btn ${warning ? "btn-red" : "btn-primary"}">${mode === "replace" ? "Ersetzen" : "Hochladen"}</button></div>
        </form>`;
    }

    function decisionsCount() {
        return state.items.filter(item => item.decision).length;
    }

    function openReplace() {
        state.replaceConfirmed = false;
        const count = decisionsCount();
        const warning = count ? `<p class="ctr-warn">${count === 1 ? "1 Bewertung wird" : `${count} Bewertungen werden`} verworfen</p>` : "";
        $("ctr-upload-dialog-body").innerHTML = uploadForm("replace", warning);
        $("ctr-upload-dialog").showModal();
    }

    async function submitUpload(form) {
        const mode = form.dataset.uploadForm;
        const errors = form.querySelector("[data-upload-errors]");
        const file = form.elements.file.files[0];
        const listDate = form.elements.list_date.value;
        if (!file || !listDate) {
            errors.innerHTML = `<p class="ctr-warn">Datei und Stand der Liste wählen</p>`;
            return;
        }
        const replace = mode === "replace" && (decisionsCount() > 0 || state.replaceConfirmed);
        const body = new FormData();
        body.append("file", file);
        body.append("list_date", listDate);
        body.append("replace", replace ? "true" : "false");
        const button = form.querySelector("[type=submit]");
        button.disabled = true;
        const { ok, data } = await send(runUrl("/upload"), { method: "POST", body });
        button.disabled = false;
        if (!ok) {
            const detail = data?.detail || {};
            if (detail.code === "upload_invalid") {
                // `message` der SD-API ist der erste Fehler; die Überschrift formuliert SOFA selbst (9.0 B3).
                const list = detail.errors || [];
                const count = detail.error_count || list.length;
                errors.innerHTML = list.some(entry => entry.line)
                    ? `<p class="ctr-warn">Die Liste enthält Fehler (${count})</p>`
                        + `<ul class="ctr-error-list">${list.map(entry =>
                            `<li>${entry.line ? `Zeile ${entry.line}: ` : ""}${esc(entry.message)}</li>`).join("")}</ul>`
                    : `<p class="ctr-warn">${esc(list[0]?.message || detail.message)}</p>`;
            } else if (detail.code === "decisions_exist") {
                state.replaceConfirmed = true;
                errors.innerHTML = `<p class="ctr-warn">${detail.count} Bewertungen werden verworfen</p>`;
                button.textContent = "Trotzdem ersetzen";
                button.className = "btn btn-red";
            } else {
                errors.innerHTML = `<p class="ctr-warn">${esc(apiErrorMessage(data, "Liste konnte nicht hochgeladen werden."))}</p>`;
            }
            return;
        }
        if ($("ctr-upload-dialog").open) $("ctr-upload-dialog").close();
        state.run = data.run;
        state.openId = null;
        state.form = null;
        state.view.quick = null;
        await loadItems();
        render();
        const findings = Object.values(data.findings || {}).reduce((sum, count) => sum + count, 0);
        const notes = (data.warnings || []).map(entry => entry.message);
        showFlash([`${data.rows} Zeilen · ${data.matched} zugeordnet · ${findings} Befunde`, ...notes].join(" · "));
    }

    function downloadTemplate() {
        const blob = new Blob(["﻿Kennung;Nachname;Vorname\n"], { type: "text/csv;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "benutzerliste_vorlage.csv";
        link.click();
        URL.revokeObjectURL(link.href);
    }

    // ---------- Abschluss ----------

    function openComplete() {
        const sum = M.summary(state.rows);
        const last = view?.completeRows ? view.completeRows(sum) : `<dt>Liste</dt><dd>Stand ${esc(day(state.run.upload?.list_date))}</dd>`;
        $("ctr-complete-body").innerHTML = `<dl class="ctl-rows">
                <dt>Pflichtpositionen</dt><dd>${sum.decided} / ${sum.required} entschieden</dd>
                <dt>Abweichungen</dt><dd>${sum.deviations}${sum.initiated ? ` · ${sum.initiated} eingeleitet` : ""}</dd>
                ${last}
            </dl>
            <label class="ui-field-label">Kommentar<textarea class="ui-textarea" id="ctr-complete-comment" rows="3" maxlength="${M.COMMENT_MAX}"></textarea></label>
            <p class="ctr-ed-error" role="alert" id="ctr-complete-error"></p>`;
        $("ctr-complete-dialog").showModal();
    }

    async function submitComplete() {
        const comment = $("ctr-complete-comment").value.trim();
        const button = $("ctr-complete-submit");
        button.disabled = true;
        const { ok, data } = await send(runUrl("/complete"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ comment }) });
        button.disabled = false;
        if (!ok) {
            const blockers = data?.detail?.blockers;
            $("ctr-complete-error").textContent = blockers?.length ? blockers.map(C.blockerText).join(" · ")
                : apiErrorMessage(data, "Kontrolle konnte nicht abgeschlossen werden.");
            return;
        }
        $("ctr-complete-dialog").close();
        state.run = data;
        await loadItems();
        render();
        showFlash("Abgeschlossen und versiegelt");
    }

    // ---------- Laden, Drucken, Ereignisse ----------

    async function loadItems() {
        if (!hasPositions()) {
            state.items = [];
            state.rows = [];
            return;
        }
        const { ok, data } = await fetchJson(runUrl("/items"));
        state.loadError = ok ? "" : apiErrorMessage(data, "Positionen konnten nicht geladen werden.");
        state.items = ok ? data.items || [] : [];
        state.rows = M.buildRows(state.items);
    }

    async function load() {
        const { ok, data } = await fetchJson(runUrl());
        if (!ok) {
            state.loadError = apiErrorMessage(data, "Kontrolle konnte nicht geladen werden.");
        } else {
            state.run = data;
            await loadItems();
            view?.afterLoad?.();
        }
        // Link aus der Mitwirkungsmail: Position aufklappen und hinscrollen.
        const target = Number(new URLSearchParams(window.location.search).get("item"));
        const row = target ? rowOfItem(target) : null;
        if (row) {
            state.openId = row.id;
            state.mode = mainAction(row) || "details";
            state.form = state.mode === "edit" ? { ...M.formFrom(row), fix: true } : null;
        }
        render();
        if (row) root.querySelector(`[data-row="${row.id}"]`)?.scrollIntoView({ block: "center" });
    }

    function printAll() {
        const saved = { ...state.view };
        state.view = { ...state.view, quick: null, search: "" };
        state.openId = null;
        state.form = null;
        renderBody();
        window.addEventListener("afterprint", () => {
            state.view = saved;
            renderBody();
        }, { once: true });
        window.print();
    }

    function onHeadMenu(id) {
        if (id === "download") window.location.href = runUrl("/upload");
        if (id === "replace") openReplace();
    }

    function bind() {
        // Kopf: Buttons stehen fest im Template, renderHead blendet sie nur ein und aus.
        L.bindPopover($("ctr-info-btn"), $("ctr-info-pop"));
        L.bindPopover($("ctr-done-btn"), $("ctr-done-pop"));
        $("ctr-done-btn").addEventListener("click", verifyIntegrity);
        $("ctr-done-pop").addEventListener("click", event => {
            const copy = event.target.closest("[data-copy]");
            if (!copy) return;
            navigator.clipboard?.writeText(copy.dataset.copy)
                .then(() => showFlash(`${copy.dataset.copyLabel || "Wert"} kopiert`))
                .catch(() => showFlash("Kopieren nicht möglich", "failure"));
        });
        $("ctr-print-btn").addEventListener("click", printAll);
        $("ctr-complete-btn").addEventListener("click", event => {
            if (event.currentTarget.getAttribute("aria-disabled") !== "true") openComplete();
        });
        // Kopf und Körper sind getrennte Tabellen: waagerechtes Scrollen mitführen.
        $("ctr-scroll").addEventListener("scroll", event => { $("ctr-grid-head").scrollLeft = event.currentTarget.scrollLeft; });
        $("ctr-more-btn").addEventListener("click", event => {
            event.stopPropagation();
            L.openMenu(event.currentTarget, state.menu, onHeadMenu);
        });
        $("ctr-mail-submit").addEventListener("click", submitCompose);
        $("ctr-mail-body").addEventListener("click", event => {
            const scope = event.target.closest("[data-compose-scope] [data-value]");
            if (!scope) return;
            state.compose.scope = scope.dataset.value;
            renderCompose();
        });
        $("ctr-mail-body").addEventListener("input", event => {
            if (event.target.id !== "ctr-compose-text") return;
            $("ctr-compose-count").textContent = `${event.target.value.length} / ${event.target.maxLength}`;
        });

        $("ctr-search").addEventListener("input", event => {
            state.view.search = event.target.value;
            renderMeta();
            renderBody();
        });

        root.addEventListener("click", event => {
            if (event.target.closest("dialog")) return;
            if (view?.onClick?.(event)) return;
            if (state.openId !== null && onPanelClick(event)) return;
            const act = event.target.closest("[data-act]");
            if (act) {
                const id = Number(act.closest("tr[data-row]").dataset.row);
                if (act.dataset.act === "flag") openRow(id, "flag");
                else if (act.dataset.act === "contact") {
                    event.stopPropagation();
                    openContactMenu(act, rowById(id));
                } else openRow(id, act.dataset.act === "edit" ? "edit" : "details");
                return;
            }
            // Statusspalte: nur Anzeige.
            if (event.target.closest(".ctr-mark")) return;
            const sort = event.target.closest("[data-sort]");
            if (sort) {
                const key = sort.dataset.sort;
                const current = state.view.sort;
                state.view.sort = { key, dir: current.key === key && current.dir === "asc" ? "desc" : "asc" };
                renderBody();
                return;
            }
            const quick = event.target.closest("[data-qf]");
            if (quick) {
                state.view.quick = state.view.quick === quick.dataset.qf ? null : quick.dataset.qf;
                renderMeta();
                renderBody();
                return;
            }
            if (event.target.closest("[data-template]")) return downloadTemplate();
            const row = event.target.closest("tr[data-row]");
            if (row && !event.target.closest("a")) {
                const target = rowById(Number(row.dataset.row));
                const main = target ? mainAction(target) : null;
                if (main) openRow(target.id, main);
            }
        });

        root.addEventListener("keydown", event => {
            const row = event.target.closest?.("tr[data-row]");
            if (row && event.target === row && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                const target = rowById(Number(row.dataset.row));
                const main = target ? mainAction(target) : null;
                if (main) openRow(target.id, main);
            }
            if (event.key === "Escape" && state.openId !== null && !document.querySelector("dialog[open]") && !draftDirty()) {
                closePanel();
            }
        });

        root.addEventListener("input", event => {
            const field = event.target.dataset?.field;
            if (state.form && (field === "comment" || field === "ref")) state.form[field] = event.target.value;
            if (field === "flagnote") state.flagNote = event.target.value;
        });

        root.addEventListener("change", event => {
            if (state.form && event.target.dataset?.field === "fix") state.form.fix = event.target.checked;
        });

        root.addEventListener("submit", event => {
            const form = event.target.closest("[data-upload-form]");
            if (!form) return;
            event.preventDefault();
            submitUpload(form);
        });

        root.querySelectorAll("dialog").forEach(dialog => {
            window.SofaDialog?.closeOnBackdrop(dialog);
            dialog.addEventListener("click", event => {
                if (event.target.closest("[data-dialog-close]")) dialog.close();
                if (event.target.closest("[data-template]")) downloadTemplate();
            });
        });
        $("ctr-complete-submit").addEventListener("click", submitComplete);

        // Warnung beim Schließen nur bei offenem Kommentarentwurf oder laufender Anfrage (U8).
        window.addEventListener("beforeunload", event => {
            if (state.pending > 0 || draftDirty()) {
                event.preventDefault();
                event.returnValue = "";
            }
        });

        const persona = $("ctr-persona");
        if (ctx.mock && ctx.personas?.length) {
            persona.innerHTML = ctx.personas.map(p => `<option value="${esc(p.key)}"${p.key === ctx.mock ? " selected" : ""}>`
                + `Mock: ${esc(p.label)}</option>`).join("");
            persona.hidden = false;
            persona.addEventListener("change", () => { window.location.search = `?mock=${encodeURIComponent(persona.value)}`; });
        }
    }

    // Schnittstelle für die Ansichten je Kontrollart (ControlRunViews.PROCESS, .ROLE): Zustand, Modell und die Bausteine
    // des Gerüsts. Hooks der Ansicht (alle optional außer body): span, title, searchPlaceholder, facts, body, afterRender,
    // afterLoad, mark, rowClass, details, editPrefix, editExtras, chooseContext, onClick, onPanelClick, rerenderPanel,
    // quickTarget, quickRole (Rolle für den Deep Link), completeRows.
    const kit = {
        ctx, state, M, C, L, $, root, esc, chip, day, JSON_HEADERS,
        icons: { CHECK, ALERT, WARN, CHECK_CIRCLE, HISTORY, INFO, MAIL, PENCIL, LOCK, CLOCK, DOC, EXTERNAL },
        fetchJson, apiErrorMessage, runUrl, send, applyChanged, showFlash: (...args) => showFlash(...args),
        render, renderMeta, renderBody, rerenderPanel, openRow, closePanel, rowById,
        canEdit, canFlag, editable, verdictRun, periodText, sortTh, rowShell, iconButton, statusIcon, outcomeMark, personMeta, facts,
        assessmentHtml, editPanel, flagPanel, panelTr, quote,
    };
    view = window.ControlRunViews?.[ctx.control_type]?.(kit) || null;

    bind();
    render();
    load();
}());
