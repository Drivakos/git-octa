// The git suite on the git bundled with Git Octa (npm run test:git:bundled).
// Set here rather than with `VAR=x node` in package.json, which Windows'
// command interpreter doesn't understand.
process.env.GITOCTA_TEST_GIT = 'bundled';
await import('./git-ops.test.mjs');
