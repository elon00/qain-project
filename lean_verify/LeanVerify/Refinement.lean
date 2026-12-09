import LeanVerify.Correctness
namespace LeanVerify
def qain_projectInit : ContractState :=
  { owner := 1, pendingOwner := 2, locked := 1, totalSupply := 0, senderBalance := 0 }
example : (qain_projectMint qain_projectInit 2 (2 * qain_projectUnitCostWei)).isSome = true := by decide
example : qain_projectMint { qain_projectInit with locked := 2 } 1 qain_projectUnitCostWei = none := by decide
example : qain_projectAcceptOwner qain_projectInit 0 = none := by decide
end LeanVerify
