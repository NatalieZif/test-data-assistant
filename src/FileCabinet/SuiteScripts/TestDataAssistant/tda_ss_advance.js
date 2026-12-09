/**
 * @NApiVersion 2.1
 * @NScriptType ScheduledScript
 * @NModuleScope SameAccount
 */

/**
 * Author: Gracie Fogarty
 * Reference: Test Data Assistant (no ticket yet)
 * Date: 9 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  9 December 2026     Gracie Fogarty          Initial Development - every 15 minutes, move open TDA Runs forward so a run finishes with the page closed
 */
define(['N/runtime', 'N/log', './tda_store', './tda_advance'], (runtime, log, store, advancer) => {

    const MIN_USAGE = 500; // stop with room to spare; the next run picks up the rest

    const execute = () => {
        if (runtime.envType === runtime.EnvType.PRODUCTION) return;
        const ids = store.openRunIds();
        let moved = 0;
        for (let i = 0; i < ids.length; i++) {
            if (runtime.getCurrentScript().getRemainingUsage() < MIN_USAGE) {
                log.audit('TDA advance: out of usage', { done: i, left: ids.length - i });
                break;
            }
            try {
                const s = advancer.advance(store.loadRun(ids[i]));
                moved++;
                log.debug('TDA advance run ' + ids[i], s.stage + ': ' + s.message);
            } catch (e) { // one bad run must not stop the others
                log.error('TDA advance run ' + ids[i], e);
            }
        }
        if (ids.length) log.audit('TDA advance', { open: ids.length, checked: moved });
    };

    return { execute };
});
