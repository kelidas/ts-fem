import { Load } from "./Load";

/**
 * Abstract class for Beam elements extending the basic Load class to evaluate load contribution to
 * exact displacement and internal forces.
 */
export class BeamElementLoad extends Load {
  getLoadVectorForClampedBeam(): Array<number> {
    return [];
  }
  computeBeamDeflectionContrib(xl: number): { u: number; w: number } {
    return { u: 0, w: 0 };
  }
  /** The integral of `computeBeamMContrib` from the first node to x. */
  computeBeamMomentIntegral(x: number): number {
    return 0;
  }
  /**
   * The rotation of the cross section this load adds, at a normalized position, to the beam held at
   * both ends: its bending moment integrated from the first node, over EI. The rotation follows the
   * moment alone, so shear enters only through the end forces, which are exact for it already.
   */
  computeBeamRotationContrib(xl: number): number {
    const elem = this.domain.getElement(this.target);
    const x = xl * elem.computeGeo().l;
    const f = this.getLoadVectorForClampedBeam();

    return (
      (-f[2] * x - (f[1] * x * x) / 2 + this.computeBeamMomentIntegral(x)) / (elem.getMaterial().e * elem.getCS().iy)
    );
  }
  computeBeamNContrib(x: number): number {
    return 0;
  }
  computeBeamVContrib(x: number): number {
    return 0;
  }
  computeBeamMContrib(x: number): number {
    return 0;
  }
}
