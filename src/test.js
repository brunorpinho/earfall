// The ranking for the test version of the game (Earfall Test), a Worker of its own with players of its own, so that trying things out never reaches the real lists.
// Deployed by hand: npx wrangler@4.86.0 deploy -c wrangler.test.jsonc
import { rank, Ranking } from './ranking.js';
export { Ranking };
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    return url.pathname.startsWith('/rank/') ? rank(request, url, env, request.headers.get('CF-Connecting-IP') ?? 'unknown') : new Response('The ranking of Earfall Test', { headers: { 'X-Robots-Tag': 'noindex' } });
  },
};
