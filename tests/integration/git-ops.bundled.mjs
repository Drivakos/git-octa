// The git suite on the git bundled with Git Octa (npm run test:git:bundled).
// Not named *.test.mjs, so the integration run, which needs no download,
// leaves it out.
// Set here rather than with `VAR=x node` in package.json, which Windows'
// command interpreter doesn't understand.
process.env.GITOCTA_TEST_GIT = 'bundled';
await import('./git-ops.test.mjs');
