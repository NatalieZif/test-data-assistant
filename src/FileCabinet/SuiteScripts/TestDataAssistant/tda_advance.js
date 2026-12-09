/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - move one TDA Run forward (DSO retry -> Site Opps once -> FSO script -> checks); used by the Suitelet and the background script
 */
define(['N/url', 'N/log', './tda_runner', './tda_site_opps', './tda_store'], (url, log, runner, siteOpps, store) => {

    const CLAIM_STALE_MS = 5 * 60 * 1000; // a claim this old with Site Opps missing means creation was cut off

    const link = (type, id) => (id ? url.resolveRecord({ recordType: type, recordId: id }) : null);

    /**
     * Make sure the run's Site Opps exist exactly once. Another call (page poll, second tab, background script)
     * may be creating them right now, so: re-read the run, reuse what NetSuite already has, and claim before creating.
     * Returns null when run.state.siteOpps is set, or { stage, message } to report instead.
     */
    const ensureSiteOpps = (run, bsoId) => {
        if (run.state.siteOpps) return null;
        const fresh = store.loadRun(run.id); // another call may have finished or claimed since this one loaded
        if (fresh.state.siteOpps) { run.state = fresh.state; return null; }
        run.state.siteOppsClaim = fresh.state.siteOppsClaim || null;

        const planned = run.state.plan.site_opps.length;
        const existing = siteOpps.existingSiteOpps(run.state.plan, bsoId);
        if (existing.length > planned) {
            return { stage: 'error', message: 'Found ' + existing.length + ' Site Opps on BSO ' + bsoId + ' but the plan has ' + planned + '. Check them before going on.' };
        }
        if (existing.length === planned) { // already made by another call: adopt them
            run.state.siteOpps = existing;
            run.state.fso = { taskId: null, busy: true };
            store.saveRun(run);
            return null;
        }
        if (existing.length || run.state.siteOppsClaim) { // another call is creating them now
            const age = Date.now() - (run.state.siteOppsClaim || 0);
            if (run.state.siteOppsClaim && age > CLAIM_STALE_MS) {
                return { stage: 'error', message: 'Site Opp creation stopped part way: ' + existing.length + ' of ' + planned + ' exist on BSO ' + bsoId + '. Check them before going on.' };
            }
            return { stage: 'waiting_site_opps', message: 'Creating Site Opps (' + existing.length + ' of ' + planned + ')…' };
        }

        run.state.siteOppsClaim = Date.now();
        store.saveRun(run); // claim before the first record save
        run.state.siteOpps = siteOpps.createSiteOpps(run.state.plan, bsoId, run.state.created.tranId || run.state.created.oppId);
        run.state.fso = { taskId: null, busy: true };
        store.saveRun(run);
        log.audit('TDA created Site Opps', { run: run.id, siteOpps: run.state.siteOpps });
        return null;
    };

    /** True once nothing more will happen on its own: error, or everything the plan asked for exists */
    const finished = (s, sites) => s.stage === 'error' || (s.stage === 'done' && (!sites || (s.fsos || []).length >= sites));

    /**
     * Move one run forward as far as it can go right now, save its stage, and return its status
     * (same shape the Suitelet's status action has always returned).
     */
    const advance = (run) => {
        const state = run.state;
        let dirty = false; // only write state back when this call changed it
        if (!state.created) return { stage: 'error', message: 'Run ' + run.id + ' has no Opportunity.' };

        const dso = state.dso || {};
        if (state.created.busy) { // the DSO deployment was busy at create time: try again
            const started = runner.startDso(dso.script, dso.deploy);
            if (started.taskId) { state.created.taskId = started.taskId; state.created.busy = false; dirty = true; }
        }
        const s = runner.chainStatus(state.created.oppId, state.created.taskId);
        if (state.created.busy) { s.stage = 'waiting_dso'; s.message = 'The DSO deployment is busy; trying again.'; }
        s.links = { opp: link('opportunity', s.oppId), dso: link('salesorder', s.dsoId), bso: link('customsale_rsm_blanket_order_bso', s.bsoId) };

        const sites = (state.plan && state.plan.site_opps) || [];
        const pending = (s.stage === 'done' && sites.length) ? ensureSiteOpps(run, s.bsoId) : null;
        if (pending) {
            s.stage = pending.stage;
            s.message = pending.message;
        } else if (s.stage === 'done' && sites.length) {
            const st = run.state;
            // Start the tool FSO deployment; retry on later calls if it was busy
            if (st.fso && st.fso.busy && !st.siteOpps.some((x) => x.error)) {
                const started = runner.startDso(siteOpps.FSO_SCRIPT, siteOpps.FSO_DEPLOY);
                if (started.taskId) { st.fso = { taskId: started.taskId, busy: false }; dirty = true; log.audit('TDA started FSO deployment', { run: run.id, task: started.taskId }); }
            }
            const failed = st.siteOpps.find((x) => x.error);
            const licenseIds = st.plan.lines.filter((l) => l.term_months > 0).map((l) => l.item_id);
            const f = siteOpps.fsoStatus(st.siteOpps.filter((x) => x.id).map((x) => x.requestId), licenseIds);
            s.siteOpps = st.siteOpps;
            s.fsos = f.fsos;
            if (failed) { s.stage = 'error'; s.message = 'Site Opp "' + failed.label + '" failed: ' + failed.error; }
            else if (f.fsos.length < sites.length) {
                const fts = st.fso && st.fso.taskId ? runner.taskStatus(st.fso.taskId) : null;
                s.fsoTaskStatus = fts;
                if (fts === 'FAILED') { s.stage = 'error'; s.message = 'The FSO script run failed. Check its execution log.'; }
                else if (fts === 'COMPLETE') { s.stage = 'error'; s.message = 'The FSO script finished with ' + f.fsos.length + ' of ' + sites.length + ' FSOs. Check the Site Opps match the tool FSO search.'; }
                else { s.stage = 'waiting_fso'; s.message = f.fsos.length + ' of ' + sites.length + ' FSOs created; ' + (st.fso && st.fso.busy ? 'the FSO deployment is busy, trying again.' : 'waiting for the FSO script (' + (fts || 'queued') + ').'); }
            }
            else { s.message = 'DSO, BSO, ' + sites.length + ' Site Opps and ' + f.fsos.length + ' FSOs created.'; }
            s.checks = [
                { check: 'DSO and BSO created from the Main Opp', pass: !!(s.dsoId && s.bsoId) },
                { check: sites.length + ' Site Opps -> ' + sites.length + ' FSOs from the same BSO', pass: f.fsos.length === sites.length, pending: s.stage === 'waiting_fso' }
            ];
            if (licenseIds.length) s.checks.push({ check: 'License lines stay off the FSOs', pass: f.fsos.length > 0 && f.licenseLinesOnFsos === 0, pending: !f.fsos.length });
        }

        // One list of every test document, for the page's results panel
        const n = s.names || {};
        s.documents = [
            { type: 'Main Opportunity', tranid: n.opp_tranid, id: s.oppId, url: s.links.opp },
            { type: 'Deal Sales Order (DSO)', tranid: n.dso_tranid, id: s.dsoId, url: s.links.dso },
            { type: 'Blanket Sales Order (BSO)', tranid: n.bso_tranid, id: s.bsoId, url: s.links.bso }
        ].concat((s.siteOpps || []).map((x) => ({ type: 'Site Opportunity - ' + x.label, tranid: x.tranid, id: x.id, url: link('opportunity', x.id), error: x.error })))
            .concat((s.fsos || []).map((x) => ({ type: 'Fulfillment Sales Order (FSO) - ' + ((s.siteOpps || []).find((so) => so.requestId === x.request_id) || {}).label, tranid: x.tranid, id: x.id, url: link('salesorder', x.id), status: x.status })))
            .filter((d) => d.id);

        // Save where the run is, so the sidebar and the background script see it without the page
        const done = finished(s, sites.length);
        const changed = dirty || run.stage !== s.stage || run.message !== s.message || run.open !== !done ||
            Number(run.bsoId || 0) !== Number(s.bsoId || 0) || Number(run.oppId || 0) !== Number(s.oppId || 0);
        run.stage = s.stage;
        run.message = s.message;
        run.oppId = s.oppId || run.oppId;
        run.bsoId = s.bsoId || null;
        run.open = !done;
        if (changed) store.saveRun(run, dirty);
        s.plannedSiteOpps = sites.length;
        s.runId = run.id;
        s.scenario = run.scenario;
        s.open = run.open;
        return s;
    };

    return { advance, ensureSiteOpps, finished, CLAIM_STALE_MS };
});
