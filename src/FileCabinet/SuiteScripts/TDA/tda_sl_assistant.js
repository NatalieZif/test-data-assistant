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
 */
define(['N/runtime', 'N/cache', 'N/url', 'N/error', 'N/log', 'N/file', './tda_claude', './tda_lookups', './tda_opportunity', './tda_runner'],
    (runtime, cache, url, error, log, file, claude, lookups, opportunity, runner) => {

        const URL_PLACEHOLDER = /\{\{TDA_SUITELET_URL\}\}/g;

        const CACHE_NAME = 'tda_sessions';
        const CACHE_TTL = 7200;
        const MAX_SESSION_CHARS = 450000; // N/cache values must stay under 500 KB

        const PARAMS = {
            skillId: 'custscript_tda_skill_id',
            skillVersion: 'custscript_tda_skill_version',
            model: 'custscript_tda_model',
            codeExecTool: 'custscript_tda_codeexec_tool',
            betaHeaders: 'custscript_tda_beta_headers',
            oppDefaults: 'custscript_tda_opp_defaults',
            dsoScript: 'custscript_tda_dso_script',
            dsoDeploy: 'custscript_tda_dso_deploy',
            pageFile: 'custscript_tda_page_file'
        };

        /** Load the page from the File Cabinet (path or internal ID) and point it at this deployment */
        const renderPage = () => {
            const s = runtime.getCurrentScript();
            const ref = String(s.getParameter({ name: PARAMS.pageFile }) || '').trim();
            if (!ref) throw error.create({ name: 'TDA_CONFIG', message: 'Set the ' + PARAMS.pageFile + ' deployment parameter to the page HTML file.' });
            const id = /^\d+$/.test(ref) ? Number(ref) : ref.replace(/^\//, '');
            const html = file.load({ id: id }).getContents();
            const selfUrl = url.resolveScript({ scriptId: s.id, deploymentId: s.deploymentId });
            return html.replace(URL_PLACEHOLDER, selfUrl);
        };

        const getConfig = () => {
            const s = runtime.getCurrentScript();
            const p = (k) => s.getParameter({ name: PARAMS[k] });
            const cfg = {
                skillId: p('skillId'),
                skillVersion: p('skillVersion') || 'latest',
                model: p('model') || 'claude-opus-5-5',
                codeExecTool: p('codeExecTool'),
                betaHeaders: p('betaHeaders'),
                dsoScript: p('dsoScript'),
                dsoDeploy: p('dsoDeploy')
            };
            const missing = ['skillId', 'codeExecTool', 'oppDefaults', 'dsoScript', 'dsoDeploy'].filter((k) => !(k === 'oppDefaults' ? p(k) : cfg[k]));
            if (missing.length) throw error.create({ name: 'TDA_CONFIG', message: 'Set these deployment parameters: ' + missing.map((k) => PARAMS[k]).join(', ') });
            try { cfg.oppDefaults = JSON.parse(p('oppDefaults')); } catch (e) {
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
        const tranIdNow = () => {
            const d = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            return 'TDA ' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
        };

        const link = (type, id) => (id ? url.resolveRecord({ recordType: type, recordId: id }) : null);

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

                const oppId = opportunity.createOpportunity(state.plan, cfg.oppDefaults, tranIdNow());
                const started = runner.startDso(cfg.dsoScript, cfg.dsoDeploy);
                state.created = { oppId: oppId, taskId: started.taskId || null, busy: !!started.busy };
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
                context.response.write(JSON.stringify(fn(body, getConfig())));
            } catch (e) {
                log.error('TDA ' + (e.name || 'error'), e);
                context.response.write(JSON.stringify({ error: (e.name || 'ERROR') + ': ' + (e.message || String(e)) }));
            }
        };


        return { onRequest };
    });
