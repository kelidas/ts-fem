import * as math from "mathjs";
import { condensation } from "./condensation";
import { Beam2D } from "./Beam2D";
import { BeamElementLoad } from "./BeamElementLoad";
import {
  clampedDeflection,
  forceUpTo,
  momentIntegralUpTo,
  momentUpTo,
  shapeFunctionIntegrals,
  type PartialSpan,
} from "./partialTrapezoid";
import { Domain } from "./Domain";
import { LabelType } from ".";

/**
 * Implementation of Beam2d trapezoidal (linearly varying) load
 */
export class BeamElementTrapezoidalEdgeLoad extends BeamElementLoad {
  startValues: [number, number]; // fx, fz where the load starts
  endValues: [number, number]; // fx, fz where the load ends
  lcs: boolean; // true if values provided in element local c.s.
  /**
   * Where the load sits on the element, as distances from its first node.
   *
   * Left alone it covers the whole element, which is what a trapezoidal load used to be and what
   * the closed forms below were written for. Given a position, it covers that part of it and the
   * intensities belong to the ends of the load rather than to the ends of the element.
   */
  from?: number;
  to?: number;

  constructor(
    elem: LabelType,
    domain: Domain,
    startValues: [number, number],
    endValues: [number, number],
    lcs: boolean,
    from?: number,
    to?: number
  ) {
    super(elem, domain);
    this.startValues = startValues;
    this.endValues = endValues;
    this.lcs = lcs;
    this.from = from;
    this.to = to;
  }

  change(
    elem: LabelType,
    startValues: [number, number],
    endValues: [number, number],
    lcs: boolean,
    from?: number,
    to?: number
  ) {
    this.target = elem.toString();
    this.startValues = startValues;
    this.endValues = endValues;
    this.lcs = lcs;
    this.from = from;
    this.to = to;
  }

  /** The length of the element this load is on. */
  private elementLength(): number {
    return this.domain.getElement(this.target).computeGeo().l;
  }

  /**
   * Whether the load covers only part of the element.
   *
   * The answer decides which arithmetic is used: over the whole element the closed forms stand
   * untouched, and only a load given a position goes the other way.
   */
  partial(): boolean {
    const l = this.elementLength();
    const { a, b } = this.span(0, 0);

    return !(Math.abs(a) < 1e-12 && Math.abs(b - l) < 1e-12);
  }

  /** Where the load sits and what it carries there, in the element's own length units. */
  private span(q0: number, q1: number): PartialSpan {
    const l = this.elementLength();
    const clamp = (x: number) => Math.min(Math.max(x, 0), l);
    const first = clamp(this.from ?? 0);
    const second = clamp(this.to ?? l);

    return first <= second
      ? { a: first, b: second, q0, q1 }
      : // given back to front, it is still the same load
        { a: second, b: first, q0: q1, q1: q0 };
  }

  /**
   * The load over part of the element, held at both ends: the Euler-Bernoulli solution, and the
   * constant shear that deformation in shear adds to it. The two beams carry the same load in
   * equilibrium, so their internal forces differ by a state with no load - a shear beta and the
   * moment beta (x - l/2) - and the ends staying held fixes beta.
   */
  private partialSolution() {
    const elem = this.domain.getElement(this.target) as Beam2D;
    const l = this.elementLength();
    const { start, end } = this.getLocalIntensities();
    const across = this.span(start.fz, end.fz);
    const along = this.span(start.fx, end.fx);
    const w = shapeFunctionIntegrals(across, l);
    const u = shapeFunctionIntegrals(along, l);
    const phi = elem.computeShearFactor();
    const beta = (-phi / (l * (1 + phi))) * (w.w1 * l - momentUpTo(across, l));

    return { elem, l, across, along, w, u, beta };
  }

  getGlobalIntensities() {
    const start = { fx: this.startValues[0], fz: this.startValues[1] };
    const end = { fx: this.endValues[0], fz: this.endValues[1] };
    if (this.lcs) {
      const geo = this.domain.getElement(this.target).computeGeo();
      const cos = geo.dx / geo.l;
      const sin = geo.dz / geo.l;
      return {
        start: { fx: start.fx * cos - start.fz * sin, fz: start.fx * sin + start.fz * cos },
        end: { fx: end.fx * cos - end.fz * sin, fz: end.fx * sin + end.fz * cos },
      };
    }
    return { start, end };
  }

  getLocalIntensities() {
    const start = { fx: this.startValues[0], fz: this.startValues[1] };
    const end = { fx: this.endValues[0], fz: this.endValues[1] };
    if (!this.lcs) {
      const geo = this.domain.getElement(this.target).computeGeo();
      const cos = geo.dx / geo.l;
      const sin = geo.dz / geo.l;
      return {
        start: { fx: start.fx * cos + start.fz * sin, fz: -start.fx * sin + start.fz * cos },
        end: { fx: end.fx * cos + end.fz * sin, fz: -end.fx * sin + end.fz * cos },
      };
    }
    return { start, end };
  }

  // load vector in local c.s.
  getLoadVectorForClampedBeam(): Array<number> {
    const geo = this.domain.getElement(this.target).computeGeo();
    const l = geo.l;
    const intensities = this.getLocalIntensities();

    if (this.partial()) {
      const { w, u, beta } = this.partialSolution();

      // the same signs the whole-span formulas below carry: the forces against the load, the
      // moments with the shape function that goes with them
      return [-u.u1, -w.w1 - beta, w.r1 + (beta * l) / 2, -u.u2, -w.w2 + beta, w.r2 + (beta * l) / 2];
    }

    const fx0 = intensities.start.fx;
    const fx1 = intensities.end.fx;
    const fz0 = intensities.start.fz;
    const fz1 = intensities.end.fz;

    const fx1Node = (-l / 6) * (2 * fx0 + fx1);
    const fx2Node = (-l / 6) * (fx0 + 2 * fx1);

    // A uniform part fz0, whose fixed-end forces do not depend on shear deformation, and a part
    // rising linearly to dz at the end, whose do (Phi = 0 gives the Euler-Bernoulli values)
    const phi = (this.domain.getElement(this.target) as Beam2D).computeShearFactor();
    const dz = fz1 - fz0;
    const d = 1 + phi;

    const fz1Node = (-l / 2) * fz0 - (dz * l * (10 * phi + 9)) / (60 * d);
    const fz2Node = (-l / 2) * fz0 - (dz * l * (20 * phi + 21)) / (60 * d);

    const m1Node = (fz0 * l * l) / 12 + (dz * l * l * (5 * phi + 4)) / (120 * d);
    const m2Node = (-fz0 * l * l) / 12 - (dz * l * l * (5 * phi + 6)) / (120 * d);

    return [fx1Node, fz1Node, m1Node, fx2Node, fz2Node, m2Node];
  }

  getLocationArray(): number[] {
    return this.domain.getElement(this.target).getLocationArray();
  }

  getLoadVector(): number[] {
    const elem = this.domain.getElement(this.target) as Beam2D;
    const t = elem.computeT();
    const f = this.getLoadVectorForClampedBeam();
    if (elem.hasHinges()) {
      const stiffrec = condensation(elem.computeLocalStiffnessMtrx(true));
      let ans = [0, 0, 0, 0, 0, 0];

      const h1 = math.multiply(stiffrec.kab, math.inv(stiffrec.kbb));

      if (stiffrec.b.length == 1) {
        const flv = f[stiffrec.b[0]];
        for (let i = 0; i < stiffrec.a.length; i++) {
          ans[stiffrec.a[i]] = f[stiffrec.a[i]] - h1.get([i, 0]) * flv;
        }
        return math.multiply(math.multiply(math.transpose(t), ans), -1.0).toArray() as number[];
      } else {
        const help = math.subtract(
          math.subset(f, math.index(stiffrec.a)),
          math.multiply(h1, math.subset(f, math.index(stiffrec.b)))
        );
        ans = math.subset(ans, math.index(stiffrec.a), help);
        return math.multiply(math.multiply(math.transpose(t), ans), -1.0).toArray() as number[];
      }
    } else {
      return math.multiply(math.multiply(math.transpose(t), f), -1.0).toArray() as number[];
    }
  }

  computeBeamDeflectionContrib(xl: number): { u: number; w: number } {
    if (this.partial()) {
      const { elem, l, across, along, w, u, beta } = this.partialSolution();
      const x = xl * l;
      const ei = elem.getMaterial().e * elem.getCS().iy;
      const kga = elem.getCS().k * elem.getMaterial().g * elem.getCS().a;
      const ea = elem.getMaterial().e * elem.getCS().a;
      const shearIntegral = (w.w1 + beta) * x - momentUpTo(across, x);

      return {
        u: (u.u1 * x - momentUpTo(along, x)) / ea,
        w: (clampedDeflection(across, l, x) - beta * ((x * x * x) / 6 - (l * x * x) / 4)) / ei + shearIntegral / kga,
      };
    }

    const elem = this.domain.getElement(this.target) as Beam2D;
    const geo = elem.computeGeo();
    const l = geo.l;
    const intensities = this.getLocalIntensities();
    const fz0 = intensities.start.fz;
    const fz1 = intensities.end.fz;
    const deltaFz = fz1 - fz0;
    const xi = xl; // normalized position along the element

    // Held at both ends, with shear deformation (exact Timoshenko solutions, derived with sympy):
    // the uniform part fz0 and the part rising linearly to deltaFz at the end
    const phi = elem.computeShearFactor();
    const EI = elem.getMaterial().e * elem.getCS().iy;
    const x = xi * l;
    const uniform = (fz0 * l ** 4 * xi * (1 - xi) * (phi + xi - xi * xi)) / (24 * EI);
    const linear =
      (deltaFz *
        x *
        (x - l) *
        (-10 * phi * phi * l ** 3 -
          10 * phi * phi * l * l * x -
          9 * phi * l ** 3 -
          24 * phi * l * l * x +
          6 * phi * l * x * x +
          6 * phi * x ** 3 -
          12 * l * l * x +
          6 * l * x * x +
          6 * x ** 3)) /
      (720 * EI * l * (1 + phi));
    const w = uniform + linear;

    // The bar held at both ends under its axial load: EA u'' = -fx(x), u(0) = u(l) = 0, for the
    // uniform part fx0 and the part rising linearly to fx1 - fx0 at the end
    const fx0 = intensities.start.fx;
    const deltaFx = intensities.end.fx - fx0;
    const EA = elem.getMaterial().e * elem.getCS().a;
    const u = ((fx0 * x * (l - x)) / 2 + (deltaFx * x * (l * l - x * x)) / (6 * l)) / EA;

    return { u, w };
  }

  computeBeamNContrib(x: number): number {
    const intensities = this.getLocalIntensities();
    const geo = this.domain.getElement(this.target).computeGeo();
    const l = geo.l;
    const fx0 = intensities.start.fx;
    const fx1 = intensities.end.fx;
    const deltaFx = fx1 - fx0;
    if (this.partial()) return -forceUpTo(this.span(fx0, fx1), x);

    return -(fx0 * x + (0.5 * deltaFx * (x * x)) / l);
  }

  computeBeamVContrib(x: number): number {
    const intensities = this.getLocalIntensities();
    const geo = this.domain.getElement(this.target).computeGeo();
    const l = geo.l;
    const fz0 = intensities.start.fz;
    const fz1 = intensities.end.fz;
    const deltaFz = fz1 - fz0;
    if (this.partial()) return -forceUpTo(this.span(fz0, fz1), x);

    return -(fz0 * x + (0.5 * deltaFz * (x * x)) / l);
  }

  computeBeamMContrib(x: number): number {
    const intensities = this.getLocalIntensities();
    const geo = this.domain.getElement(this.target).computeGeo();
    const l = geo.l;
    const fz0 = intensities.start.fz;
    const fz1 = intensities.end.fz;
    const deltaFz = fz1 - fz0;
    if (this.partial()) return -momentUpTo(this.span(fz0, fz1), x);

    return -(0.5 * fz0 * x * x + (deltaFz / (6 * l)) * x * x * x);
  }
  computeBeamMomentIntegral(x: number): number {
    const { start, end } = this.getLocalIntensities();

    if (this.partial()) return -momentIntegralUpTo(this.span(start.fz, end.fz), x);

    const l = this.elementLength();
    return -((start.fz * x ** 3) / 6 + ((end.fz - start.fz) * x ** 4) / (24 * l));
  }
}
