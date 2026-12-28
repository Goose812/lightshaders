/* For tests/test_fixture_pose.py: reads [[fx, mount, at], ...] as JSON, writes [[lens, dir], ...] as web/fixture3d.js has them. */
'use strict';
const F = require(require('path').join(__dirname, '..', 'web', 'fixture3d.js'));
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map(([fx, mount, at]) => { const p = F.pose(fx, mount, at); return [p.lens, p.dir]; })));
