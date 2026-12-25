// Where the settings live: %APPDATA%\jobs-tool on Windows, ~/.config/jobs-tool elsewhere.
//   settings.json  the Jira address, email and Tempo region: nothing secret
//   keys.dat       the tokens, the Anthropic key and the calendar address, encrypted with Windows' DPAPI, so only
//                  your Windows account on this computer can read them (keys.json, readable only
//                  by you, where there is no DPAPI)
//   cache.json     task titles and such; safe to delete
//   suggestions\   one file per suggestion run: what was sent to Claude and what came back
//                  (the newest 200 are kept; safe to delete)

import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SECRETS = ['jiraToken', 'tempoToken', 'githubToken', 'calendarAddress', 'anthropicKey'];

export function defaultFolder() {
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'jobs-tool');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'jobs-tool');
}

// DPAPI through the PowerShell that comes with Windows, as Node has no way to call it.
// Everything goes through standard input and output as base64: nothing secret is on a command line.
function powershell(call, data) {
  const script = "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security; "
    + '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); '
    + "$extra = [Text.Encoding]::UTF8.GetBytes('jobs-tool'); " // so a tool that decrypts everything blindly needs to know this too
    + `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${call}($data, $extra, 'CurrentUser')))`;
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => {
        if (error) reject(new Error(`Windows could not ${call === 'Protect' ? 'encrypt' : 'decrypt'} the keys. ${stderr.trim() || error.message}`));
        else resolve(Buffer.from(stdout.trim(), 'base64'));
      });
    child.stdin.end(data.toString('base64'));
  });
}
export const dpapi = { protect: (data) => powershell('Protect', data), unprotect: (data) => powershell('Unprotect', data) };

// `crypt` encrypts the keys; null keeps them as plain JSON.
export function createStore({ folder = defaultFolder(), crypt = process.platform === 'win32' ? dpapi : null } = {}) {
  const settingsFile = join(folder, 'settings.json');
  const keysFile = join(folder, crypt ? 'keys.dat' : 'keys.json');
  const cacheFile = join(folder, 'cache.json');
  const logFolder = join(folder, 'suggestions');
  const KEEP_LOGS = 200;

  const readJson = async (file) => {
    try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw new Error(`Could not read ${file}: ${e.message}`);
    }
  };
  // Written next to the file first, so a crash halfway leaves the old one whole.
  const write = async (file, data) => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const part = `${file}.${process.pid}`;
    await writeFile(part, data, { mode: 0o600 });
    await rename(part, file);
  };
  const readKeys = async () => {
    const raw = await readFile(keysFile);
    return JSON.parse((crypt ? await crypt.unprotect(raw) : raw).toString('utf8'));
  };

  async function save(config) {
    const settings = {}, keys = {};
    for (const [name, value] of Object.entries(config)) {
      if (value !== undefined) (SECRETS.includes(name) ? keys : settings)[name] = value;
    }
    const plain = Buffer.from(JSON.stringify(keys));
    await write(keysFile, crypt ? await crypt.protect(plain) : plain);
    await write(settingsFile, JSON.stringify(settings, null, 2));
  }

  return {
    folder,
    save,
    // Settings and keys together, as the app uses them. Keys that cannot be read, such as ones
    // encrypted under another Windows account, are left out, so the app asks for them again.
    async load() {
      const settings = await readJson(settingsFile);
      if (!settings) return null;
      let keys = {};
      try { keys = await readKeys(); } catch (e) {
        if (e.code !== 'ENOENT') console.warn(`Could not read the keys, so they have to be entered again. ${e.message}`);
      }
      return { ...settings, ...Object.fromEntries(SECRETS.filter((k) => typeof keys[k] === 'string').map((k) => [k, keys[k]])) };
    },
    // Suggestion runs, one file each, named by their id (a time, such as 2026-12-21T17-30-05-123).
    logFile: (id) => join(logFolder, `${id}.json`),
    async saveLog(record) {
      try {
        await mkdir(logFolder, { recursive: true, mode: 0o700 });
        await writeFile(join(logFolder, `${record.id}.json`), JSON.stringify(record, null, 2), { mode: 0o600 });
        const old = (await readdir(logFolder)).filter((f) => f.endsWith('.json')).sort().slice(0, -KEEP_LOGS);
        await Promise.all(old.map((f) => rm(join(logFolder, f), { force: true })));
      } catch (e) { console.warn(`Could not save the suggestion log: ${e.message}`); }
    },
    loadLog: async (id) => { try { return JSON.parse(await readFile(join(logFolder, `${id}.json`), 'utf8')); } catch { return null; } },
    loadKept: async () => { try { return JSON.parse(await readFile(cacheFile, 'utf8')); } catch { return null; } },
    saveKept: async (kept) => {
      try { await write(cacheFile, JSON.stringify(kept)); } catch (e) { console.warn(`Could not save cache.json: ${e.message}`); }
    },
  };
}
