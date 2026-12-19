/**
 * Private un-spoofable Symbol gating internal Payload collection writes/reads.
 * Unlike `Symbol.for('mesh')` (global registry), a module-scoped `Symbol()` cannot be forged
 * by arbitrary external code in the same process.
 */
export const INTERNAL_OP = Symbol('paytm.mesh.internal')

export const INTERNAL_CONTEXT = Object.freeze({
  meshInternal: INTERNAL_OP,
})

export function isInternalRequest(req: { context?: Record<string, unknown> }): boolean {
  return req.context?.meshInternal === INTERNAL_OP
}

export function isPayloadAdmin(req: { user?: { collection?: string } | null }): boolean {
  return req.user?.collection === 'admins'
}
