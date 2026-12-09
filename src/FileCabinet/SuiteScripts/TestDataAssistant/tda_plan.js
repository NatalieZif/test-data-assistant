/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - plans hold several scenarios (one Main Opp each); single-Opp plans still load as one scenario
 *  9 December 2026     Gracie Fogarty          BZN-856: transaction_type kept when a single plan becomes a scenario
 *  9 December 2026     Gracie Fogarty          BZN-854: purchase_orders in the plan (a plan may be POs only); checked with the scenarios
 */
define(['./tda_opportunity', './tda_purchase_orders'], (opportunity, purchaseOrders) => {

    const MAX_SCENARIOS = 5;
    const SCENARIO_FIELDS = ['transaction_type', 'customer_id', 'converted_address_id', 'memo', 'start_date', 'end_date', 'multi_year', 'lines', 'site_opps'];

    /**
     * Any plan -> { summary, ac_review, scenarios: [{ name, covers_acs, summary, ...one Main Opp plan }] }.
     * A plan without scenarios (saved plan files, older chats) becomes one scenario covering every AC.
     * purchase_orders (BZN-854) is kept as given; plans from before it have none.
     */
    const normalizePos = (pos) => (Array.isArray(pos) ? pos : []).map((p, i) => Object.assign({}, p, {
        name: String(p.name || '').trim() || 'Purchase order ' + (i + 1),
        covers_acs: Array.isArray(p.covers_acs) ? p.covers_acs : []
    }));
    const normalize = (plan) => {
        if (!plan || typeof plan !== 'object') return { summary: '', ac_review: [], scenarios: [], purchase_orders: [] };
        const acReview = Array.isArray(plan.ac_review) ? plan.ac_review : [];
        if (Array.isArray(plan.scenarios)) {
            return {
                summary: plan.summary || '',
                ac_review: acReview,
                scenarios: plan.scenarios.map((s, i) => Object.assign({}, s, {
                    name: String(s.name || '').trim() || 'Scenario ' + (i + 1),
                    covers_acs: Array.isArray(s.covers_acs) ? s.covers_acs : [],
                    site_opps: Array.isArray(s.site_opps) ? s.site_opps : []
                })),
                purchase_orders: normalizePos(plan.purchase_orders)
            };
        }
        const one = { name: 'Scenario 1', covers_acs: acReview.map((a, i) => i + 1), summary: plan.summary || '' };
        SCENARIO_FIELDS.forEach((k) => { if (plan[k] !== undefined) one[k] = plan[k]; });
        one.site_opps = Array.isArray(one.site_opps) ? one.site_opps : [];
        return { summary: plan.summary || '', ac_review: acReview, scenarios: [one], purchase_orders: [] };
    };

    /**
     * Check every scenario the way a single plan was checked.
     * Returns { errors, checks: [{ customer, items }] } - errors are prefixed with the scenario so Claude knows which to fix.
     */
    const validate = (plan) => {
        const n = plan.scenarios.length;
        const pos = plan.purchase_orders || [];
        if (!n && !pos.length) return { errors: ['The plan has nothing to build: no scenarios and no purchase orders.'], checks: [] };
        if (n > MAX_SCENARIOS) return { errors: ['The plan has ' + n + ' scenarios; the limit is ' + MAX_SCENARIOS + '.'], checks: [] };
        if (pos.length > purchaseOrders.MAX_POS) return { errors: ['The plan has ' + pos.length + ' purchase orders; the limit is ' + purchaseOrders.MAX_POS + '.'], checks: [] };
        const errors = [];
        const names = {};
        const checks = plan.scenarios.map((s, i) => {
            const label = n > 1 ? 'Scenario ' + (i + 1) + ' (' + s.name + '): ' : '';
            if (names[s.name.toLowerCase()]) errors.push(label + 'another scenario has the same name.');
            names[s.name.toLowerCase()] = true;
            const c = opportunity.validatePlan(s);
            (c.errors || []).forEach((e) => errors.push(label + e));
            return { customer: c.customer, items: c.items || {} };
        });
        pos.forEach((p, i) => {
            const label = 'Purchase order ' + (i + 1) + ' (' + p.name + '): ';
            if (names[p.name.toLowerCase()]) errors.push(label + 'a scenario or another purchase order has the same name.');
            names[p.name.toLowerCase()] = true;
            const c = purchaseOrders.validate(p);
            c.errors.forEach((e) => errors.push(label + e));
            checks.push({ customer: null, items: c.items || {}, po: true });
        });
        return { errors, checks };
    };

    /** Items from every scenario in one lookup map, for the page */
    const allItems = (checks) => Object.assign({}, ...checks.map((c) => c.items || {}));

    /** Main Opp tranid per scenario: one scenario keeps "TDA <date>-<time>"; several get -A, -B, ... */
    const tranIds = (base, count) => Array.from({ length: count }, (x, i) => (count > 1 ? base + '-' + String.fromCharCode(65 + i) : base));

    /**
     * Old reply shape for the current page: the first scenario's fields at the top, plus ac_review and summary.
     * The page reads plan.lines / plan.site_opps / plan.ac_review directly.
     */
    const firstScenarioView = (plan) => Object.assign({}, plan.scenarios[0] || {}, { ac_review: plan.ac_review, summary: plan.summary || (plan.scenarios[0] || {}).summary });

    return { normalize, validate, allItems, tranIds, firstScenarioView, MAX_SCENARIOS };
});
