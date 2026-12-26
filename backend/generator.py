"""Generate realistic synthetic Combined Log Format access logs.

Includes three distinct traffic profiles so the dashboard clearly separates
legitimate high-traffic hosts (mostly 200 OK) from brute-force / scanner
attackers (heavy 404 / 500 error bursts):
  - Normal users (60%): low error rate
  - Heavy CDN / bot sehat (20%): high total requests, ~99% HTTP 200
  - Attackers / scanners (20%): high HTTP 404 & 500 error rate
"""

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
import random

ROOT = Path(__file__).resolve().parent
SAMPLE_DIR = ROOT / "sample_logs"


def generate_log(
    output_path: str | Path,
    lines: int = 500_000,
    seed: int | None = 42,
    realistic_profiles: bool = True,
) -> Path:
    """Write lines of deterministic synthetic Apache/Nginx access logs."""
    if lines < 0:
        raise ValueError("lines must be zero or greater")
    rng = random.Random(seed)
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)

    attackers = [f"203.0.113.{n}" for n in range(1, 9)]
    healthy_cdn = ["192.0.2.10", "192.0.2.20"]
    ordinary = [f"198.51.100.{n}" for n in range(1, 121)]

    normal_paths = ["/", "/api/products", "/assets/app.css", "/about", "/search?q=log"]
    attack_paths = ["/wp-admin", "/.env", "/api/login", "/admin/config", "/phpmyadmin"]
    methods = ["GET", "GET", "GET", "POST", "PUT"]

    normal_statuses = [200] * 90 + [301] * 6 + [404] * 3 + [500] * 1
    cdn_statuses = [200] * 98 + [301] * 2
    attack_statuses = [200] * 15 + [404] * 65 + [500] * 20
    legacy_statuses = [200] * 76 + [301] * 8 + [404] * 12 + [500] * 4

    start = datetime(2026, 12, 14, 10, 0, tzinfo=timezone(timedelta(hours=7)))
    with output.open("w", encoding="utf-8") as stream:
        for index in range(lines):
            roll = rng.random()
            if realistic_profiles:
                if roll < 0.20:
                    ip = rng.choice(attackers)
                    path = rng.choice(attack_paths)
                    status = rng.choice(attack_statuses)
                elif roll < 0.40:
                    ip = rng.choice(healthy_cdn)
                    path = rng.choice(normal_paths)
                    status = rng.choice(cdn_statuses)
                else:
                    ip = rng.choice(ordinary)
                    path = rng.choice(normal_paths)
                    status = rng.choice(normal_statuses)
            else:
                ip = rng.choice(attackers) if roll < 0.35 else rng.choice(ordinary)
                path = rng.choice(normal_paths)
                status = rng.choice(legacy_statuses)

            stamp = (start + timedelta(seconds=index)).strftime("%d/%b/%Y:%H:%M:%S %z")
            method = rng.choice(methods)
            size = 0 if status == 301 else rng.randint(120, 8_000)
            stream.write(f'{ip} - - [{stamp}] "{method} {path} HTTP/1.1" {status} {size}\n')
    return output


def main() -> None:
    """Parse CLI options and create a sample log file."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines", type=int, default=500_000, help="number of log lines")
    parser.add_argument("--output", type=Path, default=SAMPLE_DIR / "sample_500k.log")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument(
        "--legacy",
        action="store_true",
        help="use uniform error rate across all IP profiles",
    )
    args = parser.parse_args()
    path = generate_log(
        args.output,
        args.lines,
        args.seed,
        realistic_profiles=not args.legacy,
    )
    print(f"Generated {args.lines:,} lines: {path}")


if __name__ == "__main__":
    main()
