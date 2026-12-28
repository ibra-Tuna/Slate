import type { ModelRoles } from '../shared/bindings';
import type { AppState } from '../store/types';
import { parseCloudModel } from '../store/slices/cloud';
import { modelSupports } from '../store/slices/models';

export const DEFAULT_MODEL_ROLES: ModelRoles = {
  mode: 'auto', chat: null, tool: null, router: null, vision: null, embeddings: null,
};

export const modelRolesOf = (st: Pick<AppState, 'settings'>): ModelRoles =>
  st.settings.modelRoles ?? DEFAULT_MODEL_ROLES;

/** `slate-unified` matches `slate-unified` and `slate-unified:<tag>`, not `slate-unifiedx`. */
export const isRoleAlias = (name: string, alias: string): boolean =>
  name === alias || name.startsWith(`${alias}:`);

/**
 * Whether an agent run can call tools with `model` as executor: native when the executor
 * advertises tools, otherwise the local server has a directed tool-caller helper (explicit
 * manual tool/router slot, or auto a tools-capable installed model).
 * Matches the Rust role resolver (capability-based, not alias-name-based) so directed fallback is
 * reachable from the chat UI.
 */
export function canUseAgentTools(st: AppState, model: string | null): boolean {
  if (!model || parseCloudModel(model)) return false;
  if (modelSupports(st, model, 'tools') === true) return true;
  const roles = modelRolesOf(st);
  if (roles.mode === 'manual') {
    const helper = roles.tool ?? roles.router;
    return !!helper && helper !== model && !parseCloudModel(helper);
  }
  return st.models.some(m => m.name !== model && modelSupports(st, m.name, 'tools') === true);
}

/** Whether an image attachment may be sent on `model`: directly or through the vision role. */
export function canAttachImages(st: AppState, model: string | null): boolean {
  if (!model || parseCloudModel(model)) return false;
  if (modelSupports(st, model, 'vision') !== false) return true;
  const roles = modelRolesOf(st);
  if (roles.mode === 'manual') {
    const vision = roles.vision;
    return !!vision && vision !== model && !parseCloudModel(vision);
  }
  return st.models.some(m => m.name !== model && modelSupports(st, m.name, 'vision') === true);
}
