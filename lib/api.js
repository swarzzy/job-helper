// Talks to Tempo and Jira, and turns their data into what the page needs.


const CACHE_MS = 10 * 60 * 1000;
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;

export class ApiError extends Error {
  constructor(status, message, { uncertain = false, halfDone = false } = {}) {
    super(message);
    this.status = status;
    this.uncertain = uncertain; // the change may have gone through anyway
    this.halfDone = halfDone; // part of the change went through; retrying would repeat it
  }
}

function errorText(body) {
  if (!body || typeof body !== 'object') return '';
  const { errors, errorMessages } = body;
  const parts = [...(errorMessages ?? [])];
  if (Array.isArray(errors)) parts.push(...errors.map((e) => e.message));
  else if (errors && typeof errors === 'object') parts.push(...Object.values(errors));
  return parts.filter((x) => typeof x === 'string').join(' ');
}

// Plain text of a Jira comment, and whether it mentions this account.
function readComment(body, accountId) {
  let mentioned = false;
  const read = (node) => {
    if (node.type === 'mention') { mentioned ||= node.attrs?.id === accountId; return node.attrs?.text ?? ''; }
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'emoji') return node.attrs?.text ?? '';
    const inner = (node.content ?? []).map(read).join('');
    return ['text', 'hardBreak', 'paragraph', 'heading', 'listItem', 'codeBlock', 'tableCell'].includes(node.type) ? `${inner} ` : inner;
  };
  const text = read(body ?? {}).replace(/\s+/g, ' ').trim();
  return { text: text.length > 240 ? `${text.slice(0, 240).trimEnd()}…` : text, mentioned };
}

// Plain JavaScript, so the same code also runs in the browser, for the demo.
const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
// 64-bit FNV-1a as 16 hex digits: a short, lasting id for an icon's address.
function hash(text) {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

// `kept` is what an earlier run handed to `keep`, so this one need not ask again.
export function createApi(config, { timeoutMs = 20000, kept = null, keep = () => {}, keepDelayMs = 1000 } = {}) {
  const { jiraBase, tempoBase } = config;
  const auth = {
    Jira: `Basic ${base64(`${config.email}:${config.jiraToken}`)}`,
    Tempo: `Bearer ${config.tempoToken}`,
  };

  async function call(service, method, path, body) {
    const writes = service === 'Tempo' && method !== 'GET';
    let res, text;
    try {
      res = await fetch((service === 'Jira' ? jiraBase : tempoBase) + path, {
        method,
        redirect: 'error', // never forward the token to another address
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          authorization: auth[service],
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      text = await res.text();
    } catch (e) {
      const what = e.name === 'TimeoutError'
        ? `${service} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`
        : `Could not reach ${service}. Check your connection.`;
      throw new ApiError(504, what, { uncertain: writes });
    }

    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* auth errors come back as HTML */ }
    if (res.ok) return data;

    const detail = errorText(data);
    if (res.status === 401) throw new ApiError(401, `${service} rejected the token. It may be wrong or expired; check it in Settings.`);
    if (res.status === 403) throw new ApiError(403, `${service} says this token has no permission for that. ${detail}`.trim());
    if (res.status === 429) throw new ApiError(429, `${service} is limiting requests. Wait a minute and try again.`);
    throw new ApiError(res.status >= 500 ? 502 : res.status,
      detail ? `${service}: ${detail}` : `${service} returned an error (HTTP ${res.status}).`,
      { uncertain: writes && res.status >= 500 });
  }

  // What is remembered, also between runs. Values older than CACHE_MS are still
  // used, and renewed in the background for next time. Failures are never kept.
  const known = { me: kept?.me, attributes: kept?.attributes }; // each { at, value }
  const issues = new Map(); // id -> { at, address, issue }
  const oldKeys = new Map(); // key of a moved issue -> id
  const isOld = (x) => Date.now() - x.at > CACHE_MS;

  let keeping = null;
  function changed() {
    keeping ??= setTimeout(() => {
      keeping = null;
      keep({ ...known, issues: [...issues].filter(([, x]) => Date.now() - x.at < KEEP_MS) });
    }, keepDelayMs);
    keeping.unref?.(); // Node only: the timer never keeps the process running
  }

  function cached(name, load) {
    let renewing = false;
    const renew = async () => {
      known[name] = { at: Date.now(), value: await load() };
      changed();
      return known[name].value;
    };
    return async () => {
      if (!known[name]) return renew();
      if (isOld(known[name]) && !renewing) {
        renewing = true;
        renew().catch(() => {}).finally(() => { renewing = false; });
      }
      return known[name].value;
    };
  }

  const me = cached('me', async () => {
    const u = await call('Jira', 'GET', '/rest/api/3/myself');
    return { accountId: u.accountId, name: u.displayName };
  });

  const attributes = cached('attributes', async () => {
    const page = await call('Tempo', 'GET', '/4/work-attributes?limit=200');
    return page.results.map((a) => ({
      key: a.key, name: a.name, type: a.type, required: a.required,
      options: (a.values ?? []).map((v) => ({ value: v, name: a.names?.[v] ?? v })),
    }));
  });

  // Project icons and photos are not part of the data, so nothing waits for them: an issue
  // carries a local address that the page loads on its own.
  const icons = new Map(); // id -> { address, expires, icon: Promise<{ type, bytes } | null> }
  async function loadIcon(address) {
    try {
      const url = new URL(address);
      const ours = url.origin === new URL(jiraBase).origin;
      if (!ours && url.protocol !== 'https:') return null;
      // fetch drops the authorization header if Jira redirects to another site.
      const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: ours ? { authorization: auth.Jira } : {} });
      const type = (res.headers.get('content-type') ?? '').split(';')[0];
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!res.ok || !/^image\/[a-z0-9.+-]+$/.test(type) || bytes.length > 200000) return null;
      return { type, bytes };
    } catch { return null; }
  }
  function iconPath(address) {
    if (!address) return null;
    const id = hash(address);
    if (!icons.has(id)) icons.set(id, { address, expires: 0 });
    return `icon/${id}`; // relative, so it also works below a folder
  }

  for (const [id, x] of kept?.issues ?? []) {
    iconPath(x.address); // so that its icon can be asked for
    iconPath(x.photo);
    issues.set(id, x);
  }
  // `people` adds the assignee, for lists that asked for it. It is not remembered
  // with the issue, only where the photo is, which a saved list may still show.
  const remember = (list, { people = false } = {}) => list.map((raw) => {
    const { summary, status, project, assignee } = raw.fields;
    const address = project?.avatarUrls?.['48x48'];
    const issue = {
      id: Number(raw.id), key: raw.key, summary, status: status?.name ?? '',
      project: project?.name ?? '', icon: iconPath(address),
    };
    const photo = people ? assignee?.avatarUrls?.['48x48'] : issues.get(issue.id)?.photo;
    issues.set(issue.id, { at: Date.now(), address, photo, issue });
    changed();
    return people ? { ...issue, assignee: assignee ? { name: assignee.displayName ?? '', photo: iconPath(photo) } : null } : issue;
  });
  const ISSUE_FIELDS = ['summary', 'status', 'project'];

  async function fetchIssues(idsOrKeys) {
    const found = [];
    for (let i = 0; i < idsOrKeys.length; i += 100) {
      const page = await call('Jira', 'POST', '/rest/api/3/issue/bulkfetch',
        { issueIdsOrKeys: idsOrKeys.slice(i, i + 100).map(String), fields: ISSUE_FIELDS });
      found.push(...remember(page.issues));
    }
    return found;
  }

  // `fresh` waits for old titles to be renewed; otherwise they are used as they are.
  async function attachIssues(worklogs, { fresh = false } = {}) {
    const ids = [...new Set(worklogs.map((w) => w.issueId))];
    const old = ids.filter((id) => issues.has(id) && isOld(issues.get(id)));
    const missing = ids.filter((id) => !issues.has(id));
    if (fresh) missing.push(...old);
    else if (old.length) fetchIssues(old).catch(() => {});
    if (missing.length) await fetchIssues(missing);
    return worklogs.map((w) => ({
      ...w,
      issue: issues.get(w.issueId)?.issue ?? { id: w.issueId, key: `#${w.issueId}`, summary: 'Issue not visible to you in Jira', status: '' },
    }));
  }

  const toEntry = (w) => ({
    id: w.tempoWorklogId, issueId: w.issue.id, date: w.startDate, start: (w.startTime ?? '00:00:00').slice(0, 5),
    seconds: w.timeSpentSeconds, description: w.description ?? '',
    attributes: Object.fromEntries((w.attributes?.values ?? []).map((a) => [a.key, a.value])),
  });

  async function worklogs(from, to) {
    const { accountId } = await me();
    const out = [];
    for (;;) {
      const page = await call('Tempo', 'GET',
        `/4/worklogs/user/${encodeURIComponent(accountId)}?from=${from}&to=${to}&limit=${PAGE_SIZE}&offset=${out.length}`);
      out.push(...page.results.map(toEntry));
      if (!page.metadata.next || page.results.length === 0) return out;
    }
  }

  async function schedule(from, to) {
    try {
      const page = await call('Tempo', 'GET', `/4/user-schedule?from=${from}&to=${to}`);
      return Object.fromEntries(page.results.map((d) => [d.date, d.requiredSeconds]));
    } catch (e) {
      if (e.status === 403) return null; // token without schedule access: totals still work
      throw e;
    }
  }

  const attributeList = (map) => Object.entries(map).filter(([, v]) => v !== '' && v != null).map(([key, value]) => ({ key, value }));
  // Tempo cannot change the issue of a worklog, so moving one means adding it to
  // the new issue and deleting the original. The original goes last, so no
  // failure can lose the time.
  async function move(old, issueId, body) {
    const added = await call('Tempo', 'POST', '/4/worklogs', { ...body, issueId });
    const drop = async (id) => {
      try { await call('Tempo', 'DELETE', `/4/worklogs/${id}`); } catch (e) {
        // No clear answer, or already deleted elsewhere: look whether it is gone.
        try { await call('Tempo', 'GET', `/4/worklogs/${id}`); } catch (check) { if (check.status === 404) return; }
        throw e;
      }
    };
    try { await drop(old.tempoWorklogId); } catch (reason) {
      try { await drop(added.tempoWorklogId); } catch {
        throw new ApiError(502, 'The entry was added to the new work item, but the original could not be deleted, so the time may be logged twice. Cancel to reload the week, then delete the one you do not want.', { halfDone: true });
      }
      throw new ApiError(reason.status, `The original entry could not be deleted, so nothing was changed. ${reason.message}`);
    }
    return added;
  }

  // For an entry that was just saved. A Jira hiccup here must not look like a failed save.
  async function withIssue(w) {
    const entry = toEntry(w);
    try { return (await attachIssues([entry]))[0]; } catch {
      return { ...entry, issue: { id: entry.issueId, key: `#${entry.issueId}`, summary: 'Title not loaded. Reload the week to see it.', status: '' } };
    }
  }

  return {
    async icon(id) {
      const known = icons.get(id);
      if (!known) return null;
      if (known.expires < Date.now()) Object.assign(known, { expires: Date.now() + CACHE_MS, icon: loadIcon(known.address) });
      return known.icon;
    },

    async check() {
      const user = await me();
      const today = new Date().toISOString().slice(0, 10);
      await Promise.all([attributes(), worklogs(today, today)]);
      return user;
    },

    async week(from, to) {
      const [user, attrs, required, entries] = await Promise.all([
        me(), attributes(), schedule(from, to), worklogs(from, to).then((list) => attachIssues(list)),
      ]);
      return { user, attributes: attrs, required, entries };
    },

    // Learns the titles of a period that may be opened next.
    async titles(from, to) { await attachIssues(await worklogs(from, to)); },

    async suggestions(from, to) {
      const [recent, assigned] = await Promise.all([
        worklogs(from, to).then((list) => attachIssues(list, { fresh: true })),
        call('Jira', 'POST', '/rest/api/3/search/jql', {
          jql: 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC', fields: ISSUE_FIELDS, maxResults: 100,
        }),
      ]);
      const seen = new Map();
      for (const w of recent.reverse()) if (!seen.has(w.issueId)) seen.set(w.issueId, w.issue);
      return { recent: [...seen.values()], assigned: remember(assigned.issues) };
    },

    // Issues the user changed or opened on one day, changed ones first. Jira takes
    // both kinds of date in the user's own time zone. It keeps only the latest
    // view of an issue, so one opened again later no longer counts for this day.
    async interacted(date) {
      const { accountId } = await me();
      const next = new Date(Date.parse(date) + 864e5).toISOString().slice(0, 10);
      const day = date.replaceAll('-', '/');
      const find = async (jql) => remember((await call('Jira', 'POST', '/rest/api/3/search/jql', { jql, fields: [...ISSUE_FIELDS, 'assignee'], maxResults: 100 })).issues, { people: true });
      const [changed, opened] = await Promise.all([
        find(`issuekey IN updatedBy("${accountId}", "${day}", "${day}") ORDER BY updated DESC`), // the last day is included
        find(`lastViewed >= "${date}" AND lastViewed < "${next}" ORDER BY lastViewed DESC`),
      ]);
      const ids = new Set(changed.map((i) => i.id));
      return [...changed.map((i) => ({ ...i, how: 'changed' })), ...opened.filter((i) => !ids.has(i.id)).map((i) => ({ ...i, how: 'opened' }))];
    },

    // Jira has no official way to read the list behind its bell, so this builds a
    // similar one: what other people did in that time on issues the user has,
    // reported or watches, and comments that mention the user anywhere.
    async notifications(since, until) {
      const { accountId } = await me();
      const hours = Math.ceil((Date.now() - since) / 36e5); // relative, so Jira's idea of the time zone does not matter
      const search = {
        jql: `(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser() OR comment ~ currentUser()) AND updated >= "-${hours}h" ORDER BY updated DESC`,
        fields: [...ISSUE_FIELDS, 'assignee', 'reporter', 'watches', 'comment'], expand: 'changelog', maxResults: 100,
      };
      const raws = [];
      for (let page = {}, n = 0; n < 5 && (n === 0 || page.nextPageToken); n++) { // a limit, for days long ago
        page = await call('Jira', 'POST', '/rest/api/3/search/jql', { ...search, ...(page.nextPageToken && { nextPageToken: page.nextPageToken }) });
        raws.push(...page.issues);
      }
      const time = (x) => new Date(x.created).getTime();
      const recent = (x) => time(x) >= since;
      const cutShort = (list, total) => list.length < total && list.every(recent); // Jira sends only the latest few
      const found = remember(raws, { people: true });

      // Time logging alone fills the short history, so this asks for the changes that matter.
      const longer = new Map(); // issue id -> changes
      const short = raws.filter((r) => cutShort(r.changelog?.histories ?? [], r.changelog?.total)).map((r) => r.id);
      for (let page = {}, n = 0; short.length && (n === 0 || page.nextPageToken); n++) {
        page = await call('Jira', 'POST', '/rest/api/3/changelog/bulkfetch',
          { issueIdsOrKeys: short, fieldIds: ['status', 'assignee'], maxResults: 1000, ...(page.nextPageToken && { nextPageToken: page.nextPageToken }) });
        for (const x of page.issueChangeLogs) longer.set(String(x.issueId), [...(longer.get(String(x.issueId)) ?? []), ...x.changeHistories]);
      }
      async function allComments(id) {
        const list = [];
        for (;;) {
          const page = await call('Jira', 'GET', `/rest/api/3/issue/${id}/comment?orderBy=-created&maxResults=100&startAt=${list.length}`);
          list.push(...page.comments);
          if (!page.comments.length || !cutShort(list, page.total)) return list;
        }
      }

      const items = await Promise.all(raws.map(async (raw, n) => {
        const { assignee, reporter, watches, comment } = raw.fields;
        const mine = assignee?.accountId === accountId || reporter?.accountId === accountId || !!watches?.isWatching;
        let comments = comment?.comments ?? [];
        if (cutShort(comments, comment?.total)) comments = await allComments(raw.id);
        const changes = longer.get(raw.id) ?? raw.changelog?.histories ?? [];
        const out = [];
        const add = (x, kind, more) => out.push({ id: `${raw.id}-${kind}-${x.id}`, at: new Date(x.created).toISOString(), kind, who: x.author?.displayName ?? 'Someone', issue: found[n], ...more });
        const byOthers = (x) => recent(x) && time(x) < until && x.author?.accountId !== accountId;
        for (const c of comments.filter(byOthers)) {
          const { text, mentioned } = readComment(c.body, accountId);
          if (mentioned || mine) add(c, mentioned ? 'mentioned' : 'commented', { text, comment: c.id });
        }
        for (const c of changes.filter(byOthers)) {
          for (const i of c.items) {
            if (i.field === 'assignee' && i.to === accountId) add(c, 'assigned');
            if (i.field === 'status' && mine) add(c, 'status', { from: i.fromString, to: i.toString });
          }
        }
        return out;
      }));
      return items.flat().sort((a, b) => b.at.localeCompare(a.at));
    },

    // The issue each text names by its key, such as a pull request title. Null where there is none.
    // A moved issue comes back under its new key, so old keys are looked up one by one, once.
    async named(texts) {
      const keys = texts.map((t) => [...new Set(t.toUpperCase().match(/\b[A-Z][A-Z0-9_]+-\d+\b/g) ?? [])]);
      const all = () => new Map([
        ...[...oldKeys].map(([key, id]) => [key, issues.get(id).issue]),
        ...[...issues.values()].map((x) => [x.issue.key, x.issue]),
      ]);
      const missing = [...new Set(keys.flat())].filter((k) => !all().has(k));
      const found = missing.length ? await fetchIssues(missing) : [];
      if (found.some((i) => !missing.includes(i.key))) {
        await Promise.all(missing.filter((k) => !found.some((i) => i.key === k)).map(async (k) => {
          const [issue] = await fetchIssues([k]).catch(() => []); // the others are still worth having
          if (issue) oldKeys.set(k, issue.id);
        }));
      }
      const byKey = all();
      return keys.map((list) => list.map((k) => byKey.get(k)).find(Boolean) ?? null);
    },

    // A full key is looked up as typed, whatever the project.
    async search(query, project = '') {
      const q = query.trim();
      if (/^[a-z][a-z0-9_]*-\d+$/i.test(q)) return fetchIssues([q.toUpperCase()]);
      const words = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => `${w}*`);
      if (!words.length) return [];
      const page = await call('Jira', 'POST', '/rest/api/3/search/jql', {
        jql: `${project && `project = "${project}" AND `}summary ~ "${words.join(' ')}" ORDER BY updated DESC`, fields: ISSUE_FIELDS, maxResults: 30,
      });
      return remember(page.issues);
    },

    async create(entry) {
      const { accountId } = await me();
      return withIssue(await call('Tempo', 'POST', '/4/worklogs', {
        authorAccountId: accountId, issueId: entry.issueId, startDate: entry.date, startTime: `${entry.start}:00`,
        timeSpentSeconds: entry.seconds, description: entry.description, attributes: attributeList(entry.attributes),
      }));
    },

    // A Tempo update replaces the whole worklog, so start from what is stored
    // now and keep everything the caller does not mention.
    async update(id, changes) {
      const { accountId } = await me();
      const old = await call('Tempo', 'GET', `/4/worklogs/${id}`);
      if (old.author.accountId !== accountId) throw new ApiError(403, 'This entry belongs to someone else.');
      const stored = toEntry(old);
      const entry = { ...stored, ...changes };
      const body = {
        authorAccountId: accountId, startDate: entry.date, startTime: `${entry.start}:00`,
        timeSpentSeconds: entry.seconds, description: entry.description,
        attributes: attributeList({ ...stored.attributes, ...changes.attributes }),
      };
      // Fully billable stays fully billable; a custom billable amount is kept.
      if (old.billableSeconds !== undefined) {
        body.billableSeconds = old.billableSeconds === old.timeSpentSeconds ? entry.seconds : old.billableSeconds;
      }
      return withIssue(entry.issueId !== old.issue.id
        ? await move(old, entry.issueId, body)
        : await call('Tempo', 'PUT', `/4/worklogs/${id}`, body));
    },

    remove: (id) => call('Tempo', 'DELETE', `/4/worklogs/${id}`),
  };
}
