"""A duplicate method must appear inside one merged class, not in either parent."""

from pathlib import Path
import tempfile
import unittest

from . import method_screen as methods
from .clean_runtime import text
from .test_clean_pulls import pull_request


class MethodScreenTests(unittest.TestCase):
    def test_two_sides_add_the_same_method_at_different_locations(self):
        body = "    def keep(self):\n        return 0\n" + "    # spacer\n" * 5
        header = "class A:\n"
        main = header + "    def run(self): return 1\n" + body
        pull = header + body + "    async def run(self): return 2\n"
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            head = pull_request(repo, {"a": header + body}, {"a": main}, {"a": pull})
            pins = {"20": head, "8": head}
            case, = methods.clean_cases(repo, text(repo, "rev-parse", "main"), pins)
            self.assertEqual(case["pull"], 8)
            self.assertEqual(methods.screen(repo, case),
                             {"methods": {"a.py": {"A.run": [2, 10]}}, "checked": 1, "unchecked": []})

    def test_existing_duplicates_are_not_merge_findings(self):
        duplicate = "class A:\n    def f(self): pass\n    def f(self): pass\n"
        single = "class A:\n    def f(self): pass\n"
        for left, right in [(single, duplicate), (duplicate, single)]:
            self.assertEqual(methods.introduced(duplicate, left, right), {})

    def test_overloads_and_property_updates_leave_one_implementation(self):
        source = """from typing import overload as signature
class A:
    @typing.overload
    def f(self, n: int): ...
    @signature
    def f(self, n: str): ...
    def f(self, n): return n

    @property
    def x(self): return 1
    @x.setter
    def x(self, n): pass
    @x.deleter
    def x(self): pass
"""
        self.assertEqual(methods.duplicates(source), {})
        self.assertIn("A.f", methods.duplicates(source + "    def f(self, n): pass\n"))

    def test_distinct_scopes_and_conditional_implementations_do_not_collide(self):
        source = """class A:
    def f(self): pass
    class Inner:
        def f(self): pass
class B:
    if flag:
        def f(self): pass
    else:
        def f(self): pass
def f(): pass
def f(): pass
"""
        self.assertEqual(methods.duplicates(source), {})
        nested = "class Outer:\n    class Inner:\n        def f(self): pass\n        def f(self): pass\n"
        self.assertEqual(methods.duplicates(nested), {"Outer.Inner.f": [3, 4]})

    def test_an_unreadable_parent_is_not_evidence_for_a_new_duplicate(self):
        for source in [None, "print 'python 2'", b"# coding: utf-8\n\xff"]:
            self.assertIsNone(methods.introduced("class A: pass", "class A: pass", source))

    def test_conflicted_files_are_not_clean_cases(self):
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            head = pull_request(repo, {"a": "x = 0"}, {"a": "x = 1"}, {"a": "x = 2"})
            self.assertEqual(list(methods.clean_cases(repo, "main", {"1": head})), [])
