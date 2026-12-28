"""A program in place of Claude Code, for tests/test_termproc.py and for trying the terminal without a subscription
(ROOMLIGHTS_FAKE_CLAUDE=1: assistant_term.look). Answers --version and `auth status` (FAKE_VERSION, FAKE_AUTH, FAKE_SLOW in
the environment); otherwise reads lines and does what they say. Never sends anything anywhere."""

import os
import signal
import subprocess
import sys
import time


def out(s):
    sys.stdout.write(s)
    sys.stdout.flush()


def main():
    sys.stdout.reconfigure(encoding="utf-8", newline="")
    args = sys.argv[1:]
    time.sleep(float(os.environ.get("FAKE_SLOW", 0)))
    if args == ["--version"]:
        out(os.environ.get("FAKE_VERSION", "2.1.355") + " (Claude Code)\r\n")
        return 0
    if args == ["auth", "status"]:
        out('{"email": "someone@example.com"}\r\n')
        return int(os.environ.get("FAKE_AUTH", 0))
    if args[:1] == ["quit"]:                              # (ends by itself at once)
        out("bye\r\n")
        return int(args[1])
    sys.stdin.reconfigure(encoding="utf-8")
    out("\x1b[38;2;217;119;87mfake program\x1b[0m, not Claude Code. Lines it knows: colours, size, burst, flood, tree, modes, "
        "env NAME, args, exit N, hang.\r\n> ")
    for line in sys.stdin:
        word, _, rest = line.strip().partition(" ")
        if word == "colours":
            out("".join(f"\x1b[{30 + i}mcolour {i}\x1b[0m " for i in range(1, 8)) + "\x1b[1mbold\x1b[0m åäö 😀 中文\r\n")
        elif word == "size":
            c, r = os.get_terminal_size()
            out(f"{c}x{r}\r\n")
        elif word == "burst":                             # 1 MB, with characters of 2, 3 and 4 bytes
            row = ("åäö😀中" * 6 + "0123456789") * 1 + "\r\n"
            n = 1_000_000 // len(row.encode()) + 1
            for _ in range(n):
                sys.stdout.write(row)
            out(f"burst done {n}\r\n")
        elif word == "flood":
            while True:
                sys.stdout.write("flood " * 12 + "\r\n")
        elif word == "tree":                              # a child and a grandchild that would stay
            code = "import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)']); " \
                   "print('grandchild', p.pid, flush=True); time.sleep(120)"
            p = subprocess.Popen([sys.executable, "-c", code])
            out(f"child {p.pid}\r\n")
        elif word == "modes":
            out("\x1b[?2004h\x1b[?25l\x1b[cmodes set\r\n")
        elif word == "env":
            out(f"{rest}={os.environ.get(rest)}\r\n")
        elif word == "args":
            out(repr(args) + "\r\n")
        elif word == "exit":
            return int(rest)
        elif word == "hang":                              # neither reads nor ends, Ctrl+C or not
            signal.signal(signal.SIGINT, signal.SIG_IGN)
            out("hanging\r\n")
            while True:
                time.sleep(60)
        else:
            out(f"you typed {line.strip()!r}, {len(line.strip())} characters\r\n")
        out("> ")
    return 0


if __name__ == "__main__":
    sys.exit(main())
