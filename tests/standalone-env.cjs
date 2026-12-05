'use strict';

function standaloneEnv() {
  const env = { ...process.env };
  delete env.OPCOS_ROOT;
  delete env.OPCOS_WORKSPACES;
  return env;
}

module.exports = { standaloneEnv };
