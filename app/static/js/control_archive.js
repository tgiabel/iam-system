// IKS-Archiv: alte Berichte des Provisoriums (Snapshots), lesend mit Exporten. Daten aus /api/controls/archive
// (SD-API GET /sofa/iks/reports, Plan 9.0 Nachtrag zu E1); Rechte prüft die SD-API (SOFA-PAGE-CTRL).
document.addEventListener("DOMContentLoaded", () => {
    "use strict";

    const L = window.SofaList;
    const { escapeHtml: esc, fetchJson, apiErrorMessage, withParams } = window.SofaUtils;
    const $ = id => document.getElementById(id);
    const PAGE = 200;
    const COLSPAN = 6;
    const TYPES = [
        { id: "process", label: "Prozess" },
        { id: "role", label: "Rolle" },
        { id: "system", label: "System" },
        { id: "access_review", label: "Access Review" },
    ];
    const typeLabel = id => TYPES.find(type => type.id === id)?.label || id;
    const EXPORTS = [["html", "HTML"], ["csv", "CSV"], ["json", "JSON"]];

    const state = { items: [], total: 0, load: "loading", error: "", search: "", type: null };

    const exportUrl = (item, format) => `/api/controls/archive/${encodeURIComponent(item.report_id)}/exports/${format}`;

    function visible() {
        return state.items.filter(item => (!state.type || item.report_type === state.type)
            && L.matchesSearch(state.search, [item.title, item.generated_by?.name, item.report_id, typeLabel(item.report_type)]));
    }

    function row(item) {
        const exports = EXPORTS.map(([format, label]) => format === "html"
            ? `<a class="ui-flat-button ui-flat-button--sm" href="${esc(exportUrl(item, format))}" target="_blank" rel="noopener">${label}</a>`
            : `<a class="ui-flat-button ui-flat-button--sm" href="${esc(exportUrl(item, format))}" download>${label}</a>`).join("");
        const digest = item.digest ? `<code class="car-digest" title="${esc(item.digest)}">${esc(item.digest.slice(0, 12))}…</code>` : "";
        return `<tr>
            <td class="car-col-date">${esc(L.formatDate(item.generated_at))}</td>
            <td class="car-col-type">${esc(typeLabel(item.report_type))}</td>
            <td>${esc(item.title || item.report_id)}</td>
            <td class="car-col-by">${esc(item.generated_by?.name || "–")}</td>
            <td class="car-col-digest">${digest}</td>
            <td class="car-col-exports">${exports}</td>
        </tr>`;
    }

    function renderQuick() {
        $("car-quick").innerHTML = TYPES.map(type => {
            const count = state.items.filter(item => item.report_type === type.id).length;
            return count ? `<button type="button" class="ui-quick-filter" data-type="${type.id}" aria-pressed="${state.type === type.id}"><strong>${count}</strong> ${esc(type.label)}</button>` : "";
        }).join("");
    }

    function render() {
        if (state.load !== "ready") {
            const message = state.load === "loading"
                ? '<span class="ui-list-loading">Lädt …</span>'
                : `<span class="ui-list-error">${esc(state.error)}</span> <button type="button" class="ui-flat-button ui-flat-button--sm" data-reload>Erneut laden</button>`;
            $("car-body").innerHTML = `<tr><td colspan="${COLSPAN}" class="ui-list-empty">${message}</td></tr>`;
            $("car-count").textContent = "";
            $("car-quick").innerHTML = "";
            $("car-more").hidden = true;
            return;
        }
        renderQuick();
        const rows = visible();
        $("car-body").innerHTML = rows.length ? rows.map(row).join("")
            : `<tr><td colspan="${COLSPAN}" class="ui-list-empty">${state.items.length ? "Keine Berichte gefunden" : "Keine Berichte"}</td></tr>`;
        $("car-count").textContent = state.total > state.items.length ? `${state.items.length} von ${state.total}` : `${state.items.length}`;
        $("car-more").hidden = state.items.length >= state.total;
    }

    async function load(offset = 0) {
        const { ok, data } = await fetchJson(withParams("/api/controls/archive", { offset, limit: PAGE }))
            .catch(() => ({ ok: false, data: null }));
        if (ok && data) {
            state.items = offset ? [...state.items, ...(data.items || [])] : (data.items || []);
            state.total = data.total ?? state.items.length;
            state.load = "ready";
        } else if (state.load !== "ready") {
            state.load = "error";
            state.error = apiErrorMessage(data, "Archiv konnte nicht geladen werden");
        }
        render();
    }

    $("car-search").addEventListener("input", event => {
        state.search = event.target.value;
        render();
    });
    $("car-quick").addEventListener("click", event => {
        const button = event.target.closest("[data-type]");
        if (!button) return;
        state.type = state.type === button.dataset.type ? null : button.dataset.type;
        render();
    });
    $("car-body").addEventListener("click", event => {
        if (event.target.closest("[data-reload]")) {
            state.load = "loading";
            render();
            load();
        }
    });
    $("car-more-btn").addEventListener("click", () => load(state.items.length));

    render();
    load();
});
