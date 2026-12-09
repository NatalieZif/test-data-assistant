/**
 * Page serving: the Suitelet loads its HTML from the File Cabinet file named by custscript_tda_page_file.
 */
const mockParams = {};
jest.mock('N/runtime', () => ({
    envType: 'SANDBOX', EnvType: { PRODUCTION: 'PRODUCTION' },
    getCurrentScript: () => ({ id: 'customscript_tda_sl_assistant', deploymentId: 'customdeploy_tda_sl_assistant', getParameter: ({ name }) => mockParams[name] })
}), { virtual: true });
jest.mock('N/file', () => ({ load: jest.fn(() => ({ getContents: () => "<script>var SUITELET_URL='{{TDA_SUITELET_URL}}';</script>" })) }), { virtual: true });
jest.mock('N/url', () => ({ resolveScript: jest.fn(() => '/app/site/hosting/scriptlet.nl?script=1&deploy=1'), resolveRecord: jest.fn() }), { virtual: true });
jest.mock('N/cache', () => ({ Scope: { PRIVATE: 'PRIVATE' }, getCache: jest.fn() }), { virtual: true });
jest.mock('N/log', () => ({ error: jest.fn(), audit: jest.fn() }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });
jest.mock('N/https', () => ({}), { virtual: true });
jest.mock('N/query', () => ({}), { virtual: true });
jest.mock('N/record', () => ({ Type: {} }), { virtual: true });
jest.mock('N/task', () => ({ TaskType: {} }), { virtual: true });

const file = require('N/file');
const sl = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_sl_assistant');

const get = () => {
    let out = '';
    sl.onRequest({ request: { method: 'GET' }, response: { write: (s) => { out += s; }, setHeader: jest.fn() } });
    return out;
};

beforeEach(() => { jest.clearAllMocks(); Object.keys(mockParams).forEach((k) => delete mockParams[k]); });

test('serves the configured file with this deployment URL filled in', () => {
    mockParams.custscript_tda_page_file = '/SuiteScripts/TestDataAssistant/tda_page.html';
    const html = get();
    expect(file.load).toHaveBeenCalledWith({ id: 'SuiteScripts/TestDataAssistant/tda_page.html' });
    expect(html).toContain("SUITELET_URL='/app/site/hosting/scriptlet.nl?script=1&deploy=1'");
    expect(html).not.toContain('{{TDA_SUITELET_URL}}');
});

test('accepts a File Cabinet internal ID', () => {
    mockParams.custscript_tda_page_file = '12345';
    get();
    expect(file.load).toHaveBeenCalledWith({ id: 12345 });
});

test('blank parameter falls back to the tool folder test page', () => {
    const html = get();
    expect(file.load).toHaveBeenCalledWith({ id: 'SuiteScripts/TestDataAssistant/tda_test_page.html' });
    expect(html).toContain("SUITELET_URL='/app/site/hosting/scriptlet.nl?script=1&deploy=1'");
});

test('a file that cannot load shows the NetSuite error', () => {
    mockParams.custscript_tda_page_file = 'SuiteScripts/nope.html';
    file.load.mockImplementationOnce(() => { throw Object.assign(new Error('That record does not exist.'), { name: 'RCRD_DSNT_EXIST' }); });
    expect(get()).toContain('RCRD_DSNT_EXIST: That record does not exist.');
});
