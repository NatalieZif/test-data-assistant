/**
 * BZN-856: transaction type (Sale / Sample / Free Pilot) and Sample orders.
 * A Sample has no planned Site Opps: "Amplify | UE | Create Sample SiteOpp" makes one when the BSO is created,
 * and the run adopts it, starts the tool FSO run and tracks its FSO (matched on the FSO's Opportunity link).
 */

// ---- fake NetSuite ----
const mockRuns = new Map();
const mockNs = { sampleSiteOpps: [], fsos: [], created: [], opps: [] };
const mockCopy = (x) => JSON.parse(JSON.stringify(x));

jest.mock('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_store', () => ({
    loadRun: (id) => mockCopy(mockRuns.get(id)),
    saveRun: (r, withState) => {
        const next = mockCopy(r);
        if (withState === false) next.state = mockRuns.get(r.id).state;
        mockRuns.set(r.id, next);
    }
}));

jest.mock('N/record', () => ({
    Type: { OPPORTUNITY: 'opportunity' },
    create: () => {
        const values = {};
        return {
            setValue: ({ fieldId, value }) => { values[fieldId] = value; },
            setText: jest.fn(), selectNewLine: jest.fn(), setCurrentSublistValue: jest.fn(), setCurrentSublistText: jest.fn(), commitLine: jest.fn(),
            save: () => {
                const id = 900 + mockNs.created.length;
                mockNs.created.push(Object.assign({ id }, values));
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
            if (/custbody_oppty_type = 1/.test(sql)) return mockNs.sampleSiteOpps.filter((x) => x.id !== params[1]);
            if (/'SalesOrd'/.test(sql)) return mockNs.fsos.filter((f) => params.indexOf(f.siteopp_id) >= 0);
            if (/SELECT entity, startdate, enddate/.test(sql)) return [{ entity: 4166836, startdate: '7/1/2026', enddate: '6/30/2029' }];
            if (/custcol_rsm_product_id/.test(sql)) return [{ itemid: 'ITEM6399', pid: 'P1', rem: 12 }];
            if (/SELECT id, itemid FROM item/.test(sql)) return [{ id: 6399, itemid: 'ITEM6399' }];
            if (/COUNT\(\*\)/.test(sql) && /tranid LIKE/.test(sql)) return [{ n: 0 }];
            if (/FROM customer/.test(sql)) return [{ id: 4166836, entityid: '43746', companyname: 'MB_Test_Account' }];
            if (/FROM item WHERE isinactive/.test(sql)) return mockNs.items || [];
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
jest.mock('N/format', () => ({ Type: { DATE: 'date' }, format: () => '12/9/2026' }), { virtual: true });
jest.mock('N/url', () => ({ resolveRecord: ({ recordId }) => '/rec/' + recordId }), { virtual: true });
jest.mock('N/log', () => ({ audit: jest.fn(), error: jest.fn(), debug: jest.fn() }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });

const advancer = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_advance');
const opportunity = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_opportunity');

const RUN = 1;
const line = (extra) => Object.assign({ item_id: 6399, quantity: 12, rate: 0, start_date: '2026-07-01', end_date: '2029-06-30', multi_year: false, term_months: 0, service_years: 0 }, extra);
const scenario = (extra) => Object.assign({ transaction_type: 'Sample', customer_id: 4166836, converted_address_id: 1, start_date: '2026-07-01', end_date: '2029-06-30', lines: [line()], site_opps: [] }, extra);
const seedRun = (plan) => mockRuns.set(RUN, {
    id: RUN, requestId: 5, index: 1, scenario: 'Sample', stage: 'waiting_bso', message: '', oppId: 1, bsoId: null, open: true,
    state: { plan: plan, dso: { script: 's', deploy: 'd' }, created: { oppId: 1, tranId: 'TDA 20261209-101010', taskId: 'DSO_TASK', busy: false } }
});
const advance = () => advancer.advance(mockCopy(mockRuns.get(RUN)));
const stored = () => mockRuns.get(RUN);

beforeEach(() => {
    mockRuns.clear();
    mockNs.sampleSiteOpps = []; mockNs.fsos = []; mockNs.created = []; mockNs.items = [];
    jest.restoreAllMocks();
});

describe('Sample run', () => {
    beforeEach(() => seedRun(scenario()));

    test('adopts the Site Opp NetSuite made for the BSO, starts the tool FSO run, creates no Site Opps itself', () => {
        mockNs.sampleSiteOpps = [{ id: 1 }, { id: 501, tranid: 'ALLOC' }]; // the Main Opp is linked to the BSO too
        const s = advance();
        expect(mockNs.created).toHaveLength(0);
        expect(stored().state.siteOpps).toEqual([{ label: 'Sample Site Opp (made by NetSuite)', requestId: null, id: 501, tranid: 'ALLOC', error: null }]);
        expect(stored().state.fso).toEqual({ taskId: 'FSO_TASK', busy: false });
        expect(s).toMatchObject({ stage: 'waiting_fso', plannedSiteOpps: 1, transactionType: 'Sample', open: true });
        expect(s.message).toBe('0 of 1 FSOs created; waiting for the FSO script (PROCESSING).');
    });

    test('its FSO (linked to the Site Opp through the Opportunity field) finishes the run', () => {
        mockNs.sampleSiteOpps = [{ id: 501, tranid: 'ALLOC' }];
        advance();
        mockNs.fsos = [{ id: 601, tranid: 'FSO-001', siteopp_id: 501, request_id: null, status: 'Pending Fulfillment' }];
        const s = advance();
        expect(s).toMatchObject({ stage: 'done', open: false, message: "DSO, BSO, NetSuite's Sample Site Opp and its FSO created." });
        expect(s.checks[1]).toEqual({ key: 'fso_count', check: 'NetSuite made the Sample Site Opp -> 1 FSO from the BSO', pass: true, pending: false });
        expect(s.documents.map((d) => d.type)).toEqual(['Main Opportunity', 'Deal Sales Order (DSO)', 'Blanket Sales Order (BSO)',
            'Site Opportunity - Sample Site Opp (made by NetSuite)', 'Fulfillment Sales Order (FSO) - Sample Site Opp (made by NetSuite)']);
    });

    test('waits for NetSuite\'s Site Opp, then says what to check after 5 minutes', () => {
        const now = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(now);
        expect(advance()).toMatchObject({ stage: 'waiting_site_opps', message: 'Waiting for NetSuite to make the Sample Site Opp…', open: true });
        Date.now.mockReturnValue(now + 6 * 60 * 1000);
        const s = advance();
        expect(s).toMatchObject({ stage: 'error', open: false });
        expect(s.message).toContain('NetSuite did not make the Sample Site Opp for BSO 11');
        expect(s.message).toContain('Amplify | UE | Create Sample SiteOpp');
    });

    test('more than one Site Opp on a Sample BSO is an error, not a guess', () => {
        mockNs.sampleSiteOpps = [{ id: 501, tranid: 'ALLOC' }, { id: 502, tranid: 'ALLOC2' }];
        expect(advance()).toMatchObject({ stage: 'error', message: 'Found 2 Site Opps on Sample BSO 11 but a Sample has 1. Check them before going on.' });
    });
});

test('Free Pilot: planned Site Opps carry the Free Pilot type, and their FSOs match by Site Opp id', () => {
    seedRun(scenario({ transaction_type: 'Free Pilot', site_opps: [{ label: 'School A', converted_address_id: 1, delivery_contact: 'A', lines: [{ item_id: 6399, quantity: 4 }] }] }));
    advance();
    expect(mockNs.created).toHaveLength(1);
    expect(mockNs.created[0].custbody_amp_transaction_type).toBe(1);
    mockNs.fsos = [{ id: 601, tranid: 'FSO-001', siteopp_id: 900, request_id: 'AllocReq-TDA101010-1', status: 'Pending Fulfillment' }];
    const s = advance();
    expect(s).toMatchObject({ stage: 'done', plannedSiteOpps: 1, transactionType: 'Free Pilot' });
    expect(s.documents.pop().type).toBe('Fulfillment Sales Order (FSO) - School A');
});

test('a plan from before BZN-856 is a Sale, and its Site Opps stay Sale', () => {
    seedRun(scenario({ transaction_type: undefined, site_opps: [{ label: 'School A', converted_address_id: 1, delivery_contact: 'A', lines: [{ item_id: 6399, quantity: 4 }] }] }));
    expect(advance().transactionType).toBe('Sale');
    expect(mockNs.created[0].custbody_amp_transaction_type).toBe(6);
});

describe('plan checks', () => {
    const errs = (extra) => opportunity.checkShape(scenario(extra));
    test('Sample and Free Pilot need rate 0 on every line', () => {
        expect(errs({ lines: [line({ rate: 25 })] })).toContain('Line 1: a Sample has rate 0 on every line.');
        expect(errs({ transaction_type: 'Free Pilot', lines: [line({ rate: 25 })] })).toContain('Line 1: a Free Pilot has rate 0 on every line.');
        expect(errs({ transaction_type: 'Sale', lines: [line({ rate: 25 })] })).toEqual([]);
    });
    test('a Sample plans no Site Opps and no license lines', () => {
        const e = errs({ lines: [line(), line({ term_months: 36, service_years: 3 })], site_opps: [{ label: 'A', converted_address_id: 1, delivery_contact: 'A', lines: [{ item_id: 6399, quantity: 1 }] }] });
        expect(e).toContain('A Sample has no planned Site Opps: NetSuite makes one automatically when the BSO is created. Set site_opps to [].');
        expect(e).toContain("Line 2: a Sample has physical lines only (NetSuite's automatic Sample Site Opp can't take license lines).");
    });
    test('unknown transaction types are rejected; a missing one is a Sale', () => {
        expect(errs({ transaction_type: 'Paid Pilot' })).toContain('transaction_type must be Sale, Sample or Free Pilot.');
        expect(errs({ transaction_type: undefined })).toEqual([]);
    });
    test('a Sample with a non-physical item is rejected after the item lookup', () => {
        mockNs.items = [{ id: 6399, itemid: 'LIC-1', itemtype: 'NonInvtPart' }];
        expect(opportunity.validatePlan(scenario()).errors).toContain('Item LIC-1 is not physical (NonInvtPart); a Sample has physical lines only.');
    });
});

describe('Main Opp transaction type', () => {
    const defaults = { customform: 283, custbody_amp_transaction_type: 6, custbody_invoice_type: 1, custbody_sfdc_payment_type: 1 };
    test('Sample: type 4, invoice and payment type cleared', () => {
        opportunity.createOpportunity(scenario(), defaults, 'TDA 1');
        expect(mockNs.created[0]).toMatchObject({ custbody_amp_transaction_type: 4, custbody_invoice_type: '', custbody_sfdc_payment_type: '' });
    });
    test('Free Pilot: type 1, invoice and payment type kept', () => {
        opportunity.createOpportunity(scenario({ transaction_type: 'Free Pilot' }), defaults, 'TDA 1');
        expect(mockNs.created[0]).toMatchObject({ custbody_amp_transaction_type: 1, custbody_invoice_type: 1, custbody_sfdc_payment_type: 1 });
    });
    test('Sale (or no type): type 6', () => {
        opportunity.createOpportunity(scenario({ transaction_type: undefined }), defaults, 'TDA 1');
        expect(mockNs.created[0].custbody_amp_transaction_type).toBe(6);
    });
});
