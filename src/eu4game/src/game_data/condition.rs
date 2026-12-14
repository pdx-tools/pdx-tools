use super::ConditionOp;

/// What the 24 bit operand of a condition word is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConditionOperandKind {
    /// No operand: a constant, a scope change, or a boolean atom
    None,
    /// The number of values that a logic op pops
    Count,
    /// An index into condition strings
    String,
    /// An index into condition numbers
    Number,
    /// A province id
    Province,
}

impl ConditionOp {
    /// The operand kind of an op. Each range is a group of atoms in game_data.rs.
    pub fn operand_kind(self) -> ConditionOperandKind {
        match self {
            ConditionOp::True
            | ConditionOp::False
            | ConditionOp::EnterOwner
            | ConditionOp::EnterCapital
            | ConditionOp::ExitScope => ConditionOperandKind::None,
            ConditionOp::And | ConditionOp::Or | ConditionOp::Not => ConditionOperandKind::Count,
            ConditionOp::Unsupported | ConditionOp::StringArg => ConditionOperandKind::String,
            op if (ConditionOp::HasDlc..=ConditionOp::IsSubjectOfType).contains(&op) => {
                ConditionOperandKind::String
            }
            op if (ConditionOp::ProvinceId..=ConditionOp::Capital).contains(&op) => {
                ConditionOperandKind::Province
            }
            op if (ConditionOp::Ai..=ConditionOp::RevolutionTargetExists).contains(&op) => {
                ConditionOperandKind::None
            }
            op if (ConditionOp::Stability..=ConditionOp::EstateInfluence).contains(&op) => {
                ConditionOperandKind::Number
            }
            op => unreachable!("{op:?} is in no group of operands"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_condition_op_is_in_a_group_of_operands() {
        for &op in ConditionOp::ENUM_VALUES {
            op.operand_kind();
        }
    }
}
