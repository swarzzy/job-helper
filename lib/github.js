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

  return {
    check: login,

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
