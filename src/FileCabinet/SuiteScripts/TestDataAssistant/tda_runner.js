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
 *  8 December 2026     Gracie Fogarty          Initial Development - start the tool DSO deployment and read chain progress
 *  8 December 2026     Natalie Zifcak          BZN-852: export taskStatus (also used for the tool FSO deployment)
 */
define(['N/task', 'N/query'], (task, query) => {

    const STATUS = { IN_PROGRESS: 1, COMPLETED: 2, ERROR: 3 };

    /** Start the tool-only DSO deployment; the DSO script starts the tool BSO deployment itself */
    const startDso = (scriptId, deploymentId) => {
        try {
            const t = task.create({ taskType: task.TaskType.MAP_REDUCE, scriptId: scriptId, deploymentId: deploymentId });
            return { taskId: t.submit() };
        } catch (e) {
            if (e.name === 'NO_DEPLOYMENTS_AVAILABLE') return { busy: true };
            throw e;
        }
    };

    const taskStatus = (taskId) => {
        if (!taskId) return null;
        try { return task.checkStatus({ taskId: taskId }).status; } catch (e) { return null; }
    };

    /** Read progress from the Opportunity and its DSO. Returns { stage, message, oppId, dsoId, bsoId, taskStatus } */
    const chainStatus = (oppId, taskId) => {
        const row = query.runSuiteQL({
            query: 'SELECT o.tranid AS opp_tranid, o.custbody_cwgp_dso_creation_status AS dso_status, o.custbody_cwgp_dso_creation_error AS dso_error, ' +
                'o.custbody_rsm_bso_dso_link AS dso_id, o.custbody_rsm_blank_ord_created AS bso_id, ' +
                'd.tranid AS dso_tranid, d.custbody_cwgp_bso_creation_status AS bso_status, d.custbody_cwgp_bso_creation_error AS bso_error, b.tranid AS bso_tranid ' +
                'FROM transaction o LEFT JOIN transaction d ON d.id = o.custbody_rsm_bso_dso_link ' +
                'LEFT JOIN transaction b ON b.id = o.custbody_rsm_blank_ord_created WHERE o.id = ?',
            params: [oppId]
        }).asMappedResults()[0];
        const ts = taskStatus(taskId);
        const out = { oppId: oppId, dsoId: row && row.dso_id, bsoId: row && row.bso_id, taskStatus: ts, names: row || {} };

        if (!row) return Object.assign(out, { stage: 'error', message: 'Opportunity ' + oppId + ' was not found.' });
        if (Number(row.dso_status) === STATUS.ERROR) return Object.assign(out, { stage: 'error', message: 'DSO creation failed: ' + (row.dso_error || 'no error message saved') });
        if (Number(row.bso_status) === STATUS.ERROR) return Object.assign(out, { stage: 'error', message: 'BSO creation failed: ' + (row.bso_error || 'no error message saved') });
        if (row.bso_id) return Object.assign(out, { stage: 'done', message: 'DSO and BSO created.' });
        if (row.dso_id) return Object.assign(out, { stage: 'waiting_bso', message: 'DSO created; waiting for the BSO script.' });
        // The DSO run finished without touching our Opportunity: it was never picked up
        if (ts === 'COMPLETE' && !row.dso_status) {
            return Object.assign(out, { stage: 'error', message: 'The DSO script finished but did not pick up this Opportunity. Check it matches the tool DSO search.' });
        }
        if (ts === 'FAILED') return Object.assign(out, { stage: 'error', message: 'The DSO script run failed. Check its execution log.' });
        return Object.assign(out, { stage: 'waiting_dso', message: 'Waiting for the DSO script (' + (ts || 'queued') + ').' });
    };

    return { startDso, chainStatus, taskStatus, STATUS };
});
