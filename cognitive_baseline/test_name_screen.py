"""Static detection of names that a clean merge leaves undefined."""

from pathlib import Path
import tempfile
import unittest

from .clean_pulls import candidate, mainline
from .name_screen import screen, undefined_names
from .test_clean_pulls import pull_request


class UndefinedNameTests(unittest.TestCase):
    def test_reads_in_nested_scopes_are_checked_against_module_bindings(self):
        source = ("import os\nLIMIT = 1\nclass C:\n    size = LIMIT\n"
                  "    def f(self, a):\n        local = a\n        return [os, local, len, missing]\n")
        self.assertEqual(undefined_names(source), {"missing"})

    def test_star_imports_and_syntax_errors_are_undecided(self):
        self.assertIsNone(undefined_names("from os import *\n"))
        self.assertIsNone(undefined_names("print 'x'\n"))

    def test_a_clean_merge_that_drops_an_import_still_in_use_is_flagged(self):
        filler = "".join(f"# {line}\n" for line in range(8))
        base = "from six import text_type\n" + filler + "def f(x):\n    return x\n"
        main = filler + "def f(x):\n    return x\n"
        pull = base + "def g(x):\n    return isinstance(x, text_type)\n"
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            head = pull_request(repo, {"a": base}, {"a": main}, {"a": pull})
            case, _ = candidate(repo, *mainline(repo, "main"), head)
            self.assertEqual(screen(repo, case), {"names": {"a.py": ["text_type"]}, "unchecked": []})


if __name__ == "__main__":
    unittest.main()
