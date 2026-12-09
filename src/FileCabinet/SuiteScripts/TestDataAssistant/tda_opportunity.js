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
 *  8 December 2026     Natalie Zifcak          Fix "error while processing item options" on save: set fields in the dev bridge's order (values first, dates last as text)
 *  8 December 2026     Natalie Zifcak          BZN-852: Converted Address, memo, SF order/line ids, license line terms; validate site_opps
 *  9 December 2026     Gracie Fogarty          BZN-856: transaction_type (Sale / Sample / Free Pilot) per plan; rate 0 for Sample / Free Pilot; Sample has no planned Site Opps
 *  9 December 2026     Gracie Fogarty          Look like Prod: fake Salesforce ids/links/PQ, PO number + date, invoice comments = bill-to, line bundle name + training id, no employee
 */
define(['N/record', 'N/query', 'N/format'], (record, query, format) => {

    const MAX_LINES = 50;
    const MAX_SITE_OPPS = 10;
    const PHYSICAL_TYPES = ['InvtPart', 'Assembly', 'Kit'];
    const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
    const TRANSACTION_TYPES = { 'Sale': 6, 'Sample': 4, 'Free Pilot': 1 }; // custbody_amp_transaction_type (customlist_amp_order_type_list)

    const SF_HOST = 'https://amplify--staging.sandbox.my.salesforce.com/'; // staging host: a fake id never points at Prod Salesforce

    /**
     * Fake Salesforce values from the Main Opp tranid ("TDA 20261209-094455", "-B" for scenario B).
     * Ids are 18 characters like real ones; "TD" marks them as test data. Site Opps reuse the same key.
     */
    const fakeSalesforce = (tranId) => {
        const m = /\d{2}(\d{6})-(\d{6})(?:-([A-Z]))?$/.exec(String(tranId));
        const key = m ? m[1] + m[2] : String(tranId).replace(/\D/g, '').slice(-12).padStart(12, '0');
        const letter = (m && m[3]) || 'A';
        return {
            key: key,
            letter: letter,
            oppId: '006TD' + letter + key,
            orderId: '801TD' + letter + key,
            pq: 'PQ TDA' + key.slice(0, 6) + '-' + key.slice(6) + (m && m[3] ? m[3] : '')
        };
    };

    /** The customer's default bill-to address as text, or null */
    const billTo = (customerId) => {
        const row = query.runSuiteQL({ query: 'SELECT BUILTIN.DF(defaultbillingaddress) AS bill FROM customer WHERE id = ?', params: [customerId] }).asMappedResults()[0];
        return (row && row.bill) || null;
    };

    /** Display names (item name if blank) by item id, for the line bundle name */
    const displayNames = (ids) => {
        const out = {};
        if (!ids.length) return out;
        query.runSuiteQL({ query: 'SELECT id, itemid, displayname FROM item WHERE id IN (' + ids.map(() => '?').join(',') + ')', params: ids })
            .asMappedResults().forEach((r) => { out[r.id] = r.displayname || r.itemid; });
        return out;
    };

    /** Plan's transaction type; plans from before BZN-856 are Sales */
    const transactionType = (plan) => (plan && plan.transaction_type) || 'Sale';

    /** 'YYYY-MM-DD' -> local Date, or null if not a real date */
    const toDate = (s) => {
        if (!ISO_DATE.test(String(s))) return null;
        const [y, m, d] = s.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
    };

    /** 'YYYY-MM-DD' -> date text in the user's date format, for setText / setCurrentSublistText */
    const dateText = (s) => format.format({ value: toDate(s), type: format.Type.DATE });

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
            if (!Number.isInteger(l.term_months) || l.term_months < 0) errors.push(n + 'term_months must be 0 (physical) or the license term in months.');
            if (!Number.isInteger(l.service_years) || l.service_years < 0) errors.push(n + 'service_years must be 0 (physical) or the license service years.');
        });
        if (!Number.isInteger(plan.converted_address_id)) errors.push('converted_address_id is missing: use find_addresses.');
        const sites = Array.isArray(plan.site_opps) ? plan.site_opps : [];
        const type = transactionType(plan);
        if (!TRANSACTION_TYPES[type]) errors.push('transaction_type must be Sale, Sample or Free Pilot.');
        if (type === 'Sample' || type === 'Free Pilot') {
            lines.forEach((l, i) => { if (typeof l.rate === 'number' && l.rate !== 0) errors.push('Line ' + (i + 1) + ': a ' + type + ' has rate 0 on every line.'); });
        }
        if (type === 'Sample') {
            if (sites.length) errors.push('A Sample has no planned Site Opps: NetSuite makes one automatically when the BSO is created. Set site_opps to [].');
            lines.forEach((l, i) => { if (l.term_months > 0) errors.push('Line ' + (i + 1) + ': a Sample has physical lines only (NetSuite\'s automatic Sample Site Opp can\'t take license lines).'); });
        }
        if (sites.length > MAX_SITE_OPPS) errors.push('The plan has ' + sites.length + ' Site Opps; the limit is ' + MAX_SITE_OPPS + '.');
        sites.forEach((so, i) => {
            const n = 'Site Opp ' + (i + 1) + ': ';
            if (!Number.isInteger(so.converted_address_id)) errors.push(n + 'converted_address_id is missing.');
            if (!String(so.delivery_contact || '').trim()) errors.push(n + 'delivery_contact is missing.');
            if (!Array.isArray(so.lines) || !so.lines.length) errors.push(n + 'has no lines.');
            (so.lines || []).forEach((l, j) => {
                if (!Number.isInteger(l.item_id)) errors.push(n + 'line ' + (j + 1) + ' item ID is missing.');
                if (!Number.isInteger(l.quantity) || l.quantity <= 0) errors.push(n + 'line ' + (j + 1) + ' quantity must be a whole number above 0.');
            });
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

        // Site Opps draw on the BSO, which only holds the Main Opp's physical lines: never ask for more than the Main Opp ordered
        const ordered = {};
        plan.lines.forEach((l, i) => { ordered[l.item_id] = (ordered[l.item_id] || 0) + l.quantity; });
        const drawn = {};
        (plan.site_opps || []).forEach((so, i) => so.lines.forEach((l) => {
            const it = items[l.item_id];
            if (!ordered[l.item_id]) errors.push('Site Opp ' + (i + 1) + ': item ' + l.item_id + ' is not on the Main Opp.');
            else if (it && PHYSICAL_TYPES.indexOf(it.itemtype) < 0) errors.push('Site Opp ' + (i + 1) + ': item ' + it.itemid + ' is not physical (' + it.itemtype + '); license lines never go on a Site Opp.');
            drawn[l.item_id] = (drawn[l.item_id] || 0) + l.quantity;
        }));
        Object.keys(drawn).filter((id) => ordered[id] && drawn[id] > ordered[id]).forEach((id) =>
            errors.push('Site Opps ask for ' + drawn[id] + ' of item ' + id + ' but the Main Opp only orders ' + ordered[id] + '.'));
        if (transactionType(plan) === 'Sample') {
            ids.filter((id) => items[id] && PHYSICAL_TYPES.indexOf(items[id].itemtype) < 0).forEach((id) =>
                errors.push('Item ' + items[id].itemid + ' is not physical (' + items[id].itemtype + '); a Sample has physical lines only.'));
        }

        return { errors, customer: cust, items };
    };

    /**
     * Create the Opportunity. defaults = deployment JSON, e.g.
     * { "customform": 283, "custbody_oppty_type": 2, "custbody_amp_transaction_type": 6, "entitystatus": 13 }
     */
    const createOpportunity = (plan, defaults, tranId, ticket) => {
        const opp = record.create({ type: record.Type.OPPORTUNITY, isDynamic: true });
        if (defaults.customform) opp.setValue({ fieldId: 'customform', value: defaults.customform });
        opp.setValue({ fieldId: 'entity', value: plan.customer_id });
        Object.keys(defaults).filter((k) => k !== 'customform').forEach((k) => opp.setValue({ fieldId: k, value: defaults[k] }));
        opp.setValue({ fieldId: 'custbody_amp_transaction_type', value: TRANSACTION_TYPES[transactionType(plan)] });
        if (transactionType(plan) === 'Sample') { // real SB2 Samples have no invoice or payment type
            opp.setValue({ fieldId: 'custbody_invoice_type', value: '' });
            opp.setValue({ fieldId: 'custbody_sfdc_payment_type', value: '' });
        }

        // Look like a Prod Main Opp from Salesforce (fake ids, staging links); employee stays empty
        const sf = fakeSalesforce(tranId);
        const bill = billTo(plan.customer_id);
        opp.setValue({ fieldId: 'employee', value: '' });
        opp.setValue({ fieldId: 'custbody_boomi_externalid', value: sf.oppId });
        opp.setValue({ fieldId: 'custbody_amp_sfdc_opportunity_link', value: SF_HOST + sf.oppId });
        opp.setValue({ fieldId: 'custbody_sf_orderurl', value: SF_HOST + sf.orderId });
        opp.setValue({ fieldId: 'custbodyamp_sfdc_opportunity_name', value: ('TDA ' + (ticket || 'Ad hoc') + ' - ' + (plan.name || tranId)).slice(0, 300) });
        opp.setValue({ fieldId: 'custbody_salesforce_pq_number', value: sf.pq });
        opp.setValue({ fieldId: 'custbodycwgp_ponumberopp', value: 'TDA-' + (ticket || 'AdHoc') });
        if (bill) opp.setValue({ fieldId: 'custbody_invoice_comments', value: bill });

        // Same order as the dev bridge, which saves this Opportunity without errors: all values first, dates last as text
        opp.setValue({ fieldId: 'tranid', value: tranId });
        opp.setValue({ fieldId: 'custbody_so_multi_year', value: !!plan.multi_year });
        opp.setValue({ fieldId: 'custbody_tda_test_record', value: true });
        opp.setValue({ fieldId: 'custbody_opp_converted_address', value: plan.converted_address_id });
        opp.setValue({ fieldId: 'custbody_sf_orderid', value: tranId.replace(/\W/g, '') });
        if (plan.memo) opp.setValue({ fieldId: 'memo', value: plan.memo });
        opp.setText({ fieldId: 'custbody_rsm_start_date', text: dateText(plan.start_date) });
        opp.setText({ fieldId: 'custbody_rsm_end_date', text: dateText(plan.end_date) });
        opp.setText({ fieldId: 'custbody_amp_customer_po_date', text: format.format({ value: new Date(), type: format.Type.DATE }) });

        const names = displayNames(Array.from(new Set(plan.lines.map((l) => l.item_id))));
        plan.lines.forEach((l, i) => {
            const set = (fieldId, value) => opp.setCurrentSublistValue({ sublistId: 'item', fieldId: fieldId, value: value });
            const setText = (fieldId, ymd) => opp.setCurrentSublistText({ sublistId: 'item', fieldId: fieldId, text: dateText(ymd) });
            opp.selectNewLine({ sublistId: 'item' });
            set('item', l.item_id);
            set('quantity', l.quantity);
            set('rate', l.rate);
            set('custcol_amp_multi_year', !!l.multi_year);
            set('custcol_sf_orderlineid', 'orderlineid' + (i + 1));
            if (names[l.item_id]) set('custcol_amp_bundlename', names[l.item_id]);
            set('custcol_trainingid', 'QL-TDA' + (i + 1));
            if (l.term_months > 0) { // license line: term + service years (+ flight dates below) drive the FVP lookup
                set('custcol_item_term', l.term_months);
                set('custcol_amp_service_years', l.service_years);
            }
            setText('custcol_rfs23_cwgp_item_start_date', l.start_date);
            setText('custcol_rfs23_cwgp_item_end_date', l.end_date);
            if (l.term_months > 0) {
                setText('custcol_atlas_flightstart_d', l.start_date);
                setText('custcol_atlas_flightend_d', l.end_date);
            }
            opp.commitLine({ sublistId: 'item' });
        });

        return opp.save({ enableSourcing: true, ignoreMandatoryFields: false });
    };

    return { validatePlan, checkShape, createOpportunity, toDate, dateText, transactionType, fakeSalesforce, TRANSACTION_TYPES, SF_HOST };
});
