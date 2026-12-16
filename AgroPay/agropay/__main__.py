import argparse

from .verify import verify

cli = argparse.ArgumentParser(prog="agropay")
cli.add_argument("action", choices=("verify", "serve"))
cli.add_argument("--input", default="demo_data.csv")
cli.add_argument("--out", default="artifacts")
cli.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1"])
cli.add_argument("--port", type=int, default=8000)
cli.add_argument(
    "--open", action="store_true", help="Открыть локальную страницу в браузере"
)
cli.add_argument("--db", default="agropay.sqlite")
args = cli.parse_args()
if args.action == "verify":
    raise SystemExit(verify(args.input, args.out))
from .web import serve

serve(args)
