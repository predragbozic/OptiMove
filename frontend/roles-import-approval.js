export function personImportApproval(holding) {
  const approval = holding?.importsClubException;
  return holding?.scopeType === "club" && holding.source === "basic"
    && approval?.canManage === true && typeof approval.approveAllowed === "boolean"
    && approval.availableOperations?.includes("approve") ? approval : null;
}

export function canEditNativeClubHolding(holding) {
  return holding?.scopeType === "club" && holding.source === "basic"
    && (holding.actions?.change === true || Boolean(personImportApproval(holding)));
}
