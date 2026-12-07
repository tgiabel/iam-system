const IVR_CALL_PAGE_SIZE = 100;
const IVR_CALL_MAX_CACHED_DAYS = 7;
const IVR_CALL_PERSISTED_KEY = "sofaIvrCallDetailsFilters";

const ivrCallState = {
    day: null,
    loading: false,
    error: null,
    allCalls: [],
    searchTerm: "",
    serviceNumber: "",
    issuesOnly: false,
    sortDirection: "asc",
    page: 1,
    expandedKeys: new Set(),
    expandedKpiKey: null,
    metadata: {},
    requestToken: 0,
};

const ivrCallDom = {};
const ivrCallDayCache = new Map();
let ivrCallSearchTimer = null;

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatPlainValue(value) {
    if (value === null || value === undefined || value === "") {
        return "-";
    }
    return String(value);
}

function normalizeValue(value) {
    return String(value ?? "").trim().toLocaleLowerCase("de");
}

function toFiniteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function pad2(value) {
    return String(value).padStart(2, "0");
}

function isValidDayKey(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) {
        return false;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day;
}

function buildDayKey(year, month, day) {
    return `${year}-${pad2(month)}-${pad2(day)}`;
}

function dayKeyAddDays(dayKey, delta) {
    const [year, month, day] = dayKey.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, month - 1, day) + delta * 86400000);
    return buildDayKey(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

function getYesterdayDayKey() {
    const now = new Date();
    const todayKey = buildDayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
    return dayKeyAddDays(todayKey, -1);
}

function formatDayLabel(dayKey) {
    if (!isValidDayKey(dayKey)) {
        return formatPlainValue(dayKey);
    }
    const [year, month, day] = dayKey.split("-");
    return `${day}.${month}.${year}`;
}

function formatNaiveDateTime(value) {
    if (!value) {
        return "-";
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value));
    if (!match) {
        return String(value);
    }
    return `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}:${match[6] || "00"}`;
}

function formatDuration(value) {
    const totalSeconds = Math.max(0, Math.round(toFiniteNumber(value, 0)));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours) {
        return `${hours} Std. ${minutes} Min. ${seconds} Sek.`;
    }
    if (minutes) {
        return `${minutes} Min. ${seconds} Sek.`;
    }
    return `${seconds} Sek.`;
}

function formatTimeOfDay(value) {
    if (!value) {
        return null;
    }
    const match = /T(\d{2}:\d{2}:\d{2})/.exec(String(value));
    return match ? match[1] : String(value);
}

function isConnectedResult(value) {
    return normalizeValue(value) === "verbunden";
}

function resolveConnected(rawFlag, fallback) {
    return typeof rawFlag === "boolean" ? rawFlag : fallback;
}

function optionalText(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const text = String(value).trim();
    return text || null;
}

function optionalNumber(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function normalizeSection(rawSection, index) {
    const raw = rawSection && typeof rawSection === "object" ? rawSection : {};
    return {
        sequence: toFiniteNumber(raw.sequence, index + 1),
        target: raw.target ?? null,
        targetLabel: raw.target_label ?? null,
        result: raw.result ?? null,
        isConnected: resolveConnected(raw.is_connected, isConnectedResult(raw.result)),
        durationSeconds: Math.max(0, toFiniteNumber(raw.duration_seconds, 0)),
        startedAt: optionalText(raw.started_at),
        routingDurationSeconds: optionalNumber(raw.routing_duration_seconds),
        serviceStatus: optionalText(raw.service_status),
        sipStatusCode: optionalNumber(raw.sip_status_code),
        terminationDirection: optionalText(raw.termination_direction),
    };
}

function normalizeCall(rawCall, index = 0) {
    const raw = rawCall && typeof rawCall === "object" ? rawCall : {};
    const sections = (Array.isArray(raw.sections) ? raw.sections : [])
        .map(normalizeSection)
        .sort((left, right) => left.sequence - right.sequence);
    const finalSection = sections.length ? sections[sections.length - 1] : null;
    const finalResult = finalSection ? finalSection.result : (raw.final_result ?? null);
    const callId = raw.call_id ?? null;
    const sectionCount = sections.length || Math.max(0, toFiniteNumber(raw.section_count, 0));
    const totalDurationSeconds = sections.length
        ? sections.reduce((sum, section) => sum + section.durationSeconds, 0)
        : Math.max(0, toFiniteNumber(raw.total_duration_seconds, 0));
    const normalized = {
        key: callId === null || callId === undefined || callId === "" ? `missing-${index}` : String(callId),
        callId,
        startedAt: raw.started_at ?? null,
        serviceNumber: raw.service_number ?? null,
        callingPartyNumber: raw.calling_party_number ?? null,
        origin: raw.origin ?? null,
        originArea: optionalText(raw.origin_area),
        finalTarget: finalSection ? finalSection.target : (raw.final_target ?? null),
        finalTargetLabel: finalSection ? finalSection.targetLabel : (raw.final_target_label ?? null),
        finalResult,
        isConnected: resolveConnected(
            raw.is_connected,
            finalSection ? finalSection.isConnected : isConnectedResult(finalResult),
        ),
        finalTerminationDirection: finalSection ? finalSection.terminationDirection : null,
        sectionCount,
        totalDurationSeconds,
        sections,
    };
    normalized.searchText = normalizeValue([
        normalized.callId,
        normalized.callingPartyNumber,
        normalized.origin,
        normalized.originArea,
        normalized.finalTarget,
        normalized.finalTargetLabel,
        normalized.finalResult,
        ...sections.flatMap(section => [
            section.target,
            section.targetLabel,
            section.result,
            section.serviceStatus,
            section.sipStatusCode,
            section.terminationDirection,
        ]),
    ].filter(value => value !== null && value !== undefined).join(" \u241f "));
    return normalized;
}

function normalizePayload(payload) {
    const rawCalls = payload && Array.isArray(payload.data) ? payload.data : [];
    return rawCalls.map(normalizeCall);
}

function callMatchesSearch(call, searchTerm) {
    const term = normalizeValue(searchTerm);
    return !term || call.searchText.includes(term);
}

function getFilteredSortedCalls() {
    const direction = ivrCallState.sortDirection === "desc" ? -1 : 1;
    return ivrCallState.allCalls
        .filter(call => callMatchesSearch(call, ivrCallState.searchTerm))
        .filter(call => !ivrCallState.serviceNumber || String(call.serviceNumber ?? "") === ivrCallState.serviceNumber)
        .filter(call => !ivrCallState.issuesOnly || !call.isConnected)
        .sort((left, right) => {
            const timeComparison = String(left.startedAt ?? "").localeCompare(String(right.startedAt ?? ""));
            if (timeComparison) {
                return timeComparison * direction;
            }
            return String(left.callId ?? "").localeCompare(String(right.callId ?? "")) * direction;
        });
}

function getKpiTargetLabel(call) {
    const targetLabel = String(call.finalTargetLabel ?? "").trim();
    if (targetLabel) {
        return targetLabel;
    }
    const target = String(call.finalTarget ?? "").trim();
    return target || "Unbekanntes Ziel";
}

function getKpiResultLabel(call) {
    const result = String(call.finalResult ?? "").trim();
    return result || "Ohne Ergebnis";
}

function isInternalDnisTarget(call) {
    return /^dnis\b/i.test(String(call.finalTargetLabel ?? "").trim());
}

function averageDurationSeconds(durationSeconds, callCount) {
    return callCount > 0 ? durationSeconds / callCount : 0;
}

/**
 * Ein Ziel ist zuordenbar, wenn das finale Ziel eine Bezeichnung aus der Zieltabelle hat. Nur dann
 * wird ein nicht verbundener Call (Abrechnungssicht) dem Ziel angerechnet; sonst ist er eine Restposition.
 */
function hasAssignableTarget(call) {
    return Boolean(String(call.finalTargetLabel ?? "").trim());
}

function emptyFailures() {
    return { callCount: 0, durationSeconds: 0, byResult: new Map() };
}

function addFailure(failures, resultLabel, callCount, durationSeconds) {
    failures.callCount += callCount;
    failures.durationSeconds += durationSeconds;
    const key = normalizeValue(resultLabel);
    const entry = failures.byResult.get(key) || { label: resultLabel, callCount: 0, durationSeconds: 0 };
    entry.callCount += callCount;
    entry.durationSeconds += durationSeconds;
    failures.byResult.set(key, entry);
}

function finalizeFailures(failures) {
    return {
        callCount: failures.callCount,
        durationSeconds: failures.durationSeconds,
        results: Array.from(failures.byResult.values())
            .sort((left, right) => right.callCount - left.callCount || left.label.localeCompare(right.label, "de")),
    };
}

/**
 * Gruppiert Calls nach finalem Ziel. Nicht verbundene Calls mit zuordenbarem Ziel zählen beim Ziel mit
 * und werden dort als `failures` ausgewiesen; Restpositionen sind nur Calls ohne zuordenbares Ziel.
 * Tagesansicht: ein Call je Eintrag. Monatsansicht: vorab gezählte Positionen mit `callCount`.
 */
function aggregateCallDurationKpis(calls) {
    const targetsByKey = new Map();
    const restByResult = new Map();
    const failures = emptyFailures();
    let totalDurationSeconds = 0;
    let totalCallCount = 0;
    let restDurationSeconds = 0;
    let restCallCount = 0;

    calls.forEach(call => {
        const durationSeconds = Math.max(0, toFiniteNumber(call.totalDurationSeconds, 0));
        const callCount = Math.max(0, toFiniteNumber(call.callCount, 1));
        totalDurationSeconds += durationSeconds;
        totalCallCount += callCount;
        const failed = !call.isConnected;
        const resultLabel = getKpiResultLabel(call);
        if (failed) {
            addFailure(failures, resultLabel, callCount, durationSeconds);
        }
        if (failed && !hasAssignableTarget(call)) {
            const targetLabel = getKpiTargetLabel(call);
            const resultKey = `${normalizeValue(resultLabel)}\u0000${normalizeValue(targetLabel)}`;
            const result = restByResult.get(resultKey) || {
                label: resultLabel,
                secondaryLabel: targetLabel,
                durationSeconds: 0,
                callCount: 0,
            };
            result.durationSeconds += durationSeconds;
            result.callCount += callCount;
            restByResult.set(resultKey, result);
            restDurationSeconds += durationSeconds;
            restCallCount += callCount;
            return;
        }

        const internalDnis = isInternalDnisTarget(call);
        const sourceLabel = getKpiTargetLabel(call);
        const label = internalDnis ? "Intern" : sourceLabel;
        const targetKey = internalDnis
            ? "group:dnis-internal"
            : `target:${normalizeValue(label) || "unbekanntes-ziel"}`;
        const target = targetsByKey.get(targetKey) || {
            key: targetKey,
            label,
            durationSeconds: 0,
            callCount: 0,
            isInternalDnis: internalDnis,
            failures: emptyFailures(),
            detailItems: new Map(),
        };
        const targetCode = String(call.finalTarget ?? "").trim() || "Unbekanntes Ziel";
        const detailLabel = internalDnis ? sourceLabel : targetCode;
        const detailSecondaryLabel = internalDnis ? targetCode : null;
        const detailKey = `${detailLabel}\u0000${detailSecondaryLabel || ""}`;
        target.durationSeconds += durationSeconds;
        target.callCount += callCount;
        const detailItem = target.detailItems.get(detailKey) || {
            label: detailLabel,
            secondaryLabel: detailSecondaryLabel,
            durationSeconds: 0,
            callCount: 0,
            failures: emptyFailures(),
        };
        detailItem.durationSeconds += durationSeconds;
        detailItem.callCount += callCount;
        if (failed) {
            addFailure(target.failures, resultLabel, callCount, durationSeconds);
            addFailure(detailItem.failures, resultLabel, callCount, durationSeconds);
        }
        target.detailItems.set(detailKey, detailItem);
        targetsByKey.set(targetKey, target);
    });

    const byDuration = (left, right) => right.durationSeconds - left.durationSeconds || left.label.localeCompare(right.label, "de");
    return {
        totalDurationSeconds,
        totalCallCount,
        failures: finalizeFailures(failures),
        targets: Array.from(targetsByKey.values())
            .map(target => ({
                ...target,
                failures: finalizeFailures(target.failures),
                detailItems: Array.from(target.detailItems.values())
                    .map(item => ({ ...item, failures: finalizeFailures(item.failures) }))
                    .sort(byDuration),
            }))
            .sort(byDuration),
        rest: {
            key: "rest",
            durationSeconds: restDurationSeconds,
            callCount: restCallCount,
            results: Array.from(restByResult.values())
                .sort((left, right) => right.durationSeconds - left.durationSeconds
                    || left.label.localeCompare(right.label, "de")
                    || left.secondaryLabel.localeCompare(right.secondaryLabel, "de")),
        },
    };
}

function renderKpiDetails(kpis) {
    if (!ivrCallDom.kpiDetails) {
        return;
    }
    const activeKey = ivrCallState.expandedKpiKey;
    if (!activeKey) {
        ivrCallDom.kpiDetails.hidden = true;
        ivrCallDom.kpiDetails.innerHTML = "";
        return;
    }
    const target = kpis.targets.find(candidate => candidate.key === activeKey);
    const detail = target
        ? {
            title: target.label,
            itemLabel: target.isInternalDnis ? "Zielbezeichnung / Zielcode" : "Zielcode",
            items: target.detailItems,
        }
        : activeKey === kpis.rest.key
            ? { title: "Restpositionen", itemLabel: "Finales Ergebnis / Finales Ziel", items: kpis.rest.results }
            : null;
    if (!detail) {
        ivrCallState.expandedKpiKey = null;
        ivrCallDom.kpiDetails.hidden = true;
        ivrCallDom.kpiDetails.innerHTML = "";
        return;
    }

    ivrCallDom.kpiDetails.hidden = false;
    ivrCallDom.kpiDetails.innerHTML = `
        <div class="ivr-call-kpi-details-heading">
            <span>${escapeHtml(detail.title)} · ${escapeHtml(detail.itemLabel)}</span>
            <span class="ivr-call-kpi-detail-num">Calls</span>
            <span class="ivr-call-kpi-detail-num ivr-call-kpi-detail-avg">Ø Zeit</span>
            <span class="ivr-call-kpi-detail-num">IVR-Zeit</span>
        </div>
        <ul class="ivr-call-kpi-detail-list">
            ${detail.items.map(item => `
                <li>
                    <span class="ivr-call-kpi-detail-target">
                        <span>${escapeHtml(item.label)}</span>
                        ${item.secondaryLabel ? `<span class="ivr-call-kpi-detail-secondary">${escapeHtml(item.secondaryLabel)}</span>` : ""}
                    </span>
                    <span class="ivr-call-kpi-detail-num" data-label="Calls">${escapeHtml(String(item.callCount))}${item.failures?.callCount ? ` ${failureNote(item.failures, String(item.failures.callCount))}` : ""}</span>
                    <span class="ivr-call-kpi-detail-num ivr-call-kpi-detail-avg" data-label="Ø Zeit">${escapeHtml(formatDuration(averageDurationSeconds(item.durationSeconds, item.callCount)))}</span>
                    <strong class="ivr-call-kpi-detail-num" data-label="IVR-Zeit">${escapeHtml(formatDuration(item.durationSeconds))}</strong>
                </li>
            `).join("")}
        </ul>`;
}

function failureTitle(failures, formatSeconds = formatDuration) {
    return [
        `davon nicht verbunden: ${pluralize(failures.callCount, "Call", "Calls")} · ${formatSeconds(failures.durationSeconds)}`,
        ...failures.results.map(result =>
            `${result.label}: ${result.callCount.toLocaleString("de-DE")} · ${formatSeconds(result.durationSeconds)}`),
    ].join("\n");
}

/** Rote Markierung der angerechneten nicht verbundenen Calls; Aufschlüsselung nach Ergebnis im Tooltip. */
function failureNote(failures, value, formatSeconds = formatDuration) {
    if (!failures || !failures.callCount) {
        return "";
    }
    return `<span class="ivr-fail-note" title="${escapeHtml(failureTitle(failures, formatSeconds))}"><span aria-hidden="true">!</span> ${escapeHtml(value)}<span class="sr-only"> nicht verbunden</span></span>`;
}

function kpiCard({ key, label, durationSeconds, callCount = 0, failures = null, active = false, clickable = false }) {
    const content = `
        <span class="ivr-call-kpi-value">${escapeHtml(formatDuration(durationSeconds))}</span>
        <span class="ivr-call-kpi-label">${escapeHtml(label)}</span>
        <span class="ivr-call-kpi-meta">${escapeHtml(String(callCount))} ${callCount === 1 ? "Call" : "Calls"} · Ø ${escapeHtml(formatDuration(averageDurationSeconds(durationSeconds, callCount)))}${failures?.callCount ? ` ${failureNote(failures, String(failures.callCount))}` : ""}</span>`;
    if (!clickable) {
        return `<div class="ivr-call-kpi is-total" title="${escapeHtml(label)}">${content}</div>`;
    }
    return `
        <button type="button" class="ivr-call-kpi is-action${active ? " is-active" : ""}"
            data-kpi-key="${escapeHtml(key)}" aria-expanded="${active}" aria-controls="ivrCallKpiDetails" title="${escapeHtml(label)}">
            ${content}
        </button>`;
}

function buildKpiCardModels(kpis) {
    const cards = [{
        key: null,
        label: "Gesamt IVR-Zeit",
        durationSeconds: kpis.totalDurationSeconds,
        callCount: kpis.totalCallCount,
        failures: kpis.failures,
        clickable: false,
    }];
    cards.push(...kpis.targets.map(target => ({
        ...target,
        clickable: true,
    })));
    if (kpis.rest.results.length) {
        cards.push({
            key: kpis.rest.key,
            label: "Restpositionen",
            durationSeconds: kpis.rest.durationSeconds,
            callCount: kpis.rest.callCount,
            clickable: true,
        });
    }
    return cards;
}

function renderKpis(filteredCalls) {
    if (!ivrCallDom.kpiStrip || !ivrCallDom.kpiDetails) {
        return;
    }
    const hasReportData = !ivrCallState.loading && !ivrCallState.error;
    ivrCallDom.kpiStrip.setAttribute("aria-busy", String(ivrCallState.loading));
    if (!hasReportData) {
        ivrCallState.expandedKpiKey = null;
        ivrCallDom.kpiStrip.innerHTML = `
            <div class="ivr-call-kpi is-total">
                <span class="ivr-call-kpi-value">–</span>
                <span class="ivr-call-kpi-label">Gesamt IVR-Zeit</span>
            </div>`;
        renderKpiDetails({ targets: [], rest: { key: "rest", results: [] } });
        return;
    }

    const kpis = aggregateCallDurationKpis(filteredCalls);
    ivrCallDom.kpiStrip.innerHTML = buildKpiCardModels(kpis)
        .map(card => kpiCard({
            ...card,
            active: ivrCallState.expandedKpiKey === card.key,
        }))
        .join("");
    renderKpiDetails(kpis);
}

function resetKpiDetails() {
    ivrCallState.expandedKpiKey = null;
}

function resultBadge(value, connected) {
    const label = formatPlainValue(value);
    return `
        <span class="ivr-call-result ${connected ? "is-connected" : "is-issue"}">
            ${connected ? "" : '<span class="ivr-call-result-symbol" aria-hidden="true">!</span>'}
            <span>${escapeHtml(label)}</span>
        </span>`;
}

function targetContent(target, label) {
    return `
        <span class="ivr-call-primary">${escapeHtml(formatPlainValue(target))}</span>
        ${label ? `<span class="ivr-call-secondary" title="${escapeHtml(label)}">${escapeHtml(label)}</span>` : ""}`;
}

function secondaryLine(text, className = "") {
    return text
        ? `<span class="ivr-call-secondary${className ? ` ${className}` : ""}" title="${escapeHtml(text)}">${escapeHtml(text)}</span>`
        : "";
}

function terminationLine(direction) {
    return secondaryLine(direction ? `Beendigungsrichtung: ${direction}` : null);
}

// Richtwert aus den Daten: höchstens 4 Abschnitte je Call (NuTSS 17.11.–01.12.2026, Altquelle
// 17.09.–16.11.2026). Erst darüber werden die frühesten Punkte der Zeitleiste ausgeblendet.
const IVR_CALL_MAX_VISIBLE_DOTS = 6;

function sectionDotTooltip(section) {
    const target = [section.target, section.targetLabel ? `(${section.targetLabel})` : null]
        .filter(Boolean)
        .join(" ");
    return [
        `Abschnitt ${formatPlainValue(section.sequence)}`,
        target || null,
        section.result,
        section.sipStatusCode === null ? null : `SIP ${section.sipStatusCode}`,
        formatDuration(section.durationSeconds),
    ].filter(Boolean).join(" · ");
}

/**
 * Teilt die Abschnitte für die flache Punktreihe: Gekappt werden die frühesten, damit das
 * Ende des Anrufs sichtbar bleibt. Die Punkte zeigen nur „verbunden“ oder „nicht verbunden“
 * je Abschnitt, ohne Deutung des Zusammenhangs.
 */
function splitDotSections(sections, maxVisible = IVR_CALL_MAX_VISIBLE_DOTS) {
    const hiddenCount = Math.max(0, sections.length - maxVisible);
    const hidden = sections.slice(0, hiddenCount);
    return {
        hiddenCount,
        hiddenNotConnectedCount: hidden.filter(section => !section.isConnected).length,
        visible: sections.slice(hiddenCount),
    };
}

function sectionDotLabel(sections, split) {
    const parts = split.visible.map(section =>
        `Abschnitt ${formatPlainValue(section.sequence)} ${section.isConnected ? "verbunden" : "nicht verbunden"}`);
    if (split.hiddenCount) {
        parts.unshift(`${split.hiddenCount} frühere Abschnitte ausgeblendet`);
    }
    return `${sections.length} Abschnitte: ${parts.join(", ")}`;
}

function sectionDot(section) {
    const state = section.isConnected ? "is-connected" : "is-issue";
    return `<span class="ivr-call-dot ${state}" title="${escapeHtml(sectionDotTooltip(section))}">${
        section.isConnected ? "" : '<span aria-hidden="true">!</span>'
    }</span>`;
}

function renderSectionDots(call) {
    if (!call.sections.length) {
        return "";
    }
    const split = splitDotSections(call.sections);
    const parts = [];
    if (split.hiddenCount) {
        const detail = split.hiddenNotConnectedCount
            ? `, davon ${split.hiddenNotConnectedCount} nicht verbunden`
            : "";
        parts.push(
            `<span class="ivr-call-dot is-hidden-count" title="${escapeHtml(`${split.hiddenCount} frühere Abschnitte ausgeblendet${detail}`)}">${split.hiddenCount}</span>`,
            '<span class="ivr-call-dot-line is-dotted"></span>',
        );
    }
    split.visible.forEach((section, index) => {
        if (index > 0) {
            parts.push('<span class="ivr-call-dot-line"></span>');
        }
        parts.push(sectionDot(section));
    });
    return `<span class="ivr-call-dots" role="img" aria-label="${escapeHtml(sectionDotLabel(call.sections, split))}">${parts.join("")}</span>`;
}

function sectionRawStatus(section) {
    const parts = [
        section.serviceStatus,
        section.sipStatusCode === null ? null : `SIP ${section.sipStatusCode}`,
    ].filter(Boolean);
    return parts.length
        ? `<span class="ivr-call-section-raw">${escapeHtml(parts.join(" · "))}</span>`
        : "";
}

function renderSections(call) {
    if (!call.sections.length) {
        return `<div class="ui-empty-state ui-empty-inline">Für diesen Call wurden keine Routingabschnitte geliefert.</div>`;
    }
    return `
        <div class="ivr-call-sections">
            <h2 class="ivr-call-sections-title">Routingverlauf für Call ${escapeHtml(formatPlainValue(call.callId))}</h2>
            <ol class="ivr-call-section-list">
                ${call.sections.map(section => `
                    <li class="ivr-call-section">
                        <span class="ivr-call-section-rail ${section.isConnected ? "is-connected" : "is-issue"}" aria-hidden="true"></span>
                        <span>
                            <span class="ivr-call-section-number">Abschnitt ${escapeHtml(formatPlainValue(section.sequence))}</span>
                            ${secondaryLine(formatTimeOfDay(section.startedAt))}
                        </span>
                        <span>${targetContent(section.target, section.targetLabel)}</span>
                        <span>
                            <span class="ivr-call-section-result">${resultBadge(section.result, section.isConnected)}${sectionRawStatus(section)}</span>
                            ${terminationLine(section.terminationDirection)}
                        </span>
                        <span class="ivr-call-section-duration">
                            <span>Abschnittsdauer: <strong>${escapeHtml(formatDuration(section.durationSeconds))}</strong></span>
                            ${section.routingDurationSeconds > 0 ? `<span>Routingdauer: <strong>${escapeHtml(formatDuration(section.routingDurationSeconds))}</strong></span>` : ""}
                        </span>
                    </li>
                `).join("")}
            </ol>
        </div>`;
}

function renderStateRow(message) {
    ivrCallDom.tableBody.innerHTML = `
        <tr class="ivr-call-details-state-row">
            <td colspan="9"><div class="ui-empty-state">${escapeHtml(message)}</div></td>
        </tr>`;
}

function renderTable(calls, startIndex) {
    if (!ivrCallDom.tableBody) {
        return;
    }
    if (ivrCallState.loading) {
        renderStateRow("");
        return;
    }
    if (ivrCallState.error) {
        renderStateRow("Die Call-Daten konnten nicht geladen werden. Bitte erneut versuchen.");
        return;
    }
    if (!ivrCallState.allCalls.length) {
        renderStateRow(`Keine Anrufe für den ${formatDayLabel(ivrCallState.day)}. Das ist kein technischer Fehler.`);
        return;
    }
    if (!calls.length) {
        renderStateRow("Keine Calls entsprechen der aktuellen Suche und Filterung.");
        return;
    }

    ivrCallDom.tableBody.innerHTML = calls.map((call, index) => {
        const expanded = ivrCallState.expandedKeys.has(call.key);
        const panelId = `ivr-call-section-panel-${startIndex + index}`;
        const row = `
            <tr class="ivr-call-row${expanded ? " is-expanded" : ""}"
                data-call-key="${escapeHtml(call.key)}"
                tabindex="0"
                aria-expanded="${expanded}"
                aria-controls="${panelId}">
                <td>
                    <button type="button" class="ivr-call-toggle" aria-expanded="${expanded}" aria-controls="${panelId}" aria-label="Routingdetails für Call ${escapeHtml(formatPlainValue(call.callId))} ${expanded ? "schließen" : "öffnen"}">
                        <svg class="ivr-call-toggle-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
                            <path d="M5.5 7.5 10 12l4.5-4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                </td>
                <td>
                    <span class="ivr-call-primary">${escapeHtml(formatNaiveDateTime(call.startedAt))}</span>
                    <span class="ivr-call-secondary" title="${escapeHtml(formatPlainValue(call.callId))}">Call-ID: ${escapeHtml(formatPlainValue(call.callId))}</span>
                </td>
                <td>${escapeHtml(formatPlainValue(call.serviceNumber))}</td>
                <td>${escapeHtml(formatPlainValue(call.callingPartyNumber))}</td>
                <td>
                    ${escapeHtml(formatPlainValue(call.origin))}
                    ${secondaryLine(call.originArea)}
                </td>
                <td>${targetContent(call.finalTarget, call.finalTargetLabel)}</td>
                <td>
                    ${resultBadge(call.finalResult, call.isConnected)}
                    ${terminationLine(call.finalTerminationDirection)}
                </td>
                <td class="ivr-call-sections-cell">
                    <span class="ivr-call-primary">${escapeHtml(formatPlainValue(call.sectionCount))}</span>
                    ${renderSectionDots(call)}
                </td>
                <td>${escapeHtml(formatDuration(call.totalDurationSeconds))}</td>
            </tr>`;
        if (!expanded) {
            return row;
        }
        return `${row}
            <tr id="${panelId}" class="ivr-call-detail-row">
                <td colspan="9">${renderSections(call)}</td>
            </tr>`;
    }).join("");
}

function pluralize(count, singular, plural) {
    return `${count.toLocaleString("de-DE")} ${count === 1 ? singular : plural}`;
}

/** Zentraler Ladebalken (ui.css) im Statusbereich; nur einmal eingesetzt, sonst begänne die Füllung von vorn. */
function showLoadingBar(container, label) {
    if (!container.querySelector(".ui-loading-bar")) {
        container.innerHTML = `<div class="ui-loading-bar" role="progressbar" aria-label="${escapeHtml(label)}"></div>`;
    }
}

function updateStatus(filteredCalls) {
    if (!ivrCallDom.status) {
        return;
    }
    const sectionCount = filteredCalls.reduce((sum, call) => sum + call.sectionCount, 0);
    ivrCallDom.count.textContent = pluralize(filteredCalls.length, "Call", "Calls");
    ivrCallDom.sectionCount.textContent = pluralize(sectionCount, "Abschnitt", "Abschnitte");
    ivrCallDom.status.classList.toggle("is-error", Boolean(ivrCallState.error));
    if (ivrCallState.loading) {
        showLoadingBar(ivrCallDom.status, "Call-Daten werden geladen");
        return;
    }
    if (ivrCallState.error) {
        ivrCallDom.status.textContent = ivrCallState.error;
        return;
    }
    const availableThrough = ivrCallState.metadata.dataAvailableThrough;
    ivrCallDom.status.textContent = availableThrough
        ? `Daten verfügbar bis ${formatDayLabel(availableThrough)}. Sortierung und Seitennavigation erfolgen auf Call-Ebene.`
        : "Sortierung und Seitennavigation erfolgen auf Call-Ebene.";
}

function updateControls(filteredCount, totalPages) {
    const yesterday = getYesterdayDayKey();
    ivrCallDom.dayLabel.textContent = formatDayLabel(ivrCallState.day);
    ivrCallDom.dayPicker.value = ivrCallState.day || "";
    ivrCallDom.dayPicker.max = yesterday;
    ivrCallDom.prevDay.disabled = ivrCallState.loading;
    ivrCallDom.nextDay.disabled = ivrCallState.loading || !ivrCallState.day || ivrCallState.day >= yesterday;
    ivrCallDom.retry.disabled = ivrCallState.loading;
    ivrCallDom.exportCsv.disabled = ivrCallState.loading || Boolean(ivrCallState.error) || filteredCount === 0;
    ivrCallDom.prevPage.disabled = ivrCallState.loading || ivrCallState.page <= 1;
    ivrCallDom.nextPage.disabled = ivrCallState.loading || ivrCallState.page >= totalPages;
    ivrCallDom.pageLabel.textContent = `Seite ${ivrCallState.page} / ${totalPages}`;
    ivrCallDom.sortIndicator.textContent = ivrCallState.sortDirection === "asc" ? "▲" : "▼";
}

function renderPage() {
    const filtered = getFilteredSortedCalls();
    const totalPages = Math.max(1, Math.ceil(filtered.length / IVR_CALL_PAGE_SIZE));
    ivrCallState.page = Math.min(Math.max(ivrCallState.page, 1), totalPages);
    const startIndex = (ivrCallState.page - 1) * IVR_CALL_PAGE_SIZE;
    renderTable(filtered.slice(startIndex, startIndex + IVR_CALL_PAGE_SIZE), startIndex);
    renderKpis(filtered);
    updateStatus(filtered);
    updateControls(filtered.length, totalPages);
}

function updateServiceFilterOptions() {
    const serviceNumbers = Array.from(new Set(
        ivrCallState.allCalls
            .map(call => call.serviceNumber)
            .filter(value => value !== null && value !== undefined && value !== "")
            .map(String),
    )).sort((left, right) => left.localeCompare(right, "de", { numeric: true }));

    if (ivrCallState.serviceNumber && !serviceNumbers.includes(ivrCallState.serviceNumber)) {
        ivrCallState.serviceNumber = "";
    }
    ivrCallDom.serviceFilter.innerHTML = [
        '<option value="">Alle Servicenummern</option>',
        ...serviceNumbers.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`),
    ].join("");
    ivrCallDom.serviceFilter.value = ivrCallState.serviceNumber;
}

function escapeCsvValue(value) {
    const text = String(value ?? "");
    const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replace(/"/g, '""')}"`;
}

const IVR_CALL_CSV_COLUMNS = [
    ["Call-ID", (call) => call.callId],
    ["Callstart", (call) => call.startedAt],
    ["Servicerufnummer", (call) => call.serviceNumber],
    ["Anrufernummer", (call) => call.callingPartyNumber],
    ["Herkunft", (call) => call.origin],
    ["Finales Ziel", (call) => call.finalTarget],
    ["Finale Zielbezeichnung", (call) => call.finalTargetLabel],
    ["Finales Ergebnis", (call) => call.finalResult],
    ["Anzahl Routingabschnitte", (call) => call.sectionCount],
    ["Gesamtdauer Sekunden", (call) => call.totalDurationSeconds],
    ["Abschnittsnummer", (_call, section) => section?.sequence],
    ["Abschnittsziel", (_call, section) => section?.target],
    ["Abschnitt Zielbezeichnung", (_call, section) => section?.targetLabel],
    ["Abschnittsergebnis", (_call, section) => section?.result],
    ["Abschnittsdauer Sekunden", (_call, section) => section?.durationSeconds],
    ["Herkunftsbereich", (call) => call.originArea],
    ["Abschnittsbeginn", (_call, section) => section?.startedAt],
    ["Routingdauer Sekunden", (_call, section) => section?.routingDurationSeconds],
    ["Service-Status", (_call, section) => section?.serviceStatus],
    ["SIP-Code", (_call, section) => section?.sipStatusCode],
    ["Beendigungsrichtung", (_call, section) => section?.terminationDirection],
];

/** CSV für Excel: BOM, Semikolon, CRLF; erste Zeile sind die Spaltennamen. */
function toCsv(rows) {
    return `\ufeff${rows.map(row => row.map(escapeCsvValue).join(";")).join("\r\n")}\r\n`;
}

function downloadCsvFile(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function buildCsv(calls) {
    const rows = calls.flatMap(call => (call.sections.length ? call.sections : [null])
        .map(section => IVR_CALL_CSV_COLUMNS.map(([, getter]) => getter(call, section))));
    return toCsv([IVR_CALL_CSV_COLUMNS.map(([label]) => label), ...rows]);
}

function downloadCsv() {
    const calls = getFilteredSortedCalls();
    if (ivrCallState.loading || ivrCallState.error || !calls.length) {
        return;
    }
    downloadCsvFile(`ivr-call-details-${ivrCallState.day || "export"}.csv`, buildCsv(calls));
}

/** Fehlertext einer SOFA-API-Antwort: `detail` als Text (SD-API) oder `error` (SOFA); Listen (FastAPI) generisch. */
function apiErrorMessage(data, fallback) {
    const detail = typeof data.detail === "string" ? data.detail : data.detail?.message;
    return detail || data.error || fallback;
}

function storeDayInCache(day, entry) {
    if (ivrCallDayCache.has(day)) {
        ivrCallDayCache.delete(day);
    }
    ivrCallDayCache.set(day, entry);
    while (ivrCallDayCache.size > IVR_CALL_MAX_CACHED_DAYS) {
        ivrCallDayCache.delete(ivrCallDayCache.keys().next().value);
    }
}

function getDayFromCache(day) {
    const entry = ivrCallDayCache.get(day);
    if (!entry) {
        return null;
    }
    ivrCallDayCache.delete(day);
    ivrCallDayCache.set(day, entry);
    return entry;
}

const ivrCallApi = {
    async getCallDetails(day) {
        const response = await fetch(`/api/reporting/ivr/call-details?day=${encodeURIComponent(day)}`);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(apiErrorMessage(data, `Call-Detailreport konnte nicht geladen werden (${response.status})`));
        }
        return data;
    },
};

async function loadReport(day, { forceRefresh = false } = {}) {
    const yesterday = getYesterdayDayKey();
    if (!isValidDayKey(day) || day > yesterday) {
        return;
    }
    const requestToken = ++ivrCallState.requestToken;
    if (forceRefresh) {
        ivrCallDayCache.delete(day);
    }
    const cached = getDayFromCache(day);
    if (cached) {
        ivrCallState.day = day;
        ivrCallState.loading = false;
        ivrCallState.allCalls = cached.calls;
        ivrCallState.metadata = cached.metadata;
        ivrCallState.error = null;
        ivrCallState.page = 1;
        ivrCallState.expandedKeys.clear();
        resetKpiDetails();
        updateServiceFilterOptions();
        savePersistedDay();
        renderPage();
        return;
    }

    ivrCallState.loading = true;
    ivrCallState.error = null;
    ivrCallState.day = day;
    ivrCallState.allCalls = [];
    ivrCallState.metadata = {};
    ivrCallState.expandedKeys.clear();
    resetKpiDetails();
    renderPage();
    try {
        const payload = await ivrCallApi.getCallDetails(day);
        if (requestToken !== ivrCallState.requestToken) {
            return;
        }
        const resolvedDay = isValidDayKey(payload.day) ? payload.day : day;
        const entry = {
            calls: normalizePayload(payload),
            metadata: {
                callCount: payload.call_count,
                sectionCount: payload.section_count,
                dataAvailableThrough: payload.data_available_through,
            },
        };
        storeDayInCache(resolvedDay, entry);
        ivrCallState.day = resolvedDay;
        ivrCallState.allCalls = entry.calls;
        ivrCallState.metadata = entry.metadata;
        ivrCallState.page = 1;
        updateServiceFilterOptions();
        savePersistedDay();
    } catch (error) {
        if (requestToken !== ivrCallState.requestToken) {
            return;
        }
        console.error("IVR Call-Detailreport Fehler", error);
        ivrCallState.allCalls = [];
        ivrCallState.metadata = {};
        updateServiceFilterOptions();
        ivrCallState.error = error.message || "Call-Detailreport konnte nicht geladen werden.";
    } finally {
        if (requestToken === ivrCallState.requestToken) {
            ivrCallState.loading = false;
            renderPage();
        }
    }
}

function savePersistedDay() {
    try {
        localStorage.setItem(IVR_CALL_PERSISTED_KEY, JSON.stringify({ day: ivrCallState.day }));
    } catch (error) {
        console.error("Reporttag konnte nicht gespeichert werden", error);
    }
}

function loadPersistedDay() {
    try {
        const saved = JSON.parse(localStorage.getItem(IVR_CALL_PERSISTED_KEY) || "{}");
        if (isValidDayKey(saved.day)) {
            ivrCallState.day = saved.day;
        }
    } catch (error) {
        console.error("Gespeicherter Reporttag konnte nicht geladen werden", error);
    }
}

function toggleCall(key) {
    if (ivrCallState.expandedKeys.has(key)) {
        ivrCallState.expandedKeys.delete(key);
    } else {
        ivrCallState.expandedKeys.add(key);
    }
    renderPage();
    const row = Array.from(ivrCallDom.tableBody.querySelectorAll(".ivr-call-row"))
        .find(candidate => candidate.dataset.callKey === key);
    row?.focus();
}

function cacheDom() {
    ivrCallDom.prevDay = document.getElementById("ivrCallPrevDay");
    ivrCallDom.nextDay = document.getElementById("ivrCallNextDay");
    ivrCallDom.dayLabel = document.getElementById("ivrCallDayLabel");
    ivrCallDom.dayPicker = document.getElementById("ivrCallDayPicker");
    ivrCallDom.retry = document.getElementById("ivrCallRetryBtn");
    ivrCallDom.kpiStrip = document.getElementById("ivrCallKpiStrip");
    ivrCallDom.kpiDetails = document.getElementById("ivrCallKpiDetails");
    ivrCallDom.search = document.getElementById("ivrCallSearchInput");
    ivrCallDom.serviceFilter = document.getElementById("ivrCallServiceFilter");
    ivrCallDom.issuesOnly = document.getElementById("ivrCallIssueOnly");
    ivrCallDom.count = document.getElementById("ivrCallCount");
    ivrCallDom.sectionCount = document.getElementById("ivrCallSectionCount");
    ivrCallDom.exportCsv = document.getElementById("ivrCallExportCsv");
    ivrCallDom.status = document.getElementById("ivrCallReportStatus");
    ivrCallDom.tableBody = document.getElementById("ivrCallTableBody");
    ivrCallDom.sortStart = document.getElementById("ivrCallSortStart");
    ivrCallDom.sortIndicator = document.getElementById("ivrCallSortIndicator");
    ivrCallDom.prevPage = document.getElementById("ivrCallPrevPage");
    ivrCallDom.nextPage = document.getElementById("ivrCallNextPage");
    ivrCallDom.pageLabel = document.getElementById("ivrCallPageLabel");
}

function bindEvents() {
    ivrCallDom.prevDay.addEventListener("click", () => loadReport(dayKeyAddDays(ivrCallState.day, -1)));
    ivrCallDom.nextDay.addEventListener("click", () => loadReport(dayKeyAddDays(ivrCallState.day, 1)));
    ivrCallDom.dayLabel.addEventListener("click", () => {
        if (typeof ivrCallDom.dayPicker.showPicker === "function") {
            ivrCallDom.dayPicker.showPicker();
        } else {
            ivrCallDom.dayPicker.focus();
            ivrCallDom.dayPicker.click();
        }
    });
    ivrCallDom.dayPicker.addEventListener("change", event => loadReport(event.target.value));
    ivrCallDom.retry.addEventListener("click", () => loadReport(ivrCallState.day, { forceRefresh: true }));
    ivrCallDom.search.addEventListener("input", event => {
        ivrCallState.searchTerm = event.target.value || "";
        ivrCallState.page = 1;
        resetKpiDetails();
        renderKpis(getFilteredSortedCalls());
        clearTimeout(ivrCallSearchTimer);
        ivrCallSearchTimer = window.setTimeout(renderPage, 180);
    });
    ivrCallDom.serviceFilter.addEventListener("change", event => {
        ivrCallState.serviceNumber = event.target.value || "";
        ivrCallState.page = 1;
        resetKpiDetails();
        renderPage();
    });
    ivrCallDom.issuesOnly.addEventListener("change", event => {
        ivrCallState.issuesOnly = event.target.checked;
        ivrCallState.page = 1;
        resetKpiDetails();
        renderPage();
    });
    ivrCallDom.sortStart.addEventListener("click", () => {
        ivrCallState.sortDirection = ivrCallState.sortDirection === "asc" ? "desc" : "asc";
        ivrCallState.page = 1;
        renderPage();
    });
    ivrCallDom.prevPage.addEventListener("click", () => {
        ivrCallState.page -= 1;
        renderPage();
    });
    ivrCallDom.nextPage.addEventListener("click", () => {
        ivrCallState.page += 1;
        renderPage();
    });
    ivrCallDom.exportCsv.addEventListener("click", downloadCsv);
    ivrCallDom.kpiStrip.addEventListener("click", event => {
        const card = event.target.closest("[data-kpi-key]");
        if (!card) {
            return;
        }
        const key = card.dataset.kpiKey;
        ivrCallState.expandedKpiKey = ivrCallState.expandedKpiKey === key ? null : key;
        renderKpis(getFilteredSortedCalls());
        Array.from(ivrCallDom.kpiStrip.querySelectorAll("[data-kpi-key]"))
            .find(candidate => candidate.dataset.kpiKey === key)
            ?.focus();
    });
    ivrCallDom.tableBody.addEventListener("click", event => {
        const row = event.target.closest(".ivr-call-row");
        if (row) {
            toggleCall(row.dataset.callKey);
        }
    });
    ivrCallDom.tableBody.addEventListener("keydown", event => {
        if ((event.key === "Enter" || event.key === " ") && event.target.matches(".ivr-call-row")) {
            event.preventDefault();
            toggleCall(event.target.dataset.callKey);
        }
    });
}

function initializeIvrCallDetails() {
    if (!document.getElementById("ivrCallTableBody")) {
        return;
    }
    cacheDom();
    loadPersistedDay();
    const requestedDay = new URLSearchParams(window.location.search).get("day");
    if (isValidDayKey(requestedDay)) {
        ivrCallState.day = requestedDay;
    }
    const yesterday = getYesterdayDayKey();
    if (!isValidDayKey(ivrCallState.day) || ivrCallState.day > yesterday) {
        ivrCallState.day = yesterday;
    }
    bindEvents();
    loadReport(ivrCallState.day);
}

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initializeIvrCallDetails);
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        averageDurationSeconds,
        failureTitle,
        hasAssignableTarget,
        buildCsv,
        toCsv,
        buildKpiCardModels,
        callMatchesSearch,
        escapeCsvValue,
        formatDuration,
        formatTimeOfDay,
        aggregateCallDurationKpis,
        isConnectedResult,
        isValidDayKey,
        normalizeCall,
        normalizePayload,
        renderSectionDots,
        splitDotSections,
    };
}
