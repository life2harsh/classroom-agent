"""HTTP service with /calculate endpoint that evaluates arithmetic expressions."""
import http.server
import urllib.parse
import re

class MathHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/calculate":
            params = urllib.parse.parse_qs(parsed.query)
            expr = params.get("expr", [None])[0]
            if expr is None:
                self.send_response(200)
                self.send_header("Content-type", "text/plain")
                self.end_headers()
                self.wfile.write(b"Error: missing expr parameter\n")
                return

            # Validate: only digits, +, -, *, /, (, ), whitespace
            if not re.match(r'^[\d\s\+\-\*/\(\)]+$', expr):
                self.send_response(200)
                self.send_header("Content-type", "text/plain")
                self.end_headers()
                self.wfile.write(b"Error: invalid expression\n")
                return

            try:
                # Safe evaluation - only basic arithmetic
                result = eval(expr, {"__builtins__": None}, {})
                self.send_response(200)
                self.send_header("Content-type", "text/plain")
                self.end_headers()
                self.wfile.write(f"{result}\n".encode())
            except Exception:
                self.send_response(200)
                self.send_header("Content-type", "text/plain")
                self.end_headers()
                self.wfile.write(b"Error: calculation failed\n")
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        pass

def run_server():
    server = http.server.HTTPServer(("0.0.0.0", 8081), MathHandler)
    server.timeout = 15
    server.handle_request()
    server.server_close()

if __name__ == "__main__":
    run_server()