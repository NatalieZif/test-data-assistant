/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 */

/**
 * Author: Natalie Zifcak
 * Reference: BZN-852 (hackathon prototype)
 * Date: 8 December 2026
 *
 *  Date Modified       Modified By             Notes
 *  8 December 2026     Natalie Zifcak          Initial Development - read a ticket's summary, type, status and acceptance criteria live from Jira Cloud
 */
define(['N/https', 'N/encode', 'N/error'], (https, encode, error) => {

    const SITE = 'https://amplify-education.atlassian.net';
    const SECRET_ID = 'custsecret_tda_jira_token'; // Jira API token, saved as a NetSuite API secret (never in code)
    const EMAIL = 'nzifcak@amplify.com';           // the Atlassian account the token belongs to
    const AC_FIELD = 'customfield_13877';           // "Acceptance Criteria."
    const KEY = /^[A-Z][A-Z0-9]+-\d+$/;

    /** "Basic base64(email:token)" built inside a SecureString, so the token is never readable by the script */
    const basicAuth = () => {
        const pair = https.createSecureString({ input: EMAIL + ':' });
        pair.appendSecureString({ secureString: https.createSecureString({ input: '{' + SECRET_ID + '}' }), keepEncoding: true });
        pair.convertEncoding({ fromEncoding: encode.Encoding.UTF_8, toEncoding: encode.Encoding.BASE_64 });
        const auth = https.createSecureString({ input: 'Basic ' });
        auth.appendSecureString({ secureString: pair, keepEncoding: true });
        return auth;
    };

    /** Plain text of an Atlassian Document Format node */
    const adfText = (n) => (!n ? '' : n.type === 'text' ? n.text || '' : n.type === 'hardBreak' ? ' ' : (n.content || []).map(adfText).join(''));

    /** AC field -> one string per criterion: list items if it's a list, otherwise one per paragraph/line */
    const toCriteria = (v) => {
        if (!v) return [];
        if (typeof v === 'string') return v.split(/\r?\n/).map((s) => s.replace(/^\s*([*#-]|\d+[.)])\s*/, '').trim()).filter(Boolean);
        const items = [];
        const walk = (n) => {
            if (n.type === 'listItem') { items.push(adfText(n).trim()); return; }
            (n.content || []).forEach(walk);
        };
        walk(v);
        if (items.length) return items.filter(Boolean);
        return (v.content || []).map((p) => adfText(p).trim()).filter(Boolean);
    };

    /** Read one issue. Returns { key, summary, type, status, url, acceptanceCriteria[] } */
    const readTicket = (key) => {
        key = String(key || '').trim().toUpperCase();
        if (!KEY.test(key)) throw error.create({ name: 'TDA_BAD_TICKET', message: 'Enter a Jira key like BZN-852.' });
        const res = https.get({
            url: SITE + '/rest/api/3/issue/' + key + '?fields=summary,issuetype,status,' + AC_FIELD,
            headers: { Authorization: basicAuth(), Accept: 'application/json' }
        });
        if (res.code === 404) throw error.create({ name: 'TDA_JIRA_NOT_FOUND', message: key + ' was not found in Jira, or the token cannot see it.' });
        if (res.code !== 200) throw error.create({ name: 'TDA_JIRA_HTTP_' + res.code, message: String(res.body).slice(0, 300) });
        const f = JSON.parse(res.body).fields || {};
        return {
            key: key,
            summary: f.summary || '',
            type: (f.issuetype || {}).name || '',
            status: (f.status || {}).name || '',
            url: SITE + '/browse/' + key,
            acceptanceCriteria: toCriteria(f[AC_FIELD])
        };
    };

    return { readTicket, toCriteria };
});
