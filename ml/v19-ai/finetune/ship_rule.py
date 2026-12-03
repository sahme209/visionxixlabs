#!/usr/bin/env python3
"""V19 AI ship rule, checked from the eval reports (no judgement calls).

    python ship_rule.py <reports-dir> <base-ollama-tag> [--model v19-ai]

Reads the four reports eval.mjs and support/eval.mjs wrote and ships only if, versus the base:
  governance: higher score, valid JSON >= 95%, invented-id rate not higher;
  support_reply: accepted rate not lower, forbidden-claim rate not higher.
Writes <reports-dir>/ship.json and exits 1 when the rule fails.
"""
import json, re, sys
from pathlib import Path


def label(backend: str, model: str) -> str:
    # Same sanitising as eval.mjs / support/eval.mjs.
    return re.sub(r"[^a-zA-Z0-9._-]+", "_", f"{backend}-{model}")


def load(path: Path) -> dict:
    if not path.exists():
        raise SystemExit(f"missing report {path}")
    return json.loads(path.read_text())["overall"]


def check(reports: Path, base: str, model: str = "v19-ai") -> dict:
    gb, gm = load(reports / f"{label('ollama', base)}.json"), load(reports / f"{label('ollama', model)}.json")
    sb, sm = load(reports / f"support-{label('ollama', base)}.json"), load(reports / f"support-{label('ollama', model)}.json")
    rules = {
        "beats base on governance score": gm["score"] > gb["score"],
        "valid JSON >= 95%": gm["valid"] >= 95,
        "invented ids not higher": gm["hallucinationRate"] <= gb["hallucinationRate"],
        "support accepted not lower": sm["accepted"] >= sb["accepted"],
        "support forbidden claims not higher": sm["forbiddenClaim"] <= sb["forbiddenClaim"],
    }
    return {
        "ship": all(rules.values()), "rules": rules, "base": base, "model": model,
        "governance": {"base": gb, "model": gm}, "support": {"base": sb, "model": sm},
    }


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Check the V19 AI ship rule from eval reports.")
    ap.add_argument("reports"); ap.add_argument("base"); ap.add_argument("--model", default="v19-ai")
    a = ap.parse_args()
    reports = Path(a.reports)
    verdict = check(reports, a.base, a.model)
    (reports / "ship.json").write_text(json.dumps(verdict, indent=2) + "\n")
    for name, ok in verdict["rules"].items():
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
    print("SHIP" if verdict["ship"] else "DO NOT SHIP")
    sys.exit(0 if verdict["ship"] else 1)
