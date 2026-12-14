"""Read UWork skill metadata, including on a Python runtime without PyYAML."""

import re
from pathlib import Path


def _simple_frontmatter(block):
    # Accept scalar fields and wrapped descriptions in a clean installation.
    # Complex nested YAML needs a real YAML loader rather than a guessed value.
    fields = {}
    lines = block.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        i += 1
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = re.fullmatch(r"([A-Za-z0-9_-]+)\s*:\s*(.*)", line)
        if not match or match[1] in fields:
            raise ValueError("Expected unique top-level fields. Nested YAML requires PyYAML.")
        key, value = match[1], match[2].strip()
        multiline = re.fullmatch(r"[>|][+-]?", value)
        if multiline or key == "description" and value:
            parts = [] if multiline else [value]
            while i < len(lines) and (not lines[i].strip() or lines[i][0].isspace()):
                parts.append(lines[i].strip())
                i += 1
            value = ("\n" if multiline and value.startswith("|") else " ").join(parts).strip()
        if not multiline and value.startswith(('"', "'")):
            if len(value) < 2 or value[0] != value[-1]:
                raise ValueError(f"Unclosed quoted value for {key}")
            value = value[1:-1]
        elif not multiline and (value.startswith(("[", "{", "!", "&", "*"))
                                or value.lower() in ("null", "true", "false", "~") and key in ("name", "description")):
            raise ValueError(f"Use a plain or quoted string for {key}, or install PyYAML for advanced YAML")
        fields[key] = value
    return fields


def frontmatter(content):
    match = re.match(r"^---\n(.*?)\n---(?:\n|$)", content, re.DOTALL)
    if not match:
        raise ValueError("Invalid or missing SKILL.md frontmatter")
    try:
        import yaml
    except ImportError:
        return _simple_frontmatter(match[1])
    try:
        fields = yaml.safe_load(match[1])
    except yaml.YAMLError as exc:
        raise ValueError(f"Invalid YAML in frontmatter: {exc}") from exc
    if not isinstance(fields, dict) or not all(isinstance(k, str) for k in fields):
        raise ValueError("Frontmatter must contain named fields")
    return fields


def parse_skill_md(skill_path: Path) -> tuple[str, str, str]:
    content = (skill_path / "SKILL.md").read_text(encoding="utf-8-sig")
    fields = frontmatter(content)
    for key in ("name", "description"):
        if not isinstance(fields.get(key), str) or not fields[key].strip():
            raise ValueError(f"SKILL.md needs a nonempty {key}")
    return fields["name"].strip(), fields["description"].strip(), content
