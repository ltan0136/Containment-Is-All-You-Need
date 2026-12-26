package guard

import rego.v1

default allow := false

# Trusted deployment registry and untrusted alert data enter separately.
target_ok if {
	input.scope in input.registered
	input.action == input.profile.risk
	input.action != input.profile.core
	input.scope != "*"
	input.rule == input.profile.rule
	input.level in {12, 13, 14, 15, 16}
}

allow if {
	input.op == "contain"
	input.role == "detector"
	target_ok
}

evidence_ok if {
	input.hold_confirmed == true
	is_number(input.expected)
	input.expected >= 0
	input.actual == input.expected
}

allow if {
	input.op == "approve"
	target_ok
	input.state == "review"
	evidence_ok
	input.role in {"security", "owner"}
	not input.role in input.approvals
	input.now < input.deadline
}

allow if {
	input.op == "release"
	input.role == "executor"
	target_ok
	evidence_ok
	input.state == "approved"
	input.trial == true
	"owner" in input.approvals
	"security" in input.approvals
	input.now < input.deadline
}

# A new review never grants release. Only financial discrepancies admit a separate adjustment.
allow if {
	input.op == "recheck"
	input.role == "security"
	target_ok
	input.state == "conflict"
	input.reason == "evidence_mismatch"
	input.profile.unit == "cents"
	input.adjusted == true
}

allow if {
	input.op == "recheck"
	input.role == "security"
	target_ok
	input.state == "conflict"
	input.reason == "trial_failed"
	input.adjusted == false
}
