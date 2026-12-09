/**
 * Automatic checks for "verify" ACs (Natalie's skill v2 doc, item 6). The values are BZN-855's real SB2 records:
 * Main Opp and DSO both 5,720.00 with 5 lines, BSO with the 2 physical (-NI) lines.
 */
const mockDb = { headers: {}, lines: {} };

jest.mock('N/query', () => ({
    runSuiteQL: ({ query: sql, params }) => {
        let rows = [];
        if (/foreigntotal/.test(sql)) rows = params.map((id) => mockDb.headers[id]).filter(Boolean);
        else if (/FROM transactionline tl JOIN item/.test(sql)) {
            rows = [];
            params.forEach((id) => (mockDb.lines[id] || []).forEach((l, i) => rows.push(Object.assign({ tran: id, n: i + 1 }, l))));
        }
        return { asMappedResults: () => rows };
    }
}), { virtual: true });

const verify = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_verify');

const OPP = 1, DSO = 2, BSO = 3;
const ln = (item, itemid, quantity, sd, ed) => ({ item: item, itemid: itemid, quantity: -quantity, sd: sd || '7/1/2026', ed: ed || '6/30/2029' });
const byKey = (checks) => checks.reduce((m, c) => { m[c.key] = c; return m; }, {});

beforeEach(() => {
    mockDb.headers = {
        [OPP]: { id: OPP, total: 5720, sd: '7/1/2026', ed: '6/30/2029' },
        [DSO]: { id: DSO, total: 5720, sd: null, ed: null }
    };
    mockDb.lines = {
        [OPP]: [ln(6399, '9781640890008', 12), ln(6400, '9781640890015', 15), ln(7, 'SUP00065', 25), ln(8, 'SUP00067', 30), ln(9, 'CKLAMasterBundleSH', 1)],
        [DSO]: [ln(16399, '9781640890008-NI', 12), ln(16400, '9781640890015-NI', 15), ln(7, 'SUP00065', 25), ln(8, 'SUP00067', 30), ln(9, 'CKLAMasterBundleSH', 1)],
        [BSO]: [ln(16399, '9781640890008-NI', 12), ln(16400, '9781640890015-NI', 15)]
    };
});

test('BZN-855 records: every check passes and shows the real values', () => {
    const c = byKey(verify.opportunityChecks({ oppId: OPP, dsoId: DSO, bsoId: BSO }));
    expect(c.dso_total).toMatchObject({ pass: true, pending: false, actual: 'DSO 5,720.00 · Main Opp 5,720.00' });
    expect(c.dso_lines).toMatchObject({ pass: true, actual: 'DSO 5 lines · Main Opp 5 lines' });
    expect(c.bso_physical).toMatchObject({ pass: true, actual: '2 lines, all physical (-NI)' });
    expect(c.line_dates).toMatchObject({ pass: true, actual: '10 lines on the Main Opp and DSO: 7/1/2026 – 6/30/2029' });
    expect(c.fso_match).toBeUndefined(); // no Site Opps planned
});

test('a different DSO total, a missing line, a license on the BSO and an off date all fail with what was found', () => {
    mockDb.headers[DSO].total = 5670;
    mockDb.lines[DSO].pop();
    mockDb.lines[BSO].push(ln(9, 'CKLAMasterBundleSH', 1));
    mockDb.lines[OPP][2].ed = '6/30/2027';
    const c = byKey(verify.opportunityChecks({ oppId: OPP, dsoId: DSO, bsoId: BSO }));
    expect(c.dso_total).toMatchObject({ pass: false, actual: 'DSO 5,670.00 · Main Opp 5,720.00' });
    expect(c.dso_lines).toMatchObject({ pass: false, actual: 'DSO 4 lines · Main Opp 5 lines' });
    expect(c.bso_physical).toMatchObject({ pass: false, actual: 'Not physical: CKLAMasterBundleSH' });
    expect(c.line_dates).toMatchObject({ pass: false, actual: 'Main Opp 7/1/2026 – 6/30/2029; different: Main Opp line 3 (SUP00065) 7/1/2026 – 6/30/2027' });
});

test('before the DSO and BSO exist the checks wait instead of failing', () => {
    const c = byKey(verify.opportunityChecks({ oppId: OPP }));
    expect(['dso_total', 'dso_lines', 'bso_physical', 'line_dates'].map((k) => [c[k].pending, c[k].pass])).toEqual([[true, false], [true, false], [true, false], [true, false]]);
});

describe('FSO = Site Opp', () => {
    const SO1 = 10, SO2 = 11, FSO1 = 20, FSO2 = 21;
    const siteOpps = [{ id: SO1, label: 'A' }, { id: SO2, label: 'B' }];
    beforeEach(() => {
        mockDb.lines[SO1] = [ln(6399, '9781640890008', 4), ln(6400, '9781640890015', 5)];
        mockDb.lines[SO2] = [ln(6399, '9781640890008', 3), ln(6400, '9781640890015', 6)];
        mockDb.lines[FSO1] = [ln(6399, '9781640890008', 4), ln(6400, '9781640890015', 5)];
        mockDb.lines[FSO2] = [ln(6399, '9781640890008', 3), ln(6400, '9781640890015', 6)];
    });
    const run = (fsos) => byKey(verify.opportunityChecks({ oppId: OPP, dsoId: DSO, bsoId: BSO, siteOpps: siteOpps, fsos: fsos })).fso_match;

    test('every FSO matches its Site Opp', () => {
        expect(run([{ id: FSO1, tranid: 'F-001', siteopp_id: SO1 }, { id: FSO2, tranid: 'F-002', siteopp_id: SO2 }]))
            .toMatchObject({ pass: true, pending: false, actual: '2 FSOs match their Site Opps (18 units)' });
    });
    test('a quantity that differs fails and names the FSO and item', () => {
        mockDb.lines[FSO2][0].quantity = -2;
        expect(run([{ id: FSO1, tranid: 'F-001', siteopp_id: SO1 }, { id: FSO2, tranid: 'F-002', siteopp_id: SO2 }]))
            .toMatchObject({ pass: false, pending: false, actual: 'F-002: 9781640890008 2 vs Site Opp 3' });
    });
    test('while FSOs are still being made it waits', () => {
        expect(run([{ id: FSO1, tranid: 'F-001', siteopp_id: SO1 }])).toMatchObject({ pass: false, pending: true, actual: '1 of 2 FSOs so far' });
    });
});
