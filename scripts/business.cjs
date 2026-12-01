'use strict';
try { process.stdout.write(JSON.stringify(require('./station.cjs').run('business'))+'\n'); }
catch { process.stderr.write('Business station unavailable\n');process.exitCode=1; }
