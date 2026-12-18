// Reads from GitHub the pull requests and issues the user did something to on one day.
//
// There is no single question for that, so this asks one for each kind of action,
// all at once. Each asks for as little as it can: one broad search with every
// detail took 25 seconds for a day two weeks ago, these take about 3 for any day.

import { ApiError } from './api.js';

const ISSUE = '__typename id number title url state updatedAt author { login } repository { nameWithOwner }';
const PULL = `${ISSUE} isDraft headRefName`;
const ITEM = `... on Issue { ${ISSUE} } ... on PullRequest { ${PULL} }`;
const CLOSED = '... on ClosedEvent { createdAt actor { login } }';
const ENDS = `
  ... on Issue { timelineItems(last: 10, itemTypes: [CLOSED_EVENT]) { nodes { __typename ${CLOSED} } } }
  ... on PullRequest { timelineItems(last: 10, itemTypes: [CLOSED_EVENT, MERGED_EVENT]) { nodes { __typename ${CLOSED} ... on MergedEvent { createdAt actor { login } } } } }`;
const COMMITS = '... on PullRequest { commits(last: 100) { nodes { commit { committedDate author { user { login } } } } } }';
const REVIEWS = '... on PullRequest { reviews(last: 50, author: $login) { nodes { submittedAt } } }';

const ORDER = ['opened', 'merged', 'closed', 'reviewed', 'pushed', 'commented'];
const PAGES = 10;
const REPOS = 100; // repositories pushed to that day or later, at most
const BRANCHES = 300; // branches looked at in each of them, at most
const BATCH = 10; // repositories or branches asked about in one request; the requests run together

export function createGithub(token, { base = 'https://api.github.com', timeoutMs = 20000 } = {}) {
  async function ask(query, variables = {}) {
    let res, data;
    try {
      res = await fetch(`${base}/graphql`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      data = await res.json().catch(() => null);
    } catch (e) {
      throw new ApiError(504, e.name === 'TimeoutError' ? `GitHub did not answer within ${Math.round(timeoutMs / 1000)} seconds.` : 'Could not reach GitHub. Check your connection.');
    }
    if (res.status === 401) throw new ApiError(401, 'GitHub rejected the token. It may be wrong or expired.');
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) throw new ApiError(429, 'GitHub is limiting requests. Try again later.');
    const problem = data?.errors?.[0]?.message ?? data?.message;
    if (!res.ok || !data?.data?.viewer) throw new ApiError(502, problem ? `GitHub: ${problem}` : `GitHub returned an error (HTTP ${res.status}).`);
    return { ...data.data, partial: !!data.errors }; // some organizations may have refused this token
  }

  let known = null;
  async function login() {
    known ??= (await ask('{ viewer { login } }')).viewer.login;
    return known;
  }

  // Asks the same small question about many things, `BATCH` in each request, all
  // requests at once. `part(n)` gives the question for thing n, with its variables named $<name><n>.
  async function batched(list, types, part, values) {
    const groups = [];
    for (let at = 0; at < list.length; at += BATCH) groups.push(list.slice(at, at + BATCH));
    const answers = await Promise.all(groups.map(async (group) => {
      const vars = {}, decl = [];
      group.forEach((thing, n) => {
        for (const [name, value] of Object.entries(values(thing))) { vars[name + n] = value; decl.push(`$${name}${n}: ${types[name]}`); }
      });
      for (const [name, value] of Object.entries(values.shared ?? {})) { vars[name] = value; decl.push(`$${name}: ${types[name]}`); }
      const page = await ask(`query (${decl.join(', ')}) { viewer { login } ${group.map((_, n) => part(n)).join(' ')} }`, vars);
      return group.map((thing, n) => [thing, page[`x${n}`], page.partial]);
    }));
    return answers.flat();
  }

  return {
    check: login,

    // The user's commits of one day on every branch they can see. GitHub has no
    // search for that (commit search covers main branches only), so this looks at
    // the repositories pushed to since the day began, at their branches that moved
    // since then, and at the commits of each by this user.
    //
    // Commit dates keep the committer's time zone ("2026-12-18T09:00:00+03:00"),
    // so they are compared as times, never as text. A commit is the user's when
    // GitHub links its author email to them, or its email is one of `emails`. Other
    // commits whose email it links to no one are counted apart, since that is the
    // usual reason for one's own to be missing.
    async commits(from, to, { emails = [] } = {}) {
      const mine = new Set(emails.map((e) => e.toLowerCase()));
      const since = `${from.toISOString().slice(0, 19)}Z`, until = `${to.toISOString().slice(0, 19)}Z`;
      const thatDay = (at) => Date.parse(at) >= from.getTime() && Date.parse(at) < to.getTime();
      const me = await login();
      let partial = false;

      // Repositories pushed to since the day began. The user's own list is empty for
      // a fine-grained token made for an organization, so searches find the private
      // ones the token can read and those of pull requests the user was in, and then
      // the public ones of the same owners.
      const found = new Map(); // name -> repository
      const keep = (r) => { if (r?.nameWithOwner && Date.parse(r.pushedAt) >= from.getTime() && found.size < REPOS) found.set(r.nameWithOwner, r); };
      async function listed() {
        const query = `query ($after: String) { viewer { login repositories(first: 100, after: $after, orderBy: { field: PUSHED_AT, direction: DESC },
          ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) { pageInfo { hasNextPage endCursor } nodes { nameWithOwner pushedAt } } } }`;
        for (let after = null, n = 0; n < PAGES; n++) {
          const page = await ask(query, { after });
          partial ||= page.partial;
          const { nodes, pageInfo } = page.viewer.repositories;
          nodes.forEach(keep);
          if (nodes.some((r) => r && Date.parse(r.pushedAt) < from.getTime()) || !pageInfo.hasNextPage) return;
          after = pageInfo.endCursor;
        }
      }
      async function searched(find, type = 'REPOSITORY') {
        const fields = 'nameWithOwner pushedAt';
        const query = `query ($find: String!, $after: String) { viewer { login }
          search(query: $find, type: ${type}, first: 100, after: $after) { pageInfo { hasNextPage endCursor }
            nodes { ... on Repository { ${fields} } ... on PullRequest { repository { ${fields} } } } } }`;
        for (let after = null, n = 0; n < PAGES; n++) {
          const page = await ask(query, { find, after });
          partial ||= page.partial;
          if (!page.search) return; // such as an owner that is a person, not an organization
          for (const r of page.search.nodes) keep(r?.repository ?? r);
          if (!page.search.pageInfo.hasNextPage) return;
          after = page.search.pageInfo.endCursor;
        }
      }
      const pushed = `pushed:>=${since}`;
      await Promise.all([listed(), searched(`is:private ${pushed}`), searched(`is:pr involves:@me updated:>=${since}`, 'ISSUE')]);
      const named = (r) => { const [owner, name] = r.nameWithOwner.split('/'); return { o: owner, n: name }; };
      const branches = []; // { repo, branch } of all repositories
      const commits = new Map(); // oid -> commit
      const others = new Set(), unlinked = new Map(); // oid; email -> oids
      // Reads the branches of these repositories that moved, and the commits on them.
      async function look(repos) {
        const moved = [];
        // Branches whose newest commit is from that day or later. They come newest first,
        // so one page is usually enough. Should GitHub not keep that order, every page is read.
        let todo = repos.map((r) => ({ repo: r, after: null, seen: 0 }));
        while (todo.length) {
          const next = [];
          const pages = await batched(todo, { o: 'String!', n: 'String!', a: 'String' },
            (n) => `x${n}: repository(owner: $o${n}, name: $n${n}) { refs(refPrefix: "refs/heads/", first: 100, after: $a${n}, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
              pageInfo { hasNextPage endCursor } nodes { name target { ... on Commit { committedDate } } } } }`,
            (t) => ({ ...named(t.repo), a: t.after }));
          for (const [t, repo, cut] of pages) {
            partial ||= cut || !repo;
            const refs = repo?.refs;
            if (!refs) continue;
            const dates = refs.nodes.map((b) => Date.parse(b?.target?.committedDate) || 0);
            refs.nodes.forEach((b, i) => { if (dates[i] >= from.getTime()) moved.push({ repo: t.repo, branch: b.name }); });
            t.seen += refs.nodes.length;
            const newestFirst = dates.every((d, i) => i === 0 || d <= dates[i - 1]);
            if (refs.pageInfo.hasNextPage && !(newestFirst && dates.at(-1) < from.getTime())) {
              if (t.seen < BRANCHES) next.push({ ...t, after: refs.pageInfo.endCursor });
              else partial = true;
            }
          }
          todo = next;
        }

        // The same commit is on every branch that has it: each is listed once, with all of them.
        const histories = await batched(moved, { o: 'String!', n: 'String!', b: 'String!', since: 'GitTimestamp!', until: 'GitTimestamp!' },
          (n) => `x${n}: repository(owner: $o${n}, name: $n${n}) { ref(qualifiedName: $b${n}) { target { ... on Commit {
            history(first: 100, since: $since, until: $until) { nodes { oid messageHeadline committedDate url author { email user { login } } } } } } } }`,
          Object.assign((b) => ({ ...named(b.repo), b: `refs/heads/${b.branch}` }), { shared: { since, until } }));
        for (const [b, repo, cut] of histories) {
          partial ||= cut;
          for (const c of repo?.ref?.target?.history?.nodes ?? []) {
            if (!c || !thatDay(c.committedDate)) continue;
            const who = c.author?.user?.login;
            if (who !== me && !mine.has(c.author?.email?.toLowerCase())) {
              if (who) others.add(c.oid);
              else if (c.author?.email) unlinked.set(c.author.email, (unlinked.get(c.author.email) ?? new Set()).add(c.oid));
              continue;
            }
            if (!commits.has(c.oid)) commits.set(c.oid, { id: c.oid, title: c.messageHeadline, url: c.url, at: new Date(c.committedDate).toISOString(), repo: b.repo.nameWithOwner, branches: [] });
            commits.get(c.oid).branches.push(b.branch);
          }
        }
        branches.push(...moved);
      }

      // The public repositories of the same owners are searched while the others are read.
      const first = [...found.values()];
      const owners = new Set(first.map((r) => r.nameWithOwner.split('/')[0]).filter((o) => o !== me));
      await Promise.all([
        look(first),
        Promise.all([...owners].map((o) => searched(`org:${o} is:public ${pushed}`))).then(() => look([...found.values()].filter((r) => !first.includes(r)))),
      ]);
      return {
        partial,
        commits: [...commits.values()].sort((a, b) => b.at.localeCompare(a.at)),
        // What was looked at, to explain an empty or short list.
        looked: { repos: found.size, branches: branches.length, others: others.size, unlinked: [...unlinked].map(([email, oids]) => ({ email, count: oids.size })) },
      };
    },

    async between(from, to) {
      const me = await login();
      const time = (d) => `${d.toISOString().slice(0, 19)}Z`;
      const during = `${time(from)}..${time(to)}`;
      const around = `created:<=${time(to)} updated:>=${time(from)}`; // there that day, and touched then or later
      const thatDay = (at) => Date.parse(at) >= from.getTime() && Date.parse(at) < to.getTime();
      const mine = (who, at) => who?.login === me && thatDay(at);

      let partial = false;
      const items = new Map(); // id -> { item, did }
      const add = (item, did) => {
        if (!items.has(item.id)) items.set(item.id, { item, did: new Set() });
        items.get(item.id).did.add(did);
      };

      // `find` needs is:pr or is:issue: without them GitHub finds nothing, and does not say so.
      async function search(find, more, each) {
        const query = `query ($find: String!, $after: String${more.includes('$login') ? ', $login: String!' : ''}) {
          viewer { login }
          search(query: $find, type: ISSUE, first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ITEM} ${more} } }
        }`;
        for (let after = null, n = 0; n < PAGES; n++) {
          const page = await ask(query, { find, after, login: me });
          partial ||= page.partial;
          for (const item of page.search.nodes) if (item?.id) for (const did of each(item)) add(item, did);
          if (!page.search.pageInfo.hasNextPage) return;
          after = page.search.pageInfo.endCursor;
        }
      }

      async function comments() {
        const query = `query ($after: String) { viewer { login issueComments(first: 100, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
          pageInfo { hasNextPage endCursor } nodes { createdAt updatedAt issue { ${ISSUE} } pullRequest { ${PULL} } } } } }`;
        for (let after = null, n = 0; n < PAGES; n++) {
          const page = await ask(query, { after });
          partial ||= page.partial;
          const { nodes, pageInfo } = page.viewer.issueComments;
          for (const c of nodes) if (c && thatDay(c.createdAt)) { const item = c.pullRequest ?? c.issue; if (item) add(item, 'commented'); }
          if (!pageInfo.hasNextPage || Date.parse(nodes.at(-1)?.updatedAt) < from.getTime()) return;
          after = pageInfo.endCursor;
        }
      }

      const ended = (item) => {
        const by = (type) => item.timelineItems.nodes.some((e) => e?.__typename === type && mine(e.actor, e.createdAt));
        return by('MergedEvent') ? ['merged'] : by('ClosedEvent') ? ['closed'] : []; // merging closes it as well
      };
      await Promise.all([
        search(`is:pr author:@me created:${during}`, '', () => ['opened']),
        search(`is:issue author:@me created:${during}`, '', () => ['opened']),
        search(`is:pr involves:@me closed:${during}`, ENDS, ended),
        search(`is:issue involves:@me closed:${during}`, ENDS, ended),
        search(`is:pr reviewed-by:@me ${around}`, REVIEWS, (i) => (i.reviews?.nodes.some((r) => thatDay(r?.submittedAt)) ? ['reviewed'] : [])),
        search(`is:pr author:@me ${around}`, COMMITS, (i) => (i.commits.nodes.some((c) => mine(c?.commit.author?.user, c?.commit.committedDate)) ? ['pushed'] : [])),
        comments(),
      ]);

      return {
        partial,
        items: [...items.values()]
          .map(({ item: i, did }) => ({
            id: i.id, kind: i.__typename === 'PullRequest' ? 'pull' : 'issue', title: i.title, url: i.url,
            state: i.isDraft && i.state === 'OPEN' ? 'draft' : i.state.toLowerCase(),
            name: `${i.repository.nameWithOwner}#${i.number}`, branch: i.headRefName ?? '', updated: i.updatedAt, mine: i.author?.login === me,
            did: ORDER.filter((x) => did.has(x)),
          }))
          .sort((a, b) => b.updated.localeCompare(a.updated)),
      };
    },
  };
}
