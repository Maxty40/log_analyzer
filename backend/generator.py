"""Generate realistic synthetic Combined Log Format access logs."""

import argparse
from datetime import datetime, timedelta, timezone
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SAMPLE_DIR = ROOT / "sample_logs"


def generate_log(output_path: str | Path, lines: int = 500_000,
                 seed: int | None = 42) -> Path:
    """Write lines of deterministic-looking synthetic Apache access logs."""
    if lines < 0:
        raise ValueError("lines must be zero or greater")
    rng = random.Random(seed)
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    attackers = [f"203.0.113.{n}" for n in range(1, 9)]
    ordinary = [f"198.51.100.{n}" for n in range(1, 121)]
    paths = ["/", "/api/login", "/api/products", "/search?q=log", "/assets/app.css"]
    methods = ["GET", "GET", "GET", "POST", "PUT"]
    statuses = [200] * 76 + [301] * 8 + [404] * 12 + [500] * 4
    start = datetime(2026, 12, 14, 10, 0, tzinfo=timezone(timedelta(hours=7)))
    with output.open("w", encoding="utf-8") as stream:
        for index in range(lines):
            ip = rng.choice(attackers) if rng.random() < 0.35 else rng.choice(ordinary)
            stamp = (start + timedelta(seconds=index)).strftime("%d/%b/%Y:%H:%M:%S %z")
            method, path = rng.choice(methods), rng.choice(paths)
            status = rng.choice(statuses)
            size = 0 if status == 301 else rng.randint(120, 8_000)
            stream.write(f'{ip} - - [{stamp}] "{method} {path} HTTP/1.1" {status} {size}\n')
    return output


def main() -> None:
    """Parse CLI options and create a sample log file."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines", type=int, default=500_000, help="number of log lines")
    parser.add_argument("--output", type=Path, default=SAMPLE_DIR / "sample_500k.log")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    path = generate_log(args.output, args.lines, args.seed)
    print(f"Generated {args.lines:,} lines: {path}")


if __name__ == "__main__":
    main()
