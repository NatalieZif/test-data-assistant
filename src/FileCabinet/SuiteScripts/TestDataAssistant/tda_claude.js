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
 *  8 December 2026     Natalie Zifcak          BZN-852: find_addresses tool; plan adds AC review, Converted Address, memo, license terms, site_opps
 *  9 December 2026     Gracie Fogarty          API secret ID matches the SB2 secret: custsecrettda_anthropic_key
 *  9 December 2026     Gracie Fogarty          Skill text comes from the File Cabinet (no uploaded skill, container or code execution); today's date in the prompt
 *  9 December 2026     Gracie Fogarty          Plan tool takes scenarios: one Main Opp per scenario, each naming the ACs it covers
 *  9 December 2026     Gracie Fogarty          BZN-856: transaction_type (Sale / Sample / Free Pilot) on each scenario in the plan tool
 *  9 December 2026     Gracie Fogarty          BZN-854: purchase_orders in the plan tool
 */
define(['N/https', 'N/error'], (https, error) => {

    const API_URL = 'https://api.anthropic.com/v1/messages';
    const API_VERSION = '2026-10-21';
    const SECRET_ID = 'custsecrettda_anthropic_key'; // ID as created in SB2 (no underscore after custsecret)
    const PLAN_TOOL = 'submit_opportunity_plan';

    const SYSTEM_PROMPT = [
        'You build NetSuite test Opportunities for Amplify testers in the SB2 sandbox.',
        'Follow the skill below for the rules about which records, fields and values the test data needs.',
        'Only use customer, item and address IDs returned by the find_customer, find_items and find_addresses tools; never guess an ID.',
        'If the tester pastes Jira acceptance criteria, review every AC in ac_review and plan the test records that prove them (Main Opp, plus site_opps when the AC needs Site Opps / FSOs).',
        'A plan has one or more scenarios; each scenario is one Main Opp (with its own Site Opps) and lists the ACs it covers. Use one scenario unless the ACs need different set-ups, at most 5.',
        'Purchase orders go in purchase_orders (scenarios can then be empty); each lists the ACs it covers.',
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
            name: 'find_addresses',
            description: 'List the address-book entries on one customer (address_id, label, default_shipping). Use address_id for converted_address_id.',
            input_schema: {
                type: 'object',
                properties: { customer_id: { type: 'integer' } },
                required: ['customer_id'],
                additionalProperties: false
            }
        },
        {
            name: PLAN_TOOL,
            description: 'Submit the finished test plan for the tester to review: one scenario per Main Opportunity, one purchase_orders entry per PO. Dates are YYYY-MM-DD.',
            strict: true,
            input_schema: {
                type: 'object',
                properties: {
                    ac_review: {
                        type: 'array',
                        description: 'One entry per acceptance criterion',
                        items: {
                            type: 'object',
                            properties: {
                                ac: { type: 'string' },
                                verdict: { type: 'string', enum: ['build', 'verify', 'flag'] },
                                note: { type: 'string', description: 'Which test record proves it, or why it is flagged' }
                            },
                            required: ['ac', 'verdict', 'note'],
                            additionalProperties: false
                        }
                    },
                    scenarios: {
                        type: 'array',
                        description: 'One entry per Main Opportunity to build. Usually one; add more only when the ACs need different set-ups (e.g. with and without Site Opps).',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', description: 'Short name the tester sees, e.g. "3 schools, licenses off the FSOs"' },
                                covers_acs: { type: 'array', items: { type: 'integer' }, description: 'AC numbers (1-based, as in ac_review) this scenario proves' },
                                summary: { type: 'string', description: 'One sentence: customer, lines, Site Opps / FSOs' },
                                transaction_type: { type: 'string', enum: ['Sale', 'Sample', 'Free Pilot'], description: 'Sale unless an AC needs a Sample or Free Pilot. Sample and Free Pilot: rate 0 on every line. Sample: physical lines only and site_opps = [] (NetSuite makes its Site Opp when the BSO is created)' },
                                customer_id: { type: 'integer' },
                                converted_address_id: { type: 'integer', description: 'Address-book entry for the Main Opp (the default shipping entry unless asked)' },
                                memo: { type: 'string' },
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
                                            term_months: { type: 'integer', description: 'License lines: term in months (e.g. 36). Physical lines: 0' },
                                            service_years: { type: 'integer', description: 'License lines: service years (e.g. 3). Physical lines: 0' },
                                            why: { type: 'string' }
                                        },
                                        required: ['item_id', 'quantity', 'rate', 'start_date', 'end_date', 'multi_year', 'term_months', 'service_years', 'why'],
                                        additionalProperties: false
                                    }
                                },
                                site_opps: {
                                    type: 'array',
                                    description: 'Site Opps to create from the BSO once it exists, one per school/FSO. Empty when the AC needs no FSOs.',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            label: { type: 'string', description: 'School name, e.g. Elem School' },
                                            converted_address_id: { type: 'integer' },
                                            delivery_contact: { type: 'string', description: 'Person signing for delivery at this school' },
                                            lines: {
                                                type: 'array',
                                                items: {
                                                    type: 'object',
                                                    properties: {
                                                        item_id: { type: 'integer', description: 'A physical item_id from the Main Opp lines' },
                                                        quantity: { type: 'integer' }
                                                    },
                                                    required: ['item_id', 'quantity'],
                                                    additionalProperties: false
                                                }
                                            }
                                        },
                                        required: ['label', 'converted_address_id', 'delivery_contact', 'lines'],
                                        additionalProperties: false
                                    }
                                },
                            },
                            required: ['name', 'covers_acs', 'summary', 'transaction_type', 'customer_id', 'converted_address_id', 'memo', 'start_date', 'end_date', 'multi_year', 'lines', 'site_opps'],
                            additionalProperties: false
                        }
                    },
                    purchase_orders: {
                        type: 'array',
                        description: 'Purchase orders to create (BZN-854). Empty unless an AC needs a PO. Header values are fixed by the tool (BR Printers form, Inventory PO, location 266, Approved).',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', description: 'Short name the tester sees, e.g. "BR Printers PO, received"' },
                                covers_acs: { type: 'array', items: { type: 'integer' }, description: 'AC numbers (1-based, as in ac_review) this PO proves' },
                                vendor_id: { type: 'integer', description: '2916 (BR Printers Inc)' },
                                memo: { type: 'string', description: 'Starts with TDA, e.g. "TDA BZN-854 Dec 9"' },
                                receive: { type: 'boolean', description: 'true when an AC needs the PO received (every line in full, right after it saves)' },
                                lines: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            item_id: { type: 'integer' },
                                            quantity: { type: 'integer' },
                                            rate: { type: 'number' },
                                            expected_receipt_date: { type: 'string', description: 'YYYY-MM-DD' }
                                        },
                                        required: ['item_id', 'quantity', 'rate', 'expected_receipt_date'],
                                        additionalProperties: false
                                    }
                                }
                            },
                            required: ['name', 'covers_acs', 'vendor_id', 'memo', 'receive', 'lines'],
                            additionalProperties: false
                        }
                    },
                    summary: { type: 'string', description: 'One or two sentences describing the whole plan for the tester' }
                },
                required: ['ac_review', 'scenarios', 'purchase_orders', 'summary'],
                additionalProperties: false
            }
        }
    ];

    /** Skill file text without its YAML front matter (name/description are for uploaded skills only) */
    const skillBody = (text) => String(text || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

    /**
     * Build one Messages API request body from the session state.
     * cfg.skillText = SKILL.md from the File Cabinet; cfg.today = YYYY-MM-DD.
     * Instructions + skill are cached (tools and system rarely change); the date goes after the cache breakpoint.
     */
    const buildRequest = (state, cfg) => ({
        model: cfg.model,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: cfg.effort || 'medium' },
        system: [
            { type: 'text', text: SYSTEM_PROMPT + '\n\n<skill>\n' + skillBody(cfg.skillText) + '\n</skill>', cache_control: { type: 'ephemeral' } },
            { type: 'text', text: "Today's date is " + cfg.today + '. You cannot run code: where the skill says to run a command for the date, use this date.' }
        ],
        tools: TOOLS,
        messages: state.messages
    });

    /** Send one request; throws on non-200 so the Suitelet can show the real error */
    const send = (body, cfg) => {
        const headers = {
            'content-type': 'application/json',
            'anthropic-version': API_VERSION,
            'x-api-key': https.createSecureString({ input: '{' + SECRET_ID + '}' })
        };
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

    return { buildRequest, handleResponse, addUserMessage, rejectPlan, step, skillBody, PLAN_TOOL };
});
