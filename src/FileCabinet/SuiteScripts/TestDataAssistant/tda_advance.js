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
 *  9 December 2026     Gracie Fogarty          BZN-856: Sample runs adopt NetSuite's automatic Sample Site Opp and track its FSO; FSOs matched by Site Opp id
 *  9 December 2026     Gracie Fogarty          BZN-854: purchase order runs report the PO and receipt read back from NetSuite
 *  9 December 2026     Gracie Fogarty          Verify ACs checked automatically: DSO total / line count, BSO physical only, line dates, FSO = Site Opp (real values)
 */
define(['N/url', 'N/log', './tda_runner', './tda_site_opps', './tda_store', './tda_opportunity', './tda_purchase_orders', './tda_verify'], (url, log, runner, siteOpps, store, opportunity, purchaseOrders, verify) => {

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

    /**
     * Sample: NetSuite makes the one Site Opp itself when the BSO is created. Adopt it, or say why there isn't one.
     * Returns null when run.state.siteOpps is set, or { stage, message } to report instead.
     */
    const ensureSampleSiteOpp = (run, bsoId) => {
        if (run.state.siteOpps) return null;
        const found = siteOpps.sampleSiteOpps(bsoId, run.state.created.oppId);
        if (found.length > 1) return { stage: 'error', message: 'Found ' + found.length + ' Site Opps on Sample BSO ' + bsoId + ' but a Sample has 1. Check them before going on.' };
        if (found.length === 1) {
            run.state.siteOpps = found;
            run.state.fso = { taskId: null, busy: true };
            store.saveRun(run);
            log.audit('TDA found the Sample Site Opp', { run: run.id, siteOpp: found[0].id });
            return null;
        }
        if (!run.state.sampleWaitSince) { run.state.sampleWaitSince = Date.now(); store.saveRun(run); }
        if (Date.now() - run.state.sampleWaitSince > CLAIM_STALE_MS) {
            return { stage: 'error', message: 'NetSuite did not make the Sample Site Opp for BSO ' + bsoId + '. Check the execution log of "Amplify | UE | Create Sample SiteOpp" (a BSO line with no physical item stops it).' };
        }
        return { stage: 'waiting_site_opps', message: 'Waiting for NetSuite to make the Sample Site Opp…' };
    };

    /** A purchase order run (BZN-854): everything happened at create time, so just read it back */
    const poStatus = (run) => {
        const s = purchaseOrders.status(run.state);
        if (run.stage !== s.stage || run.message !== s.message || run.open !== false) {
            run.stage = s.stage; run.message = s.message; run.open = false;
            store.saveRun(run, false);
        }
        s.runId = run.id;
        s.scenario = run.scenario;
        s.open = false;
        s.plannedSiteOpps = 0;
        return s;
    };

    /** True once nothing more will happen on its own: error, or everything the plan asked for exists */
    const finished = (s, sites) => s.stage === 'error' || (s.stage === 'done' && (!sites || (s.fsos || []).length >= sites));

    /**
     * Move one run forward as far as it can go right now, save its stage, and return its status
     * (same shape the Suitelet's status action has always returned).
     */
    const advance = (run) => {
        const state = run.state;
        if (state && state.kind === 'po') return poStatus(run);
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

        const sample = opportunity.transactionType(state.plan) === 'Sample';
        const planned = ((state.plan && state.plan.site_opps) || []).length;
        const expected = sample ? 1 : planned; // a Sample gets NetSuite's one Site Opp
        const pending = (s.stage === 'done' && expected) ? (sample ? ensureSampleSiteOpp(run, s.bsoId) : ensureSiteOpps(run, s.bsoId)) : null;
        if (pending) {
            s.stage = pending.stage;
            s.message = pending.message;
        } else if (s.stage === 'done' && expected) {
            const st = run.state;
            // Start the tool FSO deployment; retry on later calls if it was busy
            if (st.fso && st.fso.busy && !st.siteOpps.some((x) => x.error)) {
                const started = runner.startDso(siteOpps.FSO_SCRIPT, siteOpps.FSO_DEPLOY);
                if (started.taskId) { st.fso = { taskId: started.taskId, busy: false }; dirty = true; log.audit('TDA started FSO deployment', { run: run.id, task: started.taskId }); }
            }
            const failed = st.siteOpps.find((x) => x.error);
            const licenseIds = st.plan.lines.filter((l) => l.term_months > 0).map((l) => l.item_id);
            const f = siteOpps.fsoStatus(st.siteOpps.filter((x) => x.id).map((x) => x.id), licenseIds);
            s.siteOpps = st.siteOpps;
            s.fsos = f.fsos;
            if (failed) { s.stage = 'error'; s.message = 'Site Opp "' + failed.label + '" failed: ' + failed.error; }
            else if (f.fsos.length < expected) {
                const fts = st.fso && st.fso.taskId ? runner.taskStatus(st.fso.taskId) : null;
                s.fsoTaskStatus = fts;
                if (fts === 'FAILED') { s.stage = 'error'; s.message = 'The FSO script run failed. Check its execution log.'; }
                else if (fts === 'COMPLETE') { s.stage = 'error'; s.message = 'The FSO script finished with ' + f.fsos.length + ' of ' + expected + ' FSOs. Check the Site Opps match the tool FSO search.'; }
                else { s.stage = 'waiting_fso'; s.message = f.fsos.length + ' of ' + expected + ' FSOs created; ' + (st.fso && st.fso.busy ? 'the FSO deployment is busy, trying again.' : 'waiting for the FSO script (' + (fts || 'queued') + ').'); }
            }
            else { s.message = sample ? 'DSO, BSO, NetSuite\'s Sample Site Opp and its FSO created.' : 'DSO, BSO, ' + expected + ' Site Opps and ' + f.fsos.length + ' FSOs created.'; }
            s.checks = [
                { key: 'dso_bso', check: 'DSO and BSO created from the Main Opp', pass: !!(s.dsoId && s.bsoId) },
                { key: 'fso_count', check: sample ? 'NetSuite made the Sample Site Opp -> 1 FSO from the BSO' : expected + ' Site Opps -> ' + expected + ' FSOs from the same BSO', pass: f.fsos.length === expected, pending: s.stage === 'waiting_fso' }
            ];
            if (licenseIds.length) s.checks.push({ key: 'license_off_fso', check: 'License lines stay off the FSOs', pass: f.fsos.length > 0 && f.licenseLinesOnFsos === 0, pending: !f.fsos.length });
        }

        // Verify ACs: compare the real records (never a number from the plan)
        if (s.oppId && s.stage !== 'waiting_dso') {
            try {
                s.checks = (s.checks || []).concat(verify.opportunityChecks({ oppId: s.oppId, dsoId: s.dsoId, bsoId: s.bsoId, siteOpps: s.siteOpps, fsos: s.fsos }));
            } catch (e) {
                log.error('TDA verify checks run ' + run.id, e);
                s.checks = (s.checks || []).concat([{ key: 'verify_error', check: 'Automatic checks', pass: false, pending: false, actual: 'Could not read the records: ' + (e.name || 'ERROR') + ': ' + (e.message || e) }]);
            }
        }

        // One list of every test document, for the page's results panel
        const n = s.names || {};
        s.documents = [
            { type: 'Main Opportunity', tranid: n.opp_tranid, id: s.oppId, url: s.links.opp },
            { type: 'Deal Sales Order (DSO)', tranid: n.dso_tranid, id: s.dsoId, url: s.links.dso },
            { type: 'Blanket Sales Order (BSO)', tranid: n.bso_tranid, id: s.bsoId, url: s.links.bso }
        ].concat((s.siteOpps || []).map((x) => ({ type: 'Site Opportunity - ' + x.label, tranid: x.tranid, id: x.id, url: link('opportunity', x.id), error: x.error })))
            .concat((s.fsos || []).map((x) => ({ type: 'Fulfillment Sales Order (FSO) - ' + ((s.siteOpps || []).find((so) => Number(so.id) === Number(x.siteopp_id)) || {}).label, tranid: x.tranid, id: x.id, url: link('salesorder', x.id), status: x.status })))
            .filter((d) => d.id);

        // Save where the run is, so the sidebar and the background script see it without the page
        const done = finished(s, expected);
        const changed = dirty || run.stage !== s.stage || run.message !== s.message || run.open !== !done ||
            Number(run.bsoId || 0) !== Number(s.bsoId || 0) || Number(run.oppId || 0) !== Number(s.oppId || 0);
        run.stage = s.stage;
        run.message = s.message;
        run.oppId = s.oppId || run.oppId;
        run.bsoId = s.bsoId || null;
        run.open = !done;
        if (changed) store.saveRun(run, dirty);
        s.plannedSiteOpps = expected;
        s.transactionType = opportunity.transactionType(state.plan);
        s.runId = run.id;
        s.scenario = run.scenario;
        s.open = run.open;
        return s;
    };

    return { advance, ensureSiteOpps, finished, CLAIM_STALE_MS };
});
