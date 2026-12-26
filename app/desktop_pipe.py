"""WebView2 transport: stdin request lines, private per-response Windows pipes.
No socket, HTTP listener or daemon. The browser edition keeps its own server.
"""
import io
import json
import re
import sys
import threading
import time
from urllib.parse import urlsplit


def serve(handler, context):
    class Request(handler):
        # Reuse the Studio allowlist, route handlers and streaming code without
        # constructing a TCP handler or parsing untrusted HTTP headers.
        def __init__(self, message, writer):
            self.server = context
            self.command = message['method']
            self.path = message['path']
            # This field is set only by the native picker, outside the web body.
            self.selected_driver = message.get("selectedDriver")
            body = message['body'].encode('utf8')
            self.headers = {
                'Host': context.address, 'Origin': 'http://' + context.address,
                'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
                'Content-Length': str(len(body)), 'X-Yuri': 'Studio',
                'Range': message.get('range') or '',
            }
            self.rfile, self.wfile = io.BytesIO(body), writer
            self.fields = {}
            if self.command == 'POST':
                if '--check' in sys.argv and (self.path != '/api/receiver' or json.loads(body).get('action') != 'state'):
                    self.send(200, context.receiver.state())
                else:
                    self.do_POST()
            elif self.command in ('GET', 'HEAD'):
                name = urlsplit(self.path).path
                if name == '/check.ts' and '--check' in sys.argv:
                    self.start_stream()
                    began = time.monotonic()
                    with context.sample.open('rb') as f:
                        while block := f.read(65536):
                            self.wfile.write(block)
                            time.sleep(max(0, 4*f.tell()/context.sample.stat().st_size - (time.monotonic()-began)))
                else:
                    self.do_GET()
            else:
                self.send(405, {})

        def send_response(self, code, message=None):
            self.code = code

        def send_header(self, name, value):
            self.fields[name] = str(value)

        def end_headers(self):
            payload = json.dumps([self.code, self.fields], separators=(',', ':')).encode()
            self.wfile.write(len(payload).to_bytes(4, 'little') + payload)

        def start_stream(self):
            self.send_response(200)
            self.send_header('Content-Type', 'video/mp2t')
            self.end_headers()

    def respond(message):
        try:
            with open(r'\\.\pipe\YuriTV-' + message['id'], 'wb', buffering=0) as writer:
                Request(message, writer)
        except (BrokenPipeError, ConnectionError, FileNotFoundError):
            pass  # Closing a window or cancelling fetch releases its pipe.

    rx = context.receiver
    print('READY', flush=True)
    if rx.dvr:
        rx.dvr.notify = lambda busy: print('HOLD' if busy else 'FREE', flush=True)
        rx.dvr.notify(rx.dvr.busy)
    try:
        for line in sys.stdin.buffer:
            message = json.loads(line)
            if re.fullmatch('[0-9a-f]{32}', message['id']):
                threading.Thread(target=respond, args=(message,), daemon=True).start()
    finally:
        with rx.lock:
            rx.stop.set()
            job = rx.job
        if job:
            job.join()
