/**
 * Server side for the three goals:
 *  1. requests and runs live in TDA Request / TDA Run records, and a background script moves open runs forward
 *  2. Claude's plan reaches the records (ask -> plan -> create)
 *  3. a plan can hold several scenarios, one Main Opp each
 */

// ---- fake NetSuite ----
const mockDb = { requests: new Map(), runs: new Map(), nextId: 100, opps: [], pos: [], receipts: [], tasks: [], usage: 10000, failOpp: null, busy: false };
const mockCopy = (x) => JSON.parse(JSON.stringify(x));

jest.mock('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_store', () => ({
    createRequest: (r) => { const id = mockDb.nextId++; mockDb.requests.set(id, mockCopy(Object.assign({}, r, { id }))); return id; },
    loadRequest: (id) => {
        const r = mockDb.requests.get(Number(id));
        if (!r) throw Object.assign(new Error('Request ' + id + ' was not found.'), { name: 'TDA_NO_REQUEST' });
        return mockCopy(r);
    },
    saveRequest: (r) => { mockDb.requests.set(r.id, mockCopy(r)); },
    setArchived: (id, on) => { mockDb.requests.get(Number(id)).archived = !!on; },
    createRun: (r) => { const id = mockDb.nextId++; mockDb.runs.set(id, mockCopy(Object.assign({ open: true }, r, { id }))); return id; },
    loadRun: (id) => mockCopy(mockDb.runs.get(Number(id))),
    saveRun: (r, withState) => { // like the real one: updates the run's fields, keeps the rest (request link, index)
        const next = Object.assign({}, mockDb.runs.get(r.id), mockCopy(r));
        if (withState === false) next.state = mockDb.runs.get(r.id).state;
        mockDb.runs.set(r.id, next);
    },
    runsFor: (reqId) => [...mockDb.runs.values()].filter((r) => r.requestId === Number(reqId)).sort((a, b) => a.index - b.index).map(mockCopy),
    openRunIds: () => [...mockDb.runs.values()].filter((r) => r.open).map((r) => r.id),
    listRequests: (limit, ownerId) => [...mockDb.requests.values()].reverse().filter((r) => !ownerId || r.owner === ownerId).map((r) => ({
        id: r.id, ticket: r.ticket, stage: r.stage, title: r.title, archived: !!r.archived,
        runs: [...mockDb.runs.values()].filter((x) => x.requestId === r.id).map((x) => ({ id: x.id, scenario: x.scenario, stage: x.stage, open: x.open }))
    }))
}));

const mockJiraPosts = [];
jest.mock('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_jira', () => ({
    readTicket: jest.fn(),
    postComment: (key, body) => { mockJiraPosts.push({ key, body }); return { id: '10234', created: 'now', url: 'https://jira/browse/' + key + '?focusedCommentId=10234#comment-10234' }; }
}));

jest.mock('N/record', () => ({
    Type: { OPPORTUNITY: 'opportunity', PURCHASE_ORDER: 'purchaseorder', ITEM_RECEIPT: 'itemreceipt' },
    transform: ({ fromId }) => ({
        getLineCount: () => 1, setSublistValue: jest.fn(),
        save: () => { const id = 8000 + mockDb.receipts.length; mockDb.receipts.push({ id, po: fromId }); return id; }
    }),
    create: ({ type }) => {
        const v = {};
        return {
            setValue: ({ fieldId, value }) => { v[fieldId] = value; }, getValue: ({ fieldId }) => v[fieldId], setText: jest.fn(), selectNewLine: jest.fn(),
            setCurrentSublistValue: ({ fieldId, value }) => { v['line_' + fieldId] = value; }, getCurrentSublistValue: ({ fieldId }) => v['line_' + fieldId],
            setCurrentSublistText: jest.fn(), commitLine: jest.fn(),
            save: () => {
                if (type === 'purchaseorder') { const id = 7000 + mockDb.pos.length; mockDb.pos.push({ id, memo: v.memo }); return id; }
                if (mockDb.failOpp && mockDb.failOpp.test(v.tranid)) throw Object.assign(new Error('Invalid field value'), { name: 'INVALID_FLD_VALUE' });
                const id = 5000 + mockDb.opps.length; mockDb.opps.push({ id, tranid: v.tranid, flagged: v.custbody_tda_test_record }); return id;
            }
        };
    }
}), { virtual: true });

jest.mock('N/query', () => ({
    runSuiteQL: ({ query: sql, params }) => {
        const rows = (() => {
            if (/FROM customer/.test(sql)) return [{ id: 4166836, entityid: '43746', companyname: 'MB_Test_Account' }];
            if (/FROM item WHERE isinactive/.test(sql)) return params.map((id) => ({ id, itemid: 'ITEM' + id, displayname: 'Item ' + id, itemtype: id === 1356 ? 'NonInvtPart' : 'InvtPart', class: 11 }));
            if (/LEFT JOIN transaction d/.test(sql)) return [{ opp_tranid: 'TDA', dso_status: null }]; // DSO not run yet
            if (/SELECT tranid, approvalstatus FROM transaction/.test(sql)) return [{ tranid: 'PO' + params[0], approvalstatus: 2 }];
            if (/quantityshiprecv/.test(sql)) return [{ tranid: 'PO' + params[0], approvalstatus: 2, status: 'Pending Bill', ordered: 30, received: 30 }];
            if (/SELECT tranid FROM transaction/.test(sql)) return [{ tranid: 'IR' + params[0] }];
            return [];
        })();
        return { asMappedResults: () => rows };
    }
}), { virtual: true });

jest.mock('N/task', () => ({
    TaskType: { MAP_REDUCE: 'MAP_REDUCE' },
    create: (o) => ({
        submit: () => {
            if (mockDb.busy) throw Object.assign(new Error('busy'), { name: 'NO_DEPLOYMENTS_AVAILABLE' });
            mockDb.tasks.push(o.deploymentId);
            if (mockDb.busyOnceStarted) mockDb.busy = true; // like NetSuite: a running deployment takes no second task
            return 'TASK' + mockDb.tasks.length;
        }
    }),
    checkStatus: () => ({ status: 'PROCESSING' })
}), { virtual: true });

const mockClaudeReplies = [];
jest.mock('N/https', () => ({
    post: jest.fn(() => ({ code: 200, body: JSON.stringify(mockClaudeReplies.shift()) })),
    createSecureString: () => 'SECURE'
}), { virtual: true });

jest.mock('N/runtime', () => ({
    envType: 'SANDBOX', EnvType: { PRODUCTION: 'PRODUCTION' },
    getCurrentUser: () => ({ id: 42, name: 'Gracie Fogarty' }),
    getCurrentScript: () => ({
        id: 'customscript_tda_sl_assistant', deploymentId: 'customdeploy_tda_sl_assistant',
        getParameter: ({ name }) => (name === 'custscript_tda_opp_defaults' ? '{"customform":283,"entitystatus":13}' : null),
        getRemainingUsage: () => mockDb.usage
    })
}), { virtual: true });
jest.mock('N/file', () => ({ load: () => ({ getContents: () => '# Skill\nUse customer 4166836.' }) }), { virtual: true });
jest.mock('N/encode', () => ({ Encoding: {} }), { virtual: true });
jest.mock('N/format', () => ({ Type: { DATE: 'date' }, format: () => '12/9/2026' }), { virtual: true });
jest.mock('N/url', () => ({ resolveRecord: ({ recordId }) => '/rec/' + recordId, resolveScript: () => '/sl' }), { virtual: true });
jest.mock('N/log', () => ({ audit: jest.fn(), error: jest.fn(), debug: jest.fn() }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });

const D = '../src/FileCabinet/SuiteScripts/TestDataAssistant/';
const sl = require(D + 'tda_sl_assistant');
const plans = require(D + 'tda_plan');
const siteOpps = require(D + 'tda_site_opps');
const ss = require(D + 'tda_ss_advance');
const log = require('N/log');

const post = (body) => {
    let out = '';
    sl.onRequest({ request: { method: 'POST', body: JSON.stringify(body) }, response: { write: (s) => { out += s; }, setHeader: jest.fn() } });
    return JSON.parse(out);
};

const scenario = (name, extra) => Object.assign({
    name, covers_acs: [1], summary: name, customer_id: 4166836, converted_address_id: 11630493, memo: 'TDA', start_date: '2026-07-01', end_date: '2029-06-30', multi_year: false,
    lines: [{ item_id: 6399, quantity: 12, rate: 100, start_date: '2026-07-01', end_date: '2029-06-30', multi_year: false, term_months: 0, service_years: 0, why: 'kit' }],
    site_opps: []
}, extra);
const twoScenarios = () => ({
    summary: 'Two set-ups', ac_review: [{ ac: 'AC1', verdict: 'build', note: 'x' }, { ac: 'AC2', verdict: 'build', note: 'y' }],
    scenarios: [scenario('DSO and BSO only'), scenario('With licenses', { covers_acs: [2] })]
});
const seedPlanRequest = (plan) => mockDb.requests.set(1, { id: 1, ticket: 'BZN-852', stage: 'plan', title: 't', state: { messages: [], plan } });

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockDb, { nextId: 100, opps: [], pos: [], receipts: [], tasks: [], usage: 10000, failOpp: null, busy: false, busyOnceStarted: false });
    mockDb.requests.clear(); mockDb.runs.clear(); mockClaudeReplies.length = 0;
});

describe('plans with scenarios', () => {
    test('a single-Opp plan (saved plan files) becomes one scenario covering every AC', () => {
        const p = plans.normalize({ summary: 's', ac_review: [{}, {}, {}], customer_id: 1, lines: [], site_opps: [{ label: 'A' }] });
        expect(p.scenarios).toHaveLength(1);
        expect(p.scenarios[0]).toMatchObject({ name: 'Scenario 1', covers_acs: [1, 2, 3], customer_id: 1, site_opps: [{ label: 'A' }] });
    });

    test('problems are named by scenario so Claude knows which to fix', () => {
        const p = plans.normalize(twoScenarios());
        p.scenarios[1].lines[0].quantity = 0;
        expect(plans.validate(p).errors).toEqual(['Scenario 2 (With licenses): Line 1: quantity must be a whole number above 0.']);
    });

    test('duplicate names and more than 5 scenarios are rejected', () => {
        const dup = plans.normalize(twoScenarios()); dup.scenarios[1].name = 'dso AND bso only';
        expect(plans.validate(dup).errors[0]).toContain('same name');
        const many = plans.normalize({ scenarios: [1, 2, 3, 4, 5, 6].map((n) => scenario('S' + n)) });
        expect(plans.validate(many).errors).toEqual(['The plan has 6 scenarios; the limit is 5.']);
    });

    test('Main Opp names: one scenario unchanged, several get -A, -B', () => {
        expect(plans.tranIds('TDA 20261209-101010', 1)).toEqual(['TDA 20261209-101010']);
        expect(plans.tranIds('TDA 20261209-101010', 2)).toEqual(['TDA 20261209-101010-A', 'TDA 20261209-101010-B']);
    });

    test('Site Opp names follow the scenario letter, so two scenarios never share names', () => {
        expect(siteOpps.siteOppKeys('TDA 20261209-101010')).toEqual({ short: '101010', long: '1209101010' });
        expect(siteOpps.siteOppKeys('TDA 20261209-101010-B')).toEqual({ short: '101010B', long: '1209101010B' });
    });
});

describe('create', () => {
    test('two scenarios: two flagged Main Opps, two runs, one DSO start shared by both', () => {
        seedPlanRequest(twoScenarios());
        const r = post({ action: 'create', sessionId: '1' });
        expect(r.error).toBeUndefined();
        expect(mockDb.opps.map((o) => o.tranid)).toEqual([expect.stringMatching(/^TDA \d{8}-\d{6}-A$/), expect.stringMatching(/^TDA \d{8}-\d{6}-B$/)]);
        expect(mockDb.opps.every((o) => o.flagged === true)).toBe(true);
        expect(mockDb.tasks).toEqual(['customdeploy_amp_mr_createdsofromtool']);
        expect(r.runs.map((x) => x.scenario)).toEqual(['DSO and BSO only', 'With licenses']);
        const runs = [...mockDb.runs.values()];
        expect(runs.map((x) => x.state.created.taskId)).toEqual(['TASK1', 'TASK1']);
        expect(runs.every((x) => x.open && x.stage === 'waiting_dso')).toBe(true);
        expect(mockDb.requests.get(1).stage).toBe('created');
    });

    test('clicking create twice returns the same runs and makes nothing new', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        const again = post({ action: 'create', sessionId: '1' });
        expect(mockDb.opps).toHaveLength(2);
        expect(again.runs).toHaveLength(2);
    });

    test('busy DSO deployment: runs are saved as busy and retried later', () => {
        seedPlanRequest(twoScenarios());
        mockDb.busy = true;
        post({ action: 'create', sessionId: '1' });
        expect([...mockDb.runs.values()].every((x) => x.state.created.busy === true)).toBe(true);
    });

    test('second scenario fails: the first still runs, the failure is reported', () => {
        seedPlanRequest(twoScenarios());
        mockDb.failOpp = /-B$/;
        const r = post({ action: 'create', sessionId: '1' });
        expect(r.runs).toHaveLength(1);
        expect(r.warning).toBe('Scenario 2 (With licenses): INVALID_FLD_VALUE: Invalid field value');
        expect(mockDb.tasks).toHaveLength(1);
        expect(mockDb.requests.get(1).stage).toBe('created');
    });

    test('first scenario fails: nothing is created and the plan can be approved again', () => {
        seedPlanRequest({ summary: 's', ac_review: [], scenarios: [scenario('Only')] });
        mockDb.failOpp = /./;
        const r = post({ action: 'create', sessionId: '1' });
        expect(r.error).toBe('TDA_CREATE_FAILED: INVALID_FLD_VALUE: Invalid field value');
        expect(mockDb.requests.get(1).stage).toBe('plan');
        expect(mockDb.tasks).toHaveLength(0);
    });
});

describe('purchase orders (BZN-854)', () => {
    const purchaseOrder = (name, extra) => Object.assign({
        name, covers_acs: [1], vendor_id: 2916, memo: 'TDA BZN-854 Dec 9', receive: true,
        lines: [{ item_id: 114581, quantity: 10, rate: 0.25, expected_receipt_date: '2027-01-19' }, { item_id: 95282, quantity: 20, rate: 0.45, expected_receipt_date: '2027-01-19' }]
    }, extra);
    const poOnly = () => ({ summary: 'One PO', ac_review: [{ ac: 'AC1', verdict: 'build', note: 'x' }], scenarios: [], purchase_orders: [purchaseOrder('BR Printers PO')] });

    test('a PO-only plan: PO and receipt made at once, one closed run, no DSO start', () => {
        seedPlanRequest(poOnly());
        const r = post({ action: 'create', sessionId: '1' });
        expect(r.runs).toHaveLength(1);
        expect(mockDb.pos).toEqual([{ id: 7000, memo: 'TDA BZN-854 Dec 9' }]);
        expect(mockDb.receipts).toEqual([{ id: 8000, po: 7000 }]);
        expect(mockDb.tasks).toEqual([]); // nothing for the DSO script
        expect([...mockDb.runs.values()][0]).toMatchObject({ index: 1, scenario: 'BR Printers PO', stage: 'done', open: false, message: 'PO created and received.' });
        expect(mockDb.requests.get(1).stage).toBe('created');
    });

    test('a scenario and a PO: the PO run comes after the scenario, and the DSO start only goes to the Opportunity run', () => {
        seedPlanRequest(Object.assign(twoScenarios(), { scenarios: [scenario('DSO and BSO only')], purchase_orders: [purchaseOrder('BR Printers PO', { covers_acs: [2], receive: false })] }));
        post({ action: 'create', sessionId: '1' });
        const runs = [...mockDb.runs.values()];
        expect(runs.map((x) => [x.index, x.scenario, x.open])).toEqual([[1, 'DSO and BSO only', true], [2, 'BR Printers PO', false]]);
        expect(mockDb.tasks).toEqual(['customdeploy_amp_mr_createdsofromtool']);
        expect(runs[0].state.created.taskId).toBe('TASK1');
        expect(runs[1].state.created).toMatchObject({ poId: 7000, receiptId: null });
        expect(mockDb.receipts).toEqual([]);
    });

    test('status shows the PO run with links to the PO and receipt; the background script never picks it up', () => {
        seedPlanRequest(poOnly());
        post({ action: 'create', sessionId: '1' });
        const s = post({ action: 'status', sessionId: '1' });
        expect(s.runs[0]).toMatchObject({ kind: 'po', scenario: 'BR Printers PO', stage: 'done', open: false });
        expect(s.runs[0].documents.map((d) => [d.type, d.tranid, d.url])).toEqual([['Purchase Order', 'PO7000', '/rec/7000'], ['Item Receipt', 'IR8000', '/rec/8000']]);
        expect(s.runs[0].checks.map((c) => [c.key, c.check, c.pass])).toEqual([['po_approved', 'PO approved (Pending Receipt)', true], ['po_received', 'Every line received in full (30 of 30)', true]]);
        expect(require(D + 'tda_store').openRunIds()).toEqual([]); // the background script only moves open runs
    });

    test('get_request returns the plan\'s purchase orders and a title naming them', () => {
        seedPlanRequest(poOnly());
        const g = post({ action: 'get_request', sessionId: '1' });
        expect(g.purchaseOrders.map((p) => p.name)).toEqual(['BR Printers PO']);
        expect(g.scenarios).toEqual([]);
    });
});

describe('status and the background script', () => {
    test('status reports every scenario; the top level is the first one (what the current page reads)', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        const s = post({ action: 'status', sessionId: '1' });
        expect(s.stage).toBe('waiting_dso');
        expect(s.scenario).toBe('DSO and BSO only');
        expect(s.runs.map((x) => [x.scenario, x.stage])).toEqual([['DSO and BSO only', 'waiting_dso'], ['With licenses', 'waiting_dso']]);
        expect(s.acReview).toHaveLength(2);
    });

    test('a run that cannot be checked shows its own message; the others still report', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        const second = [...mockDb.runs.values()][1];
        second.state.created = null; // broken run
        const s = post({ action: 'status', sessionId: '1' });
        expect(s.runs[0].stage).toBe('waiting_dso');
        expect(s.runs[1]).toMatchObject({ stage: 'error', message: expect.stringContaining('has no Opportunity') });
    });

    test('the background script moves every open run, e.g. starting a DSO that was busy', () => {
        seedPlanRequest(twoScenarios());
        mockDb.busy = true;
        post({ action: 'create', sessionId: '1' });
        mockDb.busy = false;
        mockDb.busyOnceStarted = true;
        ss.execute();
        const runs = [...mockDb.runs.values()];
        expect(runs.map((x) => x.state.created.busy)).toEqual([false, true]); // first started it; second retries next time
        expect(mockDb.tasks).toHaveLength(1);
    });

    test('the background script stops with usage to spare and one bad run does not stop the rest', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        [...mockDb.runs.values()][0].state = null; // first run throws
        ss.execute();
        expect(log.error).toHaveBeenCalledWith('TDA advance run 100', expect.anything());
        expect(log.audit).toHaveBeenCalledWith('TDA advance', { open: 2, checked: 1 });
        mockDb.usage = 100;
        ss.execute();
        expect(log.audit).toHaveBeenCalledWith('TDA advance: out of usage', { done: 0, left: 2 });
    });
});

describe('Claude to records', () => {
    const planReply = (input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tuP', name: 'submit_opportunity_plan', input }] });

    test('ask saves the request before Claude answers, then stores the plan with its scenarios', () => {
        mockClaudeReplies.push(planReply(twoScenarios()));
        const r = post({ action: 'ask', ticket: 'bzn-852', text: 'Build data for BZN-852' });
        expect(r.status).toBe('plan');
        expect(r.scenarios.map((s) => s.name)).toEqual(['DSO and BSO only', 'With licenses']);
        expect(r.plan.lines).toHaveLength(1); // first scenario at the top for the current page
        const req = mockDb.requests.get(Number(r.sessionId));
        expect(req).toMatchObject({ ticket: 'BZN-852', stage: 'plan', title: 'DSO and BSO only + With licenses' });
        expect(req.state.plan.scenarios).toHaveLength(2);
    });

    test('an invalid scenario goes back to Claude instead of to the tester', () => {
        const bad = twoScenarios(); bad.scenarios[1].site_opps = [{ label: 'S', converted_address_id: 1, delivery_contact: 'x', lines: [{ item_id: 6399, quantity: 99 }] }];
        mockClaudeReplies.push(planReply(bad));
        const r = post({ action: 'ask', ticket: 'BZN-852', text: 'go' });
        expect(r.status).toBe('working');
        expect(r.text).toContain('Scenario 2 (With licenses): Site Opps ask for 99');
        const req = mockDb.requests.get(Number(r.sessionId));
        expect(req.stage).toBe('planning');
        expect(req.state.messages[req.state.messages.length - 1].content[0]).toMatchObject({ tool_use_id: 'tuP', is_error: true });
    });

    test('get_request reopens a request with its chat, plan and runs', () => {
        mockClaudeReplies.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Which customer?' }] });
        const r = post({ action: 'ask', ticket: 'BZN-852', text: 'Build data' });
        const g = post({ action: 'get_request', sessionId: r.sessionId });
        expect(g.chat).toEqual([{ role: 'user', text: 'Build data' }, { role: 'assistant', text: 'Which customer?' }]);
        expect(g.stage).toBe('planning');
        expect(g.runs).toEqual([]);
    });

    test('list_requests gives every request with its runs, for the sidebar in any tab', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        const l = post({ action: 'list_requests' });
        expect(l.requests[0]).toMatchObject({ sessionId: '1', ticket: 'BZN-852', stage: 'created' });
        expect(l.requests[0].runs.map((x) => x.scenario)).toEqual(['DSO and BSO only', 'With licenses']);
    });

    test('list_requests with mine gives only the signed-in user\'s requests', () => {
        mockDb.requests.set(1, { id: 1, ticket: 'BZN-852', stage: 'plan', title: 'mine', owner: 42, state: {} });
        mockDb.requests.set(2, { id: 2, ticket: 'BZN-858', stage: 'plan', title: 'theirs', owner: 7, state: {} });
        expect(post({ action: 'list_requests' }).requests.map((r) => r.title)).toEqual(['theirs', 'mine']);
        const mine = post({ action: 'list_requests', mine: true });
        expect(mine).toMatchObject({ me: 42, mine: true });
        expect(mine.requests.map((r) => r.title)).toEqual(['mine']);
    });
});

describe('archive (TDA Request inactive)', () => {
    test('archive and restore change only the request; its runs and test records are left alone', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'create', sessionId: '1' });
        const runsBefore = mockCopy([...mockDb.runs.values()]);
        const oppsBefore = mockCopy(mockDb.opps);
        expect(post({ action: 'archive_request', sessionId: '1', archived: true })).toEqual({ sessionId: '1', archived: true });
        expect(mockDb.requests.get(1).archived).toBe(true);
        expect(post({ action: 'list_requests' }).requests[0]).toMatchObject({ sessionId: '1', archived: true });
        expect(post({ action: 'get_request', sessionId: '1' }).archived).toBe(true);
        expect([...mockDb.runs.values()]).toEqual(runsBefore);
        expect(mockDb.opps).toEqual(oppsBefore);
        expect(post({ action: 'archive_request', sessionId: '1', archived: false })).toEqual({ sessionId: '1', archived: false });
        expect(mockDb.requests.get(1).archived).toBe(false);
    });

    test('a request in progress can be archived too, and the background script still moves its runs', () => {
        seedPlanRequest(twoScenarios());
        mockDb.busy = true; // DSO busy: runs stay open
        post({ action: 'create', sessionId: '1' });
        post({ action: 'archive_request', sessionId: '1', archived: true });
        mockDb.busy = false;
        ss.execute();
        expect(mockDb.tasks.length).toBeGreaterThan(0); // the DSO was started for the archived request's runs
        expect([...mockDb.runs.values()].every((r) => r.state.created.taskId)).toBe(true);
    });

    test('an archived plan cannot create records until it is restored', () => {
        seedPlanRequest(twoScenarios());
        post({ action: 'archive_request', sessionId: '1', archived: true });
        expect(post({ action: 'create', sessionId: '1' }).error).toMatch(/^TDA_ARCHIVED: This request is archived/);
        expect(mockDb.opps).toEqual([]);
        post({ action: 'archive_request', sessionId: '1', archived: false });
        expect(post({ action: 'create', sessionId: '1' }).runs).toHaveLength(2);
    });

    test('an unknown request is reported', () => {
        expect(post({ action: 'archive_request', sessionId: '999', archived: true }).error).toMatch(/TDA_NO_REQUEST/);
    });
});

describe('Post to Jira', () => {
    test('posts on the request\'s own ticket, keeps the comment on the request, and get_request returns it', () => {
        seedPlanRequest(twoScenarios());
        mockJiraPosts.length = 0;
        const r = post({ action: 'post_jira_comment', sessionId: '1', body: ' 🏭 Test Data Factory — generated 3 records ', ticket: 'OTHER-1' });
        expect(mockJiraPosts).toEqual([{ key: 'BZN-852', body: ' 🏭 Test Data Factory — generated 3 records ' }]); // the request's ticket, not one from the browser
        expect(r).toMatchObject({ sessionId: '1', ticket: 'BZN-852', comment: { id: '10234', body: '🏭 Test Data Factory — generated 3 records', by: 'Gracie Fogarty' } });
        expect(post({ action: 'get_request', sessionId: '1' }).jiraComments).toEqual([r.comment]);
    });

    test('a request without a ticket has nothing to comment on', () => {
        mockDb.requests.set(3, { id: 3, ticket: '', stage: 'created', title: 'ad hoc', state: {} });
        mockJiraPosts.length = 0;
        expect(post({ action: 'post_jira_comment', sessionId: '3', body: 'x' }).error).toBe('TDA_NO_TICKET: This request has no Jira ticket to comment on.');
        expect(mockJiraPosts).toHaveLength(0);
    });
});

describe('TDA record definitions', () => {
    const fs = require('fs');
    const path = require('path');
    const xml = ['customrecord_tda_request.xml', 'customrecord_tda_run.xml'].map((f) => fs.readFileSync(path.join(__dirname, '../src/Objects', f), 'utf8')).join('\n');
    const src = fs.readFileSync(path.join(__dirname, '../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_store.js'), 'utf8');

    test('every field the store writes is defined in the record objects', () => {
        const used = [...new Set(src.match(/custrecord_tda_[a-z_]+/g))];
        expect(used.length).toBeGreaterThan(5);
        used.forEach((id) => expect(xml).toContain('scriptid="' + id + '"'));
    });

    test('Opportunity and BSO ids are plain integers (a Transaction list field rejected Opportunity ids)', () => {
        ['custrecord_tda_run_opp_id', 'custrecord_tda_run_bso_id'].forEach((id) => {
            const block = xml.split('scriptid="' + id + '"')[1].split('</customrecordcustomfield>')[0];
            expect(block).toContain('<fieldtype>INTEGER</fieldtype>');
        });
        expect(xml).not.toContain('<selectrecordtype>-30</selectrecordtype>');
    });
});
