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
 *  8 December 2026     Natalie Zifcak          ACs with a heading + sub-bullets (e.g. BZN-686) come back as { title, points[] }
 *  9 December 2026     Gracie Fogarty          postComment: post the Test Data Factory comment (Jira wiki markup, REST v2) and return its id and link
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

    /** Plain text of an Atlassian Document Format node; block nodes are joined with a space */
    const adfText = (n) => {
        if (!n) return '';
        if (n.type === 'text') return n.text || '';
        if (n.type === 'hardBreak') return ' ';
        return (n.content || []).map(adfText).join(n.type === 'paragraph' || n.type === 'heading' ? '' : ' ').replace(/\s+/g, ' ');
    };

    /** Sub-bullet text under a list item, flattened (any depth) */
    const subPoints = (li) => {
        const out = [];
        const walk = (n) => (n.content || []).forEach((c) => {
            if (c.type === 'listItem') { const p = (c.content || []).find((x) => x.type === 'paragraph'); if (p) out.push(adfText(p).trim()); }
            walk(c);
        });
        (li.content || []).filter((c) => c.type !== 'paragraph').forEach(walk);
        return out.filter(Boolean);
    };

    /**
     * AC field -> [{ title, points[] }]. Each top-level list item is one AC: its first paragraph is the
     * title, nested bullets are the details. No list: one AC per paragraph/line.
     */
    const toCriteria = (v) => {
        if (!v) return [];
        if (typeof v === 'string') return v.split(/\r?\n/).map((s) => s.replace(/^\s*([*#-]|\d+[.)])\s*/, '').trim()).filter(Boolean).map((t) => ({ title: t, points: [] }));
        const top = [];
        const find = (n) => (n.content || []).forEach((c) => {
            if (c.type === 'bulletList' || c.type === 'orderedList') (c.content || []).forEach((li) => top.push(li));
            else if (c.type !== 'listItem') find(c);
        });
        find(v);
        if (top.length) {
            return top.map((li) => {
                const first = (li.content || []).find((x) => x.type === 'paragraph');
                return { title: first ? adfText(first).trim() : '', points: subPoints(li) };
            }).filter((a) => a.title || a.points.length);
        }
        return (v.content || []).map((p) => adfText(p).trim()).filter(Boolean).map((t) => ({ title: t, points: [] }));
    };

    /** One line per AC (title: details), for comparing with the saved plan */
    const asText = (a) => a.title + (a.points.length ? ': ' + a.points.join(' ') : '');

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
        const items = toCriteria(f[AC_FIELD]);
        return {
            key: key,
            summary: f.summary || '',
            type: (f.issuetype || {}).name || '',
            status: (f.status || {}).name || '',
            url: SITE + '/browse/' + key,
            acItems: items,
            acceptanceCriteria: items.map(asText)
        };
    };

    const MAX_COMMENT = 30000;

    /** Post a comment (Jira wiki markup) on an issue. Returns { id, created, url } */
    const postComment = (key, body) => {
        key = String(key || '').trim().toUpperCase();
        if (!KEY.test(key)) throw error.create({ name: 'TDA_BAD_TICKET', message: 'Enter a Jira key like BZN-852.' });
        const text = String(body || '').trim();
        if (!text) throw error.create({ name: 'TDA_NO_COMMENT', message: 'The comment is empty.' });
        if (text.length > MAX_COMMENT) throw error.create({ name: 'TDA_COMMENT_TOO_LONG', message: 'The comment is ' + text.length + ' characters; Jira takes ' + MAX_COMMENT + '.' });
        const res = https.post({
            url: SITE + '/rest/api/2/issue/' + key + '/comment', // v2 takes wiki markup as a plain string
            headers: { Authorization: basicAuth(), Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: text })
        });
        if (res.code === 401 || res.code === 403) throw error.create({ name: 'TDA_JIRA_NO_PERMISSION', message: 'The Jira account the tool uses (' + EMAIL + ') cannot comment on ' + key + ' (HTTP ' + res.code + ').' });
        if (res.code === 404) throw error.create({ name: 'TDA_JIRA_NOT_FOUND', message: key + ' was not found in Jira, or the token cannot see it.' });
        if (res.code !== 201) throw error.create({ name: 'TDA_JIRA_HTTP_' + res.code, message: String(res.body).slice(0, 300) });
        const c = JSON.parse(res.body);
        return { id: String(c.id), created: c.created || null, url: SITE + '/browse/' + key + '?focusedCommentId=' + c.id + '#comment-' + c.id };
    };

    return { readTicket, toCriteria, postComment, SITE };
});
