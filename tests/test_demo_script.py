"""The committed Microsoft IQ demo script must match its source prompts."""
import json
import sys
import unittest
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1] / "microsoft-iq-demo"
sys.path.insert(0, str(DEMO))

from build_prompt_deck import markdown_script  # noqa: E402


class DemoScriptTest(unittest.TestCase):
    def test_script_is_up_to_date(self):
        data = json.loads((DEMO / "prompts.json").read_text(encoding="utf-8"))
        committed = (DEMO / "DEMO-SCRIPT.md").read_text(encoding="utf-8")
        self.assertEqual(committed, markdown_script(data["short"]), "Run: python microsoft-iq-demo/build_prompt_deck.py")


if __name__ == "__main__":
    unittest.main()
