export function personImportApproval(holding, operation = "approve") {
  if (operation !== "approve" && operation !== "undo") return null;
  const allowedField = operation === "undo" ? "undoAllowed" : "approveAllowed";
  const approval = holding?.importsClubException;
  return holding?.scopeType === "club" && holding.source === "basic"
    && approval?.canManage === true && typeof approval[allowedField] === "boolean"
    && approval.availableOperations?.includes(operation) ? approval : null;
}

export function canEditNativeClubHolding(holding) {
  return holding?.scopeType === "club" && holding.source === "basic"
    && (holding.actions?.change === true || Boolean(personImportApproval(holding) || personImportApproval(holding, "undo")));
}
