"""Eines de línia d'ordres.

Exemples:
  python -m app.cli create-user --username admin --name "Administrador" --role admin --password 'xxxxxx'
  python -m app.cli set-password --username admin --password 'nova-contrasenya'
"""

import argparse
import asyncio
import getpass
import sys

from sqlalchemy import select

from .db import SessionLocal, engine
from .models import User
from .security import hash_password, new_tracker_token


async def create_user(args) -> None:
    password = args.password or getpass.getpass("Contrasenya: ")
    async with SessionLocal() as db:
        username = args.username.strip().lower()
        if await db.scalar(select(User).where(User.username == username)):
            sys.exit(f"Ja existeix l'usuari {username}")
        db.add(User(username=username, full_name=args.name, role=args.role, phone=args.phone,
                    password_hash=hash_password(password), tracker_token=new_tracker_token()))
        await db.commit()
    print(f"Usuari '{username}' creat ({args.role}).")


async def set_password(args) -> None:
    password = args.password or getpass.getpass("Nova contrasenya: ")
    async with SessionLocal() as db:
        user = await db.scalar(select(User).where(User.username == args.username.strip().lower()))
        if not user:
            sys.exit("Usuari no trobat")
        user.password_hash = hash_password(password)
        user.is_active = True
        await db.commit()
    print("Contrasenya actualitzada.")


def main() -> None:
    p = argparse.ArgumentParser(prog="app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-user")
    c.add_argument("--username", required=True)
    c.add_argument("--name", required=True)
    c.add_argument("--role", choices=["admin", "operator", "volunteer"], default="volunteer")
    c.add_argument("--phone")
    c.add_argument("--password")
    s = sub.add_parser("set-password")
    s.add_argument("--username", required=True)
    s.add_argument("--password")
    args = p.parse_args()

    async def run():
        try:
            await {"create-user": create_user, "set-password": set_password}[args.cmd](args)
        finally:
            await engine.dispose()

    asyncio.run(run())


if __name__ == "__main__":
    main()
