#!/usr/bin/env python3
"""Give UWork training feedback or prepare a fresh sheet for its proposed revision."""

import argparse
import json

from scripts.run_eval import prepare, read_json


def improvement_brief(data):
    latest = data["history"][-1]
    train = latest["train_results"]
    return {
        "skill_name": data["skill_name"],
        "description": latest["description"],
        "misses": [r["query"] for r in train if r["should_trigger"] and not r["pass"]],
        "false_positives": [r["query"] for r in train if not r["should_trigger"] and not r["pass"]],
        "instruction": (
            "In UWork, review the skill's actual scope. Treat queries as examples only. "
            "Propose one concise description. Put the main use case in the first 100 characters. "
            "Clarify boundaries behind false positives, generalize misses and preserve working cases."
        ),
    }


def revision_sheet(data, candidate):
    candidate = candidate.strip()
    if not candidate or len(candidate) > 1024 or "<" in candidate or ">" in candidate:
        raise ValueError("Use a nonempty description of up to 1024 characters without angle brackets")
    if any(row["description"].strip() == candidate for row in data["history"]):
        raise ValueError("That description has already been evaluated")
    sheet = prepare([{"query": q} for q in data["queries"]], data["skill_name"],
                    candidate, data["runs_per_query"])
    sheet["source"] = data["source"]
    return sheet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--results", required=True, help="JSON output from scripts.run_loop")
    parser.add_argument("--candidate", help="New description proposed in the UWork session")
    args = parser.parse_args()
    try:
        data = read_json(args.results)
        result = (improvement_brief(data) if args.candidate is None
                  else revision_sheet(data, args.candidate))
    except (OSError, TypeError, KeyError, IndexError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
