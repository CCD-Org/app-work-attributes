"""Kod komponentu (symulacja)."""
from pathlib import Path


def version() -> str:
    return (Path(__file__).resolve().parents[1] / "VERSION").read_text(encoding="utf-8").strip()


if __name__ == "__main__":
    print(f"komponent, wersja {version()}")
