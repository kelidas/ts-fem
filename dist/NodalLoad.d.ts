import { Domain } from "./Domain";
import { Load } from "./Load";
import { EnumDictionary, DofID, LabelType } from ".";
/**
 * Implementation of concentrated nodal load
 */
export declare class NodalLoad extends Load {
    values: EnumDictionary<DofID, number>;
    constructor(node: LabelType, domain: Domain, values?: EnumDictionary<DofID, number>);
    change(node: number, values: EnumDictionary<DofID, number>): void;
    /**
     * The load vector, in the axes the node's unknowns are in.
     *
     * The values are given in the global c.s. A node with a local c.s. (a rotated support) has its
     * unknowns in that one, so the load is turned into it, f_n = T^T f_g - left as it is, a horizontal
     * force would act along the rotated support and be taken by it whole.
     */
    getLoadVector(): number[];
    getLocationArray(): number[];
}
