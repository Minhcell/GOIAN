import { execFileSync } from 'child_process';
const url = process.argv[2];
const r = await fetch(url); const arr = await r.json();
const turns = arr.filter(x => [].concat(x.urls).some(u => /^turns?:/.test(u)));
console.log('servers=' + arr.length + ' turn=' + turns.length);
const t = turns.find(x => /:80$/.test([].concat(x.urls)[0])) || turns[0];
const out = execFileSync('node', ['turntest.mjs', [].concat(t.urls).join(','), t.username, t.credential, ''], { encoding: 'utf8' });
console.log(out.trim());
