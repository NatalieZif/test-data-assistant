/**
 * Page serving: the Suitelet loads its HTML from the File Cabinet file named by custscript_tda_page_file.
 */
const mockParams = {};
const mockUser = { id: 42, name: 'Gracie Fogarty', email: 'tester@example.com' };
jest.mock('N/runtime', () => ({
    envType: 'SANDBOX', EnvType: { PRODUCTION: 'PRODUCTION' },
    getCurrentUser: () => mockUser,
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
jest.mock('N/encode', () => ({ Encoding: { BASE_64: 'B64', UTF_8: 'UTF8' }, convert: jest.fn(({ string }) => Buffer.from(string, 'base64').toString('utf8')) }), { virtual: true });

const file = require('N/file');
const sl = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_sl_assistant');

const get = (parameters) => {
    let out = '';
    sl.onRequest({ request: { method: 'GET', parameters: parameters || {} }, response: { write: (s) => { out += s; }, setHeader: jest.fn() } });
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

test('blank parameter falls back to the Test Data Factory page (the deployment link opens it)', () => {
    const html = get();
    expect(file.load).toHaveBeenCalledWith({ id: 'SuiteScripts/TestDataAssistant/tda_factory_page.html' });
    expect(html).toContain("SUITELET_URL='/app/site/hosting/scriptlet.nl?script=1&deploy=1'");
});

const post = (body) => {
    let out = '';
    sl.onRequest({ request: { method: 'POST', body: JSON.stringify(body) }, response: { write: (s) => { out += s; }, setHeader: jest.fn() } });
    return JSON.parse(out);
};

test('a Claude request with no skill file says where to put it', () => {
    file.load.mockImplementationOnce(() => { throw Object.assign(new Error('That record does not exist.'), { name: 'RCRD_DSNT_EXIST' }); });
    const r = post({ action: 'ask', text: 'BZN-852' });
    expect(file.load).toHaveBeenCalledWith({ id: '/SuiteScripts/TestDataAssistant/skill/SKILL.md' });
    expect(r.error).toContain('TDA_NO_SKILL: Put the skill file at /SuiteScripts/TestDataAssistant/skill/SKILL.md');
});

test('an empty skill file is an error, not a Claude call without rules', () => {
    file.load.mockImplementationOnce(() => ({ getContents: () => '  ' }));
    expect(post({ action: 'ask', text: 'BZN-852' }).error).toBe('TDA_NO_SKILL: /SuiteScripts/TestDataAssistant/skill/SKILL.md is empty.');
});

test('a skill file stored as binary is decoded before use', () => {
    const encode = require('N/encode');
    file.load.mockImplementationOnce(() => ({ isText: false, getContents: () => Buffer.from('   ').toString('base64') }));
    expect(post({ action: 'ask', text: 'BZN-852' }).error).toContain('is empty.'); // decoded to blanks, so the empty check sees it
    expect(encode.convert).toHaveBeenCalledWith(expect.objectContaining({ inputEncoding: 'B64', outputEncoding: 'UTF8' }));
});

test('?page=factory serves the Test Data Factory page with its tool scripts inlined and pointed at this deployment', () => {
    mockParams.custscript_tda_page_file = '/SuiteScripts/TestDataAssistant/tda_test_page.html';
    const files = {
        'SuiteScripts/TestDataAssistant/tda_factory_page.html': '<script>{{TDA_INCLUDE:tda_page_api.js}}</script><script>{{TDA_INCLUDE:tda_factory_live.js}}</script>',
        'SuiteScripts/TestDataAssistant/tda_page_api.js': "var URL='{{TDA_SUITELET_URL}}';",
        'SuiteScripts/TestDataAssistant/tda_factory_live.js': 'live();'
    };
    file.load.mockImplementation(({ id }) => ({ getContents: () => files[id] }));
    const html = get({ page: 'factory' });
    expect(html).toBe("<script>var URL='/app/site/hosting/scriptlet.nl?script=1&deploy=1';</script><script>live();</script>");
    file.load.mockImplementation(() => ({ getContents: () => "<script>var SUITELET_URL='{{TDA_SUITELET_URL}}';</script>" }));
});

test('the served page carries the signed-in user for the avatar: name, email and initials', () => {
    const served = (name) => {
        mockUser.name = name;
        file.load.mockImplementation(() => ({ getContents: () => '<html><head><title>x</title></head><body></body></html>' }));
        const html = get({ page: 'factory' });
        const json = html.match(/window\.TDA_USER = (.*?);<\/script><\/head>/)[1];
        return JSON.parse(json);
    };
    expect(served('Gracie Fogarty')).toEqual({ id: 42, name: 'Gracie Fogarty', email: 'tester@example.com', initials: 'GF' });
    expect(served('Natalie Ann Zifcak').initials).toBe('NZ');
    expect(served('Fogarty, Gracie').initials).toBe('GF');
    expect(served('12345 Millie Stefanowicz').initials).toBe('MS');
    expect(served('Marina').initials).toBe('M');
    expect(served('').initials).toBe('');
    expect(served('</script><b>x').name).toBe('</script><b>x'); // cannot close the script tag early
    file.load.mockImplementation(() => ({ getContents: () => "<script>var SUITELET_URL='{{TDA_SUITELET_URL}}';</script>" }));
    mockUser.name = 'Gracie Fogarty';
});

test('?page=classic still serves the old test page', () => {
    get({ page: 'classic' });
    expect(file.load).toHaveBeenCalledWith({ id: 'SuiteScripts/TestDataAssistant/tda_test_page.html' });
});

test('an unknown page key falls back to the configured page', () => {
    get({ page: '../../secret' });
    expect(file.load).toHaveBeenCalledWith({ id: 'SuiteScripts/TestDataAssistant/tda_factory_page.html' });
});

test('a file that cannot load shows the NetSuite error', () => {
    mockParams.custscript_tda_page_file = 'SuiteScripts/nope.html';
    file.load.mockImplementationOnce(() => { throw Object.assign(new Error('That record does not exist.'), { name: 'RCRD_DSNT_EXIST' }); });
    expect(get()).toContain('RCRD_DSNT_EXIST: That record does not exist.');
});

test('deploy.xml lists every tool script and page, so none is left out of a deploy', () => {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(__dirname, '../src/FileCabinet/SuiteScripts/TestDataAssistant');
    const deploy = fs.readFileSync(path.join(__dirname, '../src/deploy.xml'), 'utf8');
    const missing = fs.readdirSync(dir).filter((f) => /\.(js|html)$/.test(f)).filter((f) => deploy.indexOf('TestDataAssistant/' + f + '<') < 0);
    expect(missing).toEqual([]);
});
