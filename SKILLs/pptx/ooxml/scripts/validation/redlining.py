"""
Validator for tracked changes in Word documents.
"""

import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path


DEFAULT_AUTHOR = "UWork"
# Old documents keep their original attribution. Never use this alias for new edits.
LEGACY_AUTHOR = "Claude"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class RedliningValidator:
    """Validator for tracked changes in Word documents."""

    def __init__(self, unpacked_dir, original_docx, verbose=False, *, author=DEFAULT_AUTHOR):
        self.unpacked_dir = Path(unpacked_dir)
        self.original_docx = Path(original_docx)
        self.verbose = verbose
        self.authors = {DEFAULT_AUTHOR, LEGACY_AUTHOR, author}

    def _managed_revision(self, elem):
        return elem.tag in (W + "ins", W + "del") and elem.get(W + "author") in self.authors

    def validate(self):
        """Compare the text before this edit with the text after undoing new revisions."""
        try:
            modified = ET.parse(self.unpacked_dir / "word" / "document.xml").getroot()
            if not any(self._managed_revision(elem) for elem in modified.iter()):
                if self.verbose:
                    print("No UWork revisions to validate.")
                return True

            with zipfile.ZipFile(self.original_docx) as archive:
                original = ET.fromstring(archive.read("word/document.xml"))
        except (OSError, KeyError, zipfile.BadZipFile, ET.ParseError) as error:
            print(f"FAILED - Cannot read document text for revision validation: {error}")
            return False

        # Preserve every original revision, including edits from older UWork sessions.
        # Removing all insertions by author would hide untracked changes inside them.
        existing = {
            (elem.get(W + "author"), elem.get(W + "id"))
            for elem in original.iter(W + "ins")
        }
        for parent in modified.iter():
            for child in list(parent):
                if child.tag != W + "ins" or not self._managed_revision(child):
                    continue
                if (child.get(W + "author"), child.get(W + "id")) not in existing:
                    parent.remove(child)

        original_text = self._extract_text_content(original)
        modified_text = self._extract_text_content(modified)
        if modified_text != original_text:
            print(self._generate_detailed_diff(original_text, modified_text))
            return False

        if self.verbose:
            print("PASSED - All UWork revisions are properly tracked")
        return True

    def _generate_detailed_diff(self, original_text, modified_text):
        """Generate detailed word-level differences using git word diff."""
        error_parts = [
            "FAILED - Document text differs after reverting new UWork revisions",
            "",
            "Likely causes:",
            "  1. Modified text inside another author's <w:ins> or <w:del> tags",
            "  2. Made edits without proper tracked changes",
            "  3. Didn't nest <w:del> inside <w:ins> when deleting another's insertion",
            "",
            "For pre-redlined documents, use correct patterns:",
            "  - To reject another's INSERTION: Nest <w:del> inside their <w:ins>",
            "  - To restore another's DELETION: Add new <w:ins> AFTER their <w:del>",
            "",
        ]

        # Show git word diff
        git_diff = self._get_git_word_diff(original_text, modified_text)
        if git_diff:
            error_parts.extend(["Differences:", "============", git_diff])
        else:
            error_parts.append("Unable to generate word diff (git not available)")

        return "\n".join(error_parts)

    def _get_git_word_diff(self, original_text, modified_text):
        """Generate word diff using git with character-level precision."""
        try:
            with tempfile.TemporaryDirectory() as temp_dir:
                temp_path = Path(temp_dir)

                # Create two files
                original_file = temp_path / "original.txt"
                modified_file = temp_path / "modified.txt"

                original_file.write_text(original_text, encoding="utf-8")
                modified_file.write_text(modified_text, encoding="utf-8")

                # Try character-level diff first for precise differences
                result = subprocess.run(
                    [
                        "git",
                        "diff",
                        "--word-diff=plain",
                        "--word-diff-regex=.",  # Character-by-character diff
                        "-U0",  # Zero lines of context - show only changed lines
                        "--no-index",
                        str(original_file),
                        str(modified_file),
                    ],
                    capture_output=True,
                    text=True,
                )

                if result.stdout.strip():
                    # Clean up the output - remove git diff header lines
                    lines = result.stdout.split("\n")
                    # Skip the header lines (diff --git, index, +++, ---, @@)
                    content_lines = []
                    in_content = False
                    for line in lines:
                        if line.startswith("@@"):
                            in_content = True
                            continue
                        if in_content and line.strip():
                            content_lines.append(line)

                    if content_lines:
                        return "\n".join(content_lines)

                # Fallback to word-level diff if character-level is too verbose
                result = subprocess.run(
                    [
                        "git",
                        "diff",
                        "--word-diff=plain",
                        "-U0",  # Zero lines of context
                        "--no-index",
                        str(original_file),
                        str(modified_file),
                    ],
                    capture_output=True,
                    text=True,
                )

                if result.stdout.strip():
                    lines = result.stdout.split("\n")
                    content_lines = []
                    in_content = False
                    for line in lines:
                        if line.startswith("@@"):
                            in_content = True
                            continue
                        if in_content and line.strip():
                            content_lines.append(line)
                    return "\n".join(content_lines)

        except (subprocess.CalledProcessError, FileNotFoundError, Exception):
            # Git not available or other error, return None to use fallback
            pass

        return None

    def _extract_text_content(self, root):
        """Extract text content from Word XML, preserving paragraph structure.

        Empty paragraphs are skipped to avoid false positives when tracked
        insertions add only structural elements without text content.
        """
        # Include deleted text on both sides. This restores a new deletion and
        # also catches accidental edits inside other reviewers' prior deletions.
        paragraphs = []
        for p_elem in root.iter(W + "p"):
            text_parts = [
                elem.text for elem in p_elem.iter()
                if elem.tag in (W + "t", W + "delText") and elem.text
            ]
            paragraph_text = "".join(text_parts)
            # Skip empty paragraphs - they don't affect content validation
            if paragraph_text:
                paragraphs.append(paragraph_text)

        return "\n".join(paragraphs)


if __name__ == "__main__":
    raise RuntimeError("This module should not be run directly.")
