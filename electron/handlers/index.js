// @ts-check
// Registers every channel the page may use, one file per area.
const AREAS = [
  require('./git'),
  require('./repos'),
  require('./workspace'),
  require('./app'),
  require('./reports'),
  require('./agents'),
  require('./hosting'),
  require('./preferences'),
  require('./dashboard'),
  require('./ai'),
];

function register() {
  for (const area of AREAS) area.register();
}

module.exports = { register };
