/**
 * Unit tests for the Test Data Assistant Suitelet libraries.
 * N/* modules are virtually mocked; the SuiteCloud transform turns define() into CommonJS.
 */

const mockQueryResults = [];
jest.mock('N/query', () => ({
    runSuiteQL: jest.fn(() => ({ asMappedResults: () => mockQueryResults.shift() || [] }))
}), { virtual: true });

jest.mock('N/error', () => ({
    create: ({ name, message }) => Object.assign(new Error(message), { name })
}), { virtual: true });

jest.mock('N/https', () => ({ post: jest.fn(), createSecureString: jest.fn(() => 'SECURE') }), { virtual: true });

// Dates are set as text in the user's date format; M/D/YYYY here
jest.mock('N/format', () => ({
    Type: { DATE: 'date' },
    format: ({ value }) => (value.getMonth() + 1) + '/' + value.getDate() + '/' + value.getFullYear()
}), { virtual: true });

const mockOpp = {
    setValue: jest.fn(), setText: jest.fn(), selectNewLine: jest.fn(), setCurrentSublistValue: jest.fn(),
    setCurrentSublistText: jest.fn(), commitLine: jest.fn(), save: jest.fn(() => 555)
};
jest.mock('N/record', () => ({ Type: { OPPORTUNITY: 'opportunity' }, create: jest.fn(() => mockOpp) }), { virtual: true });

const mockTask = { submit: jest.fn(() => 'TASK1') };
jest.mock('N/task', () => ({
    TaskType: { MAP_REDUCE: 'MAP_REDUCE' },
    create: jest.fn(() => mockTask),
    checkStatus: jest.fn(() => ({ status: 'PROCESSING' }))
}), { virtual: true });

const https = require('N/https');
const task = require('N/task');
const claude = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_claude');
const opportunity = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_opportunity');
const runner = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_runner');

const SKILL_FILE = '---\nname: hackathon-test-data\ndescription: test\n---\n\n# Hackathon Test Data\nUse customer 4166836.';
const CFG = { model: 'claude-opus-5-5', skillText: SKILL_FILE, today: '2026-12-09' };

// One license line (term_months > 0); no Site Opps
const goodPlan = () => ({
    customer_id: 4164325, converted_address_id: 11630493, start_date: '2026-07-01', end_date: '2031-06-30', multi_year: true, summary: 's', site_opps: [],
    lines: [{ item_id: 140919, quantity: 75, rate: 77.35, start_date: '2026-07-01', end_date: '2031-06-30', multi_year: false, term_months: 60, service_years: 5, why: 'AC1' }]
});

beforeEach(() => { jest.clearAllMocks(); mockQueryResults.length = 0; });

describe('tda_claude request', () => {
    test('puts the skill file in the cached instructions, without its front matter', () => {
        const body = claude.buildRequest({ messages: [] }, CFG);
        expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
        expect(body.system[0].text).toContain('<skill>\n# Hackathon Test Data\nUse customer 4166836.\n</skill>');
        expect(body.system[0].text).not.toContain('name: hackathon-test-data');
    });

    test("today's date comes after the cached part, so the cache survives the date changing", () => {
        const body = claude.buildRequest({ messages: [] }, CFG);
        expect(body.system[1].text).toContain("Today's date is 2026-12-09.");
        expect(body.system[1].cache_control).toBeUndefined();
    });

    test('only the lookup and plan tools: no uploaded skill, container or code execution', () => {
        const body = claude.buildRequest({ messages: [] }, CFG);
        expect(body.container).toBeUndefined();
        expect(body.tools.map((t) => t.name)).toEqual(['find_customer', 'find_items', 'find_addresses', 'submit_opportunity_plan']);
    });

    test('a skill file without front matter is used as is', () => {
        expect(claude.skillBody('# Just rules\nline 2')).toBe('# Just rules\nline 2');
    });

    test('sends the API key as a secure string and no beta header', () => {
        https.post.mockReturnValue({ code: 200, body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Which customer?' }] }) });
        const r = claude.step({ messages: [] }, CFG, jest.fn());
        const headers = https.post.mock.calls[0][0].headers;
        expect(headers['x-api-key']).toBe('SECURE');
        expect(headers['anthropic-beta']).toBeUndefined();
        expect(r).toEqual({ status: 'message', text: 'Which customer?' });
    });

    test('non-200 responses throw with the API body', () => {
        https.post.mockReturnValue({ code: 400, body: '{"error":"bad tool type"}' });
        expect(() => claude.step({ messages: [] }, CFG, jest.fn())).toThrow('bad tool type');
    });
});

describe('tda_claude response handling', () => {
    test('runs lookup tools and returns their results to Claude', () => {
        const state = { messages: [] };
        const runTool = jest.fn(() => [{ id: 1 }]);
        const r = claude.handleResponse(state, {
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: 'tu1', name: 'find_customer', input: { search: 'Cory' } }]
        }, runTool);
        expect(r.status).toBe('working');
        expect(runTool).toHaveBeenCalledWith('find_customer', { search: 'Cory' });
        expect(state.messages[1]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '[{"id":1}]' }] });
    });

    test('a failing lookup becomes an is_error tool result, not a crash', () => {
        const state = { messages: [] };
        claude.handleResponse(state, { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'find_items', input: {} }] },
            () => { throw Object.assign(new Error('too short'), { name: 'TDA_SEARCH_TOO_SHORT' }); });
        expect(state.messages[1].content[0]).toMatchObject({ tool_use_id: 'tu1', is_error: true });
    });

    test('pause_turn keeps working without adding a user message', () => {
        const state = { messages: [] };
        expect(claude.handleResponse(state, { stop_reason: 'pause_turn', content: [] }, jest.fn()).status).toBe('working');
        expect(state.messages).toHaveLength(1);
    });

    test.each(['refusal', 'max_tokens'])('%s throws instead of guessing', (reason) => {
        expect(() => claude.handleResponse({ messages: [] }, { stop_reason: reason, content: [] }, jest.fn())).toThrow();
    });

    test('plan call alongside a lookup: both get tool results when the tester replies', () => {
        const state = { messages: [] };
        const r = claude.handleResponse(state, {
            stop_reason: 'tool_use',
            content: [
                { type: 'tool_use', id: 'tuA', name: 'find_items', input: { search: 'math' } },
                { type: 'tool_use', id: 'tuP', name: 'submit_opportunity_plan', input: goodPlan() }
            ]
        }, jest.fn());
        expect(r.status).toBe('plan');
        claude.addUserMessage(state, 'make it 3 years');
        const last = state.messages[state.messages.length - 1].content;
        expect(last.map((b) => b.tool_use_id || b.type)).toEqual(['tuP', 'tuA', 'text']);
        expect(state.pendingPlanToolId).toBeNull();
    });

    test('rejectPlan sends the errors back as an is_error tool result', () => {
        const state = { messages: [], pendingPlanToolId: 'tuP', pendingOtherToolIds: [] };
        claude.rejectPlan(state, ['Item 9 does not exist or is inactive.']);
        expect(state.messages[0].content[0]).toMatchObject({ tool_use_id: 'tuP', is_error: true });
        expect(state.messages[0].content[0].content).toContain('Item 9');
    });
});

describe('tda_opportunity', () => {
    test('accepts a good plan when the customer and items exist', () => {
        mockQueryResults.push([{ id: 4164325, companyname: 'Cory Test Account' }], [{ id: 140919, itemid: '9798897805426' }]);
        const r = opportunity.validatePlan(goodPlan());
        expect(r.errors).toEqual([]);
        expect(r.customer.companyname).toBe('Cory Test Account');
    });

    test('rejects bad dates, quantities and empty lines without querying', () => {
        const p = goodPlan();
        p.end_date = '2025-02-30';
        p.lines[0].quantity = 0;
        expect(opportunity.checkShape(p)).toEqual(expect.arrayContaining([
            'Opportunity start and end dates must be real YYYY-MM-DD dates.',
            'Line 1: quantity must be a whole number above 0.'
        ]));
        expect(opportunity.checkShape(Object.assign(goodPlan(), { lines: [] }))).toContain('The plan has no lines.');
    });

    test('flags an inactive or missing item', () => {
        mockQueryResults.push([{ id: 4164325 }], []);
        expect(opportunity.validatePlan(goodPlan()).errors).toEqual(['Item 140919 does not exist or is inactive.']);
    });

    test('creates the Opportunity with the defaults, the tool flag and line fields', () => {
        const id = opportunity.createOpportunity(goodPlan(), { customform: 283, custbody_oppty_type: 2, entitystatus: 13 }, 'TDA 1');
        expect(id).toBe(555);
        const set = Object.fromEntries(mockOpp.setValue.mock.calls.map(([a]) => [a.fieldId, a.value]));
        expect(set).toMatchObject({
            customform: 283, entity: 4164325, custbody_oppty_type: 2, entitystatus: 13, tranid: 'TDA 1',
            custbody_tda_test_record: true, custbody_opp_converted_address: 11630493, custbody_sf_orderid: 'TDA1'
        });
        expect(mockOpp.setValue.mock.calls[0][0].fieldId).toBe('customform');
        // Header dates go in last, as text
        const now = new Date();
        expect(mockOpp.setText.mock.calls.map(([a]) => [a.fieldId, a.text])).toEqual([
            ['custbody_rsm_start_date', '7/1/2026'], ['custbody_rsm_end_date', '6/30/2031'],
            ['custbody_amp_customer_po_date', (now.getMonth() + 1) + '/' + now.getDate() + '/' + now.getFullYear()]
        ]);
        // License line: values first (term + service years), then dates as text, including flight dates
        expect(mockOpp.setCurrentSublistValue.mock.calls.map(([a]) => a.fieldId)).toEqual([
            'item', 'quantity', 'rate', 'custcol_amp_multi_year', 'custcol_sf_orderlineid', 'custcol_trainingid', 'custcol_item_term', 'custcol_amp_service_years'
        ]);
        expect(mockOpp.setCurrentSublistText.mock.calls.map(([a]) => [a.fieldId, a.text])).toEqual([
            ['custcol_rfs23_cwgp_item_start_date', '7/1/2026'], ['custcol_rfs23_cwgp_item_end_date', '6/30/2031'],
            ['custcol_atlas_flightstart_d', '7/1/2026'], ['custcol_atlas_flightend_d', '6/30/2031']
        ]);
    });
});

describe('Main Opp looks like Prod', () => {
    test('fake Salesforce ids, staging links, PQ, PO number and date, bill-to comments, bundle name and training id, no employee', () => {
        mockQueryResults.push([{ bill: 'MB Test Account\n301 W 2nd St\nAustin TX 78701\nUnited States' }], [{ id: 140919, itemid: 'MA0541', displayname: 'Desmos Teacher License' }]);
        opportunity.createOpportunity(Object.assign(goodPlan(), { name: 'DSO and BSO only' }), { custbody_boomi_externalid: 'boomioppid' }, 'TDA 20261209-094455-B', 'BZN-854');
        const set = Object.fromEntries(mockOpp.setValue.mock.calls.map(([a]) => [a.fieldId, a.value]));
        expect(set).toMatchObject({
            employee: '',
            custbody_boomi_externalid: '006TDB261209094455',
            custbody_amp_sfdc_opportunity_link: 'https://amplify--staging.sandbox.my.salesforce.com/006TDB261209094455',
            custbody_sf_orderurl: 'https://amplify--staging.sandbox.my.salesforce.com/801TDB261209094455',
            custbodyamp_sfdc_opportunity_name: 'TDA BZN-854 - DSO and BSO only',
            custbody_salesforce_pq_number: 'PQ TDA261209-094455B',
            custbodycwgp_ponumberopp: 'TDA-BZN-854',
            custbody_invoice_comments: 'MB Test Account\n301 W 2nd St\nAustin TX 78701\nUnited States'
        });
        expect(set.custbody_boomi_externalid).toHaveLength(18);
        const line = Object.fromEntries(mockOpp.setCurrentSublistValue.mock.calls.map(([a]) => [a.fieldId, a.value]));
        expect(line).toMatchObject({ custcol_amp_bundlename: 'Desmos Teacher License', custcol_trainingid: 'QL-TDA1' });
    });

    test('single-scenario ids, ad hoc requests, and a customer with no bill-to', () => {
        expect(opportunity.fakeSalesforce('TDA 20261209-094455')).toEqual({ key: '261209094455', letter: 'A', oppId: '006TDA261209094455', orderId: '801TDA261209094455', pq: 'PQ TDA261209-094455' });
        opportunity.createOpportunity(goodPlan(), {}, 'TDA 20261209-094455', '');
        const set = Object.fromEntries(mockOpp.setValue.mock.calls.map(([a]) => [a.fieldId, a.value]));
        expect(set).toMatchObject({ custbodycwgp_ponumberopp: 'TDA-AdHoc', custbodyamp_sfdc_opportunity_name: 'TDA Ad hoc - TDA 20261209-094455' });
        expect(set).not.toHaveProperty('custbody_invoice_comments');
        expect(mockOpp.setCurrentSublistValue.mock.calls.map(([a]) => a.fieldId)).not.toContain('custcol_amp_bundlename');
    });
});

describe('tda_runner', () => {
    test('busy deployment is reported, other errors are thrown', () => {
        mockTask.submit.mockImplementationOnce(() => { throw Object.assign(new Error('x'), { name: 'NO_DEPLOYMENTS_AVAILABLE' }); });
        expect(runner.startDso('s', 'd')).toEqual({ busy: true });
        mockTask.submit.mockImplementationOnce(() => { throw Object.assign(new Error('y'), { name: 'SSS_MISSING_REQD_ARGUMENT' }); });
        expect(() => runner.startDso('s', 'd')).toThrow('y');
    });

    const status = (row, taskStatus) => {
        mockQueryResults.push([row]);
        task.checkStatus.mockReturnValueOnce({ status: taskStatus || 'PROCESSING' });
        return runner.chainStatus(1, 'TASK1').stage;
    };

    test('reads the chain stage from the records', () => {
        expect(status({ dso_status: null })).toBe('waiting_dso');
        expect(status({ dso_status: 2, dso_id: 10 })).toBe('waiting_bso');
        expect(status({ dso_status: 2, dso_id: 10, bso_id: 11, bso_status: 2 })).toBe('done');
        expect(status({ dso_status: 3, dso_error: 'boom' })).toBe('error');
        expect(status({ dso_status: 2, dso_id: 10, bso_status: 3 })).toBe('error');
    });

    test('task COMPLETE but the Opportunity was never picked up is an error, not a wait', () => {
        expect(status({ dso_status: null }, 'COMPLETE')).toBe('error');
    });
});
