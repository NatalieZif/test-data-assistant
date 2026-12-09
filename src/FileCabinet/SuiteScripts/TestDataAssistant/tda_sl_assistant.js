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
 */
define(['N/runtime', 'N/cache', 'N/url', 'N/error', 'N/log', 'N/file', 'N/encode', './tda_claude', './tda_lookups', './tda_opportunity', './tda_runner', './tda_site_opps', './tda_jira'],
    (runtime, cache, url, error, log, file, encode, claude, lookups, opportunity, runner, siteOpps, jira) => {

        const URL_PLACEHOLDER = /\{\{TDA_SUITELET_URL\}\}/g;

        // Prototype fallbacks: used only when the deployment parameter is blank
        const TOOL_FOLDER = '/SuiteScripts/TestDataAssistant/';
        const FALLBACK = {
            pageFile: TOOL_FOLDER + 'tda_test_page.html',
            oppDefaultsFile: TOOL_FOLDER + 'opp-defaults.json',
            skillFile: TOOL_FOLDER + 'skill/SKILL.md',
            dsoScript: 'customscript_rfs23_cwgp_mr_createdso',
            dsoDeploy: 'customdeploy_amp_mr_createdsofromtool'
        };
        const PLAN_FILE = /^[\w.-]+\.json$/; // load_plan only reads files in plans/

        const CACHE_NAME = 'tda_sessions';
        const CACHE_TTL = 7200;
        const MAX_SESSION_CHARS = 450000; // N/cache values must stay under 500 KB

        const PARAMS = {
            model: 'custscript_tda_model',
            oppDefaults: 'custscript_tda_opp_defaults',
            dsoScript: 'custscript_tda_dso_script',
            dsoDeploy: 'custscript_tda_dso_deploy',
            pageFile: 'custscript_tda_page_file'
        };

        /** Load the page from the File Cabinet (path or internal ID) and point it at this deployment */
        const renderPage = () => {
            const s = runtime.getCurrentScript();
            const ref = String(s.getParameter({ name: PARAMS.pageFile }) || '').trim() || FALLBACK.pageFile;
            const id = /^\d+$/.test(ref) ? Number(ref) : ref.replace(/^\//, '');
            const html = file.load({ id: id }).getContents();
            const selfUrl = url.resolveScript({ scriptId: s.id, deploymentId: s.deploymentId });
            return html.replace(URL_PLACEHOLDER, selfUrl);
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

        /** needsClaude: ask/continue need the skill file; load_plan/create/status don't */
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

        // ---- session state (N/cache) ----
        const store = () => cache.getCache({ name: CACHE_NAME, scope: cache.Scope.PRIVATE });
        const newId = () => 'tda' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

        const load = (id) => {
            const raw = id && store().get({ key: id });
            if (!raw) throw error.create({ name: 'TDA_SESSION_EXPIRED', message: 'This chat has expired. Start a new one.' });
            return JSON.parse(raw);
        };

        const save = (id, state) => {
            const raw = JSON.stringify(state);
            if (raw.length > MAX_SESSION_CHARS) throw error.create({ name: 'TDA_SESSION_TOO_LARGE', message: 'This chat is too long to keep. Start a new one.' });
            store().put({ key: id, value: raw, ttl: CACHE_TTL });
        };

        // ---- helpers ----
        const pad = (n) => String(n).padStart(2, '0');
        const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
        const tranIdNow = () => {
            const d = new Date();
            return 'TDA ' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
        };

        const link = (type, id) => (id ? url.resolveRecord({ recordType: type, recordId: id }) : null);

        const CLAIM_STALE_MS = 5 * 60 * 1000; // a claim this old with Site Opps missing means creation was cut off

        /**
         * Make sure this run's Site Opps exist exactly once. Another status call may be creating them right now
         * (second poll loop, second tab), so: reuse what NetSuite already has, and claim the run before creating.
         * Returns null when state.siteOpps is set, or { stage, message } to report instead.
         */
        const ensureSiteOpps = (sessionId, state, bsoId) => {
            if (state.siteOpps) return null;
            const planned = state.plan.site_opps.length;
            const existing = siteOpps.existingSiteOpps(state.plan, bsoId);

            if (existing.length > planned) {
                return { stage: 'error', message: 'Found ' + existing.length + ' Site Opps on BSO ' + bsoId + ' but the plan has ' + planned + '. Check them before going on.' };
            }
            if (existing.length === planned) { // already made (by another call): adopt them
                state.siteOpps = existing;
                state.fso = { taskId: null, busy: true };
                save(sessionId, state);
                return null;
            }
            if (existing.length || state.siteOppsClaim) { // another call is creating them now
                const age = Date.now() - (state.siteOppsClaim || 0);
                if (state.siteOppsClaim && age > CLAIM_STALE_MS) {
                    return { stage: 'error', message: 'Site Opp creation stopped part way: ' + existing.length + ' of ' + planned + ' exist on BSO ' + bsoId + '. Check them before going on.' };
                }
                return { stage: 'waiting_site_opps', message: 'Creating Site Opps (' + existing.length + ' of ' + planned + ')…' };
            }

            state.siteOppsClaim = Date.now();
            save(sessionId, state); // claim before the first record save
            state.siteOpps = siteOpps.createSiteOpps(state.plan, bsoId, state.created.tranId || state.created.oppId);
            state.fso = { taskId: null, busy: true };
            save(sessionId, state);
            log.audit('TDA created Site Opps', state.siteOpps);
            return null;
        };

        /** One Claude step; a plan that fails validation goes straight back to Claude to fix */
        const runStep = (state, cfg) => {
            const r = claude.step(state, cfg, lookups.runTool);
            if (r.status !== 'plan') return r;
            const check = opportunity.validatePlan(r.plan);
            if (check.errors.length) {
                claude.rejectPlan(state, check.errors);
                return { status: 'working', text: 'Fixing the plan: ' + check.errors.join(' ') };
            }
            state.plan = r.plan;
            return {
                status: 'plan',
                text: r.text,
                plan: r.plan,
                customer: check.customer,
                items: check.items
            };
        };

        // ---- actions ----
        const actions = {
            /** Live read of the Jira ticket, so the page shows the real acceptance criteria */
            load_ticket: (body) => jira.readTicket(body.ticket),
            /** Prototype: Claude's plan was written to plans/<file>.json; check it exactly like a plan Claude returns live */
            load_plan: (body) => {
                const name = String(body.file || '').trim();
                if (!PLAN_FILE.test(name)) throw error.create({ name: 'TDA_BAD_PLAN_FILE', message: 'Plan file must be a .json file name in ' + TOOL_FOLDER + 'plans/.' });
                let doc;
                try { doc = JSON.parse(file.load({ id: TOOL_FOLDER + 'plans/' + name }).getContents()); } catch (e) {
                    if (e.name === 'RCRD_DSNT_EXIST' || /does not exist/i.test(e.message)) throw error.create({ name: 'TDA_NO_PLAN', message: 'No plan for this ticket yet.' });
                    throw error.create({ name: 'TDA_PLAN_FILE', message: 'Could not read plans/' + name + ': ' + (e.message || e) });
                }
                const check = opportunity.validatePlan(doc.plan);
                if (check.errors.length) throw error.create({ name: 'TDA_PLAN_INVALID', message: check.errors.join(' ') });
                const id = newId();
                const state = { messages: [], plan: doc.plan, planSource: { file: name, generatedBy: doc.generated_by, generatedAt: doc.generated_at, ticket: doc.ticket, ticketSummary: doc.ticket_summary, ticketType: doc.ticket_type } };
                save(id, state);
                return { sessionId: id, status: 'plan', text: doc.text || doc.plan.summary, plan: doc.plan, customer: check.customer, items: check.items, planSource: state.planSource, acceptanceCriteria: doc.acceptance_criteria || [] };
            },
            ask: (body, cfg) => {
                const id = body.sessionId || newId();
                const state = body.sessionId ? load(id) : { messages: [] };
                if (state.created) throw error.create({ name: 'TDA_ALREADY_CREATED', message: 'This chat already created its Opportunity. Start a new one.' });
                claude.addUserMessage(state, String(body.text || '').slice(0, 4000));
                state.plan = null;
                const r = runStep(state, cfg);
                save(id, state);
                return Object.assign({ sessionId: id }, r);
            },
            continue: (body, cfg) => {
                const state = load(body.sessionId);
                const r = runStep(state, cfg);
                save(body.sessionId, state);
                return Object.assign({ sessionId: body.sessionId }, r);
            },
            create: (body, cfg) => {
                const state = load(body.sessionId);
                if (state.created) return { sessionId: body.sessionId, created: state.created };
                if (!state.plan) throw error.create({ name: 'TDA_NO_PLAN', message: 'There is no approved plan to create yet.' });
                const check = opportunity.validatePlan(state.plan); // re-check: data may have changed since the preview
                if (check.errors.length) throw error.create({ name: 'TDA_PLAN_INVALID', message: check.errors.join(' ') });

                const tranId = tranIdNow();
                const oppId = opportunity.createOpportunity(state.plan, cfg.oppDefaults, tranId);
                const started = runner.startDso(cfg.dsoScript, cfg.dsoDeploy);
                state.created = { oppId: oppId, tranId: tranId, taskId: started.taskId || null, busy: !!started.busy };
                save(body.sessionId, state);
                log.audit('TDA created Opportunity', { oppId: oppId, taskId: started.taskId, busy: !!started.busy });
                return { sessionId: body.sessionId, created: state.created, oppUrl: link('opportunity', oppId) };
            },
            status: (body, cfg) => {
                const state = load(body.sessionId);
                if (!state.created) throw error.create({ name: 'TDA_NOT_CREATED', message: 'Nothing has been created in this chat yet.' });
                if (state.created.busy) { // deployment was busy at create time: try again
                    const started = runner.startDso(cfg.dsoScript, cfg.dsoDeploy);
                    if (started.taskId) { state.created.taskId = started.taskId; state.created.busy = false; save(body.sessionId, state); }
                }
                const s = runner.chainStatus(state.created.oppId, state.created.taskId);
                if (state.created.busy) { s.stage = 'waiting_dso'; s.message = 'The DSO deployment is busy; trying again.'; }
                s.links = {
                    opp: link('opportunity', s.oppId),
                    dso: link('salesorder', s.dsoId),
                    bso: link('customsale_rsm_blanket_order_bso', s.bsoId)
                };

                // BZN-852: Main Opp -> DSO -> BSO is done; now the Site Opps (once) and their FSOs
                const sites = (state.plan && state.plan.site_opps) || [];
                const pending = (s.stage === 'done' && sites.length) ? ensureSiteOpps(body.sessionId, state, s.bsoId) : null;
                if (pending) {
                    s.stage = pending.stage;
                    s.message = pending.message;
                } else if (s.stage === 'done' && sites.length) {
                    // Start the tool FSO deployment the same way create starts the DSO one; retry on later polls if it was busy
                    if (state.fso && state.fso.busy && !state.siteOpps.some((x) => x.error)) {
                        const started = runner.startDso(siteOpps.FSO_SCRIPT, siteOpps.FSO_DEPLOY);
                        if (started.taskId) { state.fso = { taskId: started.taskId, busy: false }; log.audit('TDA started FSO deployment', started.taskId); }
                        save(body.sessionId, state);
                    }
                    const failed = state.siteOpps.find((x) => x.error);
                    const licenseIds = state.plan.lines.filter((l) => l.term_months > 0).map((l) => l.item_id);
                    const f = siteOpps.fsoStatus(state.siteOpps.filter((x) => x.id).map((x) => x.requestId), licenseIds);
                    s.siteOpps = state.siteOpps;
                    s.fsos = f.fsos;
                    if (failed) { s.stage = 'error'; s.message = 'Site Opp "' + failed.label + '" failed: ' + failed.error; }
                    else if (f.fsos.length < sites.length) {
                        const fts = state.fso && state.fso.taskId ? runner.taskStatus(state.fso.taskId) : null;
                        s.fsoTaskStatus = fts;
                        if (fts === 'FAILED') { s.stage = 'error'; s.message = 'The FSO script run failed. Check its execution log.'; }
                        else if (fts === 'COMPLETE') { s.stage = 'error'; s.message = 'The FSO script finished with ' + f.fsos.length + ' of ' + sites.length + ' FSOs. Check the Site Opps match the tool FSO search.'; }
                        else { s.stage = 'waiting_fso'; s.message = f.fsos.length + ' of ' + sites.length + ' FSOs created; ' + (state.fso && state.fso.busy ? 'the FSO deployment is busy, trying again.' : 'waiting for the FSO script (' + (fts || 'queued') + ').'); }
                    }
                    else { s.message = 'DSO, BSO, ' + sites.length + ' Site Opps and ' + f.fsos.length + ' FSOs created.'; }
                    s.checks = [
                        { check: 'DSO and BSO created from the Main Opp', pass: !!(s.dsoId && s.bsoId) },
                        { check: sites.length + ' Site Opps -> ' + sites.length + ' FSOs from the same BSO', pass: f.fsos.length === sites.length, pending: s.stage === 'waiting_fso' }
                    ];
                    if (licenseIds.length) s.checks.push({ check: 'License lines stay off the FSOs', pass: f.fsos.length > 0 && f.licenseLinesOnFsos === 0, pending: !f.fsos.length });
                }

                // One list of every test document, for the page's results panel
                const n = s.names || {};
                s.documents = [
                    { type: 'Main Opportunity', tranid: n.opp_tranid, id: s.oppId, url: s.links.opp },
                    { type: 'Deal Sales Order (DSO)', tranid: n.dso_tranid, id: s.dsoId, url: s.links.dso },
                    { type: 'Blanket Sales Order (BSO)', tranid: n.bso_tranid, id: s.bsoId, url: s.links.bso }
                ].concat((s.siteOpps || []).map((x) => ({ type: 'Site Opportunity - ' + x.label, tranid: x.tranid, id: x.id, url: link('opportunity', x.id), error: x.error })))
                    .concat((s.fsos || []).map((x) => ({ type: 'Fulfillment Sales Order (FSO) - ' + ((s.siteOpps || []).find((so) => so.requestId === x.request_id) || {}).label, tranid: x.tranid, id: x.id, url: link('salesorder', x.id), status: x.status })))
                    .filter((d) => d.id);
                s.acReview = (state.plan && state.plan.ac_review) || [];
                return s;
            }
        };

        const onRequest = (context) => {
            if (runtime.envType === runtime.EnvType.PRODUCTION) {
                context.response.write('The Test Data Assistant only runs in sandbox accounts.');
                return;
            }
            if (context.request.method === 'GET') {
                try {
                    context.response.write(renderPage());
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
                if (!fn) throw error.create({ name: 'TDA_BAD_ACTION', message: 'Unknown action.' });
                const needsClaude = body.action === 'ask' || body.action === 'continue';
                context.response.write(JSON.stringify(fn(body, (body.action === 'load_plan' || body.action === 'load_ticket') ? null : getConfig(needsClaude))));
            } catch (e) {
                log.error('TDA ' + (e.name || 'error'), e);
                context.response.write(JSON.stringify({ error: (e.name || 'ERROR') + ': ' + (e.message || String(e)) }));
            }
        };


        return { onRequest };
    });
