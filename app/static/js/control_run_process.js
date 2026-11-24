// Kontrollfenster der Prozesskontrolle (UX U23–U28): eine Zeile je Entzugsprozess mit Kästchen je Entzug, Details mit
// Vorprüfung und Entzügen, Verlauf je Entzug im Modal, gleiche Bewertung für mehrere. Gerüst, Kopf, Editor und
// Nachrichten in control_run.js; Logik in control_process_model.js.
(function () {
    "use strict";

    window.ControlRunViews = window.ControlRunViews || {};
    window.ControlRunViews.PROCESS = function (kit) {
        const { ctx, state, M, C, $, root, esc, chip, day, icons, sortTh, rowShell, personMeta, facts } = kit;
        const { fetchJson, runUrl, apiErrorMessage, rowById, openRow, renderMeta } = kit;
        const { CHECK, ALERT, WARN, CHECK_CIRCLE, HISTORY } = icons;
        // Spalten: Status (außerhalb) · Prozess · Person · Frist · Entzüge · Prüfung · Aktionen. Die Prüfpunkte der
        // Vorprüfung und die einzelnen Entzüge stehen in der aufgeklappten Zeile.

        const PROCESS_SPAN = 7;
        const rowOfProcess = processId => state.rows.find(row => row.process?.id === processId);
        const PROCESS_COLS = `<colgroup><col class="ctr-col-mark"><col class="ctr-col-process"><col><col class="ctr-col-due">`
            + `<col class="ctr-col-tasks"><col class="ctr-col-check"><col class="ctr-col-actions"></colgroup>`;
        const OUTCOME_TEXT = { ontime: "fristgerecht", late: "verspätet", overdue: "offen, überfällig", open: "offen", cancelled: "storniert", unknown: "ohne Frist" };
        const shortName = name => C.shortName(name);

        function processHead() {
            const evidence = state.run.evidence || {};
            return `<table class="ctr-table ctr-process">${PROCESS_COLS}
                <thead>
                    <tr class="ctr-groups">
                        <th class="ctr-mark" rowspan="2"></th>
                        <th colspan="6" class="ctr-group ctr-edge-l ctr-edge-r"><strong>Entzugsprozesse</strong>`
                            + `<span class="ctr-group-count">${evidence.processes ?? "–"} Prozesse · ${evidence.tasks ?? "–"} Entzüge</span></th>
                    </tr>
                    <tr class="ctr-cols">${sortTh("process", "Prozess", "ctr-edge-l")}${sortTh("person", "Person")}${sortTh("due", "Frist")}`
                        + `${sortTh("tasks", "Entzüge")}${sortTh("finding", "Prüfung")}<th class="ctr-edge-r"><span class="ui-visually-hidden">Aktionen</span></th></tr>
                </thead>
            </table>`;
        }

        function processTable(rows) {
            const body = rows.length ? rows.map(processRow).join("")
                : `<tr><td class="ctr-mark"></td><td colspan="${PROCESS_SPAN - 1}" class="ui-list-empty">Keine Positionen</td></tr>`;
            return `<table class="ctr-table ctr-process" aria-label="Positionen">${PROCESS_COLS}<tbody>${body}</tbody></table>`;
        }

        // Eigenbeteiligt (E3, nur markiert): der Prüfer hat den Prozess ausgelöst oder ist die Person.
        function selfChip(row) {
            if (!M.primary(row).self_affected) return "";
            return chip(row.process.initiator?.id === ctx.me?.id ? "Selbst ausgelöst" : "Eigener Prozess", "accent");
        }

        function pipsHtml(row) {
            const pips = M.pips(row);
            const counts = pips.reduce((acc, pip) => ({ ...acc, [pip.outcome]: (acc[pip.outcome] || 0) + 1 }), {});
            const label = Object.entries(counts).map(([outcome, count]) => `${count} ${OUTCOME_TEXT[outcome]}`).join(", ");
            return `<span class="ctr-pips" role="img" aria-label="${esc(label)}" title="${esc(label)}">`
                + pips.map(pip => `<span class="ctr-pip is-${pip.outcome}"></span>`).join("") + `</span>`;
        }

        function taskSummary(row) {
            const stats = M.taskStats(row);
            if (!stats.total) return `${stats.cancelled} storniert`;
            return [`${stats.done}/${stats.total} erledigt`, stats.late ? `${stats.late} verspätet` : "",
                stats.overdue ? `${stats.overdue} überfällig` : ""].filter(Boolean).join(" · ");
        }

        // Prüfung: vorgeprüft oder der Befund; darunter das Maß (Tage) bzw. die Bewertung.
        function checkCell(row) {
            const item = M.primary(row);
            const stats = M.taskStats(row);
            if (!item.finding_code && !item.flag) {
                const by = row.process.cancellation?.superseded_by;
                return `<span class="ctr-prechecked">${CHECK}${esc(M.AUTO_LABEL)}</span>`
                    + (by ? `<small class="ctr-sub">abgelöst durch #${esc(String(by.id))}</small>` : "");
            }
            const measure = { LATE: `bis ${stats.maxLate} T verspätet`, OPEN_OVERDUE: `seit ${stats.maxOverdue} T offen` }[item.finding_code] || "";
            const sub = item.decision ? M.decisionLabel(item.decision) : measure;
            return `<span class="ctr-finding">${esc(M.classOf(row).label)}</span>${sub ? `<small class="ctr-sub">${esc(sub)}</small>` : ""}`;
        }

        function processRow(row) {
            const process = row.process;
            const item = M.primary(row);
            const context = process.change ? `${process.change.from} → ${process.change.to}` : process.role?.name || "";
            const sub = [context, process.initiator ? `ausgelöst von ${shortName(process.initiator.name)}` : ""].filter(Boolean).join(" · ");
            const chips = (item.payload?.carried_over ? chip("Übertrag") : "") + selfChip(row);
            const due = process.due
                ? `${esc(day(process.due))}<small class="ctr-sub">${esc(process.due_label || "")}</small>`
                : `<span class="ctr-missing">unbekannt</span>`;
            const cells = `<td><span class="ctr-person"><strong>${esc(process.label)}</strong><span class="ui-table-mono ctr-pid">#${esc(String(process.id))}</span>${chips}</span>`
                    + `<small class="ctr-sub">${esc(sub)}</small></td>`
                + `<td>${esc(row.person.name)}<small class="ctr-sub">${esc(personMeta(row.person))}</small></td>`
                + `<td>${due}</td>`
                + `<td>${pipsHtml(row)}<small class="ctr-sub">${esc(taskSummary(row))}</small></td>`
                + `<td>${checkCell(row)}</td>`;
            return rowShell(row, cells, PROCESS_SPAN);
        }

        // Links: was die Vorprüfung festgestellt hat, je Punkt erfüllt, Befund oder Hinweis.
        function checksHtml(row) {
            const process = row.process;
            const icons = { ok: CHECK, fail: ALERT, hint: WARN };
            const list = M.checks(row).map(check => {
                const cls = check.ok === true ? "ok" : check.ok === false ? "fail" : "hint";
                let text = esc(check.text);
                if (check.ref && rowOfProcess(check.ref)) {
                    text = text.replace(`#${check.ref}`, `<button type="button" class="ctr-link" data-goto="${check.ref}">#${check.ref}</button>`);
                }
                const reason = check.quote ? `<span class="ctr-chk-quote">„${esc(check.quote)}“</span>` : "";
                return `<li class="ctr-chk is-${cls}"><span class="ctr-chk-icon">${icons[cls]}</span>`
                    + `<span class="ctr-chk-label">${esc(check.label)}</span><span class="ctr-chk-text">${text}${reason}</span></li>`;
            }).join("");
            const context = process.change ? `${esc(process.change.from)} → ${esc(process.change.to)}` : esc(process.role?.name || "");
            return `<h4 class="ctr-origin-head is-sofa">${CHECK_CIRCLE}Vorprüfung</h4><ul class="ctr-checks">${list}</ul>`
                + facts([
                    ["Ausgelöst", process.initiator ? `${esc(process.initiator.name)}, ${esc(C.formatDateTime(process.started_at))}` : ""],
                    [process.change ? "Wechsel" : "Rolle", context],
                ]);
        }

        function taskNo(task) {
            return M.taskAccess(task, ctx.backlogs, ctx.all_backlogs) === "open"
                ? `<button type="button" class="ctr-link" data-task="${task.id}">#${task.id}</button>`
                : `<span class="ctr-task-no" title="${esc(`Backlog ${task.backlog?.name || ""} nicht sichtbar`)}">#${task.id}</span>`;
        }

        // Stand einer Entzugsaufgabe: erledigt wann und von wem (BOT oder Person), verspätet um, offen seit; bei offenen
        // Aufgaben der Stand heute.
        function taskDone(task) {
            const outcome = M.taskOutcome(task);
            if (outcome === "cancelled") return `<span class="ui-table-muted">storniert</span>`;
            if (task.status === "COMPLETED") {
                const who = task.completed_by?.name || (task.handling === "BOT" ? "BOT" : "");
                const manual = task.manual_completion ? ` <span class="ctr-tag" title="${esc(task.manual_note || "")}">manuell</span>` : "";
                const late = task.late_days > 0 ? ` ${chip(`+${task.late_days} T`, "warning")}` : "";
                return `${esc(C.formatDateTime(task.completed_at))}${late}<small class="ctr-sub">${esc(who)}${manual}</small>`;
            }
            const stand = task.assignee ? `in Bearbeitung bei ${task.assignee.name}` : "offen";
            const overdue = task.overdue_days > 0 ? ` ${chip(`${task.overdue_days} T überfällig`, "error")}` : "";
            const now = task.current?.status === "COMPLETED"
                ? `<small class="ctr-sub ctr-now is-done">heute: erledigt ${esc(day(task.current.completed_at))}</small>`
                : task.current ? `<small class="ctr-sub ctr-now">heute: weiter offen</small>` : "";
            return `${esc(stand)}${overdue}${now}`;
        }

        // Rechts: die Entzüge des Prozesses mit Frist und Abschluss (Raster statt Tabelle in der Tabelle). Ein Klick auf
        // einen Entzug öffnet seinen Verlauf im Modal; das flache Symbol am Zeilenende erscheint beim Überfahren.
        function tasksHtml(row) {
            const list = row.tasks.map(task => {
                const outcome = M.taskOutcome(task);
                const button = `<button type="button" class="ui-flat-button ui-flat-button--icon ui-flat-button--sm ctr-log-btn" `
                    + `aria-haspopup="dialog" aria-label="Verlauf von Aufgabe #${task.id}" title="Verlauf">${HISTORY}</button>`;
                return `<div class="ctr-tasks-row" role="row" data-task-log="${task.id}">`
                    + `<span role="cell"><span class="ctr-pip is-${outcome}" title="${esc(OUTCOME_TEXT[outcome])}"></span></span>`
                    + `<span role="cell"><strong>${esc(task.resource?.system)}</strong> · ${esc(task.resource?.name)}`
                    + `<small class="ctr-sub">${taskNo(task)} · ${esc(task.backlog?.name || "")}${task.handling === "BOT" ? " · BOT" : ""}</small></span>`
                    + `<span role="cell" class="ctr-tasks-due">${task.due ? esc(day(task.due)) : '<span class="ctr-missing">ohne Frist</span>'}</span>`
                    + `<span role="cell">${taskDone(task)}</span><span role="cell" class="ctr-tasks-tool">${button}</span></div>`;
            }).join("");
            return `<h4 class="ctr-origin-head is-sofa">${HISTORY}Entzüge</h4>`
                + `<div class="ctr-tasks" role="table" aria-label="Entzüge"><div class="ctr-tasks-row is-head" role="row">`
                + `<span role="columnheader"></span><span role="columnheader">Ressource</span><span role="columnheader">Frist</span>`
                + `<span role="columnheader">Erledigt</span><span role="columnheader"><span class="ui-visually-hidden">Verlauf</span></span></div>${list}</div>`;
        }

        // Verlauf einer Entzugsaufgabe im kleinen Modal, gestaltet wie der Verlauf im Aufgabenmodal (Tagestrenner, Punkte
        // an der Linie, Notizen als Blase). Dazu die Marken Frist und Stichtag der Kontrolle: Wo ging die Zeit verloren?
        const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
        const dayLabel = key => `${WEEKDAYS[new Date(`${key}T12:00:00Z`).getUTCDay()]} ${C.formatDay(key)}`;
        const timeOf = stamp => (/[T ](\d{2}:\d{2})/.exec(String(stamp || "")) || [])[1] || "";

        function taskLogHtml(task) {
            const loaded = state.taskLogs.get(task.id);
            if (!loaded || loaded.loading) return `<p class="ctr-log-note">Lädt …</p>`;
            if (loaded.error) return `<p class="ctr-log-note is-error">${esc(loaded.error)}</p>`;
            let shownDay = "";
            const items = M.taskTimeline(loaded.entries, task, state.run?.period?.to).map(entry => {
                if (entry.kind !== "entry") {
                    return `<li class="ctr-tl-mark is-${entry.kind}"><span>${esc(entry.label)}<small>${esc(entry.text)}</small></span></li>`;
                }
                const key = String(entry.at).slice(0, 10);
                const separator = key !== shownDay ? `<li class="ui-timeline-day">${esc(dayLabel(key))}</li>` : "";
                shownDay = key;
                const human = Boolean(entry.who);
                const classes = ["ui-timeline-entry", human && entry.comment ? "has-comment" : "", entry.late ? "is-late" : "",
                    entry.after ? "is-after" : "", entry.error ? "is-error" : ""].filter(Boolean).join(" ");
                const heading = human ? `<strong>${esc(entry.who)}</strong><span class="ui-timeline-action">${esc(entry.label)}</span>` : esc(entry.label);
                const mail = entry.mail ? `<p class="ctr-tl-mail">an ${esc(entry.mail.to)} · ${esc(entry.mail.subject)}</p>` : "";
                return `${separator}<li class="${classes}"><div class="ui-timeline-heading"><span>${heading}</span>`
                    + `<time datetime="${esc(entry.at)}" title="${esc(C.formatDateTime(entry.at))}">${esc(timeOf(entry.at))}</time></div>`
                    + `${entry.comment ? `<p>${esc(entry.comment)}</p>` : ""}${mail}</li>`;
            }).join("");
            return items ? `<ol class="ui-timeline ctr-tl">${items}</ol>` : `<p class="ctr-log-note">Keine Einträge.</p>`;
        }

        function renderTaskLog() {
            const { task } = state.logTask;
            const outcome = M.taskOutcome(task);
            const measure = task.late_days > 0 ? ` · ${task.late_days} T verspätet` : task.overdue_days > 0 ? ` · ${task.overdue_days} T überfällig` : "";
            $("ctr-log-title").textContent = `Verlauf · Aufgabe #${task.id}`;
            $("ctr-log-sub").innerHTML = `<span class="ctr-pip is-${outcome}"></span>${esc(`${task.resource?.system} · ${task.resource?.name}`)}`
                + `<span>${esc([task.backlog?.name, task.due ? `Frist ${day(task.due)}` : "ohne Frist"].filter(Boolean).join(" · "))}${esc(measure)}</span>`;
            $("ctr-log-body").innerHTML = taskLogHtml(task);
        }

        async function openTaskLog(taskId) {
            const row = rowById(state.openId);
            const task = row?.tasks.find(entry => entry.id === taskId);
            if (!task) return;
            state.logTask = { row, task };
            const needed = !state.taskLogs.get(taskId)?.entries;
            if (needed) state.taskLogs.set(taskId, { loading: true });
            renderTaskLog();
            $("ctr-log-dialog").showModal();
            if (!needed) return;
            const { ok, data } = await fetchJson(runUrl(`/items/${M.primary(row).item_id}/tasks/${taskId}/logs`));
            state.taskLogs.set(taskId, ok ? { entries: Array.isArray(data) ? data : [] } : { error: apiErrorMessage(data, "Verlauf konnte nicht geladen werden.") });
            if (state.logTask?.task.id === taskId) renderTaskLog();
        }

        // Oberer Teil der aufgeklappten Zeile: Vorprüfung unter Prozess und Person, Entzüge unter den übrigen Spalten.
        function processOrigin(row, tr, last) {
            return tr(`<td colspan="2">${checksHtml(row)}</td><td colspan="4">${tasksHtml(row)}</td>`, true, last);
        }


        // Verweis aus den Prüfpunkten (abgelöst durch …): Position aufklappen, notfalls Filter zurücksetzen.
        function gotoProcess(processId) {
            const target = rowOfProcess(processId);
            if (!target) return;
            if (!M.filterRows([target], state.view).length) {
                state.view = { ...state.view, quick: null, search: "" };
                $("ctr-search").value = "";
                renderMeta();
            }
            state.openId = null;
            openRow(target.id, "details");
            root.querySelector(`[data-row="${target.id}"]`)?.scrollIntoView({ block: "center" });
        }

        // Gleiche Bewertung für weitere offene Positionen mit demselben Befund (Dialog 23.11.2026). Jede Position wird
        // einzeln mit Bearbeiter gespeichert; gewählt wird bewusst, nichts ist vorausgewählt.
        function bulkPart(row) {
            // Positionen, deren Vorschlag zur gewählten Maßnahme passt, zuerst.
            const fits = other => (M.suggestion(other) === state.form.option ? 0 : 1);
            const others = M.bulkCandidates(row, state.rows).sort((a, b) => fits(a) - fits(b));
            if (!others.length) return "";
            const chosen = new Set(state.form.bulk || []);
            const chips = others.map(other => {
                const id = M.primary(other).item_id;
                const stats = M.taskStats(other);
                const measure = stats.maxOverdue ? ` · ${stats.maxOverdue} T offen` : stats.maxLate ? ` · +${stats.maxLate} T` : "";
                return `<button type="button" class="ctr-bulk-chip" data-bulk="${id}" aria-pressed="${chosen.has(id)}">`
                    + `${esc(other.person.name)}<span>${esc(other.process.label)}${M.retroactive(other) ? " · spät angelegt" : ""}${esc(measure)}</span></button>`;
            }).join("");
            const all = chosen.size === others.length;
            return `<div class="ctr-bulk"><span class="ctr-ed-label">Gleiche Bewertung auch für</span>${chips}`
                + `<button type="button" class="ui-link-btn" data-bulk-all>${all ? "keine" : `alle ${others.length}`}</button></div>`;
        }

        function details(row, tr) {
            const clean = M.rowState(row) === "clean";
            return processOrigin(row, tr, clean)
                + (clean ? "" : tr(`<td colspan="${PROCESS_SPAN - 1}" class="ctr-assess-cell">${kit.assessmentHtml(row)}</td>`, false, true));
        }

        function onPanelClick(event) {
            const goto = event.target.closest("[data-goto]");
            if (goto) {
                gotoProcess(Number(goto.dataset.goto));
                return true;
            }
            const logRow = event.target.closest("[data-task-log]");
            if (logRow && !event.target.closest("[data-task]")) {
                openTaskLog(Number(logRow.dataset.taskLog));
                return true;
            }
            return false;
        }

        return {
            span: PROCESS_SPAN,
            searchPlaceholder: "Person, PNR, Prozess, Ressource",
            title: run => `${run.subject?.name || "Entzüge"} ${C.coveredLabel(run.period)}`.trim(),
            facts(run) {
                const evidence = run.evidence || {};
                const types = Object.entries(evidence.by_type || {}).map(([label, count]) => `${count} ${label}`).join(", ");
                return [
                    ["Zeitraum", esc(kit.periodText(run))],
                    ["Prozesse", `${evidence.processes ?? "–"}${types ? ` · ${esc(types)}` : ""}`],
                    ["Entzüge", esc(String(evidence.tasks ?? "–"))],
                    ["Stand", esc(C.formatDateTime(evidence.frozen_at))],
                ];
            },
            body: rows => ({ head: processHead(), body: processTable(rows) }),
            details,
            // Die Zeile zeigt nur Kennzahlen, deshalb stehen Prüfpunkte und Entzüge auch über dem Editor.
            editPrefix: (row, tr) => processOrigin(row, tr, false),
            editExtras: bulkPart,
            onPanelClick,
            quickTarget: (c, person) => `${M.QUICK_LABELS[c.quick]} für ${person?.name || "–"}${c.row.process.role ? ` · ${c.row.process.role.name}` : ""}`,
            quickRole: row => row.process?.role?.id || null,
            // Vorgeprüfte Prozesse gelten mit dem Abschluss als bestätigt (Dialog 23.11.2026).
            completeRows: sum => `<dt>Vorgeprüft</dt><dd>${sum.clean}, mit dem Abschluss bestätigt</dd>`,
        };
    };
}());
