"""Isolated tests of the Jitsi bench (no browser, Docker or Piper): python -m unittest test_bench.py"""

import json
import unittest
from pathlib import Path

from bench import assign, errors, overlap, plan, transcription_verdict, verdict

LINES = [
    {"voice": "Claire", "text": "a"},
    {"voice": "Marc", "text": "b"},
    {"voice": "Léa", "text": "c"},
    {"voice": "Marc", "text": "d", "together": True},
]


def report(tracks, linked, moves, simultaneous):
    return {
        "tracks": {n: {"activeSeconds": s, "maxLevel": 0.3} for n, s in tracks.items()},
        "trackLinkedToParticipant": linked,
        "participantMovingPerVoice": moves,
        "simultaneousActiveTracks": simultaneous,
    }


GOOD = report(
    {"track 1": 2.0, "track 2": 4.0, "track 3": 3.0},
    {"track 1": True, "track 2": True, "track 3": True},
    {"track 1": {"P1": 1.8}, "track 2": {"P2": 3.0, "P1": 0.2}, "track 3": {"P3": 2.5}},
    {"0": 10.0, "1": 7.0, "2": 2.0},
)


class Plan(unittest.TestCase):
    def test_lines_separated_by_a_pause(self):
        p = plan(LINES[:3], [2.0, 1.0, 3.0], pause=1.5)
        self.assertEqual([(l["start"], l["end"]) for l in p], [(0, 2), (3.5, 4.5), (6, 9)])
        self.assertEqual([l["i"] for l in p], [0, 1, 2])

    def test_together_starts_with_the_previous_one(self):
        p = plan(LINES, [2.0, 1.0, 3.0, 2.0], pause=1.5)
        self.assertEqual((p[3]["start"], p[3]["end"]), (6, 8))
        self.assertEqual(overlap(p), 2.0)

    def test_no_overlap(self):
        self.assertEqual(overlap(plan(LINES[:3], [2.0, 1.0, 3.0])), 0.0)

    def test_bench_lines_valid(self):
        lines = json.loads((Path(__file__).parent / "lines.json").read_text())
        p = plan(lines, [1.0] * len(lines))
        self.assertEqual({l["voice"] for l in p}, {"Claire", "Marc", "Léa"})
        self.assertGreater(overlap(p), 0)


class Verdict(unittest.TestCase):
    P = plan(LINES, [2.0, 1.0, 3.0, 2.0])

    def test_all_passed(self):
        self.assertTrue(all(r for _, r, _ in verdict(GOOD, self.P)), verdict(GOOD, self.P))

    def test_voices_mixed_on_one_track(self):
        b = report({"track 1": 9.0}, {"track 1": True}, {"track 1": {"P1": 3, "P2": 3, "P3": 3}}, {"1": 9.0})
        failures = {c for c, r, _ in verdict(b, self.P) if not r}
        self.assertEqual(failures, {"one track per voice", "own tile for each track", "simultaneous voices on two tracks"})

    def test_track_without_participant(self):
        b = json.loads(json.dumps(GOOD))
        b["trackLinkedToParticipant"]["track 2"] = False
        failures = [c for c, r, _ in verdict(b, self.P) if not r]
        self.assertEqual(failures, ["track linked to a participant"])

    def test_same_tile_for_two_tracks(self):
        b = json.loads(json.dumps(GOOD))
        b["participantMovingPerVoice"]["track 3"] = {"P1": 2.0}
        failures = [c for c, r, _ in verdict(b, self.P) if not r]
        self.assertEqual(failures, ["own tile for each track"])

    def test_almost_silent_track_ignored(self):
        b = json.loads(json.dumps(GOOD))
        b["tracks"]["track 4"] = {"activeSeconds": 0.4, "maxLevel": 0.02}
        self.assertTrue(all(r for _, r, _ in verdict(b, self.P)))


class Transcription(unittest.TestCase):
    LINES = [
        {"voice": "Claire", "text": "Bonjour à tous."},
        {"voice": "Marc", "text": "Oui, j'ai reçu le devis."},
        {"voice": "Léa", "text": "Très bien."},
        {"voice": "Marc", "text": "Bonne journée.", "together": True},
    ]
    P = plan(LINES, [2.0, 2.0, 2.0, 2.0], pause=1.0)  # 0-2, 3-5, 6-8, 6-8
    ZERO = 1_000_000
    DIRECT = {0: "Bonjour à tous", 1: "Oui j'ai reçu le devis", 2: "Très bien", 3: "Bonne journée"}

    def chunk(self, start, end, name, text):
        return {"start": self.ZERO + start * 1000, "end": self.ZERO + end * 1000, "name": name, "text": text}

    def good(self):
        return {"chunks": [
            self.chunk(3.1, 4.9, "Marc", "Oui, j'ai reçu le devis."),
            self.chunk(0.1, 1.9, "Claire", "Bonjour à tous."),
            self.chunk(6.1, 7.9, "Léa", "Très bien."),
            self.chunk(6.2, 7.8, "Marc", "Bonne journée."),
        ]}

    def failures(self, transcription, chat=True):
        return [c for c, r, _ in transcription_verdict(self.P, transcription, self.ZERO, self.DIRECT, chat) if not r]

    def test_word_errors(self):
        self.assertEqual(errors("Oui, j'ai reçu le devis.", "oui j’ai reçu le devis"), 0)
        self.assertEqual(errors("Bonjour à tous", "bonjour tous les"), 2)
        self.assertEqual(errors("Bonjour", ""), 1)

    def test_assignment_by_time_then_text(self):
        c = self.good()["chunks"]
        self.assertEqual(assign(self.P, c, self.ZERO), [1, 0, 2, 3])
        self.assertEqual(assign(self.P, [self.chunk(20, 21, "Marc", "x")], self.ZERO), [None])
        # Shorter simultaneous line: assigned by its text, even if the other one overlaps it more
        short = self.chunk(6.0, 8.5, "Léa", "Très bien.")
        self.assertEqual(assign(self.P, [short], self.ZERO), [2])
        # A wrong name stays visible: the name is not used for assignment
        wrong = self.chunk(6.0, 8.0, "Claire", "Bonne journée.")
        self.assertEqual(assign(self.P, [wrong], self.ZERO), [3])

    def test_all_passed(self):
        self.assertEqual(self.failures(self.good()), [])

    def test_simultaneous_lines_in_both_orders(self):
        t = self.good()
        t["chunks"][3]["start"] = self.ZERO + 6000  # Marc starts just before Léa
        self.assertEqual(self.failures(t), [])

    def test_wrong_name(self):
        t = self.good()
        t["chunks"][0]["name"] = "Léa"
        self.assertEqual(self.failures(t), ["right name on every line"])

    def test_missing_line_and_no_chat(self):
        t = self.good()
        del t["chunks"][2]
        self.assertIn("message in the chat", self.failures(t, chat=False))
        self.assertIn("every line transcribed", self.failures(t))

    def test_three_worse_lines_fail(self):
        t = self.good()
        for c in t["chunks"][:3]:
            c["text"] = "n'importe quoi"
        self.assertIn("no more errors than Murmure directly, give or take two sentences", self.failures(t))
        t = self.good()
        for c in t["chunks"][:2]:
            c["text"] = "n'importe quoi"
        self.assertNotIn("no more errors than Murmure directly, give or take two sentences", self.failures(t))


if __name__ == "__main__":
    unittest.main()
