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
 *  8 December 2026     Gracie Fogarty          Initial Development - read-only lookups Claude can call
 *  8 December 2026     Natalie Zifcak          BZN-852: find_items returns product line + available qty; new find_addresses
 */
define(['N/query', 'N/record', 'N/error'], (query, record, error) => {

    const like = (s) => '%' + String(s || '').trim().toUpperCase() + '%';

    const requireSearch = (input) => {
        const s = String((input && input.search) || '').trim();
        if (s.length < 2) throw error.create({ name: 'TDA_SEARCH_TOO_SHORT', message: 'Search text must be at least 2 characters.' });
        return s;
    };

    const findCustomer = (input) => {
        const s = requireSearch(input);
        return query.runSuiteQL({
            query: "SELECT id, entityid, companyname FROM customer WHERE isinactive = 'F' AND (UPPER(companyname) LIKE ? OR UPPER(entityid) LIKE ?) ORDER BY companyname FETCH FIRST 10 ROWS ONLY",
            params: [like(s), like(s)]
        }).asMappedResults();
    };

    const findItems = (input) => {
        const s = requireSearch(input);
        return query.runSuiteQL({
            // Stock from aggregateitemlocation (inventoryitemlocations returns no rows for Assembly items)
            query: "SELECT i.id, i.itemid, i.displayname, i.itemtype, BUILTIN.DF(i.class) AS product_line, " +
                "NVL((SELECT SUM(a.quantityavailable) FROM aggregateitemlocation a WHERE a.item = i.id), 0) AS available " +
                "FROM item i WHERE i.isinactive = 'F' AND (UPPER(i.itemid) LIKE ? OR UPPER(i.displayname) LIKE ?) ORDER BY i.itemid FETCH FIRST 25 ROWS ONLY",
            params: [like(s), like(s)]
        }).asMappedResults();
    };

    /** Address-book entries for one customer (SuiteQL can't read the address book, so load the record) */
    const findAddresses = (input) => {
        const id = Number(input && input.customer_id);
        if (!Number.isInteger(id) || id <= 0) throw error.create({ name: 'TDA_BAD_CUSTOMER', message: 'customer_id must be a customer internal ID.' });
        const cust = record.load({ type: record.Type.CUSTOMER, id: id });
        const out = [];
        for (let i = 0; i < cust.getLineCount({ sublistId: 'addressbook' }); i++) {
            const v = (f) => cust.getSublistValue({ sublistId: 'addressbook', fieldId: f, line: i });
            out.push({ address_id: Number(v('internalid')), label: v('label'), default_shipping: !!v('defaultshipping') });
        }
        return out;
    };

    /** Dispatcher handed to tda_claude.step; unknown tools are an error Claude can see */
    const runTool = (name, input) => {
        if (name === 'find_customer') return findCustomer(input);
        if (name === 'find_items') return findItems(input);
        if (name === 'find_addresses') return findAddresses(input);
        throw error.create({ name: 'TDA_UNKNOWN_TOOL', message: 'No tool named ' + name });
    };

    return { runTool, findCustomer, findItems, findAddresses };
});
