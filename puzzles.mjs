// Writes src/puzzles.js from the app's own data: node puzzles.mjs ../earfall-app
import { readFileSync, writeFileSync } from 'node:fs';
const read = f => JSON.parse(readFileSync(`${process.argv[2]}/www/data/${f}`, 'utf8'));
const rows = read('game.json').levels.map(l => `  '${l.id}': [${l.no}, ${l.stars}, ${read(`${String(l.no).padStart(2, '0')}.json`).people.length}],`);
writeFileSync(new URL('src/puzzles.js', import.meta.url), `// Every puzzle that counts in the ranking: its number, its stars, and how many people are in it. Written by \`node puzzles.mjs ../earfall-app\`.
// A new puzzle in the app has to be here first, or its points wait on the phone until it is.
export const PUZZLES = {
${rows.join('\n')}
};
`);
