/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 8 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  8 December 2026     Gracie Fogarty          Initial Development - Claude Messages API client (skill + lookup tools + plan tool)
 */
define(['N/https', 'N/error'], (https, error) => {

    const API_URL = 'https://api.anthropic.com/v1/messages';
    const API_VERSION = '2026-10-21';
    const SECRET_ID = 'custsecret_tda_anthropic_key';
    const PLAN_TOOL = 'submit_opportunity_plan';

    const SYSTEM_PROMPT = [
        'You build NetSuite test Opportunities for Amplify testers in the SB2 sandbox.',
        'Use the Amplify opportunity skill for the rules about which fields and values an Opportunity needs.',
        'Only use customer and item internal IDs returned by the find_customer and find_items tools; never guess an ID.',
        'When the plan is ready, call submit_opportunity_plan once. If the request is missing something you cannot sensibly default, ask the tester a short question instead.'
    ].join('\n');

    // Client-side tools the Suitelet executes; the plan tool is how Claude hands back the result
    const TOOLS = [
        {
            name: 'find_customer',
            description: 'Search active NetSuite customers by name or entity number. Returns up to 10 matches with internal IDs.',
            input_schema: {
                type: 'object',
                properties: { search: { type: 'string', description: 'Part of the customer name or entity ID' } },
                required: ['search'],
                additionalProperties: false
            }
        },
        {
            name: 'find_items',
            description: 'Search active NetSuite items by item name/number (ISBN) or display name. Returns up to 25 matches with internal IDs and item type.',
            input_schema: {
                type: 'object',
                properties: { search: { type: 'string', description: 'Part of the item name, ISBN or display name' } },
                required: ['search'],
                additionalProperties: false
            }
        },
        {
            name: PLAN_TOOL,
            description: 'Submit the finished Opportunity plan for the tester to review. Dates are YYYY-MM-DD.',
            strict: true,
            input_schema: {
                type: 'object',
                properties: {
                    customer_id: { type: 'integer' },
                    start_date: { type: 'string' },
                    end_date: { type: 'string' },
                    multi_year: { type: 'boolean' },
                    lines: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                item_id: { type: 'integer' },
                                quantity: { type: 'integer' },
                                rate: { type: 'number' },
                                start_date: { type: 'string' },
                                end_date: { type: 'string' },
                                multi_year: { type: 'boolean' },
                                why: { type: 'string' }
                            },
                            required: ['item_id', 'quantity', 'rate', 'start_date', 'end_date', 'multi_year', 'why'],
                            additionalProperties: false
                        }
                    },
                    summary: { type: 'string', description: 'One or two sentences describing the Opportunity for the tester' }
                },
                required: ['customer_id', 'start_date', 'end_date', 'multi_year', 'lines', 'summary'],
                additionalProperties: false
            }
        }
    ];

    /** Build one Messages API request body from the session state */
    const buildRequest = (state, cfg) => {
        const container = { skills: [{ type: 'custom', skill_id: cfg.skillId, version: cfg.skillVersion || 'latest' }] };
        if (state.containerId) container.id = state.containerId;
        return {
            model: cfg.model,
            max_tokens: 16000,
            thinking: { type: 'adaptive' },
            output_config: { effort: cfg.effort || 'medium' },
            system: SYSTEM_PROMPT,
            container: container,
            tools: [{ type: cfg.codeExecTool, name: 'code_execution' }].concat(TOOLS),
            messages: state.messages
        };
    };

    /** Send one request; throws on non-200 so the Suitelet can show the real error */
    const send = (body, cfg) => {
        const headers = {
            'content-type': 'application/json',
            'anthropic-version': API_VERSION,
            'x-api-key': https.createSecureString({ input: '{' + SECRET_ID + '}' })
        };
        if (cfg.betaHeaders) headers['anthropic-beta'] = cfg.betaHeaders;
        const res = https.post({ url: API_URL, headers: headers, body: JSON.stringify(body) });
        if (res.code !== 200) {
            throw error.create({ name: 'TDA_CLAUDE_HTTP_' + res.code, message: String(res.body).slice(0, 1000) });
        }
        return JSON.parse(res.body);
    };

    /**
     * Apply one API response to the state and run any lookup tools.
     * Returns { status: 'working' | 'plan' | 'message', plan?, text? }
     */
    const handleResponse = (state, msg, runTool) => {
        if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') {
            throw error.create({ name: 'TDA_CLAUDE_' + msg.stop_reason.toUpperCase(), message: 'Claude did not return a usable answer (' + msg.stop_reason + ').' });
        }
        if (msg.container && msg.container.id) state.containerId = msg.container.id;
        state.messages.push({ role: 'assistant', content: msg.content });

        const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

        // Server-side sampling loop hit its limit: resend as-is on the next step
        if (msg.stop_reason === 'pause_turn') return { status: 'working', text: text };

        if (msg.stop_reason === 'tool_use') {
            const calls = msg.content.filter((b) => b.type === 'tool_use');
            const planCall = calls.find((b) => b.name === PLAN_TOOL);
            if (planCall) {
                state.pendingPlanToolId = planCall.id;
                state.pendingOtherToolIds = calls.filter((b) => b !== planCall).map((b) => b.id);
                return { status: 'plan', plan: planCall.input, text: text };
            }
            const results = calls.map((b) => {
                try {
                    return { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(runTool(b.name, b.input)) };
                } catch (e) {
                    return { type: 'tool_result', tool_use_id: b.id, content: e.name + ': ' + e.message, is_error: true };
                }
            });
            state.messages.push({ role: 'user', content: results });
            return { status: 'working', text: text };
        }

        // end_turn without a plan: Claude is asking the tester something
        return { status: 'message', text: text || '(Claude ended without a plan or a question.)' };
    };

    /** tool_result blocks answering a submitted plan (and any calls made alongside it), so the history stays valid */
    const closePlan = (state, planMessage, isError) => {
        if (!state.pendingPlanToolId) return [];
        const out = [{ type: 'tool_result', tool_use_id: state.pendingPlanToolId, content: planMessage, is_error: !!isError }];
        (state.pendingOtherToolIds || []).forEach((id) => out.push({ type: 'tool_result', tool_use_id: id, content: 'Not run: the plan was submitted in the same turn.', is_error: true }));
        state.pendingPlanToolId = null;
        state.pendingOtherToolIds = [];
        return out;
    };

    /** Plan failed the Suitelet's checks: hand the errors back so Claude can fix it */
    const rejectPlan = (state, errors) => {
        state.messages.push({ role: 'user', content: closePlan(state, 'Plan rejected:\n- ' + errors.join('\n- '), true) });
    };

    /** Add the tester's message; closes out a submitted plan first */
    const addUserMessage = (state, text) => {
        const content = closePlan(state, 'Plan shown to the tester. They asked for changes.', false);
        content.push({ type: 'text', text: text });
        state.messages.push({ role: 'user', content: content });
    };

    /** One step of the conversation: one API call plus any lookups */
    const step = (state, cfg, runTool) => handleResponse(state, send(buildRequest(state, cfg), cfg), runTool);

    return { buildRequest, handleResponse, addUserMessage, rejectPlan, step, PLAN_TOOL };
});
