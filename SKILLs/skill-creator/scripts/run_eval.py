#!/usr/bin/env python3
"""Prepare unlabeled UWork routing cases or score recorded judgments offline."""

import argparse
import json
from pathlib import Path

from scripts.utils import parse_skill_md


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def load_cases(path):
    cases = read_json(path)
    if not isinstance(cases, list) or not cases:
        raise ValueError("Supply a nonempty JSON array of labeled queries")
    seen = set()
    for case in cases:
        if not isinstance(case, dict) or type(case.get("should_trigger")) is not bool:
            raise ValueError("Each query requires a boolean should_trigger")
        query = case.get("query")
        if not isinstance(query, str) or not query.strip() or query.strip() in seen:
            raise ValueError("Each query must be nonempty and unique")
        seen.add(query.strip())
    return cases


def prepare(cases, name, description, runs):
    if runs < 1 or not name or not description.strip():
        raise ValueError("Specify a skill name, a description and at least one run")
    return {
        "skill_name": name,
        "description": description,
        "source": "session-review",
        "decisions": [{"query": c["query"], "triggered": [None] * runs} for c in cases],
    }


def score(cases, name, record, runs, threshold):
    if runs < 1 or not 0 < threshold <= 1:
        raise ValueError("runs-per-query must be positive and trigger-threshold in (0, 1]")
    if not isinstance(record, dict) or not name or record.get("skill_name") != name:
        raise ValueError("Judgments must refer to the requested skill")
    source = record.get("source")
    if source not in ("session-review", "tool-record"):
        raise ValueError("Specify the source of the judgments: session-review or tool-record")
    description = record.get("description")
    if not isinstance(description, str) or not description.strip():
        raise ValueError("The evaluated description is missing")
    decisions = record.get("decisions")
    if not isinstance(decisions, list) or len(decisions) != len(cases):
        raise ValueError("Require one decision row per query")
    results = []
    for case, decision in zip(cases, decisions):
        if not isinstance(decision, dict) or decision.get("query") != case["query"]:
            raise ValueError("Queries must match the evaluation set in order")
        trials = decision.get("triggered")
        if (not isinstance(trials, list) or len(trials) != runs
                or any(type(t) is not bool for t in trials)):
            raise ValueError("Incomplete judgments: every run requires true or false")
        rate = sum(trials) / runs
        results.append({
            "query": case["query"], "should_trigger": case["should_trigger"],
            "trigger_rate": rate, "triggers": sum(trials), "runs": runs,
            "pass": (rate >= threshold) == case["should_trigger"],
        })

    passed = sum(row["pass"] for row in results)
    return {
        "skill_name": name, "description": description, "source": source,
        "results": results,
        "summary": {"total": len(results), "passed": passed, "failed": len(results) - passed},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--eval-set", required=True)
    parser.add_argument("--skill-path", required=True, type=Path)
    parser.add_argument("--runs-per-query", type=int, default=1)
    parser.add_argument("--trigger-threshold", type=float, default=0.5)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--prepare", action="store_true", help="Print a blank UWork judgment sheet")
    mode.add_argument("--decisions", help="Score a completed sheet against the labeled cases")
    args = parser.parse_args()
    try:
        cases = load_cases(args.eval_set)
        name, description, _ = parse_skill_md(args.skill_path)
        if args.prepare:
            result = prepare(cases, name, description, args.runs_per_query)
        else:
            result = score(cases, name, read_json(args.decisions),
                           args.runs_per_query, args.trigger_threshold)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
