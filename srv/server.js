import cds from '@sap/cds';

// Dev-only helper for mocked Basic auth:
// Browsers cache Basic credentials per origin and offer no app-level
// logout, so one wrong login sticks until the browser is closed.
// GET /logout answers 401 with the same realm CAP uses ("Users").
// When the UI loads it as a hidden image, the browser drops the cached
// credentials; the next page load then prompts for fresh ones.
// Registered on 'bootstrap', i.e. before CAP mounts auth middleware.
// Never active in production (auth kind is xsuaa there, not mocked).
export default async function devServer(options) {
  const authKind = cds.env.requires?.auth?.kind || cds.env.requires?.auth;
  if (authKind === 'mocked' && process.env.NODE_ENV !== 'production') {
    cds.on('bootstrap', (app) => {
      app.get('/logout', (req, res) => {
        res.set('WWW-Authenticate', 'Basic realm="Users"');
        res.status(401).send(
          'Logged out. Cached login cleared. ' +
          '<a href="/studenthub/index.html">Login again</a>');
      });
    });
    cds.log('dev-logout').info('enabled at /logout (mocked Basic auth)');
  }
  return cds.server(options);
}
