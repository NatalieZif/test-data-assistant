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
 *  9 December 2026     Gracie Fogarty          Initial Development - automatic checks for "verify" ACs, read live from NetSuite (Natalie's skill v2 doc item 6)
 */
define(['N/query'], (query) => {

    // Real item lines only: no tax, group end, discount/subtotal/description or kit component lines
    const ITEM_LINES = "tl.mainline = 'F' AND tl.taxline = 'F' AND tl.item IS NOT NULL AND tl.kitcomponent = 'F' " +
        "AND tl.itemtype NOT IN ('EndGroup', 'TaxItem', 'Discount', 'Subtotal', 'Description', 'Markup', 'Payment')";
    const PHYSICAL = /-NI[A-Z]*$/; // BSO physical items: -NI, -NIK (kit), -NIA (assembly)
    const MAX_LISTED = 3;

    const marks = (ids) => ids.map(() => '?').join(',');
    const money = (n) => (Math.round(Number(n || 0) * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
    const listed = (xs) => xs.slice(0, MAX_LISTED).join('; ') + (xs.length > MAX_LISTED ? '; and ' + (xs.length - MAX_LISTED) + ' more' : '');
    const check = (key, text, pass, actual, pending) => ({ key: key, check: text, pass: !pending && !!pass, pending: !!pending, actual: actual });

    /** Header total and dates by transaction id */
    const headers = (ids) => {
        const out = {};
        if (!ids.length) return out;
        query.runSuiteQL({
            query: 'SELECT id, foreigntotal AS total, custbody_rsm_start_date AS sd, custbody_rsm_end_date AS ed FROM transaction WHERE id IN (' + marks(ids) + ')',
            params: ids
        }).asMappedResults().forEach((r) => { out[r.id] = r; });
        return out;
    };

    /** Item lines by transaction id: [{ n, item, itemid, qty, sd, ed }] */
    const itemLines = (ids) => {
        const out = {};
        ids.forEach((id) => { out[id] = []; });
        if (!ids.length) return out;
        query.runSuiteQL({
            query: 'SELECT tl.transaction AS tran, tl.linesequencenumber AS n, tl.item, i.itemid, tl.quantity, ' +
                'tl.custcol_rfs23_cwgp_item_start_date AS sd, tl.custcol_rfs23_cwgp_item_end_date AS ed ' +
                'FROM transactionline tl JOIN item i ON i.id = tl.item WHERE tl.transaction IN (' + marks(ids) + ') AND ' + ITEM_LINES +
                ' ORDER BY tl.transaction, tl.linesequencenumber',
            params: ids
        }).asMappedResults().forEach((r) => {
            (out[r.tran] = out[r.tran] || []).push({ n: r.n, item: r.item, itemid: r.itemid, qty: Math.abs(Number(r.quantity) || 0), sd: r.sd, ed: r.ed });
        });
        return out;
    };

    /** Quantity by item id */
    const qtyByItem = (lines) => lines.reduce((m, l) => { m[l.item] = (m[l.item] || 0) + l.qty; return m; }, {});

    /**
     * Checks for an Opportunity run, read from NetSuite. r = { oppId, dsoId, bsoId, siteOpps: [{ id, label }], fsos: [{ id, tranid, siteopp_id }] }.
     * Returns [{ key, check, pass, pending, actual }]; actual shows the real values compared.
     */
    const opportunityChecks = (r) => {
        if (!r.oppId) return [];
        const sos = (r.siteOpps || []).filter((x) => x.id);
        const fsos = r.fsos || [];
        const tranIds = [r.oppId, r.dsoId, r.bsoId].concat(sos.map((x) => x.id), fsos.map((x) => x.id)).filter(Boolean).map(Number);
        const head = headers([r.oppId, r.dsoId].filter(Boolean).map(Number));
        const lines = itemLines(tranIds);
        const opp = head[r.oppId] || {};
        const dso = r.dsoId ? head[r.dsoId] || {} : null;
        const oppLines = lines[r.oppId] || [];
        const dsoLines = r.dsoId ? lines[r.dsoId] || [] : [];
        const out = [];

        // DSO total = Main Opp total
        out.push(dso
            ? check('dso_total', 'DSO total = Main Opp total', Math.abs(Number(dso.total) - Number(opp.total)) < 0.005, 'DSO ' + money(dso.total) + ' · Main Opp ' + money(opp.total))
            : check('dso_total', 'DSO total = Main Opp total', false, 'Waiting for the DSO', true));

        // DSO line count = Main Opp line count
        out.push(dso
            ? check('dso_lines', 'DSO line count = Main Opp line count', dsoLines.length === oppLines.length, 'DSO ' + plural(dsoLines.length, 'line') + ' · Main Opp ' + plural(oppLines.length, 'line'))
            : check('dso_lines', 'DSO line count = Main Opp line count', false, 'Waiting for the DSO', true));

        // BSO has only the physical items
        if (!r.bsoId) out.push(check('bso_physical', 'BSO has only the physical items', false, 'Waiting for the BSO', true));
        else {
            const bso = lines[r.bsoId] || [];
            const other = bso.filter((l) => !PHYSICAL.test(l.itemid || '')).map((l) => l.itemid);
            out.push(check('bso_physical', 'BSO has only the physical items', bso.length > 0 && !other.length,
                !bso.length ? 'The BSO has no item lines' : other.length ? 'Not physical: ' + listed(other) : plural(bso.length, 'line') + ', all physical (-NI)'));
        }

        // Line start / end dates = Main Opp header dates (Main Opp and DSO lines)
        const dated = oppLines.map((l) => Object.assign({ on: 'Main Opp' }, l)).concat(dsoLines.map((l) => Object.assign({ on: 'DSO' }, l)));
        const off = dated.filter((l) => l.sd !== opp.sd || l.ed !== opp.ed)
            .map((l) => l.on + ' line ' + l.n + ' (' + l.itemid + ') ' + (l.sd || 'no start') + ' – ' + (l.ed || 'no end'));
        out.push(check('line_dates', 'Line start / end dates = Main Opp dates', dated.length > 0 && !off.length,
            off.length ? 'Main Opp ' + opp.sd + ' – ' + opp.ed + '; different: ' + listed(off) : plural(dated.length, 'line') + ' on the Main Opp' + (dso ? ' and DSO' : '') + ': ' + opp.sd + ' – ' + opp.ed,
            !dso && !off.length));

        // Each FSO's items and quantities = its Site Opp
        if (sos.length) {
            const made = sos.map((so) => ({ so: so, fso: fsos.find((f) => Number(f.siteopp_id) === Number(so.id)) })).filter((x) => x.fso);
            const diffs = [];
            made.forEach((x) => {
                const want = qtyByItem(lines[x.so.id] || []), got = qtyByItem(lines[x.fso.id] || []);
                const names = {};
                (lines[x.so.id] || []).concat(lines[x.fso.id] || []).forEach((l) => { names[l.item] = l.itemid; });
                Object.keys(Object.assign({}, want, got)).forEach((item) => {
                    if ((want[item] || 0) !== (got[item] || 0)) diffs.push(x.fso.tranid + ': ' + names[item] + ' ' + (got[item] || 0) + ' vs Site Opp ' + (want[item] || 0));
                });
            });
            const units = made.reduce((n, x) => n + (lines[x.fso.id] || []).reduce((m, l) => m + l.qty, 0), 0);
            const waiting = made.length < sos.length;
            out.push(check('fso_match', 'Each FSO\'s items and quantities = its Site Opp', !diffs.length,
                diffs.length ? listed(diffs) : waiting ? made.length + ' of ' + plural(sos.length, 'FSO') + ' so far' : plural(made.length, 'FSO') + ' match their Site Opps (' + plural(units, 'unit') + ')',
                waiting && !diffs.length));
        }
        return out;
    };

    return { opportunityChecks, ITEM_LINES, PHYSICAL };
});
