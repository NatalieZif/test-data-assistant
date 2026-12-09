/**
 * The Test Data Factory page, served the way the Suitelet serves it (tool scripts inlined, URL filled in),
 * running in jsdom against a fake Suitelet. Checks the live add-on replaces the demo for the NetSuite flow.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const DIR = path.join(__dirname, '../src/FileCabinet/SuiteScripts/TestDataAssistant');
const servePage = () => fs.readFileSync(path.join(DIR, 'tda_factory_page.html'), 'utf8')
    .replace(/\{\{TDA_INCLUDE:([\w.-]+\.js)\}\}/g, (m, name) => fs.readFileSync(path.join(DIR, name), 'utf8'))
    .replace(/\{\{TDA_SUITELET_URL\}\}/g, '/app/site/hosting/scriptlet.nl?script=1&deploy=1');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (check, what) => {
    for (let i = 0; i < 100; i++) { if (check()) return; await sleep(20); }
    throw new Error('Timed out waiting for ' + what);
};

/** Open the page at a hash; suitelet(body) answers each POST like the real Suitelet */
const open = (hash, suitelet) => {
    const calls = [];
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => errors.push(e.message + (e.detail ? ': ' + (e.detail.message || e.detail) : '')));
    vc.on('error', (...a) => errors.push(a.join(' ')));
    const dom = new JSDOM(servePage(), {
        runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
        url: 'https://sb2.example.com/app/site/hosting/scriptlet.nl?script=1&deploy=1' + hash,
        beforeParse(w) {
            w.scrollTo = () => {};
            w.fetch = (u, o) => {
                const body = JSON.parse(o.body);
                calls.push(body);
                return Promise.resolve().then(() => suitelet(body)).then((j) => ({ ok: true, json: () => Promise.resolve(j) }));
            };
        }
    });
    return { w: dom.window, d: dom.window.document, calls, errors, close: () => dom.window.close() };
};

const ticket = { key: 'BZN-852', summary: 'Ship one deal to three schools', type: 'Story', status: 'In Progress',
    acItems: [{ title: 'Closed Won deal makes a DSO and BSO', points: [] }, { title: '3 schools make 3 FSOs', points: ['same BSO'] }, { title: 'Works for all customers', points: [] }] };
const scenario = (name, n, acs) => ({
    name, covers_acs: acs, summary: name, customer_id: 4166836, converted_address_id: 1, memo: 'TDA', start_date: '2026-07-01', end_date: '2029-06-30', multi_year: false,
    lines: [{ item_id: 6399, quantity: 12, rate: 100, term_months: 0 }, { item_id: 1356, quantity: 25, rate: 54, term_months: 36 }],
    site_opps: Array.from({ length: n }, (x, i) => ({ label: 'School ' + (i + 1), delivery_contact: 'C' + i, lines: [{ item_id: 6399, quantity: 4 }] }))
});
const plan = {
    status: 'plan', sessionId: '9', text: 'Two set-ups.',
    scenarios: [scenario('DSO and BSO only', 0, [1]), scenario('Three schools', 3, [2])],
    acReview: [{ ac: 'a1', verdict: 'build', note: 'x' }, { ac: 'a2', verdict: 'build', note: 'y' }, { ac: 'a3', verdict: 'flag', note: 'Too vague: which customers?' }],
    items: { 6399: { itemid: '9781640890008', displayname: 'DIBELS Kit K' }, 1356: { itemid: 'SUP00065', displayname: 'Reading License' } }
};
const run = (scenarioName, stage, open, extra) => Object.assign({
    scenario: scenarioName, stage, open, message: stage === 'done' ? 'DSO and BSO created.' : '1 of 3 FSOs created; waiting for the FSO script.',
    oppId: 1, dsoId: 2, bsoId: 3, plannedSiteOpps: 0,
    documents: [{ type: 'Main Opportunity', tranid: 'TDA 20261209-101010-A', id: 1, url: '/opp/1' }, { type: 'Deal Sales Order (DSO)', tranid: 'SO1', id: 2, url: '/so/2' }, { type: 'Blanket Sales Order (BSO)', tranid: 'BSO1', id: 3, url: '/bso/3' }]
}, extra);
const listed = [{ sessionId: '7', ticket: 'BZN-852', title: 'Ship one deal', stage: 'created', runs: [{ stage: 'waiting_fso', open: true }] },
    { sessionId: '9', ticket: 'BZN-852', title: 'DSO and BSO only + Three schools', stage: 'created', runs: [{ stage: 'waiting_fso', open: true }] }];
const base = (body) => (body.action === 'list_requests' ? { requests: listed } : body.action === 'load_ticket' ? ticket : { error: 'TDA_UNEXPECTED: ' + body.action });

let page;
afterEach(() => {
    const errors = page ? page.errors : [];
    if (page) page.close();
    page = null;
    expect(errors).toEqual([]); // no script errors anywhere on the page
});

test('sidebar shows requests from NetSuite (not the demo ones in the browser)', async () => {
    page = open('#home', base);
    const side = page.d.getElementById('sidebar');
    await waitFor(() => side.textContent.includes('#7'), 'the request in the sidebar');
    expect(side.textContent).toContain('BZN-852');
    expect(side.textContent).toContain('Building');
    expect(side.querySelector('a.side-req').getAttribute('href')).toBe('#detail?id=7');
    expect(side.textContent).not.toContain('UAT-882'); // demo seed data
});

test('My requests: the sidebar asks NetSuite for only mine, and remembers the choice', async () => {
    const mineList = [{ sessionId: '9', ticket: 'BZN-852', title: 'Only mine', stage: 'plan', runs: [] }];
    page = open('#home', (b) => (b.action === 'list_requests' && b.mine ? { requests: mineList } : base(b)));
    const { d, w, calls } = page;
    const side = d.getElementById('sidebar');
    await waitFor(() => side.textContent.includes('#7'), 'everyone\'s requests');
    expect(side.querySelector('[data-side-filter="all"]').classList.contains('on')).toBe(true);
    side.querySelector('[data-side-filter="mine"]').click();
    await waitFor(() => side.textContent.includes('Only mine'), 'my requests');
    expect(side.textContent).not.toContain('#7');
    expect(calls.filter((c) => c.action === 'list_requests').pop()).toMatchObject({ mine: true });
    expect(side.querySelector('[data-side-filter="mine"]').classList.contains('on')).toBe(true);
    expect(w.localStorage.getItem('tdaSideMine')).toBe('1');
    side.querySelector('[data-side-filter="all"]').click();
    await waitFor(() => side.textContent.includes('#7'), 'everyone\'s requests again');
    expect(w.localStorage.getItem('tdaSideMine')).toBe('0');
});

test('Archive: every sidebar pill has it (not only done); it archives in NetSuite, not the browser, and Undo restores', async () => {
    const archived = {};
    page = open('#home', (b) => {
        if (b.action === 'archive_request') { archived[b.sessionId] = b.archived; return { sessionId: b.sessionId, archived: b.archived }; }
        if (b.action === 'list_requests') return { requests: listed.map((r) => Object.assign({}, r, { archived: !!archived[r.sessionId] })) };
        return base(b);
    });
    const { d, w, calls } = page;
    const side = d.getElementById('sidebar');
    await waitFor(() => side.textContent.includes('#7'), 'the requests');
    const rowFor = (id) => [...side.querySelectorAll('a.side-req')].find((a) => a.textContent.includes('#' + id));
    expect(rowFor('7').textContent).toContain('Building'); // still building, and still archivable
    expect(side.querySelectorAll('.side-archive')).toHaveLength(2);
    rowFor('7').querySelector('.side-archive').click();
    await waitFor(() => !side.textContent.includes('#7'), 'request 7 to leave the sidebar');
    expect(calls.filter((c) => c.action === 'archive_request')).toEqual([{ action: 'archive_request', sessionId: '7', archived: true }]);
    expect(w.localStorage.getItem('tdf.archived.v1')).toBeNull(); // nothing kept in the browser
    await waitFor(() => calls.filter((c) => c.action === 'list_requests').length >= 2, 'the list to refresh');
    expect(side.textContent).not.toContain('#7'); // NetSuite now says archived
    d.querySelector('#archiveToast button').click(); // Undo
    await waitFor(() => side.textContent.includes('#7'), 'request 7 back');
    expect(calls.filter((c) => c.action === 'archive_request').pop()).toEqual({ action: 'archive_request', sessionId: '7', archived: false });
});

test('a request archived in NetSuite is hidden from the sidebar for everyone; a failed archive puts it back and says why', async () => {
    page = open('#home', (b) => {
        if (b.action === 'archive_request') return { error: 'TDA_NO_REQUEST: Request 9 was not found.' };
        if (b.action === 'list_requests') return { requests: [Object.assign({}, listed[0], { archived: true }), listed[1]] };
        return base(b);
    });
    const { d } = page;
    const side = d.getElementById('sidebar');
    await waitFor(() => side.textContent.includes('#9'), 'the requests');
    expect(side.textContent).not.toContain('#7');
    side.querySelector('.side-archive').click();
    await waitFor(() => d.getElementById('archiveToast').textContent.includes('Could not archive request #9'), 'the error');
    expect(side.textContent).toContain('#9');
});

test('top-right avatar: the signed-in NetSuite user\'s initials, kept on every page change', async () => {
    page = open('#home', base);
    const { d, w } = page;
    const avatar = () => d.querySelector('#topbar .user');
    expect(avatar().textContent).toBe('SF'); // no user info: the page default stays
    w.TDA_USER = { id: 42, name: 'Gracie Fogarty', email: 'tester@example.com', initials: 'GF' };
    w.location.hash = '#library';
    await waitFor(() => avatar() && avatar().textContent === 'GF', 'the user\'s initials');
    expect(avatar().title).toBe('Gracie Fogarty · tester@example.com');
    w.location.hash = '#new';
    await waitFor(() => d.querySelector('#topbar a[href="#new"]').getAttribute('style'), 'the New Request tab');
    expect(avatar().textContent).toBe('GF');
});

test('sidebar rows: the whole name, then status and when it was made, so requests on one ticket are told apart', async () => {
    const pad = (n) => String(n).padStart(2, '0');
    const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00';
    const now = new Date(); now.setHours(12, 31, 0, 0);
    const yday = new Date(now.getTime() - 86400000); yday.setHours(15, 5);
    const older = new Date(2026, 11, 1, 9, 0);
    const list = [
        { sessionId: '13', ticket: 'BZN-852', title: '3 schools, licenses on the deal only', stage: 'created', created: iso(now), runs: [{ stage: 'waiting_fso', open: true }] },
        { sessionId: '12', ticket: 'BZN-852', title: '3 schools, licenses on the deal only', stage: 'plan', created: iso(yday), runs: [] },
        { sessionId: '5', ticket: 'BZN-852', title: '3 schools, licenses', stage: 'created', created: iso(older), runs: [{ stage: 'done', open: false }] }
    ];
    page = open('#home', (b) => (b.action === 'list_requests' ? { requests: list } : base(b)));
    const side = page.d.getElementById('sidebar');
    await waitFor(() => side.textContent.includes('#13'), 'the requests');
    const rows = [...side.querySelectorAll('a.side-req')];
    expect(rows.map((r) => r.querySelector('.tda-side-name').textContent)).toEqual(['3 schools, licenses on the deal only', '3 schools, licenses on the deal only', '3 schools, licenses']);
    expect(rows.map((r) => r.querySelector('.tda-side-when').textContent)).toEqual(['12:31 PM', 'Yesterday', 'Dec 1']);
    expect(rows[1].querySelector('.tda-side-when').title).toMatch(/, 3:05 PM$/); // full date and time on hover
    expect(rows[0].querySelector('.tda-side-meta .side-archive')).not.toBeNull(); // Archive still sits on the pill
});

test('results hero: "User Story BZN-852 · Request #9", and the request name under the title as Building:, then Built:', async () => {
    let done = false;
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', done ? 'done' : 'waiting_fso', !done)] } : base(b)));
    const { d } = page;
    await waitFor(() => !d.getElementById('heroStory').hidden, 'the story line');
    expect(d.getElementById('heroStory').textContent).toBe('User Story BZN-852 · Request #9');
    await waitFor(() => !d.getElementById('tdaHeroWhat').hidden, 'the name line');
    expect(d.getElementById('tdaHeroWhat').textContent).toBe('Building: DSO and BSO only + Three schools');
    done = true;
    page.w.location.hash = '#home'; page.w.location.hash = '#results?id=9';
    await waitFor(() => d.getElementById('heroTitle').textContent === 'All records created' && d.getElementById('tdaHeroWhat').textContent.startsWith('Built:'), 'the finished hero');
    expect(d.getElementById('tdaHeroWhat').textContent).toBe('Built: DSO and BSO only + Three schools');
});

describe('Request library', () => {
    const lib = [
        { sessionId: '13', ticket: 'BZN-852', title: 'Three schools', stage: 'created', created: '2026-12-09T12:31:00', owner: 'Gracie', runs: [{ stage: 'waiting_fso', open: true }] },
        { sessionId: '12', ticket: 'BZN-1000', title: 'Big ticket', stage: 'plan', created: '2026-12-09T09:00:00', owner: 'Natalie', runs: [] },
        { sessionId: '11', ticket: '', title: 'Ad hoc', stage: 'created', created: '2026-12-08T10:00:00', owner: 'Gracie', runs: [{ stage: 'done', open: false }] },
        { sessionId: '5', ticket: 'BZN-854', title: 'PO', stage: 'created', created: '2026-12-07T10:00:00', owner: 'Millie', runs: [{ stage: 'error', open: false }] }
    ];
    const order = (d) => [...d.querySelectorAll('#libraryList .library-table .library-row:not(.head) .title + .sub')].map((x) => x.textContent.split(' ')[0]);
    const openLib = () => {
        page = open('#library', (b) => (b.action === 'list_requests' ? { requests: b.mine ? lib.filter((r) => r.owner === 'Gracie') : lib } : base(b)));
        return page;
    };
    const sortBy = (d, key) => d.querySelector('#libraryList [data-sort="' + key + '"]').click();

    test('newest first by default; Jira, Status and Created sort, and a second click reverses', async () => {
        const { d } = openLib();
        await waitFor(() => order(d).length === 4, 'the library');
        expect(order(d)).toEqual(['#13', '#12', '#11', '#5']);
        expect(d.querySelector('[data-sort="created"]').textContent).toContain('▼');
        sortBy(d, 'jira');
        expect(order(d)).toEqual(['#13', '#5', '#12', '#11']); // BZN-852, BZN-854, BZN-1000 (number order), ad-hoc last
        sortBy(d, 'jira');
        expect(order(d)).toEqual(['#12', '#5', '#13', '#11']); // reversed; ad-hoc still last
        sortBy(d, 'status');
        expect(order(d)).toEqual(['#5', '#13', '#12', '#11']); // Needs attention, Building, Plan ready, Done
        expect(d.querySelector('[data-sort="status"]').textContent).toContain('▲');
        sortBy(d, 'created');
        expect(order(d)).toEqual(['#13', '#12', '#11', '#5']);
        sortBy(d, 'created');
        expect(order(d)).toEqual(['#5', '#11', '#12', '#13']); // oldest first
    });

    test('My requests asks NetSuite for only mine, keeps the sort, and is remembered', async () => {
        const { d, w, calls } = openLib();
        await waitFor(() => order(d).length === 4, 'the library');
        sortBy(d, 'jira');
        d.querySelector('#tdaLibFilter [data-lib-filter="mine"]').click();
        await waitFor(() => order(d).length === 2, 'my requests');
        expect(order(d)).toEqual(['#13', '#11']);
        expect(calls.filter((c) => c.action === 'list_requests').pop()).toMatchObject({ mine: true });
        expect(d.querySelector('#tdaLibFilter [data-lib-filter="mine"]').className).toBe('on');
        expect(w.localStorage.getItem('tdaLibMine')).toBe('1');
        d.getElementById('searchBox').value = 'ad hoc';
        d.getElementById('searchBox').dispatchEvent(new w.Event('input'));
        expect(order(d)).toEqual(['#11']);
    });
});

describe('Post to Jira', () => {
    const doneList = [{ sessionId: '21', ticket: 'BZN-857', title: 'Contact on MB_Test_Account', stage: 'created', owner: 'Gracie Fogarty', created: '2026-12-09T12:00:00', runs: [{ stage: 'done', open: false }] }];
    const suitelet = (posted, fail) => (b) => {
        if (b.action === 'list_requests') return { requests: doneList };
        if (b.action === 'status') return { runs: [run('Contact', 'done', false)] };
        if (b.action === 'get_request') return { sessionId: '21', ticket: 'BZN-857', runs: [{ runId: 1 }], jiraComments: posted ? [posted] : [] };
        if (b.action === 'post_jira_comment') return fail ? { error: 'TDA_JIRA_NO_PERMISSION: cannot comment' } : { ticket: 'BZN-857', comment: { id: '10234', url: 'https://jira/browse/BZN-857?focusedCommentId=10234#comment-10234', body: b.body, postedAt: '2026-12-09T13:30:00Z', by: 'Gracie Fogarty' } };
        return base(b);
    };

    test('a finished request previews Millie\'s comment with NetSuite and linked Salesforce records, and posts only on click', async () => {
        page = open('#results?id=21', suitelet());
        const { d, calls } = page;
        await waitFor(() => d.querySelector('#jiraCard [data-post-jira]'), 'the Post to Jira button');
        const card = d.getElementById('jiraCard');
        expect(card.querySelector('[data-post-jira]').textContent).toBe('Post to BZN-857');
        const preview = card.querySelector('.jira-comment-body').textContent;
        expect(preview).toContain('🏭 Test Data Factory — generated 5 records for UAT'); // 3 NetSuite + 2 linked Salesforce
        expect(preview).toContain('Request: #21');
        expect(preview).toContain('By: Gracie Fogarty');
        expect(preview).toContain('NetSuite');
        expect(preview).toContain('Main Opportunity: TDA 20261209-101010-A');
        expect(preview).toContain('Salesforce');
        expect(preview).toContain('Contact: Marina Borges (linked)');
        expect(preview).toContain('Account: MB_Test_Account (linked) — 001Ei000029gA6VIAU'); // underscores inside a name are not italics
        expect([...card.querySelectorAll('.jira-comment-body em')].map((e) => e.textContent)).toEqual(['Internal ID 1', 'Internal ID 2', 'Internal ID 3', '(linked)', '001Ei000029gA6VIAU', '(linked)', '003Ei00002bt2pFIAQ']);
        expect([...card.querySelectorAll('.jira-comment-body strong')].map((e) => e.textContent)).toEqual(['NetSuite', 'Salesforce']);
        expect(calls.filter((c) => c.action === 'post_jira_comment')).toHaveLength(0); // nothing posted yet
        card.querySelector('[data-post-jira]').click();
        await waitFor(() => card.textContent.includes('Posted to Jira'), 'the posted card');
        const sent = calls.find((c) => c.action === 'post_jira_comment');
        expect(sent.sessionId).toBe('21');
        expect(sent.body).toContain('• Main Opportunity: [TDA 20261209-101010-A|https://sb2.example.com/opp/1] — _Internal ID 1_');
        expect(sent.body).toContain('• Contact: [Marina Borges|https://amplify--staging.sandbox.lightning.force.com/lightning/r/Contact/003Ei00002bt2pFIAQ/view] _(linked)_');
        expect(card.querySelector('.jira-comment-link').getAttribute('href')).toBe('https://jira/browse/BZN-857?focusedCommentId=10234#comment-10234');
        expect(card.textContent).toContain('posted by Gracie Fogarty');
    });

    test('a failed post says why and leaves the button to try again', async () => {
        page = open('#results?id=21', suitelet(null, true));
        const { d } = page;
        await waitFor(() => d.querySelector('#jiraCard [data-post-jira]'), 'the Post to Jira button');
        d.querySelector('#jiraCard [data-post-jira]').click();
        await waitFor(() => d.querySelector('#jiraCard .tda-jira-msg.err'), 'the error');
        expect(d.querySelector('#jiraCard .tda-jira-msg').textContent).toBe('Not posted: TDA_JIRA_NO_PERMISSION: cannot comment');
        expect(d.querySelector('#jiraCard [data-post-jira]').disabled).toBe(false);
    });

    test('the request page shows a comment that was already posted, with no second button', async () => {
        page = open('#detail?id=21', suitelet({ id: '10234', url: 'https://jira/c/10234', body: '🏭 Test Data Factory — generated 5 records for UAT', postedAt: '2026-12-09T13:30:00Z', by: 'Gracie Fogarty' }));
        const { d } = page;
        await waitFor(() => d.querySelector('#tdaJiraDetail .jira-comment-link'), 'the posted comment');
        expect(d.querySelector('#tdaJiraDetail .jira-comment-link').getAttribute('href')).toBe('https://jira/c/10234');
        expect(d.querySelector('#tdaJiraDetail [data-post-jira]')).toBeNull();
    });
});

test('ticket -> Claude plan with scenarios -> create', async () => {
    page = open('#analyze?jira=BZN-852', (b) => {
        if (b.action === 'ask') return { sessionId: '9', status: 'working', text: 'Looking up items' };
        if (b.action === 'continue') return plan;
        if (b.action === 'create') return { sessionId: '9', runs: [] };
        return base(b);
    });
    const { d, calls } = page;
    await waitFor(() => d.getElementById('analysisPanel').style.display === '', 'the analysis panel');
    const ask = calls.find((c) => c.action === 'ask');
    expect(ask).toMatchObject({ ticket: 'BZN-852' });
    expect(ask.text).toContain('2. 3 schools make 3 FSOs\n   - same BSO');
    expect(d.getElementById('jTitle').textContent).toBe('Ship one deal to three schools');
    expect(d.querySelectorAll('#acList .ac')).toHaveLength(3);
    expect(d.getElementById('acList').textContent).toContain('Too vague: which customers?');
    const titles = [...d.querySelectorAll('#tdaScenarios .scenario-card')].map((c) => c.querySelector('.scenario-icon').textContent + '. ' + c.querySelector('.scenario-title').textContent);
    expect(titles).toEqual(['A. DSO and BSO only', 'B. Three schools']);
    expect([...d.querySelectorAll('#tdaScenarios .scenario-card')[1].querySelectorAll('.scenario-node')].map((n) => n.textContent)).toEqual(['Main Opp', 'DSO', 'BSO', '3 Site Opps', '3 FSOs']);
    expect(d.getElementById('tdaScenarios').textContent).toContain('School 3');
    expect(d.getElementById('cartTotal').textContent).toBe('12'); // (3) + (3 + 3 Site Opps + 3 FSOs)
    // the team's page: minion avatar, their chat header, small card lines, Super Minion wording
    expect(d.querySelector('#claudeChatAvatar svg')).not.toBeNull(); // the page's minion avatar
    expect(d.querySelector('.claude-chat-head').textContent).toContain('Super Minion'); // the team's wording is left alone
    expect(d.querySelector('#tdaScenarios .tda-scn-rows li')).not.toBeNull(); // items and Site Opps as rows in the team's card
    const so = d.querySelectorAll('#tdaScenarios .scenario-card')[1].querySelectorAll('li.tda-so');
    expect(so).toHaveLength(3); // each Site Opp: school + delivery contact + units, then one chip per item
    expect(so[0].querySelector('.tda-so-name').textContent).toBe('School 1');
    expect(so[0].querySelector('.tda-so-contact').textContent).toBe('Delivery: C0');
    expect(so[0].querySelector('.tda-so-head .tda-scn-meta').textContent).toBe('4 units');
    expect([...so[0].querySelectorAll('.tda-so-item')].map((c) => c.textContent)).toEqual(['DIBELS Kit K × 4']);
    expect(d.getElementById('claudeChatInput').placeholder).toBe('Answer Super Minion, or ask for a change…');
    expect(page.w.location.hash).toBe('#analyze?id=9&jira=BZN-852');
    const btn = d.getElementById('generateBtn');
    expect(btn.disabled).toBe(false);
    btn.click();
    await waitFor(() => page.w.location.hash === '#results?id=9', 'the results page');
    expect(calls.filter((c) => c.action === 'create')).toEqual([{ action: 'create', sessionId: '9' }]);
});

test('a Sample scenario shows its type and counts NetSuite\'s Site Opp and FSO in the cart', async () => {
    const sample = Object.assign(scenario('Sample order', 0, [1]), { transaction_type: 'Sample' });
    const pilot = Object.assign(scenario('Free Pilot, 2 schools', 2, [2]), { transaction_type: 'Free Pilot' });
    page = open('#analyze?jira=BZN-852', (b) => (b.action === 'ask' ? Object.assign({}, plan, { scenarios: [sample, pilot] }) : base(b)));
    const { d } = page;
    await waitFor(() => !d.getElementById('generateBtn').disabled, 'the plan');
    const cards = d.querySelectorAll('#tdaScenarios .scenario-card');
    expect(cards[0].querySelector('.pill-orange').textContent).toBe('Sample');
    expect([...cards[0].querySelectorAll('.scenario-node')].map((n) => n.textContent)).toEqual(['Main Opp', 'DSO', 'BSO', 'Site Opp (NetSuite)', 'FSO']);
    expect(cards[0].textContent).toContain('NetSuite makes the Site Opp from the BSO');
    expect(cards[1].querySelector('.pill-orange').textContent).toBe('Free Pilot');
    expect(d.getElementById('cartTotal').textContent).toBe('12'); // Sample 3 + 1 + 1, Free Pilot 3 + 2 + 2
});

test('purchase orders: a PO card after the scenarios, cart counts PO + receipt, AC text names the PO', async () => {
    const purchaseOrders = [{ name: 'BR Printers PO', covers_acs: [3], vendor_id: 2916, memo: 'TDA BZN-854 Dec 9', receive: true,
        lines: [{ item_id: 114581, quantity: 10, rate: 0.25, expected_receipt_date: '2027-01-19' }, { item_id: 95337, quantity: 25, rate: 0.034, expected_receipt_date: '2027-01-19' }] }];
    const items = Object.assign({}, plan.items, { 114581: { itemid: '114581', displayname: 'STEM Sticker GK' }, 95337: { itemid: '95337', displayname: 'Generic Wafer Seal' } });
    const review = [plan.acReview[0], plan.acReview[1], { ac: 'a3', verdict: 'build', note: 'PO' }];
    page = open('#analyze?jira=BZN-852', (b) => (b.action === 'ask' ? Object.assign({}, plan, { scenarios: [plan.scenarios[0]], purchaseOrders, items, acReview: review }) : base(b)));
    const { d } = page;
    await waitFor(() => !d.getElementById('generateBtn').disabled, 'the plan');
    const cards = d.querySelectorAll('#tdaScenarios .scenario-card');
    expect(cards).toHaveLength(2);
    expect(cards[1].querySelector('.scenario-icon').textContent + '. ' + cards[1].querySelector('.scenario-title').textContent).toBe('B. BR Printers PO');
    expect([...cards[1].querySelectorAll('.tda-scn-rows li')].map((li) => li.textContent)).toEqual(['STEM Sticker GKqty 10 · $0.25 · expected 2027-01-19', 'Generic Wafer Sealqty 25 · $0.034 · expected 2027-01-19']);
    expect([...cards[1].querySelectorAll('.scenario-node')].map((n) => n.textContent)).toEqual(['Purchase Order', 'Item Receipt']);
    expect(cards[1].textContent).toContain('received in full after it saves');
    expect(d.getElementById('cartTotal').textContent).toBe('5'); // scenario 3 + PO 1 + receipt 1
    expect(d.getElementById('acSub').textContent).toContain('planned 1 scenario and 1 purchase order.');
    expect(d.querySelector('[data-ac-id="AC3"]').textContent).toContain('Purchase order, 2 lines → received in full');
});

test('results: a PO run shows its PO and receipt steps and records', async () => {
    const poRun = { kind: 'po', scenario: 'BR Printers PO', stage: 'done', open: false, message: 'PO created and received.', poId: 7000, receiptId: 8000, plannedSiteOpps: 0,
        documents: [{ type: 'Purchase Order', tranid: '30400', id: 7000, url: '/po/7000' }, { type: 'Item Receipt', tranid: 'IR-1', id: 8000, url: '/ir/8000' }],
        checks: [{ check: 'PO approved (Pending Receipt)', pass: true }, { check: 'Every line received in full (35 of 35)', pass: true }] };
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [poRun] } : base(b)));
    const { d } = page;
    await waitFor(() => d.getElementById('heroTitle').textContent === 'All records created', 'the finished state');
    const res = d.getElementById('resultsBySystem').textContent;
    expect(res).toContain('✓ Purchase Order · ✓ Item Receipt');
    expect(res).toContain('30400');
    expect(res).toContain('Every line received in full (35 of 35)');
});

test('Claude asks a question; the answer goes back to Claude and the plan appears', async () => {
    page = open('#analyze?jira=BZN-852', (b) => {
        if (b.action === 'ask' && !b.sessionId) return { sessionId: '9', status: 'message', text: 'Which customer should I use?' };
        if (b.action === 'ask') return plan;
        return base(b);
    });
    const { d, w, calls } = page;
    await waitFor(() => d.getElementById('claudeChatLog').textContent.includes('Which customer'), 'the question');
    expect(d.getElementById('generateBtn').disabled).toBe(true);
    d.getElementById('claudeChatInput').value = 'Use 43746';
    d.getElementById('claudeChatForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await waitFor(() => !d.getElementById('generateBtn').disabled, 'the plan after the answer');
    expect(calls.filter((c) => c.action === 'ask')[1]).toEqual({ action: 'ask', sessionId: '9', text: 'Use 43746' });
    expect(d.getElementById('claudeChatLog').textContent).toContain('Use 43746');
});

test('Claude unavailable: the saved plan file is used, and the chat says so', async () => {
    page = open('#analyze?jira=BZN-852', (b) => {
        if (b.action === 'ask') return { error: 'TDA_CLAUDE_HTTP_529: overloaded' };
        if (b.action === 'load_plan') return Object.assign({}, plan, { sessionId: '11' });
        return base(b);
    });
    const { d, calls } = page;
    await waitFor(() => !d.getElementById('generateBtn').disabled, 'the saved plan');
    expect(calls.find((c) => c.action === 'load_plan')).toEqual({ action: 'load_plan', file: 'bzn-852-plan.json' });
    expect(d.getElementById('claudeChatLog').textContent).toContain('Super Minion could not plan this just now (TDA_CLAUDE_HTTP_529: overloaded)');
});

test('build status for a created request, opened straight from a link (page reload)', async () => {
    page = open('#results?id=9', (b) => (b.action === 'status'
        ? { runs: [run('DSO and BSO only', 'done', false), run('Three schools', 'waiting_fso', true, { plannedSiteOpps: 3, siteOpps: [{ id: 5 }, { id: 6 }, { id: 7 }], fsos: [{ id: 8 }] })] }
        : base(b)));
    const { d } = page;
    const res = () => d.getElementById('resultsBySystem');
    await waitFor(() => res() && res().textContent.includes('Three schools'), 'the records');
    // the page hides its build-status list, so progress shows with the records
    expect(res().textContent).toContain('✓ 3 Site Opportunities (3 of 3) · ⏳ 3 FSOs (1 of 3)');
    expect(res().textContent).toContain('TDA 20261209-101010-A');
    expect(res().querySelector('.sys-head-ns').textContent).toBe('NetSuite');
    expect(res().querySelectorAll('.result-card.sys-ns').length).toBe(6); // NetSuite tile style, not Salesforce
    expect(d.getElementById('heroStory').textContent).toContain('BZN-852'); // ticket link in the hero (request #9 from the list)
    expect(d.getElementById('buildStatus').style.display).toBe('');
    expect(d.getElementById('heroTitle').textContent).toBe('Building in NetSuite…');
    expect(d.getElementById('actionBar').style.display).toBe('none');
});

test('every run finished: success, request link, nothing simulated', async () => {
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', 'done', false), run('B', 'done', false)] } : base(b)));
    const { d } = page;
    await waitFor(() => d.getElementById('heroTitle').textContent === 'All records created', 'the finished state');
    expect(d.getElementById('heroPill').textContent).toBe('Completed');
    expect(d.getElementById('viewRequestBtn').getAttribute('href')).toBe('#detail?id=9');
    expect(d.getElementById('createdCount').textContent).toBe('6');
    expect(d.querySelector('.tda-sim-note')).toBeNull();
    expect(d.getElementById('buildStatus').style.display).toBe('none'); // step bar and minion hidden once done
});

test('a failed run shows as needing attention', async () => {
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', 'error', false, { message: 'BSO creation failed: x', bsoId: null })] } : base(b)));
    const { d } = page;
    await waitFor(() => d.getElementById('heroPill').textContent === 'Needs attention', 'the failed state');
    expect(d.getElementById('resultsBySystem').textContent).toContain('BSO creation failed: x');
});

test('AC map pills: Pass with the record count, Verify in NetSuite / Salesforce for ACs we check by hand', () => {
    page = open('#home', base);
    const host = page.d.createElement('div');
    host.innerHTML = page.w.renderAcCoverage([
        { code: 'AC1', text: 'Built', state: 'covered', groups: [{ title: '', records: [{ system: 'Netsuite', label: 'DSO', name: 'SO1', url: '/so/1' }] }] },
        { code: 'AC2', text: 'Checked by hand', state: 'check', verifyIn: 'NetSuite', note: 'Look at the BSO', groups: [] },
        { code: 'AC3', text: 'Checked in SF', state: 'check', verifyIn: 'Salesforce', note: 'Open the opp', groups: [] }
    ]);
    expect(host.textContent).not.toContain('We check it');
    const pills = [...host.querySelectorAll('.acmap-row')].map((r) => [r.querySelector('.pill').textContent, r.querySelector('.pill').className]);
    expect(pills).toEqual([['✓ Pass · 1 record', 'pill pill-good'], ['Verify in NetSuite', 'pill pill-ns'], ['Verify in Salesforce', 'pill pill-sf']]);
    expect(host.textContent).toContain('Look at the BSO');
});

test('results: the live page picks NetSuite or Salesforce for each AC to verify', async () => {
    const acReview = [{ ac: 'Deal makes a DSO', verdict: 'build', note: '' }, { ac: 'The order shows on the Salesforce opportunity', verdict: 'verify', note: 'Open it in staging' },
        { ac: 'BSO memo is right', verdict: 'verify', note: 'Look at the BSO' }];
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', 'done', false)], acReview } : base(b)));
    const { d } = page;
    await waitFor(() => d.querySelectorAll('.acmap-row').length === 3, 'the AC map');
    expect([...d.querySelectorAll('.acmap-row .pill')].map((p) => p.textContent)).toEqual(['✓ Pass · 3 records', 'Verify in Salesforce', 'Verify in NetSuite']);
});

test('results: verify ACs show Pass / Fail / Checking from the automatic checks, with the real values', async () => {
    const acReview = [
        { ac: 'DSO total matches the opp', verdict: 'verify', note: 'DSO total = Main Opp total' },
        { ac: 'BSO is physical only', verdict: 'verify', note: 'BSO has only the physical items' },
        { ac: 'Each FSO matches its Site Opp', verdict: 'verify', note: "Each FSO's items and quantities = its Site Opp" },
        { ac: 'Memo reads well', verdict: 'verify', note: 'Look at the memo' }
    ];
    const checks = [
        { key: 'dso_total', check: 'DSO total = Main Opp total', pass: true, pending: false, actual: 'DSO 5,720.00 · Main Opp 5,720.00' },
        { key: 'bso_physical', check: 'BSO has only the physical items', pass: false, pending: false, actual: 'Not physical: CKLAMasterBundleSH' },
        { key: 'fso_match', check: "Each FSO's items and quantities = its Site Opp", pass: false, pending: true, actual: '1 of 2 FSOs so far' }
    ];
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', 'done', false, { checks })], acReview } : base(b)));
    const { d } = page;
    await waitFor(() => d.querySelectorAll('.acmap-row').length === 4, 'the AC map');
    const rows = [...d.querySelectorAll('.acmap-row')];
    expect(rows.map((r) => r.querySelector('.pill').textContent)).toEqual(['✓ Pass · checked in NetSuite', '✗ Fail', 'Checking…', 'Verify in NetSuite']);
    expect(rows.map((r) => (r.querySelector('.acmap-result') || {}).textContent || '')).toEqual(['DSO 5,720.00 · Main Opp 5,720.00', 'Not physical: CKLAMasterBundleSH', '1 of 2 FSOs so far', '']);
    expect(rows[1].className).toContain('is-failed');
    expect(d.getElementById('resultsBySystem').textContent).toContain('Not physical: CKLAMasterBundleSH');
});

test('results: BZN-854 PO ACs: "Pending Receipt" uses the approval check, receiving uses the receipt check', async () => {
    const acReview = [
        { ac: 'The PO is saved in Pending Receipt.', verdict: 'verify', note: 'PO saved Approved -> Pending Receipt' },
        { ac: "When the PO is received, the received items' quantity on hand goes up by the received amount.", verdict: 'verify', note: 'PO received in full; on hand rises by received qty' }
    ];
    const checks = [
        { key: 'po_approved', check: 'PO approved (Pending Receipt)', pass: true, actual: 'Pending Receipt' },
        { key: 'po_received', check: 'Every line received in full (0 of 125)', pass: false, actual: 'Received 0 of 125 ordered' }
    ];
    page = open('#results?id=9', (b) => (b.action === 'status' ? { runs: [run('A', 'error', false, { checks })], acReview } : base(b)));
    const { d } = page;
    await waitFor(() => d.querySelectorAll('.acmap-row').length === 2, 'the AC map');
    const rows = [...d.querySelectorAll('.acmap-row')];
    expect(rows.map((r) => r.querySelector('.pill').textContent)).toEqual(['✓ Pass · checked in NetSuite', '✗ Fail']);
    expect(rows.map((r) => r.querySelector('.acmap-result').textContent)).toEqual(['Pending Receipt', 'Received 0 of 125 ordered']);
});

test('catalog and clone tabs say they are simulated', async () => {
    page = open('#new?mode=catalog', base);
    const { d } = page;
    await waitFor(() => d.querySelector('#tab-catalog .tda-sim-note'), 'the note');
    expect(d.querySelector('#tab-clone .tda-sim-note')).not.toBeNull();
    expect(d.getElementById('tab-jira').textContent).toContain('BZN-852');
});
