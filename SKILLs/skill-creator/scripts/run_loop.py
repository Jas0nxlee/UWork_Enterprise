#!/usr/bin/env python3
"""Compare a baseline with UWork revisions using completed routing judgments."""

import argparse
import json
import random
from pathlib import Path

from scripts.generate_report import generate_html
from scripts.run_eval import load_cases, read_json, score
from scripts.utils import parse_skill_md


def held_out_queries(cases, fraction):
    if not 0 <= fraction < 1:
        raise ValueError("holdout must be in [0, 1)")
    rng = random.Random(42)
    held_out = set()
    for expected in (False, True):
        group = [c["query"] for c in cases if c["should_trigger"] == expected]
        rng.shuffle(group)
        # Retain a training example of each available outcome.
        if fraction and len(group) >= 2:
            n = min(len(group) - 1, max(1, int(len(group) * fraction)))
            held_out.update(group[:n])
    return held_out


def run_loop(cases, skill_path, sheets, runs, threshold, holdout):
    name, original, _ = parse_skill_md(skill_path)
    held_out = held_out_queries(cases, holdout)
    history = []
    for i, path in enumerate(sheets, start=1):
        scored = score(cases, name, read_json(path), runs, threshold)
        if i == 1:
            source = scored["source"]
            if scored["description"] != original:
                raise ValueError("The first sheet must evaluate the current SKILL.md description")
        elif scored["source"] != source:
            raise ValueError("Compare judgments from the same source")
        if any(row["description"] == scored["description"] for row in history):
            raise ValueError("Repeated description in comparison")
        row = {"iteration": i, "description": scored["description"]}
        for key, is_test in (("train", False), ("test", True)):
            subset = [r for r in scored["results"] if (r["query"] in held_out) == is_test]
            passed = sum(r["pass"] for r in subset)
            row[key + "_results"] = subset
            row[key + "_passed"] = passed
            row[key + "_failed"] = len(subset) - passed
            row[key + "_total"] = len(subset)
        history.append(row)

    # Equal scores retain the earlier wording. With no holdout, report training only.
    best = max(history, key=lambda row: row["test_passed"] if held_out else row["train_passed"])
    train_score = f"{best['train_passed']}/{best['train_total']}"
    test_score = f"{best['test_passed']}/{best['test_total']}" if held_out else None
    return {
        "skill_name": name, "source": source,
        "queries": [c["query"] for c in cases], "runs_per_query": runs,
        "trigger_threshold": threshold,
        "original_description": original, "best_description": best["description"],
        "best_score": test_score or train_score, "best_train_score": train_score,
        "best_test_score": test_score, "final_description": history[-1]["description"],
        "iterations_run": len(history), "holdout": holdout,
        "train_size": best["train_total"], "test_size": best["test_total"], "history": history,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--eval-set", required=True)
    parser.add_argument("--skill-path", required=True, type=Path)
    parser.add_argument("--decisions", nargs="+", required=True, help="Baseline sheet then revisions")
    parser.add_argument("--runs-per-query", type=int, default=1)
    parser.add_argument("--trigger-threshold", type=float, default=0.5)
    parser.add_argument("--holdout", type=float, default=0.4)
    parser.add_argument("--report", type=Path, help="Write a standalone HTML report")
    args = parser.parse_args()
    try:
        data = run_loop(load_cases(args.eval_set), args.skill_path, args.decisions,
                        args.runs_per_query, args.trigger_threshold, args.holdout)
        if args.report:
            args.report.write_text(generate_html(data, skill_name=data["skill_name"]), encoding="utf-8")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
