/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - browser-side calls to the TDA Suitelet, shared by any page design (no layout here)
 *  9 December 2026     Gracie Fogarty          listRequests(limit, mine): mine = only the signed-in user's requests
 *  9 December 2026     Gracie Fogarty          archiveRequest(id, on): archive / restore the TDA Request in NetSuite
 *  9 December 2026     Gracie Fogarty          postJiraComment(id, body): post the previewed comment on the request's ticket
 *
 * Inlined into the page by the Suitelet ({{TDA_INCLUDE:tda_page_api.js}}). Exposes window.TDA.
 */
(function () {
    var SUITELET_URL = '{{TDA_SUITELET_URL}}';
    var MAX_CLAUDE_STEPS = 25; // safety stop for one planning turn

    function call(body) {
        return fetch(SUITELET_URL, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            .then(function (r) {
                if (!r.ok) throw new Error('NetSuite returned ' + r.status + '.');
                return r.json();
            })
            .then(function (j) { if (j.error) throw new Error(j.error); return j; });
    }

    /** Ticket text Claude plans from: key, summary and every acceptance criterion with its details */
    function ticketPrompt(t) {
        var lines = ['Jira ticket ' + t.key + ': ' + (t.summary || '')];
        if (t.type || t.status) lines.push('Type: ' + (t.type || '-') + ' · Status: ' + (t.status || '-'));
        var acs = t.acItems && t.acItems.length ? t.acItems : (t.acceptanceCriteria || []).map(function (x) { return { title: x, points: [] }; });
        lines.push('', 'Acceptance criteria:');
        acs.forEach(function (a, i) {
            lines.push((i + 1) + '. ' + a.title);
            (a.points || []).forEach(function (p) { lines.push('   - ' + p); });
        });
        if (!acs.length) lines.push('(none on the ticket)');
        lines.push('', 'Plan the NetSuite test data that proves these acceptance criteria.');
        return lines.join('\n');
    }

    /**
     * Keep Claude going until it returns a plan or a question. onStep(reply) sees every 'working' step
     * (e.g. "Fixing the plan: ...") so the page can show progress.
     */
    function untilAnswer(first, onStep) {
        var steps = 0;
        function next(r) {
            if (onStep) onStep(r);
            if (r.status !== 'working') return r;
            if (++steps > MAX_CLAUDE_STEPS) throw new Error('Super Minion is taking too many steps. Try again, or ask a narrower question.');
            return call({ action: 'continue', sessionId: r.sessionId }).then(next);
        }
        return first.then(next);
    }

    /**
     * Run stage -> what the page shows. Page statuses: pending | running | failed | done.
     */
    var STAGES = {
        waiting_dso: { status: 'running', label: 'Waiting for the DSO script' },
        waiting_bso: { status: 'running', label: 'Waiting for the BSO script' },
        waiting_site_opps: { status: 'running', label: 'Creating Site Opps' },
        waiting_fso: { status: 'running', label: 'Waiting for the FSO script' },
        done: { status: 'done', label: 'Done' },
        error: { status: 'failed', label: 'Needs attention' }
    };
    function runStatus(run) {
        var s = STAGES[run.stage] || { status: 'pending', label: run.stage || 'Pending' };
        // a run whose stage is "done" but is still open is waiting on its FSOs
        if (run.stage === 'done' && run.open) return { status: 'running', label: 'Finishing' };
        return s;
    }
    /** One status for a request: failed if any run failed, running while any is open, done when all are */
    function requestStatus(req) {
        var runs = req.runs || [];
        if (!runs.length) return req.stage === 'plan' ? { status: 'pending', label: 'Plan ready' } : { status: 'pending', label: 'Planning' };
        var st = runs.map(runStatus);
        if (st.some(function (x) { return x.status === 'failed'; })) return { status: 'failed', label: 'Needs attention' };
        if (st.some(function (x) { return x.status !== 'done'; })) return { status: 'running', label: 'Building' };
        return { status: 'done', label: 'Done' };
    }

    window.TDA = {
        call: call,
        readTicket: function (key) { return call({ action: 'load_ticket', ticket: key }); },
        /** Saved plan file for a ticket (prototype fallback when Claude is not available) */
        loadPlanFile: function (key) { return call({ action: 'load_plan', file: String(key).toLowerCase() + '-plan.json' }); },
        /** Start a request for a ticket and run Claude until it has a plan or a question */
        planTicket: function (ticket, onStep) {
            return untilAnswer(call({ action: 'ask', ticket: ticket.key, text: ticketPrompt(ticket) }), onStep);
        },
        /** Tester reply or change request on an existing request */
        reply: function (sessionId, text, onStep) {
            return untilAnswer(call({ action: 'ask', sessionId: sessionId, text: text }), onStep);
        },
        /** Pick up a request whose last Claude step was 'working' (page closed mid-plan) */
        resumeClaude: function (sessionId, onStep) {
            return untilAnswer(call({ action: 'continue', sessionId: sessionId }), onStep);
        },
        create: function (sessionId) { return call({ action: 'create', sessionId: sessionId }); },
        status: function (sessionId) { return call({ action: 'status', sessionId: sessionId }); },
        listRequests: function (limit, mine) { return call({ action: 'list_requests', limit: limit || 30, mine: !!mine }).then(function (r) { return r.requests; }); },
        getRequest: function (sessionId) { return call({ action: 'get_request', sessionId: sessionId }); },
        postJiraComment: function (sessionId, body) { return call({ action: 'post_jira_comment', sessionId: sessionId, body: body }); },
        archiveRequest: function (sessionId, on) { return call({ action: 'archive_request', sessionId: sessionId, archived: !!on }); },
        runStatus: runStatus,
        requestStatus: requestStatus,
        ticketPrompt: ticketPrompt
    };
})();
