"""Open locally saved development emails in Notepad without printing auth links."""

import subprocess
from email import policy
from email.parser import BytesParser
from pathlib import Path


MAILBOX = Path(__file__).resolve().parent / "core" / ".local-mailbox"


def build_inbox():
    messages = sorted(MAILBOX.glob("*.log"), key=lambda file: file.stat().st_mtime, reverse=True)
    if not messages:
        return None
    sections = []
    for file in messages:
        # Django can append several messages to one connection's file.
        for raw_message in file.read_bytes().split(b"\n" + b"-" * 79 + b"\n"):
            if not raw_message.strip():
                continue
            message = BytesParser(policy=policy.default).parsebytes(raw_message)
            body = message.get_body(preferencelist=("plain",)) if message.is_multipart() else message
            sections.append(
                f"Date: {message.get('Date', '')}\n"
                f"To: {message.get('To', '')}\n"
                f"Subject: {message.get('Subject', '')}\n\n"
                f"{body.get_content() if body else '[No plain text body]'}"
            )
    inbox = MAILBOX / "inbox.txt"
    inbox.write_text(("\n\n" + "=" * 72 + "\n\n").join(sections), encoding="utf-8")
    return inbox


if __name__ == "__main__":
    inbox = build_inbox()
    if inbox:
        subprocess.Popen(["notepad.exe", str(inbox)])
    else:
        print("No local email yet. Register an account or request a password reset first.")
