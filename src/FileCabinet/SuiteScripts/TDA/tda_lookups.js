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
 */
define(['N/query', 'N/error'], (query, error) => {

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
            query: "SELECT id, itemid, displayname, itemtype FROM item WHERE isinactive = 'F' AND (UPPER(itemid) LIKE ? OR UPPER(displayname) LIKE ?) ORDER BY itemid FETCH FIRST 25 ROWS ONLY",
            params: [like(s), like(s)]
        }).asMappedResults();
    };

    /** Dispatcher handed to tda_claude.step; unknown tools are an error Claude can see */
    const runTool = (name, input) => {
        if (name === 'find_customer') return findCustomer(input);
        if (name === 'find_items') return findItems(input);
        throw error.create({ name: 'TDA_UNKNOWN_TOOL', message: 'No tool named ' + name });
    };

    return { runTool, findCustomer, findItems };
});
