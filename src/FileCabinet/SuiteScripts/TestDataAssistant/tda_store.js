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
 *  9 December 2026     Gracie Fogarty          Initial Development - TDA Request (chat + plan) and TDA Run (one per scenario) records replace N/cache
 *  9 December 2026     Gracie Fogarty          Run Opp/BSO stored in plain ID fields: the Transaction list fields rejected Opportunity ids (INVALID_FLD_VALUE)
 *  9 December 2026     Gracie Fogarty          listRequests can filter by owner; returns ownerId
 *  9 December 2026     Gracie Fogarty          Archive = TDA Request inactive (setArchived); load and list return archived; runs and test records are untouched
 */
define(['N/record', 'N/query', 'N/error'], (record, query, error) => {

    const REQUEST = 'customrecord_tda_request';
    const RUN = 'customrecord_tda_run';
    const MAX_STATE_CHARS = 900000; // Long Text holds 1,000,000 characters

    const F = {
        reqTicket: 'custrecord_tda_req_ticket',
        reqStage: 'custrecord_tda_req_stage',
        reqTitle: 'custrecord_tda_req_title',
        reqState: 'custrecord_tda_req_state',
        runRequest: 'custrecord_tda_run_request',
        runIndex: 'custrecord_tda_run_index',
        runScenario: 'custrecord_tda_run_scenario',
        runStage: 'custrecord_tda_run_stage',
        runMessage: 'custrecord_tda_run_message',
        runOpp: 'custrecord_tda_run_opp_id', // plain ids: a Transaction list field rejects Opportunities
        runBso: 'custrecord_tda_run_bso_id',
        runOpen: 'custrecord_tda_run_open',
        runState: 'custrecord_tda_run_state'
    };

    const toJson = (state) => {
        const raw = JSON.stringify(state || {});
        if (raw.length > MAX_STATE_CHARS) throw error.create({ name: 'TDA_STATE_TOO_LARGE', message: 'This request is too long to keep. Start a new one.' });
        return raw;
    };
    const fromJson = (raw) => { try { return JSON.parse(raw || '{}'); } catch (e) { return {}; } };
    const cut = (s, n) => String(s == null ? '' : s).slice(0, n);
    const idOrNull = (v) => (v ? Number(v) : null);

    // ---- TDA Request: one per ticket read (Claude conversation, plan, acceptance criteria) ----

    const createRequest = (r) => {
        const rec = record.create({ type: REQUEST });
        rec.setValue({ fieldId: 'name', value: cut((r.ticket || 'Ad hoc') + ' ' + new Date().toISOString().slice(0, 16).replace('T', ' '), 300) });
        rec.setValue({ fieldId: F.reqTicket, value: cut(r.ticket, 300) });
        rec.setValue({ fieldId: F.reqStage, value: r.stage || 'planning' });
        rec.setValue({ fieldId: F.reqTitle, value: cut(r.title, 300) });
        rec.setValue({ fieldId: F.reqState, value: toJson(r.state) });
        return rec.save();
    };

    const loadRequest = (id) => {
        let rec;
        try { rec = record.load({ type: REQUEST, id: Number(id) }); } catch (e) {
            throw error.create({ name: 'TDA_NO_REQUEST', message: 'Request ' + id + ' was not found.' });
        }
        return {
            id: Number(id),
            ticket: rec.getValue({ fieldId: F.reqTicket }),
            stage: rec.getValue({ fieldId: F.reqStage }),
            title: rec.getValue({ fieldId: F.reqTitle }),
            archived: rec.getValue({ fieldId: 'isinactive' }) === true || rec.getValue({ fieldId: 'isinactive' }) === 'T',
            state: fromJson(rec.getValue({ fieldId: F.reqState }))
        };
    };

    /** Archive (inactive) or restore (active) the TDA Request only; its runs and test records stay as they are */
    const setArchived = (id, on) => {
        record.submitFields({ type: REQUEST, id: Number(id), values: { isinactive: !!on } });
    };

    /** Save stage, title and state back to the record */
    const saveRequest = (r) => {
        const rec = record.load({ type: REQUEST, id: r.id });
        rec.setValue({ fieldId: F.reqStage, value: r.stage || '' });
        rec.setValue({ fieldId: F.reqTitle, value: cut(r.title, 300) });
        rec.setValue({ fieldId: F.reqState, value: toJson(r.state) });
        rec.save();
    };

    // ---- TDA Run: one per scenario (Main Opp -> DSO -> BSO -> Site Opps -> FSOs) ----

    const createRun = (r) => {
        const rec = record.create({ type: RUN });
        rec.setValue({ fieldId: 'name', value: cut(r.name || r.scenario, 300) });
        rec.setValue({ fieldId: F.runRequest, value: r.requestId });
        rec.setValue({ fieldId: F.runIndex, value: r.index });
        rec.setValue({ fieldId: F.runScenario, value: cut(r.scenario, 300) });
        rec.setValue({ fieldId: F.runStage, value: r.stage || 'waiting_dso' });
        rec.setValue({ fieldId: F.runMessage, value: cut(r.message, 4000) });
        if (r.oppId) rec.setValue({ fieldId: F.runOpp, value: r.oppId });
        rec.setValue({ fieldId: F.runOpen, value: r.open !== false });
        rec.setValue({ fieldId: F.runState, value: toJson(r.state) });
        return rec.save();
    };

    const loadRun = (id) => {
        const rec = record.load({ type: RUN, id: Number(id) });
        return {
            id: Number(id),
            requestId: idOrNull(rec.getValue({ fieldId: F.runRequest })),
            index: Number(rec.getValue({ fieldId: F.runIndex })) || 0,
            scenario: rec.getValue({ fieldId: F.runScenario }),
            stage: rec.getValue({ fieldId: F.runStage }),
            message: rec.getValue({ fieldId: F.runMessage }),
            oppId: idOrNull(rec.getValue({ fieldId: F.runOpp })),
            bsoId: idOrNull(rec.getValue({ fieldId: F.runBso })),
            open: rec.getValue({ fieldId: F.runOpen }) === true,
            state: fromJson(rec.getValue({ fieldId: F.runState }))
        };
    };

    /** Save progress. withState = false keeps the stored state (another call may have changed it meanwhile) */
    const saveRun = (r, withState) => {
        const rec = record.load({ type: RUN, id: r.id });
        rec.setValue({ fieldId: F.runStage, value: r.stage || '' });
        rec.setValue({ fieldId: F.runMessage, value: cut(r.message, 4000) });
        rec.setValue({ fieldId: F.runOpp, value: r.oppId || '' });
        rec.setValue({ fieldId: F.runBso, value: r.bsoId || '' });
        rec.setValue({ fieldId: F.runOpen, value: !!r.open });
        if (withState !== false) rec.setValue({ fieldId: F.runState, value: toJson(r.state) });
        rec.save();
    };

    const runIdsFor = (requestId) => query.runSuiteQL({
        query: 'SELECT id FROM ' + RUN + ' WHERE ' + F.runRequest + ' = ? ORDER BY ' + F.runIndex + ', id',
        params: [requestId]
    }).asMappedResults().map((r) => Number(r.id));

    const runsFor = (requestId) => runIdsFor(requestId).map(loadRun);

    /** Runs still moving: the background script advances these */
    const openRunIds = () => query.runSuiteQL({
        query: 'SELECT id FROM ' + RUN + " WHERE " + F.runOpen + " = 'T' ORDER BY id"
    }).asMappedResults().map((r) => Number(r.id));

    /** Newest requests with their runs' stages, for the sidebar (no Long Text read) */
    const listRequests = (limit, ownerId) => {
        const reqs = query.runSuiteQL({
            query: 'SELECT * FROM (SELECT r.id, r.' + F.reqTicket + ' AS ticket, r.' + F.reqStage + ' AS stage, r.' + F.reqTitle + ' AS title, ' +
                "TO_CHAR(r.created, 'YYYY-MM-DD\"T\"HH24:MI:SS') AS created, r.owner AS owner_id, BUILTIN.DF(r.owner) AS owner, r.isinactive AS inactive FROM " + REQUEST + ' r' +
                (ownerId ? ' WHERE r.owner = ?' : '') + ' ORDER BY r.id DESC) WHERE ROWNUM <= ?',
            params: ownerId ? [ownerId, limit || 30] : [limit || 30]
        }).asMappedResults();
        if (!reqs.length) return [];
        const ids = reqs.map((r) => r.id);
        const runs = query.runSuiteQL({
            query: 'SELECT id, ' + F.runRequest + ' AS request_id, ' + F.runIndex + ' AS idx, ' + F.runScenario + ' AS scenario, ' + F.runStage + ' AS stage, ' +
                F.runMessage + ' AS message, ' + F.runOpen + ' AS is_open FROM ' + RUN + ' WHERE ' + F.runRequest + ' IN (' + ids.map(() => '?').join(',') + ') ORDER BY ' + F.runIndex + ', id',
            params: ids
        }).asMappedResults();
        return reqs.map((r) => ({
            id: Number(r.id), ticket: r.ticket, stage: r.stage, title: r.title, created: r.created, owner: r.owner, ownerId: Number(r.owner_id) || null, archived: r.inactive === 'T',
            runs: runs.filter((x) => Number(x.request_id) === Number(r.id)).map((x) => ({
                id: Number(x.id), index: Number(x.idx) || 0, scenario: x.scenario, stage: x.stage, message: x.message, open: x.is_open === 'T'
            }))
        }));
    };

    return { createRequest, loadRequest, setArchived, saveRequest, createRun, loadRun, saveRun, runIdsFor, runsFor, openRunIds, listRequests, REQUEST, RUN, F };
});
