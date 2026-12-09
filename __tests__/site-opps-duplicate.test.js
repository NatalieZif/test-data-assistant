/**
 * Duplicate Site Opp bug (review finding #1), now on TDA Run records.
 * Two calls advance the same run at once (page poll + background script, or two tabs).
 * The first is still saving Site Opps when the second reads the run, so the second must not create its own set.
 * Expected: one set of Site Opps per run, however the calls overlap.
 */

// ---- fake NetSuite: TDA Run records, Site Opp records, and the queries the run steps make ----
const mockRuns = new Map();
const mockSiteOpps = [];          // every Site Opp saved, across all calls
const mockHooks = { onFirstSave: null, isoDates: false };
const mockCopy = (x) => JSON.parse(JSON.stringify(x));

jest.mock('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_store', () => ({
    loadRun: (id) => mockCopy(mockRuns.get(id)),
    saveRun: (r, withState) => {
        const next = mockCopy(r);
        if (withState === false) next.state = mockRuns.get(r.id).state; // keep what another call saved
        mockRuns.set(r.id, next);
    }
}));

jest.mock('N/record', () => ({
    Type: { OPPORTUNITY: 'opportunity' },
    create: () => {
        const values = {};
        const texts = {};
        return {
            setValue: ({ fieldId, value }) => { values[fieldId] = value; },
            setText: ({ fieldId, text }) => { texts[fieldId] = text; },
            selectNewLine: jest.fn(),
            setCurrentSublistValue: jest.fn(),
            commitLine: jest.fn(),
            save: () => {
                const id = 900 + mockSiteOpps.length;
                mockSiteOpps.push({ id, tranid: values.tranid, request_id: values.custbody_siteopp_request_id, bso: values.custbody_rsm_blank_ord_created, values, texts });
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
            if (/custbody_siteopp_request_id|custbody_rsm_blank_ord_created/.test(sql)) {  // existing Site Opps on the BSO
                return mockSiteOpps.map((s) => ({ id: s.id, tranid: s.tranid, request_id: s.request_id, seq: Number(String(s.request_id).split('-').pop()) }));
            }
            return [];
        })();
        return { asMappedResults: () => rows };
    }
}), { virtual: true });

jest.mock('N/task', () => ({
    TaskType: { MAP_REDUCE: 'MAP_REDUCE' },
    create: () => ({ submit: () => 'FSO_TASK' }),
    checkStatus: () => ({ status: 'PROCESSING' })
}), { virtual: true });

const mockIso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
jest.mock('N/format', () => ({ Type: { DATE: 'date' }, format: ({ value }) => (mockHooks.isoDates ? mockIso(value) : '12/9/2026') }), { virtual: true });
jest.mock('N/url', () => ({ resolveRecord: ({ recordId }) => '/rec/' + recordId }), { virtual: true });
jest.mock('N/log', () => ({ audit: jest.fn(), error: jest.fn(), debug: jest.fn() }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });

const advancer = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_advance');

// ---- a run whose DSO and BSO are done; its scenario has 3 Site Opps ----
const RUN = 1;
const seedRun = () => mockRuns.set(RUN, {
    id: RUN, requestId: 5, index: 1, scenario: 'Three schools', stage: 'waiting_bso', message: '', oppId: 1, bsoId: null, open: true,
    state: {
        plan: {
            lines: [{ item_id: 6399, quantity: 12, term_months: 0 }, { item_id: 6400, quantity: 15, term_months: 0 }],
            site_opps: [
                { label: 'School A', converted_address_id: 1, delivery_contact: 'A', lines: [{ item_id: 6399, quantity: 4 }, { item_id: 6400, quantity: 5 }] },
                { label: 'School B', converted_address_id: 2, delivery_contact: 'B', lines: [{ item_id: 6399, quantity: 3 }, { item_id: 6400, quantity: 6 }] },
                { label: 'School C', converted_address_id: 3, delivery_contact: 'C', lines: [{ item_id: 6399, quantity: 5 }, { item_id: 6400, quantity: 4 }] }
            ]
        },
        dso: { script: 'customscript_dso', deploy: 'customdeploy_dso' },
        created: { oppId: 1, tranId: 'TDA 20261209-101010', taskId: 'DSO_TASK', busy: false }
    }
});

/** One call that moves the run forward: a page status poll or the background script */
const advance = () => advancer.advance(mockCopy(mockRuns.get(RUN)));
const stored = () => mockRuns.get(RUN);

beforeEach(() => { mockRuns.clear(); mockSiteOpps.length = 0; mockHooks.onFirstSave = null; mockHooks.isoDates = false; seedRun(); });

test('one call creates the 3 planned Site Opps and starts the FSO script (baseline)', () => {
    const s = advance();
    expect(mockSiteOpps).toHaveLength(3);
    expect(s.stage).toBe('waiting_fso');
    expect(stored().state.fso).toEqual({ taskId: 'FSO_TASK', busy: false });
});

test('Site Opps look like Prod: TDA source, full day names, DSL No, DDB +14 with a blackout week, parent Salesforce id, unique allocation ids', () => {
    mockHooks.isoDates = true;
    advance();
    const [a, b] = mockSiteOpps;
    expect(a.values).toMatchObject({
        custbody_site_opp_source: 101, custbody_siteopp_days_of_operation: 'Monday;Tuesday;Wednesday;Thursday;Friday',
        custbody_siteopp_amp_email_delivery: 'testing@gmail.com', custbody_dsl_dunnageremoval: 2, custbody_dsl_palletbreakdown: 2, custbody_siteopp_room_choice: 'No',
        custbody_boomi_externalid: '006TDA261209101010',
        custbody_siteopp_order_allocation_id: 'aFZTA2612091010100', custbody_siteopp_salesforce_id_add: 'aFYTA2612091010100'
    });
    expect(b.values.custbody_siteopp_order_allocation_id).toBe('aFZTA2612091010101');
    expect(a.values.custbody_siteopp_order_allocation_id).toHaveLength(18);
    const t = new Date();
    const day = (n) => mockIso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n));
    expect(a.texts).toMatchObject({ custbody_siteopp_ddb: day(14), custbody_siteopp_blackoutstart: day(15), custbody_siteopp_blackoutend: day(20) });
});

test('overlapping calls still create only one set of Site Opps', () => {
    let second;
    // The second call lands while the first has saved only its first Site Opp
    mockHooks.onFirstSave = () => { second = advance(); };
    const first = advance();

    expect(first.stage).toBe('waiting_fso');
    expect(second.stage).toBe('waiting_site_opps');
    expect(second.message).toContain('1 of 3');
    expect(mockSiteOpps).toHaveLength(3);
    expect(new Set(mockSiteOpps.map((s) => s.request_id)).size).toBe(3);
    // The waiting call did not wipe the Site Opps the first call saved
    expect(stored().state.siteOpps.map((x) => x.id)).toEqual([900, 901, 902]);
    // A later call carries on from there without creating more
    expect(advance().stage).toBe('waiting_fso');
    expect(mockSiteOpps).toHaveLength(3);
});

test('the run record keeps its stage and stays open until the FSOs exist', () => {
    advance();
    expect(stored()).toMatchObject({ stage: 'waiting_fso', open: true, bsoId: 11 });
});

describe('when the run has no Site Opps saved but NetSuite does', () => {
    const preSave = (n) => {
        for (let i = 1; i <= n; i++) mockSiteOpps.push({ id: 800 + i, tranid: 'ALLOC TDA 101010-' + i, request_id: 'AllocReq-TDA101010-' + i, bso: 11 });
    };
    const setClaim = (ms) => { stored().state.siteOppsClaim = ms; };

    test('all of them exist: adopts them instead of creating more', () => {
        preSave(3);
        advance();
        expect(mockSiteOpps).toHaveLength(3);
        expect(stored().state.siteOpps.map((x) => x.id)).toEqual([801, 802, 803]);
        expect(stored().state.siteOpps.map((x) => x.label)).toEqual(['School A', 'School B', 'School C']);
    });

    test('some exist and the claim is fresh: waits for the other call', () => {
        preSave(1);
        setClaim(Date.now());
        expect(advance().stage).toBe('waiting_site_opps');
        expect(mockSiteOpps).toHaveLength(1);
        expect(stored().open).toBe(true);
    });

    test('some exist and the claim is stale: stops with a visible error, creates nothing, closes the run', () => {
        preSave(2);
        setClaim(Date.now() - 10 * 60 * 1000);
        const s = advance();
        expect(s.stage).toBe('error');
        expect(s.message).toContain('2 of 3');
        expect(mockSiteOpps).toHaveLength(2);
        expect(stored().open).toBe(false); // the background script stops retrying it
    });

    test('more than planned (an old duplicate run): stops with a visible error', () => {
        preSave(6);
        const s = advance();
        expect(s.stage).toBe('error');
        expect(s.message).toContain('Found 6 Site Opps');
    });
});
