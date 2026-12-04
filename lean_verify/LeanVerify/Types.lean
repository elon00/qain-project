-- Grounded in qain-project (contracts/core/BaseDappContract.sol, contracts/interfaces/IBaseDapp.sol, test/BaseDappContract.t.sol, server.ts)
namespace LeanVerify
def qain_projectUnitCostWei : Nat := 100000
def qain_projectMaxCap : Nat := 10000
def qain_projectDecimals : Nat := 18
inductive QainProjectErr where
  | ok | unauthorized | reentrancyDetected | zeroAddress | underpaid | capExceeded
  deriving Repr, DecidableEq
end LeanVerify
