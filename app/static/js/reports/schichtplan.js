// Schichtplan: ein Abruf je Personenfilter, Woche, Suche und Pins nur lokal. Inhalte nur als Text ins DOM.
document.addEventListener("DOMContentLoaded", function () {
    "use strict";

    const Model = window.SchichtplanModel;
    const API = "/api/reporting/schichtplan";
    const DATE_TIME = new Intl.DateTimeFormat("de-DE", {
        timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
    const initial = Model.readUrl(window.location.search);
    const state = {
        report: null,
        error: null,
        loading: false,
        requestId: 0,
        week: initial.week,       // Rohwert aus dem Link, bis er bestätigt oder verlassen wird
        weekStart: null,          // angezeigte Woche (Montag), nur wenn gültig
        persons: initial.persons, // exakte person_id-Filter aus dem Link
        pins: [],                 // nur in dieser geöffneten Ansicht
        term: "",
    };

    const $ = id => document.getElementById(id);
    const dom = {
        search: $("spSearch"), prev: $("spPrev"), next: $("spNext"), current: $("spCurrent"),
        weekLabel: $("spWeekLabel"), count: $("spCount"), stand: $("spStand"), warnings: $("spWarnings"),
        filters: $("spFilters"), pins: $("spPins"), pinCount: $("spPinCount"), unpinAll: $("spUnpinAll"),
        state: $("spState"), card: $("spCard"), caption: $("spCaption"), head: $("spHead"), body: $("spBody"),
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function formatDate(value) {
        return `${Model.shortDate(value)}${value.slice(0, 4)}`;
    }

    function formatUtc(value) {
        // Nur *_utc sind UTC; ein fehlender Offset wird hier deshalb als UTC gelesen.
        const text = String(value || "");
        const parsed = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`);
        return Number.isNaN(parsed.getTime()) ? text : DATE_TIME.format(parsed);
    }

    // ---------- Laden ----------

    async function load() {
        const requestId = ++state.requestId;
        state.loading = true;
        state.error = null;
        render();
        if (state.persons.length > Model.MAX_PERSON_FILTERS) {
            finish(requestId, null, {message: `Der Link enthält mehr als ${Model.MAX_PERSON_FILTERS} Personenfilter.`});
            return;
        }
        const query = Model.apiQuery(state.persons);
        try {
            const response = await fetch(query ? `${API}?${query}` : API, {
                headers: {Accept: "application/json"}, credentials: "same-origin",
            });
            let body = null;
            try {
                body = await response.json();
            } catch (_) { /* Antwort ohne JSON */ }
            if (!response.ok) {
                finish(requestId, null, describeError(response.status, body && body.detail));
                return;
            }
            finish(requestId, body, null);
        } catch (_) {
            finish(requestId, null, describeError(0, null));
        }
    }

    function finish(requestId, report, error) {
        if (requestId !== state.requestId) return;
        state.loading = false;
        state.report = report;
        state.error = error;
        if (report) resolveWeek();
        render();
    }

    function describeError(status, detail) {
        const code = detail && typeof detail === "object" ? detail.code : null;
        const message = detail && typeof detail === "object" ? detail.message : typeof detail === "string" ? detail : null;
        if (status === 401) return {message: "Die Sitzung ist abgelaufen. Bitte neu anmelden."};
        if (status === 403) return {message: "Keine Berechtigung für den Schichtplan."};
        if (status === 503 && code === "snapshot_unavailable") return {message: "Es liegt noch kein Schichtplan-Snapshot vor."};
        if (status === 422) return {message: "Die Personenfilter im Link sind ungültig."};
        return {
            message: message && status ? `Schichtplan konnte nicht geladen werden: ${message}`
                : "Schichtplan konnte nicht geladen werden.",
            retry: true,
        };
    }

    // ---------- Woche ----------

    function range() {
        return Model.weekRange(state.report.today, state.report.snapshot.freigegeben_bis);
    }

    function resolveWeek() {
        // Gewünscht ist die Woche aus dem Link, sonst die bisher gezeigte (Filterwechsel), sonst die aktuelle.
        const weeks = range();
        const wanted = state.week !== null ? state.week : state.weekStart;
        if (wanted === null) {
            state.weekStart = weeks.first;
        } else if (Model.weekStatus(wanted, weeks) === "ok") {
            state.weekStart = wanted;
            state.week = null;
        } else {
            state.week = wanted;
            state.weekStart = null; // Hinweis statt stillschweigend anderer Woche
            return;
        }
        writeUrl();
    }

    function writeUrl() {
        const url = window.location.pathname + Model.writeUrl(state.weekStart, state.persons, range().first);
        window.history.replaceState(null, "", url);
    }

    function goToWeek(weekStart) {
        state.week = null;
        state.weekStart = weekStart;
        writeUrl();
        render();
    }

    function setFilters(persons) {
        state.persons = persons;
        if (state.report && state.weekStart) writeUrl();
        else window.history.replaceState(null, "", window.location.pathname
            + Model.writeUrl(state.week, persons, null));
        load();
    }

    // ---------- Darstellung ----------

    function render() {
        renderMeta();
        renderWeekNav();
        const view = currentView();
        dom.state.hidden = !view.message;
        dom.card.hidden = Boolean(view.message);
        dom.count.textContent = countLabel(view.rows);
        if (view.message) {
            renderState(view);
            return;
        }
        renderTable(view.rows);
    }

    // Beim Suchen zählen nur die Treffer unter den Pins, damit „0 Treffer“ auch bei gepinnten Zeilen sichtbar ist.
    function countLabel(rows) {
        if (!rows) return "";
        if (state.term.trim()) return `${rows.filter(row => !row.pinned).length} Treffer`;
        return rows.length === 1 ? "1 Person" : `${rows.length} Personen`;
    }

    function currentView() {
        if (state.loading && !state.report) return {message: "Schichtplan wird geladen …"};
        if (state.error) return {message: state.error.message, error: true, retry: state.error.retry};
        const report = state.report;
        if (!report) return {message: "Schichtplan wird geladen …"};
        if (!state.weekStart) return weekNotice();
        const snapshot = report.snapshot;
        if (!report.persons.length) {
            if (state.persons.length) {
                return {message: state.persons.length === 1 ? "Die gefilterte Person ist nicht im freigegebenen Plan."
                    : "Keine der gefilterten Personen ist im freigegebenen Plan.", clearFilters: true};
            }
            if (Model.snapshotState(report).expired) {
                return {message: `Die Freigabe endete am ${formatDate(snapshot.freigegeben_bis)}. `
                    + "Der Snapshot enthält keinen aktuellen Plan."};
            }
            return {message: "Im freigegebenen Zeitraum ist nichts geplant."};
        }
        const rows = Model.orderRows(report.persons, {
            pins: state.pins, term: state.term, weekStart: state.weekStart, filtered: state.persons.length > 0,
        });
        if (!rows.length) {
            return {rows, message: state.term.trim() ? `Keine Treffer für „${state.term.trim()}“.`
                : "In dieser Woche ist nichts geplant."};
        }
        return {rows};
    }

    function weekNotice() {
        const weeks = range();
        const status = Model.weekStatus(state.week, weeks);
        const label = status === "invalid" ? null : Model.formatWeek(state.week);
        const message = status === "past" ? `${label} ist vergangen.`
            : status === "unreleased"
                ? `${label} ist noch nicht freigegeben (freigegeben bis ${formatDate(state.report.snapshot.freigegeben_bis)}).`
                : "Der Link enthält keine gültige Woche.";
        return {message, toCurrent: true};
    }

    function renderState(view) {
        dom.state.replaceChildren(el("span", view.error ? "ui-list-error" : null, view.message));
        dom.state.classList.toggle("is-error", Boolean(view.error));
        const action = (label, handler) => {
            const button = el("button", "ui-flat-button", label);
            button.type = "button";
            button.addEventListener("click", handler);
            dom.state.append(button);
        };
        if (view.retry) action("Erneut laden", load);
        if (view.toCurrent) action("Zur aktuellen Woche", () => goToWeek(range().first));
        if (view.clearFilters) action("Filter entfernen", () => setFilters([]));
    }

    function renderWeekNav() {
        const report = state.report;
        const weeks = report ? range() : null;
        const shown = state.weekStart || (state.week && Model.mondayFor(state.week) === state.week ? state.week : null);
        dom.weekLabel.textContent = shown ? Model.formatWeek(shown) : "–";
        dom.prev.disabled = !state.weekStart || !Model.shiftWeek(state.weekStart, -1, weeks);
        dom.next.disabled = !state.weekStart || !Model.shiftWeek(state.weekStart, 1, weeks);
        dom.current.hidden = !state.weekStart || !weeks || state.weekStart === weeks.first;
    }

    function renderMeta() {
        const report = state.report;
        dom.stand.replaceChildren();
        dom.warnings.replaceChildren();
        if (report) {
            const snapshot = report.snapshot;
            const status = Model.snapshotState(report);
            const age = el("span", status.stale ? "sp-stale" : null, `Datenalter ${Model.formatAge(snapshot.age_seconds)}`);
            const released = el("span", status.expired ? "sp-expired" : null,
                `freigegeben bis ${formatDate(snapshot.freigegeben_bis)}`);
            dom.stand.append(
                el("span", null, `WFM-Abruf ${formatUtc(snapshot.fetched_at_utc)}`), sep(), age, sep(), released,
            );
            if (status.expired) dom.warnings.append(chip("Freigabe abgelaufen", "ui-chip-error"));
            for (const warning of snapshot.warnings || []) {
                const described = Model.describeWarning(warning);
                const item = chip(described.text, "ui-chip-warning");
                item.title = described.details.map(([key, value]) => `${key}: ${value}`).join("\n");
                dom.warnings.append(item);
            }
        }
        renderFilters();
        renderPins();
    }

    function sep() {
        const node = el("span", "sp-sep", "·");
        node.setAttribute("aria-hidden", "true");
        return node;
    }

    function chip(text, variant) {
        const node = el("span", `ui-chip ui-chip-sm ${variant}`, text);
        node.setAttribute("role", "listitem");
        return node;
    }

    function renderFilters() {
        dom.filters.replaceChildren();
        dom.filters.hidden = !state.persons.length;
        if (!state.persons.length) return;
        const delivered = state.report && !state.loading ? state.report.persons : null;
        const names = new Map((delivered || []).map(person => [person.person_id, person.display_name]));
        const statuses = delivered ? Model.filterStatus(state.persons, delivered)
            : state.persons.map(id => ({id, found: true}));
        for (const {id, found} of statuses) {
            const token = el("span", `ui-filter-token${found ? "" : " is-excluded"}`);
            const label = found ? names.get(id) || id : `${id || "(leer)"} · nicht im Plan`;
            token.append(el("span", null, label));
            token.title = id;
            const remove = el("button", null, "×");
            remove.type = "button";
            remove.setAttribute("aria-label", `Filter ${id || "(leer)"} entfernen`);
            remove.addEventListener("click", () => setFilters(state.persons.filter(person => person !== id)));
            token.append(remove);
            dom.filters.append(token);
        }
        if (state.persons.length > 1) {
            const all = el("button", "ui-link-btn", "Alle Filter entfernen");
            all.type = "button";
            all.addEventListener("click", () => setFilters([]));
            dom.filters.append(all);
        }
    }

    function renderPins() {
        const present = state.report ? new Set(state.report.persons.map(person => person.person_id)) : new Set();
        const count = state.pins.filter(id => present.has(id)).length;
        dom.pins.hidden = count === 0;
        dom.pinCount.textContent = count === 1 ? "1 gepinnt" : `${count} gepinnt`;
    }

    function renderTable(rows) {
        const report = state.report;
        const days = Model.weekDays(state.weekStart);
        const released = report.snapshot.freigegeben_bis;
        dom.caption.textContent = `Schichtplan ${Model.formatWeek(state.weekStart)}`;

        const headRow = el("tr");
        const corner = el("th", "sp-person-col", "Person");
        corner.scope = "col";
        headRow.append(corner);
        const dayStates = days.map(day => Model.dayState(day, report.today, released));
        days.forEach((day, index) => {
            const formatted = Model.formatDay(day);
            const th = el("th", `sp-day is-${dayStates[index]}${day === report.today ? " is-today" : ""}`);
            th.scope = "col";
            th.append(el("span", "sp-day-name", `${formatted.weekday} ${formatted.date}`));
            const note = [day === report.today ? "heute" : null,
                {past: "vergangen", unreleased: "nicht freigegeben"}[dayStates[index]]].filter(Boolean).join(" · ");
            if (note) th.append(el("span", "sp-day-note", note));
            headRow.append(th);
        });
        dom.head.replaceChildren(headRow);

        const fragment = document.createDocumentFragment();
        rows.forEach((row, index) => {
            const next = rows[index + 1];
            fragment.append(renderRow(row, days, dayStates, Boolean(row.pinned && !(next && next.pinned))));
        });
        dom.body.replaceChildren(fragment);
    }

    function renderRow({person, pinned}, days, dayStates, lastPinned) {
        const tr = el("tr", `${pinned ? "is-pinned" : ""}${lastPinned ? " is-last-pinned" : ""}`.trim() || null);
        const head = el("th", "sp-person-col");
        head.scope = "row";
        const pin = el("button", "sp-pin");
        pin.type = "button";
        pin.setAttribute("aria-pressed", String(pinned));
        pin.setAttribute("aria-label", `${person.display_name} ${pinned ? "lösen" : "oben anheften"}`);
        pin.title = pinned ? "Lösen" : "Oben anheften";
        pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v5"/></svg>';
        pin.addEventListener("click", () => {
            state.pins = Model.togglePin(state.pins, person.person_id);
            render();
        });
        const who = el("div", "sp-person");
        who.append(el("span", "sp-person-name", person.display_name));
        const ids = [];
        if (person.pnr !== null && person.pnr !== undefined) ids.push(`PNR ${person.pnr}`);
        if (person.wfm_ids && person.wfm_ids.length) ids.push(`WFM ${person.wfm_ids.join(", ")}`);
        if (!ids.length) ids.push(person.person_id);
        if (person.user_id === null || person.user_id === undefined) ids.push("nicht in SOFA");
        who.append(el("span", "sp-person-ids", ids.join(" · ")));
        head.append(pin, who);
        tr.append(head);

        const week = Model.personWeek(person, days[0]);
        days.forEach((day, index) => {
            const td = el("td", `sp-cell is-${dayStates[index]}`);
            const parts = week[day];
            if (parts.length) {
                parts.forEach(part => td.append(renderPart(part)));
            } else if (dayStates[index] === "open") {
                td.append(el("span", "sp-nothing", "Nichts geplant"));
            } else {
                td.append(el("span", "ui-visually-hidden",
                    dayStates[index] === "past" ? "vergangen" : "nicht freigegeben"));
            }
            tr.append(td);
        });
        return tr;
    }

    function renderPart(part) {
        const box = el("div", "sp-shift");
        if (part.continuesFrom) box.append(context("←", `Dienst seit ${Model.formatLocal(part.shiftStart)}`));
        const list = el("ul", "sp-blocks");
        for (const item of part.items) {
            const li = el("li");
            li.append(el("span", "sp-time", Model.formatItem(item)), el("span", "sp-label", item.label));
            list.append(li);
        }
        box.append(list);
        if (part.continuesTo) box.append(context("→", `Dienst bis ${Model.formatLocal(part.shiftEnd)}`));
        return box;
    }

    function context(arrow, text) {
        const line = el("p", "sp-context");
        const mark = el("span", "sp-arrow", arrow);
        mark.setAttribute("aria-hidden", "true");
        line.append(mark, el("span", null, text));
        return line;
    }

    // ---------- Ereignisse ----------

    dom.search.addEventListener("input", () => {
        state.term = dom.search.value;
        render();
    });
    dom.prev.addEventListener("click", () => {
        const target = Model.shiftWeek(state.weekStart, -1, range());
        if (target) goToWeek(target);
    });
    dom.next.addEventListener("click", () => {
        const target = Model.shiftWeek(state.weekStart, 1, range());
        if (target) goToWeek(target);
    });
    dom.current.addEventListener("click", () => goToWeek(range().first));
    dom.unpinAll.addEventListener("click", () => {
        state.pins = [];
        render();
    });

    load();
});
