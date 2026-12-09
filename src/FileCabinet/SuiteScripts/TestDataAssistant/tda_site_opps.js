/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Natalie Zifcak
 * Reference: BZN-852 (Hackathon - Test Data Assistant)
 * Date: 8 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  8 December 2026     Natalie Zifcak          Initial Development - create the plan's Site Opps from the BSO, then find their FSOs
 *  8 December 2026     Natalie Zifcak          Short names: ALLOC TDA <HHMMSS>-<n> / AllocReq-TDA<HHMMSS>-<n> (adds MMDD only if that is already taken)
 *  8 December 2026     Natalie Zifcak          Dates set last as text, lines before dates (same order as the dev bridge)
 *  8 December 2026     Natalie Zifcak          Delivery contact per Site Opp from the plan; shared phone/email/days/hours; tick TDA box for the FSO tool deployment
 *  9 December 2026     Gracie Fogarty          existingSiteOpps: find a run's Site Opps by BSO so overlapping status calls never create a second set
 *  9 December 2026     Gracie Fogarty          Several scenarios per request: Main Opp "TDA <date>-<time>-B" gives Site Opps "ALLOC TDA <time>B-<n>"
 *  9 December 2026     Gracie Fogarty          BZN-856: Site Opps take the plan's transaction type; FSOs matched on their Opportunity link; find NetSuite's Sample Site Opp
 *  9 December 2026     Gracie Fogarty          Look like Prod: source TDA, full day names, DSL No/No/No, DDB +14 days with a blackout week, fake Salesforce ids
 */
define(['N/record', 'N/query', 'N/error', 'N/format', './tda_opportunity'], (record, query, error, format, opportunity) => {

    const dateText = (d) => format.format({ value: d, type: format.Type.DATE });

    // The tool FSO deployment (same pattern as the DSO/BSO tool deployments): started by the Suitelet, not on a schedule
    const FSO_SCRIPT = 'customscript_amp_mr_createfsofromsiteopp';
    const FSO_DEPLOY = 'customdeploy_amp_mr_createfsofromtool';

    // Header values shaped like a Prod Site Opp (Natalie, 9 Dec 2026); delivery contact name comes from the plan
    const SITE_OPP_DEFAULTS = {
        customform: 267,                       // Site Allocation form
        custbody_oppty_type: 1,                // Site Opp
        entitystatus: 13,                      // Closed Won: the FSO script only picks up Closed Won
        custbody_amp_transaction_type: 6,      // Sale
        custbody_amp_fulfillment_rep: 25598,   // OF team
        custbody_amp_ship_ser_tp: 1,
        custbody_dsl_type: 1,
        custbody_siteopp_phone_delivery: '714-654-8976',
        custbody_siteopp_amp_email_delivery: 'testing@gmail.com',
        custbody_siteopp_days_of_operation: 'Monday;Tuesday;Wednesday;Thursday;Friday',
        custbody_siteopp_hours_of_operation: '7am - 3pm',
        custbody_site_opp_source: 101,         // Test Data Assistant (SB2-only list value)
        custbody_dsl_dunnageremoval: 2,        // No
        custbody_dsl_palletbreakdown: 2,       // No
        custbody_siteopp_room_choice: 'No',
        custbody_tda_test_record: true         // assumed filter on the tool FSO deployment's search (like DSO/BSO) - confirm with Gracie
    };

    // BSO items carry a suffix (-NI, -NIA, -NIK); the Site Opp uses the base item
    const baseItemId = (itemid) => String(itemid || '').replace(/-NI[A-Z]*$/, '');

    /**
     * Site Opp name key from the Main Opp tranid: "TDA 20261208-162221" -> "162221" (or "1208162221" if taken);
     * a scenario letter carries over: "TDA 20261208-162221-B" -> "162221B" / "1208162221B".
     */
    const siteOppKeys = (tag) => {
        const m = /(\d{4})(\d{4})-(\d{6})(?:-([A-Z]))?$/.exec(String(tag));
        if (m) return { short: m[3] + (m[4] || ''), long: m[2] + m[3] + (m[4] || '') };
        const digits = String(tag).replace(/\D/g, '');
        return { short: digits.slice(-6), long: digits.slice(-10) };
    };

    const DDB_DAYS = 14;  // delivery date by = today + 14; blackout = the 6 days after it, like a Prod Site Opp
    const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

    const fiscalYearEnd = (d) => new Date(d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(), 5, 30);

    const bsoHeader = (bsoId) => query.runSuiteQL({
        query: 'SELECT entity, startdate, enddate FROM transaction WHERE id = ?',
        params: [bsoId]
    }).asMappedResults()[0];

    /** BSO lines keyed by base item name: { itemid: { pid, rem } } */
    const bsoLines = (bsoId) => {
        const out = {};
        query.runSuiteQL({
            query: "SELECT i.itemid, tl.custcol_rsm_product_id AS pid, tl.custcol_rsm_remaining_qty AS rem FROM transactionline tl " +
                "JOIN item i ON i.id = tl.item WHERE tl.transaction = ? AND tl.mainline = 'F' AND tl.item IS NOT NULL",
            params: [bsoId]
        }).asMappedResults().forEach((r) => {
            const k = baseItemId(r.itemid);
            if (!out[k]) out[k] = { pid: r.pid, rem: Number(r.rem) || 0 };
        });
        return out;
    };

    const itemNames = (ids) => {
        const out = {};
        if (!ids.length) return out;
        query.runSuiteQL({
            query: 'SELECT id, itemid FROM item WHERE id IN (' + ids.map(() => '?').join(',') + ')',
            params: ids
        }).asMappedResults().forEach((r) => { out[r.id] = r.itemid; });
        return out;
    };

    /**
     * Create every Site Opp in plan.site_opps against the BSO. tag = the Main Opp's tranid (unique per run).
     * Returns [{ label, requestId, id, tranid, error }]. Stops at the first failure so it never draws the BSO twice.
     */
    const createSiteOpps = (plan, bsoId, tag) => {
        const sites = plan.site_opps || [];
        const head = bsoHeader(bsoId);
        if (!head) throw error.create({ name: 'TDA_NO_BSO', message: 'BSO ' + bsoId + ' was not found.' });
        const lines = bsoLines(bsoId);
        const names = itemNames(Array.from(new Set([].concat(...sites.map((so) => so.lines.map((l) => l.item_id))))));
        const keys = siteOppKeys(tag);
        let key = keys.short;
        const taken = (k) => Number(query.runSuiteQL({
            query: "SELECT COUNT(*) AS n FROM transaction WHERE tranid LIKE ? OR custbody_siteopp_request_id LIKE ?",
            params: ['ALLOC TDA ' + k + '-%', 'AllocReq-TDA' + k + '-%']
        }).asMappedResults()[0].n) > 0;
        if (taken(key)) key = keys.long;
        const today = new Date();
        const ddb = addDays(today, DDB_DAYS);
        const sf = opportunity.fakeSalesforce(tag);
        const out = [];

        for (let i = 0; i < sites.length; i++) {
            const so = sites[i];
            const requestId = 'AllocReq-TDA' + key + '-' + (i + 1);
            const result = { label: so.label, requestId: requestId, id: null, tranid: 'ALLOC TDA ' + key + '-' + (i + 1), error: null };
            out.push(result);
            try {
                const opp = record.create({ type: record.Type.OPPORTUNITY, isDynamic: true });
                opp.setValue({ fieldId: 'customform', value: SITE_OPP_DEFAULTS.customform });
                opp.setValue({ fieldId: 'entity', value: head.entity });
                Object.keys(SITE_OPP_DEFAULTS).filter((k) => k !== 'customform').forEach((k) => opp.setValue({ fieldId: k, value: SITE_OPP_DEFAULTS[k] }));
                opp.setValue({ fieldId: 'custbody_amp_transaction_type', value: opportunity.TRANSACTION_TYPES[opportunity.transactionType(plan)] }); // same type as the Main Opp
                opp.setValue({ fieldId: 'tranid', value: result.tranid });
                opp.setValue({ fieldId: 'custbody_rsm_blank_ord_created', value: bsoId });
                opp.setValue({ fieldId: 'custbody_opp_converted_address', value: so.converted_address_id });
                opp.setValue({ fieldId: 'custbody_siteopp_request_id', value: requestId });
                opp.setValue({ fieldId: 'custbody_siteopp_seqnum', value: i + 1 });
                opp.setValue({ fieldId: 'custbody_siteopp_grp_total', value: so.lines.length });
                opp.setValue({ fieldId: 'custbody_siteopp_alloc_displayname', value: so.label });
                opp.setValue({ fieldId: 'custbody_siteopp_signing_for_delivery', value: so.delivery_contact });
                opp.setValue({ fieldId: 'memo', value: (plan.memo ? plan.memo + ' - ' : '') + so.label });
                opp.setValue({ fieldId: 'custbody_boomi_externalid', value: sf.oppId }); // the parent's Salesforce Opportunity id, as in Prod
                opp.setValue({ fieldId: 'custbody_siteopp_order_allocation_id', value: 'aFZT' + sf.letter + sf.key + i });
                opp.setValue({ fieldId: 'custbody_siteopp_salesforce_id_add', value: 'aFYT' + sf.letter + sf.key + i });
                opp.setText({ fieldId: 'trandate', text: dateText(today) });
                opp.setText({ fieldId: 'expectedclosedate', text: dateText(today) });
                opp.setText({ fieldId: 'custbody_siteopp_allocation_date', text: dateText(today) });
                opp.setText({ fieldId: 'custbody_siteopp_fiscal_yr_impact', text: dateText(fiscalYearEnd(today)) });
                opp.setText({ fieldId: 'custbody_siteopp_ddb', text: dateText(ddb) });
                opp.setText({ fieldId: 'custbody_siteopp_blackoutstart', text: dateText(addDays(ddb, 1)) });
                opp.setText({ fieldId: 'custbody_siteopp_blackoutend', text: dateText(addDays(ddb, 6)) });
                if (head.startdate) opp.setText({ fieldId: 'custbody_rsm_start_date', text: head.startdate });
                if (head.enddate) opp.setText({ fieldId: 'custbody_rsm_end_date', text: head.enddate });

                so.lines.forEach((l) => {
                    const bl = lines[names[l.item_id]];
                    if (!bl) throw error.create({ name: 'TDA_NOT_ON_BSO', message: 'Item ' + (names[l.item_id] || l.item_id) + ' is not on the BSO.' });
                    if (l.quantity > bl.rem) throw error.create({ name: 'TDA_OVER_BSO', message: 'Item ' + names[l.item_id] + ' asks for ' + l.quantity + ' but the BSO has ' + bl.rem + ' left.' });
                    bl.rem -= l.quantity; // later Site Opps in this run see what is left
                    opp.selectNewLine({ sublistId: 'item' });
                    opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: l.item_id });
                    opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: l.quantity });
                    opp.setCurrentSublistValue({ sublistId: 'item', fieldId: 'custcol_rsm_product_id', value: bl.pid });
                    opp.commitLine({ sublistId: 'item' });
                });
                result.id = opp.save({ enableSourcing: true, ignoreMandatoryFields: false });
            } catch (e) {
                result.error = (e.name || 'ERROR') + ': ' + (e.message || String(e));
                break;
            }
        }
        return out;
    };

    /**
     * Tool Site Opps already saved against this BSO (one BSO per run), in the same shape createSiteOpps returns.
     * Labels come from the plan by sequence number.
     */
    const existingSiteOpps = (plan, bsoId) => {
        const sites = plan.site_opps || [];
        return query.runSuiteQL({
            query: "SELECT id, tranid, custbody_siteopp_request_id AS request_id, custbody_siteopp_seqnum AS seq FROM transaction " +
                "WHERE type = 'Opprtnty' AND custbody_rsm_blank_ord_created = ? AND custbody_siteopp_request_id LIKE 'AllocReq-TDA%' ORDER BY id",
            params: [bsoId]
        }).asMappedResults().map((r) => ({
            label: (sites[Number(r.seq) - 1] || {}).label || r.tranid,
            requestId: r.request_id,
            id: r.id,
            tranid: r.tranid,
            error: null
        }));
    };

    /**
     * Site Opps NetSuite made itself for a Sample BSO ("Amplify | UE | Create Sample SiteOpp" on BSO create).
     * The Main Opp is linked to the BSO too, so only Site Allocation opps count.
     */
    const sampleSiteOpps = (bsoId, mainOppId) => query.runSuiteQL({
        query: "SELECT id, tranid FROM transaction WHERE type = 'Opprtnty' AND custbody_rsm_blank_ord_created = ? AND custbody_oppty_type = 1 AND id <> ? ORDER BY id",
        params: [bsoId, mainOppId || 0]
    }).asMappedResults().map((r) => ({ label: 'Sample Site Opp (made by NetSuite)', requestId: null, id: r.id, tranid: r.tranid, error: null }));

    /**
     * FSOs created from the Site Opps, plus how many license lines landed on them (AC: should be 0).
     * Matched on the FSO's Opportunity link (the FSO script transforms the Site Opp), which NetSuite's Sample Site Opp has too.
     */
    const fsoStatus = (siteOppIds, licenseItemIds) => {
        if (!siteOppIds.length) return { fsos: [], licenseLinesOnFsos: 0 };
        const fsos = query.runSuiteQL({
            query: "SELECT id, tranid, opportunity AS siteopp_id, custbody_siteopp_request_id AS request_id, BUILTIN.DF(status) AS status FROM transaction " +
                "WHERE type = 'SalesOrd' AND opportunity IN (" + siteOppIds.map(() => '?').join(',') + ')',
            params: siteOppIds
        }).asMappedResults();
        let licenseLinesOnFsos = 0;
        if (fsos.length && licenseItemIds.length) {
            const ids = fsos.map((f) => f.id);
            licenseLinesOnFsos = Number(query.runSuiteQL({
                query: 'SELECT COUNT(*) AS n FROM transactionline WHERE transaction IN (' + ids.map(() => '?').join(',') + ') AND item IN (' + licenseItemIds.map(() => '?').join(',') + ')',
                params: ids.concat(licenseItemIds)
            }).asMappedResults()[0].n) || 0;
        }
        return { fsos: fsos, licenseLinesOnFsos: licenseLinesOnFsos };
    };

    return { createSiteOpps, existingSiteOpps, sampleSiteOpps, siteOppKeys, fsoStatus, baseItemId, SITE_OPP_DEFAULTS, FSO_SCRIPT, FSO_DEPLOY };
});
