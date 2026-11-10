/**
 * Build-time experiment flag, on by default on this branch and absent from `main` entirely, so
 * the released app keeps every destination row and the unconfirmed possible-pattern choices.
 * `VITE_HKETA_EXPERIMENT=0` builds an ordinary (unfolded) bundle from this same code.
 */
export const experimentalFolds =
  (import.meta as {env?: Record<string, string | undefined>}).env?.VITE_HKETA_EXPERIMENT !== "0";
