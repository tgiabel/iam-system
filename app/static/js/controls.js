// Kontrollen: Zeitachse der Kontrollläufe mit Detailpanel. Logik in controls_model.js.
(function () {
    "use strict";

    const Model = window.ControlsModel;
    const { escapeHtml, fetchJson, withParams, apiErrorMessage } = window.SofaUtils;
    const root = document.getElementById("controls-page");
    if (!root || !Model) return;

    const ctx = JSON.parse(document.getElementById("controls-page-data").textContent || "{}");
    const apiBase = ctx.mock ? "/api/controls-mock" : "/api/controls";
    const apiParams = ctx.mock ? { scenario: ctx.mock } : {};
    const STORAGE_KEY = "sofa.controls.view";
    const $ = id => document.getElementById(id);

    const state = {
        runs: [],
        planned: [],
        view: Model.normalizeView(loadView()),
        today: Model.dayKey(new Date().toISOString()),
        panelItem: null,
        loadError: "",
    };

    function loadView() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        } catch (error) {
            return null;
        }
    }

    function saveView() {
        const { granularity, type, onlyMine } = state.view;
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ granularity, type, onlyMine }));
        } catch (error) {
            console.debug("Ansicht konnte nicht gespeichert werden.", error);
        }
    }

    // ---------- Bausteine ----------

    const icon = path => `<svg class="ui-icon-sm" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
    const CHEVRON = icon('<path d="M6 9l6 6 6-6"/>');
    const COPY = icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>');

    function chip(label, tone = "neutral", title = "") {
        const tip = title ? ` title="${escapeHtml(title)}"` : "";
        return `<span class="ui-chip ui-chip-sm ui-chip-${tone}"${tip}>${escapeHtml(label)}</span>`;
    }

    const CHECK = icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>');
    const ALERT = icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>');

    // Statusbadge (ui-status-badge), auf Kachel und im Panel gleich.
    function statusBadge(item) {
        const { label, cls, icon: glyph } = Model.statusOf(item);
        const svg = { check: CHECK, alert: ALERT }[glyph] || "";
        return `<span class="ui-status-badge ui-status-badge-sm ${cls} ctl-status">${svg}${escapeHtml(label)}</span>`;
    }

    const CAPACITY_LABELS = { REVIEWER: "Prüfer", DEPUTY: "Vertretung" };

    // Leiste wie im Kontrollfenster: entschieden, für mich gesperrt (eigene, ohne Entscheider), offen.
    function progressBar(item) {
        const bar = Model.barParts(item);
        const segment = (count, cls) => count ? `<span class="ctl-seg ${cls}" style="flex-grow:${count}"></span>` : "";
        const label = `${bar.decided} von ${bar.required} entschieden${bar.blocked ? `, ${bar.blocked} gesperrt` : ""}`;
        return `<span class="ctl-bar" role="img" aria-label="${label}">`
            + segment(bar.decided, "is-decided") + segment(bar.blocked, "is-blocked") + segment(bar.open, "is-open") + `</span>`;
    }

    // ---------- Kachel ----------

    function itemKey(item) {
        return Model.isPlanned(item) ? `p:${state.planned.indexOf(item)}` : `r:${item.run_id}`;
    }

    // Fußzeile offener Läufe: Fälligkeit, bei „In Bearbeitung“ dazu seit wann und von wem.
    function cardMeta(item, stage) {
        const day = value => escapeHtml(Model.formatDay(Model.dayKey(value), false));
        const due = Model.dueInfo(item, state.today);
        const dueText = item.overdue ? `Fällig ${day(item.due_at)}` : escapeHtml(due?.text || "");
        const tone = due?.tone ? ` is-${due.tone}` : "";
        const lines = [`<span class="ctl-due${tone}">${dueText}</span>`];
        if (stage === "progress" && item.started_at) {
            lines.push(`<span>Seit ${day(item.started_at)} · ${escapeHtml(Model.contributorsText(item.contributors))}</span>`);
        }
        return lines.join("");
    }

    function figures(parts) {
        return parts.map(part => `<span><strong>${part.count}</strong> ${escapeHtml(part.label)}</span>`).join("");
    }

    // Erledigt: Befunde in der Mitte, darunter dezent wann und von wem.
    function doneBody(item) {
        const parts = Model.resultParts(item);
        const result = parts.length ? figures(parts) : `<span>Ohne Befund</span>`;
        const at = Model.formatDay(Model.dayKey(item.completed?.at));
        return `<span class="ctl-card-result${parts.length ? "" : " is-clean"}">${result}</span>`
            + `<span class="ctl-card-meta"><span>Kontrolliert am ${escapeHtml(at)} von ${escapeHtml(Model.contributorsText(item.contributors))}</span></span>`;
    }

    function cardBar(item) {
        const progress = item.progress || {};
        if (!progress.required) return "";
        return `<span class="ctl-card-progress">${progressBar(item)}<span>${progress.decided} / ${progress.required}</span></span>`;
    }

    // Offen und In Bearbeitung: Kennzahlen wie beim erledigten Lauf, darunter Leiste, Hinweise und Fälligkeit.
    // Die Prüferrolle steht nur, wenn sie nicht die eigene ist.
    function openBody(item, stage) {
        const parts = Model.openParts(item);
        const result = parts.length ? figures(parts) : `<span>Wartet auf Liste</span>`;
        const capacity = item.my_capacity === "DEPUTY" ? chip("Vertretung", "accent") : "";
        const flags = capacity + Model.flags(item).map(flag => chip(flag.label, flag.tone)).join("");
        const covered = escapeHtml(Model.coveredLabel(item.period));
        const role = item.my_capacity === "REVIEWER" ? "" : ` · ${escapeHtml(item.reviewer_role?.name)}`;
        return `<span class="ctl-card-sub">prüft ${covered}${role}</span>`
            + `<span class="ctl-card-result is-live${parts.length ? "" : " is-clean"}">${result}</span>`
            + cardBar(item)
            + (flags ? `<span class="ctl-card-flags">${flags}</span>` : "")
            + `<span class="ctl-card-meta">${cardMeta(item, stage)}</span>`;
    }

    function plannedBody(item) {
        return `<span class="ctl-card-sub">prüft ${escapeHtml(Model.coveredLabel(item.period))} · ${escapeHtml(item.reviewer_role?.name)}</span>`;
    }

    function renderCard(item) {
        const stage = Model.stageOf(item);
        const classes = ["ctl-card", `is-${stage}`];
        if (item.overdue) classes.push("is-overdue");
        if (!item.my_capacity) classes.push("is-foreign");
        const head = `<span class="ctl-card-head"><span class="ctl-card-kicker">${escapeHtml(Model.SUBJECT_LABELS[item.control_type])}</span>`
            + `${stage === "planned" ? "" : statusBadge(item)}</span>`
            + `<span class="ctl-card-title">${escapeHtml(item.subject?.name)}</span>`;
        const body = stage === "done" ? doneBody(item) : stage === "planned" ? plannedBody(item) : openBody(item, stage);
        return `<article class="${classes.join(" ")}">
            <button type="button" class="ctl-card-main" data-open="${itemKey(item)}">
                ${head}${body}
            </button>
        </article>`;
    }

    // ---------- Zeitachse ----------

    function renderTimeline() {
        const timeline = $("ctl-timeline");
        if (state.loadError) {
            timeline.innerHTML = `<div class="ui-list-error">${escapeHtml(state.loadError)}</div>`;
            return;
        }
        const { sections, hiddenPlanned } = Model.buildSections(state.runs, state.planned, state.view, state.today);
        if (!sections.length) {
            timeline.innerHTML = `<div class="ui-empty-state">Keine Kontrollen</div>`;
            return;
        }
        const more = hiddenPlanned || state.view.allPlanned
            ? `<div class="ctl-more"><button type="button" class="ui-link-btn" data-more-planned>${state.view.allPlanned
                ? "Nur nächste anzeigen" : `Weitere bevorstehende (${hiddenPlanned})`}</button></div>`
            : "";
        timeline.innerHTML = more + sections.map(section => {
            const label = section.kind === "planned" ? `Bevorstehend · ${section.title}` : section.title;
            const current = section.kind === "current" ? chip("Aktuell", "primary") : "";
            return `<section class="ctl-section is-${section.kind}${section.open ? " is-open" : ""}">
                <button type="button" class="ctl-section-head" data-toggle-section="${escapeHtml(section.key)}" aria-expanded="${section.open}">
                    <span class="ctl-dot" aria-hidden="true"></span>
                    <span class="ctl-section-title">${escapeHtml(label)}</span>
                    ${current}
                    <span class="ctl-section-summary">${escapeHtml(Model.sectionSummaryText(section))}</span>
                    <span class="ctl-section-chevron">${CHEVRON}</span>
                </button>
                ${section.open ? renderColumns(section) : ""}
            </section>`;
        }).join("");
    }

    // Spalten je Monat (bzw. Quartal), flach auf der Seite.
    function renderColumns(section) {
        return `<div class="ctl-columns" style="--ctl-cols:${section.columns.length}">${section.columns.map(column => `
            <div class="ctl-column${column.items.length ? "" : " is-empty"}">
                <h3 class="ctl-column-head">${escapeHtml(column.label)}${column.items.length ? ` <span>${column.items.length}</span>` : ""}</h3>
                <div class="ctl-column-cards">${column.items.map(renderCard).join("")}</div>
            </div>`).join("")}
        </div>`;
    }

    function renderToolbar() {
        const { view } = state;
        root.querySelectorAll("#ctl-type [data-type]").forEach(button => {
            button.setAttribute("aria-pressed", String(button.dataset.type === view.type));
        });
        root.querySelectorAll("#ctl-granularity [data-granularity]").forEach(button => {
            button.setAttribute("aria-pressed", String(button.dataset.granularity === view.granularity));
        });
        $("ctl-only-mine").setAttribute("aria-pressed", String(view.onlyMine));
        const counts = Model.quickCounts(state.runs, view);
        $("ctl-quick").innerHTML = Model.QUICK_FILTERS.map(filter => {
            const count = counts[filter.id];
            const classes = ["ui-quick-filter", count ? filter.className || "" : "is-zero"].filter(Boolean).join(" ");
            return `<button type="button" class="${classes}" data-quick="${filter.id}" aria-pressed="${view.quick === filter.id}">`
                + `<strong>${count}</strong> ${escapeHtml(filter.label)}</button>`;
        }).join("");
    }

    function render() {
        renderToolbar();
        renderTimeline();
    }

    // ---------- Detailpanel ----------

    function fact(label, value, small = "") {
        return `<div class="dp-fact"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>`
            + `${small ? `<small>${small}</small>` : ""}</div>`;
    }

    function block(title, body, extraClass = "") {
        return `<section class="dp-pblock${extraClass}"><div class="dp-pblock-head"><h3>${escapeHtml(title)}</h3></div>${body}</section>`;
    }

    function rows(entries) {
        const visible = entries.filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== 0);
        if (!visible.length) return "";
        return `<dl class="ctl-rows">${visible.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;
    }

    function people(list) {
        if (!list?.length) return `<span class="dp-muted">Kein Inhaber</span>`;
        return `<span class="ctl-people">${list.map(person => chip(person.name)).join("")}</span>`;
    }

    function periodFact(item) {
        return fact("Prüfzeitraum", Model.coveredLabel(item.period));
    }

    function setPanelHead(item, ident, chips) {
        $("ctl-panel-kicker").textContent = Model.TYPE_LABELS[item.control_type];
        $("ctl-panel-title").textContent = item.subject?.name || "";
        $("ctl-panel-ident").textContent = ident;
        $("ctl-panel-chips").innerHTML = chips.join("");
    }

    function renderPlannedPanel(item) {
        setPanelHead(item, "", [statusBadge(item)]);
        $("ctl-panel-body").innerHTML = `<div class="dp-facts">${fact("Erzeugung", Model.formatDay(item.planned_at))}${periodFact(item)}</div>`
            + block("Verantwortung", rows([
                ["Prüferrolle", escapeHtml(item.reviewer_role?.name)],
                ["Du", item.my_capacity ? escapeHtml(CAPACITY_LABELS[item.my_capacity]) : null],
            ]));
        const actions = $("ctl-panel-actions");
        actions.innerHTML = ctx.can_admin
            ? `<button type="button" class="btn btn-secondary" data-trigger>Jetzt erzeugen</button>`
            : "";
    }

    function progressBlock(run) {
        const progress = run.progress || {};
        if (run.status === "AWAITING_UPLOAD") return "";
        const title = "Fortschritt";
        if (run.status === "COMPLETED") {
            return block("Ergebnis", rows([
                ["Positionen", String(progress.required)],
                ["Befunde", progress.findings ? String(progress.findings) : "keine"],
                ["Abweichungen", progress.deviations ? String(progress.deviations) : "keine"],
            ]));
        }
        const bar = `<div class="ctl-panel-progress">${progressBar(run)}`
            + `<span>${progress.decided} von ${progress.required} entschieden</span></div>`;
        return block(title, bar + rows([
            ["Befunde", progress.findings ? String(progress.findings) : null],
            ["Abweichungen", progress.deviations ? String(progress.deviations) : null],
            ["Eigene, gesperrt", progress.self_blocked ? String(progress.self_blocked) : null],
            ["Ohne Entscheider", progress.no_decider ? String(progress.no_decider) : null],
        ]));
    }

    function uploadBlock(run) {
        if (run.control_type !== "SYSTEM") return "";
        const upload = run.upload;
        if (!upload) return block("Benutzerliste", `<p class="dp-muted ctl-note">Wartet auf Liste</p>`, " is-accent");
        return block("Benutzerliste", rows([
            ["Stand", escapeHtml(Model.formatDay(upload.list_date))],
            ["Zeilen", `${upload.rows} · ${upload.matched} zugeordnet`],
            ["Datei", `<span class="dp-ident">${escapeHtml(upload.filename)}</span>`],
            ["Hochgeladen", `${escapeHtml(upload.uploaded_by?.name)}, ${escapeHtml(Model.formatDateTime(upload.uploaded_at))}`],
        ]));
    }

    function responsibilityBlock(run) {
        const entries = [["Prüferrolle", `<strong>${escapeHtml(run.reviewer_role?.name)}</strong> ${people(run.reviewer_role?.holders)}`]];
        // Vertretung (3.6): Prüferrolle der Prüferrolle, gleiche Rechte, benachrichtigt nur bei Eskalation.
        const deputy = run.deputy_role;
        entries.push(["Vertretung", deputy ? `<strong>${escapeHtml(deputy.name)}</strong> ${people(deputy.holders)}` : "–"]);
        if (run.escalated_at) entries.push(["Eskaliert", escapeHtml(Model.formatDateTime(run.escalated_at))]);
        entries.push(["Du", run.my_capacity ? escapeHtml(CAPACITY_LABELS[run.my_capacity]) : "Einsicht"]);
        const GAPS = { control_role_without_holders: "Prüferrolle ohne Inhaber", no_decider: "Positionen ohne Entscheider" };
        const gap = GAPS[run.config_gap?.code] ? `<p class="ctl-note is-error">${GAPS[run.config_gap.code]}</p>` : "";
        return block("Verantwortung", gap + rows(entries));
    }

    function workBlock(run) {
        if (!run.contributors?.length) return "";
        const list = run.contributors.map(person => `<li><span>${escapeHtml(person.name)}</span>`
            + `<span class="dp-muted">${person.decisions} · ${escapeHtml(Model.formatDateTime(person.last_at))}</span></li>`).join("");
        const started = run.started_at ? `<p class="dp-muted ctl-note">Begonnen ${escapeHtml(Model.formatDateTime(run.started_at))}</p>` : "";
        return block("Bearbeitung", `${started}<ul class="ctl-people-list">${list}</ul>`);
    }

    function completionBlock(run) {
        if (run.status !== "COMPLETED") {
            const blockers = run.actions?.complete_blockers || [];
            if (!blockers.length) return "";
            return block("Bis zum Abschluss", `<ul class="ctl-blockers">${blockers.map(b => `<li>${escapeHtml(Model.blockerText(b))}</li>`).join("")}</ul>`);
        }
        const done = run.completed || {};
        const integrity = run.integrity || {};
        const verified = integrity.verified === true ? chip("Prüfsumme bestätigt", "success")
            : integrity.verified === false ? chip("Prüfsumme weicht ab", "error") : "";
        const seal = integrity.seal_digest
            ? `<div class="ctl-seal"><code class="dp-ident">${escapeHtml(integrity.seal_digest)}</code>`
                + `<button type="button" class="ui-flat-button ui-flat-button--icon" data-copy="${escapeHtml(integrity.seal_digest)}" aria-label="Siegel kopieren" title="Kopieren">${COPY}</button></div>`
            : "";
        return block("Abschluss", rows([
            ["Abgeschlossen", `${escapeHtml(done.by?.name)}, ${escapeHtml(Model.formatDateTime(done.at))}`],
            ["Kommentar", run.completion_comment ? escapeHtml(run.completion_comment) : null],
        ]) + `<div class="ctl-seal-head"><span>Siegel</span>${verified}</div>${seal}`);
    }

    function renderRunPanel(run) {
        const chips = [statusBadge(run)];
        if (run.my_capacity === "DEPUTY") chips.push(chip("Vertretung", "accent"));
        setPanelHead(run, run.display_id, chips);

        const dueInfo = Model.dueInfo(run, state.today);
        const due = fact("Fällig", Model.formatDay(Model.dayKey(run.due_at)), dueInfo?.tone ? chip(dueInfo.text, dueInfo.tone) : "");
        const created = fact("Erzeugt", Model.formatDay(Model.dayKey(run.created_at)),
            run.trigger_kind === "MANUAL" ? "manuell" : "");
        $("ctl-panel-body").innerHTML = `<div class="dp-facts">${periodFact(run)}${due}${created}</div>`
            + uploadBlock(run) + progressBlock(run) + completionBlock(run) + responsibilityBlock(run) + workBlock(run);

        // Kontrollfenster im eigenen Tab (U7).
        const label = run.status === "COMPLETED" ? "Nachweis öffnen" : run.my_capacity ? "Kontrolle öffnen" : "Ansehen";
        const primary = run.my_capacity && run.status !== "COMPLETED" ? "btn-primary" : "btn-secondary";
        $("ctl-panel-actions").innerHTML = `<button type="button" class="btn ${primary}" data-open-run="${run.run_id}">${label}</button>`;
    }

    async function openPanel(key) {
        const overlay = $("ctl-panel-overlay");
        const planned = key.startsWith("p:") ? state.planned[Number(key.slice(2))] : null;
        state.panelItem = planned || { run_id: Number(key.slice(2)) };
        if (planned) {
            renderPlannedPanel(planned);
        } else {
            $("ctl-panel-body").innerHTML = `<p class="dp-muted ctl-note">Lädt …</p>`;
            $("ctl-panel-actions").innerHTML = "";
            const { ok, data } = await fetchJson(withParams(`${apiBase}/runs/${state.panelItem.run_id}`, apiParams));
            if (!ok) {
                $("ctl-panel-body").innerHTML = `<div class="ui-list-error">${escapeHtml(apiErrorMessage(data, "Kontrolle konnte nicht geladen werden."))}</div>`;
            } else {
                renderRunPanel(data);
            }
        }
        overlay.classList.add("active");
        overlay.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
    }

    function closePanel() {
        const overlay = $("ctl-panel-overlay");
        overlay.classList.remove("active");
        overlay.setAttribute("aria-hidden", "true");
        document.body.classList.remove("modal-open");
        state.panelItem = null;
    }

    function confirmTrigger() {
        $("ctl-panel-actions").innerHTML = `<span class="ctl-confirm-text">Prüfzeitraum endet heute</span>`
            + `<button type="button" class="btn btn-secondary" data-trigger-cancel>Abbrechen</button>`
            + `<button type="button" class="btn btn-primary" data-trigger-confirm>Erzeugen</button>`;
    }

    async function triggerRun() {
        const item = state.panelItem;
        const payload = { control_type: item.control_type, subject_id: item.subject?.id ?? null };
        const { ok, data } = await fetchJson(withParams(`${apiBase}/runs`, apiParams), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!ok) {
            showFlash(apiErrorMessage(data, "Kontrolle konnte nicht erzeugt werden."), "failure");
            renderPlannedPanel(item);
            return;
        }
        await load();
        showFlash(`${data.display_id} erzeugt`);
        openPanel(`r:${data.run_id}`);
    }

    // Fester Fenstername je Lauf: ein zweiter Klick holt denselben Tab nach vorn.
    function openRunTab(runId) {
        const query = ctx.mock ? `?mock=${encodeURIComponent(ctx.mock)}` : "";
        window.open(`/iks/${encodeURIComponent(runId)}${query}`, `sofa-control-${runId}`)?.focus();
    }

    // ---------- Laden und Ereignisse ----------

    async function load() {
        const { ok, data } = await fetchJson(withParams(`${apiBase}/runs`, apiParams));
        state.loadError = ok ? "" : apiErrorMessage(data, "Kontrollen konnten nicht geladen werden.");
        state.runs = ok ? data.items || [] : [];
        state.planned = ok ? data.planned || [] : [];
        render();
    }

    function updateView(patch) {
        state.view = Model.normalizeView({ ...state.view, ...patch });
        saveView();
        render();
    }

    function bind() {
        $("ctl-search").addEventListener("input", event => updateView({ search: event.target.value }));
        $("ctl-type").addEventListener("click", event => {
            const button = event.target.closest("[data-type]");
            if (button) updateView({ type: button.dataset.type });
        });
        $("ctl-granularity").addEventListener("click", event => {
            const button = event.target.closest("[data-granularity]");
            if (button) updateView({ granularity: button.dataset.granularity, toggled: {} });
        });
        $("ctl-only-mine").addEventListener("click", () => updateView({ onlyMine: !state.view.onlyMine }));
        $("ctl-quick").addEventListener("click", event => {
            const button = event.target.closest("[data-quick]");
            if (button) updateView({ quick: state.view.quick === button.dataset.quick ? null : button.dataset.quick });
        });
        $("ctl-timeline").addEventListener("click", event => {
            const toggle = event.target.closest("[data-toggle-section]");
            if (toggle) {
                const key = toggle.dataset.toggleSection;
                const open = toggle.getAttribute("aria-expanded") === "true";
                updateView({ toggled: { ...state.view.toggled, [key]: !open } });
                return;
            }
            if (event.target.closest("[data-more-planned]")) {
                updateView({ allPlanned: !state.view.allPlanned });
                return;
            }
            const card = event.target.closest("[data-open]");
            if (card) openPanel(card.dataset.open);
        });

        const overlay = $("ctl-panel-overlay");
        overlay.addEventListener("click", event => {
            if (event.target === overlay || event.target.closest("[data-panel-close]")) closePanel();
            if (event.target.closest("[data-trigger]")) confirmTrigger();
            if (event.target.closest("[data-trigger-cancel]")) renderPlannedPanel(state.panelItem);
            if (event.target.closest("[data-trigger-confirm]")) triggerRun();
            const openRun = event.target.closest("[data-open-run]");
            if (openRun) openRunTab(openRun.dataset.openRun);
            const copy = event.target.closest("[data-copy]");
            if (copy) {
                navigator.clipboard?.writeText(copy.dataset.copy)
                    .then(() => showFlash("Siegel kopiert"))
                    .catch(() => showFlash("Kopieren nicht möglich", "failure"));
            }
        });
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && overlay.classList.contains("active")) closePanel();
        });

        if (ctx.can_view_all) {
            $("ctl-only-mine").hidden = false;
            const config = $("ctl-config");
            config.href = ctx.mock ? `/iks/config?mock=${encodeURIComponent(ctx.mock)}` : "/iks/config";
            config.hidden = false;
            // Archiv der alten IKS-Berichte nur gegen die echte API (der Mock hat keins).
            $("ctl-archive").hidden = Boolean(ctx.mock);
        }
        const persona = $("ctl-persona");
        if (ctx.mock && ctx.personas?.length) {
            persona.innerHTML = ctx.personas.map(p => `<option value="${escapeHtml(p.key)}"${p.key === ctx.mock ? " selected" : ""}>`
                + `Mock: ${escapeHtml(p.label)}</option>`).join("");
            persona.hidden = false;
            persona.addEventListener("change", () => { window.location.search = `?mock=${encodeURIComponent(persona.value)}`; });
        }
    }

    $("ctl-search").value = state.view.search;
    bind();
    load();
}());
