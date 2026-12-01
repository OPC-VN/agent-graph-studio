'use strict';
try { process.stdout.write(JSON.stringify(require('./station.cjs').run('technical'))+'\n'); }
catch { process.stderr.write('Technical station unavailable\n');process.exitCode=1; }
