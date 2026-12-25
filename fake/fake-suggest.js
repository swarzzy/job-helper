// Suggested jobs without AI, for sample mode, the demo and the tests: simple rules
// over the same day data Claude would get, with a pause like a real answer.

import { readAnswer } from '../lib/suggest.js';

export function createFakeSuggester({ delayMs = 1200 } = {}) {
  const wait = () => new Promise((resolve) => { setTimeout(resolve, delayMs); });
  const typed = (day, start) => day.jobTypes.find((t) => t.toLowerCase().startsWith(start)) ?? '';
  const span = (from, to) => (from && to ? (to.slice(0, 2) * 60 + Number(to.slice(3))) - (from.slice(0, 2) * 60 + Number(from.slice(3))) : 0);

  return {
    check: async () => {},
    async suggest(day) {
      await wait();
      const out = [];
      for (const e of day.calendar) {
        if (e.key && !e.allDay && (!day.now || e.end <= day.now)) out.push({ key: e.key, minutes: span(e.start, e.end), jobType: typed(day, 'meeting'), description: e.title, reason: `The ${e.start} event in the calendar.` });
      }
      for (const g of day.githubActivity) {
        if (g.key && !g.mine && g.did.includes('reviewed')) out.push({ key: g.key, minutes: 45, jobType: typed(day, 'validation'), description: 'Code review', reason: `You reviewed a pull request in ${g.repo}.` });
      }
      const byKey = Map.groupBy(day.commits.filter((c) => c.key), (c) => c.key);
      for (const [key, commits] of byKey) {
        const times = commits.map((c) => c.at).filter(Boolean).sort();
        out.push({ key, minutes: Math.max(60, span(times[0], times.at(-1)) + 30), jobType: typed(day, 'coding'), description: 'Development', reason: `${commits.length} commit${commits.length === 1 ? '' : 's'} on its branch.` });
      }
      for (const t of day.jiraTasks) {
        if (t.key && !out.some((s) => s.key === t.key)) out.push({ key: t.key, minutes: 30, jobType: '', description: 'Task review', reason: `You ${t.how || 'opened'} it in Jira.` });
      }
      const unlinked = day.calendar.filter((e) => !e.key && !e.allDay).length;
      const answer = { suggestions: out, note: unlinked ? `${unlinked} calendar event${unlinked === 1 ? ' has' : 's have'} no task key, so ${unlinked === 1 ? 'it is' : 'they are'} left out.` : '' };
      return { ...readAnswer(answer, day), run: { via: 'sample', model: 'sample rules, no AI', ms: delayMs, costUsd: 0, answer } };
    },
  };
}
