"""Claim archived legacy charging records for one verified user (local tool).

Dry run by default; nothing changes without --apply. Prints counts only,
never station names, notes or other record contents.

Run from backend/ (uses DATABASE_URL from backend/.env):

    ../.venv/Scripts/python.exe -m app.cli.claim_legacy_sessions --user you@example.com --all
    ../.venv/Scripts/python.exe -m app.cli.claim_legacy_sessions --user you@example.com --ids <uuid> <uuid> --apply
"""
import argparse
import sys
from collections.abc import Callable, Sequence
from pathlib import Path

from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.services.legacy_sessions import ClaimError, claim, parse_ids


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.claim_legacy_sessions",
        description="Move archived legacy charging records to one verified user. Dry run unless --apply is given.",
    )
    parser.add_argument("--user", required=True, help="the verified account's email address or UUID")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--ids", nargs="+", metavar="UUID", help="archived record ids to claim")
    target.add_argument("--all", action="store_true", help="claim every archived record")
    parser.add_argument("--apply", action="store_true", help="perform the claim (default is a dry run)")
    return parser


def default_engine() -> Engine:
    from dotenv import load_dotenv

    from app.db.session import get_engine
    load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)
    return get_engine()


def main(argv: Sequence[str] | None = None, engine_factory: Callable[[], Engine] = default_engine,
         out=None) -> int:
    out = out or sys.stdout
    args = build_parser().parse_args(argv)
    try:
        ids = parse_ids(args.ids) if args.ids is not None else None
        engine = engine_factory()
        print(f"Database: {engine.url.database} on {engine.url.host or 'local socket'}", file=out)
        with Session(engine, expire_on_commit=False) as db:
            result = claim(db, user=args.user, ids=ids, claim_all=args.all, apply=args.apply)
    except ClaimError as error:
        print(f"Refused: {error}", file=out)
        return 2
    except SQLAlchemyError:
        print("Refused: the database could not be reached or rejected the claim; nothing was changed.", file=out)
        return 3
    if result.applied:
        print(f"Claimed {result.claimed} archived record(s) for user {result.user_id}.", file=out)
        print(f"Archived records remaining: {result.archive_remaining}.", file=out)
    else:
        print(f"Dry run: would claim {result.selected} archived record(s) for user {result.user_id}.", file=out)
        print(f"Archived records now: {result.archive_remaining}. Nothing was changed; add --apply to claim.", file=out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
