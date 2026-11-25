// IKS-Konfiguration (/iks/config): je Kontrollart Gruppen als ruhige Karten, jede Zeile ein Gegenstand mit
// Prüferrolle, Vertretung (abgeleitet) und Takt. Lücken zeigt die Stelle, an der etwas fehlt; „keine Kontrolle“ steht
// blass. Prüferrolle und Takt ändert ein Klick direkt in der Zeile, mehrere Zeilen die Auswahl über den Punkt links.
// Jede Änderung ist ein PUT /config (alles oder nichts).
(function () {
    "use strict";

    const root = document.getElementById("control-config-page");
    if (!root) return;
    const ctx = JSON.parse(document.getElementById("control-config-data").textContent || "{}");
    const M = window.ControlConfigModel;
    const L = window.SofaList;
    const { escapeHtml: esc, fetchJson, withParams, apiErrorMessage } = window.SofaUtils;
    const $ = id => document.getElementById(id);
    const apiBase = ctx.mock ? "/api/controls-mock" : "/api/controls";
    const apiParams = ctx.mock ? { scenario: ctx.mock } : {};
    const url = path => withParams(`${apiBase}${path}`, apiParams);
    const TYPE_KEY = "sofa.controls.config.type";
    const JSON_HEADERS = { "Content-Type": "application/json" };

    const state = {
        data: null,
        loadError: "",
        view: { ...readType(), quick: null, reviewer: null },
        selected: new Set(),
        logs: null,
    };

    // Reiter und Suche: ?type=&q= aus den Detailseiten (Link am Turnus), sonst der zuletzt gewählte Reiter.
    function readType() {
        const query = new URLSearchParams(window.location.search);
        const linked = query.get("type");
        if (M.TYPES.some(type => type.id === linked)) {
            const search = query.get("q") || "";
            ["type", "q"].forEach(key => query.delete(key));
            window.history.replaceState(null, "", `${window.location.pathname}${query.toString() ? `?${query}` : ""}`);
            return { type: linked, search };
        }
        try {
            const value = window.localStorage.getItem(TYPE_KEY);
            return { type: M.TYPES.some(type => type.id === value) ? value : "role", search: "" };
        } catch {
            return { type: "role", search: "" };
        }
    }

    function storeType(value) {
        try {
            window.localStorage.setItem(TYPE_KEY, value);
        } catch {
            // ohne Speicher bleibt es bei der Voreinstellung
        }
    }

    // Bearbeiten nur mit SOFA-FN-CTRL-ADMIN; SOFA kennt das Recht selbst (Seitenkontext).
    const canEdit = () => Boolean(state.data && ctx.can_admin);
    const rows = () => M.rowsOf(state.data, state.view.type);
    const rowByKey = key => rows().find(row => row.subject_key === key);

    // ---------- Kopf und Filterleiste ----------

    function renderToolbar() {
        root.querySelectorAll("#ccf-type [data-type]").forEach(button => {
            const type = button.dataset.type;
            button.setAttribute("aria-pressed", String(type === state.view.type));
            const label = M.TYPES.find(entry => entry.id === type).label;
            button.innerHTML = `${esc(label)}${M.gapCount(state.data, type) ? '<span class="ccf-tab-gap" aria-label="mit Lücken"></span>' : ""}`;
        });
        const settings = state.data?.settings;
        const button = $("ccf-settings");
        button.hidden = !settings;
        if (settings) {
            button.textContent = settings.active_from
                ? `Frist ${settings.completion_days} T · ab ${M.german(settings.active_from)}`
                : `Frist ${settings.completion_days} T · nicht aktiv`;
            button.disabled = !canEdit();
        }
    }

    // Lücken, ohne Kontrolle und wer wie viel prüft; alles Filter, die Prüferrollen heben beim Überfahren ihre Zeilen.
    function renderLens() {
        const lens = $("ccf-lens");
        const all = rows();
        lens.hidden = !state.data || state.view.type === "process";
        if (lens.hidden) return;
        const counts = M.quickCounts(all, state.view);
        const quick = M.QUICK_FILTERS.map(filter => {
            const count = counts[filter.id];
            return `<button type="button" class="ccf-lens-chip is-${filter.id}${count ? "" : " is-zero"}" data-quick="${filter.id}" aria-pressed="${state.view.quick === filter.id}">`
                + `<span class="ccf-dot is-${filter.id === "gaps" ? "gap" : "off"}"></span><strong>${count}</strong>${esc(filter.label)}</button>`;
        }).join("");
        const reviewers = M.reviewerSummary(all, state.view.search).map(role =>
            `<button type="button" class="ccf-lens-chip is-reviewer" data-reviewer="${role.id}" aria-pressed="${state.view.reviewer === role.id}">`
            + `${esc(role.name)}<strong>${role.count}</strong></button>`).join("");
        lens.innerHTML = `${quick}${reviewers ? `<span class="ccf-lens-sep"></span><span class="ccf-lens-label">Prüft</span>${reviewers}` : ""}`;
    }

    // ---------- Raster ----------

    const COLUMNS = {
        role: [["name", "Rolle"], ["control", "Prüferrolle"], ["deputy", "Vertretung"], ["interval", "Takt"], ["size", "Zuweisungen"]],
        system: [["name", "System"], ["control", "Prüferrolle"], ["deputy", "Vertretung"], ["interval", "Takt"], ["source", "Liste"], ["account", "Konto"]],
        process: [["name", "Gegenstand"], ["control", "Prüferrolle"], ["deputy", "Vertretung"], ["interval", "Takt"]],
    };

    function avatars(role, small) {
        const holders = role?.holders || [];
        const size = small ? " is-sm" : "";
        if (!holders.length) return `<span class="ccf-avatars"><span class="ccf-avatar is-empty${size}"></span></span>`;
        const shown = holders.slice(0, 3).map(person => `<span class="ccf-avatar${size}">${esc(M.initials(person.name))}</span>`).join("");
        const more = holders.length > 3 ? `<span class="ccf-avatar is-more${size}">+${holders.length - 3}</span>` : "";
        return `<span class="ccf-avatars">${shown}${more}</span>`;
    }

    // Prüferrolle: Inhaber als Kreise und Name; fehlt sie, ein gestrichelter roter Platzhalter.
    function controlCell(row) {
        const role = row.control_role;
        const editable = canEdit() ? ` data-edit="role" aria-haspopup="menu"` : ` tabindex="-1"`;
        if (!role) {
            const gap = (row.gaps || []).includes("no_control_role");
            return `<button type="button" class="ccf-slot${gap ? " is-gap" : ""}" data-tip="gap:no_control_role"${editable}>`
                + `${canEdit() ? "+" : "—"}</button>`;
        }
        return `<button type="button" class="ccf-person" data-reviewer-of="${role.id}" data-tip="holders:control"${editable}>`
            + `${avatars(role, false)}<span class="ccf-person-name">${esc(role.name)}</span></button>`;
    }

    function deputyCell(row) {
        const role = row.deputy_role;
        if (!role) return `<span class="ccf-none">—</span>`;
        return `<span class="ccf-person is-deputy" data-tip="holders:deputy">${avatars(role, true)}<span class="ccf-person-name">${esc(role.name)}</span></span>`;
    }

    // Takt: zwölf Monatsstriche in Dreiergruppen; gefüllt, wo ein Lauf entsteht. Fehlt der Turnus, sind sie rot umrandet.
    function intervalCell(row) {
        const ticks = M.cadence(row.control_interval);
        const missing = !row.control_interval;
        const label = missing ? "" : row.control_interval === "NONE" ? "aus" : M.INTERVALS[row.control_interval];
        const fixed = state.view.type === "process";
        const editable = canEdit() && !fixed ? ` data-edit="interval" aria-haspopup="menu"` : ` tabindex="-1"`;
        const bars = (ticks || Array(12).fill(0)).map(on => `<i${on ? ' class="on"' : ""}></i>`).join("");
        const classes = ["ccf-cadence", missing ? "is-gap" : "", row.control_interval === "NONE" ? "is-none" : "", fixed ? "is-fixed" : ""]
            .filter(Boolean).join(" ");
        return `<button type="button" class="${classes}" data-tip="interval"${editable}><span class="ccf-ticks">${bars}</span>`
            + `<span>${esc(label)}</span></button>`;
    }

    function cell(row, key) {
        const gaps = row.gaps || [];
        switch (key) {
        case "name":
            return `<span class="ccf-name">${esc(row.name)}</span>${row.short_name ? `<span class="ccf-code">${esc(row.short_name)}</span>` : ""}`;
        case "control": return controlCell(row);
        case "deputy": return deputyCell(row);
        case "interval": return intervalCell(row);
        case "source": return row.control_list_source ? `<span class="ccf-soft">${esc(row.control_list_source)}</span>` : `<span class="ccf-none">—</span>`;
        case "account":
            if (row.account_resource) return `<code class="ccf-ident">${esc(row.account_resource.technical_identifier)}</code>`;
            return gaps.includes("no_account_resource")
                ? `<span class="ccf-slot is-gap" data-tip="gap:no_account_resource"></span>` : `<span class="ccf-none">—</span>`;
        case "size": return `<span class="ccf-size">${esc(String(row.assignments ?? ""))}</span>`;
        default: return "";
        }
    }

    function stateButton(attrs, stateClass, pressed, label) {
        if (!canEdit()) return `<span class="ccf-state ${stateClass}"></span>`;
        return `<button type="button" class="ccf-state ${stateClass}" ${attrs} aria-pressed="${pressed}" aria-label="${esc(label)}"></button>`;
    }

    function rowHtml(row, columns) {
        const selected = state.selected.has(row.subject_key);
        const status = M.stateOf(row);
        const classes = ["ccf-row", `is-${status}`, selected ? "is-selected" : ""].filter(Boolean).join(" ");
        return `<div class="${classes}" role="row" data-key="${esc(row.subject_key)}" data-reviewer="${row.control_role?.id ?? ""}">`
            + `<div class="ccf-cell ccf-col-state">${stateButton(`data-select="${esc(row.subject_key)}"`, `is-${status}`, selected, `${row.name} wählen`)}</div>`
            + columns.map(([key]) => `<div class="ccf-cell ccf-col-${key}" role="cell">${cell(row, key)}</div>`).join("")
            + "</div>";
    }

    function groupHtml(group, columns) {
        const keys = group.rows.map(row => row.subject_key);
        const chosen = keys.filter(key => state.selected.has(key)).length;
        const counts = M.stateCounts(group.rows);
        const total = group.rows.length;
        const bar = ["ok", "gap", "off"].filter(key => counts[key])
            .map(key => `<i class="is-${key}" style="flex:${counts[key]}"></i>`).join("");
        const level = state.view.type === "system" ? `<span class="ccf-level ccf-level-${esc(group.id.toLowerCase() || "none")}"></span>` : "";
        const select = stateButton(`data-group="${esc(group.id)}"`, chosen === total ? "is-all" : chosen ? "is-some" : "is-group",
            chosen === total, `${group.label} wählen`);
        const head = group.label
            ? `<header class="ccf-group-head"><div class="ccf-col-state">${select}</div>`
                + `<h2>${level}${esc(group.label)}</h2><span class="ccf-group-count">${total}</span>`
                + `<span class="ccf-group-bar" data-tip="group:${esc(group.id)}">${bar}</span></header>`
            : "";
        return `<section class="ccf-group" role="rowgroup">${head}${group.rows.map(row => rowHtml(row, columns)).join("")}</section>`;
    }

    function renderBoard() {
        const board = $("ccf-board");
        const type = state.view.type;
        board.className = `ccf-board is-${type}${canEdit() ? " is-editable" : ""}${state.selected.size ? " has-selection" : ""}`;
        if (!state.data) {
            board.innerHTML = `<p class="ccf-empty">${esc(state.loadError || "Lädt …")}</p>`;
            return;
        }
        const columns = COLUMNS[type];
        const groups = M.groupRows(M.filterRows(rows(), state.view), type);
        const head = `<div class="ccf-cols"><span class="ccf-col-state"></span>${columns.map(([key, label]) => `<span class="ccf-col-${key}">${esc(label)}</span>`).join("")}</div>`;
        board.innerHTML = groups.length
            ? head + groups.map(group => groupHtml(group, columns)).join("")
            : `${head}<p class="ccf-empty">Keine Treffer</p>`;
    }

    // ---------- Hervorheben derselben Prüferrolle ----------

    function focusReviewer(id) {
        const board = $("ccf-board");
        board.classList.toggle("is-focus", Boolean(id));
        board.querySelectorAll(".ccf-row").forEach(row => row.classList.toggle("is-match", Boolean(id) && row.dataset.reviewer === String(id)));
    }

    // ---------- Speichern ----------

    async function save(entries, done) {
        const { ok, data } = await fetchJson(url("/config"), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ entries }) });
        if (!ok) {
            showFlash(errorText(data), "failure");
            return false;
        }
        state.data = data;
        state.logs = null;
        done?.();
        render();
        showFlash(entries.length === 1 ? "Gespeichert" : `${entries.length} gespeichert`);
        return true;
    }

    // 422 config_invalid nennt die Fehler je Eintrag; die Meldung zeigt den ersten mit Gegenstand.
    function errorText(data) {
        const errors = data?.detail?.errors || [];
        if (!errors.length) return apiErrorMessage(data, "Nicht gespeichert.");
        const first = errors[0];
        const name = rowByKey(first.subject_key)?.name || first.subject_key;
        return `Nichts gespeichert · ${name}: ${first.message}${errors.length > 1 ? ` (+${errors.length - 1})` : ""}`;
    }

    // ---------- Bearbeiten in der Zeile ----------

    function editRole(anchor, row) {
        const items = M.roleOptions(state.data, new Set([row.subject_key]))
            .map(option => ({ id: String(option.id), label: option.name, checked: option.id === row.control_role?.id }));
        L.openMenu(anchor, items, id => {
            if (Number(id) !== row.control_role?.id) save([{ subject_key: row.subject_key, control_role_id: Number(id) }]);
        }, { align: "start" });
    }

    function editInterval(anchor, row) {
        const items = Object.entries(M.INTERVALS).map(([id, label]) => ({
            id, label: id === "NONE" ? "Keine Kontrolle" : label, checked: id === row.control_interval,
        }));
        L.openMenu(anchor, items, id => {
            if (id !== row.control_interval) save([{ subject_key: row.subject_key, control_interval: id }]);
        }, { align: "start" });
    }

    // ---------- Auswahl und Leiste ----------

    function renderBulk() {
        const bar = $("ccf-bulk");
        const count = state.selected.size;
        bar.hidden = !count || !canEdit();
        if (bar.hidden) return;
        const type = state.view.type;
        $("ccf-bulk-count").textContent = `${count} ausgewählt`;
        const role = $("ccf-bulk-role");
        const current = role.value;
        role.innerHTML = `<option value="">Prüferrolle</option>`
            + M.roleOptions(state.data, state.selected).map(option => `<option value="${option.id}">${esc(option.name)}</option>`).join("");
        role.value = [...role.options].some(option => option.value === current) ? current : "";
        const interval = $("ccf-bulk-interval");
        interval.hidden = type === "process";
        if (!interval.options.length) {
            interval.innerHTML = `<option value="">Takt</option>`
                + Object.entries(M.INTERVALS).map(([id, label]) => `<option value="${id}">${id === "NONE" ? "Keine Kontrolle" : esc(label)}</option>`).join("");
        }
        $("ccf-bulk-source").hidden = type !== "system";
        syncApply();
    }

    function bulkForm() {
        return {
            control_role_id: $("ccf-bulk-role").value,
            control_interval: $("ccf-bulk-interval").value,
            control_list_source: $("ccf-bulk-source").value,
        };
    }

    function syncApply() {
        $("ccf-bulk-apply").disabled = !M.buildEntries(state.selected, bulkForm(), state.view.type).length;
    }

    function clearSelection() {
        state.selected.clear();
        $("ccf-bulk-role").value = "";
        $("ccf-bulk-interval").value = "";
        $("ccf-bulk-source").value = "";
    }

    function toggle(keys, on) {
        keys.forEach(key => (on ? state.selected.add(key) : state.selected.delete(key)));
        renderBoard();
        renderBulk();
    }

    async function applyBulk() {
        const entries = M.buildEntries(state.selected, bulkForm(), state.view.type);
        if (!entries.length) return;
        $("ccf-bulk-apply").disabled = true;
        if (!await save(entries, clearSelection)) syncApply();
    }

    // ---------- Einstellungen und Protokoll ----------

    function openSettings() {
        if (!canEdit()) return;
        const form = $("ccf-settings-form");
        form.elements.completion_days.value = state.data.settings.completion_days;
        form.elements.active_from.value = state.data.settings.active_from || "";
        $("ccf-settings-error").textContent = "";
        $("ccf-settings-dialog").showModal();
    }

    async function saveSettings(event) {
        event.preventDefault();
        const form = event.target;
        const entry = { subject_key: "settings", completion_days: Number(form.elements.completion_days.value),
            active_from: form.elements.active_from.value || null };
        const { ok, data } = await fetchJson(url("/config"), { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ entries: [entry] }) });
        if (!ok) {
            $("ccf-settings-error").textContent = data?.detail?.errors?.[0]?.message || apiErrorMessage(data, "Nicht gespeichert.");
            return;
        }
        state.data = data;
        state.logs = null;
        $("ccf-settings-dialog").close();
        render();
        showFlash("Gespeichert");
    }

    function logHtml(entries) {
        if (!entries.length) return `<p class="dp-muted">Noch keine Änderungen.</p>`;
        return `<ol class="ccf-log">${M.groupLogs(entries).map(entry => {
            const many = entry.subjects.length > 1;
            const title = many ? `${entry.subjects.length} Gegenstände` : entry.subjects[0];
            return `<li>
                <div class="ccf-log-head"><strong>${esc(title)}</strong><span>${esc(M.german(entry.at))} ${esc(String(entry.at).slice(11, 16))}</span></div>
                ${many ? `<div class="ccf-log-subjects">${esc(entry.subjects.join(", "))}</div>` : ""}
                <div>${esc(M.FIELD_LABELS[entry.field] || entry.field)}: <span class="ccf-soft">${esc(M.logValue(entry, "old"))}</span> → ${esc(M.logValue(entry, "new"))}</div>
                <div class="ccf-soft">${esc(entry.by?.name || "")}</div>
            </li>`;
        }).join("")}</ol>`;
    }

    async function openLog() {
        const overlay = $("ccf-log-overlay");
        overlay.classList.add("active");
        overlay.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
        const body = $("ccf-log-body");
        if (state.logs) {
            body.innerHTML = logHtml(state.logs);
            return;
        }
        body.innerHTML = `<p class="dp-muted">Lädt …</p>`;
        // Neueste 200 (Höchstwert der SD-API); ältere Einträge liest die Seite nicht nach.
        const { ok, data } = await fetchJson(withParams(`${apiBase}/config/logs`, { ...apiParams, limit: 200 }));
        if (!ok) {
            body.innerHTML = `<p class="dp-muted">${esc(apiErrorMessage(data, "Protokoll nicht verfügbar."))}</p>`;
            return;
        }
        state.logs = data.items || [];
        body.innerHTML = logHtml(state.logs);
    }

    function closeLog() {
        const overlay = $("ccf-log-overlay");
        overlay.classList.remove("active");
        overlay.setAttribute("aria-hidden", "true");
        document.body.classList.remove("modal-open");
    }

    // ---------- Tooltips ----------

    function holdersTip(role) {
        if (!role) return "";
        return role.holders.length
            ? L.tipGroup(role.name, role.holders.map(person => `<li>${esc(person.name)}</li>`))
            : `${esc(role.name)}: keine Inhaber`;
    }

    function tip(target) {
        const value = target.dataset.tip;
        const row = rowByKey(target.closest("[data-key]")?.dataset.key);
        if (value === "settings") return "Bearbeitungsfrist und Start der Kontrollen";
        if (value === "log") return "Änderungsprotokoll";
        if (value.startsWith("gap:")) return esc(M.GAPS[value.slice(4)] || "");
        if (value === "holders:control") return holdersTip(row?.control_role);
        if (value === "holders:deputy") return holdersTip(row?.deputy_role);
        if (value === "interval") {
            if (!row?.control_interval) return esc(M.GAPS.no_interval);
            if (row.control_interval === "NONE") return "Keine Kontrolle";
            if (row.next_run) return `Nächster Lauf ${esc(M.german(row.next_run))}`;
            return state.data?.settings?.active_from ? "" : "Kontrollen nicht aktiv";
        }
        if (value.startsWith("group:")) {
            const group = M.groupRows(M.filterRows(rows(), state.view), state.view.type).find(entry => entry.id === value.slice(6));
            if (!group) return "";
            const counts = M.stateCounts(group.rows);
            return [counts.ok && `${counts.ok} aktiv`, counts.gap && `${counts.gap} mit Lücke`, counts.off && `${counts.off} ohne Kontrolle`]
                .filter(Boolean).join(" · ");
        }
        return "";
    }

    // ---------- Laden, Ereignisse ----------

    function render() {
        renderToolbar();
        renderLens();
        renderBoard();
        renderBulk();
    }

    async function load() {
        const { ok, data } = await fetchJson(url("/config"));
        if (ok) state.data = data;
        else state.loadError = apiErrorMessage(data, "Konfiguration konnte nicht geladen werden.");
        render();
    }

    // Nach einem Filterwechsel bleiben nur gewählte Zeilen, die noch zu sehen sind.
    function updateView(patch) {
        Object.assign(state.view, patch);
        const visible = new Set(M.filterRows(rows(), state.view).map(row => row.subject_key));
        [...state.selected].forEach(key => { if (!visible.has(key)) state.selected.delete(key); });
        render();
    }

    // Überfahren einer Prüferrolle (Zeile oder Filter) hebt alle Zeilen mit derselben Prüferrolle hervor.
    function bindHover(container, selector, attr) {
        container.addEventListener("mouseover", event => {
            const target = event.target.closest(selector);
            if (target) focusReviewer(target.dataset[attr]);
        });
        container.addEventListener("mouseout", event => {
            const target = event.target.closest(selector);
            if (target && !target.contains(event.relatedTarget)) focusReviewer(null);
        });
    }

    function onBoardClick(event) {
        if (!canEdit()) return;
        const group = event.target.closest("[data-group]");
        if (group) {
            const groupRows = M.groupRows(M.filterRows(rows(), state.view), state.view.type)
                .find(entry => entry.id === group.dataset.group)?.rows || [];
            const keys = groupRows.map(row => row.subject_key);
            toggle(keys, !keys.every(key => state.selected.has(key)));
            return;
        }
        const select = event.target.closest("[data-select]");
        if (select) {
            toggle([select.dataset.select], !state.selected.has(select.dataset.select));
            return;
        }
        const edit = event.target.closest("[data-edit]");
        if (edit) {
            event.stopPropagation();
            const row = rowByKey(edit.closest("[data-key]").dataset.key);
            if (edit.dataset.edit === "role") editRole(edit, row);
            else editInterval(edit, row);
        }
    }

    function bind() {
        $("ccf-type").addEventListener("click", event => {
            const button = event.target.closest("[data-type]");
            if (!button || button.dataset.type === state.view.type) return;
            storeType(button.dataset.type);
            clearSelection();
            updateView({ type: button.dataset.type, quick: null, reviewer: null });
            $("ccf-board").scrollTop = 0;
        });
        $("ccf-search").value = state.view.search;
        $("ccf-search").addEventListener("input", event => updateView({ search: event.target.value }));
        const lens = $("ccf-lens");
        lens.addEventListener("click", event => {
            const quick = event.target.closest("[data-quick]");
            if (quick) updateView({ quick: state.view.quick === quick.dataset.quick ? null : quick.dataset.quick });
            const reviewer = event.target.closest("[data-reviewer]");
            if (reviewer) {
                const id = Number(reviewer.dataset.reviewer);
                updateView({ reviewer: state.view.reviewer === id ? null : id });
            }
        });
        bindHover(lens, "[data-reviewer]", "reviewer");
        bindHover($("ccf-board"), "[data-reviewer-of]", "reviewerOf");
        $("ccf-board").addEventListener("click", onBoardClick);
        ["ccf-bulk-role", "ccf-bulk-interval"].forEach(id => $(id).addEventListener("change", syncApply));
        $("ccf-bulk-source").addEventListener("input", syncApply);
        $("ccf-bulk-apply").addEventListener("click", applyBulk);
        $("ccf-bulk-clear").addEventListener("click", () => {
            clearSelection();
            render();
        });
        $("ccf-settings").addEventListener("click", openSettings);
        $("ccf-settings-form").addEventListener("submit", saveSettings);
        $("ccf-settings-dialog").addEventListener("click", event => {
            if (event.target.closest("[data-dialog-close]")) $("ccf-settings-dialog").close();
        });
        $("ccf-log").addEventListener("click", openLog);
        $("ccf-log-overlay").addEventListener("click", event => {
            if (event.target === event.currentTarget || event.target.closest("[data-panel-close]")) closeLog();
        });
        document.addEventListener("keydown", event => {
            if (event.key !== "Escape") return;
            if ($("ccf-log-overlay").classList.contains("active")) closeLog();
            else if (state.selected.size) {
                clearSelection();
                render();
            }
        });
        L.bindTips(root, tip);

        const persona = $("ccf-persona");
        if (ctx.mock && ctx.personas?.length) {
            persona.innerHTML = ctx.personas.map(p => `<option value="${esc(p.key)}"${p.key === ctx.mock ? " selected" : ""}>`
                + `Mock: ${esc(p.label)}</option>`).join("");
            persona.hidden = false;
            persona.addEventListener("change", () => { window.location.search = `?mock=${encodeURIComponent(persona.value)}`; });
        }
    }

    bind();
    render();
    load();
}());
