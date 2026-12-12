/** React ids («r1», :r1:, _r_1_) made safe for `id` / `url(#…)`: letters, digits, `-`, `_` only. */
export const safeUid = (id: string) => `si${id.replace(/[^\w-]/g, '')}-`;
