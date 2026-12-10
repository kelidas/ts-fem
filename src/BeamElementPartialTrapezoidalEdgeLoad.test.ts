import { expect, test } from "vitest";
import * as math from "mathjs";
import { Beam2D } from "./Beam2D";
import { LinearStaticSolver } from "./LinearStaticSolver";
import { DofID } from ".";

/**
 * A trapezoidal load over part of an element.
 *
 * The check that decides it: the same load laid on a beam that has a node where the load stops is
 * an ordinary whole-element load, and the library already knows that case is right. Both models are
 * the same structure carrying the same thing, so every number they give has to agree - reactions,
 * moments, deflections.
 */
const L = 6;

/**
 * The beam the tests use: a slender steel one that does not deform in shear, or, when `deep`, a
 * concrete one 0.3 m by 0.8 m whose shear deformation is half its bending.
 */
interface Beam {
  deep?: boolean;
  /** clamped at the first node, rather than simply supported */
  fixed?: boolean;
}

const material = (solver: LinearStaticSolver, { deep }: Beam) => {
  if (deep) {
    solver.domain.createMaterial("1", { e: 30e9, g: 12.5e9, alpha: 12e-6, d: 2500 });
    solver.domain.createCrossSection("1", { a: 0.24, iy: 0.0128, iz: 1.0, dyz: 1.0, h: 0.8, k: 5 / 6, j: 1.0 });
    return;
  }
  solver.domain.createMaterial("1", { e: 210000e6, g: 8.75e10, alpha: 12e-6, d: 4000 });
  solver.domain.createCrossSection("1", { a: 1, iy: 8.356e-5, iz: 1.0, dyz: 999991.0, h: 1, k: 1e32, j: 99999.0 });
};

const support = (x: number, length: number, { fixed }: Beam) =>
  x === 0 ? [DofID.Dx, DofID.Dz, ...(fixed ? [DofID.Ry] : [])] : x === length ? [DofID.Dz] : [];

/** One element, with the load sitting on the part of it between `from` and `to`. */
const onOneElement = (from: number, to: number, q0: number, q1: number, beam: Beam = {}, length = L) => {
  const solver = new LinearStaticSolver();
  solver.domain.createNode(1, [0, 0, 0], support(0, length, beam));
  solver.domain.createNode(2, [length, 0, 0], support(length, length, beam));
  solver.domain.createBeam2D("1", [1, 2], 1, 1);
  material(solver, beam);
  solver.loadCases[0].createBeamElementTrapezoidalEdgeLoad("1", [0, q0], [0, q1], true, from, to);
  solver.solve();

  return solver;
};

/**
 * The same beam cut where the load starts and stops, so the piece that carries it carries it over
 * its whole length - which is the case the library already knew how to do.
 */
const cutAtTheLoad = (from: number, to: number, q0: number, q1: number, beam: Beam = {}, length = L) => {
  const solver = new LinearStaticSolver();
  const stations = [...new Set([0, from, to, length])].sort((a, b) => a - b);

  stations.forEach((x, i) => solver.domain.createNode(i + 1, [x, 0, 0], support(x, length, beam)));

  stations.slice(0, -1).forEach((_, i) => solver.domain.createBeam2D(String(i + 1), [i + 1, i + 2], 1, 1));
  material(solver, beam);

  const carrying = String(stations.indexOf(from) + 1);
  solver.loadCases[0].createBeamElementTrapezoidalEdgeLoad(carrying, [0, q0], [0, q1], true);
  solver.solve();

  return solver;
};

const reaction = (solver: LinearStaticSolver, node: number, dof: number) => {
  const values = solver.domain.getNode(node).getReactions(solver.loadCases[0]).values as math.Matrix;

  return values.get([dof]);
};

/** The deflection at a distance along the whole beam, wherever the elements happen to be cut. */
const deflectionAt = (solver: LinearStaticSolver, x: number) => {
  for (const element of solver.domain.elements.values()) {
    const beam = element as Beam2D;
    const start = beam.domain.getNode(beam.nodes[0]).coords[0];
    const end = beam.domain.getNode(beam.nodes[1]).coords[0];

    if (x < start - 1e-9 || x > end + 1e-9) continue;

    // sampled every centimetre, so that every station the tests ask about is one of the samples
    const nseg = Math.round((end - start) * 100);

    return beam.computeGlobalDefl(solver.loadCases[0], nseg).w[Math.round((x - start) * 100)];
  }

  throw new Error(`nothing of the beam at ${x}`);
};

const momentAt = (solver: LinearStaticSolver, x: number) => {
  for (const element of solver.domain.elements.values()) {
    const beam = element as Beam2D;
    const start = beam.domain.getNode(beam.nodes[0]).coords[0];
    const end = beam.domain.getNode(beam.nodes[1]).coords[0];

    if (x < start - 1e-9 || x > end + 1e-9) continue;

    return beam.computeBendingMomentAt(solver.loadCases[0], x - start);
  }

  throw new Error(`nothing of the beam at ${x}`);
};

const expectAgreement = (from: number, to: number, q0: number, q1: number, beam: Beam = {}, length = L) => {
  const one = onOneElement(from, to, q0, q1, beam, length);
  const three = cutAtTheLoad(from, to, q0, q1, beam, length);

  expect(reaction(one, 1, 1)).toBeCloseTo(reaction(three, 1, 1), 6);

  const stations = [length / 12, from, (from + to) / 2, to, length - length / 12];
  // against the largest deflection, so that a deep beam's small one is held as tightly as any other
  const largest = Math.max(...stations.map((x) => Math.abs(deflectionAt(three, x))));

  for (const x of stations) {
    expect((deflectionAt(one, x) - deflectionAt(three, x)) / largest).toBeCloseTo(0, 9);
    expect(momentAt(one, x)).toBeCloseTo(momentAt(three, x), 5);
  }
};

test("a uniform load over the middle of a beam", () => {
  expectAgreement(1.5, 4.5, 1000, 1000);
});

test("a trapezoidal load over the middle of a beam", () => {
  expectAgreement(1.5, 4.5, 800, 2000);
});

test("a load that starts at the first node", () => {
  expectAgreement(0, 2.5, 1200, 400);
});

test("a load that runs to the far node", () => {
  expectAgreement(3.5, L, 500, 1500);
});

test("a beam that deforms in shear", () => {
  expectAgreement(0.5, 1.5, 800, 2000, { deep: true }, 2);
});

test("a beam that deforms in shear, held at one end so that the end forces decide the rest", () => {
  expectAgreement(0.5, 1.5, 800, 2000, { deep: true, fixed: true }, 2);
});

test("a load given no length carries nothing", () => {
  const solver = onOneElement(2, 2, 1000, 1000);

  expect(reaction(solver, 1, 1)).toBeCloseTo(0, 9);
  expect(deflectionAt(solver, L / 2)).toBeCloseTo(0, 12);
});

/** Told to cover the whole element, it is the load it always was, down to the last figure. */
test("over the whole element it is the original load", () => {
  const whole = onOneElement(0, L, 800, 2000);

  const plain = new LinearStaticSolver();
  plain.domain.createNode(1, [0, 0, 0], [DofID.Dx, DofID.Dz]);
  plain.domain.createNode(2, [L, 0, 0], [DofID.Dz]);
  plain.domain.createBeam2D("1", [1, 2], 1, 1);
  material(plain, {});
  plain.loadCases[0].createBeamElementTrapezoidalEdgeLoad("1", [0, 800], [0, 2000], true);
  plain.solve();

  expect(reaction(whole, 1, 1)).toBeCloseTo(reaction(plain, 1, 1), 12);

  for (const x of [0.5, 2, 3, 4.5, 5.5]) {
    expect(deflectionAt(whole, x)).toBeCloseTo(deflectionAt(plain, x), 12);
    expect(momentAt(whole, x)).toBeCloseTo(momentAt(plain, x), 9);
  }
});
