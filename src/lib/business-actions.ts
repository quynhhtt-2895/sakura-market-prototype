// Catalogue of every write in the app: one Postgres business function per action.
//   params – the only arguments the API passes on (POST /api/actions/:name)
//   roles  – who may run it. The database enforces this (require_role in the function); the copy
//            here only decides what a screen offers, so a role never gets a button that the
//            database would refuse.
// tests/business-actions-match-database.test.mjs fails when this file and the migrations disagree.
// No imports on purpose: the test loads this file directly with Node.
export const ACTIONS: Record<string, { params: readonly string[]; roles: readonly string[] }> = {
  create_participant: {
    params: ["p_code", "p_name", "p_kind", "p_phone", "p_cred_no", "p_valid_from", "p_valid_to"],
    roles: ["ROLE-SETTLEMENT", "ROLE-SYS-ADMIN", "ROLE-INTAKE"],
  },
  set_credential_status: { params: ["p_cred", "p_status", "p_valid_to", "p_reason"], roles: ["ROLE-SETTLEMENT", "ROLE-SYS-ADMIN"] },
  create_lot: { params: ["p_shipper", "p_item", "p_unit", "p_qty"], roles: ["ROLE-INTAKE"] },
  inspect_lot: { params: ["p_lot", "p_grade", "p_note"], roles: ["ROLE-JUDGE"] },
  publish_lot: { params: ["p_lot"], roles: ["ROLE-TRADE", "ROLE-INTAKE"] },
  create_trade: { params: ["p_type", "p_lot", "p_buyer", "p_qty", "p_price", "p_confirm"], roles: ["ROLE-TRADE"] },
  confirm_trade: { params: ["p_trade"], roles: ["ROLE-TRADE"] },
  cancel_trade: { params: ["p_trade", "p_reason"], roles: ["ROLE-TRADE"] },
  request_adjustment: {
    params: ["p_trade", "p_reason", "p_evidence", "p_new_qty", "p_new_price"],
    roles: ["ROLE-TRADE", "ROLE-SETTLEMENT", "ROLE-DELIVERY"],
  },
  decide_adjustment: { params: ["p_adj", "p_decision", "p_note"], roles: ["ROLE-SETTLEMENT"] },
  supplement_adjustment: { params: ["p_adj", "p_info"], roles: ["ROLE-TRADE", "ROLE-SETTLEMENT", "ROLE-DELIVERY"] },
  record_delivery: { params: ["p_trade", "p_qty", "p_exception", "p_reason"], roles: ["ROLE-DELIVERY"] },
  complete_delivery: { params: ["p_trade"], roles: ["ROLE-DELIVERY"] },
  lock_day: { params: ["p_date"], roles: ["ROLE-SETTLEMENT"] },
  unlock_day: { params: ["p_date", "p_reason"], roles: ["ROLE-SETTLEMENT"] },
  open_next_day: { params: [], roles: ["ROLE-SETTLEMENT"] },
  create_rule_draft: { params: ["p_version", "p_rate", "p_effective", "p_note"], roles: ["ROLE-RULE-ADMIN"] },
  approve_rule: { params: ["p_rule"], roles: ["ROLE-SETTLEMENT"] },
  rollback_rule: { params: ["p_rule", "p_reason"], roles: ["ROLE-RULE-ADMIN"] },
  run_incentive: { params: ["p_period"], roles: ["ROLE-SETTLEMENT"] },
  set_user_role: { params: ["p_user", "p_role", "p_active"], roles: ["ROLE-SYS-ADMIN"] },
};

/** May this role run the action? Unknown role or action: no. */
export function can(role: string | null | undefined, action: string): boolean {
  return !!role && !!ACTIONS[action]?.roles.includes(role);
}
