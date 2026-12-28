// How many points a solved puzzle gives. The same text is in the app (www/score.js), which shows the points at once, also without a connection.
// What counts is what is worked out here. Whoever changes one file changes the other: the checks of both repositories try the same examples.
const Score = {
  par: [0, 3, 5, 8, 12, 18],                                         // minutes for one star, two stars ... Whoever needs no longer gets the whole bonus for speed
  // stars: of the puzzle. r: what happened (see KEEP in ranking.js). Answers with the parts, and with all of them together
  of(stars, r) {
    const base = 100 * stars, late = r.ms / 60000 / this.par[stars];
    const p = {
      solved: Math.round(base * Math.max(.4, 1 - .1 * (r.steps || 0))),       // every step of the solution that Help gave away costs a tenth
      alone: r.old || r.hints || r.steps || r.checks || r.rewinds ? 0 : base / 2,     // without any help
      sure: r.old || r.wrong ? 0 : Math.round(base * .3),                       // nobody ever stood on a wrong square
      quick: r.old || r.part || !(r.ms > 0) ? 0 : Math.round(base * .4 * Math.min(1, Math.max(0, (3 - late) / 2))),
      lost: r.lost ? 20 : 0
    };
    return { ...p, all: p.solved + p.alone + p.sure + p.quick + p.lost };
  }
};

export { Score };
