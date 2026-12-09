/**
 * Post to Jira: tda_jira.postComment sends the previewed comment (wiki markup) to REST v2 and returns its id and link.
 */
const mockPosts = [];
const mockReply = { code: 201, body: JSON.stringify({ id: '10234', created: '2026-12-09T13:30:00.000-0800' }) };
const mockSecure = () => ({ appendSecureString: jest.fn(), convertEncoding: jest.fn() });
jest.mock('N/https', () => ({ createSecureString: () => mockSecure(), get: jest.fn(), post: (o) => { mockPosts.push(o); return mockReply; } }), { virtual: true });
jest.mock('N/encode', () => ({ Encoding: { UTF_8: 'UTF_8', BASE_64: 'BASE_64' } }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });

const jira = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_jira');

beforeEach(() => { mockPosts.length = 0; mockReply.code = 201; });

test('posts wiki markup to the issue and returns the real comment id and link', () => {
    const out = jira.postComment('bzn-857', '  🏭 Test Data Factory — generated 2 records\n*NetSuite*  ');
    expect(mockPosts[0].url).toBe(jira.SITE + '/rest/api/2/issue/BZN-857/comment');
    expect(mockPosts[0].headers).toMatchObject({ 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(JSON.parse(mockPosts[0].body)).toEqual({ body: '🏭 Test Data Factory — generated 2 records\n*NetSuite*' });
    expect(out).toEqual({ id: '10234', created: '2026-12-09T13:30:00.000-0800', url: jira.SITE + '/browse/BZN-857?focusedCommentId=10234#comment-10234' });
});

test('a token that cannot comment says so; other failures show the HTTP code', () => {
    mockReply.code = 403;
    expect(() => jira.postComment('BZN-857', 'x')).toThrow(/cannot comment on BZN-857 \(HTTP 403\)/);
    mockReply.code = 500;
    try { jira.postComment('BZN-857', 'x'); } catch (e) { expect(e.name).toBe('TDA_JIRA_HTTP_500'); }
});

test('bad key and empty comment are refused before calling Jira', () => {
    expect(() => jira.postComment('nope', 'x')).toThrow('Enter a Jira key like BZN-852.');
    expect(() => jira.postComment('BZN-857', '   ')).toThrow('The comment is empty.');
    expect(mockPosts).toHaveLength(0);
});
