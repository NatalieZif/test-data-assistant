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
 *  8 December 2026     Gracie Fogarty          Initial Development - validate Claude's plan and create the test Opportunity
 */
define(['N/record', 'N/query'], (record, query) => {

    const MAX_LINES = 50;
    const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

    /** 'YYYY-MM-DD' -> local Date, or null if not a real date */
    const toDate = (s) => {
        if (!ISO_DATE.test(String(s))) return null;
        const [y, m, d] = s.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
    };

    /** Shape checks that need no NetSuite lookups */
    const checkShape = (plan) => {
        const errors = [];
        if (!plan || typeof plan !== 'object') return ['No plan was returned.'];
        if (!Number.isInteger(plan.customer_id)) errors.push('Customer ID is missing.');
        const start = toDate(plan.start_date);
        const end = toDate(plan.end_date);
        if (!start || !end) errors.push('Opportunity start and end dates must be real YYYY-MM-DD dates.');
        else if (start > end) errors.push('Opportunity start date is after its end date.');
        const lines = Array.isArray(plan.lines) ? plan.lines : [];
        if (!lines.length) errors.push('The plan has no lines.');
        if (lines.length > MAX_LINES) errors.push('The plan has ' + lines.length + ' lines; the limit is ' + MAX_LINES + '.');
        lines.forEach((l, i) => {
            const n = 'Line ' + (i + 1) + ': ';
            if (!Number.isInteger(l.item_id)) errors.push(n + 'item ID is missing.');
            if (!Number.isInteger(l.quantity) || l.quantity <= 0) errors.push(n + 'quantity must be a whole number above 0.');
            if (typeof l.rate !== 'number' || l.rate < 0) errors.push(n + 'rate must be 0 or more.');
            const ls = toDate(l.start_date);
            const le = toDate(l.end_date);
            if (!ls || !le) errors.push(n + 'start and end dates must be real YYYY-MM-DD dates.');
            else if (ls > le) errors.push(n + 'start date is after its end date.');
        });
        return errors;
    };

    /** Full check: shape plus the customer and items really exist and are active. Returns { errors, customer, items } */
    const validatePlan = (plan) => {
        const errors = checkShape(plan);
        if (errors.length) return { errors };

        const cust = query.runSuiteQL({
            query: "SELECT id, entityid, companyname FROM customer WHERE id = ? AND isinactive = 'F'",
            params: [plan.customer_id]
        }).asMappedResults()[0];
        if (!cust) errors.push('Customer ' + plan.customer_id + ' does not exist or is inactive.');

        const ids = Array.from(new Set(plan.lines.map((l) => l.item_id)));
        const rows = query.runSuiteQL({
            query: "SELECT id, itemid, displayname, itemtype FROM item WHERE isinactive = 'F' AND id IN (" + ids.map(() => '?').join(',') + ')',
            params: ids
        }).asMappedResults();
        const items = {};
        rows.forEach((r) => { items[r.id] = r; });
        ids.filter((id) => !items[id]).forEach((id) => errors.push('Item ' + id + ' does not exist or is inactive.'));

        return { errors, customer: cust, items };
    };

    /**
     * Create the Opportunity. defaults = deployment JSON, e.g.
     * { "customform": 283, "custbody_oppty_type": 2, "custbody_amp_transaction_type": 6, "entitystatus": 13 }
     */
    const createOpportunity = (plan, defaults, tranId) => {
        const opp = record.create({ type: record.Type.OPPORTUNITY, isDynamic: true });
        if (defaults.customform) opp.setValue({ fieldId: 'customform', value: defaults.customform });
        opp.setValue({ fieldId: 'entity', value: plan.customer_id });
        Object.keys(defaults).filter((k) => k !== 'customform').forEach((k) => opp.setValue({ fieldId: k, value: defaults[k] }));

        opp.setValue({ fieldId: 'tranid', value: tranId });
        opp.setValue({ fieldId: 'custbody_rsm_start_date', value: toDate(plan.start_date) });
        opp.setValue({ fieldId: 'custbody_rsm_end_date', value: toDate(plan.end_date) });
        opp.setValue({ fieldId: 'custbody_so_multi_year', value: !!plan.multi_year });
        opp.setValue({ fieldId: 'custbody_tda_test_record', value: true });

        plan.lines.forEach((l) => {
            opp.selectNewLine({ sublistId: 'item' });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: l.item_id });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: l.quantity });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: l.rate });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'custcol_rfs23_cwgp_item_start_date', value: toDate(l.start_date) });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'custcol_rfs23_cwgp_item_end_date', value: toDate(l.end_date) });
            opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'custcol_amp_multi_year', value: !!l.multi_year });
            opp.commitLine({ sublistId: 'item' });
        });

        return opp.save({ enableSourcing: true, ignoreMandatoryFields: false });
    };

    return { validatePlan, checkShape, createOpportunity, toDate };
});
