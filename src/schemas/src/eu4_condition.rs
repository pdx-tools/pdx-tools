use crate::eu4::ConditionOp;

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
    /// The operand kind of an op, or None for an op that this version of the
    /// schema does not know. The ops of eu4.fbs are grouped by operand kind,
    /// and this reads the groups by their bounds.
    pub fn operand_kind(self) -> Option<ConditionOperandKind> {
        let kind = match self {
            ConditionOp::True
            | ConditionOp::False
            | ConditionOp::EnterOwner
            | ConditionOp::EnterCapital
            | ConditionOp::ExitScope => ConditionOperandKind::None,
            ConditionOp::And | ConditionOp::Or | ConditionOp::Not => ConditionOperandKind::Count,
            ConditionOp::Unsupported | ConditionOp::StringArg => ConditionOperandKind::String,
            op if (ConditionOp::HasDlc.0..=ConditionOp::IsSubjectOfType.0).contains(&op.0) => {
                ConditionOperandKind::String
            }
            op if (ConditionOp::ProvinceId.0..=ConditionOp::Capital.0).contains(&op.0) => {
                ConditionOperandKind::Province
            }
            op if (ConditionOp::Ai.0..=ConditionOp::RevolutionTargetExists.0).contains(&op.0) => {
                ConditionOperandKind::None
            }
            op if (ConditionOp::Stability.0..=ConditionOp::EstateInfluence.0).contains(&op.0) => {
                ConditionOperandKind::Number
            }
            _ => return None,
        };
        Some(kind)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_condition_op_has_an_operand_kind() {
        for op in ConditionOp::ENUM_VALUES {
            assert!(op.operand_kind().is_some(), "{op:?}");
        }
        assert_eq!(ConditionOp(ConditionOp::ENUM_MAX + 1).operand_kind(), None);
    }
}
