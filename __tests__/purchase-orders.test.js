/**
 * BZN-854: purchase orders. Header copied from SB2 PO #30268, received in full when the plan asks,
 * and every problem after the PO exists is reported on the run instead of thrown.
 */
const mockNs = { pos: [], receipts: [], approval: 2, failReceive: null, lines: { ordered: 60, received: 0 }, items: null, order: [], clearClass: null };

jest.mock('N/record', () => ({
    Type: { OPPORTUNITY: 'opportunity', PURCHASE_ORDER: 'purchaseorder', ITEM_RECEIPT: 'itemreceipt' },
    create: ({ type }) => {
        const v = { lines: [] };
        let cur = null;
        return {
            setValue: ({ fieldId, value }) => {
                mockNs.order.push(fieldId);
                v[fieldId] = value;
                if (fieldId === 'employee' && mockNs.clearClass === 'employee') v['class'] = ''; // like NetSuite re-sourcing from the employee
            },
            getValue: ({ fieldId }) => (mockNs.clearClass === 'header' ? '' : v[fieldId]),
            selectNewLine: () => { cur = {}; },
            setCurrentSublistValue: ({ fieldId, value }) => { cur[fieldId] = value; },
            getCurrentSublistValue: ({ fieldId }) => {
                if (fieldId === 'class' && mockNs.clearClass === 'lineOnce') { mockNs.clearClass = null; return ''; } // cleared once, then sticks
                if (fieldId === 'class' && mockNs.clearClass === 'line') return '';
                return cur[fieldId];
            },
            setCurrentSublistText: ({ fieldId, text }) => { cur[fieldId] = text; },
            commitLine: () => { v.lines.push(cur); },
            save: () => { const id = 7000 + mockNs.pos.length; mockNs.pos.push(Object.assign({ id, type }, v)); return id; }
        };
    },
    transform: ({ fromType, fromId, toType }) => {
        const lines = (mockNs.pos.find((p) => p.id === fromId) || { lines: [] }).lines.map(() => ({}));
        return {
            getLineCount: () => lines.length,
            setSublistValue: ({ fieldId, line, value }) => { lines[line][fieldId] = value; },
            save: () => {
                if (mockNs.failReceive) throw Object.assign(new Error(mockNs.failReceive), { name: 'USER_ERROR' });
                const id = 8000 + mockNs.receipts.length; mockNs.receipts.push({ id, fromType, fromId, toType, lines }); return id;
            }
        };
    }
}), { virtual: true });

jest.mock('N/query', () => ({
    runSuiteQL: ({ query: sql, params }) => {
        const rows = (() => {
            if (/FROM item WHERE isinactive/.test(sql)) return mockNs.items || params.map((id) => ({ id, itemid: 'ITEM' + id, displayname: 'Sticker ' + id, itemtype: 'InvtPart', class: id === 95337 ? 9 : 11 }));
            if (/SELECT tranid, approvalstatus FROM transaction/.test(sql)) return [{ tranid: '30400', approvalstatus: mockNs.approval }];
            if (/quantityshiprecv/.test(sql)) return [{ tranid: '30400', approvalstatus: mockNs.approval, status: 'Pending Receipt', ordered: mockNs.lines.ordered, received: mockNs.lines.received }];
            if (/SELECT tranid FROM transaction/.test(sql)) return [{ tranid: 'IR-1' }];
            return [];
        })();
        return { asMappedResults: () => rows };
    }
}), { virtual: true });
jest.mock('N/format', () => ({ Type: { DATE: 'date' }, format: ({ value }) => (value.getMonth() + 1) + '/' + value.getDate() + '/' + value.getFullYear() }), { virtual: true });
jest.mock('N/url', () => ({ resolveRecord: ({ recordType, recordId }) => '/' + recordType + '/' + recordId }), { virtual: true });
jest.mock('N/error', () => ({ create: ({ name, message }) => Object.assign(new Error(message), { name }) }), { virtual: true });

const po = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_purchase_orders');
const plans = require('../src/FileCabinet/SuiteScripts/TestDataAssistant/tda_plan');

const poPlan = (extra) => Object.assign({
    name: 'BR Printers PO', covers_acs: [1], vendor_id: 2916, memo: 'TDA BZN-854 Dec 9', receive: true,
    lines: [
        { item_id: 114581, quantity: 10, rate: 0.25, expected_receipt_date: '2027-01-19' },
        { item_id: 95282, quantity: 25, rate: 0.45, expected_receipt_date: '2027-01-19' },
        { item_id: 95337, quantity: 25, rate: 0.034, expected_receipt_date: '2027-01-19' }
    ]
}, extra);

beforeEach(() => { mockNs.pos = []; mockNs.receipts = []; mockNs.approval = 2; mockNs.failReceive = null; mockNs.lines = { ordered: 60, received: 0 }; mockNs.items = null; mockNs.order = []; mockNs.clearClass = null; });

describe('checks', () => {
    test('a good PO passes', () => expect(po.validate(poPlan()).errors).toEqual([]));
    test('vendor, memo, receive and lines are checked', () => {
        const e = po.checkShape(poPlan({ vendor_id: 1, memo: 'BZN-854', receive: 'yes', lines: [
            { item_id: 1, quantity: 0, rate: -1, expected_receipt_date: '2027-02-30' }, { item_id: 1, quantity: 5, rate: 1, expected_receipt_date: '2027-01-19' }] }));
        expect(e).toEqual([
            'vendor_id must be 2916 (BR Printers Inc).',
            'memo must start with "TDA" (e.g. "TDA BZN-854 Dec 9") so test POs can be found.',
            'receive must be true or false.',
            'Line 1: quantity must be a whole number above 0.', 'Line 1: rate must be 0 or more.', 'Line 1: expected_receipt_date must be a real YYYY-MM-DD date.',
            'Line 2: item 1 is on another line too; use 3 different items.'
        ]);
    });
    test('items must be active inventory items', () => {
        mockNs.items = [{ id: 114581, itemid: 'SVC-1', itemtype: 'Service' }, { id: 95282, itemid: 'X', itemtype: 'InvtPart', class: null }];
        expect(po.validate(poPlan()).errors).toEqual(['Item SVC-1 is not an inventory item (Service); a PO from BR Printers buys inventory.', 'Item X has no Product Line, and every PO line needs one.', 'Item 95337 does not exist or is inactive.']);
    });
});

describe('build', () => {
    test('PO header from PO #30268, no employee, lines at location 266 with the item Product Line and expected receipt date, then received in full', () => {
        const out = po.build(poPlan());
        const rec = mockNs.pos[0];
        expect(rec).toMatchObject({ type: 'purchaseorder', customform: 192, entity: 2916, custbody_cwgp_potype: 1, custbody_vendor_category: 25, terms: 2, department: 1205, location: 266, class: 5, approvalstatus: 2, employee: '', memo: 'TDA BZN-854 Dec 9' });
        expect(rec.lines[0]).toEqual({ item: 114581, quantity: 10, rate: 0.25, location: 266, class: 11, custcolcustcol_amp_exp_recvd_date: '1/19/2027', custcol_amp_po_remaining: 10 });
        expect(rec.lines.map((l) => l.custcol_amp_po_remaining)).toEqual([10, 25, 25]); // PO Remaining = quantity, so its {quantityreceived} formula never runs on save
        expect(rec.lines.map((l) => l.class)).toEqual([11, 11, 9]);
        expect(mockNs.receipts[0]).toMatchObject({ fromType: 'purchaseorder', fromId: 7000, toType: 'itemreceipt' });
        expect(mockNs.receipts[0].lines.every((l) => l.itemreceive === true && l.location === 266)).toBe(true);
        expect(mockNs.receipts[0].lines.every((l) => l.custcol_amp_actual_recvd_date instanceof Date)).toBe(true); // required on the receipt form
        expect(out).toEqual({ poId: 7000, tranId: '30400', approval: 2, receiptId: 8000, receiveError: null });
    });
    test('Employee is cleared before the header values, so it cannot wipe the Product Line', () => {
        mockNs.clearClass = 'employee';
        po.build(poPlan());
        expect(mockNs.order.indexOf('employee')).toBeLessThan(mockNs.order.indexOf('class'));
        expect(mockNs.pos[0]['class']).toBe(5);
    });
    test('a line Product Line that NetSuite clears is set again before the line is committed', () => {
        mockNs.clearClass = 'lineOnce';
        expect(po.build(poPlan()).poId).toBe(7000);
        expect(mockNs.pos[0].lines.map((l) => l['class'])).toEqual([11, 11, 9]);
    });
    test('a Product Line that will not stick stops with where and what, instead of NetSuite\'s generic message', () => {
        mockNs.clearClass = 'line';
        expect(() => po.build(poPlan())).toThrow('NetSuite cleared the Product Line on line 1 (ITEM114581) (wanted 11, got "").');
        mockNs.clearClass = 'header';
        expect(() => po.build(poPlan())).toThrow('NetSuite cleared the Product Line on the PO header (wanted 5, got "").');
        expect(mockNs.pos).toHaveLength(0); // nothing saved
    });
    test('receive = false: PO only', () => {
        expect(po.build(poPlan({ receive: false }))).toMatchObject({ poId: 7000, receiptId: null, receiveError: null });
        expect(mockNs.receipts).toHaveLength(0);
    });
    test('a PO NetSuite did not approve is not received, and the run says why', () => {
        mockNs.approval = 1;
        const out = po.build(poPlan());
        expect(mockNs.receipts).toHaveLength(0);
        expect(out.receiveError).toBe('NetSuite saved the PO as not approved (approval status 1), so it was not received. Approve it, then receive it by hand.');
    });
    test('a receipt that fails keeps the PO and reports the NetSuite error', () => {
        mockNs.failReceive = 'Location required';
        expect(po.build(poPlan())).toMatchObject({ poId: 7000, receiptId: null, receiveError: 'The PO was created, but receiving it failed: USER_ERROR: Location required' });
    });
});

describe('status', () => {
    test('received PO: done, both records linked, checks pass', () => {
        mockNs.lines.received = 60;
        const s = po.status({ kind: 'po', po: poPlan(), created: { poId: 7000, tranId: '30400', receiptId: 8000 } });
        expect(s).toMatchObject({ kind: 'po', stage: 'done', message: 'PO created and received.', poId: 7000, receiptId: 8000 });
        expect(s.documents).toEqual([
            { type: 'Purchase Order', tranid: '30400', id: 7000, url: '/purchaseorder/7000', status: 'Pending Receipt' },
            { type: 'Item Receipt', tranid: 'IR-1', id: 8000, url: '/itemreceipt/8000' }
        ]);
        expect(s.checks.map((c) => [c.key, c.check, c.pass])).toEqual([['po_approved', 'PO approved (Pending Receipt)', true], ['po_received', 'Every line received in full (60 of 60)', true]]);
        expect(s.checks[1].actual).toBe('Received 60 of 60 ordered');
    });
    test('receive failed: needs attention with the reason', () => {
        const s = po.status({ kind: 'po', po: poPlan(), created: { poId: 7000, receiptId: null, receiveError: 'The PO was created, but receiving it failed: X' } });
        expect(s).toMatchObject({ stage: 'error', message: 'The PO was created, but receiving it failed: X' });
        expect(s.checks[1]).toMatchObject({ key: 'po_received', check: 'Every line received in full (0 of 60)', pass: false, actual: 'Received 0 of 60 ordered' });
    });
});

describe('plans with purchase orders', () => {
    test('a plan can be purchase orders only', () => {
        const plan = plans.normalize({ ac_review: [{ ac: 'a', verdict: 'build', note: '' }], scenarios: [], purchase_orders: [poPlan()], summary: 's' });
        expect(plan.purchase_orders[0].name).toBe('BR Printers PO');
        const check = plans.validate(plan);
        expect(check.errors).toEqual([]);
        expect(plans.allItems(check.checks)[95282]).toMatchObject({ displayname: 'Sticker 95282' });
    });
    test('an empty plan, too many POs, and PO errors are reported', () => {
        expect(plans.validate(plans.normalize({ scenarios: [], purchase_orders: [] })).errors).toEqual(['The plan has nothing to build: no scenarios and no purchase orders.']);
        expect(plans.validate(plans.normalize({ scenarios: [], purchase_orders: [poPlan(), poPlan(), poPlan(), poPlan()] })).errors[0]).toBe('The plan has 4 purchase orders; the limit is 3.');
        expect(plans.validate(plans.normalize({ scenarios: [], purchase_orders: [poPlan({ memo: 'x' })] })).errors)
            .toEqual(['Purchase order 1 (BR Printers PO): memo must start with "TDA" (e.g. "TDA BZN-854 Dec 9") so test POs can be found.']);
    });
    test('plans from before BZN-854 have no purchase orders', () => {
        expect(plans.normalize({ scenarios: [{ name: 'A' }] }).purchase_orders).toEqual([]);
        expect(plans.normalize({ customer_id: 1, lines: [] }).purchase_orders).toEqual([]);
    });
});
