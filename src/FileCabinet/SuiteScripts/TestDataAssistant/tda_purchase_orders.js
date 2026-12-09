/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: BZN-854
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - TDA purchase orders: check the plan, create the PO (header copied from SB2 PO #30268), receive it in full, report status
 *  9 December 2026     Gracie Fogarty          Product Line (class) required: header General, each line the item's own Product Line, as on PO #30268
 *  9 December 2026     Gracie Fogarty          Employee cleared before the header values (it re-sources Product Line); Product Line set last per line and checked before save
 *  9 December 2026     Gracie Fogarty          Checks carry a key and the real values, so verify ACs about receiving show Pass / Fail
 *  9 December 2026     Gracie Fogarty          PO Remaining set to the line quantity: its default formula {quantity}-{quantityreceived} fails on a new PO saved by script
 *  9 December 2026     Gracie Fogarty          Item receipt lines get Actual Received Date = today (required on the receipt form)
 */
define(['N/record', 'N/query', 'N/url', 'N/error', './tda_opportunity'], (record, query, url, error, opportunity) => {

    const MAX_POS = 3;
    const MAX_LINES = 10;
    const VENDOR = 2916; // BR Printers Inc

    // Header values from SB2 PO #30268 (Natalie, 9 Dec 2026); employee stays empty, approval routing sets the rest
    const PO_DEFAULTS = {
        customform: 192,                   // Amplify - Purchase Order
        custbody_cwgp_potype: 1,           // Inventory PO
        custbody_vendor_category: 25,      // Supply Chain Print & Kits
        terms: 2,                          // Net 30
        department: 1205,                  // Supply Chain Operations
        location: 266,                     // BR Printers Hebron (header and every line)
        class: 5,                          // Product Line: General (header); lines take the item's Product Line
        approvalstatus: 2                  // Approved, so the PO is Pending Receipt
    };
    const EXP_RECEIPT_COL = 'custcolcustcol_amp_exp_recvd_date'; // "AMP-OS | UE | Populate Exp Receive Date" copies it to expectedreceiptdate
    const ACTUAL_RECEIVED_COL = 'custcol_amp_actual_recvd_date'; // required on the item receipt form; "amplify_ue2_ir_po_update" copies it to the PO line
    const PO_REMAINING_COL = 'custcol_amp_po_remaining'; // formula default {quantity}-{quantityreceived}; quantityreceived doesn't exist before the first save

    // Set a Product Line and read it back; sourcing can clear it, so set it once more, then say where it would not stick
    const ensureClass = (get, set, value, where) => {
        if (Number(get()) === Number(value)) return;
        set(value);
        if (Number(get()) !== Number(value)) {
            throw error.create({ name: 'TDA_PO_PRODUCT_LINE', message: 'NetSuite cleared the Product Line on ' + where + ' (wanted ' + value + ', got "' + (get() || '') + '").' });
        }
    };

    const link = (type, id) => (id ? url.resolveRecord({ recordType: type, recordId: id }) : null);

    /** Shape checks that need no lookups. Returns error strings */
    const checkShape = (po) => {
        const errors = [];
        if (!po || typeof po !== 'object') return ['No purchase order was given.'];
        if (po.vendor_id !== VENDOR) errors.push('vendor_id must be ' + VENDOR + ' (BR Printers Inc).');
        if (!/^TDA\b/.test(String(po.memo || ''))) errors.push('memo must start with "TDA" (e.g. "TDA BZN-854 Dec 9") so test POs can be found.');
        if (typeof po.receive !== 'boolean') errors.push('receive must be true or false.');
        const lines = Array.isArray(po.lines) ? po.lines : [];
        if (!lines.length) errors.push('The purchase order has no lines.');
        if (lines.length > MAX_LINES) errors.push('The purchase order has ' + lines.length + ' lines; the limit is ' + MAX_LINES + '.');
        const seen = {};
        lines.forEach((l, i) => {
            const n = 'Line ' + (i + 1) + ': ';
            if (!Number.isInteger(l.item_id)) errors.push(n + 'item ID is missing.');
            else if (seen[l.item_id]) errors.push(n + 'item ' + l.item_id + ' is on another line too; use 3 different items.');
            seen[l.item_id] = true;
            if (!Number.isInteger(l.quantity) || l.quantity <= 0) errors.push(n + 'quantity must be a whole number above 0.');
            if (typeof l.rate !== 'number' || l.rate < 0) errors.push(n + 'rate must be 0 or more.');
            if (!opportunity.toDate(l.expected_receipt_date)) errors.push(n + 'expected_receipt_date must be a real YYYY-MM-DD date.');
        });
        return errors;
    };

    /** Active items by id: { id: { id, itemid, displayname, itemtype, class } } */
    const lookupItems = (ids) => {
        const items = {};
        query.runSuiteQL({
            query: "SELECT id, itemid, displayname, itemtype, class FROM item WHERE isinactive = 'F' AND id IN (" + ids.map(() => '?').join(',') + ')',
            params: ids
        }).asMappedResults().forEach((r) => { items[r.id] = r; });
        return items;
    };

    /** Shape plus lookups: items exist, are active inventory items. Returns { errors, items } */
    const validate = (po) => {
        const errors = checkShape(po);
        if (errors.length) return { errors, items: {} };
        const items = lookupItems(po.lines.map((l) => l.item_id));
        po.lines.forEach((l) => {
            const it = items[l.item_id];
            if (!it) errors.push('Item ' + l.item_id + ' does not exist or is inactive.');
            else if (it.itemtype !== 'InvtPart') errors.push('Item ' + it.itemid + ' is not an inventory item (' + it.itemtype + '); a PO from BR Printers buys inventory.');
            else if (!it['class']) errors.push('Item ' + it.itemid + ' has no Product Line, and every PO line needs one.');
        });
        return { errors, items };
    };

    /** Create the PO. Returns { poId, tranId, approval } (approval = NetSuite's approval status after save) */
    const createPurchaseOrder = (po) => {
        const items = lookupItems(po.lines.map((l) => l.item_id));
        const rec = record.create({ type: record.Type.PURCHASE_ORDER, isDynamic: true });
        rec.setValue({ fieldId: 'customform', value: PO_DEFAULTS.customform });
        rec.setValue({ fieldId: 'entity', value: po.vendor_id });
        rec.setValue({ fieldId: 'employee', value: '' }); // never a real person; cleared first because Employee re-sources Department and Product Line
        Object.keys(PO_DEFAULTS).filter((k) => k !== 'customform').forEach((k) => rec.setValue({ fieldId: k, value: PO_DEFAULTS[k] }));
        rec.setValue({ fieldId: 'memo', value: po.memo });
        po.lines.forEach((l, i) => {
            rec.selectNewLine({ sublistId: 'item' });
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: l.item_id });
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: l.quantity });
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: l.rate });
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'location', value: PO_DEFAULTS.location });
            rec.setCurrentSublistText({ sublistId: 'item', fieldId: EXP_RECEIPT_COL, text: opportunity.dateText(l.expected_receipt_date) });
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: PO_REMAINING_COL, value: l.quantity }); // nothing received yet
            // Product Line last, after everything that can source it
            const lineClass = Number((items[l.item_id] || {})['class']) || PO_DEFAULTS['class'];
            rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'class', value: lineClass });
            ensureClass(() => rec.getCurrentSublistValue({ sublistId: 'item', fieldId: 'class' }),
                (v) => rec.setCurrentSublistValue({ sublistId: 'item', fieldId: 'class', value: v }), lineClass, 'line ' + (i + 1) + ' (' + ((items[l.item_id] || {}).itemid || l.item_id) + ')');
            rec.commitLine({ sublistId: 'item' });
        });
        ensureClass(() => rec.getValue({ fieldId: 'class' }), (v) => rec.setValue({ fieldId: 'class', value: v }), PO_DEFAULTS['class'], 'the PO header');
        const poId = rec.save();
        const row = query.runSuiteQL({ query: 'SELECT tranid, approvalstatus FROM transaction WHERE id = ?', params: [poId] }).asMappedResults()[0] || {};
        return { poId: poId, tranId: row.tranid || null, approval: Number(row.approvalstatus) || null };
    };

    /** Receive every PO line in full. Returns the item receipt id */
    const receiveAll = (poId) => {
        const rcpt = record.transform({ fromType: record.Type.PURCHASE_ORDER, fromId: poId, toType: record.Type.ITEM_RECEIPT, isDynamic: false });
        const n = rcpt.getLineCount({ sublistId: 'item' });
        const today = new Date();
        for (let i = 0; i < n; i++) {
            rcpt.setSublistValue({ sublistId: 'item', fieldId: 'itemreceive', line: i, value: true });
            rcpt.setSublistValue({ sublistId: 'item', fieldId: 'location', line: i, value: PO_DEFAULTS.location });
            rcpt.setSublistValue({ sublistId: 'item', fieldId: ACTUAL_RECEIVED_COL, line: i, value: today });
        }
        return rcpt.save();
    };

    /**
     * Make the PO (and its receipt when asked). Never throws once the PO exists: the run records what happened.
     * Returns the run's starting state.created plus { stage, message }.
     */
    const build = (po) => {
        const made = createPurchaseOrder(po);
        const out = { poId: made.poId, tranId: made.tranId, approval: made.approval, receiptId: null, receiveError: null };
        if (po.receive) {
            if (made.approval !== 2) {
                out.receiveError = 'NetSuite saved the PO as not approved (approval status ' + made.approval + '), so it was not received. Approve it, then receive it by hand.';
            } else {
                try { out.receiptId = receiveAll(made.poId); } catch (e) { out.receiveError = 'The PO was created, but receiving it failed: ' + (e.name || 'ERROR') + ': ' + (e.message || e); }
            }
        }
        return out;
    };

    /** Status for a PO run, read live from NetSuite. Same shape as an Opportunity run's status */
    const status = (state) => {
        const c = state.created || {};
        const po = state.po || {};
        const head = c.poId ? query.runSuiteQL({
            query: 'SELECT t.tranid, t.approvalstatus, BUILTIN.DF(t.status) AS status, ' +
                '(SELECT SUM(tl.quantity) FROM transactionline tl WHERE tl.transaction = t.id AND tl.mainline = \'F\' AND tl.itemtype = \'InvtPart\') AS ordered, ' +
                '(SELECT SUM(tl.quantityshiprecv) FROM transactionline tl WHERE tl.transaction = t.id AND tl.mainline = \'F\' AND tl.itemtype = \'InvtPart\') AS received ' +
                'FROM transaction t WHERE t.id = ?',
            params: [c.poId]
        }).asMappedResults()[0] || {} : {};
        const receipt = c.receiptId ? (query.runSuiteQL({ query: 'SELECT tranid FROM transaction WHERE id = ?', params: [c.receiptId] }).asMappedResults()[0] || {}) : {};
        const ordered = Math.abs(Number(head.ordered) || 0);
        const received = Math.abs(Number(head.received) || 0);
        const approved = Number(head.approvalstatus) === 2;

        const s = { kind: 'po', poId: c.poId, receiptId: c.receiptId || null, oppId: null, dsoId: null, bsoId: null };
        s.documents = [
            { type: 'Purchase Order', tranid: head.tranid || c.tranId, id: c.poId, url: link('purchaseorder', c.poId), status: head.status },
            { type: 'Item Receipt', tranid: receipt.tranid, id: c.receiptId, url: link('itemreceipt', c.receiptId) }
        ].filter((d) => d.id);
        s.checks = [{ key: 'po_approved', check: 'PO approved (Pending Receipt)', pass: approved, actual: head.status || 'Not created' }];
        if (po.receive) s.checks.push({ key: 'po_received', check: 'Every line received in full (' + received + ' of ' + ordered + ')', pass: ordered > 0 && received >= ordered, actual: 'Received ' + received + ' of ' + ordered + ' ordered' });

        if (!c.poId) { s.stage = 'error'; s.message = 'No purchase order was created.'; }
        else if (c.receiveError) { s.stage = 'error'; s.message = c.receiveError; }
        else { s.stage = 'done'; s.message = po.receive ? 'PO created and received.' : 'PO created; not received (the plan did not ask for it).'; }
        return s;
    };

    return { checkShape, validate, createPurchaseOrder, receiveAll, build, status, PO_DEFAULTS, VENDOR, MAX_POS };
});
