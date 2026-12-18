// Made-up GitHub and Google Calendar answers, in the shapes the real ones use.

export const FAKE_GITHUB_TOKEN = 'fake-github';
export const FAKE_CALENDAR = 'https://calendar.google.com/calendar/ical/sam%40example.com/private-fake/basic.ics';

const MINUTE = 6e4;
const pad = (n) => String(n).padStart(2, '0');
const midnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Some minutes ago, but never before today.
export const earlier = (minutes) => new Date(Math.max(midnight() + MINUTE, Date.now() - minutes * MINUTE)).toISOString();

export function githubAnswer({ query, variables }) {
  const me = { login: 'sam-sample' };
  const other = { login: 'alex' };
  const nodes = (...list) => ({ nodes: list });
  const item = (type, number, repo, title, more) => ({
    __typename: type, id: `${type}${number}`, number, title, url: `https://github.com/sample/${repo}/${type === 'Issue' ? 'issues' : 'pull'}/${number}`,
    state: 'OPEN', createdAt: '2026-01-05T09:00:00Z', closedAt: null, updatedAt: earlier(number % 100), author: other, repository: { nameWithOwner: `sample/${repo}`, pushedAt: earlier(5) },
    timelineItems: nodes(), ...(type === 'PullRequest' ? { isDraft: false, headRefName: 'topic', commits: nodes(), reviews: nodes() } : {}), ...more,
  });
  const ended = (type, createdAt, actor) => ({ state: type === 'MergedEvent' ? 'MERGED' : 'CLOSED', closedAt: createdAt, timelineItems: nodes({ __typename: type, createdAt, actor }) });
  const commit = { commit: { committedDate: earlier(30), author: { user: me } } };
  const yesterday = new Date(midnight() - 8 * 36e5).toISOString();
  const bug = item('Issue', 57, 'tools', 'Build fails on Windows when the path has spaces');
  const all = [
    item('PullRequest', 412, 'web', 'Stop the search results from flickering', { author: me, createdAt: earlier(90), headRefName: 'DEMO-105-search-flicker', commits: nodes(commit) }),
    item('PullRequest', 409, 'web', 'Cache map tiles between sessions', { reviews: nodes({ submittedAt: earlier(200), author: me }), ...ended('MergedEvent', earlier(60), other) }),
    item('PullRequest', 398, 'web', 'Mentions Sam, but Sam did nothing here'),
    item('PullRequest', 388, 'web', 'DEMO-104: new runner image', ended('MergedEvent', yesterday, me)),
    bug,
  ];
  if (query.includes('issueComments')) {
    const comment = { createdAt: earlier(45), updatedAt: earlier(45), issue: bug, pullRequest: null };
    return { data: { viewer: { ...me, issueComments: { ...nodes(comment), pageInfo: { hasNextPage: false, endCursor: null } } } } };
  }
  if (query.includes('type: REPOSITORY') || query.includes('repositories(') || query.includes('refs(') || query.includes('history(')) return commitAnswer(query, variables, me, yesterday);
  if (!query.includes('search(')) return { data: { viewer: me } };

  // The real search finds nothing without is:pr or is:issue. An unknown word is a mistake here.
  const type = { 'is:pr': 'PullRequest', 'is:issue': 'Issue' };
  let found = variables.find.split(' ').some((w) => type[w]) ? all : [];
  for (const word of variables.find.split(' ')) {
    const [, name, value] = /^([\w-]+):(.+)$/.exec(word);
    const limit = (at) => {
      const [from, to] = value.startsWith('>=') ? [value.slice(2), '9'] : value.startsWith('<=') ? ['0', value.slice(2)] : value.split('..');
      return at && at >= from && at <= to;
    };
    const test = {
      is: (x) => x.__typename === type[word], involves: () => true, author: (x) => x.author === me, 'reviewed-by': (x) => x.reviews?.nodes.some((r) => r.author === me),
      created: (x) => limit(x.createdAt), closed: (x) => limit(x.closedAt), updated: (x) => limit(x.updatedAt),
    }[name];
    if (!test || (value.includes('@') && value !== '@me')) return { errors: [{ message: `Unknown search: ${word}` }] };
    found = found.filter(test);
  }
  return { data: { viewer: me, search: { nodes: found, pageInfo: { hasNextPage: false, endCursor: null } } } };
}

// Sam's repositories, their branches and commits, for the Commits tab. A commit
// on two branches is listed on both, as GitHub does.
// Commit dates keep the committer's time zone, as GitHub gives them.
const zoned = (iso, hours) => `${new Date(Date.parse(iso) + hours * 36e5).toISOString().slice(0, 19)}${hours < 0 ? '-' : '+'}${pad(Math.abs(hours))}:00`;

function commitAnswer(query, variables, me, yesterday) {
  const old = '2026-01-02T10:00:00Z';
  const sam = { email: 'sam@example.com', user: me };
  const commits = [
    { oid: 'c1', repo: 'web', on: ['DEMO-105-search-flicker', 'main'], messageHeadline: 'DEMO-105: keep the results until the new ones arrive', committedDate: zoned(earlier(30), 9), author: sam },
    { oid: 'c2', repo: 'web', on: ['DEMO-105-search-flicker'], messageHeadline: 'Add a test for slow answers', committedDate: zoned(earlier(50), -5), author: sam },
    { oid: 'c3', repo: 'web', on: ['main'], messageHeadline: 'Bump the map library', committedDate: earlier(20), author: { email: 'alex@example.com', user: { login: 'alex' } } },
    { oid: 'c4', repo: 'tools', on: ['fix-windows-paths'], messageHeadline: 'Quote paths with spaces in the build script', committedDate: earlier(100), author: sam },
    { oid: 'c5', repo: 'web', on: ['old-experiment'], messageHeadline: 'Try a canvas renderer', committedDate: old, author: sam },
    { oid: 'c6', repo: 'web', on: ['DEMO-105-search-flicker'], messageHeadline: 'Start on the flicker', committedDate: yesterday, author: sam },
    { oid: 'c7', repo: 'tools', on: ['fix-windows-paths'], messageHeadline: 'Made on the laptop with another email', committedDate: earlier(110), author: { email: 'sam@laptop.local', user: null } },
  ].map((c) => ({ ...c, url: `https://github.com/sample/${c.repo}/commit/${c.oid}` }));
  const tip = (repo, branch) => commits.filter((c) => c.repo === repo && c.on.includes(branch)).map((c) => new Date(c.committedDate).toISOString()).sort().at(-1);
  const repos = { web: ['main', 'DEMO-105-search-flicker', 'old-experiment'], tools: ['main', 'fix-windows-paths'], old: ['main'] };
  const open = new Set(['tools']); // public; the others are private
  const pushed = (repo) => (repo === 'old' ? old : Object.values(repos[repo]).map((b) => tip(repo, b)).filter(Boolean).sort().at(-1));
  const viewer = me;
  const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
  // Like a fine-grained token made for an organization: the user's own list is empty.
  if (query.includes('repositories(')) return { data: { viewer: { ...viewer, repositories: page([]) } } };
  if (query.includes('type: REPOSITORY')) {
    let nodes = Object.keys(repos).map((r) => ({ nameWithOwner: `sample/${r}`, pushedAt: pushed(r), r }));
    for (const word of variables.find.split(' ')) {
      const [, name, value] = /^([\w-]+):(.+)$/.exec(word);
      const test = { is: (x) => (value === 'public') === open.has(x.r), org: (x) => x.nameWithOwner.startsWith(`${value}/`), pushed: (x) => Date.parse(x.pushedAt) >= Date.parse(value.slice(2)) }[name];
      if (!test) return { errors: [{ message: `Unknown search: ${word}` }] };
      nodes = nodes.filter(test);
    }
    return { data: { viewer, search: page(nodes.map(({ r, ...x }) => x)) } };
  }
  const data = { viewer };
  for (let n = 0; variables[`o${n}`]; n++) {
    const repo = variables[`n${n}`];
    if (variables[`o${n}`] !== 'sample' || !repos[repo]) { data[`x${n}`] = null; continue; }
    if (query.includes('refs(')) {
      const nodes = repos[repo].map((name) => ({ name, target: { committedDate: tip(repo, name) ?? old } }));
      if (query.includes('TAG_COMMIT_DATE')) nodes.sort((x, y) => Date.parse(y.target.committedDate) - Date.parse(x.target.committedDate));
      data[`x${n}`] = { refs: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } };
    } else {
      const branch = variables[`b${n}`].replace('refs/heads/', '');
      const at = (c) => Date.parse(c.committedDate);
      const nodes = commits.filter((c) => c.repo === repo && c.on.includes(branch) && at(c) >= Date.parse(variables.since) && at(c) <= Date.parse(variables.until))
        .map(({ oid, messageHeadline, committedDate, url, author }) => ({ oid, messageHeadline, committedDate, url, author }));
      data[`x${n}`] = { ref: { target: { history: { nodes } } } };
    }
  }
  return { data };
}

export function calendarFile() {
  const now = new Date();
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const soon = Math.min(22, now.getHours() + 1);
  const event = (uid, title, from, to, ...more) => ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${from}`, `DTEND:${to}`, ...more, 'END:VEVENT'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:sam@example.com',
    ...event('sync', 'Daily sync', '20260105T000500', '20260105T002500', 'RRULE:FREQ=DAILY', 'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij'),
    ...event('plan', 'DEMO-101: basket walkthrough', `${day}T${pad(soon)}0000`, `${day}T${pad(soon + 1)}0000`, 'LOCATION:https://example.zoom.us/j/123456'),
    ...event('spike', 'Map libraries: first results', `${day}T224500`, `${day}T231500`, 'DESCRIPTION:See https://sample.atlassian.net/browse/DEMO-102'),
    ...event('chat', 'One-to-one', `${day}T231500`, `${day}T234500`),
    'BEGIN:VEVENT', 'UID:trip', 'SUMMARY:Robin is away', `DTSTART;VALUE=DATE:${day}`, 'END:VEVENT',
    ...event('no', 'A meeting Sam declined', `${day}T150000`, `${day}T160000`, 'ATTENDEE;CN="Sample, Sam";PARTSTAT=DECLINED:mailto:sam@example.com'),
    'END:VCALENDAR', ''].join('\r\n');
}

// What others did on Sam's issues, as Jira adds it to a search: { issue id: { comments, histories } }
export function jiraActivity(me) {
  const person = (name) => ({ accountId: `fake-${name}`, displayName: name });
  const yesterday = (hour) => new Date(midnight() - 864e5 + hour * 36e5).toISOString();
  const text = (...content) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content }] });
  const comment = (id, who, created, ...content) => ({ id, author: person(who), created, updated: created, body: text(...content) });
  const change = (id, who, created, item) => ({ id, author: person(who), created, items: [item] });
  const t = (s) => ({ type: 'text', text: s });
  return {
    1001: { comments: [
      { ...comment('1', 'Sam', earlier(200), t('My own comment, which is not news')), author: { accountId: me, displayName: 'Sam Sample' } },
      comment('2', 'Alex', earlier(80), { type: 'mention', attrs: { id: me, text: '@Sam Sample' } }, t(' can you check whether the basket also survives signing out?')),
    ] },
    1004: { histories: [change('3', 'Kim', earlier(150), { field: 'assignee', from: null, fromString: null, to: me, toString: 'Sam Sample' })] },
    1003: { comments: [comment('4', 'Robin', yesterday(15), t('Looks right on page two now.'))],
      histories: [change('5', 'Robin', yesterday(16), { field: 'status', from: '3', fromString: 'In Progress', to: '4', toString: 'In Review' }),
        change('6', 'Robin', yesterday(16), { field: 'timespent', from: '0', fromString: '0', to: '60', toString: '60' })] },
  };
}
