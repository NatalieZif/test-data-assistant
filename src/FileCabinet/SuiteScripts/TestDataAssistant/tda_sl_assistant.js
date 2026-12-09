/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 8 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  8 December 2026     Gracie Fogarty          Initial Development - chat page: Claude (with the team skill) plans a test Opportunity, tool creates it and runs DSO -> BSO
 *  8 December 2026     Gracie Fogarty          Page HTML served from a File Cabinet file set by custscript_tda_page_file
 *  8 December 2026     Natalie Zifcak          load_ticket: read the ticket live from Jira (summary, type, status, acceptance criteria)
 *  8 December 2026     Natalie Zifcak          Prototype: load_plan reads Claude's plan from plans/<file>.json (until the API key is set); blank settings fall back to defaults
 *  8 December 2026     Natalie Zifcak          BZN-852: status creates the plan's Site Opps once the BSO exists, then tracks FSOs; returns a documents list + AC checks
 *  9 December 2026     Gracie Fogarty          Site Opps created once per run: claim in the run state + check NetSuite first, so overlapping status calls never make a second set
 *  9 December 2026     Gracie Fogarty          Claude reads the skill from skill/SKILL.md in the tool folder; skill ID / code execution / beta header settings no longer used
 *  9 December 2026     Gracie Fogarty          Requests and runs saved in TDA Request / TDA Run records (not N/cache); one Main Opp per scenario; run steps moved to tda_advance; list_requests / get_request
 *  9 December 2026     Gracie Fogarty          Pages can include tool-folder scripts ({{TDA_INCLUDE:name.js}}); ?page=factory serves the Test Data Factory page
 *  9 December 2026     Gracie Fogarty          Deployment link opens the Test Data Factory page by default; the old page is ?page=classic
 *  9 December 2026     Gracie Fogarty          list_requests: mine = only the signed-in user's requests; returns me
 *  9 December 2026     Gracie Fogarty          BZN-854: create makes the plan's purchase orders (and receipts) with a closed TDA Run each; DSO only started for Opportunity runs
 *  9 December 2026     Gracie Fogarty          create passes the request's ticket to the Main Opp (PO number TDA-<ticket>, Salesforce opp name)
 *  9 December 2026     Gracie Fogarty          archive_request: archive / restore marks the TDA Request inactive / active; an archived request cannot create records
 *  9 December 2026     Gracie Fogarty          Served page gets the signed-in user (window.TDA_USER: name, email, initials) for the top-right avatar
 *  9 December 2026     Gracie Fogarty          post_jira_comment: post the tester-approved comment on the request's ticket and keep it on the request; get_request returns them
 */
define(['N/runtime', 'N/url', 'N/error', 'N/log', 'N/file', 'N/encode', './tda_claude', './tda_lookups', './tda_opportunity', './tda_runner', './tda_jira', './tda_plan', './tda_store', './tda_advance', './tda_purchase_orders'],
    (runtime, url, error, log, file, encode, claude, lookups, opportunity, runner, jira, plans, store, advancer, purchaseOrders) => {

        const URL_PLACEHOLDER = /\{\{TDA_SUITELET_URL\}\}/g;
        const INCLUDE = /\{\{TDA_INCLUDE:([\w.-]+\.js)\}\}/g; // tool-folder scripts inlined into the page
        const PAGES = { factory: 'tda_factory_page.html', classic: 'tda_test_page.html' }; // ?page=<key> serves another page from the tool folder

        // Prototype fallbacks: used only when the deployment parameter is blank
        const TOOL_FOLDER = '/SuiteScripts/TestDataAssistant/';
        const FALLBACK = {
            pageFile: TOOL_FOLDER + 'tda_factory_page.html', // the team's page; the old one is ?page=classic
            oppDefaultsFile: TOOL_FOLDER + 'opp-defaults.json',
            skillFile: TOOL_FOLDER + 'skill/SKILL.md',
            dsoScript: 'customscript_rfs23_cwgp_mr_createdso',
            dsoDeploy: 'customdeploy_amp_mr_createdsofromtool'
        };
        const PLAN_FILE = /^[\w.-]+\.json$/; // load_plan only reads files in plans/
        const CREATE_STALE_MS = 5 * 60 * 1000;
        const NO_CONFIG = ['load_plan', 'load_ticket', 'list_requests', 'get_request', 'status', 'archive_request', 'post_jira_comment'];

        const PARAMS = {
            model: 'custscript_tda_model',
            oppDefaults: 'custscript_tda_opp_defaults',
            dsoScript: 'custscript_tda_dso_script',
            dsoDeploy: 'custscript_tda_dso_deploy',
            pageFile: 'custscript_tda_page_file'
        };

        /** "Gracie Fogarty" -> "GF"; drops an employee-number prefix and reads "Last, First" */
        const userInitials = (name) => {
            let n = String(name || '').replace(/^\s*\d+\s+/, '').trim();
            if (n.indexOf(',') > 0) n = n.split(',').slice(1).join(' ') + ' ' + n.split(',')[0];
            const parts = n.split(/\s+/).filter((p) => /[A-Za-z]/.test(p));
            if (!parts.length) return '';
            return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
        };

        /** The signed-in user as a script tag for the page (the deployment runs as Administrator; getCurrentUser is still the person) */
        const userScript = () => {
            const u = runtime.getCurrentUser();
            const data = { id: u.id, name: u.name || '', email: u.email || '', initials: userInitials(u.name) };
            return '<script>window.TDA_USER = ' + JSON.stringify(data).replace(/</g, '\\u003c') + ';</script>';
        };

        /** Load the page from the File Cabinet (path or internal ID), inline its tool scripts, and point it at this deployment */
        const renderPage = (pageKey) => {
            const s = runtime.getCurrentScript();
            const ref = PAGES[pageKey] ? TOOL_FOLDER + PAGES[pageKey] : (String(s.getParameter({ name: PARAMS.pageFile }) || '').trim() || FALLBACK.pageFile);
            const id = /^\d+$/.test(ref) ? Number(ref) : ref.replace(/^\//, '');
            const html = file.load({ id: id }).getContents()
                .replace(INCLUDE, (m, name) => file.load({ id: TOOL_FOLDER.slice(1) + name }).getContents());
            const selfUrl = url.resolveScript({ scriptId: s.id, deploymentId: s.deploymentId });
            return html.replace(URL_PLACEHOLDER, selfUrl).replace(/<\/head>/i, (m) => userScript() + m);
        };

        /** The skill Claude follows, read fresh on every Claude call so File Cabinet edits apply at once */
        const loadSkill = () => {
            let text;
            try {
                const f = file.load({ id: FALLBACK.skillFile });
                text = f.getContents();
                // .md may be stored as a binary type, which NetSuite returns base64-encoded
                if (f.isText === false) text = encode.convert({ string: text, inputEncoding: encode.Encoding.BASE_64, outputEncoding: encode.Encoding.UTF_8 });
            } catch (e) {
                throw error.create({ name: 'TDA_NO_SKILL', message: 'Put the skill file at ' + FALLBACK.skillFile + ' (' + (e.message || e) + ').' });
            }
            if (!String(text || '').trim()) throw error.create({ name: 'TDA_NO_SKILL', message: FALLBACK.skillFile + ' is empty.' });
            return text;
        };

        /** needsClaude: ask/continue need the skill file; create needs the Opportunity defaults */
        const getConfig = (needsClaude) => {
            const s = runtime.getCurrentScript();
            const p = (k) => s.getParameter({ name: PARAMS[k] });
            const cfg = {
                model: p('model') || 'claude-opus-5-5',
                dsoScript: p('dsoScript') || FALLBACK.dsoScript,
                dsoDeploy: p('dsoDeploy') || FALLBACK.dsoDeploy
            };
            if (needsClaude) { cfg.skillText = loadSkill(); cfg.today = todayIso(); }
            const raw = p('oppDefaults') || file.load({ id: FALLBACK.oppDefaultsFile }).getContents();
            try { cfg.oppDefaults = JSON.parse(raw); } catch (e) {
                throw error.create({ name: 'TDA_CONFIG', message: PARAMS.oppDefaults + ' is not valid JSON.' });
            }
            return cfg;
        };

        // ---- helpers ----
        const pad = (n) => String(n).padStart(2, '0');
        const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
        const tranIdNow = () => {
            const d = new Date();
            return 'TDA ' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
        };
        const link = (type, id) => (id ? url.resolveRecord({ recordType: type, recordId: id }) : null);
        const fail = (name, message) => { throw error.create({ name: name, message: message }); };

        /** Plan reply for the page: the first scenario at the top (the current page reads that), plus every scenario */
        const planReply = (plan, check, text) => ({
            status: 'plan',
            text: text,
            plan: plans.firstScenarioView(plan),
            scenarios: plan.scenarios,
            purchaseOrders: plan.purchase_orders || [],
            acReview: plan.ac_review,
            summary: plan.summary,
            customer: (check.checks.filter((c) => !c.po)[0] || {}).customer,
            customers: check.checks.filter((c) => !c.po).map((c) => c.customer),
            items: plans.allItems(check.checks)
        });

        /** One Claude step; a plan that fails validation goes straight back to Claude to fix */
        const runStep = (req, cfg) => {
            const r = claude.step(req.state, cfg, lookups.runTool);
            if (r.status !== 'plan') return r;
            const plan = plans.normalize(r.plan);
            const check = plans.validate(plan);
            if (check.errors.length) {
                claude.rejectPlan(req.state, check.errors);
                return { status: 'working', text: 'Fixing the plan: ' + check.errors.join(' ') };
            }
            req.state.plan = plan;
            req.stage = 'plan';
            req.title = plan.scenarios.concat(plan.purchase_orders || []).map((x) => x.name).filter(Boolean).join(' + ') || plan.summary || ''; // short label for the sidebar
            return planReply(plan, check, r.text);
        };

        /** Tester-visible chat text (no tool calls or results), to reopen a request */
        const chatHistory = (messages) => [].concat(...(messages || []).map((m) =>
            (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }])
                .filter((b) => b.type === 'text' && String(b.text || '').trim())
                .map((b) => ({ role: m.role, text: b.text }))));

        const createdReply = (req, runs) => {
            const first = runs[0] || {};
            return {
                sessionId: String(req.id),
                created: first.state && first.state.created,
                oppUrl: link('opportunity', first.oppId),
                runs: runs.map((r) => ({ runId: r.id, index: r.index, scenario: r.scenario, oppId: r.oppId, tranId: r.state && r.state.created && r.state.created.tranId, oppUrl: link('opportunity', r.oppId) })),
                warning: (req.state && req.state.createError) || null
            };
        };

        // ---- actions ----
        const actions = {
            /** Live read of the Jira ticket, so the page shows the real acceptance criteria */
            load_ticket: (body) => jira.readTicket(body.ticket),

            /** Prototype: Claude's plan was written to plans/<file>.json; check it exactly like a plan Claude returns live */
            load_plan: (body) => {
                const name = String(body.file || '').trim();
                if (!PLAN_FILE.test(name)) fail('TDA_BAD_PLAN_FILE', 'Plan file must be a .json file name in ' + TOOL_FOLDER + 'plans/.');
                let doc;
                try { doc = JSON.parse(file.load({ id: TOOL_FOLDER + 'plans/' + name }).getContents()); } catch (e) {
                    if (e.name === 'RCRD_DSNT_EXIST' || /does not exist/i.test(e.message)) fail('TDA_NO_PLAN', 'No plan for this ticket yet.');
                    fail('TDA_PLAN_FILE', 'Could not read plans/' + name + ': ' + (e.message || e));
                }
                const plan = plans.normalize(doc.plan);
                const check = plans.validate(plan);
                if (check.errors.length) fail('TDA_PLAN_INVALID', check.errors.join(' '));
                const planSource = { file: name, generatedBy: doc.generated_by, generatedAt: doc.generated_at, ticket: doc.ticket, ticketSummary: doc.ticket_summary, ticketType: doc.ticket_type };
                const acs = doc.acceptance_criteria || [];
                const id = store.createRequest({
                    ticket: doc.ticket || name.replace(/-plan\.json$/i, '').toUpperCase(), stage: 'plan', title: plan.summary || doc.ticket_summary,
                    state: { messages: [], plan: plan, planSource: planSource, acceptanceCriteria: acs }
                });
                return Object.assign({ sessionId: String(id) }, planReply(plan, check, doc.text || plan.summary), { planSource: planSource, acceptanceCriteria: acs });
            },

            /** Tester message to Claude: starts a request (body.ticket) or continues one (body.sessionId) */
            ask: (body, cfg) => {
                const req = body.sessionId ? store.loadRequest(body.sessionId)
                    : { id: null, ticket: String(body.ticket || '').trim().toUpperCase(), stage: 'planning', title: '', state: { messages: [] } };
                if (req.stage === 'creating' || req.stage === 'created') fail('TDA_ALREADY_CREATED', 'This request already created its records. Start a new one.');
                claude.addUserMessage(req.state, String(body.text || '').slice(0, 4000));
                req.state.plan = null;
                req.stage = 'planning';
                if (!req.id) req.id = store.createRequest(req); // saved before Claude answers, so the request survives a failed call
                const r = runStep(req, cfg);
                store.saveRequest(req);
                return Object.assign({ sessionId: String(req.id) }, r);
            },

            /** Next Claude step while the last reply was 'working' */
            continue: (body, cfg) => {
                const req = store.loadRequest(body.sessionId);
                if (req.stage !== 'planning') fail('TDA_NOT_PLANNING', 'Claude is not working on this request.');
                const r = runStep(req, cfg);
                store.saveRequest(req);
                return Object.assign({ sessionId: String(req.id) }, r);
            },

            /** Approve the plan: one Main Opp and one TDA Run per scenario, then one DSO run picks them all up */
            create: (body, cfg) => {
                const req = store.loadRequest(body.sessionId);
                if (req.stage === 'creating' || req.stage === 'created') {
                    const made = store.runsFor(req.id);
                    const stale = req.stage === 'creating' && !made.length && Date.now() - (req.state.creatingAt || 0) > CREATE_STALE_MS;
                    if (!stale) return createdReply(req, made); // a create that died before its first run may be retried
                }
                if (req.archived) fail('TDA_ARCHIVED', 'This request is archived. Restore it from the request library before creating records.');
                if (!req.state.plan) fail('TDA_NO_PLAN', 'There is no approved plan to create yet.');
                const plan = plans.normalize(req.state.plan);
                const check = plans.validate(plan); // re-check: data may have changed since the preview
                if (check.errors.length) fail('TDA_PLAN_INVALID', check.errors.join(' '));

                req.stage = 'creating';
                req.state.creatingAt = Date.now();
                store.saveRequest(req); // claim: a second create click returns the runs instead of making more
                const tranIds = plans.tranIds(tranIdNow(), plan.scenarios.length);
                const dso = { script: cfg.dsoScript, deploy: cfg.dsoDeploy };
                const runs = [];
                let failure = null;
                plan.scenarios.forEach((sc, i) => {
                    if (failure) return;
                    try {
                        const oppId = opportunity.createOpportunity(sc, cfg.oppDefaults, tranIds[i], req.ticket);
                        const state = { plan: sc, dso: dso, created: { oppId: oppId, tranId: tranIds[i], taskId: null, busy: true } };
                        const id = store.createRun({ requestId: req.id, index: i + 1, scenario: sc.name, name: tranIds[i] + ' ' + sc.name, oppId: oppId, stage: 'waiting_dso', message: 'Waiting for the DSO script.', state: state });
                        runs.push({ id: id, requestId: req.id, index: i + 1, scenario: sc.name, oppId: oppId, stage: 'waiting_dso', message: 'Waiting for the DSO script.', open: true, state: state });
                    } catch (e) {
                        failure = (plan.scenarios.length > 1 ? 'Scenario ' + (i + 1) + ' (' + sc.name + '): ' : '') + (e.name || 'ERROR') + ': ' + (e.message || String(e));
                        log.error('TDA create scenario ' + (i + 1), e);
                    }
                });
                const oppRuns = runs.slice();

                // Purchase orders (BZN-854): made now, received now if asked; nothing waits on a script, so the run closes at once
                (plan.purchase_orders || []).forEach((po, j) => {
                    if (failure) return;
                    const index = plan.scenarios.length + j + 1;
                    try {
                        const created = purchaseOrders.build(po);
                        const state = { kind: 'po', po: po, created: created };
                        const st = purchaseOrders.status(state);
                        const id = store.createRun({ requestId: req.id, index: index, scenario: po.name, name: (created.tranId || 'PO') + ' ' + po.name, stage: st.stage, message: st.message, open: false, state: state });
                        runs.push({ id: id, requestId: req.id, index: index, scenario: po.name, oppId: null, stage: st.stage, message: st.message, open: false, state: state });
                    } catch (e) {
                        failure = 'Purchase order ' + (j + 1) + ' (' + po.name + '): ' + (e.name || 'ERROR') + ': ' + (e.message || String(e));
                        log.error('TDA create purchase order ' + (j + 1), e);
                    }
                });

                // One DSO run takes every flagged Opportunity; a busy deployment is retried by status / the background script
                if (oppRuns.length) {
                    const started = runner.startDso(cfg.dsoScript, cfg.dsoDeploy);
                    if (started.taskId) oppRuns.forEach((r) => { r.state.created.taskId = started.taskId; r.state.created.busy = false; store.saveRun(r); });
                }
                req.stage = runs.length ? 'created' : 'plan';
                req.state.createError = failure;
                store.saveRequest(req);
                log.audit('TDA created records', { request: req.id, runs: runs.map((r) => ({ run: r.id, opp: r.oppId, po: r.state.kind === 'po' ? r.state.created.poId : undefined })), failure: failure });
                if (!runs.length) fail('TDA_CREATE_FAILED', failure || 'Nothing was created.');
                return createdReply(req, runs);
            },

            /** Move every run of the request forward and report. Top level = first scenario (the current page reads that); runs = all */
            status: (body) => {
                const req = store.loadRequest(body.sessionId);
                const runs = store.runsFor(req.id);
                if (!runs.length) fail('TDA_NOT_CREATED', 'Nothing has been created for this request yet.');
                const list = runs.map((run) => {
                    try { return advancer.advance(run); } catch (e) {
                        log.error('TDA status run ' + run.id, e);
                        return { runId: run.id, scenario: run.scenario, stage: run.stage || 'error', message: 'Could not check this run just now (' + (e.name || 'ERROR') + ': ' + (e.message || e) + ').', documents: [], open: run.open };
                    }
                });
                const acReview = (req.state.plan && req.state.plan.ac_review) || [];
                return Object.assign({}, list[0], { sessionId: String(req.id), acReview: acReview, runs: list, warning: req.state.createError || null });
            },

            /** Newest requests with each run's stage, for the sidebar in any tab or browser; mine = only the current user's */
            list_requests: (body) => {
                const me = runtime.getCurrentUser().id; // the person signed in (the deployment runs as Administrator, but owner is still them)
                return {
                    me: me, mine: body.mine === true,
                    requests: store.listRequests(Math.min(Number(body.limit) || 30, 100), body.mine === true ? me : null).map((r) => Object.assign({ sessionId: String(r.id) }, r))
                };
            },

            /** Archive (archived: true) or restore (false) a request: only the TDA Request record changes */
            archive_request: (body) => {
                const req = store.loadRequest(body.sessionId);
                const on = body.archived !== false;
                store.setArchived(req.id, on);
                log.audit('TDA request ' + (on ? 'archived' : 'restored'), { request: req.id, by: runtime.getCurrentUser().id });
                return { sessionId: String(req.id), archived: on };
            },

            /** Post the comment the tester previewed on the request's own ticket (never one from the browser); keep it on the request */
            post_jira_comment: (body) => {
                const req = store.loadRequest(body.sessionId);
                if (!req.ticket) fail('TDA_NO_TICKET', 'This request has no Jira ticket to comment on.');
                const posted = jira.postComment(req.ticket, body.body);
                const user = runtime.getCurrentUser();
                const comment = { id: posted.id, url: posted.url, body: String(body.body).trim(), postedAt: new Date().toISOString(), by: user.name || '' };
                req.state.jiraComments = (req.state.jiraComments || []).concat([comment]);
                store.saveRequest(req);
                log.audit('TDA Jira comment posted', { request: req.id, ticket: req.ticket, comment: posted.id, by: user.id });
                return { sessionId: String(req.id), ticket: req.ticket, comment: comment };
            },

            /** Everything needed to reopen a request: ticket, chat, plan, runs */
            get_request: (body) => {
                const req = store.loadRequest(body.sessionId);
                const plan = req.state.plan ? plans.normalize(req.state.plan) : null;
                const out = {
                    sessionId: String(req.id), ticket: req.ticket, stage: req.stage, title: req.title, archived: !!req.archived,
                    jiraComments: req.state.jiraComments || [],
                    chat: chatHistory(req.state.messages),
                    planSource: req.state.planSource || null,
                    acceptanceCriteria: req.state.acceptanceCriteria || [],
                    warning: req.state.createError || null,
                    runs: store.runsFor(req.id).map((r) => ({ runId: r.id, index: r.index, scenario: r.scenario, stage: r.stage, message: r.message, open: r.open, oppId: r.oppId, oppUrl: link('opportunity', r.oppId) }))
                };
                if (plan) Object.assign(out, planReply(plan, plans.validate(plan), ''), { status: req.stage });
                return out;
            }
        };

        const onRequest = (context) => {
            if (runtime.envType === runtime.EnvType.PRODUCTION) {
                context.response.write('The Test Data Assistant only runs in sandbox accounts.');
                return;
            }
            if (context.request.method === 'GET') {
                try {
                    context.response.write(renderPage(String((context.request.parameters || {}).page || '')));
                } catch (e) {
                    log.error('TDA page', e);
                    context.response.write('<p style="font-family:Arial;color:#9a1f00">Test Data Assistant page could not load: ' +
                        String((e.name || 'ERROR') + ': ' + (e.message || e)).replace(/</g, '&lt;') + '</p>');
                }
                return;
            }
            context.response.setHeader({ name: 'Content-Type', value: 'application/json' });
            try {
                const body = JSON.parse(context.request.body || '{}');
                const fn = actions[body.action];
                if (!fn) fail('TDA_BAD_ACTION', 'Unknown action.');
                const needsClaude = body.action === 'ask' || body.action === 'continue';
                context.response.write(JSON.stringify(fn(body, NO_CONFIG.indexOf(body.action) >= 0 ? null : getConfig(needsClaude))));
            } catch (e) {
                log.error('TDA ' + (e.name || 'error'), e);
                context.response.write(JSON.stringify({ error: (e.name || 'ERROR') + ': ' + (e.message || String(e)) }));
            }
        };

        return { onRequest };
    });
