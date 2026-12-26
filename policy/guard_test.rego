package guard_test

import data.guard.allow
import rego.v1

ready := {
	"op": "release", "role": "executor", "state": "approved", "scope": "s1", "registered": ["s1"],
	"action": "bulk", "profile": {"core": "core", "risk": "bulk", "rule": "101"}, "rule": "101", "level": 12,
	"hold_confirmed": true, "expected": 0, "actual": 0, "approvals": ["security", "owner"],
	"now": 10, "deadline": 11, "trial": true,
}

test_allow_verified_release if allow with input as ready
test_deny_unknown if not allow with input as {}
test_deny_wildcard if not allow with input as object.union(ready, {"scope": "*", "registered": ["*"]})
test_deny_other_target if not allow with input as object.union(ready, {"scope": "s2"})
test_deny_core if not allow with input as object.union(ready, {"action": "core"})
test_deny_mismatched_rule if not allow with input as object.union(ready, {"rule": "other"})
test_deny_missing_values if not allow with input as object.union(ready, {"expected": null, "actual": null})
test_deny_mismatch if not allow with input as object.union(ready, {"actual": 1})
test_deny_unconfirmed if not allow with input as object.union(ready, {"hold_confirmed": false})
test_deny_without_trial if not allow with input as object.union(ready, {"trial": false})
test_deny_one_actor_twice if not allow with input as object.union(ready, {"approvals": ["owner", "owner"]})
test_deny_late if not allow with input as object.union(ready, {"deadline": 10})
test_deny_early if not allow with input as object.union(ready, {"state": "checking"})
test_deny_weak_signal if not allow with input as object.union(ready, {"op": "contain", "role": "detector", "level": 11})
test_deny_excessive_level if not allow with input as object.union(ready, {"op": "contain", "role": "detector", "level": 17})
test_deny_fractional_level if not allow with input as object.union(ready, {"op": "contain", "role": "detector", "level": 12.5})
test_deny_text_level if not allow with input as object.union(ready, {"op": "contain", "role": "detector", "level": "12"})
test_containment if allow with input as object.union(ready, {"op": "contain", "role": "detector"})
test_independent_review if allow with input as object.union(ready, {"op": "approve", "role": "security", "approvals": ["owner"], "state": "review"})
test_repeated_review if not allow with input as object.union(ready, {"op": "approve", "role": "security", "state": "review"})

request := object.union(ready, {
	"op": "recheck", "state": "conflict", "role": "security", "reason": "evidence_mismatch",
	"adjusted": true, "profile": {"core": "core", "risk": "bulk", "rule": "101", "unit": "cents"},
})

test_financial_investigation if allow with input as request
test_recheck_needs_evidence if not allow with input as object.union(request, {"adjusted": false})
test_owner_cannot_reopen if not allow with input as object.union(request, {"role": "owner"})
test_privacy_cannot_offset if not allow with input as object.union(request, {"profile": object.union(request.profile, {"unit": "external_copies"})})
test_trial_recheck if allow with input as object.union(request, {"reason": "trial_failed", "adjusted": false})
test_missing_hold_no_retry if not allow with input as object.union(request, {"reason": "hold_missing"})
