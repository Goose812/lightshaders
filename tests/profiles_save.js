// Saving a fixture profile: putProfiles() of web/outputs.js, run as it is in the page. node tests/profiles_save.js
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'web', 'outputs.js'), 'utf8').replace(/\r/g, '');
const from = src.indexOf('  async function putProfiles('), to = src.indexOf('  async function saveProfile(', from);
if (from < 0 || to < 0) throw new Error('putProfiles() not found in outputs.js');
const make = new Function('O', 'FX', 'req', 'pidPath', 'arr', 'isObj', 'clone', src.slice(from, to) + '; return putProfiles;');
let bad = 0;
const test = (name, ok) => { console.log((ok ? 'ok    ' : 'FAIL  ') + name); if (!ok) bad++; };
// a server with a list of profiles and a rev for each project; on(method, pid) runs before it answers
function page(lists, on) {
  const O = { pid: 'a' }, FX = { data: {}, ver: 0 }, rev = { a: 0, b: 0 };
  const add = (pid, name) => { lists[pid] = lists[pid].concat([{ id: name, name }]); rev[pid]++; };
  const req = async (method, pid, body) => {
    if (on) on(method, pid, { O, add });
    if (method === 'PUT') {
      if (body.rev !== 'r' + rev[pid]) throw Object.assign(new Error('changed somewhere else'), { status: 409 });
      lists[pid] = body.custom; rev[pid]++;
    }
    return { custom: lists[pid], rev: 'r' + rev[pid] };
  };
  const put = make(O, FX, req, (pid) => pid, (x) => (Array.isArray(x) ? x : []), (x) => !!x && typeof x === 'object', (x) => JSON.parse(JSON.stringify(x)));
  return { put, O, FX, add };
}
const names = (l) => l.map((p) => p.name).join();
const mine = (own) => own.concat([{ id: 'mine', name: 'mine' }]);
(async () => {
  {
    const lists = { a: [{ id: 'x', name: 'x' }], b: [{ id: 'y', name: 'y' }] };
    const p = page(lists, (m, pid, s) => { if (m === 'GET') s.O.pid = 'b'; });
    const r = await p.put(mine);
    test('another project opened meanwhile keeps its own profiles', names(lists.a) === 'x,mine' && names(lists.b) === 'y');
    test("and isn't shown the first one's", r.here === false && !p.FX.data.custom);
  }
  {
    const lists = { a: [{ id: 'x', name: 'x' }], b: [] };
    let once = true;
    const p = page(lists, (m, pid, s) => { if (m === 'PUT' && once) { once = false; s.add('a', 'theirs'); } });
    const r = await p.put(mine);
    test('a profile someone saves in between stays', names(lists.a) === 'x,theirs,mine' && names(r.was) === 'x,theirs' && r.here);
  }
  {
    let n = 0;
    const p = page({ a: [], b: [] }, (m, pid, s) => { if (m === 'PUT') { n++; s.add('a', 't' + n); } });
    let said = '';
    try { await p.put(mine); } catch (e) { said = e.message; }
    test('a list that never stands still ends in the message', said === 'changed somewhere else' && n === 5);
  }
  process.exit(bad ? 1 : 0);
})();
