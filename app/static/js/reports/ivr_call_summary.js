// Monatsansicht des IVR-Call-Detailreports. Nutzt Formatierung und KPI-Gruppierung aus
// ivr_call_details.js (vorher geladen), damit Tag und Monat nach derselben Regel gruppieren.

const IVR_MONTH_NAMES = [
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
];
const IVR_MONTH_WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

const ivrMonthState = {
    month: null,
    serviceNumber: "",
    loading: false,
    error: null,
    summary: null,
    collapsed: new Set(),
    mock: null,
};

const ivrMonthDom = {};

function isValidMonthKey(value) {
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ""));
}

function monthKeyAdd(monthKey, delta) {
    const [year, month] = monthKey.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
}

function formatMonthLabel(monthKey) {
    if (!isValidMonthKey(monthKey)) {
        return formatPlainValue(monthKey);
    }
    const [year, month] = monthKey.split("-").map(Number);
    return `${IVR_MONTH_NAMES[month - 1]} ${year}`;
}

function latestMonthKey() {
    return getYesterdayDayKey().slice(0, 7);
}

/** Standard ist der letzte abgeschlossene Kalendermonat; der laufende bleibt wählbar. */
function defaultMonthKey() {
    return monthKeyAdd(dayKeyAddDays(getYesterdayDayKey(), 1).slice(0, 7), -1);
}

function formatCount(value) {
    return Math.round(toFiniteNumber(value, 0)).toLocaleString("de-DE");
}

function formatPercent(part, total) {
    if (!(total > 0)) {
        return "–";
    }
    return `${(part / total * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

/** Monatssummen in Stunden und Minuten; Sekunden tragen auf Monatsebene nichts bei (Export hat sie). */
function formatLongDuration(value) {
    const totalSeconds = Math.max(0, Math.round(toFiniteNumber(value, 0)));
    if (totalSeconds < 3600) {
        return formatDuration(totalSeconds);
    }
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    return `${hours.toLocaleString("de-DE")} Std. ${pad2(minutes)} Min.`;
}

function formatShortDay(dayKey) {
    const [, month, day] = dayKey.split("-");
    return `${day}.${month}.`;
}

function weekdayOf(dayKey) {
    const [year, month, day] = dayKey.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function normalizeOutcome(raw) {
    const item = raw && typeof raw === "object" ? raw : {};
    return {
        serviceNumber: item.service_number === null || item.service_number === undefined ? "" : String(item.service_number),
        finalTarget: item.final_target ?? null,
        finalTargetLabel: item.final_target_label ?? null,
        finalResult: item.final_result ?? null,
        isConnected: resolveConnected(item.is_connected, isConnectedResult(item.final_result)),
        callCount: Math.max(0, toFiniteNumber(item.call_count, 0)),
        sectionCount: Math.max(0, toFiniteNumber(item.section_count, 0)),
        totalDurationSeconds: Math.max(0, toFiniteNumber(item.total_duration_seconds, 0)),
    };
}

function normalizeSummaryDay(raw) {
    const item = raw && typeof raw === "object" ? raw : {};
    return {
        day: String(item.day || ""),
        serviceNumber: item.service_number === null || item.service_number === undefined ? "" : String(item.service_number),
        callCount: Math.max(0, toFiniteNumber(item.call_count, 0)),
        connectedCallCount: Math.max(0, toFiniteNumber(item.connected_call_count, 0)),
        sectionCount: Math.max(0, toFiniteNumber(item.section_count, 0)),
        totalDurationSeconds: Math.max(0, toFiniteNumber(item.total_duration_seconds, 0)),
    };
}

function normalizeSummaryPayload(payload, requestedMonth) {
    const data = payload && typeof payload === "object" ? payload : {};
    const month = isValidMonthKey(data.month) ? data.month : requestedMonth;
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDayNumber = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return {
        month,
        firstDay: isValidDayKey(data.first_day) ? data.first_day : `${month}-01`,
        lastDay: isValidDayKey(data.last_day) ? data.last_day : `${month}-${pad2(lastDayNumber)}`,
        availableThrough: isValidDayKey(data.data_available_through) ? data.data_available_through : null,
        outcomes: (Array.isArray(data.outcomes) ? data.outcomes : []).map(normalizeOutcome),
        days: (Array.isArray(data.days) ? data.days : []).map(normalizeSummaryDay).filter(day => isValidDayKey(day.day)),
    };
}

function summaryServiceNumbers(summary) {
    return Array.from(new Set([
        ...summary.outcomes.map(item => item.serviceNumber),
        ...summary.days.map(item => item.serviceNumber),
    ].filter(Boolean))).sort((left, right) => left.localeCompare(right, "de", { numeric: true }));
}

/**
 * Kalender des Monats: jeder Tag ist `data`, `missing` (bis zum Datenstand ohne Lieferung)
 * oder `pending` (nach dem Datenstand). Tagesgrenzen und Lücken kommen allein aus der API.
 */
function buildMonthCalendar(summary, serviceNumber) {
    const byDay = new Map();
    summary.days
        .filter(item => !serviceNumber || item.serviceNumber === serviceNumber)
        .forEach(item => {
            const entry = byDay.get(item.day) || { callCount: 0, connectedCallCount: 0, sectionCount: 0, totalDurationSeconds: 0 };
            entry.callCount += item.callCount;
            entry.connectedCallCount += item.connectedCallCount;
            entry.sectionCount += item.sectionCount;
            entry.totalDurationSeconds += item.totalDurationSeconds;
            byDay.set(item.day, entry);
        });
    const days = [];
    for (let day = summary.firstDay; day <= summary.lastDay; day = dayKeyAddDays(day, 1)) {
        const values = byDay.get(day);
        const pending = !summary.availableThrough || day > summary.availableThrough;
        days.push({
            day,
            state: values ? "data" : pending ? "pending" : "missing",
            callCount: values?.callCount ?? 0,
            connectedCallCount: values?.connectedCallCount ?? 0,
            notConnectedCallCount: values ? Math.max(0, values.callCount - values.connectedCallCount) : 0,
            sectionCount: values?.sectionCount ?? 0,
            totalDurationSeconds: values?.totalDurationSeconds ?? 0,
        });
    }
    return days;
}

function mergeFailures(list) {
    const merged = emptyFailures();
    list.forEach(failures => failures.results.forEach(result =>
        addFailure(merged, result.label, result.callCount, result.durationSeconds)));
    return finalizeFailures(merged);
}

function buildMonthModel(summary, serviceNumber) {
    const outcomes = summary.outcomes.filter(item => !serviceNumber || item.serviceNumber === serviceNumber);
    const kpis = aggregateCallDurationKpis(outcomes);
    const calendar = buildMonthCalendar(summary, serviceNumber);
    return {
        kpis,
        sectionCount: outcomes.reduce((sum, item) => sum + item.sectionCount, 0),
        assigned: {
            callCount: kpis.targets.reduce((sum, target) => sum + target.callCount, 0),
            durationSeconds: kpis.targets.reduce((sum, target) => sum + target.durationSeconds, 0),
            failures: mergeFailures(kpis.targets.map(target => target.failures)),
        },
        connectedCallCount: kpis.totalCallCount - kpis.failures.callCount,
        connectedDurationSeconds: kpis.totalDurationSeconds - kpis.failures.durationSeconds,
        calendar,
        dataDays: calendar.filter(day => day.state === "data").length,
        missingDays: calendar.filter(day => day.state === "missing").map(day => day.day),
        dueDays: calendar.filter(day => day.state !== "pending").length,
    };
}

// ---------- Rendering ----------

function statTile({ label, value, meta, tone = "" }) {
    return `
        <div class="ivr-call-kpi${tone ? ` is-${tone}` : ""}">
            <span class="ivr-call-kpi-label">${escapeHtml(label)}</span>
            <strong class="ivr-call-kpi-value">${escapeHtml(value)}</strong>
            ${meta ? `<span class="ivr-call-kpi-meta" title="${escapeHtml(meta)}">${escapeHtml(meta)}</span>` : ""}
        </div>`;
}

function renderStats(model) {
    const dom = ivrMonthDom.stats;
    dom.setAttribute("aria-busy", String(ivrMonthState.loading));
    if (!model) {
        dom.innerHTML = ["Gesamt IVR-Zeit", "Calls", "Verbunden", "Nicht verbunden", "Tage mit Daten"]
            .map(label => statTile({ label, value: "–" }))
            .join("");
        return;
    }
    const { kpis } = model;
    const totalCalls = kpis.totalCallCount;
    const failedCalls = kpis.failures.callCount;
    const avgSections = totalCalls > 0
        ? (model.sectionCount / totalCalls).toLocaleString("de-DE", { maximumFractionDigits: 1 })
        : "–";
    const dataMeta = model.missingDays.length
        ? `Keine Daten: ${model.missingDays.map(formatShortDay).join(", ")}`
        : ivrMonthState.summary?.availableThrough && ivrMonthState.summary.availableThrough < ivrMonthState.summary.lastDay
            ? `Stand ${formatDayLabel(ivrMonthState.summary.availableThrough)}`
            : null;
    dom.innerHTML = [
        statTile({
            label: "Gesamt IVR-Zeit",
            value: formatLongDuration(kpis.totalDurationSeconds),
            meta: `Ø ${formatDuration(averageDurationSeconds(kpis.totalDurationSeconds, totalCalls))} je Call`,
        }),
        statTile({
            label: "Calls",
            value: formatCount(totalCalls),
            meta: `${formatCount(model.sectionCount)} Abschnitte · Ø ${avgSections} je Call`,
        }),
        statTile({
            label: "Verbunden",
            value: formatCount(model.connectedCallCount),
            meta: `${formatPercent(model.connectedCallCount, totalCalls)} · ${formatLongDuration(model.connectedDurationSeconds)}`,
            tone: "connected",
        }),
        statTile({
            label: "Nicht verbunden",
            value: formatCount(failedCalls),
            meta: `${formatPercent(failedCalls, totalCalls)} · ${formatLongDuration(kpis.failures.durationSeconds)}`,
            tone: "issue",
        }),
        statTile({
            label: "Tage mit Daten",
            value: `${model.dataDays} / ${model.dueDays}`,
            meta: dataMeta,
            tone: model.missingDays.length ? "warning" : "",
        }),
    ].join("");
}

function shareBar(seconds, totalSeconds, tone) {
    const share = totalSeconds > 0 ? Math.min(100, seconds / totalSeconds * 100) : 0;
    return `
        <span class="ivr-month-share">
            <span class="ivr-month-share-track"><span class="ivr-month-share-fill is-${tone}" style="width:${share.toFixed(2)}%"></span></span>
            <span class="ivr-month-share-value">${escapeHtml(formatPercent(seconds, totalSeconds))}</span>
        </span>`;
}

/** `failures` nur bei Zielen: dort angerechnete nicht verbundene Calls, rot unter Calls und IVR-Zeit. */
function valueCells(item, totals, tone, failures = null) {
    const failed = failures?.callCount ? failures : null;
    return `
        <td class="ui-table-num">${escapeHtml(formatCount(item.callCount))}${failed ? failureNote(failed, formatCount(failed.callCount), formatLongDuration) : ""}</td>
        <td class="ui-table-num">${escapeHtml(formatPercent(item.callCount, totals.callCount))}</td>
        <td class="ui-table-num">${escapeHtml(formatDuration(averageDurationSeconds(item.durationSeconds, item.callCount)))}</td>
        <td class="ui-table-num"><strong>${escapeHtml(formatLongDuration(item.durationSeconds))}</strong>${failed ? failureNote(failed, formatLongDuration(failed.durationSeconds), formatLongDuration) : ""}</td>
        <td>${shareBar(item.durationSeconds, totals.durationSeconds, tone)}</td>`;
}

function labelBlock(label, secondary) {
    return `
        <span class="ivr-call-primary">${escapeHtml(formatPlainValue(label))}</span>
        ${secondary ? `<span class="ivr-call-secondary" title="${escapeHtml(secondary)}">${escapeHtml(secondary)}</span>` : ""}`;
}

/** Eine Gruppe mit genau einem Zielcode zeigt den Code direkt; nur echte Sammelgruppen klappen auf. */
function groupIsExpandable(target) {
    return target.isInternalDnis || target.detailItems.length > 1;
}

function renderTargetRows(target, totals) {
    if (!groupIsExpandable(target)) {
        const item = target.detailItems[0];
        const code = item && normalizeValue(item.label) !== normalizeValue(target.label) ? item.label : null;
        return `
            <tr class="ivr-month-group-row">
                <th scope="row"><span class="ivr-month-indent">${labelBlock(target.label, code)}</span></th>
                ${valueCells(target, totals, "connected", target.failures)}
            </tr>`;
    }
    const expanded = !ivrMonthState.collapsed.has(target.key);
    const groupId = `ivr-month-group-${target.key.replace(/[^a-z0-9]+/gi, "-")}`;
    const single = target.detailItems.length === 1;
    const itemNoun = target.isInternalDnis ? (single ? "Ziel" : "Ziele") : (single ? "Zielcode" : "Zielcodes");
    const rows = [`
        <tr class="ivr-month-group-row is-expandable${expanded ? " is-expanded" : ""}">
            <th scope="row">
                <button type="button" class="ivr-month-group-toggle" data-group-key="${escapeHtml(target.key)}"
                    aria-expanded="${expanded}" aria-controls="${groupId}">
                    <svg class="ivr-call-toggle-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
                        <path d="M5.5 7.5 10 12l4.5-4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    <span class="ivr-call-primary">${escapeHtml(target.label)}</span>
                    <span class="ui-chip ui-chip-sm ui-chip-neutral">${target.detailItems.length} ${itemNoun}</span>
                </button>
            </th>
            ${valueCells(target, totals, "connected", target.failures)}
        </tr>`];
    target.detailItems.forEach((item, index) => {
        rows.push(`
            <tr class="ivr-month-detail-row"${index === 0 ? ` id="${groupId}"` : ""} data-group="${escapeHtml(target.key)}"${expanded ? "" : " hidden"}>
                <th scope="row"><span class="ivr-month-indent is-deep">${labelBlock(item.label, item.secondaryLabel)}</span></th>
                ${valueCells(item, totals, "connected", item.failures)}
            </tr>`);
    });
    return rows.join("");
}

function sectionRow(label, item, totals, tone, failures = null) {
    return `
        <tr class="ivr-month-section-row is-${tone}">
            <th scope="row"><span class="ivr-month-section-label"><i aria-hidden="true"></i>${escapeHtml(label)}</span></th>
            ${valueCells(item, totals, tone, failures)}
        </tr>`;
}

function renderTableState(message, isError = false) {
    const text = isError ? `<span class="ui-list-error">${escapeHtml(message)}</span>` : escapeHtml(message);
    ivrMonthDom.tableBody.innerHTML = `<tr><td colspan="6" class="ui-list-empty">${text}</td></tr>`;
    ivrMonthDom.tableFoot.innerHTML = "";
    ivrMonthDom.toggleAll.hidden = true;
}

function renderTable(model) {
    if (ivrMonthState.loading || ivrMonthState.error) {
        renderTableState(ivrMonthState.error || "", Boolean(ivrMonthState.error));
        return;
    }
    if (!model || !model.kpis.totalCallCount) {
        renderTableState(`Keine Daten für ${formatMonthLabel(ivrMonthState.month)}.`);
        return;
    }
    const { kpis } = model;
    const totals = { callCount: kpis.totalCallCount, durationSeconds: kpis.totalDurationSeconds };
    const rows = [];
    if (kpis.targets.length) {
        rows.push(sectionRow("Ziele", model.assigned, totals, "connected", model.assigned.failures));
        kpis.targets.forEach(target => rows.push(renderTargetRows(target, totals)));
    }
    if (kpis.rest.results.length) {
        rows.push(sectionRow("Restpositionen", kpis.rest, totals, "issue"));
        kpis.rest.results.forEach(item => rows.push(`
            <tr class="ivr-month-group-row is-rest">
                <th scope="row">
                    <span class="ivr-month-indent">
                        <span class="ivr-call-primary"><span class="ivr-call-result-symbol" aria-hidden="true">!</span> ${escapeHtml(item.label)}</span>
                        <span class="ivr-call-secondary" title="${escapeHtml(item.secondaryLabel)}">${escapeHtml(item.secondaryLabel)}</span>
                    </span>
                </th>
                ${valueCells(item, totals, "issue")}
            </tr>`));
    }
    ivrMonthDom.tableBody.innerHTML = rows.join("");
    ivrMonthDom.tableFoot.innerHTML = `
        <tr class="ivr-month-total-row">
            <th scope="row">Gesamt</th>
            ${valueCells({ callCount: totals.callCount, durationSeconds: totals.durationSeconds }, totals, "total", model.kpis.failures)}
        </tr>`;
    const expandable = kpis.targets.filter(groupIsExpandable);
    ivrMonthDom.toggleAll.hidden = !expandable.length;
    ivrMonthDom.toggleAll.textContent = expandable.every(target => ivrMonthState.collapsed.has(target.key))
        ? "Alle aufklappen"
        : "Alle zuklappen";
}

function niceCeiling(value) {
    if (!(value > 0)) {
        return 1;
    }
    const magnitude = 10 ** Math.floor(Math.log10(value));
    const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(candidate => candidate * magnitude >= value);
    return step * magnitude;
}

/** Kopf und Zeilen eines Tages für Tooltip und Screenreader. */
function dayLines(day) {
    const head = `${IVR_MONTH_WEEKDAYS[weekdayOf(day.day)]} ${formatDayLabel(day.day)}`;
    if (day.state !== "data") {
        return [head, day.state === "missing" ? "Keine Daten" : "Noch nicht importiert"];
    }
    return [
        head,
        `${formatCount(day.callCount)} Calls · IVR-Zeit ${formatLongDuration(day.totalDurationSeconds)}`,
        `Verbunden ${formatCount(day.connectedCallCount)} (${formatPercent(day.connectedCallCount, day.callCount)})`,
        `Nicht verbunden ${formatCount(day.notConnectedCallCount)} (${formatPercent(day.notConnectedCallCount, day.callCount)})`,
    ];
}

function dayTip(bar) {
    const day = ivrMonthState.summary && buildMonthCalendar(ivrMonthState.summary, ivrMonthState.serviceNumber)
        .find(item => item.day === bar.dataset.tip);
    if (!day) {
        return "";
    }
    const [head, ...lines] = dayLines(day);
    return window.SofaList.tipGroup(head, lines.map(line => `<li>${escapeHtml(line)}</li>`));
}

function renderChart(model) {
    const chart = ivrMonthDom.chart;
    if (!model) {
        chart.innerHTML = '<div class="ivr-month-chart-empty"></div>';
        return;
    }
    const max = niceCeiling(Math.max(0, ...model.calendar.map(day => day.callCount)));
    const ticks = [0, max / 2, max];
    chart.innerHTML = `
        <div class="ivr-month-chart-plot">
            <div class="ivr-month-chart-axis" aria-hidden="true">
                ${ticks.map(tick => `<span style="bottom:${(tick / max * 100).toFixed(2)}%">${escapeHtml(formatCount(tick))}</span>`).join("")}
            </div>
            <div class="ivr-month-chart-bars">
                <div class="ivr-month-chart-grid" aria-hidden="true">
                    ${ticks.slice(1).map(tick => `<span class="ivr-month-chart-gridline" style="bottom:${(tick / max * 100).toFixed(2)}%"></span>`).join("")}
                </div>
                ${model.calendar.map(day => {
                    const weekday = weekdayOf(day.day);
                    const weekend = weekday === 0 || weekday === 6;
                    const label = escapeHtml(dayLines(day).join(", "));
                    const stack = day.state === "data"
                        ? `<span class="ivr-month-bar-stack" style="height:${(day.callCount / max * 100).toFixed(2)}%">
                               ${day.notConnectedCallCount ? `<span class="is-issue" style="flex-grow:${day.notConnectedCallCount}"></span>` : ""}
                               <span class="is-connected" style="flex-grow:${day.connectedCallCount}"></span>
                           </span>`
                        : day.state === "missing" ? '<span class="ivr-month-bar-missing"></span>' : "";
                    const content = `
                        <span class="ivr-month-bar-area">${stack}</span>
                        <span class="ivr-month-bar-label${weekend ? " is-weekend" : ""}">${day.day.slice(8)}</span>`;
                    return day.state === "data"
                        ? `<a class="ivr-month-bar" href="/reports/ivr-call-details?day=${day.day}" data-tip="${day.day}"
                              aria-label="${label}. Tagesansicht öffnen">${content}</a>`
                        : `<span class="ivr-month-bar is-${day.state}" data-tip="${day.day}" tabindex="0" aria-label="${label}">${content}</span>`;
                }).join("")}
            </div>
        </div>`;
}

function updateMonthControls(model) {
    const latest = latestMonthKey();
    ivrMonthDom.label.textContent = formatMonthLabel(ivrMonthState.month);
    ivrMonthDom.picker.value = ivrMonthState.month || "";
    ivrMonthDom.picker.max = latest;
    ivrMonthDom.prev.disabled = ivrMonthState.loading;
    ivrMonthDom.next.disabled = ivrMonthState.loading || ivrMonthState.month >= latest;
    ivrMonthDom.retry.disabled = ivrMonthState.loading;
    const hasData = Boolean(model && model.kpis.totalCallCount) && !ivrMonthState.loading && !ivrMonthState.error;
    ivrMonthDom.exportCsv.disabled = !hasData;
    ivrMonthDom.exportDays.disabled = !hasData;
    if (ivrMonthState.loading) {
        showLoadingBar(ivrMonthDom.status, "Monatswerte werden geladen");
    } else {
        ivrMonthDom.status.textContent = "";
    }
}

function currentModel() {
    return ivrMonthState.summary ? buildMonthModel(ivrMonthState.summary, ivrMonthState.serviceNumber) : null;
}

function renderMonth() {
    const model = currentModel();
    renderStats(model);
    renderTable(model);
    renderChart(model);
    updateMonthControls(model);
}

function updateMonthServiceOptions() {
    const numbers = ivrMonthState.summary ? summaryServiceNumbers(ivrMonthState.summary) : [];
    if (ivrMonthState.serviceNumber && !numbers.includes(ivrMonthState.serviceNumber)) {
        ivrMonthState.serviceNumber = "";
    }
    ivrMonthDom.serviceFilter.innerHTML = [
        '<option value="">Alle Servicenummern</option>',
        ...numbers.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`),
    ].join("");
    ivrMonthDom.serviceFilter.value = ivrMonthState.serviceNumber;
}

// ---------- Export ----------

const IVR_MONTH_POSITION_COLUMNS = [
    "Monat", "Servicerufnummer", "Bereich", "Gruppe", "Position", "Zusatz",
    "Calls", "IVR-Zeit Sekunden", "Ø IVR-Zeit Sekunden",
    "davon nicht verbunden Calls", "davon nicht verbunden IVR-Zeit Sekunden",
];

/** Eine Zeile je kleinster Position; Gruppen- und Gesamtsummen ergeben sich daraus ohne Doppelzählung. */
function buildPositionsCsv(model, month, serviceNumber) {
    const scope = serviceNumber || "Alle";
    const rows = [];
    const push = (area, group, item, failures) => rows.push([
        month, scope, area, group, item.label, item.secondaryLabel || "",
        item.callCount, item.durationSeconds, Math.round(averageDurationSeconds(item.durationSeconds, item.callCount)),
        failures.callCount, failures.durationSeconds,
    ]);
    model.kpis.targets.forEach(target => target.detailItems.forEach(item => push("Ziel", target.label, item, item.failures)));
    model.kpis.rest.results.forEach(item => push("Restposition", "Restpositionen", item, item));
    return toCsv([IVR_MONTH_POSITION_COLUMNS, ...rows]);
}

const IVR_MONTH_DAY_COLUMNS = [
    "Tag", "Servicerufnummer", "Calls", "Verbunden", "Nicht verbunden", "Abschnitte", "IVR-Zeit Sekunden", "Datenstand",
];

function buildDaysCsv(model, serviceNumber) {
    const scope = serviceNumber || "Alle";
    const stateLabels = { data: "geliefert", missing: "keine Daten", pending: "ausstehend" };
    const rows = model.calendar.map(day => [
        day.day, scope,
        day.state === "data" ? day.callCount : "",
        day.state === "data" ? day.connectedCallCount : "",
        day.state === "data" ? day.notConnectedCallCount : "",
        day.state === "data" ? day.sectionCount : "",
        day.state === "data" ? day.totalDurationSeconds : "",
        stateLabels[day.state],
    ]);
    return toCsv([IVR_MONTH_DAY_COLUMNS, ...rows]);
}

function exportFileStem() {
    return `ivr-monat-${ivrMonthState.month}${ivrMonthState.serviceNumber ? `-${ivrMonthState.serviceNumber}` : ""}`;
}

// ---------- Laden ----------

async function fetchCallSummary(month) {
    const params = new URLSearchParams({ month });
    if (ivrMonthState.mock) {
        params.set("mock", ivrMonthState.mock);
    }
    const response = await fetch(`/api/reporting/ivr/call-summary?${params}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(apiErrorMessage(data, `Monatswerte konnten nicht geladen werden (${response.status}).`));
    }
    return data;
}

function syncMonthUrl() {
    const params = new URLSearchParams(window.location.search);
    params.set("view", "month");
    params.set("month", ivrMonthState.month);
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
}

/**
 * Lädt immer frisch: Die SD-API cacht abgeschlossene Tage selbst (warm ~0,1 s, kalt ~5 s). Während des
 * Ladens ist die Navigation gesperrt, damit nie zwei kalte Monate parallel auf der Datenbank laufen.
 */
async function loadMonth(month) {
    if (ivrMonthState.loading || !isValidMonthKey(month) || month > latestMonthKey()) {
        renderMonth();
        return;
    }
    Object.assign(ivrMonthState, { month, loading: true, error: null, summary: null });
    syncMonthUrl();
    renderMonth();
    try {
        ivrMonthState.summary = normalizeSummaryPayload(await fetchCallSummary(month), month);
    } catch (error) {
        console.error("IVR-Monatsansicht Fehler", error);
        ivrMonthState.error = error.message || "Monatswerte konnten nicht geladen werden.";
    } finally {
        ivrMonthState.loading = false;
        updateMonthServiceOptions();
        renderMonth();
    }
}

function bindMonthEvents() {
    ivrMonthDom.prev.addEventListener("click", () => loadMonth(monthKeyAdd(ivrMonthState.month, -1)));
    ivrMonthDom.next.addEventListener("click", () => loadMonth(monthKeyAdd(ivrMonthState.month, 1)));
    ivrMonthDom.label.addEventListener("click", () => {
        if (typeof ivrMonthDom.picker.showPicker === "function") {
            ivrMonthDom.picker.showPicker();
        } else {
            ivrMonthDom.picker.focus();
            ivrMonthDom.picker.click();
        }
    });
    ivrMonthDom.picker.addEventListener("change", event => loadMonth(event.target.value));
    ivrMonthDom.retry.addEventListener("click", () => loadMonth(ivrMonthState.month));
    ivrMonthDom.serviceFilter.addEventListener("change", event => {
        ivrMonthState.serviceNumber = event.target.value || "";
        renderMonth();
    });
    ivrMonthDom.tableBody.addEventListener("click", event => {
        const toggle = event.target.closest("[data-group-key]");
        if (!toggle) {
            return;
        }
        const key = toggle.dataset.groupKey;
        if (ivrMonthState.collapsed.has(key)) {
            ivrMonthState.collapsed.delete(key);
        } else {
            ivrMonthState.collapsed.add(key);
        }
        renderTable(currentModel());
        Array.from(ivrMonthDom.tableBody.querySelectorAll("[data-group-key]"))
            .find(candidate => candidate.dataset.groupKey === key)
            ?.focus();
    });
    ivrMonthDom.toggleAll.addEventListener("click", () => {
        const model = currentModel();
        if (!model) {
            return;
        }
        const keys = model.kpis.targets.filter(groupIsExpandable).map(target => target.key);
        const collapseAll = !keys.every(key => ivrMonthState.collapsed.has(key));
        keys.forEach(key => (collapseAll ? ivrMonthState.collapsed.add(key) : ivrMonthState.collapsed.delete(key)));
        renderTable(model);
    });
    ivrMonthDom.exportCsv.addEventListener("click", () => {
        const model = currentModel();
        if (model) {
            downloadCsvFile(`${exportFileStem()}.csv`, buildPositionsCsv(model, ivrMonthState.month, ivrMonthState.serviceNumber));
        }
    });
    ivrMonthDom.exportDays.addEventListener("click", () => {
        const model = currentModel();
        if (model) {
            downloadCsvFile(`${exportFileStem()}-tage.csv`, buildDaysCsv(model, ivrMonthState.serviceNumber));
        }
    });
    window.SofaList.bindTips(ivrMonthDom.chart, dayTip);
}

function initializeIvrMonth() {
    const root = document.getElementById("ivrMonthReport");
    if (!root) {
        return;
    }
    ivrMonthState.mock = root.dataset.mock || null;
    Object.assign(ivrMonthDom, {
        prev: document.getElementById("ivrMonthPrev"),
        next: document.getElementById("ivrMonthNext"),
        label: document.getElementById("ivrMonthLabel"),
        picker: document.getElementById("ivrMonthPicker"),
        retry: document.getElementById("ivrMonthRetry"),
        serviceFilter: document.getElementById("ivrMonthServiceFilter"),
        exportCsv: document.getElementById("ivrMonthExportCsv"),
        exportDays: document.getElementById("ivrMonthExportDays"),
        status: document.getElementById("ivrMonthStatus"),
        stats: document.getElementById("ivrMonthStats"),
        tableBody: document.getElementById("ivrMonthTableBody"),
        tableFoot: document.getElementById("ivrMonthTableFoot"),
        toggleAll: document.getElementById("ivrMonthToggleAll"),
        chart: document.getElementById("ivrMonthChart"),
    });
    bindMonthEvents();
    const requested = new URLSearchParams(window.location.search).get("month");
    const latest = latestMonthKey();
    loadMonth(isValidMonthKey(requested) && requested <= latest ? requested : defaultMonthKey());
}

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initializeIvrMonth);
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        buildDaysCsv,
        buildMonthCalendar,
        buildMonthModel,
        buildPositionsCsv,
        formatLongDuration,
        isValidMonthKey,
        monthKeyAdd,
        normalizeSummaryPayload,
    };
}
