"""Shared argument parsing and terminal output for OrbiRig CLIs."""

import argparse
import sys
import traceback


def write_stdout(payload: bytes) -> None:
    # Bypass text encoding and newline translation, including on Windows.
    if sys.stdout.buffer.write(payload) != len(payload):
        raise OSError("incomplete stdout write")
    sys.stdout.buffer.flush()


class ArgumentParser(argparse.ArgumentParser):
    def print_help(self, file=None) -> None:
        """Propagate help-output errors instead of silently reporting success."""
        if file is None or file is sys.stdout:
            write_stdout(self.format_help().encode("utf-8"))
        else:
            super().print_help(file)


def error(code: int, message: str) -> int:
    print(f"orbirig: error: {message}", file=sys.stderr)
    return code


def output_error(exc: OSError) -> int:
    # Do not retry a failed buffered write during interpreter shutdown.
    try:
        sys.stdout.close()
    except OSError:
        pass
    return error(3, f"cannot write stdout: {exc}")


def internal_error() -> int:
    """Report the exception being handled by a CLI entry point."""
    error(4, "unexpected internal error")
    traceback.print_exc(file=sys.stderr)
    return 4
