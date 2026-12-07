// PostToolUse-Hook: prüft nach Edit/Write jede geänderte .js-Datei unter app/ mit `node --check`.
// Liest die Hook-Eingabe (JSON) von stdin. Exit 2 = Syntaxfehler, Claude bekommt die Meldung (stderr) zurück.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

const file = input?.tool_response?.filePath ?? input?.tool_input?.file_path ?? '';
const norm = String(file).replace(/\\/g, '/');
if (!/\/app\/[^/]+\.js$/.test(norm)) process.exit(0);   // nur app/*.js, nichts anderes

const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
if (r.status !== 0) {
  process.stderr.write(`Syntaxfehler in ${norm}:\n${r.stderr || r.stdout}`);
  process.exit(2);
}
process.exit(0);
