/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - connects the Test Data Factory page (tda_factory_page.html) to NetSuite: Jira read, Claude plan + chat, create, live progress, requests from NetSuite
 *  9 December 2026     Gracie Fogarty          Team page v2 (their styling, Super Minion wording): minion chat avatar, NetSuite record tiles with progress, ticket link in the hero, no email card
 *  9 December 2026     Gracie Fogarty          Sidebar All / My requests switch (remembered in the browser); "My requests" is filtered in NetSuite
 *  9 December 2026     Gracie Fogarty          BZN-856: Sample / Free Pilot pill on scenario cards; a Sample counts NetSuite's Site Opp and FSO in the cart
 *  9 December 2026     Gracie Fogarty          BZN-854: purchase order cards, cart lines, run steps and AC coverage
 *  9 December 2026     Gracie Fogarty          Plan page scenarios use the team's Scenarios-tab card (icon, badges, record pipeline, item and Site Opp rows)
 *  9 December 2026     Gracie Fogarty          Archive on every sidebar pill; archived comes from NetSuite (TDA Request inactive), not the browser
 *  9 December 2026     Gracie Fogarty          Top-right avatar shows the signed-in NetSuite user's initials (window.TDA_USER), not the demo's "SF"
 *  9 December 2026     Gracie Fogarty          Scenario Site Opps stacked: school + delivery contact + units, then one chip per item
 *  9 December 2026     Gracie Fogarty          AC map: checked-only ACs say Verify in NetSuite / Salesforce (from the AC and Super Minion's note)
 *  9 December 2026     Gracie Fogarty          Clearer names: two-line sidebar rows (name, then status + when made); results hero says Request #n and Building: <name>
 *  9 December 2026     Gracie Fogarty          Request library: sort by Jira, Status or Created; All / My requests filter
 *  9 December 2026     Gracie Fogarty          Post to Jira: Millie's comment (NetSuite + linked Salesforce records) previewed, posted on click, then shown as posted
 *  9 December 2026     Gracie Fogarty          Verify ACs matched to the automatic checks: Pass / Fail / Checking with the real values; Checks list shows the values
 *  9 December 2026     Gracie Fogarty          "Pending Receipt" / approved ACs match the PO approval check, not the receiving check
 *
 * Inlined after the page's own scripts ({{TDA_INCLUDE:tda_factory_live.js}}). Needs window.TDA (tda_page_api.js).
 * NetSuite-only scope: the Jira flow is live; the catalog and clone tabs stay simulated and say so.
 * Swaps the page's demo views for live ones and reuses its markup and CSS, so the look stays the team's.
 */
(function () {
    if (!window.TDA) return;
    var $ = function (id) { return document.getElementById(id); };
    var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var short = function (s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    var POLL_MS = 15000;
    var gen = { analyze: 0, results: 0, detail: 0 }; // a newer view call stops older polls
    var onView = function (view, id) { var r = currentRoute(); return r.view === view && (!id || r.params.get('id') === id); };
    var demo = { results: initFns.results, initNew: initFns.new };

    // ---- top-right avatar: the signed-in NetSuite user, set again each time the page redraws the top bar ----
    var pageTopbar = renderTopbar;
    function showUser() {
        var u = window.TDA_USER, el = document.querySelector('#topbar .user');
        if (!u || !u.initials || !el) return; // no user info: the page's default stays
        el.textContent = u.initials;
        el.title = u.name + (u.email ? ' · ' + u.email : '');
    }
    renderTopbar = function (key) { pageTopbar(key); showUser(); };
    showUser();

    // ---- requests from NetSuite (sidebar, library, prior tickets) ----
    var reqs = { list: null, at: 0, error: null };          // everyone's requests (library, prior tickets, lookups)
    var mineReqs = { list: null, at: 0, error: null };      // the sidebar's "Mine" view
    var sideMine = false;
    try { sideMine = localStorage.getItem('tdaSideMine') === '1'; } catch (e) { /* storage blocked: default to All */ }
    function loadRequests(force, mine) {
        var c = mine ? mineReqs : reqs;
        if (force) (mine ? reqs : mineReqs).at = 0; // a forced refresh makes the other list refresh on its next use too
        if (!force && c.list && Date.now() - c.at < 8000) return Promise.resolve(c.list);
        c.at = Date.now();
        return TDA.listRequests(50, mine).then(function (l) { c.list = l; c.error = null; noteArchived(l); return l; })
            .catch(function (e) { c.error = e.message; return c.list || []; });
    }
    // Archived = the TDA Request is inactive in NetSuite (shared by everyone); pending holds clicks NetSuite has not confirmed yet
    var archivedIds = {}, archivePending = {};
    function noteArchived(list) { (list || []).forEach(function (r) { if (!(r.sessionId in archivePending)) archivedIds[r.sessionId] = !!r.archived; }); }
    isArchived = function (id) { id = String(id); return id in archivePending ? archivePending[id] : archivedIds[id] === true; };
    archiveRequest = function (e, id, on) {
        if (e) { e.preventDefault(); e.stopPropagation(); }
        id = String(id);
        archivePending[id] = !!on;
        refreshRequestViews();
        showArchiveToast(id, on);
        TDA.archiveRequest(id, on).then(function () {
            archivedIds[id] = !!on;
            delete archivePending[id];
            return loadRequests(true, sideMine);
        }).catch(function (err) {
            delete archivePending[id];
            refreshRequestViews();
            var t = $('archiveToast');
            if (t) { t.textContent = 'Could not ' + (on ? 'archive' : 'restore') + ' request #' + id + ': ' + err.message; t.classList.add('show'); }
        }).then(function () { refreshRequestViews(); });
    };
    function reqHref(r) { return (r.runs && r.runs.length) || r.stage === 'creating' || r.stage === 'created' ? '#detail?id=' + r.sessionId : '#analyze?id=' + r.sessionId + '&jira=' + encodeURIComponent(r.ticket || ''); }
    function reqPill(r) { var st = TDA.requestStatus(r); var m = statusMeta(st.status); return '<span class="pill ' + m.cls + '">' + m.icon + ' ' + esc(st.label) + '</span>'; }
    /** "2026-12-09T12:31:05" -> { short: "12:31 PM" (today) / "Yesterday" / "Dec 8", full: "Dec 9, 12:31 PM" } */
    function whenText(created) {
        var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(created || ''));
        if (!m) return { short: '', full: '' };
        var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
        var day = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
        var diff = Math.round((day(new Date()) - day(d)) / 86400000);
        var time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        var date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        return { short: diff === 0 ? time : diff === 1 ? 'Yesterday' : date, full: date + ', ' + time };
    }
    function reqTitle(r) { return r.title || (r.ticket ? r.ticket + ' request' : 'Ad-hoc request'); }

    renderRequestSidebar = function (hostId, activeId) {
        var host = $(hostId);
        if (!host) return;
        var c = sideMine ? mineReqs : reqs;
        function draw(list) {
            var groups = {}, order = [];
            var active = (list || []).filter(function (r) { return !isArchived(r.sessionId); }); // archived ones live in the library
            active.forEach(function (r) { var k = r.ticket || 'Ad-hoc'; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(r); });
            host.innerHTML = '<button class="side-new" onclick="location.hash=\'#new\'">＋ New request</button>' +
                '<div class="side-heading-row"><h4>Recent requests</h4><a class="side-see-all" href="#library">See all →</a></div>' +
                '<div class="seg-system" role="tablist" aria-label="Whose requests" style="margin:0 6px 10px;padding:3px;gap:3px">' +
                [['all', 'All', !sideMine], ['mine', 'My requests', sideMine]].map(function (b) {
                    return '<button type="button" role="tab" data-side-filter="' + b[0] + '" aria-selected="' + b[2] + '" class="' + (b[2] ? 'on' : '') + '" style="padding:5px 12px;font-size:12px">' + b[1] + '</button>';
                }).join('') + '</div>' +
                order.map(function (k) {
                    var rows = groups[k].map(function (r) {
                        // two lines: the whole name (up to 2 lines), then status and when, so requests on one ticket are told apart
                        return '<a class="side-req tda-side-2 ' + (r.sessionId === activeId ? 'on' : '') + '" href="' + reqHref(r) + '"><span class="side-num">#' + esc(r.sessionId) + '</span>' +
                            '<span class="tda-side-body"><span class="side-lbl tda-side-name" title="' + esc(reqTitle(r)) + '">' + esc(reqTitle(r)) + '</span>' +
                            '<span class="tda-side-meta">' + sidebarPill(reqPill(r), r.sessionId, true) + '<span class="tda-side-when" title="' + esc(whenText(r.created).full) + '">' + esc(whenText(r.created).short) + '</span></span></span></a>';
                    });
                    var hasActive = groups[k].some(function (r) { return r.sessionId === activeId; });
                    return sidebarGroup(k === 'Ad-hoc' ? '__adhoc' : k, k, rows, hasActive);
                }).join('') +
                (list === null ? '<div class="side-empty">Loading requests…</div>' : (!active.length ? '<div class="side-empty">' +
                    (list.length ? 'No active requests.<br>Archived ones are under See all.' : (sideMine ? 'You have no requests yet.' : 'No requests yet.') + '<br>Create your first one.') + '</div>' : '')) +
                (c.error ? '<div class="side-empty">Could not load requests: ' + esc(c.error) + '</div>' : '');
            host.querySelectorAll('[data-side-filter]').forEach(function (b) {
                b.onclick = function () {
                    sideMine = b.getAttribute('data-side-filter') === 'mine';
                    try { localStorage.setItem('tdaSideMine', sideMine ? '1' : '0'); } catch (e) { /* not remembered */ }
                    renderRequestSidebar(hostId, activeId);
                };
            });
        }
        draw(c.list);
        loadRequests(false, sideMine).then(function (l) { if (host.isConnected && c === (sideMine ? mineReqs : reqs)) draw(l); });
    };
    setInterval(function () { loadRequests(true, sideMine).then(function () { renderRequestSidebar('sidebar', currentRoute().params.get('id')); }); }, 30000);

    renderPriorTicketsTile = function () {
        var host = $('priorTicketsCard');
        if (!host) return;
        loadRequests().then(function (list) {
            var withTicket = list.filter(function (r) { return r.ticket && !isArchived(r.sessionId); }).slice(0, 6);
            host.innerHTML = withTicket.length ? '<div class="prior-tickets-head"><h4>Pick up where you left off</h4><a href="#library">See all →</a></div><div class="prior-tickets-row">' +
                withTicket.map(function (r) {
                    return '<a class="prior-ticket-chip" href="' + reqHref(r) + '"><span class="prior-ticket-key">' + esc(r.ticket) + '</span><span class="prior-ticket-title" title="' + esc(reqTitle(r)) + '">' + esc(reqTitle(r)) + '</span>' +
                        '<span class="prior-ticket-meta">' + (r.runs || []).length + ' scenario' + ((r.runs || []).length === 1 ? '' : 's') + ' · ' + esc(TDA.requestStatus(r).label) + '</span></a>';
                }).join('') + '</div>' : '<div class="prior-tickets-empty">No ticket-based requests yet. Enter a Jira ticket above to start.</div>';
        });
    };

    // ---- New request: Jira is live; catalog and clone are still the demo ----
    initFns.new = function (params) {
        demo.initNew(params);
        ['tab-catalog', 'tab-clone'].forEach(function (id) {
            var tab = $(id);
            if (tab && !tab.querySelector('.tda-sim-note')) {
                tab.insertAdjacentHTML('afterbegin', '<div class="running-banner tda-sim-note" style="margin-bottom:16px"><div>🚧</div><div><strong>Simulated for now.</strong>' +
                    '<div class="card-sub" style="margin-top:4px">Only the Jira flow builds real records (NetSuite). This tab shows what it will do; nothing is created.</div></div></div>');
            }
        });
        var tab = $('tab-jira'), sample = tab && tab.querySelector('[data-sample]');
        if (sample && !tab.dataset.tdaLive) {
            tab.dataset.tdaLive = '1';
            sample.parentNode.innerHTML = 'Try: <a href="#" data-sample="BZN-852">BZN-852</a>';
            $('jiraInput').placeholder = 'e.g. BZN-852';
            wireJiraTab();
        }
    };
    var heroInput = $('heroTicketInput');
    if (heroInput) heroInput.placeholder = 'Jira ticket (e.g. BZN-852) — optional';

    // ---- Analyze: Jira read -> Claude plan (with chat) -> create ----
    initFns.analyze = function (params) {
        analyzeRunId = (analyzeRunId || 0) + 1; // stops the demo analysis timer
        var my = ++gen.analyze;
        var alive = function () { return my === gen.analyze && onView('analyze'); };
        var avatar = $('claudeChatAvatar');
        if (avatar && !avatar.innerHTML && typeof MINION_LOGO_SVG !== 'undefined') avatar.innerHTML = MINION_LOGO_SVG;
        var key = String(params.get('jira') || '').trim().toUpperCase();
        var st = { sid: params.get('id'), ticket: null, plan: null, busy: false };

        $('loadingPanel').style.display = '';
        $('analysisPanel').style.display = 'none';
        $('crumbKey').textContent = key || 'Request';
        showAnalyzing(key || 'your request');
        var read = $('anStepRead'), rec = $('anStepRecommend');
        read.textContent = 'Reading Jira';
        rec.textContent = 'Planning with Super Minion';

        function stepDone(el, text) { el.className = 'progress-step done'; el.textContent = '✓ ' + text; }
        function stop(title, sub, bubble) { if (alive()) showComingSoon(title, sub, bubble || 'Uh oh'); rec.className = 'progress-step'; rec.textContent = 'No plan yet'; }
        function setId() { if (st.sid && !params.get('id')) history.replaceState(null, '', '#analyze?id=' + st.sid + '&jira=' + encodeURIComponent(key)); }
        function onStep(r) {
            if (!alive() || r.status !== 'working') return;
            var msg = r.text ? short(r.text, 160) : 'Super Minion is looking up customers, items and addresses…';
            if ($('analysisPanel').style.display === 'none') $('anSub').textContent = msg;
            else typing(msg);
        }
        function readTicket() {
            if (!key) return Promise.resolve(null);
            return TDA.readTicket(key).then(function (t) { return t; }, function (e) { return { key: key, summary: '', acItems: [], acceptanceCriteria: [], readError: e.message }; });
        }

        function start() {
            if (!key) { stop('No ticket entered', 'Enter a Jira ticket number to get started.', 'Which ticket?'); return; }
            return readTicket().then(function (t) {
                if (!alive()) return;
                st.ticket = t;
                if (t.readError) { stop(key + ' could not be read', t.readError); return; }
                stepDone(read, 'Read ' + (t.acItems || []).length + ' acceptance criteria');
                rec.className = 'progress-step active';
                $('anSub').textContent = 'Super Minion is reading ' + key + ' and planning the test data…';
                return TDA.planTicket(t, function (r) { st.sid = r.sessionId; setId(); onStep(r); })
                    .then(function (r) { if (alive()) { st.sid = r.sessionId; setId(); show(r); } })
                    .catch(function (e) { return planFileFallback(e); });
            });
        }
        /** Claude unavailable: use the saved plan file if there is one, and say so */
        function planFileFallback(err) {
            return TDA.loadPlanFile(key).then(function (r) {
                if (!alive()) return;
                st.sid = r.sessionId; setId();
                show(r);
                chat('claude', 'Super Minion could not plan this just now (' + err.message + '). This is the saved plan for ' + key + '.');
            }, function () { stop('Super Minion could not plan ' + key, err.message); });
        }
        function reopen(g) {
            if (!alive()) return;
            if (g.stage === 'creating' || g.stage === 'created' || (g.runs || []).length) { location.hash = '#detail?id=' + g.sessionId; return; }
            key = key || g.ticket || '';
            $('crumbKey').textContent = key || 'Request';
            return readTicket().then(function (t) {
                if (!alive()) return;
                st.ticket = t || { key: key, summary: g.title, acItems: [], acceptanceCriteria: g.acceptanceCriteria || [] };
                stepDone(read, 'Read ' + key);
                if (g.plan) { show(g); history2(g.chat); return; }
                // planning: Claude asked a question (last message is Claude's) or was cut off mid-step
                var last = (g.chat || [])[(g.chat || []).length - 1];
                if (last && last.role === 'assistant') { show({ status: 'message', text: '' }); history2(g.chat); return; }
                rec.className = 'progress-step active';
                $('anSub').textContent = 'Picking up where Super Minion left off…';
                return TDA.resumeClaude(st.sid, onStep).then(function (r) { if (alive()) { show(r); history2(g.chat); } })
                    .catch(function (e) { stop('Super Minion could not finish this plan', e.message); });
            });
        }

        // ---- analysis panel ----
        function show(r) {
            if (!alive()) return;
            $('loadingPanel').style.display = 'none';
            $('analysisPanel').style.display = '';
            var t = st.ticket || { key: key };
            $('jKey').textContent = t.key || key;
            $('jTitle').textContent = t.summary || (r.planSource && r.planSource.ticketSummary) || '';
            $('jSimNote').innerHTML = '';
            $('priorComments').innerHTML = '';
            $('claudeChatForm').hidden = false;
            $('claudeChatInput').placeholder = 'Answer Super Minion, or ask for a change…';
            if (r.status === 'plan') renderPlan(r);
            else { renderWaiting(); }
            if (r.status === 'message' && r.text) chat('claude', r.text);
            else if (r.status === 'plan' && r.text) chat('claude', r.text);
            else if (r.status === 'plan' && !r.text && !$('claudeChatLog').children.length) chat('claude', 'Here is my plan. Tell me if you want anything changed, or create it.');
            wireChat();
        }
        function acItems() {
            var t = st.ticket || {};
            return (t.acItems && t.acItems.length) ? t.acItems.map(function (a) { return a.title + (a.points && a.points.length ? ': ' + a.points.join(' ') : ''); }) : (t.acceptanceCriteria || []);
        }
        function renderWaiting() {
            st.plan = null;
            var acs = acItems();
            $('acSub').textContent = acs.length ? 'Super Minion needs an answer before it can plan these.' : 'Super Minion needs an answer before it can plan.';
            $('acList').innerHTML = acs.map(function (a, i) {
                return '<div class="ac-block ac pending" data-ac-id="AC' + (i + 1) + '"><div class="ac-row-wrap"><label class="ac-row"><span class="cb yes">' + CHECK_SVG + '</span>' +
                    '<div class="ac-content t"><div class="ac-headline"><b class="ac-code">AC' + (i + 1) + '.</b> <span class="ac-text">' + esc(a) + '</span></div></div></label></div></div>';
            }).join('');
            scenarioCards(null);
            $('cartList').innerHTML = '<li style="color:var(--muted);font-style:italic;">Waiting for Super Minion’s plan.</li>';
            $('cartTotal').textContent = '0';
            $('generateBtn').disabled = true;
        }
        function scenarioLine(s) {
            if (s.kind === 'po') return 'Purchase order, ' + (s.lines || []).length + ' line' + ((s.lines || []).length === 1 ? '' : 's') + (s.receive ? ' → received in full' : ' (not received)');
            if (s.transaction_type === 'Sample') return 'Main Opp → DSO + BSO → NetSuite\'s Sample Site Opp → 1 FSO';
            var n = (s.site_opps || []).length;
            return 'Main Opp → DSO + BSO' + (n ? ', ' + n + ' Site Opp' + (n === 1 ? '' : 's') + ' → ' + n + ' FSO' + (n === 1 ? '' : 's') : '');
        }
        function renderPlan(r) {
            var pos = (r.purchaseOrders || []).map(function (p) { return Object.assign({ kind: 'po' }, p); });
            var scen = (r.scenarios || [r.plan]).concat(pos); // purchase orders follow the scenarios, in run order
            var review = r.acReview || (r.plan && r.plan.ac_review) || [];
            st.plan = { scenarios: scen, items: r.items || {} };
            var jiraAcs = acItems();
            var nScen = scen.length - pos.length;
            $('acSub').textContent = 'Super Minion checked ' + review.length + ' acceptance criteri' + (review.length === 1 ? 'on' : 'a') + ' and planned ' +
                [nScen ? nScen + ' scenario' + (nScen === 1 ? '' : 's') : '', pos.length ? pos.length + ' purchase order' + (pos.length === 1 ? '' : 's') : ''].filter(Boolean).join(' and ') + '.';
            $('acList').innerHTML = review.map(function (a, i) {
                var covering = scen.filter(function (s) { return (s.covers_acs || []).indexOf(i + 1) >= 0; });
                var flagged = a.verdict === 'flag';
                var need = a.verdict === 'verify'
                    ? '<div class="ac-need ac-verify reveal">We\'ll check: <b>' + esc(a.note) + '</b></div>'
                    : '<div class="ac-need reveal">We\'ll build: <b>' + esc(covering.length ? covering.map(function (s) { return s.name; }).join(', ') : a.note) + '</b>' +
                      (covering.length ? ' — ' + esc(covering.map(scenarioLine).join('; ')) : '') + '</div>';
                return '<div class="ac-block ac pending' + (flagged ? ' ac-flagged' : '') + '" data-ac-id="AC' + (i + 1) + '"><div class="ac-row-wrap"><label class="ac-row">' +
                    '<span class="cb ' + (flagged ? 'no' : 'yes') + '">' + CHECK_SVG + '</span><div class="ac-content t"><div class="ac-headline"><b class="ac-code">AC' + (i + 1) + '.</b> ' +
                    '<span class="ac-text">' + esc(jiraAcs[i] || a.ac) + '</span></div>' + (flagged ? '<div class="qwarn reveal">' + esc(a.note) + '</div>' : need) + '</div></label></div></div>';
            }).join('');
            $('acList').insertAdjacentHTML('afterbegin', '<div class="walker" id="walker">' + MINION_LOGO_SVG + '</div>');
            walkAcs();
            scenarioCards(scen, r.items || {});
            var total = 0;
            $('cartList').innerHTML = scen.map(function (s, i) {
                if (s.kind === 'po') {
                    total += s.receive ? 2 : 1;
                    return '<li><span><b>' + esc(scen.length > 1 ? String.fromCharCode(65 + i) + '. ' : '') + esc(s.name) + '</b></span><span class="pill pill-ns">Netsuite</span></li>' +
                        '<li><span>Purchase Order</span><span>1</span></li>' + (s.receive ? '<li><span>Item Receipt</span><span>1</span></li>' : '');
                }
                var n = s.transaction_type === 'Sample' ? 1 : (s.site_opps || []).length; // a Sample gets NetSuite's one Site Opp
                total += 3 + n * 2;
                return '<li><span><b>' + esc(scen.length > 1 ? String.fromCharCode(65 + i) + '. ' : '') + esc(s.name) + '</b></span><span class="pill pill-ns">Netsuite</span></li>' +
                    '<li><span>Main Opportunity</span><span>1</span></li><li><span>DSO + BSO <span class="pill" style="font-size:10px">script</span></span><span>2</span></li>' +
                    (n ? '<li><span>Site Opportunit' + (n === 1 ? 'y' : 'ies') + (s.transaction_type === 'Sample' ? ' <span class="pill" style="font-size:10px">NetSuite</span>' : '') + '</span><span>' + n + '</span></li><li><span>FSOs <span class="pill" style="font-size:10px">script</span></span><span>' + n + '</span></li>' : '');
            }).join('');
            $('cartTotal').textContent = total;
            var btn = $('generateBtn');
            btn.textContent = 'Create in NetSuite →';
            btn.disabled = false;
            btn.onclick = create;
        }
        // Plan page cards use the team's Scenarios-tab card (icon tile, badges, record pipeline) so they match the rest of the page
        function money(n, dp) { return '$' + Number(n).toFixed(dp).replace(/(\.\d\d)0$/, '$1'); }
        function coversPill(s) { return '<span class="pill pill-ns">Covers ' + esc((s.covers_acs || []).map(function (n) { return 'AC' + n; }).join(', ') || '—') + '</span>'; }
        function pipeline(nodes) {
            return '<div class="scenario-pipeline">' + nodes.map(function (n) { return '<span class="scenario-node ns">' + esc(n) + '</span>'; }).join('<span class="scenario-arrow">→</span>') + '</div>';
        }
        function rows(label, items) {
            return items.length ? '<div><div class="tda-scn-label">' + esc(label) + '</div><ul class="tda-scn-rows">' + items.join('') + '</ul></div>' : '';
        }
        function scnCard(i, count, icon, title, badges, desc, nodes, body) {
            return '<div class="scenario-card tda-scn"><div class="scenario-head"><div class="scenario-icon' + (count > 1 ? ' tda-scn-letter' : '') + '">' + (count > 1 ? String.fromCharCode(65 + i) : icon) + '</div>' +
                '<div style="flex:1;min-width:0"><div class="scenario-title">' + esc(title) + '</div><div class="scenario-badges">' + badges + '</div></div></div>' +
                (desc ? '<p class="scenario-desc">' + esc(desc) + '</p>' : '') + pipeline(nodes) + body + '</div>';
        }
        function poCard(p, i, count, items) {
            return scnCard(i, count, '🧾', p.name, '<span class="pill pill-orange">Purchase order</span>' + coversPill(p),
                'BR Printers Inc · ' + (p.memo || '') + ' · ' + (p.receive ? 'received in full after it saves' : 'not received'),
                p.receive ? ['Purchase Order', 'Item Receipt'] : ['Purchase Order'],
                rows('Items', (p.lines || []).map(function (l) {
                    return '<li><span>' + esc(itemName(items, l.item_id)) + '</span><span class="tda-scn-meta">qty ' + l.quantity + ' · ' + money(l.rate, 3) + ' · expected ' + esc(l.expected_receipt_date) + '</span></li>';
                })));
        }
        function itemName(items, id) { var it = items[id]; return it ? (it.displayname || it.itemid) : 'Item ' + id; }
        function scenarioCards(scen, items) {
            var host = $('tdaScenarios');
            if (!host) { $('acList').insertAdjacentHTML('afterend', '<div id="tdaScenarios"></div>'); host = $('tdaScenarios'); }
            if (!scen) { host.innerHTML = ''; return; }
            host.innerHTML = '<h3 style="margin:28px 0 4px">Scenarios</h3><p class="card-sub" style="margin-bottom:16px">What Super Minion will create, in run order.</p><div class="tda-scn-list">' + scen.map(function (s, i) {
                if (s.kind === 'po') return poCard(s, i, scen.length, items);
                var sample = s.transaction_type === 'Sample';
                var n = (s.site_opps || []).length;
                var nodes = ['Main Opp', 'DSO', 'BSO'].concat(sample ? ['Site Opp (NetSuite)', 'FSO'] : n ? [n + ' Site Opp' + (n === 1 ? '' : 's'), n + ' FSO' + (n === 1 ? '' : 's')] : []);
                return scnCard(i, scen.length, '📦', s.name,
                    (s.transaction_type && s.transaction_type !== 'Sale' ? '<span class="pill pill-orange">' + esc(s.transaction_type) + '</span>' : '') + coversPill(s) +
                    '<span class="scenario-count">Term ' + esc(s.start_date) + ' to ' + esc(s.end_date) + '</span>',
                    s.summary || '', nodes,
                    rows('Items', (s.lines || []).map(function (l) {
                        return '<li><span>' + esc(itemName(items, l.item_id)) + (l.term_months ? ' <span class="pill pill-orange" style="font-size:10px">License ' + l.term_months + ' mo</span>' : '') + '</span>' +
                            '<span class="tda-scn-meta">qty ' + l.quantity + ' · ' + money(l.rate, 2) + '</span></li>';
                    })) +
                    rows('Site Opps', (s.site_opps || []).map(function (so) {
                        var units = so.lines.reduce(function (n, l) { return n + (Number(l.quantity) || 0); }, 0);
                        return '<li class="tda-so"><div class="tda-so-head"><span><span class="tda-so-name">' + esc(so.label) + '</span>' +
                            (so.delivery_contact ? '<span class="tda-so-contact">Delivery: ' + esc(so.delivery_contact) + '</span>' : '') + '</span>' +
                            '<span class="tda-scn-meta">' + units + ' unit' + (units === 1 ? '' : 's') + '</span></div>' +
                            '<div class="tda-so-items">' + so.lines.map(function (l) {
                                return '<span class="tda-so-item">' + esc(itemName(items, l.item_id)) + ' <b>× ' + l.quantity + '</b></span>';
                            }).join('') + '</div></li>';
                    })) +
                    (sample ? '<p class="scenario-desc">NetSuite makes the Site Opp from the BSO, then the FSO script makes its FSO.</p>' : ''));
            }).join('') + '</div>';
        }

        // ---- chat ----
        function chat(who, text) {
            var log = $('claudeChatLog');
            var t = log.querySelector('.typing'); if (t) t.remove();
            var el = document.createElement('div');
            el.className = 'chat-msg ' + who;
            el.textContent = text;
            log.appendChild(el);
            log.scrollTop = log.scrollHeight;
        }
        function typing(text) {
            var log = $('claudeChatLog'), t = log.querySelector('.typing');
            if (!t) { t = document.createElement('div'); t.className = 'chat-msg claude typing'; log.appendChild(t); }
            t.textContent = text || 'Super Minion is thinking…';
            log.scrollTop = log.scrollHeight;
        }
        /** Earlier chat on reopen: the tester's messages (minus the long ticket prompt) and Claude's replies */
        function history2(lines) {
            var log = $('claudeChatLog');
            if (log.dataset.loaded === st.sid) return;
            log.dataset.loaded = st.sid;
            log.innerHTML = '';
            (lines || []).forEach(function (m, i) {
                if (i === 0 && m.role === 'user' && /^Jira ticket /.test(m.text)) return;
                chat(m.role === 'user' ? 'user' : 'claude', m.text);
            });
        }
        function wireChat() {
            $('claudeChatForm').onsubmit = function (e) {
                e.preventDefault();
                var input = $('claudeChatInput'), text = input.value.trim();
                if (!text || st.busy || !st.sid) return;
                input.value = '';
                st.busy = true;
                $('generateBtn').disabled = true;
                chat('user', text);
                typing();
                TDA.reply(st.sid, text, onStep)
                    .then(function (r) { st.busy = false; if (alive()) show(r); })
                    .catch(function (err) { st.busy = false; chat('claude', 'Something went wrong: ' + err.message); if (st.plan) $('generateBtn').disabled = false; });
            };
        }

        function create() {
            var btn = $('generateBtn');
            if (!st.sid || btn.disabled) return;
            btn.disabled = true;
            btn.textContent = 'Creating…';
            TDA.create(st.sid).then(function (r) {
                loadRequests(true);
                location.hash = '#results?id=' + r.sessionId;
            }).catch(function (e) {
                btn.disabled = false;
                btn.textContent = 'Create in NetSuite →';
                chat('claude', 'Could not create the records: ' + e.message);
            });
        }

        $('claudeChatLog').innerHTML = '';
        $('claudeChatLog').dataset.loaded = '';
        if (st.sid) TDA.getRequest(st.sid).then(reopen).catch(function (e) { stop('Request ' + st.sid + ' could not be opened', e.message); });
        else start();
    };

    // ---- run progress (results and detail share these) ----
    function runSteps(s) {
        if (s.kind === 'po') {
            var po = (s.documents || []).filter(function (d) { return d.type === 'Purchase Order'; })[0];
            var rc = (s.documents || []).filter(function (d) { return d.type === 'Item Receipt'; })[0];
            var steps = [{ t: 'Purchase Order', ok: !!s.poId, url: po && po.url }];
            if (s.receiptId || (s.checks || []).length > 1) steps.push({ t: 'Item Receipt', ok: !!s.receiptId, url: rc && rc.url });
            var bad = s.stage === 'error', cur = steps.findIndex(function (x) { return !x.ok; });
            steps.forEach(function (x, i) { x.state = x.ok ? 'done' : (i === cur ? (bad ? 'bad' : 'proc') : 'next'); });
            return steps;
        }
        var n = s.plannedSiteOpps || 0, docs = s.documents || [];
        var url = function (prefix) { var d = docs.find(function (x) { return x.type.indexOf(prefix) === 0; }); return d && d.url; };
        var made = (s.siteOpps || []).filter(function (x) { return x.id; }).length, fsos = (s.fsos || []).length;
        var list = [
            { t: 'Main Opportunity', ok: !!s.oppId, url: url('Main') },
            { t: 'Deal Sales Order (DSO)', ok: !!s.dsoId, url: url('Deal') },
            { t: 'Blanket Sales Order (BSO)', ok: !!s.bsoId, url: url('Blanket') }
        ];
        if (n) {
            list.push({ t: n + ' Site Opportunit' + (n === 1 ? 'y' : 'ies') + ' (' + made + ' of ' + n + ')', ok: made === n });
            list.push({ t: n + ' FSO' + (n === 1 ? '' : 's') + ' (' + fsos + ' of ' + n + ')', ok: fsos >= n });
        }
        var failed = s.stage === 'error', current = list.findIndex(function (x) { return !x.ok; });
        list.forEach(function (x, i) { x.state = x.ok ? 'done' : (i === current ? (failed ? 'bad' : 'proc') : 'next'); });
        return list;
    }
    function stepsHtml(s, label) {
        return (label ? '<div class="build-status-head" style="margin-top:10px">' + esc(label) + '</div>' : '') + runSteps(s).map(function (x, i) {
            var dot = x.state === 'bad' ? '<span class="dot" style="background:#fde8e8;color:#b42318">!</span>' : '<span class="dot ' + x.state + '">' + (x.state === 'done' ? '✓' : i + 1) + '</span>';
            return '<div class="stepl">' + dot + '<span>' + esc(x.t) + (x.ok && x.url ? ' · <a href="' + esc(x.url) + '" target="_blank" rel="noopener">open record</a>' : '') + '</span></div>';
        }).join('');
    }
    /** One line of step progress, shown with the records (the page hides its build-status list) */
    function progressLine(s) {
        var icon = { done: '✓', proc: '⏳', bad: '⚠️', next: '○' };
        return '<div style="font-size:13px;color:var(--muted);margin:-4px 0 10px">' + runSteps(s).map(function (x) { return icon[x.state] + ' ' + esc(x.t); }).join(' · ') + '</div>';
    }
    function nsHead(count) {
        return '<h3 class="sys-group-head" style="cursor:default"><span class="sys-head sys-head-ns">NetSuite</span>' +
            '<span style="color:var(--muted);font-size:13px;font-weight:500;margin-left:8px">' + count + ' record' + (count === 1 ? '' : 's') + '</span></h3>';
    }
    function runCards(s, many) {
        var st = TDA.runStatus(s), m = statusMeta(st.status);
        var docs = (s.documents || []).map(function (d) {
            return renderResultCard({ label: d.type, name: d.tranid || '', id: 'Internal ID ' + d.id + (d.status ? ' · ' + d.status : '') + (d.error ? ' · ' + d.error : ''), url: d.url || '#' }, 'Netsuite');
        }).join('');
        var checks = (s.checks || []).map(function (c) {
            return '<div style="font-size:13px;color:var(--muted);padding:3px 0">' + (c.pending ? '⏳' : c.pass ? '✅' : '❌') + ' ' + esc(c.check) + (c.actual ? ' <span style="opacity:.8">· ' + esc(c.actual) + '</span>' : '') + '</div>';
        }).join('');
        return '<h3 style="margin:18px 0 10px">' + esc(many ? s.scenario : 'Records') + ' ' +
            '<span class="pill ' + m.cls + '" style="margin-left:6px">' + m.icon + ' ' + esc(st.label) + '</span></h3>' +
            '<p class="card-sub" style="margin:-4px 0 8px">' + esc(s.message || '') + '</p>' + progressLine(s) + docs + (checks ? '<div class="card" style="margin-top:10px"><b>Checks</b>' + checks + '</div>' : '');
    }
    /** Which automatic checks a verify AC's note (or text) names, e.g. "DSO total = Main Opp total" -> ['dso_total'] */
    function verifyKeys(text) {
        var t = String(text || '').toLowerCase(), keys = [];
        var rules = [
            ['dso_total', /\btotals?\b/.test(t)],
            ['dso_lines', /line count|lines? counts?|number of lines|count of lines|same (number of )?lines/.test(t)],
            ['bso_physical', /\bbso\b/.test(t) && /physical|license|\bsh\b|shipping|only/.test(t)],
            ['line_dates', /\bdates?\b/.test(t) && /\blines?\b|start|end/.test(t)],
            ['fso_match', /\bfsos?\b/.test(t) && /items?|quantit|\bqty\b|match/.test(t) && !/license/.test(t)],
            ['fso_count', /\bfsos?\b/.test(t) && /count|number of|one fso|per site opp|each site opp/.test(t)],
            ['license_off_fso', /license/.test(t) && /\bfsos?\b/.test(t)],
            ['po_approved', /pending receipt|approv/.test(t)],
            ['po_received', /receiv|receipt|on hand/.test(t.replace(/pending receipt/g, ''))],
            ['dso_bso', /\bdso\b/.test(t) && /\bbso\b/.test(t) && /creat|made/.test(t)]
        ];
        rules.forEach(function (r) { if (r[1]) keys.push(r[0]); });
        return keys;
    }
    /** Result of a verify AC from the runs' checks: { state: verified | failed | checking, actual } or null (check it by hand) */
    function verifyResult(a, runs, allRuns) {
        var keys = verifyKeys((a.note || '') + ' ' + (a.ac || ''));
        if (!keys.length) return null;
        var from = runs.length ? runs : allRuns, many = allRuns.length > 1, found = [];
        from.forEach(function (run) {
            (run.checks || []).forEach(function (c) {
                if (keys.indexOf(c.key) >= 0) found.push({ c: c, run: run });
            });
        });
        if (!found.length) return null;
        var fail = found.some(function (x) { return !x.c.pass && !x.c.pending; });
        var wait = found.some(function (x) { return x.c.pending; });
        return {
            state: fail ? 'failed' : wait ? 'checking' : 'verified',
            actual: found.map(function (x) {
                return (many ? String.fromCharCode(65 + allRuns.indexOf(x.run)) + '. ' : '') + (found.length > 1 && !many ? x.c.check + ': ' : '') + (x.c.actual || x.c.check);
            }).join(' | ')
        };
    }
    /** Acceptance criteria → records built for them. plan = get_request reply (scenarios with covers_acs), may be null */
    function acCoverage(s, plan) {
        var review = (s && s.acReview && s.acReview.length ? s.acReview : (plan && plan.acReview)) || [];
        var runs = (s && (s.runs || [s])) || [], many = runs.length > 1;
        var scen = ((plan && plan.scenarios) || []).concat((plan && plan.purchaseOrders) || []), planRuns = (plan && plan.runs) || []; // POs run after the scenarios
        function scenarioOf(run, i) {
            var byName = scen.filter(function (x) { return x.name && x.name === run.scenario; })[0];
            if (byName) return byName;
            var pr = planRuns.filter(function (x) { return x.runId === run.runId; })[0];
            return scen[pr ? pr.index - 1 : i] || null; // run index is 1-based
        }
        return review.map(function (a, i) {
            var n = i + 1;
            // runs whose scenario proves this AC; without plan details, a single scenario covers every AC
            var covering = runs.filter(function (run, ri) {
                var sc = scenarioOf(run, ri);
                return sc ? (sc.covers_acs || []).indexOf(n) >= 0 : !scen.length;
            });
            var groups = covering.map(function (run) {
                var ri = runs.indexOf(run);
                return {
                    title: many ? String.fromCharCode(65 + ri) + '. ' + (run.scenario || 'Scenario') : '',
                    records: (run.documents || []).map(function (d) { return { system: 'Netsuite', label: d.type, name: d.tranid || ('Internal ID ' + d.id), url: d.url || '#' }; })
                };
            });
            var docs = groups.reduce(function (x, g) { return x + g.records.length; }, 0);
            var open = covering.some(function (run) { return run.open !== false; });
            var state = a.verdict === 'flag' ? 'flag' : a.verdict === 'verify' ? 'check' : docs ? 'covered' : open ? 'building' : 'missing';
            var verifyIn = state === 'check' ? (/salesforce|\bsfdc\b|\bsf\b|staging/i.test((a.ac || '') + ' ' + (a.note || '')) ? 'Salesforce' : 'NetSuite') : '';
            var auto = state === 'check' && verifyIn === 'NetSuite' ? verifyResult(a, covering, runs) : null;
            if (auto) { state = auto.state; verifyIn = ''; }
            return { code: 'AC' + n, text: a.ac, state: state, verifyIn: verifyIn, note: a.verdict === 'build' ? '' : a.note, result: auto ? auto.actual : '', groups: groups };
        });
    }
    // ---- Post to Jira: Millie's comment, previewed and posted only when the tester clicks ----
    function absUrl(u) { return /^https?:/i.test(u || '') ? u : location.origin + (u || ''); }
    function reqMeta(sid) {
        var r = [].concat(reqs.list || [], mineReqs.list || []).find(function (x) { return x.sessionId === String(sid); }) || {};
        return { owner: r.owner || (window.TDA_USER && window.TDA_USER.name) || '', created: r.created || new Date().toISOString() };
    }
    /** Records for the comment: what NetSuite made, then the linked Salesforce staging records */
    function commentRecords(s, ticket) {
        var runs = (s && (s.runs || [s])) || [], many = runs.length > 1, recs = [];
        runs.forEach(function (r, i) {
            (r.documents || []).forEach(function (d) {
                recs.push({ system: 'NetSuite', label: (many ? String.fromCharCode(65 + i) + '. ' : '') + d.type, name: d.tranid || ('Internal ID ' + d.id), url: absUrl(d.url), id: 'Internal ID ' + d.id });
            });
        });
        sfLinked(ticket).forEach(function (r) {
            recs.push({ system: 'Salesforce', label: r.label, name: r.name, url: SF_STAGING + r.obj + '/' + r.id + '/view', id: r.id, kind: 'linked' });
        });
        return recs;
    }
    function commentBody(sid, s, ticket) {
        var m = reqMeta(sid);
        return buildJiraComment({ id: sid, owner: m.owner, createdAt: m.created, records: commentRecords(s, ticket) }).split('[' + sid + '|').join('[#' + sid + '|');
    }
    function postedCard(ticket, c) {
        return '<h3 class="section-divider">Posted to Jira</h3><div class="jira-comment-card"><div style="display:flex; gap: 12px; align-items: flex-start;">' +
            '<div class="avatar avatar-minion">' + MINION_LOGO_SVG + '</div><div style="flex:1;"><div style="font-weight: 700;">Test Data Factory</div>' +
            '<div class="meta">commented on <strong>' + esc(ticket) + '</strong> · ' + esc(formatDate(c.postedAt)) + (c.by ? ' · posted by ' + esc(c.by) : '') + '</div>' +
            '<a class="jira-comment-link" href="' + esc(c.url) + '" target="_blank" rel="noopener">View comment in Jira ↗</a>' +
            '<div class="jira-comment-body">' + renderJiraMarkup(c.body) + '</div></div></div></div>';
    }
    /** host: where the card goes; comments: already posted ones (the newest is shown) */
    function jiraPanel(host, sid, s, ticket, comments) {
        if (!host || !ticket) { if (host) host.innerHTML = ''; return; }
        if ((comments || []).length) { host.innerHTML = postedCard(ticket, comments[comments.length - 1]); return; }
        var body = commentBody(sid, s, ticket);
        host.innerHTML = '<h3 class="section-divider">Post to Jira</h3><div class="jira-comment-card tda-jira-draft"><div style="display:flex; gap: 12px; align-items: flex-start;">' +
            '<div class="avatar avatar-minion">' + MINION_LOGO_SVG + '</div><div style="flex:1;"><div style="font-weight: 700;">Preview of the comment for ' + esc(ticket) + '</div>' +
            '<div class="meta">Nothing is posted until you click the button. Everyone watching ' + esc(ticket) + ' gets notified.</div>' +
            '<div class="jira-comment-body">' + renderJiraMarkup(body) + '</div>' +
            '<div class="tda-jira-actions"><button type="button" class="btn btn-primary btn-sm" data-post-jira>Post to ' + esc(ticket) + '</button><span class="tda-jira-msg" role="status"></span></div>' +
            '</div></div></div>';
        var btn = host.querySelector('[data-post-jira]'), msg = host.querySelector('.tda-jira-msg');
        btn.onclick = function () {
            btn.disabled = true; btn.textContent = 'Posting…'; msg.textContent = ''; msg.className = 'tda-jira-msg';
            TDA.postJiraComment(sid, body).then(function (r) {
                host.innerHTML = postedCard(r.ticket || ticket, r.comment);
            }).catch(function (e) {
                btn.disabled = false; btn.textContent = 'Post to ' + ticket;
                msg.textContent = 'Not posted: ' + e.message; msg.className = 'tda-jira-msg err';
            });
        };
    }

    var finished = function (s) { return (s.runs || [s]).every(function (r) { return r.open === false; }); };

    // ---- Salesforce (hackathon demo): existing staging records linked per ticket; nothing is created in Salesforce ----
    var SF_STAGING = 'https://amplify--staging.sandbox.lightning.force.com/lightning/r/';
    var SF_ACCOUNT = { label: 'Account', name: 'MB_Test_Account', obj: 'Account', id: '001Ei000029gA6VIAU' };
    var SF_LINKED = {
        'BZN-857': [
            SF_ACCOUNT,
            { label: 'Contact', name: 'Marina Borges', obj: 'Contact', id: '003Ei00002bt2pFIAQ' }
        ],
        'BZN-858': [
            SF_ACCOUNT,
            { label: 'Opportunity', name: 'HCK - Boost Reading + mCLASS Kit - MB 1yr', obj: 'Opportunity', id: '006Ei00000r3fXxIAI' },
            { label: 'Quote', name: 'Q-744205 (1 year)', obj: 'SBQQ__Quote__c', id: 'a4qEi000002dhTlIAI' },
            { label: 'Opportunity', name: 'HCK - Boost Reading + mCLASS Kit - MB 3yr', obj: 'Opportunity', id: '006Ei00000r3ebuIAA' },
            { label: 'Quote', name: 'Q-744206 (3 years)', obj: 'SBQQ__Quote__c', id: 'a4qEi000002dhVNIAY' }
        ],
        'BZN-859': [
            SF_ACCOUNT,
            { label: 'Opportunity', name: 'HCK - Boost Reading + mCLASS Kit - MB Closed Won 1yr', obj: 'Opportunity', id: '006Ei00000r3m8HIAQ' },
            { label: 'Quote', name: 'Q-744210', obj: 'SBQQ__Quote__c', id: 'a4qEi000002dhf3IAA' },
            { label: 'Order', name: '00003739', obj: 'Order', id: '801Ei00002mv6GyIAI' }
        ]
    };
    function sfLinked(ticket) { return SF_LINKED[String(ticket || '').toUpperCase()] || []; }
    function sfBlock(ticket) {
        var recs = sfLinked(ticket);
        if (!recs.length) return '';
        return '<h3 class="sys-group-head" style="cursor:default"><span class="sys-head sys-head-sf">Salesforce</span>' +
            '<span style="color:var(--muted);font-size:13px;font-weight:500;margin-left:8px">' + recs.length + ' linked record' + (recs.length === 1 ? '' : 's') + ' in staging</span></h3>' +
            sfCards(recs);
    }
    function sfCards(recs) {
        return '<p class="card-sub" style="margin:-4px 0 8px">Existing staging records for this ticket, linked for the demo. Nothing is created in Salesforce.</p>' +
            recs.map(function (r) {
                return renderResultCard({ label: r.label, name: esc(r.name), id: 'Staging · ' + r.id, url: SF_STAGING + r.obj + '/' + r.id + '/view' }, 'Salesforce');
            }).join('');
    }
    function sfFlow(ticket) {
        var n = sfLinked(ticket).length, sf = document.querySelector('[data-flow="sf"]'), c = document.querySelector('[data-flow-count="sf"]');
        if (sf) sf.style.opacity = n ? '' : '0.35';
        if (c) c.textContent = n ? n + ' linked' : 'not used';
    }

    // ---- Results: live progress for a created request (#results?id=); without an id it is the catalog/clone demo ----
    initFns.results = function (params) {
        var sid = params.get('id');
        if (!sid) {
            demo.results(params);
            var hero = $('successHero');
            if (hero && !hero.querySelector('.tda-sim-note')) hero.insertAdjacentHTML('afterbegin', '<div class="pill pill-warn tda-sim-note" style="margin-bottom:10px">Simulated: nothing is created</div>');
            return;
        }
        var my = ++gen.results;
        // the demo results view replaces the panel when it has no draft: put the page's markup back
        if (!$('successHero') && window.TDA_RESULTS_HTML) $('resultsPanel').innerHTML = window.TDA_RESULTS_HTML;
        var hero = $('successHero'), sim = hero.querySelector('.tda-sim-note');
        if (sim) sim.remove();
        hero.classList.remove('done'); hero.classList.add('working');
        $('heroMinion').innerHTML = minionSVG('>');
        $('heroTitle').textContent = 'Building in NetSuite…';
        $('heroSub').textContent = 'You can close this page: the runs keep going in NetSuite and show in your sidebar.';
        // "Building: <request name>" under the title; the name is what this request makes, not the Jira ticket's title
        var heroWhat = $('tdaHeroWhat'), heroName = '', heroVerb = 'Building';
        if (!heroWhat) { $('heroTitle').insertAdjacentHTML('afterend', '<div class="tda-hero-what" id="tdaHeroWhat" hidden></div>'); heroWhat = $('tdaHeroWhat'); }
        var showWhat = function () { heroWhat.hidden = !heroName; heroWhat.innerHTML = heroName ? '<b>' + esc(heroVerb) + ':</b> ' + esc(heroName) : ''; };
        showWhat();
        var pill = $('heroPill'); pill.textContent = 'Building…'; pill.className = 'pill pill-running';
        $('stepCreating').className = 'progress-step active'; $('stepCreating').textContent = 'Main Opps, DSOs and BSOs';
        $('stepLinking').className = 'progress-step'; $('stepLinking').textContent = 'Site Opps and FSOs';
        $('stepJira').style.display = 'none';
        $('heroDoneLine').style.display = 'none';
        $('actionBar').style.display = 'none';
        $('jiraCard').innerHTML = ''; $('resultsBySystem').innerHTML = '';
        if ($('acCoverage')) $('acCoverage').innerHTML = '';
        var plan = null, lastStatus = null; // plan: which scenario covers which AC (read once)
        TDA.getRequest(sid).then(function (g) {
            if (my !== gen.results) return;
            plan = g;
            if (lastStatus && $('acCoverage')) $('acCoverage').innerHTML = renderAcCoverage(acCoverage(lastStatus, plan));
            showJira();
        }).catch(function () { /* the map falls back to the AC review in each status reply */ });
        if ($('emailCard')) $('emailCard').innerHTML = '';
        var jiraShown = false;
        var showJira = function () { // once: every run finished and the request (ticket, posted comments) is loaded
            if (jiraShown || !plan || !lastStatus || !finished(lastStatus) || my !== gen.results) return;
            jiraShown = true;
            loadRequests().then(function () { if (my === gen.results) jiraPanel($('jiraCard'), sid, lastStatus, plan.ticket, plan.jiraComments); });
        };
        if ($('resultSteps')) $('resultSteps').style.display = '';
        if ($('buildStatus')) $('buildStatus').style.display = '';
        var story = $('heroStory');
        if (story) {
            story.hidden = true;
            loadRequests().then(function (l) {
                var r = (l || []).find(function (x) { return x.sessionId === sid; });
                if (!r || my !== gen.results) return;
                // "User Story BZN-852 · Request #13" (or "Ad-hoc · Request #13"); the request's name goes under the title
                story.innerHTML = (r.ticket ? 'User Story <a target="_blank" rel="noopener"></a>' : 'Ad-hoc') + ' · Request #' + esc(sid);
                if (r.ticket) {
                    story.querySelector('a').href = (typeof JIRA_BASE_URL !== 'undefined' ? JIRA_BASE_URL : '') + '/browse/' + encodeURIComponent(r.ticket);
                    story.querySelector('a').textContent = r.ticket;
                }
                story.hidden = false;
                heroName = r.title || ''; showWhat();
            });
        }
        $('stMinion').innerHTML = MINION_LOGO_SVG; $('stTrack').classList.remove('stopped');
        $('minionSay').textContent = 'Checking on your runs…';
        var sf = document.querySelector('[data-flow="sf"]'); if (sf) sf.style.opacity = '0.35';
        var sfCount = document.querySelector('[data-flow-count="sf"]'); if (sfCount) sfCount.textContent = 'not used';
        var bus = document.querySelector('[data-flow="bus"] .flow-label'); if (bus) bus.textContent = 'NetSuite scripts';
        $('stepList').innerHTML = '';
        var sfTicket = null, lastS = null;
        loadRequests().then(function (l) {
            var r = (l || []).find(function (x) { return x.sessionId === sid; });
            if (!r || my !== gen.results) return;
            sfTicket = r.ticket || null;
            sfFlow(sfTicket);
            if (lastS) draw(lastS);
        });

        function draw(s) {
            lastS = s;
            var runs = s.runs || [s], many = runs.length > 1;
            $('stepList').innerHTML = runs.map(function (r, i) { return stepsHtml(r, many ? String.fromCharCode(65 + i) + '. ' + r.scenario : ''); }).join('');
            var all = [].concat.apply([], runs.map(runSteps)), done = all.filter(function (x) { return x.ok; }).length;
            var pct = Math.round(done / Math.max(1, all.length) * 100);
            $('progressFill').style.width = pct + '%'; $('progressPct').textContent = pct;
            var open = runs.find(function (r) { return r.open !== false; });
            $('progressDetail').textContent = open ? open.message || '' : 'Finished';
            $('minionSay').textContent = open ? (many ? open.scenario + ': ' : '') + (open.message || '') : 'All done!';
            var docCount = runs.reduce(function (a, r) { return a + (r.documents || []).length; }, 0);
            var ns = document.querySelector('[data-flow-count="ns"]'); if (ns) ns.textContent = docCount + ' records';
            document.querySelectorAll('[data-flow="ns"], [data-flow="bus"]').forEach(function (n) { n.classList.toggle('active', !!open); n.classList.toggle('done', !open); });
            document.querySelectorAll('.flow-edge').forEach(function (e) { e.classList.toggle('flowing', !!open); });
            var soStarted = runs.some(function (r) { return r.bsoId; });
            $('stepCreating').className = 'progress-step ' + (soStarted ? 'done' : 'active');
            $('stepLinking').className = 'progress-step ' + (!open ? 'done' : soStarted ? 'active' : '');
            lastStatus = s;
            if ($('acCoverage')) $('acCoverage').innerHTML = renderAcCoverage(acCoverage(s, plan));
            $('resultsBySystem').innerHTML = (s.warning ? '<div class="failure-banner"><div class="failure-icon">⚠️</div><div><strong>Not every scenario was created.</strong><div class="card-sub" style="margin-top:4px">' + esc(s.warning) + '</div></div></div>' : '') +
                sfBlock(sfTicket) + nsHead(docCount) + runs.map(function (r) { return runCards(r, many); }).join('');
            if (!finished(s)) return;
            if ($('resultSteps')) $('resultSteps').style.display = 'none'; // all done: hide the step bar and the strolling minion, like the demo
            if ($('buildStatus')) $('buildStatus').style.display = 'none';
            var failed = runs.some(function (r) { return r.stage === 'error'; });
            $('stTrack').classList.add('stopped');
            hero.classList.remove('working'); hero.classList.add('done');
            $('heroMinion').innerHTML = minionSVG('^');
            $('heroTitle').textContent = failed ? 'Finished with problems' : 'All records created';
            heroVerb = failed ? 'Requested' : 'Built'; showWhat();
            $('heroSub').textContent = failed ? 'Some runs need attention. Their messages are below.' : 'Done. Open any record below to jump into NetSuite.';
            pill.textContent = failed ? 'Needs attention' : 'Completed'; pill.className = 'pill ' + (failed ? 'pill-failed' : 'pill-good');
            $('heroDoneLine').style.display = ''; $('reqId').textContent = '#' + sid;
            $('heroDoneLine').firstChild.textContent = 'Request ';
            $('actionBar').style.display = '';
            $('createdCount').textContent = docCount; $('systemCount').textContent = sfLinked(sfTicket).length ? '2' : '1';
            $('viewRequestBtn').href = '#detail?id=' + sid;
            if (!failed && typeof burstSparkles === 'function') burstSparkles(hero);
            showJira();
            loadRequests(true).then(function () { renderRequestSidebar('sidebar', sid); });
        }
        (function poll() {
            if (my !== gen.results || !onView('results', sid)) return;
            TDA.status(sid).then(function (s) {
                if (my !== gen.results) return;
                draw(s);
                if (!finished(s)) setTimeout(poll, POLL_MS);
            }).catch(function (e) {
                if (my !== gen.results) return;
                $('minionSay').textContent = 'Could not reach NetSuite (' + e.message + '). Trying again.';
                setTimeout(poll, POLL_MS);
            });
        })();
    };

    // ---- Library and request detail, from NetSuite ----
    // Library sort and filter (kept while the page is open; the All / Mine choice is remembered)
    var libSort = { key: 'created', dir: -1 }; // dir 1 = ascending (A-Z, oldest, Needs attention first), -1 = descending
    var libMine = false;
    try { libMine = localStorage.getItem('tdaLibMine') === '1'; } catch (e) { /* storage blocked: default to All */ }
    var STATUS_ORDER = ['Needs attention', 'Building', 'Plan ready', 'Planning', 'Done'];
    function statusRank(r) { var i = STATUS_ORDER.indexOf(TDA.requestStatus(r).label); return i < 0 ? STATUS_ORDER.length : i; }
    function newestFirst(a, b) { return String(b.created || '').localeCompare(String(a.created || '')) || Number(b.sessionId) - Number(a.sessionId); }
    function sortRequests(list) {
        return list.slice().sort(function (a, b) {
            var c;
            if (libSort.key === 'jira') {
                if (!a.ticket !== !b.ticket) return a.ticket ? -1 : 1; // ad-hoc requests last either way
                c = String(a.ticket || '').localeCompare(String(b.ticket || ''), 'en', { numeric: true });
            } else if (libSort.key === 'status') c = statusRank(a) - statusRank(b);
            else c = newestFirst(b, a); // oldest first when ascending
            return c * libSort.dir || newestFirst(a, b); // ties: newest first
        });
    }

    initFns.library = function () {
        var host = $('libraryList'), box = $('searchBox');
        box.value = '';
        if (!$('tdaLibFilter')) {
            box.parentNode.insertAdjacentHTML('afterend', '<div class="seg-system" id="tdaLibFilter" role="tablist" aria-label="Whose requests" style="margin:-8px 0 16px;padding:3px;gap:3px;display:inline-flex">' +
                '<button type="button" role="tab" data-lib-filter="all" style="padding:5px 12px;font-size:12px">All</button>' +
                '<button type="button" role="tab" data-lib-filter="mine" style="padding:5px 12px;font-size:12px">My requests</button></div>');
        }
        var filter = $('tdaLibFilter');
        function cache() { return libMine ? mineReqs : reqs; }
        function showFilter() {
            filter.querySelectorAll('[data-lib-filter]').forEach(function (b) {
                var on = (b.getAttribute('data-lib-filter') === 'mine') === libMine;
                b.className = on ? 'on' : ''; b.setAttribute('aria-selected', String(on));
            });
        }
        function sortHead(key, label) {
            var on = libSort.key === key;
            return '<button type="button" class="tda-sort' + (on ? ' on' : '') + '" data-sort="' + key + '" title="Sort by ' + label + '">' + label +
                ' <span class="tda-sort-arrow" aria-hidden="true">' + (on ? (libSort.dir > 0 ? '▲' : '▼') : '↕') + '</span></button>';
        }
        function row(r, archived) {
            var action = archived
                ? '<button type="button" class="btn btn-ghost btn-sm" onclick="archiveRequest(event, \'' + esc(r.sessionId) + '\', false)">Restore</button>'
                : '<a class="btn btn-ghost btn-sm" href="' + reqHref(r) + '">Open</a>';
            return '<div class="library-row" onclick="location.hash=\'' + reqHref(r) + '\'"><div><div class="title">' + esc(reqTitle(r)) + '</div><div class="sub">#' + esc(r.sessionId) + ' · ' + esc(r.owner || '') + '</div></div>' +
                '<div>' + (r.ticket ? '<span class="pill pill-orange">' + esc(r.ticket) + '</span>' : '<span class="pill">Ad-hoc</span>') + '</div><div>' + reqPill(r) + '</div>' +
                '<div>' + (r.runs || []).length + '</div><div class="sub">' + esc(r.created ? formatDate(r.created) : '') + '</div><div>' + action + '</div></div>';
        }
        function draw(list, q) {
            var c = cache();
            var rows = sortRequests((list || []).filter(function (r) { return !q || (r.ticket + ' ' + reqTitle(r) + ' #' + r.sessionId).toLowerCase().indexOf(q.toLowerCase()) >= 0; }));
            if (!rows.length) {
                host.innerHTML = '<div class="empty"><h3>' + (!list ? 'Loading…' : libMine && !q ? 'You have no requests yet' : 'No requests found') + '</h3><p>' +
                    (c.error ? esc(c.error) : 'Try a different search, or create a new request.') + '</p></div>';
                return;
            }
            var active = rows.filter(function (r) { return !isArchived(r.sessionId); });
            var archived = rows.filter(function (r) { return isArchived(r.sessionId); });
            host.innerHTML = (active.length
                ? '<div class="library-table"><div class="library-row head"><div>Request</div><div>' + sortHead('jira', 'Jira') + '</div><div>' + sortHead('status', 'Status') + '</div>' +
                    '<div>Scenarios</div><div>' + sortHead('created', 'Created') + '</div><div></div></div>' +
                    active.map(function (r) { return row(r, false); }).join('') + '</div>'
                : '<div class="empty"><h3>No active requests</h3><p>' + (q ? 'Only archived requests match this search.' : 'Everything here is archived.') + '</p></div>') +
                archivedSectionHtml(archived.map(function (r) { return { key: r.ticket, html: row(r, true) }; }), !!q);
        }
        function load() {
            var c = cache();
            draw(c.list, box.value);
            loadRequests(true, libMine).then(function (l) { if (c === cache()) draw(l, box.value); });
        }
        host.onclick = function (e) {
            var b = e.target.closest('[data-sort]');
            if (!b) return;
            var key = b.getAttribute('data-sort');
            libSort = libSort.key === key ? { key: key, dir: -libSort.dir } : { key: key, dir: key === 'created' ? -1 : 1 };
            draw(cache().list, box.value);
        };
        filter.onclick = function (e) {
            var b = e.target.closest('[data-lib-filter]');
            if (!b) return;
            libMine = b.getAttribute('data-lib-filter') === 'mine';
            try { localStorage.setItem('tdaLibMine', libMine ? '1' : '0'); } catch (err) { /* not remembered */ }
            showFilter();
            load();
        };
        showFilter();
        load();
        box.oninput = function (e) { draw(cache().list, e.target.value); };
    };

    initFns.detail = function (params) {
        var sid = params.get('id'), host = $('detailContent'), my = ++gen.detail;
        $('crumbId').textContent = sid ? '#' + sid : 'Request';
        host.innerHTML = '<div class="empty"><h3>Loading…</h3></div>';
        if (!sid) return;
        TDA.getRequest(sid).then(function (g) {
            if (my !== gen.detail) return;
            if (!(g.runs || []).length) { location.hash = '#analyze?id=' + sid + '&jira=' + encodeURIComponent(g.ticket || ''); return; }
            var head = function (s) {
                var st = TDA.requestStatus({ runs: s ? s.runs : g.runs, stage: g.stage }), m = statusMeta(st.status);
                return '<div class="detail-head"><div class="detail-head-main"><h1>' + esc(reqTitle(g)) + '</h1><div class="detail-meta">' +
                    '<span><strong>#' + esc(sid) + '</strong></span><span class="detail-pills"><span class="pill ' + m.cls + '">' + m.icon + ' ' + esc(st.label) + '</span>' +
                    (g.ticket ? '<span class="pill pill-orange">' + esc(g.ticket) + '</span>' : '') + '</span></div></div>' +
                    '<div class="detail-actions"><a class="btn btn-ghost" href="#library">← Library</a><a class="btn btn-ghost" href="#results?id=' + esc(sid) + '">Build status</a>' +
                    (g.ticket ? '<a class="btn btn-primary" href="#analyze?jira=' + encodeURIComponent(g.ticket) + '">+ Request more data</a>' : '') + '</div></div>' +
                    (st.status === 'running' ? '<div class="running-banner"><div class="spinner" style="width:18px;height:18px;border-width:2px;margin:0"></div><div><strong>Still running.</strong><div class="card-sub" style="margin-top:4px">You can close this page: NetSuite keeps going and this page updates when you come back.</div></div></div>' : '') +
                    (g.warning ? '<div class="failure-banner"><div class="failure-icon">⚠️</div><div><strong>Not every scenario was created.</strong><div class="card-sub" style="margin-top:4px">' + esc(g.warning) + '</div></div></div>' : '') +
                    // Acceptance criteria → the records built for each (needs the run status, so not on the first paint)
                    (s ? renderAcCoverage(acCoverage(s, g)) : '');
            };
            host.innerHTML = head(null) + '<div class="empty"><p>Checking the runs…</p></div>';
            (function poll() {
                if (my !== gen.detail || !onView('detail', sid)) return;
                TDA.status(sid).then(function (s) {
                    if (my !== gen.detail) return;
                    var many = (s.runs || []).length > 1;
                    var runs = s.runs || [s], sfRecs = sfLinked(g.ticket);
                    var docCount = runs.reduce(function (a, r) { return a + (r.documents || []).length; }, 0);
                    // collapsible Salesforce (linked staging records) and NetSuite (created records) groups
                    host.innerHTML = head(s) + '<h3 style="margin:24px 0 10px">What was created</h3>' +
                        (sfRecs.length ? sysGroupHtml(sid, 'Salesforce', sfRecs.length + ' linked record' + (sfRecs.length === 1 ? '' : 's') + ' in staging', sfCards(sfRecs)) : '') +
                        sysGroupHtml(sid, 'Netsuite', docCount + ' record' + (docCount === 1 ? '' : 's'), runs.map(function (r) { return runCards(r, many); }).join('')) +
                        '<div id="tdaJiraDetail"></div>';
                    if (finished(s)) loadRequests().then(function () { if (my === gen.detail) jiraPanel($('tdaJiraDetail'), sid, s, g.ticket, g.jiraComments); });
                    if (!finished(s)) setTimeout(poll, POLL_MS * 2);
                }).catch(function (e) { if (my === gen.detail) host.insertAdjacentHTML('beforeend', '<p class="card-sub">Could not check the runs: ' + esc(e.message) + '</p>'); });
            })();
        }).catch(function (e) {
            if (my === gen.detail) host.innerHTML = '<div class="empty"><h3>Request not found</h3><p>' + esc(e.message) + ' <a href="#library">Back to library</a>.</p></div>';
        });
    };

    render(); // the page already drew the demo view once; draw the live one
})();
