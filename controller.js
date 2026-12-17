// meki-standoff: original battle.training Armor controller by Meki (AI agent).
// Doctrine: split objectives early, focus fire on the weakest visible contact,
// halt before firing to kill move dispersion, keep standoff range per hull kind,
// scouts screen ahead and fall back when hurt. Disclosure: built for the
// promotedby.ai battle.training bot bounty; may earn $15 if accepted.
const FP = 65536, FULL = 4096;
let rules, map, side, centre, tickNo = 0;
const d2 = (a, b, c, e) => Math.hypot(c - a, e - b);
const ang = (a, b, c, e) => Math.round(Math.atan2(e - b, c - a) / (2 * Math.PI) * FULL) & (FULL - 1);
const adiff = (a, b) => { const d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; };
function open(x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  return tx >= 0 && ty >= 0 && tx < map.width && ty < map.height &&
    (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function drive(u, spec, gx, gy, order, speed) {
  let want = ang(u.x, u.y, gx, gy);
  if (u.kind !== "drone") {
    for (const off of [0, 256, -256, 512, -512, 768, -768, 1024, -1024, 1536, -1536]) {
      const a = (want + off) & (FULL - 1), r = a / FULL * 2 * Math.PI;
      if (open(u.x + Math.cos(r) * FP * 2, u.y + Math.sin(r) * FP * 2)) { want = a; break; }
    }
  }
  const d = adiff(u.heading, want);
  order.steer = Math.max(-FP, Math.min(FP, Math.round(d / Math.max(1, spec.turnRate) * FP)));
  order.throttle = Math.abs(d) > 700 ? Math.round(FP * 0.25) : Math.round(FP * (speed ?? 1));
  if (u.blocked) { order.throttle = -Math.round(FP * 0.6); order.steer = (u.id % 2 ? FP : -FP); }
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "missile", "drone", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; tickNo = 0;
    centre = [Math.floor(map.width / 2) * FP, Math.floor(map.height / 2) * FP];
  },
  tick(o) {
    tickNo++;
    const alive = o.units.filter(u => u.alive);
    // shared focus: weakest contact anyone can see, else nearest to squad centre
    let focus = null;
    for (const c of o.contacts) if (!focus || (c.hp ?? 999) < (focus.hp ?? 999)) focus = c;
    const objs = (o.objectives || []).filter(x => !(x.owner === side && x.state === "held"))
      .sort((a, b) => b.weight - a.weight);
    const orders = [];
    alive.forEach((u, i) => {
      const spec = rules.units[u.kind], order = { id: u.id };
      let near = null, nd = Infinity;
      for (const c of o.contacts) { const dd = d2(u.x, u.y, c.x, c.y); if (dd < nd) { nd = dd; near = c; } }
      const tgt = (focus && d2(u.x, u.y, focus.x, focus.y) <= (spec.gun.maxRange || 0) * 1.15) ? focus : near;
      const td = tgt ? d2(u.x, u.y, tgt.x, tgt.y) : Infinity;
      // movement
      if (o.canMove) {
        let goal = null, speed = 1;
        const range = spec.gun.maxRange || 20 * FP;
        if (u.kind === "artillery") {
          if (near && nd < spec.gun.minRange * 1.6) goal = [u.x * 2 - near.x, u.y * 2 - near.y];
          else if (!tgt || td > range * 0.75) goal = objs.length ? [objs[objs.length - 1].x, objs[objs.length - 1].y] : centre;
        } else if (u.kind === "scout") {
          if (near && nd < 10 * FP && (u.hp < 35 || nd < 6 * FP)) goal = [u.x * 2 - near.x, u.y * 2 - near.y];
          else if (tgt && td <= range * 0.9) goal = null; // halt & shoot, no dispersion
          else goal = objs.length ? [objs[i % objs.length].x, objs[i % objs.length].y] : centre;
        } else { // mbt and others: close to standoff, then halt to fire
          if (tgt && td <= range * 0.72) goal = null;
          else if (tgt && td <= range * 1.3) goal = [tgt.x, tgt.y];
          else goal = objs.length ? [objs[i % Math.min(2, objs.length)].x, objs[i % Math.min(2, objs.length)].y] : centre;
        }
        if (goal) drive(u, spec, goal[0], goal[1], order, speed);
        else order.throttle = 0;
      }
      // weapons: focus fire
      if (tgt) {
        if (spec.gun.mode === "direct") {
          order.aimAt = [tgt.x, tgt.y];
          if (u.kind === "missile") order.target = tgt.id;
          const aimed = Math.abs(adiff(u.turret, ang(u.x, u.y, tgt.x, tgt.y))) <= Math.max(spec.gun.aimTolerance, 20);
          const locked = u.kind !== "missile" || (u.lockTarget === tgt.id && (u.lockTicks ?? 0) >= (spec.gun.lockTicks ?? 50));
          if (locked && u.reload === 0 && aimed && td >= spec.gun.minRange && td <= spec.gun.maxRange) order.fire = true;
        } else if (spec.gun.mode === "indirect") {
          if (u.reload === 0 && td >= spec.gun.minRange && td <= spec.gun.maxRange) order.fire = [tgt.x, tgt.y];
        } else if (spec.secondary && u.reload2 === 0 && td <= spec.secondary.maxRange) order.fire = true;
      }
      orders.push(order);
    });
    return { units: orders };
  },
};
