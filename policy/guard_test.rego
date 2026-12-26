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
test_containment if allow with input as object.union(ready, {"op": "contain", "role": "detector"})
test_independent_review if allow with input as object.union(ready, {"op": "approve", "role": "security", "approvals": ["owner"], "state": "review"})
test_repeated_review if not allow with input as object.union(ready, {"op": "approve", "role": "security", "state": "review"})
