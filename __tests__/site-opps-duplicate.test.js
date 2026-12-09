/**
 * Duplicate Site Opp bug (review finding #1).
 * Two status requests for the same run overlap (two poll loops after resume(), or two tabs).
 * The first is still saving Site Opps when the second reads the cached run state, so the second creates its own set.
 * Expected: one set of Site Opps per run, however the requests overlap.
 */

// ---- fake NetSuite: cache, Site Opp records, and the queries the Suitelet runs ----
const mockCache = new Map();
const mockSiteOpps = [];          // every Site Opp saved, across both requests
const mockHooks = { onFirstSave: null };

jest.mock('N/cache', () => ({
    Scope: { PRIVATE: 'PRIVATE' },
    getCache: () => ({
        get: ({ key }) => mockCache.get(key) || null,
        put: ({ key, value }) => { mockCache.set(key, value); }
    })
}), { virtual: true });

jest.mock('N/record', () => ({
    Type: { OPPORTUNITY: 'opportunity' },
    create: () => {
        const values = {};
        return {
            setValue: ({ fieldId, value }) => { values[fieldId] = value; },
            setText: jest.fn(),
            selectNewLine: jest.fn(),
            setCurrentSublistValue: jest.fn(),
            commitLine: jest.fn(),
            save: () => {
                const id = 900 + mockSiteOpps.length;
                mockSiteOpps.push({ id, tranid: values.tranid, request_id: values.custbody_siteopp_request_id, bso: values.custbody_rsm_blank_ord_created });
                if (mockSiteOpps.length === 1 && mockHooks.onFirstSave) { const hook = mockHooks.onFirstSave; mockHooks.onFirstSave = null; hook(); }
                return id;
            }
        };
    }
}), { virtual: true });

jest.mock('N/query', () => ({
    runSuiteQL: ({ query: sql, params }) => {
        const rows = (() => {
            if (/LEFT JOIN transaction d/.test(sql)) {   // chainStatus: DSO and BSO are done
                return [{ opp_tranid: 'TDA 20261209-101010', dso_status: 2, dso_id: 10, bso_id: 11, bso_status: 2, dso_tranid: 'DSO', bso_tranid: 'DSO BSO' }];
            }
            if (/SELECT entity, startdate, enddate/.test(sql)) return [{ entity: 4166836, startdate: '7/1/2026', enddate: '6/30/2029' }];
            if (/custcol_rsm_product_id/.test(sql)) return [{ itemid: 'ITEM6399', pid: 'P1', rem: 12 }, { itemid: 'ITEM6400', pid: 'P2', rem: 15 }];
            if (/SELECT id, itemid FROM item/.test(sql)) return [{ id: 6399, itemid: 'ITEM6399' }, { id: 6400, itemid: 'ITEM6400' }];
            if (/COUNT\(\*\)/.test(sql) && /tranid LIKE/.test(sql)) {  // name-taken check
                const prefix = String(params[0]).replace(/%$/, '');
                return [{ n: mockSiteOpps.filter((s) => s.tranid.indexOf(prefix) === 0).length }];
            }
            if (/'SalesOrd'/.test(sql)) return [];         // no FSOs yet
            if (/custbody_siteopp_request_id|custbody_rsm_blank_ord_created/.test(sql)) {  // any lookup of existing Site Opps
                return mockSiteOpps.map((s) => ({ id: s.id, tranid: s.tranid, request_id: s.request_id, custbody_siteopp_request_id: s.request_id }));
            }
            return [];
        })();
        return { asMappedResults: () => rows };
    }
}), { virtual: true });

jest.mock('N/task', () => ({
    TaskType: { MAP_REDUCE: 'MAP_REDUCE' },
    create: () => ({ submit: () => 'FSO_TASK' }),
    checkStatus: () => ({ status: 'COMPLETE' })
}), { virtual: true });

jest.mock('N/runtime', () => ({
    envType: 'SANDBOX', EnvType: { PRODUCTION: 'PRODUCTION' },
    getCurrentScript: () => ({
        id: 'customscript_tda_sl_assistant', deploymentId: 'customdeploy_tda_sl_assistant',
        getParameter: ({ name }) => (name === 'custscript_tda_opp_defaults' ? '{}' : null)
    })
}), { virtual: true });

jest.mock('N/format', () => ({ Type: { DATE: 'date' }, format: () => '12/9/2026' }), { virtual: true });
jest.mock('N/url', () => ({ resolveRecord: ({ recordId }) => '/rec/' + recordId, resolveScript: () => '/sl' }), { virtual: true });
jest.mock('N/file', () => ({ load: jest.fn() }), { virtual: true });
jest.mock('N/log', () => ({ audit: jest.fn(), error: jest.fn(), debug: jest.fn() }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });
jest.mock('N/https', () => ({}), { virtual: true });
jest.mock('N/encode', () => ({ Encoding: {} }), { virtual: true });

const sl = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_sl_assistant');

// ---- a run whose DSO and BSO are done; its plan has 3 Site Opps ----
const SESSION = 'tdaTEST';
const seedRun = () => mockCache.set(SESSION, JSON.stringify({
    messages: [],
    plan: {
        lines: [{ item_id: 6399, quantity: 12, term_months: 0 }, { item_id: 6400, quantity: 15, term_months: 0 }],
        site_opps: [
            { label: 'School A', converted_address_id: 1, delivery_contact: 'A', lines: [{ item_id: 6399, quantity: 4 }, { item_id: 6400, quantity: 5 }] },
            { label: 'School B', converted_address_id: 2, delivery_contact: 'B', lines: [{ item_id: 6399, quantity: 3 }, { item_id: 6400, quantity: 6 }] },
            { label: 'School C', converted_address_id: 3, delivery_contact: 'C', lines: [{ item_id: 6399, quantity: 5 }, { item_id: 6400, quantity: 4 }] }
        ]
    },
    created: { oppId: 1, tranId: 'TDA 20261209-101010', taskId: 'DSO_TASK', busy: false }
}));

/** One POST to the Suitelet, as the page sends it */
const status = () => {
    let out = '';
    sl.onRequest({
        request: { method: 'POST', body: JSON.stringify({ action: 'status', sessionId: SESSION }) },
        response: { write: (s) => { out += s; }, setHeader: jest.fn() }
    });
    return JSON.parse(out);
};

beforeEach(() => { mockCache.clear(); mockSiteOpps.length = 0; mockHooks.onFirstSave = null; seedRun(); });

test('one status request creates the 3 planned Site Opps (baseline)', () => {
    const r = status();
    expect(r.error).toBeUndefined();
    expect(mockSiteOpps).toHaveLength(3);
});

test('overlapping status requests still create only one set of Site Opps', () => {
    let second;
    // The second poll lands while the first request has saved only its first Site Opp
    mockHooks.onFirstSave = () => { second = status(); };
    const first = status();

    expect(first.error).toBeUndefined();
    expect(second && second.error).toBeUndefined();
    expect(mockSiteOpps.map((s) => s.tranid)).toHaveLength(3);
    // Every Site Opp the run reports is one that exists, and the BSO was drawn on once
    expect(new Set(mockSiteOpps.map((s) => s.request_id)).size).toBe(3);
});

test('the overlapping request reports it is waiting, not an error', () => {
    let second;
    mockHooks.onFirstSave = () => { second = status(); };
    status();
    expect(second.stage).toBe('waiting_site_opps');
    expect(second.message).toContain('1 of 3');
});

describe('when the cached run has no Site Opps but NetSuite does', () => {
    const preSave = (n) => {
        for (let i = 1; i <= n; i++) mockSiteOpps.push({ id: 800 + i, tranid: 'ALLOC TDA 101010-' + i, request_id: 'AllocReq-TDA101010-' + i, bso: 11 });
    };
    const runState = () => JSON.parse(mockCache.get(SESSION));

    test('all of them exist: adopts them instead of creating more', () => {
        preSave(3);
        const r = status();
        expect(r.error).toBeUndefined();
        expect(mockSiteOpps).toHaveLength(3);
        expect(runState().siteOpps.map((x) => x.id)).toEqual([801, 802, 803]);
    });

    test('some exist and the claim is fresh: waits for the other request', () => {
        preSave(1);
        const st = runState(); st.siteOppsClaim = Date.now(); mockCache.set(SESSION, JSON.stringify(st));
        expect(status().stage).toBe('waiting_site_opps');
        expect(mockSiteOpps).toHaveLength(1);
    });

    test('some exist and the claim is stale: stops with a visible error, creates nothing', () => {
        preSave(2);
        const st = runState(); st.siteOppsClaim = Date.now() - 10 * 60 * 1000; mockCache.set(SESSION, JSON.stringify(st));
        const r = status();
        expect(r.stage).toBe('error');
        expect(r.message).toContain('2 of 3');
        expect(mockSiteOpps).toHaveLength(2);
    });

    test('more than planned (an old duplicate run): stops with a visible error', () => {
        preSave(6);
        const r = status();
        expect(r.stage).toBe('error');
        expect(r.message).toContain('Found 6 Site Opps');
    });
});
