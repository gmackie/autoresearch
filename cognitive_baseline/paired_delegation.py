"""Run matched solo and read-only consultation arms on public GSM8K tasks."""

import argparse
from contextlib import contextmanager
import hashlib
import http.client
import json
from math import comb
import os
from pathlib import Path
from random import Random
import re
import secrets
import socket
import subprocess
import tempfile
from time import monotonic, perf_counter_ns, sleep

from . import data, evaluate


MANIFEST = Path(__file__).with_name("delegation_manifest.json")
CONFIRMATION = Path(__file__).with_name("delegation_confirmation.json")
SELECTION_PREFIX = "cognitive-delegation-v1\n"
ROOT_CAP = 512
WRITER_CAP = 128
HELPER_CAP = 64
SEED = 42
ARMS = ("solo", "consult")
WRITER = "Solve the math problem. Use brief calculations. Finish with exactly one line in the form FINAL: <integer>."
HELPER = "Read the math problem and give a brief setup or arithmetic check to another solver. Do not give a final answer."
INTEGER = r"[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)"
SERVER_OPTIONS = (
    "--device", "none", "--n-gpu-layers", "0", "--no-kv-offload", "--no-op-offload",
    "--threads", "4", "--threads-batch", "4", "--ctx-size", "1024", "--parallel", "1",
    "--no-context-shift", "--no-webui", "--no-warmup", "--no-mmap",
)


def text_digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def file_digest(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_input(path, spec):
    if path.stat().st_size != spec["bytes"] or file_digest(path) != spec["sha256"]:
        raise ValueError(f"Pinned input mismatch: {path.name}")


def integer(value):
    if len(value) <= 64 and re.fullmatch(INTEGER, value):
        return str(int(value.replace(",", "")))
    return None


def parse_final(content, normalize=False):
    flags = re.MULTILINE | re.IGNORECASE if normalize else re.MULTILINE
    lines = re.findall(r"^\s*FINAL:[ \t]*(.*)$", content, flags)
    if len(lines) != 1:
        return None
    value = lines[0].strip()
    return integer(value.removesuffix(".") if normalize else value)


def select(rows, limit, offset=0):
    seen = {}
    for row in rows:
        identity = text_digest(SELECTION_PREFIX + row["question"])
        if identity in seen:
            raise ValueError("Duplicate question in pinned GSM8K split")
        seen[identity] = row
    if offset < 0 or limit <= 0 or len(seen) < offset + limit:
        raise ValueError("Pinned GSM8K selection is incomplete")
    selected = []
    for identity in sorted(seen)[offset:offset + limit]:
        row = seen[identity]
        _, marker, answer = row["answer"].rpartition("####")
        expected = integer(answer.strip())
        if not marker or expected is None:
            raise ValueError("Selected GSM8K reference must be an integer")
        selected.append((identity, row["question"], expected))
    return selected


def prompt(system, content):
    # Keep dataset and helper text inside the user message.
    safe_content = content.replace("<|", "< |")
    return f"<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{safe_content}<|im_end|>\n<|im_start|>assistant\n"


def receipt(response, tokens, limit):
    incoming, outgoing = response.get("tokens_evaluated"), response.get("tokens_predicted")
    if (incoming != len(tokens) or type(outgoing) is not int or not 0 <= outgoing <= limit
            or response.get("truncated") is not False
            or response.get("timings", {}).get("prompt_n") != len(tokens)
            or not isinstance(response.get("content"), str)):
        raise ValueError("Incomplete or inconsistent local token receipt")
    return {
        "prompt_tokens": incoming, "generated_tokens": outgoing,
        "total_tokens": incoming + outgoing, "completion_limit": limit,
        "stop_type": response.get("stop_type"), "completion_sha256": text_digest(response["content"]),
    }


def probe(runner, arm, question, receipts, budget=ROOT_CAP):
    if arm not in ARMS:
        raise ValueError(f"Unknown delegation arm: {arm}")

    def call(role, system, content, cap):
        submitted = prompt(system, content)
        tokens = runner.tokenize(submitted)
        # Reserve the whole prompt plus the bounded completion before calling the model.
        limit = min(cap, budget - sum(row["total_tokens"] for row in receipts) - len(tokens))
        if limit <= 0:
            return None
        response = runner.complete(tokens, limit)
        charge = receipt(response, tokens, limit)
        receipts.append(dict(charge, role=role, prompt_sha256=text_digest(submitted)))
        return response["content"]

    content = f"Problem:\n{question}"
    if arm == "consult":
        hint = call("helper", HELPER, content, HELPER_CAP)
        if hint is None:
            return None
        content += f"\n\nAdvisory note from a second reader (may be wrong):\n{hint.strip()}"
    return call("writer", WRITER, content, WRITER_CAP)


def interval(values):
    if not values:
        return None
    return [round(evaluate.percentile(values, quantile), 6) for quantile in (0.025, 0.975)]


def analyze(pairs, arm_names=ARMS):
    if not pairs:
        raise ValueError("No completed pairs")
    arms = {}
    reference, challenger = arm_names
    for arm in arm_names:
        outcomes = [pair[arm] for pair in pairs]
        accepted = sum(outcome["accepted"] for outcome in outcomes)
        total = sum(outcome["total_tokens"] for outcome in outcomes)
        arms[arm] = {
            "tasks": len(pairs), "accepted": accepted, "acceptance_rate": evaluate.ratio(accepted, len(pairs)),
            "budget_blocked": sum(outcome.get("status") == "budget_blocked" for outcome in outcomes),
            "invalid_final": sum(outcome.get("status") == "invalid_final" for outcome in outcomes),
            "prompt_tokens": sum(call["prompt_tokens"] for outcome in outcomes for call in outcome.get("calls", [])),
            "generated_tokens": sum(call["generated_tokens"] for outcome in outcomes for call in outcome.get("calls", [])),
            "total_tokens": total, "tokens_per_accepted": evaluate.ratio(total, accepted),
        }
    improved = sum(pair[challenger]["accepted"] and not pair[reference]["accepted"] for pair in pairs)
    regressed = sum(pair[reference]["accepted"] and not pair[challenger]["accepted"] for pair in pairs)
    discordant = improved + regressed
    p = min(1, 2 * sum(comb(discordant, i) for i in range(min(improved, regressed) + 1)) / 2**discordant)
    # Resample pairs so related arms cannot drift into different draws.
    rng = Random(SEED)
    acceptance_delta, cost_delta = [], []
    for _ in range(2000):
        draw = [pairs[int(rng.random() * len(pairs))] for _ in pairs]
        a, b = (sum(p[arm]["accepted"] for p in draw) for arm in arm_names)
        acceptance_delta.append((b - a) / len(draw))
        if a and b:
            reference_cost, challenger_cost = (sum(p[arm]["total_tokens"] for p in draw) for arm in arm_names)
            cost_delta.append(challenger_cost / b - reference_cost / a)
    return {
        "arms": arms, "improved": improved, "regressed": regressed, "paired_exact_p": round(p, 6),
        "exploratory_paired_bootstrap": {
            "seed": SEED, "resamples": 2000, "unit": "task",
            "acceptance_delta_fraction_95": interval(acceptance_delta),
            "tokens_per_accepted_delta_95": interval(cost_delta), "valid_ratio_resamples": len(cost_delta),
        },
    }


class LocalRunner:
    def __init__(self, port, key):
        self.port, self.key = port, key

    def request(self, route, body=None, timeout=180):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            headers = {"Authorization": f"Bearer {self.key}", "Content-Type": "application/json"}
            connection.request("GET" if body is None else "POST", route,
                               body=None if body is None else json.dumps(body), headers=headers)
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError(f"Local runner returned HTTP {response.status} on {route}")
            return json.loads(response.read())
        finally:
            connection.close()

    def tokenize(self, content):
        return self.request("/tokenize", {"content": content, "add_special": False, "parse_special": True})["tokens"]

    def complete(self, tokens, limit, *, grammar=None, ignore_eos=False):
        request = {
            "prompt": tokens, "n_predict": limit, "temperature": 0, "seed": SEED,
            "stream": False, "cache_prompt": False,
        }
        if grammar is not None:
            request["grammar"] = grammar
        if ignore_eos:
            request["ignore_eos"] = True
        return self.request("/completion", request)


def runner_identity(binary, spec, env):
    version = subprocess.run([binary, "--version"], capture_output=True, text=True, check=True, env=env)
    devices = subprocess.run([binary, "--list-devices"], capture_output=True, text=True, check=True, env=env)
    version_text = version.stdout + version.stderr
    device_text = devices.stdout + devices.stderr
    if spec["version"] not in version_text or device_text.strip() != "Available devices:":
        raise ValueError("Use the pinned llama.cpp build without accelerators")
    return {"version": spec["version"], "devices": [], "binary_sha256": file_digest(binary),
            "build": version_text.strip().splitlines()[-1]}


@contextmanager
def local_server(binary, model, spec, log_path):
    # Do not inherit llama.cpp environment switches from other local model jobs.
    env = {key: value for key, value in os.environ.items() if not key.startswith(("LLAMA_ARG_", "GGML_"))}
    identity = runner_identity(binary, spec, env)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    key = secrets.token_hex(32)
    runner = LocalRunner(port, key)
    with tempfile.TemporaryDirectory() as temporary, log_path.open("wb") as log:
        key_file = Path(temporary) / "key"
        key_file.write_text(key + "\n", encoding="utf-8")
        process = subprocess.Popen(
            [binary, "-m", model, "--host", "127.0.0.1", "--port", str(port),
             "--api-key-file", key_file, *SERVER_OPTIONS],
            stdout=log, stderr=subprocess.STDOUT, env=env,
        )
        try:
            deadline = monotonic() + 120
            while monotonic() < deadline and process.poll() is None:
                try:
                    if runner.request("/health", timeout=2).get("status") == "ok":
                        break
                except (OSError, ValueError, http.client.HTTPException):
                    sleep(0.2)
            else:
                raise ValueError("Local CPU runner failed to start; see runner.log")
            yield runner, identity
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def execute(selected, runner, output, normalize=False):
    observations, timings = [], []
    with (output / "observations.jsonl").open("xb") as journal:
        for index, (identity, question, expected) in enumerate(selected):
            order = ARMS if index % 2 == 0 else ARMS[::-1]
            pair = {"id": identity, "order": order, "expected_final": expected}
            elapsed = {"id": identity}
            for arm in order:
                started = perf_counter_ns()
                calls = []
                try:
                    completion = probe(runner, arm, question, calls)
                except (OSError, ValueError, http.client.HTTPException):
                    partial = {"id": identity, "incomplete_arm": arm, "settled_calls": calls, "pair": pair}
                    journal.write(json.dumps(partial, sort_keys=True).encode("utf-8") + b"\n")
                    journal.flush()
                    raise
                answer = parse_final(completion, normalize) if completion is not None else None
                status = ("budget_blocked" if completion is None else "invalid_final" if answer is None
                          else "accepted" if answer == expected else "wrong")
                pair[arm] = {
                    "answer": answer, "status": status, "accepted": status == "accepted",
                    "calls": calls, "total_tokens": sum(call["total_tokens"] for call in calls),
                }
                elapsed[arm + "_ns"] = perf_counter_ns() - started
            observations.append(pair)
            timings.append(elapsed)
            journal.write(json.dumps(pair, sort_keys=True).encode("utf-8") + b"\n")
            journal.flush()
            print(f"Completed pair {index + 1}/{len(selected)}", flush=True)
    return observations, timings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--server", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--confirmation", action="store_true", help="use the disjoint 1.5B confirmation protocol")
    args = parser.parse_args()
    try:
        code_hash = file_digest(Path(__file__))
        manifest = json.loads(MANIFEST.read_bytes())
        if args.confirmation:
            manifest.update(json.loads(CONFIRMATION.read_bytes()))
        verify_input(args.dataset, manifest["dataset"])
        verify_input(args.model, manifest["model"])
        selection = manifest["selection"]
        selected = select([json.loads(line) for line in args.dataset.read_bytes().splitlines()],
                          selection["count"], selection.get("offset", 0))
        membership = text_digest("\n".join(identity for identity, _, _ in selected) + "\n")
        if membership != manifest["selection"]["sha256"]:
            raise ValueError("Public task selection does not match the pinned manifest")
        args.output_dir.mkdir(parents=True, exist_ok=False)
        with local_server(args.server.resolve(), args.model.resolve(), manifest["runner"],
                          args.output_dir / "runner.log") as (runner, identity):
            rows, timings = execute(selected, runner, args.output_dir, args.confirmation)
        report = analyze(rows)
        report.update(
            schema="autoresearch.cognitive.paired-delegation.v1",
            manifest_sha256=data.digest(manifest), observations_sha256=file_digest(args.output_dir / "observations.jsonl"),
            code_sha256=code_hash, selection_sha256=membership,
            token_budget={"root": ROOT_CAP, "writer_completion": WRITER_CAP, "helper_completion": HELPER_CAP},
            prompts={"writer": WRITER, "helper": HELPER}, seed=SEED,
            final_scoring="casefold-and-optional-period" if args.confirmation else "strict",
            runtime=dict(identity, options=SERVER_OPTIONS, device="cpu", provider_calls=0, provider_usd=0,
                         infrastructure_usd=None),
        )
        (args.output_dir / "manifest.json").write_bytes(data.encode(manifest))
        (args.output_dir / "timings.json").write_bytes(data.encode(timings))
        (args.output_dir / "report.json").write_bytes(data.encode(report))
    except (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException) as error:
        parser.exit(1, f"{error}\n")
    print(args.output_dir / "report.json")


if __name__ == "__main__":
    main()
