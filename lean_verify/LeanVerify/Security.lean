import LeanVerify.Invariants
namespace LeanVerify
theorem qain_project_reentrancy_blocked (st : ContractState) (amt val : Nat)
    (hLock : st.locked != 1) : qain_projectMint st amt val = none := by
  simp [qain_projectMint, hLock]

theorem qain_project_underpaid_rejected (st : ContractState) (amt val : Nat)
    (hUnder : val < amt * qain_projectUnitCostWei) : qain_projectMint st amt val = none := by
  unfold qain_projectMint
  simp [Nat.not_le_of_lt hUnder]

theorem qain_project_zero_owner_rejected (st : ContractState) :
    qain_projectAcceptOwner st 0 = none := by
  simp [qain_projectAcceptOwner]
end LeanVerify
