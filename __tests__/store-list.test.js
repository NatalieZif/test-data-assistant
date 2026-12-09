/**
 * tda_store.listRequests: the SuiteQL it runs for everyone's requests and for "My requests".
 */
const mockRuns = [];
jest.mock('N/query', () => ({
    runSuiteQL: (o) => { mockRuns.push(o); return { asMappedResults: () => (mockRuns.length % 2 ? [{ id: 5, ticket: 'BZN-852', owner_id: 42, owner: 'Tester', inactive: 'T' }] : []) }; }
}), { virtual: true });
const mockSubmits = [];
jest.mock('N/record', () => ({ submitFields: (o) => { mockSubmits.push(o); } }), { virtual: true });
jest.mock('N/error', () => ({ create: (e) => Object.assign(new Error(e.message), e) }), { virtual: true });

const store = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_store');

beforeEach(() => { mockRuns.length = 0; });

test('everyone\'s requests: no owner filter', () => {
    const l = store.listRequests(30);
    expect(mockRuns[0].query).not.toContain('r.owner = ?');
    expect(mockRuns[0].params).toEqual([30]);
    expect(l[0]).toMatchObject({ id: 5, owner: 'Tester', ownerId: 42 });
});

test('my requests: filtered by owner in NetSuite before the row limit', () => {
    store.listRequests(30, 42);
    expect(mockRuns[0].query).toMatch(/WHERE r\.owner = \? ORDER BY r\.id DESC\) WHERE ROWNUM <= \?/);
    expect(mockRuns[0].params).toEqual([42, 30]);
});

test('archived = the request record is inactive', () => {
    const l = store.listRequests(30);
    expect(mockRuns[0].query).toContain('r.isinactive AS inactive');
    expect(l[0].archived).toBe(true);
});

test('archive / restore set only isinactive on the TDA Request', () => {
    mockSubmits.length = 0;
    store.setArchived('5', true);
    store.setArchived(5, false);
    expect(mockSubmits).toEqual([
        { type: 'customrecord_tda_request', id: 5, values: { isinactive: true } },
        { type: 'customrecord_tda_request', id: 5, values: { isinactive: false } }
    ]);
});
