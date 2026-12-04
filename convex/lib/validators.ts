import { v, type Infer, type Validator } from "convex/values";
import { AUTOMATION_KINDS, CATEGORIES, CONDITIONS, LOAN_STATUSES } from "./constants";

/** v.union of literals built from a const array, keeping the literal types. */
function literalUnion<T extends readonly [string, string, ...string[]]>(values: T): Validator<T[number]> {
  return v.union(...values.map((x) => v.literal(x))) as unknown as Validator<T[number]>;
}

export const roleValidator = v.union(v.literal("admin"), v.literal("user"));
export const categoryValidator = literalUnion(CATEGORIES);
export const conditionValidator = literalUnion(CONDITIONS);
export const loanStatusValidator = literalUnion(LOAN_STATUSES);
export const automationKindValidator = literalUnion(AUTOMATION_KINDS);

export type Role = Infer<typeof roleValidator>;
export type LoanStatus = Infer<typeof loanStatusValidator>;
export type AutomationKind = Infer<typeof automationKindValidator>;
