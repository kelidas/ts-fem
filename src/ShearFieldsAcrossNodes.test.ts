import { describe, expect, it } from "vitest";
import { Beam2D, DofID, LinearStaticSolver, type LoadCase } from ".";

/*
 * Where a member is cut into elements is a modelling choice, so it cannot change the answer: every
 * field read along one element has to agree with the same field read along the pieces. The section
 * is made so soft in shear that a Bernoulli formula anywhere would show.
 */
const L = 6;

const build = (cuts: number[], load: (lc: LoadCase, element: (x: number) => [label: string, from: number]) => void) => {
  const solver = new LinearStaticSolver();
  const d = solver.domain;
  const xs = [0, ...cuts, L];
  xs.forEach((x, i) => {
    const bcs = i === 0 ? [DofID.Dx, DofID.Dz, DofID.Ry] : i === xs.length - 1 ? [DofID.Dx, DofID.Dz] : [];
    d.createNode(`${i}`, [x * 0.8, 0, x * 0.6], bcs);
  });
  d.createMaterial("m", { e: 30e6, g: 2e6, alpha: 1e-5, d: 0 });
  d.createCrossSection("c", { a: 0.2, iy: 0.02, iz: 0.02, dyz: 0, h: 1, k: 0.5, j: 1 });
  for (let i = 1; i < xs.length; i++) d.createBeam2D(`${i}`, [`${i - 1}`, `${i}`], "m", "c", [false, false]);

  const at = (x: number): [string, number] => {
    let i = 1;
    while (i < xs.length - 1 && x > xs[i] + 1e-12) i++;
    return [`${i}`, xs[i - 1]];
  };
  load(solver.loadCases[0], at);
  solver.solve();

  return (x: number) => {
    const [label, from] = at(x);
    const lc = solver.loadCases[0];
    const e = d.getElement(label) as Beam2D;
    const { u, w } = e.computeGlobalDeflAt(lc, x - from);
    return [u, w, e.computeLocalRotationAt(lc, x - from), e.computeShearForceAt(lc, x - from)];
  };
};

const agree = (one: (x: number) => number[], cut: (x: number) => number[]) => {
  for (const x of [0.4, 1.1, 1.9, 2.6, 3.3, 4.1, 5.2]) {
    const a = one(x);
    const b = cut(x);
    a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 9));
  }
};

describe("fields along a member soft in shear do not depend on where it is cut into elements", () => {
  it("under a trapezoidal load over part of it", () => {
    const one = build([], (lc, at) => lc.createBeamElementTrapezoidalEdgeLoad(at(1)[0], [2, 5], [7, 20], true, 1.5, 4));
    const cut = build([1.5, 4], (lc, at) => lc.createBeamElementTrapezoidalEdgeLoad(at(2)[0], [2, 5], [7, 20], true));
    agree(one, cut);
    expect(Math.abs(one(2.6)[1])).toBeGreaterThan(1e-4);
  });

  it("under a concentrated force and moment", () => {
    const one = build([], (lc, at) => lc.createBeamConcentratedLoad(at(1)[0], [3, 10, 4, 2.2], true));
    const cut = build([1, 3], (lc, at) => lc.createBeamConcentratedLoad(at(2)[0], [3, 10, 4, 1.2], true));
    agree(one, cut);
  });

  it("under a uniform load", () => {
    const one = build([], (lc) => lc.createBeamElementUniformEdgeLoad("1", [2, 5], true));
    const cut = build([2], (lc) => {
      lc.createBeamElementUniformEdgeLoad("1", [2, 5], true);
      lc.createBeamElementUniformEdgeLoad("2", [2, 5], true);
    });
    agree(one, cut);
  });

  it("under an imposed deformation", () => {
    const one = build([], (lc, at) => lc.createBeamConcentratedDeformation(at(1)[0], [0.01, 0.02, 0.03, 2.2], true));
    const cut = build([1, 3], (lc, at) =>
      lc.createBeamConcentratedDeformation(at(2)[0], [0.01, 0.02, 0.03, 1.2], true)
    );
    agree(one, cut);
  });

  it("under a temperature difference", () => {
    const one = build([], (lc) => lc.createBeamTemperatureLoad("1", [10, 20, -10]));
    const cut = build([2], (lc) => {
      lc.createBeamTemperatureLoad("1", [10, 20, -10]);
      lc.createBeamTemperatureLoad("2", [10, 20, -10]);
    });
    agree(one, cut);
  });
});
