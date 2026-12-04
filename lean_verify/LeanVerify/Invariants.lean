import LeanVerify.Transitions
namespace LeanVerify
def qain_projectSupplySafe (st : ContractState) : Prop :=
  st.totalSupply <= qain_projectMaxCap ∧ st.senderBalance <= st.totalSupply
end LeanVerify
