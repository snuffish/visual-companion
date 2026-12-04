# tiny-api

The /vc:upgrade fixture: a small Express API with four outdated dependencies. Nothing here is installed.

- `canned/npm-outdated.json` stands in for `npm outdated --json` (one patch, two minor, one major bump).
- `canned/express-releases.json` stands in for `gh api repos/expressjs/express/releases`, trimmed to the fields the skill reads, with short notes written for this fixture.
- `npm test` loads the routes in `src/app.js`: green on express 4, red on express 5 (`req.param()` is gone and `/files/*` needs a name). The real-session checks use it; the e2e runs no install.
