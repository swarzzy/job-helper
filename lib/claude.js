// Sends the suggestion request to Claude, from the local server only (it runs commands):
// through Claude Code installed on this computer, or through the Anthropic API.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from './api.js';
import { MODEL, buildRequest, readAnswer } from './suggest.js';

// What a run did, for the suggestion log: kept on the answer as `run`, and on an
// error too, so a failed run is logged with what was sent.
function started(via) {
  const t = Date.now();
  return (more) => ({ via, ms: Date.now() - t, ...more });
}
const failed = (error, run) => Object.assign(error, { run });

const clip = (text, n) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, n) : '');

// `via()` says which way to ask Claude: 'claude-code' (the default) or 'api'.
export function createSuggester({ via = () => 'claude-code', apiKey, load, run }) {
  const api = createApiSuggester({ apiKey, load });
  const local = createClaudeCodeSuggester({ run });
  const pick = () => (via() === 'api' ? api : local);
  return { check: () => pick().check(), suggest: (day, options) => pick().suggest(day, options) };
}

// Claude Code installed on this computer, in print mode: the day goes in on standard
// input, the answer comes back as JSON matching the schema. It runs with no tools, no
// MCP servers and no settings files, in the temp folder, so it sees only what is sent.
// It uses whatever account Claude Code is signed in with.
export function claudeCodeArgs(request) {
  return ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(request.output_config.format.schema),
    '--system-prompt', request.system, '--tools', '', '--strict-mcp-config', '--setting-sources', '',
    '--disable-slash-commands', '--no-session-persistence'];
}

// Where Claude Code is: on the PATH, or where its Windows installer puts it.
function claudeCommand() {
  const installed = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return existsSync(installed) ? installed : 'claude';
}

// Runs a command with `input` on standard input. Resolves { code, out, err }; rejects with ENOENT.
export function runCommand(command, args, input, { timeoutMs = 240000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.on('error', () => {}); // it may exit before reading everything
    child.stdin.end(input);
  });
}

export function createClaudeCodeSuggester({ run = (args, input, options) => runCommand(claudeCommand(), args, input, options) } = {}) {
  const missing = () => new ApiError(409, 'Claude Code was not found on this computer. Install it from claude.com/claude-code and sign in once by running claude in a terminal, or choose the Anthropic API in Settings.');
  const signIn = /log ?in|sign ?in|authenticat|credential|api key/i;

  async function ask(args, input, options) {
    try { return await run(args, input, options); } catch (e) {
      if (e.code === 'ENOENT') throw missing();
      if (e.code === 'ETIMEDOUT') throw new ApiError(504, 'Claude Code took too long to answer. Try again.');
      throw new ApiError(502, `Could not run Claude Code: ${clip(e.message, 200)}`);
    }
  }

  return {
    async check() {
      const { code } = await ask(['--version'], '', { timeoutMs: 30000 });
      if (code !== 0) throw missing();
    },
    async suggest(day, { system } = {}) {
      const request = buildRequest(day, system);
      const done = started('claude-code');
      let code, out = '', err = '';
      try { ({ code, out, err } = await ask(claudeCodeArgs(request), request.messages[0].content)); } catch (e) { throw failed(e, done({})); }
      let result = null;
      try { result = JSON.parse(out.trim().split('\n').at(-1)); } catch { /* said below */ }
      const said = clip(result?.result ?? err ?? out, 300);
      const run = done({
        model: Object.keys(result?.modelUsage ?? {}).join(', ') || null,
        costUsd: result?.total_cost_usd ?? null,
        inputTokens: result?.usage ? (result.usage.input_tokens ?? 0) + (result.usage.cache_creation_input_tokens ?? 0) + (result.usage.cache_read_input_tokens ?? 0) : null,
        outputTokens: result?.usage?.output_tokens ?? null,
        answer: result?.structured_output ?? null,
        output: result ? null : clip(`${out}\n${err}`, 2000), // what it printed, when that was not its JSON
      });
      if (!result || result.is_error || code !== 0) {
        if (signIn.test(said)) throw failed(new ApiError(409, 'Claude Code is not signed in. Open a terminal, run claude and sign in, then try again.'), run);
        throw failed(new ApiError(502, said ? `Claude Code: ${said}` : 'Claude Code did not answer. Try again.'), run);
      }
      if (!result.structured_output) throw failed(new ApiError(502, 'Claude Code answered without suggestions. Try again.'), run);
      return { ...readAnswer(result.structured_output, day), run };
    },
  };
}

// The Anthropic SDK is loaded only when asked, so the app runs without `npm install`
// for everything else. `apiKey()` gives the saved key; without one the SDK looks for
// ANTHROPIC_API_KEY or a sign-in made with `ant auth login`.
export function createApiSuggester({ apiKey, load = () => import('@anthropic-ai/sdk') }) {
  let Anthropic = null;
  let client = null;
  let clientKey;
  async function getClient() {
    const k = apiKey() || undefined;
    if (client && clientKey === k) return client;
    try { Anthropic ??= (await load()).default; } catch {
      throw new ApiError(409, 'The AI library is not installed. Run npm install in the jobs-tool folder, then restart the server.');
    }
    try { client = new Anthropic(k ? { apiKey: k } : {}); } catch {
      throw new ApiError(409, 'Add an Anthropic API key in Settings to get suggestions.');
    }
    clientKey = k;
    return client;
  }

  // SDK errors -> messages the page can show as they are. Most specific first.
  function explain(e, { checking = false } = {}) {
    if (e instanceof ApiError) return e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return new ApiError(checking ? 400 : 409, checking ? 'Anthropic did not accept that key.' : 'Anthropic did not accept the key. Check the Anthropic API key in Settings.');
    }
    if (e instanceof Anthropic.NotFoundError) return new ApiError(checking ? 400 : 502, `That key cannot use ${MODEL}.`);
    if (e instanceof Anthropic.RateLimitError) return new ApiError(429, 'Anthropic is busy or the account reached its limit. Try again in a minute.');
    if (e instanceof Anthropic.BadRequestError) return new ApiError(400, `Anthropic refused the request: ${clip(e.message, 300)}`);
    if (e instanceof Anthropic.APIConnectionError) return new ApiError(502, 'Could not reach Anthropic. Check the connection.');
    if (e instanceof Anthropic.APIError) return new ApiError(502, `Anthropic answered ${e.status ?? 'with an error'}. Try again.`);
    // No key anywhere: the SDK says so only when it sends.
    if (/api key|apiKey|authToken|credential/i.test(e?.message ?? '')) return new ApiError(409, 'Add an Anthropic API key in Settings to get suggestions.');
    return e;
  }

  return {
    // A cheap request that tells whether the key works.
    async check() {
      const anthropic = await getClient();
      try { await anthropic.models.retrieve(MODEL); } catch (e) { throw explain(e, { checking: true }); }
    },
    async suggest(day, { system } = {}) {
      const done = started('api');
      const anthropic = await getClient().catch((e) => { throw failed(e, done({})); });
      let message;
      try {
        // On a refusal, the server-side fallback runs the same request on another model.
        message = await anthropic.beta.messages.create({ ...buildRequest(day, system), betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
      } catch (e) { throw failed(explain(e), done({})); }
      const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      let answer = null;
      try { answer = JSON.parse(text); } catch { /* said below */ }
      const u = message.usage ?? {};
      const run = done({
        model: message.model ?? MODEL, costUsd: null, stopReason: message.stop_reason,
        inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens ?? null,
        answer, output: answer ? null : clip(text, 2000),
      });
      if (message.stop_reason === 'refusal') throw failed(new ApiError(422, 'Claude declined to suggest jobs for this day.'), run);
      if (message.stop_reason !== 'end_turn') throw failed(new ApiError(502, `The answer was not complete (${message.stop_reason}). Try again.`), run);
      if (!answer) throw failed(new ApiError(502, 'The answer came back malformed. Try again.'), run);
      return { ...readAnswer(answer, day), run };
    },
  };
}
